import { db, getSetting, ITEM_TYPES, setSetting, type Item, type ItemType } from "./db";
import { createItem, localDay, stableId } from "./items";

/* Insights (feature 22): everything is counted on the device from the items themselves. */

const DAY = 86_400_000;

export interface HeatDay {
  day: string;
  count: number;
  /** 0 (nothing) to 4 (the busiest days), for the shade. */
  level: number;
}

export interface Insights {
  total: number;
  /** Weeks, oldest first; each has 7 entries, Monday to Sunday (null outside the 12 months). */
  weeks: (HeatDay | null)[][];
  activeDays: number;
  byType: { type: ItemType; count: number }[];
  topTags: { tag: string; count: number }[];
  /** Captures per weekday, Monday first. */
  weekdays: { label: string; count: number }[];
  busiest: { day: string; count: number }[];
  longestStreak: number;
}

function counted(item: Item): boolean {
  if (item.deletedAt !== null || item.sourceMeta["digest"] !== undefined || item.sourceMeta["recap"] !== undefined) return false;
  return !(item.type === "journal" && item.content.trim() === "");
}

export function heatLevel(count: number, max: number): number {
  if (count <= 0) return 0;
  if (max <= 1) return 4;
  return Math.min(4, Math.max(1, Math.ceil((count / max) * 4)));
}

/** Pure: the numbers for the Insights screen from a list of items. */
export function computeInsights(items: Item[], now = new Date()): Insights {
  const live = items.filter(counted);
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const start = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate() + 1);
  const perDay = new Map<string, number>();
  const types = new Map<ItemType, number>();
  const tags = new Map<string, number>();
  const weekdayCounts = [0, 0, 0, 0, 0, 0, 0];
  for (const item of live) {
    types.set(item.type, (types.get(item.type) ?? 0) + 1);
    for (const tag of item.tags) tags.set(tag, (tags.get(tag) ?? 0) + 1);
    const date = new Date(item.capturedAt);
    weekdayCounts[(date.getDay() + 6) % 7] = (weekdayCounts[(date.getDay() + 6) % 7] ?? 0) + 1;
    if (item.capturedAt >= start.getTime() && item.capturedAt < end.getTime() + DAY) {
      const key = localDay(date);
      perDay.set(key, (perDay.get(key) ?? 0) + 1);
    }
  }
  const max = Math.max(0, ...perDay.values());
  // Columns are weeks starting on Monday; the first and last may be partial.
  const first = new Date(start.getFullYear(), start.getMonth(), start.getDate() - ((start.getDay() + 6) % 7));
  const weeks: (HeatDay | null)[][] = [];
  let longest = 0;
  let run = 0;
  for (let cursor = new Date(first); cursor.getTime() <= end.getTime(); ) {
    const week: (HeatDay | null)[] = [];
    for (let d = 0; d < 7; d += 1) {
      const inRange = cursor.getTime() >= start.getTime() && cursor.getTime() <= end.getTime();
      if (!inRange) week.push(null);
      else {
        const key = localDay(cursor);
        const count = perDay.get(key) ?? 0;
        week.push({ day: key, count, level: heatLevel(count, max) });
        run = count > 0 ? run + 1 : 0;
        longest = Math.max(longest, run);
      }
      cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 1);
    }
    weeks.push(week);
  }
  const labels = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  return {
    total: live.length,
    weeks,
    activeDays: perDay.size,
    byType: ITEM_TYPES.map((type) => ({ type, count: types.get(type) ?? 0 })).filter((row) => row.count > 0).sort((a, b) => b.count - a.count),
    topTags: [...tags.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)).slice(0, 12),
    weekdays: labels.map((label, index) => ({ label, count: weekdayCounts[index] ?? 0 })),
    busiest: [...perDay.entries()].map(([day, count]) => ({ day, count })).sort((a, b) => b.count - a.count || b.day.localeCompare(a.day)).slice(0, 5),
    longestStreak: longest,
  };
}

/* ---------- monthly recap ---------- */

export interface Month {
  start: number;
  end: number;
  /** YYYY-MM */
  key: string;
  label: string;
}

