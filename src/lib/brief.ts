import { db, getSetting, setSetting, type Item } from "./db";
import { dueCards } from "./flashcards";
import { localDay } from "./items";
import { dueReminders, type ReminderWithItem } from "./reminders";
import { onThisDay, type Memory } from "./review";

/* Morning brief (feature 9): what today holds, built on the device from what is already saved. */

export interface Brief {
  day: string;
  memories: Memory[];
  cardsDue: number;
  openTasks: number;
  /** What was captured yesterday. */
  yesterday: Item[];
  reminders: ReminderWithItem[];
}

export async function buildBrief(now = new Date()): Promise<Brief> {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterdayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime();
  const yesterday = (await db.items.where("capturedAt").between(yesterdayStart, start, true, false).toArray()).filter(
    (item) => item.deletedAt === null && item.sourceMeta["digest"] === undefined && !(item.type === "journal" && item.content.trim() === ""),
  );
  const tasks = await db.tasks.where("done").equals(0).toArray();
  const taskItems = await db.items.bulkGet([...new Set(tasks.map((task) => task.itemId))]);
  const liveIds = new Set(taskItems.filter((item): item is Item => !!item && item.deletedAt === null && item.status !== "archived").map((item) => item.id));
  return {
    day: localDay(now),
    memories: await onThisDay(now),
    cardsDue: (await dueCards(now.getTime())).length,
    openTasks: tasks.filter((task) => liveIds.has(task.itemId)).length,
    yesterday,
    reminders: await dueReminders(now.getTime()),
  };
}

export function briefIsEmpty(brief: Brief): boolean {
  return brief.memories.length === 0 && brief.cardsDue === 0 && brief.openTasks === 0 && brief.yesterday.length === 0 && brief.reminders.length === 0;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** One line for the notification. */
export function briefSummary(brief: Brief): string {
  const parts = [
    brief.reminders.length > 0 ? count(brief.reminders.length, "reminder due", "reminders due") : "",
    brief.cardsDue > 0 ? count(brief.cardsDue, "card to review", "cards to review") : "",
    brief.openTasks > 0 ? count(brief.openTasks, "open task", "open tasks") : "",
    brief.yesterday.length > 0 ? count(brief.yesterday.length, "capture yesterday", "captures yesterday") : "",
    brief.memories.length > 0 ? "something from this day in the past" : "",
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : "Nothing waiting today. A good day to capture something new.";
}

export const BRIEF_TIME = "briefTime";
export const BRIEF_NOTIFIED = "briefNotifiedDay";
export const BRIEF_DISMISSED = "briefDismissedDay";

/** "07:30" → true once that time has passed today and today's brief hasn't been announced. */
export function briefIsDue(time: string | null, notifiedDay: string | null, now = new Date()): boolean {
  if (!time || !/^\d{2}:\d{2}$/.test(time)) return false;
  if (notifiedDay === localDay(now)) return false;
  const [h = 0, m = 0] = time.split(":").map(Number);
  return now.getHours() * 60 + now.getMinutes() >= h * 60 + m;
}

/** Returns today's brief when it is time to announce it (once a day), otherwise null. */
export async function takeBriefToAnnounce(now = new Date()): Promise<Brief | null> {
  const time = await getSetting<string | null>(BRIEF_TIME, null);
  if (!briefIsDue(time, await getSetting<string | null>(BRIEF_NOTIFIED, null), now)) return null;
  await setSetting(BRIEF_NOTIFIED, localDay(now));
  return buildBrief(now);
}

export async function dismissBrief(now = new Date()): Promise<void> {
  await setSetting(BRIEF_DISMISSED, localDay(now));
}
