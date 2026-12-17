import Dexie from "dexie";

import { chat, NoProviderError, type ChatOptions, type ChatResult } from "./ai/chat";
import { hasUsableProvider } from "./ai/providers";
import { itemText, wordCount } from "./chunk";
import { db, FACT_KINDS, getSetting, type Fact, type FactKind, type Item } from "./db";
import { onItemEvent } from "./events";
import { queryTerms } from "./search";

/*
 * Facts (feature 7): the projects, people, places, organizations, amounts, dates, events and
 * skills an item mentions, pulled out in the background. Counting and listing questions read
 * these first, because "how many" can't be answered from eight passages.
 * Background AI: every failure here is silent, and nothing is extracted twice for the same text.
 */

export interface ParsedFact {
  kind: FactKind;
  value: string;
  detail: string;
}

const MAX_FACTS_PER_ITEM = 40;

/** Strict reading of the model's reply: anything that isn't exactly a fact is dropped. */
export function parseFacts(reply: string): ParsedFact[] {
  const match = /\{[\s\S]*\}|\[[\s\S]*\]/.exec(reply);
  if (!match) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(match[0]);
  } catch {
    return [];
  }
  const list = Array.isArray(parsed) ? parsed : (parsed as { facts?: unknown } | null)?.facts;
  if (!Array.isArray(list)) return [];
  const out: ParsedFact[] = [];
  const seen = new Set<string>();
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const { kind, value, detail } = entry as Record<string, unknown>;
    if (typeof kind !== "string" || !FACT_KINDS.includes(kind as FactKind)) continue;
    if (typeof value !== "string") continue;
    const cleanValue = value.replace(/\s+/g, " ").trim();
    if (!cleanValue || cleanValue.length > 160) continue;
    const key = `${kind}:${normalizeFactValue(cleanValue)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind: kind as FactKind, value: cleanValue, detail: typeof detail === "string" ? detail.replace(/\s+/g, " ").trim().slice(0, 300) : "" });
    if (out.length >= MAX_FACTS_PER_ITEM) break;
  }
  return out;
}

/** "Project Atlas!" and "project atlas" are the same thing. */
export function normalizeFactValue(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface DedupedFact {
  kind: FactKind;
  value: string;
  detail: string;
  /** How many items mention it, and which. */
  itemIds: string[];
}

/** One line per distinct thing: same kind, same value ignoring case and punctuation. */
export function dedupeFacts(facts: Pick<Fact, "kind" | "value" | "detail" | "itemId">[]): DedupedFact[] {
  const byKey = new Map<string, DedupedFact & { spellings: Map<string, number> }>();
  for (const fact of facts) {
    const norm = normalizeFactValue(fact.value);
    if (!norm) continue;
    const key = `${fact.kind}:${norm}`;
    const existing = byKey.get(key) ?? { kind: fact.kind, value: fact.value, detail: "", itemIds: [], spellings: new Map<string, number>() };
    if (!existing.itemIds.includes(fact.itemId)) existing.itemIds.push(fact.itemId);
    if (!existing.detail && fact.detail) existing.detail = fact.detail;
    existing.spellings.set(fact.value, (existing.spellings.get(fact.value) ?? 0) + 1);
    byKey.set(key, existing);
  }
  // Show the commonest spelling; on a tie, the tidiest one (no stray punctuation, a capital first).
  const tidy = (value: string) => (/^[\p{L}\p{N}].*[\p{L}\p{N})]$/u.test(value) ? 2 : 0) + (/^\p{Lu}/u.test(value) ? 1 : 0);
  return [...byKey.values()]
    .map(({ spellings, ...fact }) => ({
      ...fact,
      value: [...spellings.entries()].sort((x, y) => y[1] - x[1] || tidy(y[0]) - tidy(x[0]))[0]?.[0] ?? fact.value,
    }))
    .sort((x, y) => y.itemIds.length - x.itemIds.length || x.value.localeCompare(y.value));
}

/** Counting and listing questions: "how many", "list all", "which", "every". */
export function isListQuestion(question: string): boolean {
  return /\b(how many|list (all|every|the|my)|which|every|all (the|my|of)|count)\b/i.test(question);
}

const KIND_WORDS: [FactKind, RegExp][] = [
  ["project", /\bprojects?\b/i],
  ["person", /\b(people|person|persons|who|whom|colleagues?|friends?|contacts?)\b/i],
  ["place", /\b(places?|where|cit(y|ies)|countr(y|ies)|locations?)\b/i],
  ["organization", /\b(organi[sz]ations?|compan(y|ies)|teams?|clients?|vendors?)\b/i],
  ["amount", /\b(amounts?|how much|cost|costs|spent|spend|prices?|budgets?|paid)\b/i],
  ["date", /\b(dates?|deadlines?|when|birthdays?)\b/i],
  ["event", /\b(events?|meetings?|trips?|conferences?|appointments?)\b/i],
  ["skill", /\b(skills?|tools?|languages?|technolog(y|ies))\b/i],
];

/** The kinds of fact a question asks about; empty when it names none. */
export function kindsInQuestion(question: string): FactKind[] {
  return KIND_WORDS.filter(([, pattern]) => pattern.test(question)).map(([kind]) => kind);
}

const GENERIC = new Set("many list all every which count mention mentioned mentions saved save notes note have has did does there total number".split(" "));

/** The deduplicated facts that bear on a counting or listing question (live items only). */
export async function factsForQuestion(question: string, limit = 150): Promise<DedupedFact[]> {
  const kinds = kindsInQuestion(question);
  let rows = kinds.length > 0 ? await db.facts.where("kind").anyOf(kinds).toArray() : await db.facts.toArray();
  if (rows.length === 0) return [];
  const live = new Set<string>();
  for (const item of await db.items.bulkGet([...new Set(rows.map((row) => row.itemId))])) if (item && item.deletedAt === null) live.add(item.id);
  rows = rows.filter((row) => live.has(row.itemId));
  // Words that aren't the kind itself narrow the list ("which projects mention Priya").
  const kindWords = new Set(kinds.flatMap((kind) => [kind, `${kind}s`]));
  const terms = queryTerms(question).filter((term) => !GENERIC.has(term) && !kindWords.has(term) && !KIND_WORDS.some(([, p]) => p.test(term)));
  if (terms.length > 0) {
    const matching = rows.filter((row) => {
      const hay = `${row.value} ${row.detail}`.toLowerCase();
      return terms.some((term) => hay.includes(term));
    });
    if (matching.length > 0 || kinds.length === 0) rows = matching;
  }
  return dedupeFacts(rows).slice(0, limit);
}

type ChatFn = (options: ChatOptions) => Promise<ChatResult>;

export const FACT_MIN_WORDS = 8;

/** Reads the facts out of one item and stores them, replacing the item's earlier facts. */
export async function extractFacts(item: Item, chatFn: ChatFn = chat): Promise<number> {
  const text = itemText(item);
  let facts: ParsedFact[] = [];
  if (wordCount(text) >= FACT_MIN_WORDS) {
    const result = await chatFn({
      maxTokens: 900,
      temperature: 0,
      messages: [
        {
          role: "system",
          content: [
            "You extract facts from one personal note. Reply with one JSON object and nothing else.",
            'Shape: {"facts": [{"kind": string, "value": string, "detail": string}]}.',
            `kind is exactly one of: ${FACT_KINDS.join(", ")}.`,
            "value is the name itself, short and as written (a project name, a person's name, a place, an organization, an amount with its unit, a date, an event, a skill).",
            "detail is one short phrase saying what the note says about it, or an empty string.",
            'Only include what the note states. No guesses, no duplicates. If there is nothing, reply {"facts": []}.',
          ].join(" "),
        },
        { role: "user", content: `Title: ${item.title}\n\n${text.slice(0, 8000)}` },
      ],
    });
    facts = parseFacts(result.text);
  }
  const current = await db.items.get(item.id);
  // The text changed again, or the item is gone: this answer is for an older text.
  if (!current || current.deletedAt !== null || current.contentHash !== item.contentHash) return 0;
  await db.transaction("rw", db.facts, db.factState, async () => {
    await db.facts.where("itemId").equals(item.id).delete();
    if (facts.length > 0) {
      await db.facts.bulkAdd(facts.map((fact) => ({ id: crypto.randomUUID(), itemId: item.id, capturedAt: item.capturedAt, ...fact })));
    }
    await db.factState.put({ itemId: item.id, contentHash: item.contentHash });
  });
  return facts.length;
}

/** True when the item's text has changed since its facts were read (or they never were). */
export async function needsFacts(item: Pick<Item, "id" | "contentHash" | "deletedAt">): Promise<boolean> {
  if (item.deletedAt !== null) return false;
  return (await db.factState.get(item.id))?.contentHash !== item.contentHash;
}

/* ---------- background queue ---------- */

/** Wait this long after the last edit, so typing doesn't cost a request per pause. */
const SETTLE_MS = 20_000;
const BACKLOG_PER_SESSION = 60;
const queue: string[] = [];
const timers = new Map<string, ReturnType<typeof setTimeout>>();
let running = false;

async function run(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (queue.length > 0) {
      const id = queue[0];
      if (!id) break;
      if (!navigator.onLine || !(await hasUsableProvider()) || !(await getSetting("autoFacts", true))) break;
      const item = await db.items.get(id);
      if (item && (await needsFacts(item))) {
        try {
          await extractFacts(item);
        } catch (error) {
          // Every provider is resting: stop quietly; the next open picks it up.
          if (error instanceof NoProviderError) break;
        }
      }
      queue.shift();
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  } finally {
    running = false;
  }
}

function enqueue(id: string): void {
  if (!queue.includes(id)) queue.push(id);
  void run();
}

let started = false;

export function initFacts(): void {
  if (started) return;
  started = true;
  onItemEvent("saved", ({ item }) => {
    clearTimeout(timers.get(item.id));
    timers.set(
      item.id,
      setTimeout(() => {
        timers.delete(item.id);
        Dexie.ignoreTransaction(() => enqueue(item.id));
      }, SETTLE_MS),
    );
  });
  onItemEvent("deleted", ({ id }) => {
    clearTimeout(timers.get(id));
    Dexie.ignoreTransaction(() => {
      void db
        .transaction("rw", db.facts, db.factState, async () => {
          await db.facts.where("itemId").equals(id).delete();
          await db.factState.delete(id);
        })
        .catch(() => undefined);
    });
  });
  // Items saved before this existed, or while AI was unavailable: newest first, a few per session.
  const backlog = () =>
    void (async () => {
      if (!(await hasUsableProvider())) return;
      const states = new Map((await db.factState.toArray()).map((state) => [state.itemId, state.contentHash]));
      const ids: string[] = [];
      await db.items
        .orderBy("capturedAt")
        .reverse()
        .until(() => ids.length >= BACKLOG_PER_SESSION)
        .each((item) => {
          if (item.deletedAt === null && states.get(item.id) !== item.contentHash) ids.push(item.id);
        });
      for (const id of ids) if (!queue.includes(id)) queue.push(id);
      void run();
    })().catch(() => undefined);
  setTimeout(backlog, 8000);
  window.addEventListener("online", backlog);
}

export const FACT_KIND_LABELS: Record<FactKind, string> = {
  project: "Projects",
  person: "People",
  place: "Places",
  organization: "Organizations",
  amount: "Amounts",
  date: "Dates",
  event: "Events",
  skill: "Skills",
};
