import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatOptions, ChatResult } from "@/lib/ai/chat";
import { fallbackOrder, isLocalProvider, PROVIDER_PRESETS } from "@/lib/ai/presets";
import { addOwnProvider, isUsable } from "@/lib/ai/providers";
import { providerFetch } from "@/lib/ai/relay";
import { answerAsNote, buildMessages, looksLikeFollowUp, passagesInItem, rewriteFollowUp } from "@/lib/ask";
import { briefIsDue, briefSummary, buildBrief } from "@/lib/brief";
import { db, setSetting, type Item } from "@/lib/db";
import { dedupeFacts, extractFacts, factsForQuestion, isListQuestion, kindsInQuestion, needsFacts, parseFacts } from "@/lib/facts";
import { buildGraph, mapOfContentText, neighborhood, suggestPairs } from "@/lib/graph";
import { buildRecap, computeInsights, heatLevel, lastMonth, maybeWriteRecap } from "@/lib/insights";
import { createItem, deleteItem, updateItem } from "@/lib/items";
import { setReminder } from "@/lib/reminders";
import { initSearch, resetSearch } from "@/lib/search";

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
  resetSearch();
  await initSearch();
});

const reply = (text: string) => async (): Promise<ChatResult> => ({ text, providerId: "p", providerName: "Test", truncated: false });

describe("facts", () => {
  it("accepts only well-formed facts of a known kind", () => {
    const facts = parseFacts(
      'Sure! {"facts":[{"kind":"project","value":"Atlas","detail":"launch in May"},{"kind":"animal","value":"cat"},{"kind":"person","value":""},{"kind":"person","value":42},{"kind":"person","value":"Priya  Nair"},"junk",{"kind":"project","value":"ATLAS!"}]}',
    );
    expect(facts).toEqual([
      { kind: "project", value: "Atlas", detail: "launch in May" },
      { kind: "person", value: "Priya Nair", detail: "" },
    ]);
    expect(parseFacts("not json at all")).toEqual([]);
    expect(parseFacts('{"facts": "none"}')).toEqual([]);
    expect(parseFacts('[{"kind":"place","value":"Pune"}]')).toHaveLength(1);
  });

  it("deduplicates ignoring case and punctuation, and remembers every note", () => {
    const facts = dedupeFacts([
      { kind: "project", value: "Atlas", detail: "", itemId: "a" },
      { kind: "project", value: "atlas.", detail: "the redesign", itemId: "b" },
      { kind: "project", value: "ATLAS", detail: "", itemId: "a" },
      { kind: "person", value: "Atlas", detail: "", itemId: "c" },
      { kind: "project", value: "Borealis", detail: "", itemId: "c" },
    ]);
    expect(facts).toHaveLength(3);
    expect(facts[0]).toMatchObject({ kind: "project", value: "Atlas", detail: "the redesign", itemIds: ["a", "b"] });
  });

  it("recognises counting and listing questions", () => {
    for (const q of ["How many projects am I working on?", "List all the people I met", "Which books did I finish?", "every place I visited"]) {
      expect(isListQuestion(q)).toBe(true);
    }
    expect(isListQuestion("What did I write about sourdough?")).toBe(false);
    expect(kindsInQuestion("How many projects and people?")).toEqual(["project", "person"]);
  });

  it("extracts again only when the content changes", async () => {
    const item = await createItem({ type: "note", title: "Kickoff", content: "Met Priya about the Atlas project in Pune, budget 40,000 rupees for the first phase." });
    const chatFn = vi.fn(reply('{"facts":[{"kind":"project","value":"Atlas","detail":""},{"kind":"person","value":"Priya","detail":""}]}'));
    expect(await needsFacts(item)).toBe(true);
    expect(await extractFacts(item, chatFn)).toBe(2);
    expect(await needsFacts(item)).toBe(false);
    // Pinning leaves the text alone: no new request is needed.
    const pinned = await updateItem(item.id, { pinned: 1 });
    expect(pinned && (await needsFacts(pinned))).toBe(false);
    const edited = await updateItem(item.id, { content: "Met Priya and Arjun about the Atlas project in Pune with a larger budget than before." });
    expect(edited && (await needsFacts(edited))).toBe(true);
    if (edited) await extractFacts(edited, chatFn);
    expect(chatFn).toHaveBeenCalledTimes(2);
    expect(await db.facts.where("itemId").equals(item.id).count()).toBe(2);
  });

  it("reads facts first for a counting question, across all notes and without the Trash", async () => {
    const a = await createItem({ type: "note", title: "A", content: "x" });
    const b = await createItem({ type: "note", title: "B", content: "y" });
    const gone = await createItem({ type: "note", title: "C", content: "z" });
    await db.facts.bulkAdd([
      { id: "1", itemId: a.id, kind: "project", value: "Atlas", detail: "", capturedAt: 1 },
      { id: "2", itemId: b.id, kind: "project", value: "atlas", detail: "", capturedAt: 1 },
      { id: "3", itemId: b.id, kind: "project", value: "Borealis", detail: "", capturedAt: 1 },
      { id: "4", itemId: gone.id, kind: "project", value: "Cirrus", detail: "", capturedAt: 1 },
      { id: "5", itemId: a.id, kind: "person", value: "Priya", detail: "", capturedAt: 1 },
    ]);
    await deleteItem(gone.id);
    const facts = await factsForQuestion("How many projects do I have?");
    expect(facts.map((f) => f.value).sort()).toEqual(["Atlas", "Borealis"]);
    const [system, user] = buildMessages("How many projects do I have?", [], new Date(), facts.map((f) => ({ ...f, sources: [] })));
    expect(system?.content).toContain("facts list");
    expect(user?.content).toContain("Facts from all notes (2 distinct)");
  });
});

