import JSZip from "jszip";

import { importChat, looksLikeWhatsApp, parseTelegramExport, parseWhatsApp, type ChatImportResult } from "./chat-import";
import { db, type Collection, type Flashcard, type Item } from "./db";
import { normalizeTag } from "./detect";
import { applyItem, createItem, saveFile, stableId } from "./items";
import { rebuildDerived } from "./links";

/*
 * Import (feature 44): a Markdown folder or zip, an Obsidian vault (keeps [[links]] and tags),
 * a Notion export zip, and this app's own export zip.
 */

export interface ImportEntry {
  /** Path inside the folder or zip, with forward slashes. */
  path: string;
  text: () => Promise<string>;
  blob: () => Promise<Blob>;
  modifiedAt: number;
}

export interface ImportResult {
  created: number;
  skipped: number;
  /** Files that were not text notes (images and other attachments). */
  ignored: number;
  kind: "markdown" | "backup" | "chat";
}

const NOTION_ID = /\s[0-9a-f]{32}$/i;

export interface ParsedNote {
  title: string;
  content: string;
  tags: string[];
  capturedAt: number | null;
}

function unquote(value: string): string {
  return value.trim().replace(/^["']|["']$/g, "");
}

/** Reads the small part of YAML front matter that notes actually use: title, tags and a date. */
export function parseFrontMatter(text: string): { data: Record<string, string | string[]>; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!match) return { data: {}, body: text };
  const data: Record<string, string | string[]> = {};
  let listKey: string | null = null;
  for (const line of (match[1] ?? "").split(/\r?\n/)) {
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && listKey) {
      const list = data[listKey];
      if (Array.isArray(list)) list.push(unquote(item[1] ?? ""));
      continue;
    }
    const pair = /^([\w-]+):\s*(.*)$/.exec(line);
    if (!pair) continue;
    const key = (pair[1] ?? "").toLowerCase();
    const value = (pair[2] ?? "").trim();
    if (!value) {
      data[key] = [];
      listKey = key;
    } else if (value.startsWith("[") && value.endsWith("]")) {
      data[key] = value.slice(1, -1).split(",").map(unquote).filter(Boolean);
      listKey = null;
    } else {
      data[key] = unquote(value);
      listKey = null;
    }
  }
  return { data, body: text.slice(match[0].length) };
}

