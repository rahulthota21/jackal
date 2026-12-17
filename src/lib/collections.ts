import { db, type Collection } from "./db";

/* Nested collections (feature 14). */

export interface CollectionNode extends Collection {
  depth: number;
  path: string;
}

/** Flattens the tree depth-first, alphabetically within each level. */
export function flattenCollections(all: Collection[]): CollectionNode[] {
  const byParent = new Map<string | null, Collection[]>();
  const ids = new Set(all.map((c) => c.id));
  for (const c of all) {
    const parent = c.parentId && ids.has(c.parentId) ? c.parentId : null;
    const list = byParent.get(parent) ?? [];
    list.push(c);
    byParent.set(parent, list);
  }
  const out: CollectionNode[] = [];
  const walk = (parent: string | null, depth: number, prefix: string) => {
    const children = (byParent.get(parent) ?? []).sort((a, b) => a.name.localeCompare(b.name));
    for (const child of children) {
      const path = prefix ? `${prefix} / ${child.name}` : child.name;
      out.push({ ...child, depth, path });
      walk(child.id, depth + 1, path);
    }
  };
  walk(null, 0, "");
  return out;
}

/** A collection id plus every collection nested under it. */
export function withDescendants(all: Collection[], id: string): string[] {
  const out = [id];
  for (let i = 0; i < out.length; i += 1) {
    for (const c of all) {
      if (c.parentId === out[i] && !out.includes(c.id)) out.push(c.id);
    }
  }
  return out;
}

export async function createCollection(name: string, parentId: string | null = null): Promise<Collection | null> {
  const trimmed = name.trim();
  if (!trimmed) return null;
  const collection: Collection = { id: crypto.randomUUID(), name: trimmed, parentId, icon: null, updatedAt: Date.now() };
  await db.collections.add(collection);
  return collection;
}

export async function renameCollection(id: string, name: string): Promise<void> {
  const trimmed = name.trim();
  if (trimmed) await db.collections.update(id, { name: trimmed, updatedAt: Date.now() });
}

/** Removes a collection; its sub-collections move up one level and its items become unfiled. */
export async function removeCollection(id: string): Promise<void> {
  await db.transaction("rw", db.collections, db.items, async () => {
    const target = await db.collections.get(id);
    if (!target) return;
    await db.collections.where("parentId").equals(id).modify({ parentId: target.parentId, updatedAt: Date.now() });
    await db.items.where("collectionId").equals(id).modify({ collectionId: null, updatedAt: Date.now() });
    await db.collections.delete(id);
  });
}
