import Dexie, { type Table } from "dexie";

/*
 * Local database (spec §4). IndexedDB is the only store: nothing is kept on a server.
 * Timestamps are epoch milliseconds so they index and merge well.
 * `pinned` / `favorite` are 0 | 1 because IndexedDB cannot index booleans.
 */

export type ItemType = "note" | "link" | "message" | "pdf" | "image" | "voice" | "code" | "journal";
export type ItemSource = "manual" | "paste" | "share" | "telegram" | "import" | "bookmarklet" | "extension";
export type ItemStatus = "inbox" | "processed" | "archived";
export type Flag = 0 | 1;

export const ITEM_TYPES: ItemType[] = [
  "note",
  "link",
  "message",
  "pdf",
  "image",
  "voice",
  "code",
  "journal",
];
export const ITEM_SOURCES: ItemSource[] = [
  "manual",
  "paste",
  "share",
  "telegram",
  "import",
  "bookmarklet",
  "extension",
];
export const ITEM_STATUSES: ItemStatus[] = ["inbox", "processed", "archived"];

export interface SourceMeta {
  sender?: string;
  senders?: string[];
  chatName?: string;
  fileName?: string;
  language?: string;
  /** Local calendar day (YYYY-MM-DD) for journal items. */
  date?: string;
  [key: string]: unknown;
}

export interface Item {
  id: string;
  type: ItemType;
  title: string;
  content: string;
  source: ItemSource;
  url: string | null;
  sourceMeta: SourceMeta;
  fileRef: string | null;
  summary: string | null;
  tags: string[];
  collectionId: string | null;
  pinned: Flag;
  favorite: Flag;
  status: ItemStatus;
  createdAt: number;
  updatedAt: number;
  /** When the original thing happened, e.g. the message date. */
  capturedAt: number;
  deletedAt: number | null;
  syncedAt: number | null;
  contentHash: string;
}

export interface FileRecord {
  id: string;
  itemId: string;
  blob: Blob;
  mime: string;
  size: number;
  /** Unused since the app became local-only; kept so older databases open unchanged. */
  uploaded?: Flag;
}

export interface Chunk {
  id: string;
  itemId: string;
  text: string;
  embedding: Float32Array;
  position: number;
}

export interface Collection {
  id: string;
  name: string;
  parentId: string | null;
  icon: string | null;
  /** Set on every change, so a merge knows which copy is newer. */
  updatedAt?: number;
}

export interface ItemLink {
  fromItemId: string;
  toItemId: string;
}

export interface Task {
  id: string;
  itemId: string;
  text: string;
  done: Flag;
  dueAt: number | null;
}

export interface Flashcard {
  id: string;
  itemId: string;
  front: string;
  back: string;
  ease: number;
  interval: number;
  repetitions: number;
  dueAt: number;
}

export interface AiProvider {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  enabled: Flag;
  order: number;
  dailyLimit: number | null;
  cooldownUntil: number | null;
  lastError: string | null;
  /** 1 once a direct call was blocked by the browser and the relay worked instead. */
  viaRelay?: Flag;
  /** Where to get a free key for this provider (shown as a link). */
  keyUrl?: string;
}

export interface AiUsage {
  providerId: string;
  date: string;
  requests: number;
  tokensIn: number;
  tokensOut: number;
}

export interface AnswerCacheEntry {
  questionKey: string;
  question: string;
  answer: string;
  citations: unknown[];
  createdAt: number;
  itemCountAtCreation: number;
}

/** Local bookkeeping only: which version of an item is embedded. */
export interface EmbedState {
  itemId: string;
  contentHash: string;
}

export type FactKind = "project" | "person" | "place" | "organization" | "amount" | "date" | "event" | "skill";
export const FACT_KINDS: FactKind[] = ["project", "person", "place", "organization", "amount", "date", "event", "skill"];

/** One thing an item states, pulled out in the background so counting and listing questions can be answered. */
export interface Fact {
  id: string;
  itemId: string;
  kind: FactKind;
  value: string;
  detail: string;
  capturedAt: number;
}

