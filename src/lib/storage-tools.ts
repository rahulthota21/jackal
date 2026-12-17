import { db, type FileRecord, type Item } from "./db";
import { updateItem } from "./items";
import { zipStream, type ZipInput } from "./zip";

/* Settings → Storage: what takes the space, and a tool to shrink saved pictures. */

export interface SizedItem {
  item: Item;
  /** Text plus original files, in bytes. */
  bytes: number;
}

const textBytes = (item: Item) => (item.title.length + item.content.length + (item.summary?.length ?? 0)) * 2;

export async function largestItems(limit = 20): Promise<SizedItem[]> {
  const fileBytes = new Map<string, number>();
  await db.files.each((file) => void fileBytes.set(file.itemId, (fileBytes.get(file.itemId) ?? 0) + file.size));
  const top: SizedItem[] = [];
  await db.items.each((item) => {
    if (item.deletedAt !== null) return;
    const bytes = textBytes(item) + (fileBytes.get(item.id) ?? 0);
    if (top.length < limit || bytes > (top[top.length - 1]?.bytes ?? 0)) {
      top.push({ item, bytes });
      top.sort((a, b) => b.bytes - a.bytes);
      if (top.length > limit) top.pop();
    }
  });
  return top;
}

export const WEBP_QUALITY = 0.85;
/** A picture is only replaced when the new one is at least this much smaller. */
const WORTH_IT = 0.9;
const COMPRESSIBLE = new Set(["image/png", "image/jpeg", "image/bmp", "image/tiff"]);

export function isCompressible(mime: string): boolean {
  return COMPRESSIBLE.has(mime.toLowerCase());
}

/** The pictures the tool would look at: PNG, JPEG, BMP and TIFF. WebP, GIF and SVG are left alone. */
export async function compressibleImages(): Promise<{ count: number; bytes: number }> {
  let count = 0;
  let bytes = 0;
  await db.files.each((file) => {
    if (!isCompressible(file.mime)) return;
    count += 1;
    bytes += file.size;
  });
  return { count, bytes };
}

async function toWebp(blob: Blob): Promise<Blob | null> {
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(bitmap, 0, 0);
    const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", WEBP_QUALITY));
    // A browser that can't write WebP hands back a PNG instead.
    return out && out.type === "image/webp" ? out : null;
  } finally {
    bitmap.close();
  }
}

const EXTENSIONS: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/bmp": "bmp", "image/tiff": "tiff" };

function originalName(file: FileRecord, item: Item | undefined): string {
  const given = typeof item?.sourceMeta.fileName === "string" ? item.sourceMeta.fileName.replace(/[^\w.-]+/g, "_") : "";
  const ext = EXTENSIONS[file.mime.toLowerCase()] ?? "bin";
  const base = given ? given.replace(/\.[a-z0-9]{1,5}$/i, "") : "image";
  return `${file.id.slice(0, 8)}-${base}.${ext}`;
}

/** A zip of every picture the tool would replace, untouched, streamed so it needn't fit in memory. */
export function originalsZip(): ReadableStream<Uint8Array> {
  async function* entries(): AsyncGenerator<ZipInput> {
    const ids = await db.files.toCollection().primaryKeys();
    for (const id of ids) {
      const file = await db.files.get(id);
      if (!file || !isCompressible(file.mime)) continue;
      yield { name: originalName(file, await db.items.get(file.itemId)), input: file.blob };
    }
  }
  return zipStream(entries());
}

export interface CompressResult {
  /** Pictures replaced by a smaller WebP. */
  replaced: number;
  /** Pictures left as they were (already small, or unreadable). */
  unchanged: number;
  freedBytes: number;
}

/** Replaces saved pictures with WebP at 85% quality where that makes them smaller. */
export async function compressImages(onProgress?: (done: number, total: number) => void): Promise<CompressResult> {
  const ids: string[] = [];
  await db.files.each((file) => {
    if (isCompressible(file.mime)) ids.push(file.id);
  });
  const result: CompressResult = { replaced: 0, unchanged: 0, freedBytes: 0 };
  let done = 0;
  for (const id of ids) {
    const file = await db.files.get(id);
    done += 1;
    if (file) {
      let webp: Blob | null = null;
      try {
        webp = await toWebp(file.blob);
      } catch {
        webp = null;
      }
      if (webp && webp.size < file.size * WORTH_IT) {
        await db.files.put({ ...file, blob: webp, mime: "image/webp", size: webp.size });
        result.replaced += 1;
        result.freedBytes += file.size - webp.size;
        const item = await db.items.get(file.itemId);
        const name = item?.sourceMeta.fileName;
        if (item && typeof name === "string" && /\.(png|jpe?g|bmp|tiff?)$/i.test(name)) {
          await updateItem(item.id, { sourceMeta: { ...item.sourceMeta, fileName: name.replace(/\.[a-z0-9]+$/i, ".webp") } });
        }
      } else result.unchanged += 1;
    }
    onProgress?.(done, ids.length);
  }
  return result;
}
