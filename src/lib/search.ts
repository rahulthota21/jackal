import MiniSearch from "minisearch";
import { db, type Item } from "./db";

/*
 * Instant keyword search (feature 21): an in-memory MiniSearch index over every
 * non-deleted item, built once on open and kept in step by the item functions.
 * Fuzzy + prefix matching, fully offline.
 */

interface IndexDoc {
  id: string;
  title: string;
  content: string;
  tags: string;
  url: string;
}

function toDoc(item: Item): IndexDoc {
  return {
    id: item.id,
    title: item.title,
    content: item.content,
    tags: item.tags.join(" "),
    url: item.url ?? "",
  };
}

function createIndex(): MiniSearch<IndexDoc> {
  return new MiniSearch<IndexDoc>({
    fields: ["title", "content", "tags", "url"],
    idField: "id",
    searchOptions: {
      prefix: true,
      fuzzy: 0.2,
      boost: { title: 3, tags: 2 },
      combineWith: "AND",
    },
  });
}

let index = createIndex();
let ready = false;
let building: Promise<void> | null = null;
let version = 0;
const listeners = new Set<() => void>();

function bump() {
  version += 1;
  for (const listener of listeners) listener();
}

export function subscribeSearch(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Changes whenever the index content changes; use it to re-run queries. */
export function searchVersion(): number {
  return version;
}

export function searchReady(): boolean {
  return ready;
}

export function initSearch(): Promise<void> {
  if (!building) {
    building = (async () => {
      const docs: IndexDoc[] = [];
      await db.items.each((item) => {
        if (item.deletedAt === null) docs.push(toDoc(item));
      });
      const fresh = createIndex();
      await fresh.addAllAsync(docs, { chunkSize: 500 });
      index = fresh;
      ready = true;
      bump();
    })();
  }
  return building;
}

export function indexItem(item: Item): void {
  if (!ready) return;
  if (index.has(item.id)) index.discard(item.id);
  if (item.deletedAt === null) index.add(toDoc(item));
  bump();
}

export function unindexItem(id: string): void {
  if (!ready) return;
  if (index.has(id)) index.discard(id);
  bump();
}

/** Ranked item ids for a query; empty when the query is blank. */
export function searchIds(query: string): string[] {
  const q = query.trim();
  if (!q || !ready) return [];
  return index.search(q).map((hit) => String(hit.id));
}

const STOP_WORDS = new Set(
  "a an and are about as at be been but by can did do does for from had has have how i in is it its me my of on or our so that the their them then there these they this to was we were what when where which who why will with you your".split(
    " ",
  ),
);

/** The meaningful words of a question, lowercased. */
export function queryTerms(query: string): string[] {
  return (query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(
    (word) => word.length > 1 && !STOP_WORDS.has(word),
  );
}

/** Ranked item ids for a natural-language question: any meaningful word may match. */
export function searchIdsLoose(query: string): string[] {
  const terms = queryTerms(query);
  if (terms.length === 0 || !ready) return [];
  // Short words must match exactly, or "car" would also find "care".
  return index
    .search(terms.join(" "), {
      combineWith: "OR",
      prefix: (term) => term.length > 3,
      fuzzy: (term) => (term.length > 4 ? 0.2 : false),
    })
    .map((hit) => String(hit.id));
}

/** Empties the index so initSearch() builds it again (after a restore, and in tests). */
export function resetSearch(): void {
  index = createIndex();
  ready = false;
  building = null;
}
