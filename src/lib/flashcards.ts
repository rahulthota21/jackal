import { chat } from "./ai/chat";
import { itemText } from "./chunk";
import { db, getSetting, setSetting, type Flashcard } from "./db";
import { localDay } from "./items";

/*
 * Flashcards (feature 37) with SM-2 scheduling. A card belongs to an item, or to none
 * (itemId "") when it was written by hand on the Review screen.
 */

export type Grade = "again" | "hard" | "good" | "easy";
export const GRADES: Grade[] = ["again", "hard", "good", "easy"];
export const GRADE_LABELS: Record<Grade, string> = { again: "Again", hard: "Hard", good: "Good", easy: "Easy" };

/** SM-2 quality scores: Again is a failed recall, the other three are passes. */
const QUALITY: Record<Grade, number> = { again: 1, hard: 3, good: 4, easy: 5 };

export const START_EASE = 2.5;
export const MIN_EASE = 1.3;
/** A forgotten card comes back in the same sitting. */
export const AGAIN_DELAY_MS = 10 * 60_000;
const DAY_MS = 86_400_000;

export type Schedule = Pick<Flashcard, "ease" | "interval" | "repetitions" | "dueAt">;

/** The SM-2 step: `interval` is in days. */
export function sm2(card: Pick<Flashcard, "ease" | "interval" | "repetitions">, grade: Grade, now: number): Schedule {
  const q = QUALITY[grade];
  const ease = Math.max(MIN_EASE, card.ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)));
  if (q < 3) return { ease, interval: 0, repetitions: 0, dueAt: now + AGAIN_DELAY_MS };
  const repetitions = card.repetitions + 1;
  const interval = repetitions === 1 ? 1 : repetitions === 2 ? 6 : Math.max(1, Math.round(card.interval * ease));
  return { ease, interval, repetitions, dueAt: now + interval * DAY_MS };
}

/** "10 min", "1 day", "3 weeks": what a grade button promises. */
export function intervalLabel(schedule: Pick<Schedule, "interval">): string {
  const days = schedule.interval;
  if (days === 0) return "10 min";
  if (days === 1) return "1 day";
  if (days < 14) return `${days} days`;
  if (days < 60) return `${Math.round(days / 7)} weeks`;
  if (days < 365) return `${Math.round(days / 30)} months`;
  const years = Math.round((days / 365) * 10) / 10;
  return `${years} ${years === 1 ? "year" : "years"}`;
}

export async function createCard(itemId: string, front: string, back: string): Promise<Flashcard | null> {
  const card: Flashcard = {
    id: crypto.randomUUID(),
    itemId,
    front: front.trim(),
    back: back.trim(),
    ease: START_EASE,
    interval: 0,
    repetitions: 0,
    dueAt: Date.now(),
  };
  if (!card.front || !card.back) return null;
  await db.flashcards.add(card);
  return card;
}

export async function deleteCard(id: string): Promise<void> {
  await db.flashcards.delete(id);
}

export async function gradeCard(card: Flashcard, grade: Grade, now = Date.now()): Promise<Schedule> {
  const next = sm2(card, grade, now);
  await db.flashcards.update(card.id, next);
  await recordReviewDay(new Date(now));
  return next;
}

/** Cards to review now, oldest first. Cards of deleted items are left out. */
export async function dueCards(now = Date.now()): Promise<Flashcard[]> {
  const cards = await db.flashcards.where("dueAt").belowOrEqual(now).sortBy("dueAt");
  const ids = [...new Set(cards.map((card) => card.itemId).filter(Boolean))];
  const items = await db.items.bulkGet(ids);
  const gone = new Set(ids.filter((_, index) => !items[index] || items[index]?.deletedAt !== null));
  return cards.filter((card) => !gone.has(card.itemId));
}

export interface Streak {
  /** Local calendar day (YYYY-MM-DD) of the last review. */
  lastDay: string;
  count: number;
}

function dayBefore(day: string): string {
  const [y = 0, m = 1, d = 1] = day.split("-").map(Number);
  return localDay(new Date(y, m - 1, d - 1));
}

/** One more day in a row, the same day again, or a fresh start after a gap. */
export function nextStreak(previous: Streak | null, today: string): Streak {
  if (previous?.lastDay === today) return previous;
  if (previous && previous.lastDay === dayBefore(today)) return { lastDay: today, count: previous.count + 1 };
  return { lastDay: today, count: 1 };
}

/** Days in a row with a review; a streak not continued yesterday or today is over. */
export function currentStreak(streak: Streak | null, today: string): number {
  if (!streak) return 0;
  return streak.lastDay === today || streak.lastDay === dayBefore(today) ? streak.count : 0;
}

async function recordReviewDay(now: Date): Promise<void> {
  const today = localDay(now);
  const previous = await getSetting<Streak | null>("reviewStreak", null);
  const next = nextStreak(previous, today);
  if (next !== previous) await setSetting("reviewStreak", next);
}

/** Reads question/answer pairs out of a model reply, however it is wrapped. */
export function parseCards(reply: string): { front: string; back: string }[] {
  const match = /\[[\s\S]*\]/.exec(reply);
  if (!match) return [];
  try {
    const parsed: unknown = JSON.parse(match[0]);
    if (!Array.isArray(parsed)) return [];
    const cards: { front: string; back: string }[] = [];
    for (const entry of parsed) {
      if (typeof entry !== "object" || entry === null) continue;
      const record = entry as Record<string, unknown>;
      const front = record["q"] ?? record["question"] ?? record["front"];
      const back = record["a"] ?? record["answer"] ?? record["back"];
      if (typeof front === "string" && typeof back === "string" && front.trim() && back.trim()) {
        cards.push({ front: front.trim(), back: back.trim() });
      }
    }
    return cards.slice(0, 10);
  } catch {
    return [];
  }
}

/** Asks AI for cards from one item (the user pressed the button). Throws NoProviderError. */
export async function generateCards(itemId: string, force = false): Promise<number> {
  const item = await db.items.get(itemId);
  if (!item) return 0;
  const existing = await db.flashcards.where("itemId").equals(itemId).toArray();
  const result = await chat({
    maxTokens: 900,
    ...(force ? { force: true } : {}),
    messages: [
      {
        role: "system",
        content:
          'Write flashcards that test the key facts in the note. Reply with one JSON array and nothing else: [{"q": "question", "a": "answer"}]. 3 to 8 cards. Each question tests one fact and can be answered without seeing the note; each answer is one short sentence. Use only what the note says.',
      },
      { role: "user", content: `Title: ${item.title}\n\n${itemText(item).slice(0, 12_000)}` },
    ],
  });
  const known = new Set(existing.map((card) => card.front.toLowerCase()));
  let made = 0;
  for (const card of parseCards(result.text)) {
    if (known.has(card.front.toLowerCase())) continue;
    known.add(card.front.toLowerCase());
    if (await createCard(itemId, card.front, card.back)) made += 1;
  }
  return made;
}