/** Inline #tags as Obsidian writes them; headings ("# Title") and code are left alone. */
export function inlineTags(body: string): string[] {
  const out = new Set<string>();
  let fenced = false;
  for (const line of body.split("\n")) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    if (fenced) continue;
    for (const match of line.replace(/`[^`]*`/g, "").matchAll(/(?:^|\s)#([\p{L}][\p{L}\p{N}_/-]*)/gu)) {
      const tag = normalizeTag((match[1] ?? "").replace(/\//g, "-"));
      if (tag) out.add(tag);
    }
  }
  return [...out];
}

/** Notion writes links as [Title](Title%20<id>.md); they become [[Title]] so they keep working. */
export function notionLinksToWiki(body: string): string {
  return body.replace(/(?<!!)\[([^\]]+)\]\(([^)\s]+\.md)\)/g, (all, _label: string, href: string) => {
    if (/^[a-z]+:\/\//i.test(href)) return all;
    let name: string;
    try {
      name = decodeURIComponent(href);
    } catch {
      name = href;
    }
    const title = (name.split("/").pop() ?? "").replace(/\.md$/i, "").replace(NOTION_ID, "").trim();
    return title ? `[[${title}]]` : all;
  });
}

export function parseNote(path: string, text: string): ParsedNote {
  const { data, body: rawBody } = parseFrontMatter(text.replace(/^\ufeff/, ""));
  const fileTitle = (path.split("/").pop() ?? "").replace(/\.(md|markdown|txt)$/i, "").replace(NOTION_ID, "").trim();
  let body = notionLinksToWiki(rawBody).trim();
  const heading = /^#\s+(.+)\r?\n?/.exec(body);
  const title = (typeof data["title"] === "string" && data["title"]) || fileTitle || heading?.[1]?.trim() || "Untitled";
  // A first heading that only repeats the title would show twice.
  if (heading && (heading[1] ?? "").trim().toLowerCase() === title.toLowerCase()) body = body.slice(heading[0].length).trim();
  const front = data["tags"] ?? data["tag"] ?? [];
  const frontTags = (Array.isArray(front) ? front : front.split(/[,\s]+/)).map(normalizeTag).filter(Boolean);
  const dateRaw = data["created"] ?? data["date"] ?? data["captured"];
  const date = typeof dateRaw === "string" ? Date.parse(dateRaw) : NaN;
  return {
    title,
    content: body,
    tags: [...new Set([...frontTags, ...inlineTags(body)])],
    capturedAt: Number.isNaN(date) ? null : date,
  };
}

/** Finds or creates the nested collections for a folder path such as "Work/Projects". */
async function collectionFor(dirs: string[], cache: Map<string, string>): Promise<string | null> {
  let parentId: string | null = null;
  let path = "";
  for (const name of dirs) {
    path = path ? `${path}/${name}` : name;
    const parent: string | null = parentId;
    let id: string | undefined = cache.get(path);
    if (!id) {
      const existing: Collection | undefined = await db.collections
        .filter((c) => c.name === name && (c.parentId ?? null) === parent)
        .first();
      const made: string = existing?.id ?? crypto.randomUUID();
      if (!existing) await db.collections.add({ id: made, name, parentId: parent, icon: null, updatedAt: Date.now() });
      cache.set(path, made);
      id = made;
    }
    parentId = id;
  }
  return parentId;
}

async function importMarkdown(entries: ImportEntry[], onProgress?: (done: number, total: number) => void): Promise<ImportResult> {
  const notes = entries.filter((entry) => /\.(md|markdown)$/i.test(entry.path) && !/(^|\/)\./.test(entry.path));
  // A single top-level folder (the vault or the zip's root) is not worth a collection of its own.
  const tops = new Set(notes.map((entry) => (entry.path.includes("/") ? entry.path.split("/")[0] : "")));
  const strip = tops.size === 1 && !tops.has("") ? 1 : 0;
  const cache = new Map<string, string>();
  let created = 0;
  let skipped = 0;
  for (const [i, entry] of notes.entries()) {
    const note = parseNote(entry.path, await entry.text());
    const id = await stableId(`import:${entry.path}:${note.title}`);
    if (await db.items.get(id)) {
      skipped += 1;
    } else {
      const dirs = entry.path.split("/").slice(strip, -1).map((dir) => dir.replace(NOTION_ID, ""));
      await createItem({
        id,
        type: "note",
        title: note.title,
        content: note.content,
        tags: note.tags,
        source: "import",
        status: "processed",
        collectionId: await collectionFor(dirs, cache),
        capturedAt: note.capturedAt ?? entry.modifiedAt,
        sourceMeta: { fileName: entry.path },
      });
      created += 1;
    }
    if (i % 25 === 0) onProgress?.(i + 1, notes.length);
  }
  await rebuildDerived();
  return { created, skipped, ignored: entries.length - notes.length, kind: "markdown" };
}

interface BackupData {
  app?: string;
  items?: Item[];
  collections?: Collection[];
  flashcards?: Flashcard[];
  files?: { id: string; itemId: string; mime: string; path: string }[];
}

/** Restores this app's own export. An item that already exists here is kept unless the backup is newer. */
async function importBackup(data: BackupData, entries: ImportEntry[]): Promise<ImportResult> {
  let created = 0;
  let skipped = 0;
  for (const collection of data.collections ?? []) {
    if (!(await db.collections.get(collection.id))) await db.collections.add({ ...collection, updatedAt: Date.now() });
  }
  for (const card of data.flashcards ?? []) {
    if (!(await db.flashcards.get(card.id))) await db.flashcards.add(card);
  }
  for (const item of data.items ?? []) {
    const local = await db.items.get(item.id);
    if (local && local.updatedAt >= item.updatedAt) {
      skipped += 1;
      continue;
    }
    await applyItem({ ...item, syncedAt: null });
    created += 1;
  }
  for (const file of data.files ?? []) {
    const entry = entries.find((candidate) => candidate.path === file.path);
    if (!entry || (await db.files.get(file.id))) continue;
    const blob = await entry.blob();
    await saveFile(file.itemId, new Blob([blob], { type: file.mime }), file.mime, file.id);
  }
  await rebuildDerived();
  return { created, skipped, ignored: 0, kind: "backup" };
}

export function filesToEntries(files: File[]): ImportEntry[] {
  return files.map((file) => ({
    path: (file.webkitRelativePath || file.name).replace(/\\/g, "/"),
    text: () => file.text(),
    blob: () => Promise.resolve(file),
    modifiedAt: file.lastModified || Date.now(),
  }));
}

export async function zipToEntries(zip: Blob): Promise<ImportEntry[]> {
  const archive = await JSZip.loadAsync(await zip.arrayBuffer());
  const out: ImportEntry[] = [];
  for (const file of Object.values(archive.files)) {
    if (file.dir || file.name.startsWith("__MACOSX/")) continue;
    // Notion wraps large exports in an inner zip.
    if (/\.zip$/i.test(file.name)) {
      out.push(...(await zipToEntries(await file.async("blob"))));
      continue;
    }
    out.push({
      path: file.name,
      text: () => file.async("string"),
      blob: () => file.async("blob"),
      modifiedAt: file.date?.getTime() || Date.now(),
    });
  }
  return out;
}

export interface ImportOptions {
  groupByDay?: boolean;
  onProgress?: (done: number, total: number) => void;
}

function addChat(total: ChatImportResult, next: ChatImportResult): ChatImportResult {
  return { created: total.created + next.created, skipped: total.skipped + next.skipped };
}

/** Works out what a set of files is and imports it. */
export async function importEntries(entries: ImportEntry[], options: ImportOptions = {}): Promise<ImportResult> {
  const backup = entries.find((entry) => entry.path === "data.json");
  if (backup) {
    try {
      const data = JSON.parse(await backup.text()) as BackupData;
      if (data.app === "second-brain") return await importBackup(data, entries);
    } catch {
      // Not ours: treat the files as ordinary notes.
    }
  }

  let chats: ChatImportResult = { created: 0, skipped: 0 };
  let foundChat = false;
  const rest: ImportEntry[] = [];
  const chatOptions = { groupByDay: options.groupByDay ?? false, ...(options.onProgress ? { onProgress: options.onProgress } : {}) };
  for (const entry of entries) {
    if (/\.txt$/i.test(entry.path)) {
      const text = await entry.text();
      if (looksLikeWhatsApp(text)) {
        foundChat = true;
        chats = addChat(chats, await importChat(parseWhatsApp(text, entry.path.split("/").pop() ?? ""), chatOptions));
        continue;
      }
    } else if (/\.json$/i.test(entry.path)) {
      try {
        const parsed = parseTelegramExport(JSON.parse(await entry.text()));
        if (parsed.length > 0) {
          foundChat = true;
          for (const chat of parsed) chats = addChat(chats, await importChat(chat, chatOptions));
          continue;
        }
      } catch {
        // Not a chat export.
      }
    }
    rest.push(entry);
  }
  const hasNotes = rest.some((entry) => /\.(md|markdown)$/i.test(entry.path));
  if (foundChat && !hasNotes) return { ...chats, ignored: rest.length, kind: "chat" };
  const notes = await importMarkdown(rest, options.onProgress);
  return { ...notes, created: notes.created + chats.created, skipped: notes.skipped + chats.skipped };
}
