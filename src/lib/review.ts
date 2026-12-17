import { db, getSetting, setSetting, type Item } from "./db";
import { localDay } from "./items";

/* On this day and the daily "rediscover" item (feature 36). */

export interface DayWindow {
  start: number;
  end: number;
  monthsAgo: number;
}

/**
 * Today's date in each earlier month, back to the first capture. A month that has no such
 * day (the 31st in April) is skipped rather than moved.
 */
export function earlierSameDays(now: Date, earliest: number, maxMonths = 240): DayWindow[] {
  const windows: DayWindow[] = [];
  const day = now.getDate();
  for (let monthsAgo = 1; monthsAgo <= maxMonths; monthsAgo += 1) {
    const start = new Date(now.getFullYear(), now.getMonth() - monthsAgo, day);
    const end = new Date(now.getFullYear(), now.getMonth() - monthsAgo, day + 1);
    if (end.getTime() <= earliest) break;
    if (start.getDate() !== day) continue;
    windows.push({ start: start.getTime(), end: end.getTime(), monthsAgo });
  }
  return windows;
}

export function agoLabel(monthsAgo: number): string {
  const years = Math.floor(monthsAgo / 12);
  const months = monthsAgo % 12;
  const y = years > 0 ? `${years} ${years === 1 ? "year" : "years"}` : "";
  const m = months > 0 ? `${months} ${months === 1 ? "month" : "months"}` : "";
  return `${[y, m].filter(Boolean).join(", ")} ago`;
}

function worthShowing(item: Item): boolean {
  if (item.deletedAt !== null || item.status === "archived") return false;
  if (item.type === "journal" && item.content.trim() === "") return false;
  return item.sourceMeta["digest"] === undefined;
}

export interface Memory {
  label: string;
  monthsAgo: number;
  items: Item[];
}

/** Items captured on this date in earlier years (first) and earlier months. */
export async function onThisDay(now = new Date()): Promise<Memory[]> {
  const first = await db.items.orderBy("capturedAt").first();
  if (!first) return [];
  const memories: Memory[] = [];
  for (const window of earlierSameDays(now, first.capturedAt)) {
    const items = (
      await db.items.where("capturedAt").between(window.start, window.end, true, false).toArray()
    ).filter(worthShowing);
    if (items.length > 0) memories.push({ label: agoLabel(window.monthsAgo), monthsAgo: window.monthsAgo, items: items.slice(0, 5) });
  }
  const wholeYears = (memory: Memory) => (memory.monthsAgo % 12 === 0 ? 0 : 1);
  return memories.sort((a, b) => wholeYears(a) - wholeYears(b) || a.monthsAgo - b.monthsAgo);
}

const DAY_MS = 86_400_000;

/**
 * One older item picked at random; the same one all day. Null until something is a week old.
 * It saves its pick, so call it from an effect, never from inside a live query (those are read-only).
 */
export async function rediscover(exclude: ReadonlySet<string> = new Set(), now = new Date(), random: () => number = Math.random): Promise<Item | null> {
  const today = localDay(now);
  const saved = await getSetting<{ day: string; id: string } | null>("rediscover", null);
  if (saved?.day === today) {
    const item = await db.items.get(saved.id);
    if (item && worthShowing(item) && !exclude.has(item.id)) return item;
  }
  const older = () => db.items.where("capturedAt").below(now.getTime() - 7 * DAY_MS);
  const count = await older().count();
  for (let attempt = 0; attempt < 8 && count > 0; attempt += 1) {
    const item = await older().offset(Math.floor(random() * count)).first();
    if (item && worthShowing(item) && !exclude.has(item.id)) {
      await setSetting("rediscover", { day: today, id: item.id });
      return item;
    }
  }
  return null;
}
