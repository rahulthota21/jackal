import { itemChunks } from "./chunk";
import { db, type Item, type ItemType } from "./db";
import { embedQuery, nearestChunks } from "./embed/engine";
import { rrf } from "./rank";
import { queryTerms, searchIdsLoose } from "./search";
import { parseTimeRange, type TimeRange } from "./time-range";

/* Retrieval for Ask (features 22, 23 and 25): the top passages by keyword and by meaning,
   fused with reciprocal rank fusion, limited to the period the question names. */

export interface Passage {
  n: number;
  itemId: string;
  position: number;
  title: string;
  type: ItemType;
  capturedAt: number;
  text: string;
}

export interface Retrieval {
  passages: Passage[];
  range: TimeRange | null;
}

function inRange(item: Item, range: TimeRange | null): boolean {
  if (item.deletedAt !== null) return false;
  return !range || (item.capturedAt >= range.from && item.capturedAt <= range.to);
}

/** The chunk of an item that mentions the most question words. */
function bestChunkPosition(item: Item, terms: string[]): number {
  let best = 0;
  let bestScore = -1;
  for (const chunk of itemChunks(item)) {
    const lower = chunk.text.toLowerCase();
    const score = terms.reduce((sum, term) => sum + (lower.includes(term) ? 1 : 0), 0);
    if (score > bestScore) {
      best = chunk.position;
      bestScore = score;
    }
  }
  return best;
}

export async function retrievePassages(question: string, limit = 8, now = new Date()): Promise<Retrieval> {
  const range = parseTimeRange(question, now);
  const terms = queryTerms(question);
  const items = new Map<string, Item>();
  const load = async (ids: string[]) => {
    const missing = [...new Set(ids)].filter((id) => !items.has(id));
    for (const item of await db.items.bulkGet(missing)) if (item) items.set(item.id, item);
  };

  // Keyword ranking: items first, then each item's best passage.
  const keywordIds = searchIdsLoose(question).slice(0, 200);
  await load(keywordIds);
  const keyword: string[] = [];
  for (const id of keywordIds) {
    const item = items.get(id);
    if (!item || !inRange(item, range)) continue;
    keyword.push(`${id}:${bestChunkPosition(item, terms)}`);
    if (keyword.length >= 30) break;
  }

  // Meaning ranking: nearest passages in the local embedding index.
  const semantic: string[] = [];
  const vector = await embedQuery(question);
  if (vector) {
    const hits = nearestChunks(vector, range ? 400 : 60, 0.2);
    await load(hits.map((hit) => hit.itemId));
    for (const hit of hits) {
      const item = items.get(hit.itemId);
      if (!item || !inRange(item, range)) continue;
      semantic.push(`${hit.itemId}:${hit.position}`);
      if (semantic.length >= 30) break;
    }
  }

  const keys = rrf([keyword, semantic]).slice(0, limit);

  // "What did I save yesterday?" has no topic words: fall back to the newest items in the period.
  if (range && keys.length < limit) {
    const recent = await db.items
      .where("capturedAt")
      .between(range.from, range.to, true, true)
      .reverse()
      .filter((item) => item.deletedAt === null)
      .limit(limit * 2)
      .toArray();
    for (const item of recent) {
      items.set(item.id, item);
      if (keys.length >= limit) break;
      if (!keys.some((key) => key.startsWith(`${item.id}:`))) keys.push(`${item.id}:0`);
    }
  }

  const passages: Passage[] = [];
  for (const key of keys) {
    const split = key.lastIndexOf(":");
    const itemId = key.slice(0, split);
    const position = Number(key.slice(split + 1));
    const item = items.get(itemId);
    if (!item) continue;
    const chunk = itemChunks(item)[position] ?? itemChunks(item)[0];
    if (!chunk) continue;
    passages.push({
      n: passages.length + 1,
      itemId,
      position: chunk.position,
      title: item.title || "Untitled",
      type: item.type,
      capturedAt: item.capturedAt,
      text: chunk.text,
    });
  }
  return { passages, range };
}

/** Below this similarity a passage is treated as unrelated, so a search can still come back empty. */
const LIBRARY_MIN_SCORE = 0.25;

/** Item ids ranked by meaning, for the Library's hybrid search. */
export async function semanticItemIds(query: string): Promise<string[]> {
  const vector = await embedQuery(query, 10_000);
  if (!vector) return [];
  const ids: string[] = [];
  for (const hit of nearestChunks(vector, 80, LIBRARY_MIN_SCORE)) {
    if (!ids.includes(hit.itemId)) ids.push(hit.itemId);
  }
  return ids;
}