describe("follow-ups in Ask", () => {
  it("tells a follow-up from a question that stands on its own", () => {
    expect(looksLikeFollowUp("and the second one?")).toBe(true);
    expect(looksLikeFollowUp("How much did it cost?")).toBe(true);
    expect(looksLikeFollowUp("why?")).toBe(true);
    expect(looksLikeFollowUp("What did I save about sourdough hydration last March?")).toBe(false);
  });

  it("rewrites a follow-up using at most the last 4 pairs, and leaves standalone questions alone", async () => {
    const history = Array.from({ length: 6 }, (_, n) => ({ question: `Question ${n}`, answer: `Answer ${n}` }));
    let seen = "";
    const chatFn = async (options: ChatOptions): Promise<ChatResult> => {
      seen = options.messages[1]?.content ?? "";
      return { text: '"How much did the Atlas project cost?"\nextra line', providerId: "p", providerName: "T", truncated: false };
    };
    expect(await rewriteFollowUp("How much did it cost?", history, chatFn)).toBe("How much did the Atlas project cost?");
    expect(seen).not.toContain("Question 1");
    expect(seen).toContain("Question 2");
    expect(seen).toContain("Question 5");
    const never = vi.fn(reply("x"));
    expect(await rewriteFollowUp("What did I save about sourdough hydration last March?", history, never)).toBe("What did I save about sourdough hydration last March?");
    expect(await rewriteFollowUp("and that one?", [], never)).toBe("and that one?");
    expect(never).not.toHaveBeenCalled();
    // A failed rewrite (no provider, offline) falls back to the question as asked.
    expect(await rewriteFollowUp("and that one?", history, async () => Promise.reject(new Error("down")))).toBe("and that one?");
  });
});

