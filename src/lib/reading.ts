import { db, type ReadingPlace } from "./db";
import type { PlacedHighlight } from "./highlights";

/*
 * Reading mode (feature 25). The text is shown without its Markdown marks, but every piece
 * on screen is an exact slice of the item's content and knows where it starts, so a text
 * selection maps straight back to a character range (that is what a highlight stores).
 */

export interface Seg {
  /** Where this text starts in the item's content. */
  start: number;
  text: string;
  bold?: true;
  code?: true;
  href?: string;
  /** Title of a [[linked]] item. */
  wiki?: string;
  /** Id of the highlight covering this piece. */
  mark?: string;
}

export type BlockKind = "h1" | "h2" | "h3" | "p" | "li" | "oli" | "task" | "quote" | "code";

export interface Block {
  kind: BlockKind;
  start: number;
  end: number;
  segs: Seg[];
  /** For numbered items, the number as written; for tasks, whether it is ticked. */
  marker?: string;
  done?: boolean;
}

const INLINE = /\*\*([^*\n]+)\*\*|`([^`\n]+)`|\[\[([^\]\n]+)\]\]|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>)\]]+)/g;

function inline(text: string, base: number): Seg[] {
  const segs: Seg[] = [];
  let at = 0;
  const plain = (from: number, to: number) => {
    if (to > from) segs.push({ start: base + from, text: text.slice(from, to) });
  };
  for (const m of text.matchAll(INLINE)) {
    const i = m.index;
    plain(at, i);
    if (m[1] !== undefined) segs.push({ start: base + i + 2, text: m[1], bold: true });
    else if (m[2] !== undefined) segs.push({ start: base + i + 1, text: m[2], code: true });
    else if (m[3] !== undefined) segs.push({ start: base + i + 2, text: m[3], wiki: m[3].split("|")[0]?.trim() ?? m[3] });
    else if (m[4] !== undefined && m[5] !== undefined) segs.push({ start: base + i + 1, text: m[4], href: m[5] });
    else if (m[6] !== undefined) segs.push({ start: base + i, text: m[6], href: m[6] });
    at = i + m[0].length;
  }
  plain(at, text.length);
  return segs;
}

const SPECIAL = /^(\s*)(#{1,6}\s+|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d{1,3}[.)]\s+|>\s?)/;

/** Splits content into blocks for reading. Pure: the same text always gives the same blocks. */
export function readingBlocks(content: string): Block[] {
  const blocks: Block[] = [];
  const lines = content.split("\n");
  let offset = 0;
  let para: { start: number; end: number } | null = null;
  const flush = () => {
    if (!para) return;
    blocks.push({ kind: "p", start: para.start, end: para.end, segs: inline(content.slice(para.start, para.end), para.start) });
    para = null;
  };
  for (let n = 0; n < lines.length; n += 1) {
    const line = lines[n] ?? "";
    const lineStart = offset;
    offset += line.length + 1;
    const body = line.replace(/\r$/, "");
    if (/^\s*```/.test(body)) {
      flush();
      // Everything up to the closing fence is one block of code, shown as written.
      const codeStart = offset;
      let codeEnd = codeStart;
      let closed = false;
      for (n += 1; n < lines.length; n += 1) {
        const inner = lines[n] ?? "";
        if (/^\s*```/.test(inner)) {
          offset += inner.length + 1;
          closed = true;
          break;
        }
        codeEnd = offset + inner.length;
        offset += inner.length + 1;
      }
      const end = Math.min(closed ? codeEnd : content.length, content.length);
      if (end > codeStart) blocks.push({ kind: "code", start: codeStart, end, segs: [{ start: codeStart, text: content.slice(codeStart, end), code: true }] });
      continue;
    }
    if (!body.trim()) {
      flush();
      continue;
    }
    const special = SPECIAL.exec(body);
    if (!special) {
      if (para) para.end = lineStart + body.length;
      else para = { start: lineStart, end: lineStart + body.length };
      continue;
    }
    flush();
    const mark = special[2] ?? "";
    const textStart = lineStart + special[0].length;
    const text = body.slice(special[0].length);
    const base = { start: textStart, end: lineStart + body.length, segs: inline(text, textStart) };
    if (mark.startsWith("#")) {
      const level = mark.trim().length;
      blocks.push({ kind: level === 1 ? "h1" : level === 2 ? "h2" : "h3", ...base });
    } else if (/\[[ xX]\]/.test(mark)) blocks.push({ kind: "task", done: /\[[xX]\]/.test(mark), ...base });
    else if (/^\d/.test(mark)) blocks.push({ kind: "oli", marker: mark.trim(), ...base });
    else if (mark.startsWith(">")) blocks.push({ kind: "quote", ...base });
    else blocks.push({ kind: "li", ...base });
  }
  flush();
  return blocks;
}

/** Cuts the pieces of each block at highlight edges and marks the highlighted ones. */
export function markBlocks(blocks: Block[], highlights: PlacedHighlight[]): Block[] {
  if (highlights.length === 0) return blocks;
  return blocks.map((block) => {
    const hits = highlights.filter((h) => h.start < block.end && h.end > block.start);
    if (hits.length === 0) return block;
    const segs: Seg[] = [];
    for (const seg of block.segs) {
      let at = seg.start;
      const end = seg.start + seg.text.length;
      const piece = (from: number, to: number, mark?: string) => {
        if (to <= from) return;
        segs.push({ ...seg, start: from, text: seg.text.slice(from - seg.start, to - seg.start), ...(mark ? { mark } : {}) });
      };
      for (const h of hits) {
        if (h.end <= at || h.start >= end) continue;
        piece(at, Math.max(at, h.start));
        const to = Math.min(end, h.end);
        piece(Math.max(at, h.start), to, h.id);
        at = to;
      }
      piece(at, end);
    }
    return { ...block, segs };
  });
}

export const WORDS_PER_MINUTE = 230;

/** Estimated minutes to read a text, at least one. */
export function readingMinutes(text: string): number {
  const words = text.match(/\S+/g)?.length ?? 0;
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE));
}

export async function readingPlace(itemId: string): Promise<ReadingPlace | null> {
  return (await db.reading.get(itemId)) ?? null;
}

export async function saveReadingPlace(itemId: string, offset: number, progress: number): Promise<void> {
  await db.reading.put({ itemId, offset, progress: Math.max(0, Math.min(1, progress)), updatedAt: Date.now() });
}

/** Worth offering "continue where you left off": started, but not finished. */
export function canResume(place: ReadingPlace | null): place is ReadingPlace {
  return !!place && place.progress > 0.03 && place.progress < 0.97;
}