/** Which text of an item its facts were read from. */
export interface FactState {
  itemId: string;
  contentHash: string;
}

/** An earlier text of an item (the last 20 are kept). */
export interface ItemVersion {
  id: string;
  itemId: string;
  /** When this text was last the current one. */
  at: number;
  /** When the copy was taken; used to space copies out while typing. */
  savedAt: number;
  title: string;
  content: string;
}

export interface Template {
  id: string;
  name: string;
  /** Title of the new note; may hold {{date}}. */
  title: string;
  content: string;
  updatedAt: number;
}

export interface SavedSearch {
  id: string;
  name: string;
  /** The Library's search text and filters, as they appear in its address. */
  search: Record<string, string>;
  createdAt: number;
  updatedAt: number;
}

export interface Highlight {
  id: string;
  itemId: string;
  /** Character range in the item's content when the highlight was made. */
  start: number;
  end: number;
  /** The highlighted words, so the spot is found again after the text is edited. */
  text: string;
  comment: string;
  createdAt: number;
  updatedAt: number;
}

export interface Reminder {
  id: string;
  itemId: string;
  dueAt: number;
  done: Flag;
  /** Set once the reminder has been announced, so it rings only once. */
  notifiedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

/** Where reading stopped in an item (this device only). */
export interface ReadingPlace {
  itemId: string;
  /** Character position of the paragraph at the top of the screen. */
  offset: number;
  /** 0 to 1. */
  progress: number;
  updatedAt: number;
}

export interface Setting {
  key: string;
  value: unknown;
}

export class BrainDB extends Dexie {
  items!: Table<Item, string>;
  files!: Table<FileRecord, string>;
  chunks!: Table<Chunk, string>;
  collections!: Table<Collection, string>;
  links!: Table<ItemLink, [string, string]>;
  tasks!: Table<Task, string>;
  flashcards!: Table<Flashcard, string>;
  aiProviders!: Table<AiProvider, string>;
  aiUsage!: Table<AiUsage, [string, string]>;
  answerCache!: Table<AnswerCacheEntry, string>;
  settings!: Table<Setting, string>;
  embedState!: Table<EmbedState, string>;
  versions!: Table<ItemVersion, string>;
  templates!: Table<Template, string>;
  savedSearches!: Table<SavedSearch, string>;
  highlights!: Table<Highlight, string>;
  reminders!: Table<Reminder, string>;
  reading!: Table<ReadingPlace, string>;
  facts!: Table<Fact, string>;
  factState!: Table<FactState, string>;

  constructor() {
    super("second-brain");
    this.version(1).stores({
      items:
        "id, type, status, source, collectionId, pinned, favorite, capturedAt, createdAt, updatedAt, deletedAt, contentHash, url, *tags",
      files: "id, itemId",
      chunks: "id, itemId",
      collections: "id, parentId, name",
      links: "[fromItemId+toItemId], fromItemId, toItemId",
      tasks: "id, itemId, done, dueAt",
      flashcards: "id, itemId, dueAt",
      aiProviders: "id, order",
      aiUsage: "[providerId+date], providerId, date",
      answerCache: "questionKey, createdAt",
      settings: "key",
    });
    this.version(2).stores({ embedState: "itemId" });
    this.version(3)
      .stores({ files: "id, itemId, uploaded" })
      .upgrade(async (tx) => {
        await tx.table("files").toCollection().modify({ uploaded: 0 });
        await tx.table("collections").toCollection().modify({ updatedAt: Date.now() });
      });
    this.version(4).stores({
      versions: "id, itemId, [itemId+at]",
      templates: "id, name",
      savedSearches: "id, createdAt",
      highlights: "id, itemId, createdAt",
      reminders: "id, itemId, dueAt, done",
      reading: "itemId",
    });
    this.version(5).stores({ facts: "id, itemId, kind", factState: "itemId" });
  }
}

/** Opening is lazy, so creating the instance is safe before the browser is available. */
export const db = new BrainDB();

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await db.settings.get(key);
  return row ? (row.value as T) : fallback;
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  await db.settings.put({ key, value });
}
