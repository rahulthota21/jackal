import { chat, NoProviderError, type ChatMessage, type ChatOptions, type ChatResult } from "./ai/chat";
import { hasLocalProvider, hasUsableProvider } from "./ai/providers";
import { itemChunks } from "./chunk";
import { db, type AnswerCacheEntry, type Item } from "./db";
import { factsForQuestion, isListQuestion, type DedupedFact } from "./facts";
import { createItem } from "./items";
import { neurons } from "./neurons";
import { retrievePassages, type Passage } from "./retrieve";
import { queryTerms } from "./search";
import { createStore } from "./store";

/* Ask your brain (features 23, 25, 34, 35), with facts for counting questions, follow-ups,
   asking about one item, and saving an answer as a note. */

/** Lowercase, trim, collapse spaces (feature 34). */
export function normalizeQuestion(question: string): string {
  return question.toLowerCase().trim().replace(/\s+/g, " ");
}

/** A cached answer is stale once this many items were added after it was written. */
export const STALE_AFTER_NEW_ITEMS = 10;

export function isStale(entry: Pick<AnswerCacheEntry, "itemCountAtCreation">, itemCount: number): boolean {
  return itemCount - entry.itemCountAtCreation >= STALE_AFTER_NEW_ITEMS;
}

/** A fact with the numbers of the sources it comes from. */
export interface CitedFact extends DedupedFact {
  sources: number[];
}

export function buildMessages(question: string, passages: Passage[], now = new Date(), facts: CitedFact[] = []): ChatMessage[] {
  const sources = passages
    .map((p) => {
      const date = new Date(p.capturedAt).toISOString().slice(0, 10);
      return `[${p.n}] ${p.title} (${p.type}, saved ${date})\n${p.text}`;
    })
    .join("\n\n");
  const factLines = facts
    .map((fact) => `- ${fact.kind}: ${fact.value}${fact.detail ? ` (${fact.detail})` : ""}, in ${fact.itemIds.length} ${fact.itemIds.length === 1 ? "note" : "notes"}${fact.sources.map((n) => ` [${n}]`).join("")}`)
    .join("\n");
  return [
    {
      role: "system",
      content: [
        "You answer questions about the user's own saved notes.",
        "Use only the numbered sources below. Do not use outside knowledge and do not guess.",
        facts.length > 0
          ? "For counting and listing, rely on the facts list: it covers all of the user's notes and is already deduplicated, so count its lines rather than the sources. Name each thing you count."
          : "",
        "Cite every claim with the source number in square brackets, like [1] or [2][3].",
        "If the sources do not contain the answer, say plainly that the notes don't contain it, and mention what related information they do hold, if any.",
        "Be brief and direct. Write plain text without markdown headings.",
        `Today is ${now.toISOString().slice(0, 10)}.`,
      ]
        .filter(Boolean)
        .join(" "),
    },
    {
      role: "user",
      content: `${facts.length > 0 ? `Facts from all notes (${facts.length} distinct):\n${factLines}\n\n` : ""}Sources:\n\n${sources}\n\nQuestion: ${question}`,
    },
  ];
}

/* ---------- follow-ups ---------- */

/** How many earlier question-and-answer pairs a follow-up can lean on. */
export const HISTORY_PAIRS = 4;

export interface QaPair {
  question: string;
  answer: string;
}

const LEANS_BACK = /\b(it|its|that|those|these|this|they|them|their|he|she|his|her|him|there|one|ones|same|also|else|more|other|others|again|instead)\b/i;

/** Whether a question only makes sense with the conversation before it ("and the second one?"). */
export function looksLikeFollowUp(question: string): boolean {
  const text = question.trim();
  if (!text) return false;
  if (/^(and|but|so|or|what about|how about|why|also)\b/i.test(text)) return true;
  if (LEANS_BACK.test(text)) return true;
  return queryTerms(text).length <= 2;
}

type ChatFn = (options: ChatOptions) => Promise<ChatResult>;

/** Rewrites a follow-up into a question that stands on its own. Falls back to the question as asked. */
export async function rewriteFollowUp(question: string, history: QaPair[], chatFn: ChatFn = chat): Promise<string> {
  const recent = history.slice(-HISTORY_PAIRS);
  if (recent.length === 0 || !looksLikeFollowUp(question)) return question;
  try {
    const result = await chatFn({
      maxTokens: 80,
      temperature: 0,
      messages: [
        {
          role: "system",
          content:
            "Rewrite the user's last question so it can be understood without the conversation: replace words like it, that, they or there with what they refer to. Keep it one short question in the user's language. Do not answer it. Reply with the question only.",
        },
        {
          role: "user",
          content: `${recent.map((pair) => `Q: ${pair.question}\nA: ${pair.answer.slice(0, 500)}`).join("\n\n")}\n\nLast question: ${question}`,
        },
      ],
    });
    const line = result.text.trim().split("\n")[0]?.replace(/^(standalone question|question|q)\s*:\s*/i, "").replace(/^["“]|["”]$/g, "").trim() ?? "";
    return line && line.length <= 300 ? line : question;
  } catch {
    return question;
  }
}

