import { RELAY_SETTING } from "./ai/relay";
import { decryptBytes, decryptText, deriveKey, encryptBytes, encryptText, fromBase64, PBKDF2_ITERATIONS, randomSalt, toBase64 } from "./crypto";
import type { Table } from "dexie";

import { db, getSetting, setSetting, type AiProvider, type Collection, type FileRecord, type Flashcard, type Highlight, type Item, type ItemVersion, type Reminder, type SavedSearch, type Setting, type Template } from "./db";
import { rebuildEmbeddings } from "./embed/engine";
import { DEVICE_ONLY_SETTINGS } from "./export";
import { bulkApplyItems, purgedItems, reindexAll } from "./items";
import { rebuildDerived } from "./links";
import { sha256Hex } from "./sha256";
import { APP_VERSION } from "./version";
import { NotAZipError, readZip, zipStream, type ZipEntry, type ZipInput } from "./zip";

/*
 * Full backup and restore (Settings → Backup & move). One zip, written and read in pieces so
 * a multi-gigabyte backup never has to fit in memory:
 *
 *   manifest.json            what is inside: app version, date, counts, SHA-256 of every entry
 *   data/items-0001.json …   items, 1,000 per file
 *   data/collections.json, tasks.json, links.json, flashcards.json, settings.json, files.json
 *   data/versions.json, templates.json, saved-searches.json, highlights.json, reminders.json
 *   files/<file id>          the original files
 *   secrets.enc              only on request: AI keys and the relay address, encrypted
 *
 * With "protect the whole backup", every entry is encrypted (AES-GCM, key from the passphrase
 * by PBKDF2 with 310,000 rounds); manifest.json then holds only what is needed to ask for the
 * passphrase, and the real manifest is in manifest.enc. Embeddings are never included: they are
 * rebuilt after a restore. The passphrase is never stored.
 */

/** 3 added versions, templates, saved searches, highlights and reminders; 2 is still readable. */
export const BACKUP_FORMAT = 3;
const ITEMS_PER_FILE = 1000;
const CHECK_TEXT = "second-brain-backup";
/** Plain bytes per encrypted piece. Each piece adds a 12-byte nonce and a 16-byte tag. */
export const FRAME = 4 * 1024 * 1024;
const FRAME_OVERHEAD = 28;

export interface BackupCounts {
  items: number;
  byType: Record<string, number>;
  trashed: number;
  collections: number;
  tasks: number;
  links: number;
  flashcards: number;
  settings: number;
  files: number;
  fileBytes: number;
}

interface Kdf {
  salt: string;
  iterations: number;
  /** A known text encrypted with the key, to tell a right passphrase from a wrong one. */
  check: string;
}

export interface Manifest {
  app: "second-brain";
  format: number;
  appVersion: string;
  createdAt: string;
  counts: BackupCounts;
  /** First and last capture date of the items, in milliseconds. */
  dateRange: { from: number | null; to: number | null };
  hasSecrets: boolean;
  protected: boolean;
  kdf?: Kdf;
  entries: { path: string; size: number; sha256: string }[];
}

interface ManifestHeader {
  app: "second-brain";
  format: number;
  appVersion: string;
  createdAt: string;
  protected: true;
  kdf: Kdf;
}

interface FileMeta {
  id: string;
  itemId: string;
  mime: string;
  size: number;
  path: string;
}

interface Secrets {
  providers: AiProvider[];
  relay: string | null;
}

export type BackupPhase = "data" | "files" | "check" | "write" | "verify" | "index";

export interface BackupProgress {
  phase: BackupPhase;
  done: number;
  total: number;
}

/* ---------- encryption of entries ---------- */

const aad = (path: string, index: number, last: boolean) => new TextEncoder().encode(`sb2|${path}|${index}|${last ? 1 : 0}`);

/** Encrypts a blob piece by piece. The path, position and "last piece" mark are bound into each
    piece, so pieces can't be swapped, dropped or moved to another entry unnoticed. */
