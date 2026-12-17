import type { Item } from "./db";

/*
 * Chunking (spec §4): ~400-word chunks with ~50-word overlap. Each chunk is an exact
 * slice of the source text, so a citation can be found and highlighted in the item later.
 */

export const CHUNK_WORDS = 400;
export const CHUNK_OVERLAP = 50;

export interface TextChunk {
  position: number;
  text: string;
  start: number;
  end: number;
}

export function chunkText(text: string, size = CHUNK_WORDS, overlap = CHUNK_OVERLAP): TextChunk[] {
  const words = [...text.matchAll(/\S+/g)];
  const out: TextChunk[] = [];
  const step = Math.max(1, size - overlap);
  for (let i = 0; i < words.length; i += step) {
    const first = words[i];
    const last = words[Math.min(i + size, words.length) - 1];
    if (!first || !last) break;
    const start = first.index;
    const end = last.index + last[0].length;
    out.push({ position: out.length, text: text.slice(start, end), start, end });
    if (i + size >= words.length) break;
  }
  return out;
}

/** The text an item is searched and cited by: its content, or its title and address when it has none. */
export function itemText(item: Pick<Item, "title" | "content" | "url">): string {
  if (item.content.trim()) return item.content;
  return [item.title, item.url ?? ""].filter(Boolean).join("\n");
}

export function itemChunks(item: Pick<Item, "title" | "content" | "url">): TextChunk[] {
  return chunkText(itemText(item));
}

export function wordCount(text: string): number {
  return text.match(/\S+/g)?.length ?? 0;
}
