import Dexie from "dexie";

import { itemChunks } from "../chunk";
import { db, type Chunk, type Item } from "../db";
import { emitItemEvent, onItemEvent } from "../events";
import { dot, isDuplicateScore } from "../rank";
import { createStore } from "../store";

/*
 * Semantic index: a background queue embeds items in a Web Worker and keeps the vectors
 * in memory for brute-force cosine search. Saving never waits for it, and an item is
 * re-embedded only when its contentHash changes (spec §4).
 */

export interface EmbedStatus {
  phase: "idle" | "loading" | "indexing" | "unavailable";
  /** Model download progress, 0..1, while loading. */
  progress: number | null;
  done: number;
  total: number;
  modelReady: boolean;
  /** Number of items with vectors; changes whenever the index does. */
  indexed: number;
}

export const embedStatus = createStore<EmbedStatus>({
  phase: "idle",
  progress: null,
  done: 0,
  total: 0,
  modelReady: false,
  indexed: 0,
});

interface Vec {
  position: number;
  vec: Float32Array;
}

const vectors = new Map<string, Vec[]>();
const queue: string[] = [];
const queued = new Set<string>();
/** Fresh captures, checked for near-duplicates once embedded. */
const fresh = new Set<string>();
let running = false;
let started = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

/* ---------- worker ---------- */

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (v: Float32Array[]) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  const created = new Worker(new URL("./embed.worker.ts", import.meta.url), { type: "module" });
  created.onmessage = (event: MessageEvent) => {
    const message = event.data as
      | { type: "progress"; progress: number }
      | { type: "ready" }
      | { type: "result"; id: number; data: Float32Array; dim: number }
      | { type: "error"; id: number };
    if (message.type === "progress") {
      if (!embedStatus.get().modelReady) {
        embedStatus.set((s) => ({ ...s, phase: "loading", progress: message.progress }));
      }
    } else if (message.type === "ready") {
      embedStatus.set((s) => ({ ...s, modelReady: true, progress: null }));
    } else if (message.type === "result") {
      const out: Float32Array[] = [];
      for (let i = 0; i + message.dim <= message.data.length; i += message.dim) {
        out.push(message.data.slice(i, i + message.dim));
      }
      pending.get(message.id)?.resolve(out);
      pending.delete(message.id);
    } else {
      pending.get(message.id)?.reject(new Error("embedding failed"));
      pending.delete(message.id);
    }
  };
  created.onerror = () => {
    for (const request of pending.values()) request.reject(new Error("embedding worker stopped"));
    pending.clear();
    created.terminate();
    if (worker === created) worker = null;
  };
  worker = created;
  return created;
}

function embedTexts(texts: string[]): Promise<Float32Array[]> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ id, texts });
  });
}

/* ---------- queue ---------- */

function enqueue(id: string): void {
  if (queued.has(id)) return;
  queued.add(id);
  queue.push(id);
  embedStatus.set((s) => ({ ...s, total: s.total + 1 }));
  // Callers may be inside a database read; the queue must not inherit that transaction.
  Dexie.ignoreTransaction(() => void run());
}

async function removeVectors(id: string): Promise<void> {
  vectors.delete(id);
  await db.transaction("rw", db.chunks, db.embedState, async () => {
    await db.chunks.where("itemId").equals(id).delete();
    await db.embedState.delete(id);
  });
}

async function embedItem(item: Item): Promise<void> {
  const chunks = itemChunks(item);
  if (chunks.length === 0) {
    await removeVectors(item.id);
    await db.embedState.put({ itemId: item.id, contentHash: item.contentHash });
    return;
  }
  const vecs: Float32Array[] = [];
  for (let i = 0; i < chunks.length; i += 16) {
    const batch = chunks.slice(i, i + 16).map((chunk) => `${item.title}\n${chunk.text}`);
    vecs.push(...(await embedTexts(batch)));
  }
  const rows: Chunk[] = chunks.map((chunk, i) => ({
    id: `${item.id}:${chunk.position}`,
    itemId: item.id,
    text: chunk.text,
    embedding: vecs[i] ?? new Float32Array(384),
    position: chunk.position,
  }));
  await db.transaction("rw", db.chunks, db.embedState, async () => {
    await db.chunks.where("itemId").equals(item.id).delete();
    await db.chunks.bulkAdd(rows);
    await db.embedState.put({ itemId: item.id, contentHash: item.contentHash });
  });
  vectors.set(
    item.id,
    rows.map((row) => ({ position: row.position, vec: row.embedding })),
  );
}

