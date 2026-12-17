import JSZip from "jszip";
import { db, type Collection, type Item } from "./db";
import { flattenCollections } from "./collections";

/* One-click readable export (feature 43): all data as JSON, one Markdown file per item, original files.
   The full, restorable backup is in backup.ts. */

function yamlString(value: string): string {
  return JSON.stringify(value);
}

export function slugify(text: string): string {
  const slug = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || "untitled";
}

export function itemFileName(item: Item): string {
  return `${slugify(item.title)}-${item.id.slice(0, 8)}.md`;
}

export function itemToMarkdown(item: Item, collectionPath: string | null, fileName: string | null): string {
  const front = [
    "---",
    `id: ${item.id}`,
    `title: ${yamlString(item.title)}`,
    `type: ${item.type}`,
    `source: ${item.source}`,
    `status: ${item.status}`,
    `tags: [${item.tags.map(yamlString).join(", ")}]`,
    ...(item.url ? [`url: ${yamlString(item.url)}`] : []),
    ...(collectionPath ? [`collection: ${yamlString(collectionPath)}`] : []),
    ...(item.sourceMeta.language ? [`language: ${item.sourceMeta.language}`] : []),
    ...(fileName ? [`file: ${yamlString(`files/${fileName}`)}`] : []),
    `pinned: ${item.pinned === 1}`,
    `favorite: ${item.favorite === 1}`,
    `captured: ${new Date(item.capturedAt).toISOString()}`,
    `created: ${new Date(item.createdAt).toISOString()}`,
    `updated: ${new Date(item.updatedAt).toISOString()}`,
    "---",
    "",
  ].join("\n");
  const body =
    item.type === "code"
      ? `\`\`\`${item.sourceMeta.language ?? ""}\n${item.content}\n\`\`\``
      : item.content;
  return `${front}# ${item.title}\n\n${body}\n`;
}

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "application/pdf": "pdf",
  "audio/webm": "webm",
  "audio/mpeg": "mp3",
};

/** Settings that belong to one device and never go into an export or a backup: the lock, the AI relay
    address (a backup holds it only encrypted, on request), the backup folder and its bookkeeping,
    and leftovers from the removed cloud features. */
export const DEVICE_ONLY_SETTINGS = new Set([
  "lock",
  "aiRelay",
  "backupFolder",
  "autoBackup",
  "lastBackupAt",
  "briefNotifiedDay",
  "briefDismissedDay",
  "backupReminderSnoozedUntil",
  "storagePersistAsked",
  "storagePersisted",
  "e2e",
  "e2eKey",
  "e2eMetaPushed",
  "cloud",
  "syncEnabled",
  "syncPullCursor",
  "syncPushCursor",
  "syncForcePush",
  "syncLastAt",
  "removedCollections",
  "largeFiles",
]);

export interface ExportResult {
  blob: Blob;
  fileName: string;
  itemCount: number;
}

/** Fills the archive; kept apart from the download so it can be checked on its own. */
export async function buildZip(): Promise<{ zip: JSZip; itemCount: number }> {
  const zip = new JSZip();
  const [items, collections, links, tasks, flashcards, settings, files] = await Promise.all([
    db.items.toArray(),
    db.collections.toArray(),
    db.links.toArray(),
    db.tasks.toArray(),
    db.flashcards.toArray(),
    db.settings.toArray(),
    db.files.toArray(),
  ]);

  const live = items.filter((item) => item.deletedAt === null);
  const paths = new Map<string, string>();
  for (const node of flattenCollections(collections as Collection[])) paths.set(node.id, node.path);

  const fileNames = new Map<string, string>();
  for (const file of files) {
    const item = items.find((i) => i.id === file.itemId);
    const original = typeof item?.sourceMeta.fileName === "string" ? item.sourceMeta.fileName : "";
    const ext = /\.[a-z0-9]{1,5}$/i.test(original) ? "" : `.${EXTENSIONS[file.mime] ?? "bin"}`;
    const name = `${file.id.slice(0, 8)}-${original ? original.replace(/[^\w.-]+/g, "_") : "file"}${ext}`;
    fileNames.set(file.id, name);
    zip.file(`files/${name}`, await file.blob.arrayBuffer());
  }

  // API keys, usage counters, cached answers and embeddings are deliberately left out.
  const data = {
    app: "second-brain",
    version: 1,
    exportedAt: new Date().toISOString(),
    items: live,
    collections,
    links,
    tasks,
    flashcards,
    // The lock and other device-only settings stay behind.
    settings: settings.filter((row) => !DEVICE_ONLY_SETTINGS.has(row.key)),
    files: files.map((f) => ({ id: f.id, itemId: f.itemId, mime: f.mime, size: f.size, path: `files/${fileNames.get(f.id) ?? ""}` })),
  };
  zip.file("data.json", JSON.stringify(data, null, 2));

  for (const item of live) {
    const path = item.collectionId ? (paths.get(item.collectionId) ?? null) : null;
    const file = item.fileRef ? (fileNames.get(item.fileRef) ?? null) : null;
    zip.file(`items/${itemFileName(item)}`, itemToMarkdown(item, path, file));
  }

  return { zip, itemCount: live.length };
}

export async function buildExport(): Promise<ExportResult> {
  const { zip, itemCount } = await buildZip();
  const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE" });
  const stamp = new Date().toISOString().slice(0, 10);
  return { blob, fileName: `second-brain-export-${stamp}.zip`, itemCount };
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Touch devices get the share sheet ("Save to Files"); everything else a normal download. */
export async function deliverFile(blob: Blob, filename: string): Promise<void> {
  const file = new File([blob], filename, { type: blob.type });
  const touch = matchMedia("(pointer: coarse)").matches;
  if (touch && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename });
      return;
    } catch (e) {
      if ((e as DOMException).name === "AbortError") return;
    }
  }
  downloadBlob(blob, filename);
}

/** Builds the export and hands it over; slow exports wait for a click so the browser allows the download. */
export async function runExport(notify: {
  ready: (result: ExportResult, download: () => void) => void;
  done: (result: ExportResult) => void;
  failed: () => void;
}): Promise<void> {
  const startedAt = performance.now();
  try {
    const result = await buildExport();
    const download = () => void deliverFile(result.blob, result.fileName);
    if (performance.now() - startedAt < 1500) {
      download();
      notify.done(result);
    } else {
      notify.ready(result, download);
    }
  } catch {
    notify.failed();
  }
}