/* ---------- one item ---------- */

/** The passages of one item that best match the question (feature 21). */
export function passagesInItem(item: Item, question: string, limit = 8): Passage[] {
  const terms = queryTerms(question);
  const scored = itemChunks(item).map((chunk) => {
    const lower = chunk.text.toLowerCase();
    return { chunk, score: terms.reduce((sum, term) => sum + (lower.includes(term) ? 1 : 0), 0) };
  });
  // The best matches, shown in the order they appear in the item.
  const picked = [...scored]
    .sort((a, b) => b.score - a.score || a.chunk.position - b.chunk.position)
    .slice(0, limit)
    .sort((a, b) => a.chunk.position - b.chunk.position);
  return picked.map(({ chunk }, index) => ({
    n: index + 1,
    itemId: item.id,
    position: chunk.position,
    title: item.title || "Untitled",
    type: item.type,
    capturedAt: item.capturedAt,
    text: chunk.text,
  }));
}

export type TurnStatus = "thinking" | "streaming" | "done" | "search-only" | "empty" | "failed";

export interface Turn {
  id: string;
  question: string;
  /** The question as rewritten to stand on its own, when it was a follow-up. */
  standalone: string | null;
  /** The item this question is about, when asked from an item. */
  scope: { id: string; title: string } | null;
  status: TurnStatus;
  answer: string;
  passages: Passage[];
  /** Facts used for a counting or listing question. */
  facts: CitedFact[];
  rangeLabel: string | null;
  /** Set when the answer came from the cache. */
  cachedAt: number | null;
  stale: boolean;
  /** Why this turn shows passages instead of an answer. */
  searchOnlyReason: "no-provider" | "offline" | "unavailable" | null;
  truncated: boolean;
  providerName: string | null;
  /** The note this answer was saved as. */
  savedAs: string | null;
}

export const askTurns = createStore<Turn[]>([]);

function patchTurn(id: string, patch: Partial<Turn>): void {
  askTurns.set((turns) => turns.map((turn) => (turn.id === id ? { ...turn, ...patch } : turn)));
}

async function liveItemCount(): Promise<number> {
  return db.items.filter((item) => item.deletedAt === null).count();
}

export interface AskOptions {
  /** Skip the cache and ask again. */
  refresh?: boolean;
  /** Try providers that are cooling down. */
  force?: boolean;
  /** Reuse an existing turn instead of adding one. */
  turnId?: string;
  /** Search inside this item only. */
  itemId?: string;
}

/** Adds the notes a fact comes from to the sources, so the answer can cite them. */
async function citeFacts(facts: DedupedFact[], passages: Passage[], maxPassages = 14): Promise<CitedFact[]> {
  const cited: CitedFact[] = [];
  for (const fact of facts) {
    const sources: number[] = [];
    for (const itemId of fact.itemIds.slice(0, 3)) {
      let passage = passages.find((p) => p.itemId === itemId);
      if (!passage && passages.length < maxPassages) {
        const item = await db.items.get(itemId);
        const chunk = item ? itemChunks(item)[0] : undefined;
        if (item && chunk) {
          passage = { n: passages.length + 1, itemId, position: chunk.position, title: item.title || "Untitled", type: item.type, capturedAt: item.capturedAt, text: chunk.text.slice(0, 600) };
          passages.push(passage);
        }
      }
      if (passage) sources.push(passage.n);
    }
    cited.push({ ...fact, sources });
  }
  return cited;
}

