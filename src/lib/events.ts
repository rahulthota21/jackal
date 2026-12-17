import type { Item } from "./db";

/* Item lifecycle events, so background work (embeddings, AI tagging) never blocks a save. */

export interface ItemEvents {
  /** An item was created or changed. `captured` is true for a brand-new capture. */
  saved: { item: Item; captured: boolean };
  deleted: { id: string };
  /** A fresh capture turned out to be nearly identical to an older item. */
  duplicate: { newId: string; existingId: string; score: number };
}

type Listener<K extends keyof ItemEvents> = (payload: ItemEvents[K]) => void;

const listeners: { [K in keyof ItemEvents]: Set<Listener<K>> } = {
  saved: new Set(),
  deleted: new Set(),
  duplicate: new Set(),
};

export function onItemEvent<K extends keyof ItemEvents>(type: K, listener: Listener<K>): () => void {
  listeners[type].add(listener);
  return () => listeners[type].delete(listener);
}

export function emitItemEvent<K extends keyof ItemEvents>(type: K, payload: ItemEvents[K]): void {
  for (const listener of listeners[type]) {
    try {
      listener(payload);
    } catch {
      // A background listener must never break a save.
    }
  }
}