export async function* encryptFrames(key: CryptoKey, path: string, blob: Blob): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const count = Math.max(1, Math.ceil(blob.size / FRAME));
  for (let index = 0; index < count; index += 1) {
    const plain = await blob.slice(index * FRAME, (index + 1) * FRAME).arrayBuffer();
    yield await encryptBytes(key, plain, aad(path, index, index === count - 1));
  }
}

export async function decryptFrames(key: CryptoKey, path: string, blob: Blob): Promise<Blob> {
  const size = FRAME + FRAME_OVERHEAD;
  const count = Math.max(1, Math.ceil(blob.size / size));
  const parts: Uint8Array<ArrayBuffer>[] = [];
  for (let index = 0; index < count; index += 1) {
    const piece = new Uint8Array(await blob.slice(index * size, (index + 1) * size).arrayBuffer());
    parts.push(await decryptBytes(key, piece, aad(path, index, index === count - 1)));
  }
  return new Blob(parts);
}

/* ---------- create ---------- */

export interface BackupOptions {
  /** Add AI keys and the relay address, encrypted with the passphrase. */
  includeSecrets?: boolean;
  /** Encrypt everything with the passphrase. */
  protect?: boolean;
  passphrase?: string;
  onProgress?: (progress: BackupProgress) => void;
}

export interface BackupResult {
  manifest: Manifest;
  fileName: string;
  /** Null when the backup was written straight to a file. */
  blob: Blob | null;
  bytes: number;
}

export function backupFileName(date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `second-brain-backup-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}.zip`;
}

async function gatherCounts(): Promise<{ counts: BackupCounts; dateRange: Manifest["dateRange"] }> {
  const byType: Record<string, number> = {};
  let trashed = 0;
  let live = 0;
  let from: number | null = null;
  let to: number | null = null;
  await db.items.each((item) => {
    if (item.deletedAt !== null) {
      trashed += 1;
      return;
    }
    live += 1;
    byType[item.type] = (byType[item.type] ?? 0) + 1;
    from = from === null ? item.capturedAt : Math.min(from, item.capturedAt);
    to = to === null ? item.capturedAt : Math.max(to, item.capturedAt);
  });
  let fileBytes = 0;
  let files = 0;
  await db.files.each((file) => {
    files += 1;
    fileBytes += file.size;
  });
  const [collections, tasks, links, flashcards] = await Promise.all([db.collections.count(), db.tasks.count(), db.links.count(), db.flashcards.count()]);
  return {
    counts: { items: live, byType, trashed, collections, tasks, links, flashcards, settings: 0, files, fileBytes },
    dateRange: { from, to },
  };
}

/**
 * Writes a backup. With `target` (a file opened through the File System Access API) the zip
 * goes straight to disk as it is made; without one it is collected into a Blob to download.
 */
