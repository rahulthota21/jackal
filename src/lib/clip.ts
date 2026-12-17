import { db, type Item, type SourceMeta } from "./db";
import { findUrlDuplicate } from "./duplicates";
import { createItem, domainOf, saveFile, updateItem } from "./items";

/*
 * Pages handed over by the browser extension (feature 23). The extension reads the page in
 * its own tab and passes the result to this tab with window.postMessage; this app never
 * fetches a page or a picture itself.
 */

export const EXTENSION_SOURCE = "second-brain-extension";
export const APP_SOURCE = "second-brain-app";

export interface ClipPayload {
  mode: "page" | "selection";
  url: string;
  title: string;
  description?: string;
  siteName?: string;
  byline?: string;
  /** Readable article text (page) or the selected text (selection). */
  text?: string;
  /** The preview picture as a data: address, already read by the extension. */
  image?: string;
}

const MAX_TEXT = 400_000;
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

const str = (value: unknown, max: number): string => (typeof value === "string" ? value.slice(0, max).trim() : "");

/** Checks and trims what arrived. Returns null when it isn't a page to save. */
export function parseClip(raw: unknown): ClipPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as Record<string, unknown>;
  const url = str(data["url"], 4000);
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  } catch {
    return null;
  }
  const image = typeof data["image"] === "string" && /^data:image\/(png|jpeg|webp|gif);base64,/.test(data["image"]) ? data["image"] : "";
  return {
    mode: data["mode"] === "selection" ? "selection" : "page",
    url,
    title: str(data["title"], 500),
    description: str(data["description"], 2000),
    siteName: str(data["siteName"], 200),
    byline: str(data["byline"], 200),
    text: str(data["text"], MAX_TEXT),
    ...(image ? { image } : {}),
  };
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  const match = /^data:(image\/[a-z]+);base64,(.*)$/s.exec(dataUrl);
  if (!match || !match[1] || !match[2]) return null;
  try {
    const binary = atob(match[2]);
    if (binary.length > MAX_IMAGE_BYTES) return null;
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: match[1] });
  } catch {
    return null;
  }
}

export interface ClipResult {
  id: string;
  title: string;
  /** True when an earlier bare link to the same page was filled in instead of saving a second item. */
  merged: boolean;
}

export async function saveClip(clip: ClipPayload): Promise<ClipResult> {
  const meta: SourceMeta = { domain: domainOf(clip.url), clip: clip.mode };
  if (clip.description) meta["description"] = clip.description;
  if (clip.siteName) meta["siteName"] = clip.siteName;
  if (clip.byline) meta["byline"] = clip.byline;
  const title = clip.title || clip.url;
  const content = clip.text ?? "";

  // A link saved earlier with no text of its own gets the article instead of a twin.
  const earlier = clip.mode === "page" ? await findUrlDuplicate(clip.url) : null;
  let item: Item;
  let merged = false;
  if (earlier && !earlier.content.trim() && content) {
    item = (await updateItem(earlier.id, { content, title: earlier.title && earlier.title !== earlier.url ? earlier.title : title, sourceMeta: { ...earlier.sourceMeta, ...meta } })) ?? earlier;
    merged = true;
  } else {
    item = await createItem({ type: "link", title, content, url: clip.url, source: "extension", sourceMeta: meta, status: "inbox", captured: true });
  }
  const blob = clip.image ? dataUrlToBlob(clip.image) : null;
  if (blob) {
    const fileId = await saveFile(item.id, blob, blob.type);
    const fresh = await db.items.get(item.id);
    await updateItem(item.id, { sourceMeta: { ...(fresh?.sourceMeta ?? item.sourceMeta), previewFile: fileId } });
  }
  return { id: item.id, title: item.title, merged };
}

/** Listens for the extension in this tab. Returns a function that stops listening. */
export function initExtensionBridge(onSaved?: (result: ClipResult) => void): () => void {
  const onMessage = (event: MessageEvent) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data as { source?: string; type?: string; nonce?: string; payload?: unknown } | null;
    if (!data || data.source !== EXTENSION_SOURCE || typeof data.nonce !== "string") return;
    const reply = (message: Record<string, unknown>) =>
      window.postMessage({ source: APP_SOURCE, nonce: data.nonce, ...message }, window.location.origin);
    if (data.type === "ping") return reply({ type: "ready" });
    if (data.type !== "clip") return;
    const clip = parseClip(data.payload);
    if (!clip) return reply({ type: "failed", reason: "That page can't be saved." });
    void saveClip(clip)
      .then((result) => {
        reply({ type: "saved", id: result.id, title: result.title, merged: result.merged });
        onSaved?.(result);
      })
      .catch(() => reply({ type: "failed", reason: "The app couldn't save it. Please try again." }));
  };
  window.addEventListener("message", onMessage);
  return () => window.removeEventListener("message", onMessage);
}