export async function ask(question: string, options: AskOptions = {}): Promise<void> {
  const text = question.trim();
  if (!text) return;
  const id = options.turnId ?? crypto.randomUUID();
  const previous = askTurns.get();
  const scopeItem = options.itemId ? ((await db.items.get(options.itemId)) ?? null) : null;
  const scope = scopeItem && scopeItem.deletedAt === null ? { id: scopeItem.id, title: scopeItem.title || "Untitled" } : null;
  const blank: Turn = {
    id,
    question: text,
    standalone: null,
    scope,
    status: "thinking",
    answer: "",
    passages: [],
    facts: [],
    rangeLabel: null,
    cachedAt: null,
    stale: false,
    searchOnlyReason: null,
    truncated: false,
    providerName: null,
    savedAs: null,
  };
  if (options.turnId) patchTurn(id, blank);
  else askTurns.set((turns) => [...turns, blank]);

  try {
    const online = navigator.onLine;
    const local = await hasLocalProvider();
    const canAnswer = (online || local) && (await hasUsableProvider());

    // Follow-ups lean on the last few answered questions in the same conversation.
    const history: QaPair[] = previous
      .filter((turn) => turn.id !== id && turn.status === "done" && turn.answer.trim() && (turn.scope?.id ?? null) === (scope?.id ?? null))
      .slice(-HISTORY_PAIRS)
      .map((turn) => ({ question: turn.standalone ?? turn.question, answer: turn.answer }));
    const standalone = canAnswer ? await rewriteFollowUp(text, history) : text;
    if (standalone !== text) patchTurn(id, { standalone });
    const key = `${scope ? `item:${scope.id}:` : ""}${normalizeQuestion(standalone)}`;

    if (!options.refresh) {
      const cached = await db.answerCache.get(key);
      if (cached) {
        patchTurn(id, {
          status: "done",
          answer: cached.answer,
          passages: cached.citations as Passage[],
          cachedAt: cached.createdAt,
          stale: isStale(cached, await liveItemCount()),
        });
        return;
      }
    }

    let passages: Passage[];
    let rangeLabel: string | null = null;
    if (scopeItem && scope) passages = passagesInItem(scopeItem, standalone);
    else {
      const found = await retrievePassages(standalone);
      passages = found.passages;
      rangeLabel = found.range?.label ?? null;
    }
    // Counting and listing questions read the facts first (they cover every note, not just the top passages).
    const facts = !scope && isListQuestion(standalone) ? await citeFacts(await factsForQuestion(standalone), passages) : [];
    patchTurn(id, { passages, facts, rangeLabel });
    if (passages.length === 0 && facts.length === 0) {
      patchTurn(id, { status: "empty" });
      return;
    }

    if (!online && !local) {
      patchTurn(id, { status: "search-only", searchOnlyReason: "offline" });
      return;
    }
    if (!canAnswer) {
      patchTurn(id, { status: "search-only", searchOnlyReason: "no-provider" });
      return;
    }

    let answer = "";
    const result = await chat({
      messages: buildMessages(standalone, passages, new Date(), facts),
      ...(options.force ? { force: true } : {}),
      onToken: (piece) => {
        answer += piece;
        patchTurn(id, { status: "streaming", answer });
      },
    });
    patchTurn(id, {
      status: "done",
      answer: result.text,
      truncated: result.truncated,
      providerName: result.providerName,
    });
    if (!result.truncated && result.text.trim()) {
      await db.answerCache.put({
        questionKey: key,
        question: standalone,
        answer: result.text,
        citations: passages,
        createdAt: Date.now(),
        itemCountAtCreation: await liveItemCount(),
      });
    }
  } catch (error) {
    if (error instanceof NoProviderError && error.reason === "all-failed") {
      patchTurn(id, { status: "failed" });
      neurons.set({
        statuses: error.statuses,
        onRetry: () => void ask(text, { refresh: true, force: true, turnId: id, ...(options.itemId ? { itemId: options.itemId } : {}) }),
        onShowNotes: () => patchTurn(id, { status: "search-only", searchOnlyReason: "unavailable" }),
      });
      return;
    }
    patchTurn(id, { status: "search-only", searchOnlyReason: "unavailable" });
  }
}

export function clearAsk(): void {
  askTurns.set([]);
}

/* ---------- save an answer as a note ---------- */

/** The answer as note text: [1] becomes a [[link]] to the cited item, and the sources are listed below. */
export function answerAsNote(turn: Pick<Turn, "answer" | "passages">): string {
  const titleOf = (n: number) => turn.passages.find((p) => p.n === n)?.title;
  const link = (title: string) => `[[${title.replace(/[[\]|]/g, " ").replace(/\s+/g, " ").trim()}]]`;
  const body = turn.answer.replace(/ ?\[(\d+(?:\s*,\s*\d+)*)\]/g, (whole, list: string) => {
    const links = list
      .split(",")
      .map((n) => titleOf(Number(n.trim())))
      .filter((title): title is string => !!title)
      .map(link);
    return links.length > 0 ? ` (${[...new Set(links)].join(", ")})` : whole;
  });
  const cited = new Set<number>();
  for (const match of turn.answer.matchAll(/\[(\d+(?:\s*,\s*\d+)*)\]/g)) for (const n of (match[1] ?? "").split(",")) cited.add(Number(n.trim()));
  const sources = [...new Set(turn.passages.filter((p) => cited.size === 0 || cited.has(p.n)).map((p) => link(p.title)))];
  return `${body.trim()}${sources.length > 0 ? `\n\n## Sources\n${sources.map((source) => `- ${source}`).join("\n")}` : ""}`;
}

/** "Save answer as note" (feature 21). */
export async function saveAnswerAsNote(turnId: string): Promise<Item | null> {
  const turn = askTurns.get().find((t) => t.id === turnId);
  if (!turn || !turn.answer.trim()) return null;
  const item = await createItem({
    type: "note",
    title: turn.standalone ?? turn.question,
    content: answerAsNote(turn),
    status: "processed",
    tags: ["answer"],
    sourceMeta: { answer: true },
  });
  patchTurn(turnId, { savedAs: item.id });
  return item;
}