async function run(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (queue.length > 0) {
      const id = queue[0];
      if (!id) break;
      embedStatus.set((s) => ({ ...s, phase: s.modelReady ? "indexing" : "loading" }));
      const item = await db.items.get(id);
      if (!item || item.deletedAt !== null) await removeVectors(id);
      else await embedItem(item);
      queue.shift();
      queued.delete(id);
      embedStatus.set((s) => ({ ...s, phase: "indexing", done: s.done + 1, indexed: vectors.size }));

      if (fresh.delete(id)) {
        const match = mostSimilarItem(id);
        if (match && isDuplicateScore(match.score)) {
          emitItemEvent("duplicate", { newId: id, existingId: match.itemId, score: match.score });
        }
      }
    }
    embedStatus.set((s) => ({ ...s, phase: "idle", done: 0, total: 0, indexed: vectors.size }));
  } catch {
    // Usually the model could not be downloaded (offline). Keyword search keeps working.
    embedStatus.set((s) => ({ ...s, phase: "unavailable", progress: null }));
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = setTimeout(() => void run(), 60_000);
  } finally {
    running = false;
  }
}

/** Loads saved vectors, queues anything new or changed, and listens for future saves. */
export async function initEmbeddings(): Promise<void> {
  if (started || typeof Worker === "undefined") return;
  started = true;

  await db.chunks.each((chunk) => {
    const list = vectors.get(chunk.itemId) ?? [];
    list.push({ position: chunk.position, vec: chunk.embedding });
    vectors.set(chunk.itemId, list);
  });
  embedStatus.set((s) => ({ ...s, indexed: vectors.size }));

  onItemEvent("saved", ({ item, captured }) => {
    if (captured) fresh.add(item.id);
    void db.embedState.get(item.id).then((state) => {
      if (state?.contentHash !== item.contentHash) enqueue(item.id);
    });
  });
  onItemEvent("deleted", ({ id }) => void removeVectors(id).then(() => embedStatus.set((s) => ({ ...s, indexed: vectors.size }))));
  window.addEventListener("online", () => void run());

  const states = new Map<string, string>();
  await db.embedState.each((state) => void states.set(state.itemId, state.contentHash));
  await db.items.each((item) => {
    if (item.deletedAt === null && states.get(item.id) !== item.contentHash) enqueue(item.id);
  });
}

/** Throws away every vector and embeds everything again. */
export async function rebuildEmbeddings(): Promise<void> {
  vectors.clear();
  await db.transaction("rw", db.chunks, db.embedState, async () => {
    await db.chunks.clear();
    await db.embedState.clear();
  });
  embedStatus.set((s) => ({ ...s, indexed: 0 }));
  await db.items.each((item) => {
    if (item.deletedAt === null) enqueue(item.id);
  });
}

/* ---------- search ---------- */

export interface ChunkHit {
  itemId: string;
  position: number;
  score: number;
}

/** The question as a vector, or null when the semantic index can't help right now. */
export async function embedQuery(query: string, timeoutMs = 4000): Promise<Float32Array | null> {
  if (vectors.size === 0 || !query.trim() || embedStatus.get().phase === "unavailable") return null;
  try {
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs));
    const result = await Promise.race([embedTexts([query]), timeout]);
    return result?.[0] ?? null;
  } catch {
    return null;
  }
}

export function nearestChunks(query: Float32Array, limit: number, minScore = 0): ChunkHit[] {
  const hits: ChunkHit[] = [];
  for (const [itemId, list] of vectors) {
    for (const { position, vec } of list) {
      const score = dot(query, vec);
      if (score >= minScore) hits.push({ itemId, position, score });
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}

/** Every other item ranked by its closest passage to any passage of this item. */
function similarItems(itemId: string): { itemId: string; score: number }[] {
  const own = vectors.get(itemId);
  if (!own) return [];
  const out: { itemId: string; score: number }[] = [];
  for (const [otherId, list] of vectors) {
    if (otherId === itemId) continue;
    let best = -1;
    for (const a of own) for (const b of list) best = Math.max(best, dot(a.vec, b.vec));
    out.push({ itemId: otherId, score: best });
  }
  return out.sort((a, b) => b.score - a.score);
}

/** Related items (feature 17): the top 5 by embedding similarity. */
export function relatedItems(itemId: string, limit = 5, minScore = 0.2): { itemId: string; score: number }[] {
  return similarItems(itemId)
    .filter((hit) => hit.score >= minScore)
    .slice(0, limit);
}

export function mostSimilarItem(itemId: string): { itemId: string; score: number } | null {
  return similarItems(itemId)[0] ?? null;
}

/** One vector per embedded item (its first passage), newest items first, for suggested links in the graph. */
export function itemVectors(ids: string[], limit = 2000): [string, Float32Array][] {
  const out: [string, Float32Array][] = [];
  for (const id of ids) {
    const first = vectors.get(id)?.[0];
    if (first) out.push([id, first.vec]);
    if (out.length >= limit) break;
  }
  return out;
}
