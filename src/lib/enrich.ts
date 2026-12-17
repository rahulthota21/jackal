import Dexie from "dexie";
import { chat, NoProviderError } from "./ai/chat";
import { hasUsableProvider } from "./ai/providers";
import { itemText, wordCount } from "./chunk";
import { db, getSetting, type Item } from "./db";
import { normalizeTag } from "./detect";
import { onItemEvent } from "./events";
import { allTags, updateItem } from "./items";

/*
 * Background AI for new captures: tags (feature 13) and a short summary for long items
 * (feature 32). It runs after the save, one item at a time, and stays silent when AI is
 * unavailable: the item keeps a "pending" mark and is picked up again later.
 */

export const SUMMARY_MIN_WORDS = 300;
const ENRICHABLE = new Set(["note", "link", "message", "code", "pdf"]);

export function needsSummary(item: Pick<Item, "content" | "summary">): boolean {
  return item.summary === null && wordCount(item.content) > SUMMARY_MIN_WORDS;
}

/** Pulls the first JSON object out of a model reply, however it is wrapped. */
export function parseEnrichment(reply: string): { tags: string[]; summary: string | null } {
  const match = /\{[\s\S]*\}/.exec(reply);
  if (!match) return { tags: [], summary: null };
  try {
    const parsed = JSON.parse(match[0]) as { tags?: unknown; summary?: unknown };
    const tags = Array.isArray(parsed.tags)
      ? [...new Set(parsed.tags.filter((t): t is string => typeof t === "string").map(normalizeTag).filter(Boolean))].slice(0, 5)
      : [];
    const summary = typeof parsed.summary === "string" && parsed.summary.trim() ? parsed.summary.trim() : null;
    return { tags, summary };
  } catch {
    return { tags: [], summary: null };
  }
}

const queue: string[] = [];
let running = false;

async function enrich(item: Item): Promise<void> {
  const wantSummary = needsSummary(item);
  const wantTags = item.tags.length === 0;
  if (!wantSummary && !wantTags) return;
  const existing = (await allTags()).slice(0, 200);
  const result = await chat({
    maxTokens: 400,
    messages: [
      {
        role: "system",
        content: [
          "You organize a personal note. Reply with one JSON object and nothing else.",
          'Shape: {"tags": string[]' + (wantSummary ? ', "summary": string' : "") + "}.",
          "tags: 1 to 5 short lowercase topic tags. Reuse tags from the existing list whenever one fits; invent a new one only when none does.",
          wantSummary ? "summary: 2 to 3 plain sentences that say what the note contains." : "",
        ].join(" "),
      },
      {
        role: "user",
        content: `Existing tags: ${existing.join(", ") || "(none yet)"}\n\nTitle: ${item.title}\n\n${itemText(item).slice(0, 6000)}`,
      },
    ],
  });
  const { tags, summary } = parseEnrichment(result.text);
  const current = await db.items.get(item.id);
  if (!current || current.deletedAt !== null) return;
  const { aiPending: _done, ...meta } = current.sourceMeta;
  await updateItem(item.id, {
    sourceMeta: meta,
    // Tags the user added in the meantime win.
    ...(current.tags.length === 0 && tags.length > 0 ? { tags } : {}),
    ...(wantSummary && summary && current.summary === null ? { summary } : {}),
  });
}

async function run(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (queue.length > 0) {
      const id = queue[0];
      if (!id) break;
      if (!navigator.onLine || !(await hasUsableProvider())) break;
      if (!(await getSetting("autoEnrich", true))) break;
      const item = await db.items.get(id);
      if (item && item.deletedAt === null && item.sourceMeta["aiPending"] === true) {
        try {
          await enrich(item);
        } catch (error) {
          // Every provider is resting: stop quietly and try again on the next open.
          if (error instanceof NoProviderError) break;
        }
      }
      queue.shift();
      // Be gentle with free-tier rate limits.
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  } finally {
    running = false;
  }
}

let started = false;

export function initEnrichment(): void {
  if (started) return;
  started = true;
  onItemEvent("saved", ({ item, captured }) => {
    if (!captured || !ENRICHABLE.has(item.type)) return;
    Dexie.ignoreTransaction(() => {
      void updateItem(item.id, { sourceMeta: { ...item.sourceMeta, aiPending: true } })
        .then(() => { queue.push(item.id); void run(); }).catch(() => undefined);
    });
  });
  const resume = () =>
    void db.items
      .where("status")
      .equals("inbox")
      .filter((item) => item.deletedAt === null && item.sourceMeta["aiPending"] === true)
      .primaryKeys()
      .then((ids) => {
        for (const id of ids) if (!queue.includes(id)) queue.push(id);
        void run();
      });
  window.addEventListener("online", resume);
  // A provider that was just added or fixed can pick up captures that were waiting.
  db.aiProviders.hook("updating", () => void setTimeout(resume, 800));
  resume();
}

export function parseBullets(reply: string): string[] {
  return reply
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
    .filter(Boolean)
    .slice(0, 5);
}

/** TL;DR (feature 33): five bullet points, asked for by the user. Throws NoProviderError. */
export async function makeTldr(itemId: string, force = false): Promise<string[]> {
  const item = await db.items.get(itemId);
  if (!item) return [];
  const result = await chat({
    maxTokens: 500,
    ...(force ? { force: true } : {}),
    messages: [
      {
        role: "system",
        content:
          "Summarize the text as exactly 5 short bullet points, one per line, each starting with '- '. Use only what the text says. No introduction and no closing line.",
      },
      { role: "user", content: `Title: ${item.title}\n\n${item.content.slice(0, 24_000)}` },
    ],
  });
  const bullets = parseBullets(result.text);
  const current = await db.items.get(itemId);
  if (current && bullets.length > 0) {
    await updateItem(itemId, { sourceMeta: { ...current.sourceMeta, tldr: bullets } });
  }
  return bullets;
}
