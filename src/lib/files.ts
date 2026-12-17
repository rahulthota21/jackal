import { importChat, looksLikeWhatsApp, parseWhatsApp } from "./chat-import";
import type { Item, ItemSource } from "./db";
import { filesToEntries, importEntries, zipToEntries, type ImportResult } from "./import";
import { captureBlob, captureText, type CaptureExtra } from "./items";

/* One front door for any file: dropped, picked or shared from another app. */

export type FileOutcome =
  | { kind: "item"; item: Item }
  | { kind: "import"; result: ImportResult }
  | { kind: "empty" };

const TEXT_LIMIT = 2_000_000;

export async function captureFile(file: File, source: ItemSource, extra: CaptureExtra = {}): Promise<FileOutcome> {
  const name = file.name || "File";
  const mime = file.type;
  if (mime.startsWith("image/")) return { kind: "item", item: await captureBlob("image", file, name, source, extra) };
  if (mime === "application/pdf" || /\.pdf$/i.test(name)) return { kind: "item", item: await captureBlob("pdf", file, name, source, extra) };
  if (mime.startsWith("audio/") || /\.(ogg|oga|opus|m4a|mp3|wav|webm)$/i.test(name)) {
    return { kind: "item", item: await captureBlob("voice", file, name, source, extra) };
  }
  if (mime === "application/zip" || mime === "application/x-zip-compressed" || /\.zip$/i.test(name)) {
    return { kind: "import", result: await importEntries(await zipToEntries(file)) };
  }
  if (/\.(md|markdown|json)$/i.test(name)) {
    const result = await importEntries(filesToEntries([file]));
    if (result.created + result.skipped > 0) return { kind: "import", result };
  }
  if ((mime.startsWith("text/") || /\.(txt|json|csv|log)$/i.test(name)) && file.size <= TEXT_LIMIT) {
    const text = await file.text();
    if (looksLikeWhatsApp(text)) {
      const chat = await importChat(parseWhatsApp(text, name), { groupByDay: false });
      return { kind: "import", result: { ...chat, ignored: 0, kind: "chat" } };
    }
    const item = await captureText(text, source, { ...extra, sourceMeta: { ...extra.sourceMeta, fileName: name } });
    return item ? { kind: "item", item } : { kind: "empty" };
  }
  // Anything else is kept as it is, attached to a plain note.
  return { kind: "item", item: await captureBlob("note", file, name, source, extra) };
}

export function describeImport(result: ImportResult): string {
  const what = result.kind === "chat" ? "message" : "item";
  const parts = [`${result.created} ${what}${result.created === 1 ? "" : "s"} added`];
  if (result.skipped > 0) parts.push(`${result.skipped} already here`);
  if (result.ignored > 0) parts.push(`${result.ignored} other file${result.ignored === 1 ? "" : "s"} left out`);
  return parts.join(" · ");
}
