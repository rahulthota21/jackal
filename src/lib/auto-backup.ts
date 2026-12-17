import { backupFileName, createBackup } from "./backup";
import { db, getSetting, setSetting } from "./db";
import { createStore } from "./store";

/*
 * Automatic backups (Chrome and Edge): the user picks a folder once, and a full backup is
 * written there when the app opens and the last one is older than the chosen interval. Only the
 * newest N are kept. Where the browser has no folder access, the app shows a gentle reminder
 * after a week without a backup instead. Automatic backups hold no AI keys and no passphrase,
 * because a passphrase is never stored.
 */

export type BackupInterval = "daily" | "weekly";

export interface AutoBackupConfig {
  interval: BackupInterval;
  keep: number;
}

export const DEFAULT_AUTO_BACKUP: AutoBackupConfig = { interval: "daily", keep: 7 };
export const REMINDER_DAYS = 7;
const DAY = 86_400_000;
const NAME = /^second-brain-backup-.*\.zip$/;

type Permission = "granted" | "denied" | "prompt";

/** The parts of the File System Access API used here; not every TypeScript library lists them. */
interface FolderHandle {
  name: string;
  queryPermission?: (options: { mode: "readwrite" }) => Promise<Permission>;
  requestPermission?: (options: { mode: "readwrite" }) => Promise<Permission>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<{ createWritable: () => Promise<WritableStream<Uint8Array> & { abort: () => Promise<void> }> }>;
  removeEntry: (name: string) => Promise<void>;
  keys: () => AsyncIterable<string>;
}

export interface AutoBackupState {
  ready: boolean;
  /** The browser can write to a folder the user picks. */
  supported: boolean;
  folder: string | null;
  /** The folder is chosen but the browser wants the user to allow it again. */
  needsPermission: boolean;
  running: boolean;
  lastAt: number | null;
  /** The last automatic backup didn't finish. */
  failed: boolean;
  config: AutoBackupConfig;
}

export const autoBackup = createStore<AutoBackupState>({
  ready: false,
  supported: false,
  folder: null,
  needsPermission: false,
  running: false,
  lastAt: null,
  failed: false,
  config: DEFAULT_AUTO_BACKUP,
});

type Picker = (options?: { mode?: "readwrite"; id?: string }) => Promise<FolderHandle>;
const picker = (): Picker | null => {
  const fn = (globalThis as { showDirectoryPicker?: Picker }).showDirectoryPicker;
  return typeof fn === "function" ? fn : null;
};

export function folderBackupsSupported(): boolean {
  return picker() !== null;
}

async function folder(): Promise<FolderHandle | null> {
  return getSetting<FolderHandle | null>("backupFolder", null);
}

export function isDue(lastAt: number | null, config: AutoBackupConfig, now = Date.now()): boolean {
  if (lastAt === null) return true;
  return now - lastAt >= (config.interval === "weekly" ? 7 : 1) * DAY;
}

/** Which backups to delete so that only the newest `keep` remain. Names sort by date. */
export function toPrune(names: string[], keep: number): string[] {
  return names
    .filter((name) => NAME.test(name))
    .sort()
    .reverse()
    .slice(Math.max(1, keep));
}

async function writeTo(handle: FolderHandle, config: AutoBackupConfig): Promise<void> {
  autoBackup.set((s) => ({ ...s, running: true, failed: false }));
  try {
    const name = backupFileName();
    const file = await handle.getFileHandle(name, { create: true });
    const writable = await file.createWritable();
    try {
      await createBackup({}, writable);
    } catch (error) {
      await writable.abort().catch(() => undefined);
      await handle.removeEntry(name).catch(() => undefined);
      throw error;
    }
    const names: string[] = [];
    for await (const entry of handle.keys()) names.push(entry);
    for (const old of toPrune(names, config.keep)) await handle.removeEntry(old).catch(() => undefined);
    autoBackup.set((s) => ({ ...s, running: false, lastAt: Date.now(), needsPermission: false }));
  } catch (error) {
    autoBackup.set((s) => ({ ...s, running: false, failed: true }));
    throw error;
  }
}