export async function createBackup(options: BackupOptions = {}, target?: WritableStream<Uint8Array> | null): Promise<BackupResult> {
  const usesPassphrase = !!options.protect || !!options.includeSecrets;
  if (usesPassphrase && !options.passphrase) throw new Error("passphrase required");
  const createdAt = new Date();
  let kdf: Kdf | undefined;
  let key: CryptoKey | null = null;
  if (usesPassphrase && options.passphrase) {
    const salt = randomSalt();
    key = await deriveKey(options.passphrase, salt);
    kdf = { salt: toBase64(salt), iterations: PBKDF2_ITERATIONS, check: await encryptText(key, CHECK_TEXT) };
  }
  const sealing = options.protect ? key : null;
  const { counts, dateRange } = await gatherCounts();
  const fileIds = await db.files.toCollection().primaryKeys();
  const manifest: Manifest = {
    app: "second-brain",
    format: BACKUP_FORMAT,
    appVersion: APP_VERSION,
    createdAt: createdAt.toISOString(),
    counts,
    dateRange,
    hasSecrets: !!options.includeSecrets,
    protected: !!options.protect,
    ...(kdf ? { kdf } : {}),
    entries: [],
  };
  let bytes = 0;

  async function* entries(): AsyncGenerator<ZipInput> {
    const add = async (path: string, blob: Blob): Promise<ZipInput> => {
      manifest.entries.push({ path, size: blob.size, sha256: await sha256Hex(blob) });
      return { name: path, input: sealing ? encryptFrames(sealing, path, blob) : blob };
    };
    const json = (path: string, value: unknown) => add(path, new Blob([JSON.stringify(value)], { type: "application/json" }));

    if (sealing && kdf) {
      const header: ManifestHeader = { app: "second-brain", format: BACKUP_FORMAT, appVersion: APP_VERSION, createdAt: manifest.createdAt, protected: true, kdf };
      yield { name: "manifest.json", input: new Blob([JSON.stringify(header, null, 2)]) };
    }

    // Items, 1,000 at a time, so even a very large library is never held as one text.
    const total = await db.items.count();
    let part = 0;
    let lastId = "";
    for (let done = 0; ; ) {
      const batch = await db.items.where("id").above(lastId).limit(ITEMS_PER_FILE).toArray();
      if (batch.length === 0) break;
      lastId = batch[batch.length - 1]?.id ?? lastId;
      part += 1;
      done += batch.length;
      yield await json(`data/items-${String(part).padStart(4, "0")}.json`, batch);
      options.onProgress?.({ phase: "data", done, total });
    }
    const settings = (await db.settings.toArray()).filter((row) => !DEVICE_ONLY_SETTINGS.has(row.key));
    manifest.counts.settings = settings.length;
    yield await json("data/collections.json", await db.collections.toArray());
    yield await json("data/tasks.json", await db.tasks.toArray());
    yield await json("data/links.json", await db.links.toArray());
    yield await json("data/flashcards.json", await db.flashcards.toArray());
    yield await json("data/settings.json", settings);
    yield await json("data/versions.json", await db.versions.toArray());
    yield await json("data/templates.json", await db.templates.toArray());
    yield await json("data/saved-searches.json", await db.savedSearches.toArray());
    yield await json("data/highlights.json", await db.highlights.toArray());
    yield await json("data/reminders.json", await db.reminders.toArray());

    const metas: FileMeta[] = [];
    let done = 0;
    for (const id of fileIds) {
      const file = await db.files.get(id);
      done += 1;
      if (!file) continue;
      const path = `files/${file.id}`;
      metas.push({ id: file.id, itemId: file.itemId, mime: file.mime, size: file.size, path });
      yield await add(path, file.blob);
      options.onProgress?.({ phase: "files", done, total: fileIds.length });
    }
    yield await json("data/files.json", metas);

    if (options.includeSecrets && key) {
      const providers = (await db.aiProviders.toArray()).map((provider) => ({ ...provider, cooldownUntil: null, lastError: null }));
      const secrets: Secrets = { providers, relay: await getSetting<string | null>(RELAY_SETTING, null) };
      const sealed = new Blob([await encryptText(key, JSON.stringify(secrets))]);
      manifest.entries.push({ path: "secrets.enc", size: sealed.size, sha256: await sha256Hex(sealed) });
      yield { name: "secrets.enc", input: sealed };
    }

    // The manifest goes last, once every checksum is known.
    const full = new Blob([JSON.stringify(manifest, null, 2)], { type: "application/json" });
    yield sealing ? { name: "manifest.enc", input: encryptFrames(sealing, "manifest.enc", full) } : { name: "manifest.json", input: full };
  }

  const counted = zipStream(entries()).pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        controller.enqueue(chunk);
      },
    }),
  );
  const fileName = backupFileName(createdAt);
  let blob: Blob | null = null;
  if (target) await counted.pipeTo(target);
  else blob = new Blob([await new Response(counted).blob()], { type: "application/zip" });
  await setSetting("lastBackupAt", createdAt.getTime());
  return { manifest, fileName, blob, bytes };
}

/* ---------- open ---------- */

