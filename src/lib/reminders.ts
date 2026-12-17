import { db, type Item, type Reminder } from "./db";

/* Reminders (feature 20). One open reminder per item. Nothing leaves the device: a reminder
   can only ring while the app is open in a tab. */

export interface ReminderPreset {
  key: "later" | "tomorrow" | "week";
  label: string;
  at: number;
}

function at9(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 9, 0, 0, 0).getTime();
}

/** Later today (in 3 hours, or in 1 hour late in the evening), tomorrow 9:00, same day next week 9:00. */
export function reminderPresets(now = new Date()): ReminderPreset[] {
  const later = new Date(now.getTime() + (now.getHours() >= 20 ? 1 : 3) * 3_600_000);
  later.setSeconds(0, 0);
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const week = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7);
  return [
    { key: "later", label: "Later today", at: later.getTime() },
    { key: "tomorrow", label: "Tomorrow", at: at9(tomorrow) },
    { key: "week", label: "Next week", at: at9(week) },
  ];
}

/** "Today, 6:00 PM", "Tomorrow, 9:00 AM" or a date. */
export function describeDue(at: number, now = new Date()): string {
  const date = new Date(at);
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOf(date) - startOf(now)) / 86_400_000);
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (days === 0) return `Today, ${time}`;
  if (days === 1) return `Tomorrow, ${time}`;
  if (days === -1) return `Yesterday, ${time}`;
  const day = date.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
  return `${day}, ${time}`;
}

/** Sets the item's reminder, replacing an open one. */
export async function setReminder(itemId: string, dueAt: number): Promise<Reminder> {
  const now = Date.now();
  const reminder: Reminder = { id: crypto.randomUUID(), itemId, dueAt, done: 0, notifiedAt: null, createdAt: now, updatedAt: now };
  await db.transaction("rw", db.reminders, async () => {
    await db.reminders.where("itemId").equals(itemId).filter((row) => row.done === 0).delete();
    await db.reminders.add(reminder);
  });
  return reminder;
}

export async function activeReminder(itemId: string): Promise<Reminder | null> {
  const rows = await db.reminders.where("itemId").equals(itemId).filter((row) => row.done === 0).toArray();
  return rows[0] ?? null;
}

export async function clearReminder(itemId: string): Promise<void> {
  await db.reminders.where("itemId").equals(itemId).filter((row) => row.done === 0).delete();
}

export async function completeReminder(id: string): Promise<void> {
  await db.reminders.update(id, { done: 1, updatedAt: Date.now() });
}

export async function snoozeReminder(id: string, dueAt: number): Promise<void> {
  await db.reminders.update(id, { dueAt, notifiedAt: null, updatedAt: Date.now() });
}

export interface ReminderWithItem {
  reminder: Reminder;
  item: Item;
}

async function withItems(rows: Reminder[]): Promise<ReminderWithItem[]> {
  const items = await db.items.bulkGet(rows.map((row) => row.itemId));
  const out: ReminderWithItem[] = [];
  rows.forEach((reminder, index) => {
    const item = items[index];
    if (item && item.deletedAt === null) out.push({ reminder, item });
  });
  return out.sort((a, b) => a.reminder.dueAt - b.reminder.dueAt);
}

/** Open reminders whose time has come (items in the Trash stay quiet). */
export async function dueReminders(now = Date.now()): Promise<ReminderWithItem[]> {
  return withItems(await db.reminders.where("dueAt").belowOrEqual(now).filter((row) => row.done === 0).toArray());
}

/** Open reminders still ahead, soonest first. */
export async function upcomingReminders(now = Date.now(), until = Infinity): Promise<ReminderWithItem[]> {
  return withItems(await db.reminders.where("dueAt").above(now).filter((row) => row.done === 0 && row.dueAt <= until).toArray());
}

/** Due reminders that haven't rung yet; marks them as rung so each rings once. */
export async function takeUnannounced(now = Date.now()): Promise<ReminderWithItem[]> {
  const fresh = (await dueReminders(now)).filter(({ reminder }) => reminder.notifiedAt === null);
  if (fresh.length > 0) {
    await db.reminders.bulkUpdate(fresh.map(({ reminder }) => ({ key: reminder.id, changes: { notifiedAt: now } })));
  }
  return fresh;
}

export function notificationsState(): "granted" | "denied" | "default" | "unsupported" {
  return typeof Notification === "undefined" ? "unsupported" : Notification.permission;
}

/** Asks once, from a click. Returns whether notifications may be shown. */
export async function askNotifications(): Promise<boolean> {
  if (typeof Notification === "undefined") return false;
  if (Notification.permission === "granted") return true;
  if (Notification.permission === "denied") return false;
  try {
    return (await Notification.requestPermission()) === "granted";
  } catch {
    return false;
  }
}

/** Shows a system notification when allowed; quietly does nothing otherwise. */
export function notify(title: string, body: string, onClick?: () => void): boolean {
  if (notificationsState() !== "granted") return false;
  try {
    const note = new Notification(title, { body, icon: "/icon-192.png", tag: `second-brain:${title}` });
    note.onclick = () => {
      window.focus();
      onClick?.();
      note.close();
    };
    return true;
  } catch {
    return false;
  }
}