/** On app open: back up when one is due and the browser still allows the folder. */
export async function initAutoBackup(): Promise<void> {
  const [handle, config, lastAt] = await Promise.all([
    folder(),
    getSetting<AutoBackupConfig>("autoBackup", DEFAULT_AUTO_BACKUP),
    getSetting<number | null>("lastBackupAt", null),
  ]);
  const supported = folderBackupsSupported();
  autoBackup.set((s) => ({ ...s, ready: true, supported, folder: handle?.name ?? null, lastAt, config }));
  if (!handle || !supported || !isDue(lastAt, config)) return;
  const permission = handle.queryPermission ? await handle.queryPermission({ mode: "readwrite" }).catch(() => "prompt" as const) : "granted";
  if (permission !== "granted") {
    autoBackup.set((s) => ({ ...s, needsPermission: true }));
    return;
  }
  await writeTo(handle, config).catch(() => undefined);
}

/** Opens the folder picker (needs a click), remembers the choice and writes the first backup. */
export async function chooseBackupFolder(): Promise<"ok" | "cancelled" | "blocked" | "failed"> {
  const pick = picker();
  if (!pick) return "blocked";
  let handle: FolderHandle;
  try {
    handle = await pick({ mode: "readwrite", id: "second-brain-backups" });
  } catch (error) {
    // Inside an embedded preview the browser refuses the picker; in its own tab it works.
    return (error as DOMException).name === "AbortError" ? "cancelled" : "blocked";
  }
  await setSetting("backupFolder", handle);
  autoBackup.set((s) => ({ ...s, folder: handle.name, needsPermission: false }));
  try {
    await writeTo(handle, autoBackup.get().config);
    return "ok";
  } catch {
    return "failed";
  }
}

/** "Allow" on the reminder, or "Back up now": asks for the folder again if needed (needs a click). */
export async function backupToFolderNow(): Promise<boolean> {
  const handle = await folder();
  if (!handle) return false;
  try {
    const permission = handle.requestPermission ? await handle.requestPermission({ mode: "readwrite" }) : "granted";
    if (permission !== "granted") return false;
    await writeTo(handle, autoBackup.get().config);
    return true;
  } catch {
    return false;
  }
}

export async function stopAutoBackup(): Promise<void> {
  await setSetting("backupFolder", null);
  autoBackup.set((s) => ({ ...s, folder: null, needsPermission: false, failed: false }));
}

export async function setAutoBackupConfig(config: AutoBackupConfig): Promise<void> {
  const clean = { interval: config.interval, keep: Math.min(60, Math.max(1, Math.round(config.keep) || 1)) };
  await setSetting("autoBackup", clean);
  autoBackup.set((s) => ({ ...s, config: clean }));
}

/** Call after any backup made by hand, so the "last backup" time and the reminder stay right. */
export async function noteBackupDone(): Promise<void> {
  autoBackup.set((s) => ({ ...s, lastAt: Date.now() }));
}

/**
 * Whole days without a backup, when a reminder is due: there is something to lose, no folder
 * is doing the job, a week has passed since the last backup (or since the first item), and the
 * reminder wasn't put off.
 */
export async function reminderDays(now = Date.now()): Promise<number | null> {
  if (await folder()) return null;
  const snoozed = await getSetting<number>("backupReminderSnoozedUntil", 0);
  if (now < snoozed) return null;
  const lastAt = await getSetting<number | null>("lastBackupAt", null);
  const since = lastAt ?? (await db.items.orderBy("createdAt").first())?.createdAt ?? null;
  if (since === null) return null;
  const days = Math.floor((now - since) / DAY);
  return days >= REMINDER_DAYS ? days : null;
}

export async function snoozeReminder(now = Date.now()): Promise<void> {
  await setSetting("backupReminderSnoozedUntil", now + REMINDER_DAYS * DAY);
}
