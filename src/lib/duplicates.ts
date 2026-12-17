import { db, type Item } from "./db";
import { detectCapture } from "./detect";
import { deleteItem, hashText, updateItem } from "./items";
import { createStore } from "./store";
import { normalizeUrl } from "./urls";

/* Duplicate detection (feature 19): the same address, the same text, or (after embedding)
   nearly the same meaning. */

export async function findUrlDuplicate(url: string, exceptId?: string): Promise<Item | null> {
  const target = normalizeUrl(url);
  const matches = await db.items
    .where("url")
    .above("")
    .filter((item) => item.deletedAt === null && item.id !== exceptId && !!item.url && normalizeUrl(item.url) === target)
    .sortBy("createdAt");
  return matches[0] ?? null;
}

/** Checked before saving, so an obvious repeat never reaches the Inbox unasked. */
export async function findDuplicateForCapture(raw: string): Promise<Item | null> {
  const detected = detectCapture(raw);
  if (detected.url) return findUrlDuplicate(detected.url);
  const hash = await hashText(`${detected.title}\n\n${detected.content}`);
  const same = await db.items
    .where("contentHash")
    .equals(hash)
    .filter((item) => item.deletedAt === null)
    .sortBy("createdAt");
  return same[0] ?? null;
}

/** Folds a newer item into the older one and removes the newer one. */
export async function mergeItems(keepId: string, removeId: string): Promise<void> {
  const [keep, remove] = await Promise.all([db.items.get(keepId), db.items.get(removeId)]);
  if (!keep || !remove) return;
  const extra = remove.content.trim();
  const content = extra && !keep.content.includes(extra) ? `${keep.content.trimEnd()}\n\n${extra}`.trim() : keep.content;
  await updateItem(keepId, {
    content,
    tags: [...new Set([...keep.tags, ...remove.tags])],
    pinned: keep.pinned || remove.pinned ? 1 : 0,
    favorite: keep.favorite || remove.favorite ? 1 : 0,
  });
  await deleteItem(removeId);
}

/** Marks the older item as touched when a repeat capture is merged into it before saving. */
export async function touchItem(id: string): Promise<void> {
  await updateItem(id, {});
}

export interface DuplicatePrompt {
  existing: Item;
  /** Save the new one anyway. */
  onKeepBoth: () => void;
  onMerge: () => void;
  onCancel: () => void;
}

export const duplicatePrompt = createStore<DuplicatePrompt | null>(null);
