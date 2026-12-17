import { db, type Item } from "./db";
import { createItem, stableId } from "./items";

/*
 * Chat import (feature 9): WhatsApp .txt exports and Telegram JSON exports.
 * The parsers are pure; importChat() turns the messages into items.
 */

export interface ChatMessage {
  sender: string;
  text: string;
  /** Epoch milliseconds, in the device's time zone for WhatsApp (the export carries no zone). */
  at: number;
}

export interface ParsedChat {
  chatName: string;
  messages: ChatMessage[];
  /** How the day and month were read; "dmy" is day first. */
  dateOrder?: "dmy" | "mdy";
}

export type DateOrder = "auto" | "dmy" | "mdy";

// 12/03/24, 9:41 PM - Asha: hi   |   [12/03/2024, 21:41:07] Asha: hi   |   12.03.24, 21:41 - Asha: hi
const LINE =
  /^\[?(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4}),?\s+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?(?:\s?([AaPp])\.?\s?[Mm]\.?)?\]?\s?(?:-\s)?(.*)$/;

const MEDIA_ONLY =
  /^(?:<Media omitted>|<attached: .+>|(?:image|video|audio|sticker|GIF|document|Contact card) omitted|This message was deleted\.?|You deleted this message\.?|null)$/i;

interface RawLine {
  a: number;
  b: number;
  year: number;
  hour: number;
  minute: number;
  second: number;
  rest: string;
}

function toTime(raw: RawLine, order: "dmy" | "mdy"): number {
  const day = order === "dmy" ? raw.a : raw.b;
  const month = order === "dmy" ? raw.b : raw.a;
  return new Date(raw.year, month - 1, day, raw.hour, raw.minute, raw.second).getTime();
}

/** Day-first or month-first? A number above 12 settles it; otherwise the order that keeps the chat going forward in time wins. */
export function detectDateOrder(lines: { a: number; b: number }[], times?: (order: "dmy" | "mdy") => number[]): "dmy" | "mdy" {
  if (lines.some((line) => line.a > 12)) return "dmy";
  if (lines.some((line) => line.b > 12)) return "mdy";
  if (!times) return "dmy";
  const backwards = (order: "dmy" | "mdy") => {
    const list = times(order);
    let count = 0;
    for (let i = 1; i < list.length; i += 1) if ((list[i] ?? 0) < (list[i - 1] ?? 0)) count += 1;
    return count;
  };
  return backwards("mdy") < backwards("dmy") ? "mdy" : "dmy";
}

export function whatsAppChatName(fileName: string): string {
  const base = fileName.replace(/\.(txt|zip)$/i, "");
  const match = /WhatsApp Chat (?:with|-)\s*(.+)$/i.exec(base);
  return (match?.[1] ?? "").trim() || "WhatsApp chat";
}

export function parseWhatsApp(text: string, fileName = "", order: DateOrder = "auto"): ParsedChat {
  const raws: RawLine[] = [];
  const bodies: string[][] = [];
  // Newer exports put narrow no-break spaces before AM/PM and direction marks at line starts.
  const lines = text.replace(/[\u202f\u00a0]/g, " ").replace(/[\u200e\u200f\u202a-\u202e]/g, "").split(/\r?\n/);
  for (const line of lines) {
    const match = LINE.exec(line);
    if (match) {
      let hour = Number(match[4]);
      const meridiem = match[7]?.toLowerCase();
      if (meridiem === "p" && hour < 12) hour += 12;
      if (meridiem === "a" && hour === 12) hour = 0;
      const yearRaw = Number(match[3]);
      raws.push({
        a: Number(match[1]),
        b: Number(match[2]),
        year: yearRaw < 100 ? 2000 + yearRaw : yearRaw,
        hour,
        minute: Number(match[5]),
        second: Number(match[6] ?? 0),
        rest: match[8] ?? "",
      });
      bodies.push([]);
    } else if (bodies.length > 0) {
      // A line without a date belongs to the message above it.
      bodies[bodies.length - 1]?.push(line);
    }
  }
  const dateOrder = order === "auto" ? detectDateOrder(raws, (o) => raws.map((raw) => toTime(raw, o))) : order;

  const messages: ChatMessage[] = [];
  raws.forEach((raw, i) => {
    const split = /^([^:]{1,60}?):\s([\s\S]*)$/.exec(raw.rest);
    // Lines without "Name: " are system notices ("Messages are end-to-end encrypted…").
    if (!split) return;
    const body = [split[2] ?? "", ...(bodies[i] ?? [])].join("\n").trim();
    if (!body || MEDIA_ONLY.test(body)) return;
    messages.push({ sender: (split[1] ?? "").trim(), text: body, at: toTime(raw, dateOrder) });
  });
  return { chatName: whatsAppChatName(fileName), messages, dateOrder };
}

