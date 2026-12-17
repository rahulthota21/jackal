import Dexie from "dexie";

import { db, type Item, type Task } from "./db";
import { onItemEvent } from "./events";
import { successFeedback } from "./success";
import { updateItem } from "./items";
import { extractWikiLinks, parseTasks, setTaskDone } from "./wiki";

/*
 * Keeps the links table (feature 15) and the tasks table (feature 20) in step with item text.
 * Both are derived from the text, so they are rebuilt locally and never need to be synced.
 */

/** lowercase title → ids of items that link to a title nobody has yet. */
const unresolved = new Map<string, Set<string>>();

/** lowercase title → item id. Complete once rebuildDerived has run, so a miss needs no scan. */
const titles = new Map<string, string>();
let titlesComplete = false;

async function findByTitle(title: string): Promise<Item | null> {
  const key = title.trim().toLowerCase();
  const cached = titles.get(key);
  if (cached) {
    const item = await db.items.get(cached);
    if (item && item.deletedAt === null && item.title.trim().toLowerCase() === key) return item;
    titles.delete(key);
  } else if (titlesComplete) {
    return null;
  }
  const found = await db.items.filter((i) => i.deletedAt === null && i.title.trim().toLowerCase() === key).first();
  if (found) titles.set(key, found.id);
  return found ?? null;
}

const DUE = /\b(?:due|by)\s+(\d{4}-\d{2}-\d{2})\b|📅\s*(\d{4}-\d{2}-\d{2})/i;

function dueAt(text: string): number | null {
  const match = DUE.exec(text);
  const day = match?.[1] ?? match?.[2];
  if (!day) return null;
  const ms = new Date(`${day}T09:00:00`).getTime();
  return Number.isNaN(ms) ? null : ms;
}

export async function syncDerived(item: Item): Promise<void> {
  const targets = item.deletedAt === null ? extractWikiLinks(item.content) : [];
  const toIds: string[] = [];
  for (const target of targets) {
    const key = target.toLowerCase();
    const id = (await findByTitle(target))?.id;
    if (id && id !== item.id) {
      if (!toIds.includes(id)) toIds.push(id);
    } else if (!id) {
      const set = unresolved.get(key) ?? new Set<string>();
      set.add(item.id);
      unresolved.set(key, set);
    }
  }
  const tasks: Task[] =
    item.deletedAt === null
      ? parseTasks(item.content).map((task) => ({
          id: `${item.id}:${task.index}`,
          itemId: item.id,
          text: task.text,
          done: task.done ? 1 : 0,
          dueAt: dueAt(task.text),
        }))
      : [];
  await db.transaction("rw", db.links, db.tasks, async () => {
    await db.links.where("fromItemId").equals(item.id).delete();
    if (toIds.length > 0) await db.links.bulkPut(toIds.map((toItemId) => ({ fromItemId: item.id, toItemId })));
    await db.tasks.where("itemId").equals(item.id).delete();
    if (tasks.length > 0) await db.tasks.bulkPut(tasks);
  });
}

/** Rebuilds every link and task from scratch (after an import, or on first run of this version). */
export async function rebuildDerived(): Promise<void> {
  unresolved.clear();
  titles.clear();
  titlesComplete = false;
  const withMarkup: Item[] = [];
  await db.items.each((item) => {
    if (item.deletedAt !== null) return;
    const key = item.title.trim().toLowerCase();
    if (key && !titles.has(key)) titles.set(key, item.id);
    if (item.content.includes("[[") || item.content.includes("[ ]") || /\[[xX]\]/.test(item.content)) withMarkup.push(item);
  });
  titlesComplete = true;
  await db.links.clear();
  await db.tasks.clear();
  for (const item of withMarkup) await syncDerived(item);
}

let started = false;

export function initLinking(): void {
  if (started) return;
  started = true;
  void rebuildDerived().catch(() => undefined);
  onItemEvent("saved", ({ item }) => {
    // Saves often arrive from inside a transaction; this work needs its own.
    Dexie.ignoreTransaction(() => {
      void (async () => {
        const key = item.title.trim().toLowerCase();
        if (key && !titles.has(key)) titles.set(key, item.id);
        await syncDerived(item);
        // A note that was waiting for this title to exist can now be linked.
        const waiting = unresolved.get(item.title.trim().toLowerCase());
        if (!waiting || waiting.size === 0) return;
        unresolved.delete(item.title.trim().toLowerCase());
        for (const id of waiting) {
          const from = await db.items.get(id);
          if (from && from.id !== item.id) await syncDerived(from);
        }
      })().catch(() => undefined);
    });
  });
  onItemEvent("deleted", ({ id }) => {
    Dexie.ignoreTransaction(() => {
      void db
        .transaction("rw", db.links, db.tasks, async () => {
          await db.links.where("fromItemId").equals(id).delete();
          await db.links.where("toItemId").equals(id).delete();
          await db.tasks.where("itemId").equals(id).delete();
        })
        .catch(() => undefined);
    });
  });
}

/** Ticking a task anywhere rewrites the line in its item (feature 20). */
export async function toggleTask(task: Task): Promise<void> {
  const item = await db.items.get(task.itemId);
  if (!item) return;
  const index = Number(task.id.slice(task.id.lastIndexOf(":") + 1));
  const content = setTaskDone(item.content, index, task.done !== 1);
  if (content === null) return;
  await db.tasks.update(task.id, { done: task.done === 1 ? 0 : 1 });
  await updateItem(item.id, { content });
  if (task.done !== 1) void successFeedback();
}

export async function backlinks(itemId: string): Promise<Item[]> {
  const rows = await db.links.where("toItemId").equals(itemId).toArray();
  const items = await db.items.bulkGet(rows.map((row) => row.fromItemId));
  return items.filter((item): item is Item => !!item && item.deletedAt === null);
}

export async function outgoingLinks(item: Item): Promise<{ linked: Item[]; missing: string[] }> {
  const rows = await db.links.where("fromItemId").equals(item.id).toArray();
  const items = (await db.items.bulkGet(rows.map((row) => row.toItemId))).filter(
    (other): other is Item => !!other && other.deletedAt === null,
  );
  const known = new Set(items.map((other) => other.title.trim().toLowerCase()));
  const missing = extractWikiLinks(item.content).filter(
    (target) => !known.has(target.toLowerCase()) && target.toLowerCase() !== item.title.trim().toLowerCase(),
  );
  return { linked: items, missing };
}