export interface OpenedBackup {
  manifest: Manifest;
  entries: Map<string, ZipEntry>;
  /** The key from the passphrase, when one was given and fits. */
  key: CryptoKey | null;
}

export type OpenResult =
  | { status: "ok"; backup: OpenedBackup }
  | { status: "needs-passphrase" }
  | { status: "wrong-passphrase" }
  /** An export zip from before full backups existed: Settings → Import reads those. */
  | { status: "older-export" }
  | { status: "not-backup" };

async function keyFor(kdf: Kdf, passphrase: string): Promise<CryptoKey | null> {
  const key = await deriveKey(passphrase, fromBase64(kdf.salt), kdf.iterations);
  try {
    return (await decryptText(key, kdf.check)) === CHECK_TEXT ? key : null;
  } catch {
    return null;
  }
}

export async function openBackup(file: Blob, passphrase?: string): Promise<OpenResult> {
  let entries: Map<string, ZipEntry>;
  try {
    entries = await readZip(file);
  } catch (error) {
    if (error instanceof NotAZipError) return { status: "not-backup" };
    throw error;
  }
  const plain = entries.get("manifest.json");
  if (!plain) return { status: entries.has("data.json") ? "older-export" : "not-backup" };
  let head: Partial<Manifest> & { kdf?: Kdf };
  try {
    head = JSON.parse(await (await plain.blob()).text()) as Partial<Manifest>;
  } catch {
    return { status: "not-backup" };
  }
  if (head.app !== "second-brain" || typeof head.format !== "number" || head.format > BACKUP_FORMAT) return { status: "not-backup" };

  if (!head.protected) {
    if (!Array.isArray(head.entries) || !head.counts) return { status: "not-backup" };
    let key: CryptoKey | null = null;
    if (passphrase && head.kdf) {
      key = await keyFor(head.kdf, passphrase);
      if (!key) return { status: "wrong-passphrase" };
    }
    return { status: "ok", backup: { manifest: head as Manifest, entries, key } };
  }

  if (!head.kdf) return { status: "not-backup" };
  if (!passphrase) return { status: "needs-passphrase" };
  const key = await keyFor(head.kdf, passphrase);
  if (!key) return { status: "wrong-passphrase" };
  const sealed = entries.get("manifest.enc");
  if (!sealed) return { status: "not-backup" };
  try {
    const manifest = JSON.parse(await (await decryptFrames(key, "manifest.enc", await sealed.blob())).text()) as Manifest;
    return { status: "ok", backup: { manifest, entries, key } };
  } catch {
    return { status: "not-backup" };
  }
}

/** One entry's content, decrypted when the backup is protected. */
async function readEntry(backup: OpenedBackup, path: string): Promise<Blob> {
  const entry = backup.entries.get(path);
  if (!entry) throw new Error(`missing ${path}`);
  const blob = await entry.blob();
  if (!backup.manifest.protected || path === "secrets.enc") return blob;
  if (!backup.key) throw new Error("locked");
  return decryptFrames(backup.key, path, blob);
}

async function readJson<T>(backup: OpenedBackup, path: string, fallback: T): Promise<T> {
  if (!backup.entries.has(path)) return fallback;
  return JSON.parse(await (await readEntry(backup, path)).text()) as T;
}

/** Compares every entry with the checksum in the manifest. Returns the paths that don't match. */
export async function checkBackup(backup: OpenedBackup, onProgress?: (progress: BackupProgress) => void): Promise<string[]> {
  const damaged: string[] = [];
  const total = backup.manifest.entries.length;
  let done = 0;
  for (const entry of backup.manifest.entries) {
    try {
      const blob = await readEntry(backup, entry.path);
      if (blob.size !== entry.size || (await sha256Hex(blob)) !== entry.sha256) damaged.push(entry.path);
    } catch {
      damaged.push(entry.path);
    }
    done += 1;
    onProgress?.({ phase: "check", done, total });
  }
  return damaged;
}

/* ---------- restore ---------- */

export type RestoreMode = "replace" | "merge";