describe("ask about one item, and saving an answer", () => {
  it("searches inside that item only", async () => {
    const item = await createItem({ type: "note", title: "Trip plan", content: "Flights are booked for Friday. The hotel is near the old harbour." });
    await createItem({ type: "note", title: "Other", content: "The hotel in Goa was great." });
    const passages = passagesInItem(item, "Where is the hotel?");
    expect(passages.length).toBeGreaterThan(0);
    expect(passages.every((p) => p.itemId === item.id)).toBe(true);
  });

  it("keeps the citations of a saved answer as [[links]]", () => {
    const passages = [
      { n: 1, itemId: "a", position: 0, title: "Trip plan", type: "note" as const, capturedAt: 0, text: "" },
      { n: 2, itemId: "b", position: 0, title: "Budget [2026]", type: "note" as const, capturedAt: 0, text: "" },
      { n: 3, itemId: "c", position: 0, title: "Unused", type: "note" as const, capturedAt: 0, text: "" },
    ];
    const text = answerAsNote({ answer: "You fly on Friday [1] and it costs 40,000 [1, 2].", passages });
    expect(text).toContain("You fly on Friday ([[Trip plan]])");
    expect(text).toContain("([[Trip plan]], [[Budget 2026]])");
    expect(text).toContain("## Sources\n- [[Trip plan]]\n- [[Budget 2026]]");
    expect(text).not.toContain("Unused");
  });
});

describe("graph", () => {
  const item = (id: string, extra: Partial<Item> = {}): Item => ({
    id, type: "note", title: id, content: "", source: "manual", url: null, sourceMeta: {}, fileRef: null, summary: null, tags: [], collectionId: null,
    pinned: 0, favorite: 0, status: "processed", createdAt: 1, updatedAt: 1, capturedAt: 1, deletedAt: null, syncedAt: null, contentHash: "", ...extra,
  });

  it("draws links, shared tags, suggested links and people or projects from facts", () => {
    const items = [item("a", { tags: ["x"] }), item("b", { tags: ["x"] }), item("c"), item("d"), item("e")];
    const graph = buildGraph(items, [{ fromItemId: "a", toItemId: "c" }], {
      suggested: [["c", "d"], ["a", "c"]],
      facts: [{ itemId: "e", kind: "person", value: "Priya" }, { itemId: "a", kind: "person", value: "priya." }, { itemId: "e", kind: "project", value: "Atlas" }],
      people: true,
    });
    const kinds = graph.edges.map((edge) => `${edge.kind}:${edge.source}>${edge.target}`).sort();
    expect(kinds).toEqual(["fact:a>person:priya", "fact:e>person:priya", "link:a>c", "suggested:c>d", "tag:a>tag:x", "tag:b>tag:x"]);
    expect(graph.nodes.find((n) => n.id === "a")?.degree).toBe(3);
    // Projects are off, so Atlas is not drawn; a suggestion never doubles a real link.
    expect(graph.nodes.some((n) => n.kind === "project")).toBe(false);
  });

  it("filters by type, tag and date", () => {
    const items = [item("a", { tags: ["x"], capturedAt: 10 }), item("b", { tags: ["x"], capturedAt: 20 }), item("c", { tags: ["x"], type: "link", capturedAt: 30 })];
    expect(buildGraph(items, [], { filters: { type: "note" } }).nodes.filter((n) => n.kind === "item").map((n) => n.id).sort()).toEqual(["a", "b"]);
    expect(buildGraph(items, [], { filters: { from: 15 } }).nodes.filter((n) => n.kind === "item").map((n) => n.id).sort()).toEqual(["b", "c"]);
    expect(buildGraph(items, [], { filters: { tag: "y" } }).nodes).toEqual([]);
  });

  it("keeps a neighbourhood to two steps", () => {
    const items = ["a", "b", "c", "d"].map((id) => item(id));
    const chain = buildGraph(items, [{ fromItemId: "a", toItemId: "b" }, { fromItemId: "b", toItemId: "c" }, { fromItemId: "c", toItemId: "d" }]);
    expect(neighborhood(chain, "a", 2).nodes.map((n) => n.id).sort()).toEqual(["a", "b", "c"]);
  });

  it("suggests links only above 0.8 similarity, at most 3 per item", async () => {
    const unit = (x: number, y: number) => {
      const len = Math.hypot(x, y);
      return new Float32Array([x / len, y / len]);
    };
    const near: [string, Float32Array][] = [["a", unit(1, 0)], ["b", unit(1, 0.05)], ["c", unit(1, 0.1)], ["d", unit(1, 0.15)], ["e", unit(1, 0.2)], ["far", unit(0, 1)]];
    const pairs = await suggestPairs(near, 0.8, 3, async () => undefined);
    expect(pairs.some(([x, y]) => x === "far" || y === "far")).toBe(false);
    // No item has more than 3 suggested lines, even when another item picks it.
    const mine = pairs.filter(([x, y]) => x === "a" || y === "a").map(([x, y]) => (x === "a" ? y : x));
    expect(mine).toEqual(expect.arrayContaining(["b", "c", "d"]));
    for (const [id] of near) expect(pairs.filter(([a, b]) => a === id || b === id).length).toBeLessThanOrEqual(3);
    expect(await suggestPairs([["a", unit(1, 0)], ["b", unit(1, 1)]], 0.8, 3, async () => undefined)).toEqual([]);
  });

  it("handles 5,000 items", () => {
    const items = Array.from({ length: 5000 }, (_, n) => item(`i${n}`, { tags: [`t${n % 40}`], capturedAt: n }));
    const links = Array.from({ length: 4999 }, (_, n) => ({ fromItemId: `i${n}`, toItemId: `i${n + 1}` }));
    const started = performance.now();
    const graph = buildGraph(items, links);
    expect(performance.now() - started).toBeLessThan(1500);
    expect(graph.nodes.filter((n) => n.kind === "item")).toHaveLength(5000);
    // Tags are hubs, so lines grow with the items rather than with their square.
    expect(graph.edges.length).toBeLessThanOrEqual(5000 * 2);
  });

  it("writes a starter Map of Content that links to recent items", () => {
    const text = mapOfContentText(["Trip plan", "Budget [2026]"]);
    expect(text).toContain("- [[Trip plan]]");
    expect(text).toContain("- [[Budget 2026]]");
    expect(mapOfContentText([])).toContain("[[My first idea]]");
  });
});

