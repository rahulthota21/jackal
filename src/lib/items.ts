import { db, getSetting, setSetting, type Item, type ItemVersion, type ItemSource, type ItemStatus, type ItemType, type SourceMeta } from "./db";
import { detectCapture, normalizeTag } from "./detect";
import { emitItemEvent } from "./events";
import { rrf } from "./rank";
import { indexItem, initSearch, resetSearch, searchIds, unindexItem } from "./search";

/* All writes to items go through here so the hash, timestamps and search index stay in step. */

export async function hashText(text: string): Promise<string> {
  if (globalThis.crypto?.subtle) {
    const bytes = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  // Non-secure contexts have no SubtleCrypto: fall back to a simple FNV-1a hash.
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function contentHash(title: string, content: string, url: string | null): Promise<string> {
  return hashText(`${title}\n${url ?? ""}\n${content}`);
}

export interface NewItem {
  type: ItemType;
  title: string;
  content?: string;
  source?: ItemSource;
  url?: string | null;
  sourceMeta?: SourceMeta;
  fileRef?: string | null;
  tags?: string[];
  collectionId?: string | null;
  status?: ItemStatus;
  capturedAt?: number;
  id?: string;
  /** True for a fresh capture, which gets duplicate detection and AI tagging. */
  captured?: boolean;
}

/** A stable uuid-shaped id for a key, so the same thing imported twice lands on the same item. */
export async function stableId(key: string): Promise<string> {
  const hex = (await hashText(key)).padEnd(32, "0");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Stores an original file (image, PDF, recording) next to its item. */
export async function saveFile(itemId: string, blob: Blob, mime?: string, id: string = crypto.randomUUID()): Promise<string> {
  await db.files.put({ id, itemId, blob, mime: mime || blob.type || "application/octet-stream", size: blob.size, uploaded: 0 });
  return id;
}

export async function createItem(input: NewItem): Promise<Item> {
  const now = Date.now();
  const content = input.content ?? "";
  const url = input.url ?? null;
  const item: Item = {
    id: input.id ?? crypto.randomUUID(),
    type: input.type,
    title: input.title,
    content,
    source: input.source ?? "manual",
    url,
    sourceMeta: input.sourceMeta ?? {},
    fileRef: input.fileRef ?? null,
    summary: null,
    tags: input.tags ?? [],
    collectionId: input.collectionId ?? null,
    pinned: 0,
    favorite: 0,
    status: input.status ?? "inbox",
    createdAt: now,
    updatedAt: now,
    capturedAt: input.capturedAt ?? now,
    deletedAt: null,
    syncedAt: null,
    contentHash: await contentHash(input.title, content, url),
  };
  await db.items.add(item);
  indexItem(item);
  emitItemEvent("saved", { item, captured: input.captured ?? false });
  return item;
}

export type ItemPatch = Partial<Omit<Item, "id" | "createdAt" | "contentHash">>;

/* ---------- version history (the last 20 texts of each item) ---------- */

export const MAX_VERSIONS = 20;
/** While you keep typing, a new copy is taken at most this often. */
export const VERSION_GAP_MS = 5 * 60 * 1000;

async function snapshot(item: Item, force: boolean): Promise<void> {
  // Nothing written yet means nothing to lose.
  if (!item.content.trim()) return;
  const now = Date.now();
  const rows = await db.versions.where("itemId").equals(item.id).sortBy("savedAt");
  const last = rows[rows.length - 1];
  if (last && last.title === item.title && last.content === item.content) return;
  if (!force && last && now - last.savedAt < VERSION_GAP_MS) return;
  await db.versions.add({ id: crypto.randomUUID(), itemId: item.id, at: item.updatedAt, savedAt: now, title: item.title, content: item.content });
  const extra = rows.length + 1 - MAX_VERSIONS;
  if (extra > 0) await db.versions.bulkDelete(rows.slice(0, extra).map((row) => row.id));
}

/** Earlier texts of an item, newest first. */
export async function itemVersions(itemId: string): Promise<ItemVersion[]> {
  return (await db.versions.where("itemId").equals(itemId).sortBy("savedAt")).reverse();
}

/** Puts an earlier text back. The text it replaces is kept as a version, so this can be undone. */
export async function restoreVersion(versionId: string): Promise<Item | null> {
  const version = await db.versions.get(versionId);
  if (!version) return null;
  const current = await db.items.get(version.itemId);
  if (!current) return null;
  await snapshot(current, true);
  return updateItem(current.id, { title: version.title, content: version.content }, { keepVersion: false });
}

export async function updateItem(id: string, patch: ItemPatch, options: { keepVersion?: boolean } = {}): Promise<Item | null> {
  const current = await db.items.get(id);
  if (!current) return null;
  const next: Item = { ...current, ...patch, updatedAt: Date.now() };
  if ("title" in patch || "content" in patch || "url" in patch) {
    next.contentHash = await contentHash(next.title, next.content, next.url);
    if (options.keepVersion !== false && (next.title !== current.title || next.content !== current.content)) {
      await snapshot(current, false).catch(() => undefined);
    }
  }
  await db.items.put(next);
  indexItem(next);
  if (next.deletedAt === null) emitItemEvent("saved", { item: next, captured: false });
  else emitItemEvent("deleted", { id });
  return next;
}

/** Soft delete (so a merge with another device's backup doesn't bring it back); restore with restoreItem. */
export async function deleteItem(id: string): Promise<void> {
  await db.items.update(id, { deletedAt: Date.now(), updatedAt: Date.now() });
  unindexItem(id);
  emitItemEvent("deleted", { id });
}

export async function restoreItem(id: string): Promise<void> {
  await updateItem(id, { deletedAt: null });
}

/* ---------- Trash ---------- */

export const TRASH_DAYS = 30;
const PURGED_SETTING = "purgedItems";

/** Items in the Trash, most recently deleted first. */
export async function trashedItems(): Promise<Item[]> {
  const rows = await db.items.where("deletedAt").above(0).toArray();
  return rows.sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0));
}

/** Whole days until an item in the Trash is removed for good. */
export function trashDaysLeft(item: Pick<Item, "deletedAt">, now = Date.now()): number {
  if (item.deletedAt === null) return TRASH_DAYS;
  return Math.max(0, Math.ceil((item.deletedAt + TRASH_DAYS * 86_400_000 - now) / 86_400_000));
}

/** Ids removed for good, with the time, so merging an older backup doesn't bring them back. */
export async function purgedItems(): Promise<Record<string, number>> {
  return getSetting<Record<string, number>>(PURGED_SETTING, {});
}

/** Delete forever: the item and everything that hangs off it. */
export async function purgeItems(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  await db.transaction(
    "rw",
    [db.items, db.files, db.chunks, db.embedState, db.links, db.tasks, db.flashcards, db.versions, db.highlights, db.reminders, db.reading, db.facts, db.factState, db.settings],
    async () => {
      for (const table of [db.files, db.chunks, db.tasks, db.flashcards, db.versions, db.highlights, db.reminders, db.facts]) {
        await table.where("itemId").anyOf(ids).delete();
      }
      await db.links.where("fromItemId").anyOf(ids).delete();
      await db.links.where("toItemId").anyOf(ids).delete();
      await db.embedState.bulkDelete(ids);
      await db.reading.bulkDelete(ids);
      await db.factState.bulkDelete(ids);
      await db.items.bulkDelete(ids);
      const now = Date.now();
      const purged = await purgedItems();
      for (const id of ids) purged[id] = now;
      // A year is long enough to outlive any backup someone would still merge.
      for (const [id, at] of Object.entries(purged)) if (now - at > 365 * 86_400_000) delete purged[id];
      await setSetting(PURGED_SETTING, purged);
    },
  );
  for (const id of ids) {
    unindexItem(id);
    emitItemEvent("deleted", { id });
  }
  return ids.length;
}

export function purgeItem(id: string): Promise<number> {
  return purgeItems([id]);
}

/** Removes what has been in the Trash for 30 days. Runs when the app opens. */
export async function emptyExpiredTrash(now = Date.now()): Promise<number> {
  const cutoff = now - TRASH_DAYS * 86_400_000;
  const ids = await db.items.where("deletedAt").between(1, cutoff, true, true).primaryKeys();
  return purgeItems(ids);
}

export async function emptyTrash(): Promise<number> {
  return purgeItems(await db.items.where("deletedAt").above(0).primaryKeys());
}

/** Quick capture (features 1 and 2): detect the type, save to the Inbox, refine in the background. */
export interface CaptureExtra {
  capturedAt?: number;
  sourceMeta?: SourceMeta;
  title?: string;
}

export async function captureText(raw: string, source: ItemSource = "manual", extra: CaptureExtra = {}): Promise<Item | null> {
  if (!raw.trim()) return null;
  const detected = detectCapture(raw);
  const sourceMeta: SourceMeta = { ...extra.sourceMeta };
  if (detected.senders) sourceMeta.senders = detected.senders;
  // A link keeps its address and domain; nothing is fetched from the web.
  if (detected.type === "link" && detected.url) sourceMeta["domain"] = domainOf(detected.url);
  const item = await createItem({
    type: detected.type,
    title: extra.title || detected.title,
    content: detected.content,
    url: detected.url,
    source,
    sourceMeta,
    status: "inbox",
    captured: true,
    ...(extra.capturedAt ? { capturedAt: extra.capturedAt } : {}),
  });
  if (item.type === "code") void detectLanguage(item.id, raw);
  return item;
}

/** Runs after the save so capture is never blocked by language detection. */
async function detectLanguage(id: string, raw: string): Promise<void> {
  try {
    const fence = /^```([\w-]+)\r?\n/.exec(raw.trim());
    let language = fence?.[1] ?? null;
    if (!language) {
      const { default: hljs } = await import("highlight.js/lib/common");
      const item = await db.items.get(id);
      if (!item) return;
      language = hljs.highlightAuto(item.content.slice(0, 20_000)).language ?? null;
    }
    if (!language) return;
    const item = await db.items.get(id);
    if (!item) return;
    await updateItem(id, { sourceMeta: { ...item.sourceMeta, language } });
  } catch {
    // Language is a nicety; the snippet is already saved.
  }
}

/** Saves a file as an item straight away; its text (OCR, PDF pages, transcript) is added later. */
export async function captureBlob(
  type: "image" | "pdf" | "voice" | "note",
  file: Blob,
  name: string,
  source: ItemSource,
  extra: CaptureExtra = {},
): Promise<Item> {
  const itemId = crypto.randomUUID();
  const fileId = await saveFile(itemId, file, file.type);
  const pending = type === "image" ? "ocr" : type === "pdf" ? "pdf" : type === "voice" ? "transcribe" : null;
  return createItem({
    id: itemId,
    type,
    title: extra.title || name.replace(/\.[a-z0-9]{1,5}$/i, "") || TYPE_NAMES[type],
    source,
    fileRef: fileId,
    sourceMeta: { ...extra.sourceMeta, fileName: name, ...(pending ? { pending } : {}) },
    status: "inbox",
    ...(extra.capturedAt ? { capturedAt: extra.capturedAt } : {}),
  });
}

const TYPE_NAMES = { image: "Image", pdf: "PDF", voice: "Voice memo", note: "File" } as const;

export function captureImage(file: Blob, name: string, source: ItemSource = "paste"): Promise<Item> {
  return captureBlob("image", file, name || "Image", source);
}

/** Writes an item exactly as given (restore). The newer copy must already have been chosen. */
export async function applyItem(item: Item): Promise<void> {
  await db.items.put(item);
  indexItem(item);
  if (item.deletedAt === null) emitItemEvent("saved", { item, captured: false });
  else emitItemEvent("deleted", { id: item.id });
}

export function localDay(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** One stable id per calendar day, so two tabs, or two devices merged later, never make two journals. */
export function journalId(day: string): Promise<string> {
  return stableId(`second-brain:journal:${day}`);
}

/** Daily journal (feature 12): created on the first open of each day. */
export async function ensureTodayJournal(): Promise<Item> {
  const day = localDay();
  const id = await journalId(day);
  const existing = await db.items.get(id);
  if (existing) {
    if (existing.deletedAt !== null) await restoreItem(id);
    return existing;
  }
  const title = `Journal · ${new Date().toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  })}`;
  try {
    return await createItem({
      id,
      type: "journal",
      title,
      source: "manual",
      status: "processed",
      sourceMeta: { date: day },
    });
  } catch {
    // Another tab created it a moment earlier.
    const created = await db.items.get(id);
    if (created) return created;
    throw new Error("Could not create today's journal");
  }
}

export async function allTags(): Promise<string[]> {
  const keys = await db.items.orderBy("tags").uniqueKeys();
  return keys.map(String);
}

export function mergeTag(tags: string[], raw: string): string[] {
  const tag = normalizeTag(raw);
  if (!tag || tags.includes(tag)) return tags;
  return [...tags, tag];
}

export interface ItemFilters {
  q?: string | undefined;
  type?: string | undefined;
  tag?: string | undefined;
  /** Collection ids to match (a collection plus its descendants). */
  collectionIds?: string[] | undefined;
  source?: string | undefined;
  /** Item ids ranked by meaning; fused with the keyword ranking when a query is set. */
  semanticIds?: string[] | undefined;
  /** "active" hides archived items. */
  status?: string | undefined;
  from?: number | undefined;
  to?: number | undefined;
  pinned?: boolean | undefined;
  favorite?: boolean | undefined;
}

export function matchesFilters(item: Item, f: ItemFilters): boolean {
  if (item.deletedAt !== null) return false;
  if (f.type && item.type !== f.type) return false;
  if (f.source && item.source !== f.source) return false;
  if (f.tag && !item.tags.includes(f.tag)) return false;
  if (f.collectionIds && !(item.collectionId && f.collectionIds.includes(item.collectionId))) return false;
  const status = f.status ?? "active";
  if (status === "active" ? item.status === "archived" : status !== "all" && item.status !== status) return false;
  if (f.from !== undefined && item.capturedAt < f.from) return false;
  if (f.to !== undefined && item.capturedAt > f.to) return false;
  if (f.pinned && !item.pinned) return false;
  if (f.favorite && !item.favorite) return false;
  return true;
}

/** Library query (features 21 and 24): ranked by relevance with a query, newest first without. */
export async function queryItems(f: ItemFilters, limit: number): Promise<{ items: Item[]; more: boolean }> {
  const q = f.q?.trim();
  const out: Item[] = [];
  if (q) {
    // Hybrid search (feature 22): keyword and meaning rankings fused with reciprocal rank fusion.
    const keyword = searchIds(q);
    const ids = f.semanticIds?.length ? rrf([keyword, f.semanticIds]) : keyword;
    for (let i = 0; i < ids.length && out.length <= limit; i += 200) {
      const batch = await db.items.bulkGet(ids.slice(i, i + 200));
      for (const item of batch) {
        if (item && matchesFilters(item, f)) out.push(item);
      }
    }
  } else {
    const rows = await db.items
      .orderBy("capturedAt")
      .reverse()
      .filter((item) => matchesFilters(item, f))
      .limit(limit + 1)
      .toArray();
    out.push(...rows);
  }
  return { items: out.slice(0, limit), more: out.length > limit };
}

/** How many items match the filters (and the search words, when given). */
export async function countItems(f: ItemFilters): Promise<number> {
  const q = f.q?.trim();
  if (q) {
    const ids = searchIds(q);
    let count = 0;
    for (let i = 0; i < ids.length; i += 500) {
      for (const item of await db.items.bulkGet(ids.slice(i, i + 500))) if (item && matchesFilters(item, f)) count += 1;
    }
    return count;
  }
  return db.items.filter((item) => matchesFilters(item, f)).count();
}

/** Asks the browser to keep local data (spec §3) once, on first run, and remembers the answer. */
export async function requestPersistenceOnce(): Promise<void> {
  const asked = await getSetting<boolean | null>("storagePersistAsked", null);
  if (asked !== null) return;
  let granted = false;
  try {
    granted = (await navigator.storage?.persist?.()) ?? false;
  } catch {
    granted = false;
  }
  await setSetting("storagePersistAsked", true);
  await setSetting("storagePersisted", granted);
}

/** Many items at once, exactly as given, with no per-item events (restore). Follow with reindexAll(). */
export async function bulkApplyItems(items: Item[]): Promise<void> {
  await db.items.bulkPut(items);
}

/** Rebuilds the keyword index from the database after a bulk change. */
export async function reindexAll(): Promise<void> {
  resetSearch();
  await initSearch();
}

export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}