export class BackupDamagedError extends Error {
  constructor(readonly paths: string[]) {
    super("backup damaged");
    this.name = "BackupDamagedError";
  }
}

export class NotEnoughSpaceError extends Error {}

export interface RestoreReport {
  mode: RestoreMode;
  items: { added: number; updated: number; kept: number };
  /** For each kind of record: how many the backup holds and how many of those are here now. */
  rows: { label: string; inBackup: number; found: number }[];
  /** Entries of the backup compared with their checksums before anything was written. */
  checks: { total: number; matched: number; damaged: string[] };
  /** Files read back from this browser's storage after writing, compared with the backup's checksums. */
  files: { written: number; verified: number; mismatched: number; keptLocal: number; skipped: number };
  /** AI providers brought in, or null when the backup had no keys or they weren't unlocked. */
  providers: number | null;
}

const itemParts = (backup: OpenedBackup) =>
  [...backup.entries.keys()].filter((path) => /^data\/items-\d+\.json$/.test(path)).sort();

export async function restoreBackup(
  backup: OpenedBackup,
  mode: RestoreMode,
  onProgress?: (progress: BackupProgress) => void,
): Promise<RestoreReport> {
  const { manifest } = backup;

  // 1. Check everything first, so a damaged backup never replaces good data.
  const damaged = await checkBackup(backup, onProgress);
  const damagedFiles = new Set(damaged.filter((path) => path.startsWith("files/")));
  if (damaged.length > damagedFiles.size || (mode === "replace" && damaged.length > 0)) throw new BackupDamagedError(damaged);

  if (mode === "replace") {
    const estimate = await navigator.storage?.estimate?.().catch(() => null);
    if (estimate?.quota && manifest.counts.fileBytes > estimate.quota) throw new NotEnoughSpaceError();
  }

  const [collections, flashcards, settings, fileMetas] = await Promise.all([
    readJson<Collection[]>(backup, "data/collections.json", []),
    readJson<Flashcard[]>(backup, "data/flashcards.json", []),
    readJson<Setting[]>(backup, "data/settings.json", []),
    readJson<FileMeta[]>(backup, "data/files.json", []),
  ]);
  // Added in format 3; an older backup simply has none of these.
  const [versions, templates, savedSearches, highlights, reminders] = await Promise.all([
    readJson<ItemVersion[]>(backup, "data/versions.json", []),
    readJson<Template[]>(backup, "data/templates.json", []),
    readJson<SavedSearch[]>(backup, "data/saved-searches.json", []),
    readJson<Highlight[]>(backup, "data/highlights.json", []),
    readJson<Reminder[]>(backup, "data/reminders.json", []),
  ]);
  // Facts are read from the text again after a restore, like embeddings.
  const extras = [db.versions, db.templates, db.savedSearches, db.highlights, db.reminders, db.reading, db.facts, db.factState];
  const purged = mode === "merge" ? await purgedItems() : {};
  const hashes = new Map(manifest.entries.map((entry) => [entry.path, entry.sha256]));
  const parts = itemParts(backup);
  const totalWork = manifest.counts.items + manifest.counts.trashed + fileMetas.length;
  let worked = 0;
  const step = (n: number) => {
    worked += n;
    onProgress?.({ phase: "write", done: Math.min(worked, totalWork), total: totalWork });
  };

  // 2. Write.
  if (mode === "replace") {
    await db.transaction("rw", [db.items, db.files, db.collections, db.links, db.tasks, db.flashcards, db.chunks, db.embedState, db.answerCache, db.settings, ...extras], async () => {
      await Promise.all([...extras.map((table) => table.clear()), db.items.clear(), db.files.clear(), db.collections.clear(), db.links.clear(), db.tasks.clear(), db.flashcards.clear(), db.chunks.clear(), db.embedState.clear(), db.answerCache.clear()]);
      await db.settings.filter((row) => !DEVICE_ONLY_SETTINGS.has(row.key)).delete();
    });
  }

  const counted = { added: 0, updated: 0, kept: 0 };
  const itemIds: string[] = [];
  for (const path of parts) {
    const batch = await readJson<Item[]>(backup, path, []);
    for (const item of batch) itemIds.push(item.id);
    if (mode === "replace") {
      await bulkApplyItems(batch);
      counted.added += batch.length;
    } else {
      const local = await db.items.bulkGet(batch.map((item) => item.id));
      const winners: Item[] = [];
      batch.forEach((item, index) => {
        const mine = local[index];
        // Deleted forever here after the backup's copy was last edited: it stays gone.
        if (!mine && (purged[item.id] ?? 0) >= item.updatedAt) {
          counted.kept += 1;
          return;
        }
        // Same id on both sides: the newest edit wins. New ids are added.
        if (!mine) counted.added += 1;
        else if (item.updatedAt > mine.updatedAt) counted.updated += 1;
        else {
          counted.kept += 1;
          return;
        }
        winners.push(item);
      });
      await bulkApplyItems(winners);
    }
    step(batch.length);
  }

  if (mode === "replace") {
    await db.collections.bulkPut(collections);
    await db.flashcards.bulkPut(flashcards);
    await db.settings.bulkPut(settings.filter((row) => !DEVICE_ONLY_SETTINGS.has(row.key)));
    await db.versions.bulkPut(versions);
    await db.templates.bulkPut(templates);
    await db.savedSearches.bulkPut(savedSearches);
    await db.highlights.bulkPut(highlights);
    await db.reminders.bulkPut(reminders);
  } else {
    // Records with an edit time: the newer copy wins. Versions never change, so missing ones are added.
    const newer = async <T extends { id: string; updatedAt: number }>(table: Table<T, string>, rows: T[]) => {
      const mineRows = await table.bulkGet(rows.map((row) => row.id));
      await table.bulkPut(rows.filter((row, index) => !purged[(row as { itemId?: string }).itemId ?? ""] && (!mineRows[index] || row.updatedAt > (mineRows[index]?.updatedAt ?? 0))));
    };
    await newer(db.templates, templates);
    await newer(db.savedSearches, savedSearches);
    await newer(db.highlights, highlights);
    await newer(db.reminders, reminders);
    const haveVersions = await db.versions.bulkGet(versions.map((v) => v.id));
    await db.versions.bulkPut(versions.filter((v, index) => !haveVersions[index] && !purged[v.itemId]));
    const mine = await db.collections.bulkGet(collections.map((c) => c.id));
    await db.collections.bulkPut(collections.filter((c, index) => !mine[index] || (c.updatedAt ?? 0) > (mine[index]?.updatedAt ?? 0)));
    const cards = await db.flashcards.bulkGet(flashcards.map((c) => c.id));
    // The copy that has been reviewed more carries the progress worth keeping.
    await db.flashcards.bulkPut(flashcards.filter((c, index) => !cards[index] || c.repetitions > (cards[index]?.repetitions ?? 0)));
    for (const row of settings) {
      if (DEVICE_ONLY_SETTINGS.has(row.key)) continue;
      const local = await db.settings.get(row.key);
      if (!local) await db.settings.put(row);
      else if (row.key === "purgedItems") {
        await db.settings.put({ key: row.key, value: { ...(row.value as Record<string, number>), ...(local.value as Record<string, number>) } });
      } else if (row.key === "reviewStreak") {
        const theirs = row.value as { lastDay?: string; count?: number } | null;
        const ours = local.value as { lastDay?: string; count?: number } | null;
        if (theirs?.lastDay && (!ours?.lastDay || theirs.lastDay > ours.lastDay || (theirs.lastDay === ours.lastDay && (theirs.count ?? 0) > (ours.count ?? 0)))) {
          await db.settings.put(row);
        }
      }
    }
  }

  const files = { written: 0, verified: 0, mismatched: 0, keptLocal: 0, skipped: 0 };
  const writtenFiles: FileMeta[] = [];
  for (const meta of fileMetas) {
    if (damagedFiles.has(meta.path) || !backup.entries.has(meta.path)) files.skipped += 1;
    else if (mode === "merge" && (await db.files.where("id").equals(meta.id).count()) > 0) files.keptLocal += 1;
    else {
      const blob = new Blob([await readEntry(backup, meta.path)], { type: meta.mime });
      const record: FileRecord = { id: meta.id, itemId: meta.itemId, blob, mime: meta.mime, size: blob.size, uploaded: 0 };
      await db.files.put(record);
      files.written += 1;
      writtenFiles.push(meta);
    }
    step(1);
  }

  let providers: number | null = null;
  if (manifest.hasSecrets && backup.key && backup.entries.has("secrets.enc")) {
    const secrets = JSON.parse(await decryptText(backup.key, await (await readEntry(backup, "secrets.enc")).text())) as Secrets;
    if (mode === "replace") {
      await db.aiProviders.clear();
      await db.aiProviders.bulkPut(secrets.providers);
      providers = secrets.providers.length;
      await setSetting(RELAY_SETTING, secrets.relay);
    } else {
      const existing = new Set(await db.aiProviders.toCollection().primaryKeys());
      const fresh = secrets.providers.filter((provider) => !existing.has(provider.id));
      const last = (await db.aiProviders.orderBy("order").last())?.order ?? -1;
      await db.aiProviders.bulkPut(fresh.map((provider, index) => ({ ...provider, order: last + 1 + index })));
      providers = fresh.length;
      if (secrets.relay && !(await getSetting<string | null>(RELAY_SETTING, null))) await setSetting(RELAY_SETTING, secrets.relay);
    }
  }

  // 3. Verify: count what is here now, and read the written files back to compare checksums.
  let verifyDone = 0;
  for (const meta of writtenFiles) {
    const stored = await db.files.get(meta.id);
    if (stored && (await sha256Hex(stored.blob)) === hashes.get(meta.path)) files.verified += 1;
    else files.mismatched += 1;
    verifyDone += 1;
    onProgress?.({ phase: "verify", done: verifyDone, total: writtenFiles.length });
  }
  const present = async (table: { bulkGet: (keys: string[]) => Promise<unknown[]> }, ids: string[]) => {
    let found = 0;
    for (let i = 0; i < ids.length; i += 500) found += (await table.bulkGet(ids.slice(i, i + 500))).filter(Boolean).length;
    return found;
  };
  const expectedFiles = fileMetas.filter((meta) => !damagedFiles.has(meta.path));
  const rows = [
    { label: "Items", inBackup: itemIds.length, found: await present(db.items, itemIds) },
    { label: "Files", inBackup: fileMetas.length, found: await present(db.files, expectedFiles.map((meta) => meta.id)) },
    { label: "Collections", inBackup: collections.length, found: await present(db.collections, collections.map((c) => c.id)) },
    { label: "Flashcards", inBackup: flashcards.length, found: await present(db.flashcards, flashcards.map((c) => c.id)) },
    ...(highlights.length > 0 ? [{ label: "Highlights", inBackup: highlights.length, found: await present(db.highlights, highlights.map((h) => h.id)) }] : []),
    ...(reminders.length > 0 ? [{ label: "Reminders", inBackup: reminders.length, found: await present(db.reminders, reminders.map((r) => r.id)) }] : []),
    ...(templates.length > 0 ? [{ label: "Templates", inBackup: templates.length, found: await present(db.templates, templates.map((t) => t.id)) }] : []),
  ];

  // 4. Rebuild what is derived. Search by meaning is rebuilt in the background; its progress shows in the top bar.
  onProgress?.({ phase: "index", done: 0, total: 1 });
  await reindexAll();
  await rebuildDerived();
  void rebuildEmbeddings().catch(() => undefined);
  onProgress?.({ phase: "index", done: 1, total: 1 });

  return {
    mode,
    items: counted,
    rows,
    checks: { total: manifest.entries.length, matched: manifest.entries.length - damaged.length, damaged },
    files,
    providers,
  };
}