describe("morning brief", () => {
  it("gathers reminders, open tasks and yesterday's captures", async () => {
    const now = new Date(2026, 11, 17, 8, 0);
    const yesterday = new Date(2026, 11, 16, 15, 0).getTime();
    const item = await createItem({ type: "note", title: "Yesterday's note", content: "- [ ] call the bank", capturedAt: yesterday });
    await db.tasks.put({ id: `${item.id}:0`, itemId: item.id, text: "call the bank", done: 0, dueAt: null });
    await setReminder(item.id, now.getTime() - 1000);
    const brief = await buildBrief(now);
    expect(brief.yesterday.map((i) => i.title)).toEqual(["Yesterday's note"]);
    expect(brief.openTasks).toBe(1);
    expect(brief.reminders).toHaveLength(1);
    expect(briefSummary(brief)).toBe("1 reminder due · 1 open task · 1 capture yesterday");
  });

  it("announces once a day, after the chosen time", () => {
    const at = (h: number, m: number) => new Date(2026, 11, 17, h, m);
    expect(briefIsDue("08:00", null, at(7, 59))).toBe(false);
    expect(briefIsDue("08:00", null, at(8, 0))).toBe(true);
    expect(briefIsDue("08:00", "2026-12-17", at(9, 0))).toBe(false);
    expect(briefIsDue("08:00", "2026-12-16", at(9, 0))).toBe(true);
    expect(briefIsDue(null, null, at(9, 0))).toBe(false);
  });
});

