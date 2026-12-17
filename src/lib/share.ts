/*
 * Files shared into the installed app (feature 7). The offline worker (public/share-sw.js)
 * receives the share, parks it in a cache and opens /capture?shared=1; this reads it back.
 */

const CACHE = "share-inbox";

export interface SharedPayload {
  title: string;
  text: string;
  url: string;
  files: File[];
}

export async function takeShared(): Promise<SharedPayload | null> {
  if (typeof caches === "undefined") return null;
  const cache = await caches.open(CACHE);
  const metaResponse = await cache.match("/__shared/meta");
  if (!metaResponse) return null;
  const meta = (await metaResponse.json()) as { title?: string; text?: string; url?: string; files?: { key: string; name: string; type: string }[] };
  const files: File[] = [];
  for (const entry of meta.files ?? []) {
    const response = await cache.match(entry.key);
    if (response) files.push(new File([await response.blob()], entry.name, { type: entry.type }));
    await cache.delete(entry.key);
  }
  await cache.delete("/__shared/meta");
  return { title: meta.title ?? "", text: meta.text ?? "", url: meta.url ?? "", files };
}

/** What to save from the words a share carries: apps put the link in "text" as often as in "url". */
export function sharedText(payload: Pick<SharedPayload, "title" | "text" | "url">): string {
  const url = payload.url.trim() || (/^https?:\/\/\S+$/i.test(payload.text.trim()) ? payload.text.trim() : "");
  const text = payload.text.trim() === url ? "" : payload.text.trim();
  if (url && !text) return url;
  return [text, url].filter(Boolean).join("\n\n") || payload.title.trim();
}