/** The most recent month that has fully ended. */
export function lastMonth(now: Date): Month {
  const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const end = new Date(now.getFullYear(), now.getMonth(), 1);
  return {
    start: start.getTime(),
    end: end.getTime(),
    key: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}`,
    label: start.toLocaleDateString(undefined, { month: "long", year: "numeric" }),
  };
}

const TYPE_WORDS: Record<ItemType, string> = { note: "notes", link: "links", message: "messages", pdf: "PDFs", image: "images", voice: "voice memos", code: "code snippets", journal: "journal pages" };
const plain = (text: string) => text.replace(/[[\]|]/g, " ").replace(/\s+/g, " ").trim();

/** Pure: the text of a month's recap. */
export function buildRecap(month: Month, items: Item[], extra: { highlights: number; cardsReviewedDays?: number } = { highlights: 0 }): string {
  const insights = computeInsights(items, new Date(month.end - 1));
  const perDay = new Map<string, number>();
  for (const item of items) perDay.set(localDay(new Date(item.capturedAt)), (perDay.get(localDay(new Date(item.capturedAt))) ?? 0) + 1);
  const best = [...perDay.entries()].sort((a, b) => b[1] - a[1])[0];
  const lines = [
    `In ${month.label} you saved ${items.length} ${items.length === 1 ? "item" : "items"} on ${perDay.size} ${perDay.size === 1 ? "day" : "days"}.`,
    "",
    "## By type",
    ...insights.byType.map((row) => `- ${row.count} ${TYPE_WORDS[row.type]}`),
  ];
  if (insights.topTags.length > 0) lines.push("", "## Top tags", ...insights.topTags.slice(0, 8).map((row) => `- #${row.tag} (${row.count})`));
  if (best) {
    const date = new Date(`${best[0]}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
    lines.push("", "## Busiest day", `- ${date}: ${best[1]} ${best[1] === 1 ? "capture" : "captures"}`);
  }
  if (extra.highlights > 0) lines.push("", "## Highlights", `- ${extra.highlights} ${extra.highlights === 1 ? "passage" : "passages"} highlighted`);
  const pinned = items.filter((item) => item.pinned || item.favorite).slice(0, 10);
  if (pinned.length > 0) lines.push("", "## Pinned and favorites", ...pinned.map((item) => `- [[${plain(item.title) || "Untitled"}]]`));
  const titled = items.filter((item) => plain(item.title)).sort((a, b) => b.capturedAt - a.capturedAt);
  lines.push("", "## Everything from the month", ...titled.slice(0, 40).map((item) => `- [[${plain(item.title)}]]`));
  if (titled.length > 40) lines.push(`- and ${titled.length - 40} more`);
  return lines.join("\n");
}

/** Writes last month's recap once, on the first open of a new month. Null when there is nothing to write. */
export async function maybeWriteRecap(now = new Date()): Promise<Item | null> {
  const month = lastMonth(now);
  if ((await getSetting<string | null>("recapMonth", null)) === month.key) return null;
  try {
    const id = await stableId(`recap:${month.key}`);
    if (await db.items.get(id)) return null;
    const items = (await db.items.where("capturedAt").between(month.start, month.end, true, false).toArray()).filter(counted);
    if (items.length === 0) return null;
    const highlights = await db.highlights.where("createdAt").between(month.start, month.end, true, false).count();
    return await createItem({
      id,
      type: "note",
      title: `Monthly recap · ${month.label}`,
      content: buildRecap(month, items, { highlights }),
      tags: ["recap"],
      status: "processed",
      sourceMeta: { recap: month.key },
    });
  } catch {
    return null;
  } finally {
    await setSetting("recapMonth", month.key);
  }
}

export async function latestRecap(): Promise<Item | null> {
  const recaps = await db.items.where("tags").equals("recap").filter((item) => item.deletedAt === null && item.sourceMeta["recap"] !== undefined).toArray();
  return recaps.sort((a, b) => String(b.sourceMeta["recap"]).localeCompare(String(a.sourceMeta["recap"])))[0] ?? null;
}