describe("insights", () => {
  it("counts by type, tags, weekdays and days over the last 12 months", async () => {
    const now = new Date(2026, 11, 17, 12, 0);
    const at = (y: number, m: number, d: number) => new Date(y, m, d, 10, 0).getTime();
    await createItem({ type: "note", title: "a", content: "x", tags: ["food"], capturedAt: at(2026, 11, 14) });
    await createItem({ type: "note", title: "b", content: "x", tags: ["food", "home"], capturedAt: at(2026, 11, 14) });
    await createItem({ type: "link", title: "c", url: "https://e.com", capturedAt: at(2026, 11, 15) });
    await createItem({ type: "note", title: "old", content: "x", capturedAt: at(2024, 0, 1) });
    const insights = computeInsights(await db.items.toArray(), now);
    expect(insights.total).toBe(4);
    expect(insights.byType).toEqual([{ type: "note", count: 3 }, { type: "link", count: 1 }]);
    expect(insights.topTags[0]).toEqual({ tag: "food", count: 2 });
    expect(insights.activeDays).toBe(2);
    expect(insights.busiest[0]).toEqual({ day: "2026-12-14", count: 2 });
    expect(insights.longestStreak).toBe(2);
    expect(insights.weeks.length).toBeGreaterThanOrEqual(52);
    expect(insights.weeks.every((week) => week.length === 7)).toBe(true);
    expect(insights.weekdays.find((d) => d.label === "Monday")?.count).toBe(3); // 14 Dec 2026 and 1 Jan 2024 are Mondays
    expect(heatLevel(0, 5)).toBe(0);
    expect(heatLevel(5, 5)).toBe(4);
    expect(heatLevel(1, 8)).toBe(1);
  });

  it("writes last month's recap once, on the first open of a new month", async () => {
    const now = new Date(2026, 11, 2, 9, 0);
    await createItem({ type: "note", title: "November idea", content: "x", tags: ["ideas"], capturedAt: new Date(2026, 10, 12, 9).getTime() });
    await createItem({ type: "note", title: "December idea", content: "x", capturedAt: new Date(2026, 11, 1, 9).getTime() });
    expect(lastMonth(now).key).toBe("2026-11");
    const recap = await maybeWriteRecap(now);
    expect(recap?.content).toContain("you saved 1 item on 1 day");
    expect(recap?.content).toContain("[[November idea]]");
    expect(recap?.content).not.toContain("December idea");
    expect(await maybeWriteRecap(now)).toBeNull();
    expect(buildRecap(lastMonth(now), [])).toContain("you saved 0 items");
  });
});

describe("Ollama and your own providers", () => {
  const provider = (baseUrl: string, apiKey = "") => ({ id: baseUrl, name: baseUrl, baseUrl, apiKey, model: "m", enabled: 1 as const, order: 0, dailyLimit: null, cooldownUntil: null, lastError: null });

  it("has a preset on this computer that needs no key", () => {
    const ollama = PROVIDER_PRESETS.find((p) => p.id === "ollama");
    expect(ollama?.baseUrl).toBe("http://localhost:11434/v1");
    expect(isLocalProvider(ollama?.baseUrl ?? "")).toBe(true);
    expect(isUsable(provider("http://localhost:11434/v1"))).toBe(true);
    expect(isUsable(provider("https://api.groq.com/openai/v1"))).toBe(false);
  });

  it("is always tried last, whatever its position in the list", () => {
    const order = fallbackOrder([provider("http://localhost:11434/v1"), provider("https://a.example/v1"), provider("http://127.0.0.1:1234/v1"), provider("https://b.example/v1")]);
    expect(order.map((p) => p.baseUrl)).toEqual(["https://a.example/v1", "https://b.example/v1", "http://localhost:11434/v1", "http://127.0.0.1:1234/v1"]);
  });

  it("never goes through the relay", async () => {
    await setSetting("aiRelay", "https://relay.example");
    const calls: string[] = [];
    const blocked = async (url: string): Promise<Response> => {
      calls.push(url);
      throw new TypeError("Failed to fetch");
    };
    await expect(providerFetch({ id: "x", viaRelay: 1 }, "http://localhost:11434/v1/models", {}, blocked)).rejects.toThrow(TypeError);
    expect(calls).toEqual(["http://localhost:11434/v1/models"]);
  });

  it("adds any OpenAI-compatible provider with a free-key link, and refuses a bad address", async () => {
    const added = await addOwnProvider({ name: "Cerebras", baseUrl: "https://api.cerebras.ai/v1", apiKey: "k", model: "llama", keyUrl: "https://cloud.cerebras.ai" });
    expect(added).toMatchObject({ name: "Cerebras", model: "llama", keyUrl: "https://cloud.cerebras.ai/" });
    expect(await addOwnProvider({ name: "Bad", baseUrl: "javascript:alert(1)", apiKey: "", model: "", keyUrl: "" })).toBeNull();
    expect(await db.aiProviders.count()).toBe(1);
  });
});
