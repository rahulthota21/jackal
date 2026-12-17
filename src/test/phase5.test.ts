import { describe, expect, it } from "vitest";

import type { Item } from "@/lib/db";
import { buildDigest, lastWeek, tagThemes } from "@/lib/digest";
import { AGAIN_DELAY_MS, currentStreak, intervalLabel, MIN_EASE, nextStreak, parseCards, sm2, START_EASE } from "@/lib/flashcards";
import { agoLabel, earlierSameDays } from "@/lib/review";

const DAY = 86_400_000;
const fresh = { ease: START_EASE, interval: 0, repetitions: 0 };

function item(patch: Partial<Item>): Item {
  return {
    id: "i", type: "note", title: "A note", content: "", source: "manual", url: null, sourceMeta: {}, fileRef: null,
    summary: null, tags: [], collectionId: null, pinned: 0, favorite: 0, status: "processed", createdAt: 0, updatedAt: 0,
    capturedAt: 0, deletedAt: null, syncedAt: null, contentHash: "", ...patch,
  };
}

describe("SM-2 scheduling (feature 37)", () => {
  it("spaces a remembered card 1 day, then 6 days, then by its ease", () => {
    const first = sm2(fresh, "good", 0);
    expect(first).toMatchObject({ interval: 1, repetitions: 1, ease: 2.5, dueAt: DAY });
    const second = sm2(first, "good", 0);
    expect(second).toMatchObject({ interval: 6, repetitions: 2, dueAt: 6 * DAY });
    expect(sm2(second, "good", 0)).toMatchObject({ interval: 15, repetitions: 3 });
  });

  it("Again starts the card over and brings it back in ten minutes", () => {
    const learned = { ease: 2.5, interval: 15, repetitions: 3 };
    const next = sm2(learned, "again", 1000);
    expect(next).toMatchObject({ interval: 0, repetitions: 0, dueAt: 1000 + AGAIN_DELAY_MS });
    expect(next.ease).toBeLessThan(2.5);
  });

  it("Easy raises the ease, Hard lowers it, and it never drops under 1.3", () => {
    expect(sm2(fresh, "easy", 0).ease).toBeCloseTo(2.6);
    expect(sm2(fresh, "hard", 0).ease).toBeCloseTo(2.36);
    let card = { ...fresh };
    for (let i = 0; i < 20; i += 1) card = sm2(card, "again", 0);
    expect(card.ease).toBe(MIN_EASE);
  });

  it("labels what each button promises", () => {
    expect(intervalLabel({ interval: 0 })).toBe("10 min");
    expect(intervalLabel({ interval: 1 })).toBe("1 day");
    expect(intervalLabel({ interval: 6 })).toBe("6 days");
    expect(intervalLabel({ interval: 21 })).toBe("3 weeks");
  });

  it("reads cards from a wrapped AI reply and drops incomplete ones", () => {
    const reply = 'Here you go:\n```json\n[{"q":"Capital of France?","a":"Paris"},{"q":"","a":"x"},{"question":"2+2?","answer":"4"}]\n```';
    expect(parseCards(reply)).toEqual([
      { front: "Capital of France?", back: "Paris" },
      { front: "2+2?", back: "4" },
    ]);
    expect(parseCards("sorry, I can't")).toEqual([]);
  });
});

describe("review streak", () => {
  it("counts days in a row and starts over after a gap", () => {
    const one = nextStreak(null, "2026-12-15");
    expect(one).toEqual({ lastDay: "2026-12-15", count: 1 });
    expect(nextStreak(one, "2026-12-15")).toBe(one);
    const two = nextStreak(one, "2026-12-16");
    expect(two.count).toBe(2);
    expect(nextStreak(two, "2026-12-18").count).toBe(1);
    expect(nextStreak({ lastDay: "2026-12-31", count: 4 }, "2027-01-01").count).toBe(5);
  });

  it("shows a streak only while it is still alive", () => {
    const streak = { lastDay: "2026-12-15", count: 3 };
    expect(currentStreak(streak, "2026-12-15")).toBe(3);
    expect(currentStreak(streak, "2026-12-16")).toBe(3);
    expect(currentStreak(streak, "2026-12-17")).toBe(0);
  });
});

describe("On this day (feature 36)", () => {
  it("finds the same date in earlier months and years, back to the first capture", () => {
    const now = new Date(2026, 11, 17, 15);
    const windows = earlierSameDays(now, new Date(2025, 10, 1).getTime());
    expect(windows.map((w) => w.monthsAgo)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    expect(new Date(windows[11]!.start)).toEqual(new Date(2025, 11, 17));
    expect(windows[0]!.end - windows[0]!.start).toBe(DAY);
  });

  it("skips months that don't have the day instead of moving it", () => {
    const windows = earlierSameDays(new Date(2026, 4, 31), new Date(2026, 0, 1).getTime());
    // April and February have no 31st.
    expect(windows.map((w) => new Date(w.start).getMonth())).toEqual([2, 0]);
  });

  it("words the distance", () => {
    expect(agoLabel(1)).toBe("1 month ago");
    expect(agoLabel(12)).toBe("1 year ago");
    expect(agoLabel(26)).toBe("2 years, 2 months ago");
  });
});

describe("weekly digest (feature 38)", () => {
  it("covers Monday to Sunday of the week that just ended", () => {
    // Thursday 17 Dec 2026 → Mon 7 Dec to Mon 14 Dec.
    const week = lastWeek(new Date(2026, 11, 17, 9));
    expect(new Date(week.start)).toEqual(new Date(2026, 11, 7));
    expect(new Date(week.end)).toEqual(new Date(2026, 11, 14));
    expect(week.key).toBe("2026-12-07");
    // On the Sunday itself the week isn't over yet, on Monday it is.
    expect(lastWeek(new Date(2026, 11, 13, 23)).key).toBe("2026-11-30");
    expect(lastWeek(new Date(2026, 11, 14, 0, 1)).key).toBe("2026-12-07");
  });

  it("lists themes, open tasks and notable links", () => {
    const items = [
      item({ id: "a", title: "Sourdough starter", tags: ["baking"] }),
      item({ id: "b", type: "link", title: "Oven guide", url: "https://example.com/oven", tags: ["baking"] }),
    ];
    const text = buildDigest({ items, tasks: [{ text: "Buy flour", item: items[0]! }], themes: ["Baking bread at home."] });
    expect(text).toContain("You saved 2 items last week: 1 note, 1 link.");
    expect(text).toContain("## Themes\n- Baking bread at home.");
    expect(text).toContain("## Open tasks\n- Buy flour ([[Sourdough starter]])");
    expect(text).toContain("## Notable links\n- [Oven guide](https://example.com/oven)");
    expect(text).toContain("- [[Oven guide]]");
    // A digest must not create tasks of its own.
    expect(text).not.toContain("- [ ]");
  });

  it("falls back to the most used tags when AI gives no themes", () => {
    const items = [item({ tags: ["baking", "home"] }), item({ tags: ["baking"] })];
    expect(tagThemes(items)).toEqual(["#baking · 2 items", "#home · 1 item"]);
    expect(buildDigest({ items, tasks: [], themes: null })).toContain("## Themes\n- #baking · 2 items");
  });
});
