import type { ItemType } from "./db";

/*
 * Smart paste (feature 2): decide what a pasted or typed capture is.
 * Pure and synchronous so saving stays instant; the code language is refined
 * afterwards with highlight.js auto-detection (see items.ts).
 */

export interface Detected {
  type: ItemType;
  title: string;
  content: string;
  url: string | null;
  senders?: string[];
}

const URL_ONLY = /^https?:\/\/[^\s]+$/i;

// 12/03/24, 9:41 PM - Asha: hi   |   [12/03/2024, 21:41:07] Asha: hi   |   12.03.24 21:41 - Asha: hi
const CHAT_DATED =
  /^\u200e?\[?\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4},?\s+\d{1,2}[:.]\d{2}(?:[:.]\d{2})?\s?(?:[AaPp]\.?\s?[Mm]\.?)?\]?\s?(?:-\s)?([^:]{1,40}):\s/;
// [21:41] Asha: hi   |   9:41 PM Asha: hi
const CHAT_TIMED = /^\[?\d{1,2}:\d{2}(?::\d{2})?\s?(?:[AaPp][Mm])?\]?\s(?:-\s)?([^:]{1,40}):\s/;
// Asha: hi
const CHAT_NAMED = /^([A-Z][\w .'-]{0,24}):\s\S/;

const CODE_LINE_START =
  /^\s*(import |from \S+ import |export |const |let |var |function |def |class |public |private |protected |static |async |return |if \(|for \(|while \(|switch \(|#include|#!\/|package |using |fn |func |SELECT |INSERT |UPDATE |DELETE |CREATE |<\?php|<!DOCTYPE|<\/?[a-z][\w-]*[\s>]|@\w+|\/\/ |\/\* |\$ )/;
const CODE_LINE_END = /[;{}]\s*$|\)\s*\{\s*$|=>\s*\{?\s*$|:\s*$/;
const CODE_INLINE = /=>|===|!==|&&|\|\||\w\(.*\)|\w+\.\w+\(|^\s{2,}\S|\w\s=\s\S|<\/\w+>/;

function nonBlankLines(text: string): string[] {
  return text.split(/\r?\n/).filter((line) => line.trim().length > 0);
}

export function firstLine(text: string, max = 80): string {
  const line = nonBlankLines(text)[0]?.trim() ?? "";
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

export function looksLikeCode(text: string): boolean {
  const trimmed = text.trim();
  if (/^```[\w-]*\r?\n[\s\S]*```$/.test(trimmed)) return true;
  const lines = nonBlankLines(trimmed);
  if (lines.length === 0) return false;
  let score = 0;
  for (const line of lines) {
    let lineScore = 0;
    if (CODE_LINE_START.test(line)) lineScore += 1;
    if (CODE_LINE_END.test(line) && !/[a-z],?\s\w+:\s*$/i.test(line)) lineScore += 1;
    if (CODE_INLINE.test(line)) lineScore += 0.5;
    score += Math.min(lineScore, 1.5);
  }
  const density = score / lines.length;
  // A lone line needs strong evidence; longer snippets need most lines to look like code.
  if (lines.length === 1) return density >= 1.5;
  return density >= 0.6;
}

/** Strips a surrounding ``` fence and returns the body plus the fence language, if any. */
export function unfence(text: string): { body: string; language: string | null } {
  const match = /^```([\w-]*)\r?\n([\s\S]*?)\r?\n?```$/.exec(text.trim());
  if (!match) return { body: text, language: null };
  return { body: match[2] ?? "", language: match[1] ? match[1] : null };
}

export function chatSenders(text: string): string[] | null {
  const lines = nonBlankLines(text);
  if (lines.length < 2) return null;

  const stamped: string[] = [];
  for (const line of lines) {
    const match = CHAT_DATED.exec(line) ?? CHAT_TIMED.exec(line);
    if (match?.[1]) stamped.push(match[1].trim());
  }
  if (stamped.length >= 2) return [...new Set(stamped)];

  if (lines.length < 3) return null;
  const named: string[] = [];
  for (const line of lines) {
    const match = CHAT_NAMED.exec(line);
    if (match?.[1]) named.push(match[1].trim());
  }
  const distinct = new Set(named);
  // "Key: value" lists have a different name on every line; a chat repeats its speakers.
  const repeats = named.length > distinct.size;
  if (named.length / lines.length >= 0.7 && repeats && distinct.size <= 8) return [...distinct];
  return null;
}

function linkTitle(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === "/" ? "" : parsed.pathname;
    const label = `${parsed.hostname.replace(/^www\./, "")}${path}`;
    return label.length > 80 ? `${label.slice(0, 79)}…` : label;
  } catch {
    return url;
  }
}

export function detectCapture(raw: string): Detected {
  const content = raw.replace(/\r\n/g, "\n").trim();

  if (URL_ONLY.test(content)) {
    return { type: "link", title: linkTitle(content), content: "", url: content };
  }

  const senders = chatSenders(content);
  if (senders) {
    const shown = senders.slice(0, 3).join(", ");
    const more = senders.length > 3 ? ` +${senders.length - 3}` : "";
    return { type: "message", title: `Chat with ${shown}${more}`, content, url: null, senders };
  }

  if (looksLikeCode(content)) {
    const { body } = unfence(content);
    return { type: "code", title: firstLine(body) || "Code snippet", content: body, url: null };
  }

  return { type: "note", title: firstLine(content) || "Untitled", content, url: null };
}

/** Tags are lowercase, without a leading #, with spaces turned into hyphens. */
export function normalizeTag(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, "")
    .toLowerCase()
    .replace(/[\s,]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
