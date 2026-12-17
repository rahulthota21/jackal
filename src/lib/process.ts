import Dexie from "dexie";

import { transcribe } from "./ai/chat";
import { wordCount } from "./chunk";
import { db, type Item } from "./db";
import { onItemEvent } from "./events";
import { updateItem } from "./items";
import { createStore } from "./store";

/*
 * Slow work that happens after a save (spec, Phase 3): OCR for images (feature 5), text
 * from PDFs (4) and voice transcription (6). The item is saved first and carries a `pending`
 * mark; this queue fills it in and clears the mark. Work that needs the internet or a key
 * simply waits, and is picked up again later. Links are saved as they are: nothing is fetched.
 */

export type PendingKind = "ocr" | "pdf" | "transcribe" | "link";

export const processStatus = createStore<{ active: PendingKind | null; waiting: number }>({ active: null, waiting: 0 });

const queue: string[] = [];
/** Items already tried this session that have to wait for something (a key, the internet). */
const parked = new Set<string>();
let running = false;

export function pendingKind(item: Pick<Item, "sourceMeta">): PendingKind | null {
  const value = item.sourceMeta["pending"];
  return value === "ocr" || value === "pdf" || value === "transcribe" || value === "link" ? value : null;
}

async function finish(id: string, patch: { text?: string; title?: string; meta?: Record<string, unknown> }): Promise<void> {
  const item = await db.items.get(id);
  if (!item) return;
  const { pending: _done, ...meta } = item.sourceMeta;
  const text = patch.text?.trim() ?? "";
  // Anything already written by hand stays on top.
  const content = !text ? item.content : item.content.trim() ? `${item.content.trimEnd()}\n\n${text}` : text;
  const next = { ...meta, ...patch.meta };
  // A long text that arrived after the capture still deserves its summary on the next AI pass.
  if (item.summary === null && wordCount(content) > 300 && item.status === "inbox") next["aiPending"] = true;
  await updateItem(id, {
    content,
    sourceMeta: next,
    ...(patch.title ? { title: patch.title } : {}),
  });
}

async function fileOf(item: Item): Promise<Blob | null> {
  if (!item.fileRef) return null;
  return (await db.files.get(item.fileRef))?.blob ?? null;
}

async function runOcr(blob: Blob): Promise<string> {
  // Browser only: the constant check keeps this library out of the server bundle.
  const lib = import.meta.env.SSR ? null : await import("tesseract.js");
  if (!lib) throw new Error("browser only");
  const worker = await lib.createWorker("eng");
  try {
    const { data } = await worker.recognize(blob);
    return data.text;
  } finally {
    await worker.terminate();
  }
}

async function runPdf(blob: Blob): Promise<{ text: string; pages: number }> {
  const pdfjs = import.meta.env.SSR ? null : await import("pdfjs-dist");
  const worker = import.meta.env.SSR ? null : await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  if (!pdfjs || !worker) throw new Error("browser only");
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const doc = await pdfjs.getDocument({ data: await blob.arrayBuffer() }).promise;
  const parts: string[] = [];
  try {
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const text = content.items
        .map((part) => ("str" in part ? `${part.str}${part.hasEOL ? "\n" : " "}` : ""))
        .join("")
        .replace(/[ \t]+\n/g, "\n")
        .trim();
      if (text) parts.push(doc.numPages > 1 ? `Page ${n}\n${text}` : text);
    }
    return { text: parts.join("\n\n"), pages: doc.numPages };
  } finally {
    await doc.loadingTask.destroy();
  }
}

/** Returns false when the item has to wait for something outside this device. */
async function processOne(item: Item, kind: PendingKind): Promise<boolean> {
  if (kind === "ocr" || kind === "pdf") {
    const blob = await fileOf(item);
    if (!blob) {
      await finish(item.id, {});
      return true;
    }
    if (kind === "ocr") {
      // The reader's language data is downloaded once, so the very first image needs a connection.
      const text = await runOcr(blob);
      await finish(item.id, { text, meta: { ocr: true } });
    } else {
      const { text, pages } = await runPdf(blob);
      await finish(item.id, { text, meta: { pages, ...(text ? {} : { noText: true }) } });
    }
    return true;
  }

  if (kind === "link") {
    // A mark left by an older version, which fetched pages through a server. Nothing to wait for now.
    await finish(item.id, {});
    return true;
  }

  if (!navigator.onLine) return false;

  const blob = await fileOf(item);
  if (!blob) {
    await finish(item.id, {});
    return true;
  }
  const name = typeof item.sourceMeta.fileName === "string" ? item.sourceMeta.fileName : "memo.webm";
  const text = await transcribe(blob, name);
  await finish(item.id, { text });
  return true;
}

async function run(): Promise<void> {
  if (running) return;
  running = true;
  try {
    for (;;) {
      const id = queue.shift();
      if (!id) break;
      const item = await db.items.get(id);
      const kind = item ? pendingKind(item) : null;
      if (!item || !kind || item.deletedAt !== null) continue;
      processStatus.set({ active: kind, waiting: queue.length });
      try {
        if (!(await processOne(item, kind))) parked.add(id);
      } catch {
        // No key, no connection or an unreadable file: leave the mark and try again later.
        parked.add(id);
      }
    }
  } finally {
    running = false;
    processStatus.set({ active: null, waiting: 0 });
  }
}

function enqueue(id: string): void {
  if (parked.has(id) || queue.includes(id)) return;
  queue.push(id);
  void run();
}

/** Looks for everything still waiting and tries again. */
export async function resumeProcessing(): Promise<void> {
  parked.clear();
  const ids = await db.items
    .where("type")
    .anyOf("image", "pdf", "voice", "link")
    .filter((item) => item.deletedAt === null && pendingKind(item) !== null)
    .primaryKeys();
  for (const id of ids) enqueue(id);
}

/** Runs one item again on request ("Try again"). */
export function retryProcessing(id: string): void {
  parked.delete(id);
  enqueue(id);
}

let started = false;

export function initProcessing(): void {
  if (started) return;
  started = true;
  onItemEvent("saved", ({ item }) => {
    if (pendingKind(item)) Dexie.ignoreTransaction(() => enqueue(item.id));
  });
  window.addEventListener("online", () => void resumeProcessing());
  // Adding or fixing a key can unblock voice memos that were waiting.
  db.aiProviders.hook("updating", () => void setTimeout(() => void resumeProcessing(), 800));
  db.aiProviders.hook("creating", () => void setTimeout(() => void resumeProcessing(), 800));
  void resumeProcessing();
}