export function looksLikeWhatsApp(text: string): boolean {
  const lines = text.replace(/[\u202f\u00a0]/g, " ").replace(/[\u200e\u200f]/g, "").split(/\r?\n/, 40);
  return lines.filter((line) => LINE.test(line)).length >= Math.min(3, lines.length);
}

interface TelegramMessage {
  type?: string;
  date?: string;
  date_unixtime?: string;
  from?: string | null;
  forwarded_from?: string | null;
  text?: string | (string | { text?: string })[];
}
interface TelegramChat {
  name?: string | null;
  messages?: TelegramMessage[];
}

function telegramText(text: TelegramMessage["text"]): string {
  if (typeof text === "string") return text;
  if (!Array.isArray(text)) return "";
  return text.map((part) => (typeof part === "string" ? part : (part.text ?? ""))).join("");
}

/** Reads a single-chat export (result.json) or a full account export with many chats. */
export function parseTelegramExport(json: unknown): ParsedChat[] {
  const root = json as TelegramChat & { chats?: { list?: TelegramChat[] } };
  const chats = Array.isArray(root?.messages) ? [root] : (root?.chats?.list ?? []);
  return chats
    .map((chat) => ({
      chatName: chat.name?.trim() || "Telegram chat",
      messages: (chat.messages ?? [])
        .filter((message) => message.type === "message")
        .map((message) => {
          const body = telegramText(message.text).trim();
          const at = message.date_unixtime ? Number(message.date_unixtime) * 1000 : Date.parse(message.date ?? "");
          const sender = message.from?.trim() || "Unknown";
          return {
            sender: message.forwarded_from ? `${sender} (forwarded from ${message.forwarded_from})` : sender,
            text: body,
            at,
          };
        })
        .filter((message) => message.text && Number.isFinite(message.at)),
    }))
    .filter((chat) => chat.messages.length > 0);
}

function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function clip(text: string, max = 70): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

export interface ChatImportResult {
  created: number;
  skipped: number;
}

/**
 * Each message becomes a "message" item with its sender, chat name and original time,
 * or one item per day when grouped. Importing the same export again adds nothing twice.
 */
export async function importChat(
  chat: ParsedChat,
  options: { groupByDay: boolean; onProgress?: (done: number, total: number) => void },
): Promise<ChatImportResult> {
  const drafts: { key: string; title: string; content: string; at: number; meta: Item["sourceMeta"] }[] = [];
  if (options.groupByDay) {
    const days = new Map<string, ChatMessage[]>();
    for (const message of chat.messages) {
      const key = dayKey(message.at);
      days.set(key, [...(days.get(key) ?? []), message]);
    }
    for (const [day, list] of days) {
      const first = list[0];
      if (!first) continue;
      drafts.push({
        key: `chat-day:${chat.chatName}:${day}`,
        title: `${chat.chatName} · ${new Date(first.at).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}`,
        content: list
          .map((m) => `${new Date(m.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })} ${m.sender}: ${m.text}`)
          .join("\n"),
        at: first.at,
        meta: { chatName: chat.chatName, senders: [...new Set(list.map((m) => m.sender))], date: day },
      });
    }
  } else {
    for (const message of chat.messages) {
      drafts.push({
        key: `chat:${chat.chatName}:${message.at}:${message.sender}:${message.text}`,
        title: `${message.sender}: ${clip(message.text)}`,
        content: message.text,
        at: message.at,
        meta: { chatName: chat.chatName, sender: message.sender },
      });
    }
  }

  let created = 0;
  let skipped = 0;
  for (const [i, draft] of drafts.entries()) {
    const id = await stableId(draft.key);
    if (await db.items.get(id)) {
      skipped += 1;
    } else {
      await createItem({
        id,
        type: "message",
        title: draft.title,
        content: draft.content,
        source: "import",
        sourceMeta: draft.meta,
        status: "processed",
        capturedAt: draft.at,
      });
      created += 1;
    }
    if (i % 50 === 0) options.onProgress?.(i + 1, drafts.length);
  }
  return { created, skipped };
}
