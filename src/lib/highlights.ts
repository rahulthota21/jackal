import { db, type Highlight, type Item } from "./db";

/* Highlights (feature 19): a range of an item's text plus the words themselves, so the spot
   is found again after the text around it is edited. */

export interface PlacedHighlight {
  id: string;
  start: number;
  end: number;
}

/** Where a highlight sits in the text as it is now, or null when its words are gone. */
export function resolveHighlight(content: string, h: Pick<Highlight, "start" | "end" | "text">): { start: number; end: number } | null {
  if (!h.text) return null;
  if (content.slice(h.start, h.end) === h.text) return { start: h.start, end: h.end };
  // The text moved: take the occurrence closest to where it used to be.
  let best = -1;
  for (let from = 0; ; ) {
    const index = content.indexOf(h.text, from);
    if (index === -1) break;
    if (best === -1 || Math.abs(index - h.start) < Math.abs(best - h.start)) best = index;
    from = index + 1;
  }
  return best === -1 ? null : { start: best, end: best + h.text.length };
}

/** Highlights placed in the current text, in reading order, without overlaps. */
export function placeHighlights(content: string, highlights: Highlight[]): PlacedHighlight[] {
  const placed: PlacedHighlight[] = [];
  for (const h of highlights) {
    const range = resolveHighlight(content, h);
    if (range) placed.push({ id: h.id, ...range });
  }
  placed.sort((a, b) => a.start - b.start);
  const out: PlacedHighlight[] = [];
  for (const p of placed) {
    const last = out[out.length - 1];
    if (last && p.start < last.end) continue;
    out.push(p);
  }
  return out;
}

export async function itemHighlights(itemId: string): Promise<Highlight[]> {
  return (await db.highlights.where("itemId").equals(itemId).toArray()).sort((a, b) => a.start - b.start);
}

/** Adds a highlight. The range is trimmed to the words; one that overlaps another is refused. */
export async function addHighlight(item: Pick<Item, "id" | "content">, start: number, end: number, comment = ""): Promise<Highlight | null> {
  let s = Math.max(0, Math.min(start, end));
  let e = Math.min(item.content.length, Math.max(start, end));
  while (s < e && /\s/.test(item.content[s] ?? "")) s += 1;
  while (e > s && /\s/.test(item.content[e - 1] ?? "")) e -= 1;
  if (e <= s) return null;
  const existing = placeHighlights(item.content, await itemHighlights(item.id));
  if (existing.some((h) => s < h.end && e > h.start)) return null;
  const now = Date.now();
  const row: Highlight = { id: crypto.randomUUID(), itemId: item.id, start: s, end: e, text: item.content.slice(s, e), comment: comment.trim(), createdAt: now, updatedAt: now };
  await db.highlights.add(row);
  return row;
}

export async function setHighlightComment(id: string, comment: string): Promise<void> {
  await db.highlights.update(id, { comment: comment.trim(), updatedAt: Date.now() });
}

export async function removeHighlight(id: string): Promise<void> {
  await db.highlights.delete(id);
}

export interface HighlightWithItem {
  highlight: Highlight;
  item: Item;
  /** False when the highlighted words are no longer in the item. */
  found: boolean;
}

/** Every highlight, newest first, filtered by words in the highlight, its comment or the item title. */
export async function searchHighlights(query = "", limit = 500): Promise<HighlightWithItem[]> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const rows = await db.highlights.orderBy("createdAt").reverse().toArray();
  const items = new Map<string, Item | null>();
  const out: HighlightWithItem[] = [];
  for (const highlight of rows) {
    if (!items.has(highlight.itemId)) items.set(highlight.itemId, (await db.items.get(highlight.itemId)) ?? null);
    const item = items.get(highlight.itemId);
    if (!item || item.deletedAt !== null) continue;
    const hay = `${highlight.text}\n${highlight.comment}\n${item.title}`.toLowerCase();
    if (!words.every((word) => hay.includes(word))) continue;
    out.push({ highlight, item, found: resolveHighlight(item.content, highlight) !== null });
    if (out.length >= limit) break;
  }
  return out;
}
