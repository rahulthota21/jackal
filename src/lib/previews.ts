import { db } from "./db";
import { saveFile, updateItem } from "./items";

const pending = new Map<string, Promise<void>>();
/** Generates once and caches next to the item. Everything is read from its local file. */
export function ensurePreview(itemId: string): Promise<void> {
  if (!pending.has(itemId)) pending.set(itemId, makePreview(itemId).catch(() => undefined));
  return pending.get(itemId) ?? Promise.resolve();
}
async function makePreview(itemId: string): Promise<void> {
  const item = await db.items.get(itemId);
  if (!item || !item.fileRef || item.deletedAt !== null || item.sourceMeta["thumbnail"] || item.sourceMeta["waveform"]) return;
  const file = await db.files.get(item.fileRef); if (!file) return;
  if (item.type === "pdf") {
    const pdfjs = import.meta.env.SSR ? null : await import("pdfjs-dist");
    const worker = import.meta.env.SSR ? null : await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
    if (!pdfjs || !worker) return;
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    const doc = await pdfjs.getDocument({ data: await file.blob.arrayBuffer() }).promise;
    try {
      const page = await doc.getPage(1); const initial = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 480 / initial.width });
      const canvas = document.createElement("canvas"); canvas.width = viewport.width; canvas.height = viewport.height;
      const context = canvas.getContext("2d"); if (!context) return;
      await page.render({ canvas, canvasContext: context, viewport }).promise;
      const blob = await new Promise<Blob | null>(res => canvas.toBlob(res, "image/webp", .8));
      if (!blob) return;
      const ref = await saveFile(itemId, blob, blob.type);
      const fresh = await db.items.get(itemId); if (fresh) await updateItem(itemId, { sourceMeta: { ...fresh.sourceMeta, thumbnail: ref } });
    } finally { await doc.loadingTask.destroy(); }
  } else if (item.type === "voice") {
    const ctx = new AudioContext();
    try {
      const audio = await ctx.decodeAudioData(await file.blob.arrayBuffer()); const samples = audio.getChannelData(0);
      const wave = Array.from({ length: 44 }, (_, i) => {
        const start = Math.floor(i * samples.length / 44); const end = Math.floor((i + 1) * samples.length / 44);
        let sum = 0; for (let j = start; j < end; j += 8) sum += Math.abs(samples[j] ?? 0);
        return sum / Math.max(1, (end - start) / 8);
      });
      const max = Math.max(...wave, .001); const normalized = wave.map(v => Math.max(.06, v / max));
      const fresh = await db.items.get(itemId); if (fresh) await updateItem(itemId, { sourceMeta: { ...fresh.sourceMeta, waveform: normalized, duration: audio.duration } });
    } finally { await ctx.close(); }
  }
}
