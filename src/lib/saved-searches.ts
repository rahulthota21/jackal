import { withDescendants } from "./collections";
import { db, type Collection, type SavedSearch } from "./db";
import { countItems, type ItemFilters } from "./items";
import { cleanSearch, type LibrarySearch } from "./library-search";

/* Saved searches (feature 18): a Library search with its filters, kept under a name. */

function dayStart(day: string): number | undefined {
  const ms = new Date(`${day}T00:00:00`).getTime();
  return Number.isNaN(ms) ? undefined : ms;
}

function dayEnd(day: string): number | undefined {
  const ms = new Date(`${day}T23:59:59.999`).getTime();
  return Number.isNaN(ms) ? undefined : ms;
}

/** The Library's address state as item filters. */
export function filtersFromSearch(search: LibrarySearch, collections: Collection[], semanticIds?: string[]): ItemFilters {
  return {
    q: search.q,
    semanticIds,
    type: search.type,
    tag: search.tag,
    source: search.source,
    status: search.status,
    collectionIds: search.collection ? withDescendants(collections, search.collection) : undefined,
    from: search.from ? dayStart(search.from) : undefined,
    to: search.to ? dayEnd(search.to) : undefined,
    pinned: search.show === "pinned",
    favorite: search.show === "favorites",
  };
}

function key(search: LibrarySearch): string {
  return JSON.stringify(Object.entries(cleanSearch(search)).sort(([a], [b]) => a.localeCompare(b)));
}

export function sameSearch(a: LibrarySearch, b: LibrarySearch): boolean {
  return key(a) === key(b);
}

export function isEmptySearch(search: LibrarySearch): boolean {
  return Object.keys(cleanSearch(search)).length === 0;
}

export async function listSavedSearches(): Promise<SavedSearch[]> {
  return db.savedSearches.orderBy("createdAt").toArray();
}

export async function saveSearch(name: string, search: LibrarySearch): Promise<SavedSearch> {
  const now = Date.now();
  const row: SavedSearch = {
    id: crypto.randomUUID(),
    name: name.trim() || "Untitled view",
    search: cleanSearch(search) as Record<string, string>,
    createdAt: now,
    updatedAt: now,
  };
  await db.savedSearches.add(row);
  return row;
}

export async function renameSavedSearch(id: string, name: string): Promise<void> {
  if (name.trim()) await db.savedSearches.update(id, { name: name.trim(), updatedAt: Date.now() });
}

export async function deleteSavedSearch(id: string): Promise<void> {
  await db.savedSearches.delete(id);
}

/** How many items a saved search matches right now. */
export async function countSavedSearch(saved: Pick<SavedSearch, "search">): Promise<number> {
  const collections = saved.search["collection"] ? await db.collections.toArray() : [];
  return countItems(filtersFromSearch(saved.search as LibrarySearch, collections));
}
