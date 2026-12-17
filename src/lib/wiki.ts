/* [[Wiki links]] (feature 15) and task lines (feature 20), read straight from an item's text. Pure. */

const WIKI = /\[\[([^[\]\n]+?)\]\]/g;

/** Link targets in order of appearance, without aliases ("|…") or headings ("#…"), de-duplicated. */
export function extractWikiLinks(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const match of text.matchAll(WIKI)) {
    const target = (match[1] ?? "").split("|")[0]?.split("#")[0]?.trim() ?? "";
    const key = target.toLowerCase();
    if (!target || seen.has(key)) continue;
    seen.add(key);
    out.push(target);
  }
  return out;
}

export interface TaskLine {
  /** Position among the item's tasks, starting at 0. */
  index: number;
  /** Line number in the text. */
  line: number;
  text: string;
  done: boolean;
}

const TASK = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s+)(.*)$/;

export function parseTasks(text: string): TaskLine[] {
  const out: TaskLine[] = [];
  const lines = text.split("\n");
  let fenced = false;
  lines.forEach((raw, line) => {
    if (/^\s*```/.test(raw)) fenced = !fenced;
    if (fenced) return;
    const match = TASK.exec(raw);
    if (!match) return;
    out.push({ index: out.length, line, text: (match[4] ?? "").trim(), done: match[2] !== " " });
  });
  return out;
}

/** Ticks or unticks the nth task and returns the new text; null when that task no longer exists. */
export function setTaskDone(text: string, index: number, done: boolean): string | null {
  const task = parseTasks(text)[index];
  if (!task) return null;
  const lines = text.split("\n");
  const raw = lines[task.line] ?? "";
  lines[task.line] = raw.replace(TASK, (_all, a: string, _mark: string, c: string, d: string) => `${a}${done ? "x" : " "}${c}${d}`);
  return lines.join("\n");
}

/** The unfinished "[[" the caret sits in, if any, for autocomplete. */
export function openWikiQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const start = before.lastIndexOf("[[");
  if (start === -1) return null;
  const query = before.slice(start + 2);
  if (query.includes("]]") || query.includes("\n") || query.length > 60) return null;
  return { start, query };
}
