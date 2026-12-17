import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";

import { chat, DEFAULT_COOLDOWN_MS, NoProviderError, retryAfterMs } from "@/lib/ai/chat";
import { setRelay } from "@/lib/ai/relay";
import { limitShare, LIMIT_WARNING, loadModels, usageToday } from "@/lib/ai/providers";
import { buildMessages, isStale, normalizeQuestion } from "@/lib/ask";
import { chunkText } from "@/lib/chunk";
import { db, type AiProvider } from "@/lib/db";
import { findDuplicateForCapture, mergeItems } from "@/lib/duplicates";
import { needsSummary, parseBullets, parseEnrichment } from "@/lib/enrich";
import { captureText, createItem } from "@/lib/items";
import { isDuplicateScore, rrf } from "@/lib/rank";
import { initSearch, resetSearch } from "@/lib/search";
import { parseTimeRange } from "@/lib/time-range";
import { normalizeUrl } from "@/lib/urls";

const NOW = 1_800_000_000_000;

function provider(patch: Partial<AiProvider> & { id: string; order: number }): AiProvider {
  return {
    name: patch.id,
    baseUrl: `https://${patch.id}.test/v1`,
    apiKey: "k",
    model: "m",
    enabled: 1,
    dailyLimit: null,
    cooldownUntil: null,
    lastError: null,
    ...patch,
  };
}

const ok = (text: string) =>
  new Response(JSON.stringify({ choices: [{ message: { content: text } }], usage: { prompt_tokens: 7, completion_tokens: 3 } }), { status: 200 });

/** A fetch that answers per host and records which hosts were called. */
function fakeFetch(byHost: Record<string, () => Response | Promise<Response>>) {
  const calls: string[] = [];
  const impl = ((url: string) => {
    const host = new URL(url).hostname.split(".")[0] ?? "";
    calls.push(host);
    const handler = byHost[host];
    if (!handler) return Promise.reject(new TypeError("Failed to fetch"));
    return Promise.resolve(handler());
  }) as unknown as typeof fetch;
  return { impl, calls };
}

const run = (impl: typeof fetch, extra = {}) =>
  chat({ messages: [{ role: "user", content: "hi" }], fetchImpl: impl, now: () => NOW, online: () => true, ...extra });

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
  resetSearch();
  await initSearch();
});

describe("provider fallback chain", () => {
  it("skips an invalid key (401), marks it, and answers from the next provider", async () => {
    await db.aiProviders.bulkAdd([provider({ id: "a", order: 0 }), provider({ id: "b", order: 1 })]);
    const { impl, calls } = fakeFetch({ a: () => new Response("{}", { status: 401 }), b: () => ok("from b") });

    const result = await run(impl);
    expect(result.text).toBe("from b");
    expect(calls).toEqual(["a", "b"]);
    expect((await db.aiProviders.get("a"))?.lastError).toBe("invalid_key");

    // The invalid key is not tried again.
    const second = fakeFetch({ a: () => ok("never"), b: () => ok("again b") });
    await run(second.impl);
    expect(second.calls).toEqual(["b"]);
  });

  it("on 429 sets a cooldown from Retry-After and moves on", async () => {
    await db.aiProviders.bulkAdd([provider({ id: "a", order: 0 }), provider({ id: "b", order: 1 })]);
    const { impl } = fakeFetch({
      a: () => new Response("{}", { status: 429, headers: { "retry-after": "30" } }),
      b: () => ok("b"),
    });
    await run(impl);
    expect((await db.aiProviders.get("a"))?.cooldownUntil).toBe(NOW + 30_000);
  });

  it("defaults the cooldown to 60 seconds without Retry-After", () => {
    expect(DEFAULT_COOLDOWN_MS).toBe(60_000);
    expect(retryAfterMs(null, NOW)).toBe(60_000);
  });

  it("moves to the next provider on 5xx and on a network error", async () => {
    await db.aiProviders.bulkAdd([provider({ id: "a", order: 0 }), provider({ id: "b", order: 1 }), provider({ id: "c", order: 2 })]);
    const { impl, calls } = fakeFetch({ a: () => new Response("{}", { status: 503 }), c: () => ok("c") });
    expect((await run(impl)).text).toBe("c");
    expect(calls).toEqual(["a", "b", "c"]);
  });

  it("moves on after the timeout", async () => {
    await db.aiProviders.bulkAdd([provider({ id: "a", order: 0 }), provider({ id: "b", order: 1 })]);
    const impl = ((url: string, init: RequestInit) =>
      new URL(url).hostname.startsWith("a")
        ? new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))))
        : Promise.resolve(ok("b"))) as unknown as typeof fetch;
    expect((await run(impl, { timeoutMs: 20 })).text).toBe("b");
  });

  it("retries a blocked call through the relay, then remembers that the provider needs it", async () => {
    await db.aiProviders.add(provider({ id: "a", order: 0 }));
    await setRelay("https://relay.test/");
    const urls: string[] = [];
    const impl = ((url: string) => {
      urls.push(url);
      return url.startsWith("https://relay.test/") ? Promise.resolve(ok("via relay")) : Promise.reject(new TypeError("Failed to fetch"));
    }) as unknown as typeof fetch;

    expect((await run(impl)).text).toBe("via relay");
    expect(urls).toEqual(["https://a.test/v1/chat/completions", "https://relay.test/a.test/v1/chat/completions"]);
    expect((await db.aiProviders.get("a"))?.viaRelay).toBe(1);

    // The next call skips the direct attempt.
    urls.length = 0;
    await run(impl);
    expect(urls).toEqual(["https://relay.test/a.test/v1/chat/completions"]);
  });

  it("without a relay, a blocked provider is skipped for the next one", async () => {
    await db.aiProviders.bulkAdd([provider({ id: "a", order: 0 }), provider({ id: "b", order: 1 })]);
    const { impl, calls } = fakeFetch({ b: () => ok("b") });
    expect((await run(impl)).text).toBe("b");
    expect(calls).toEqual(["a", "b"]);
    expect((await db.aiProviders.get("a"))?.viaRelay).toBeUndefined();
  });

  it("a refusal by the relay is not treated as a bad key", async () => {
    await db.aiProviders.add(provider({ id: "a", order: 0 }));
    await setRelay("https://relay.test");
    const impl = ((url: string) =>
      url.startsWith("https://relay.test/")
        ? Promise.resolve(new Response(JSON.stringify({ error: { code: "host_not_allowed" } }), { status: 403, headers: { "X-Relay-Error": "host_not_allowed" } }))
        : Promise.reject(new TypeError("Failed to fetch"))) as unknown as typeof fetch;
    await expect(run(impl)).rejects.toBeInstanceOf(NoProviderError);
    const saved = await db.aiProviders.get("a");
    expect(saved?.lastError).toBe("relay");
    expect(saved?.viaRelay).toBeUndefined();
  });

  it("reports every provider's status when all fail, and skips ones that are cooling down", async () => {
    await db.aiProviders.bulkAdd([
      provider({ id: "a", order: 0, cooldownUntil: NOW + 5000 }),
      provider({ id: "b", order: 1, lastError: "invalid_key" }),
      provider({ id: "c", order: 2 }),
    ]);
    const { impl, calls } = fakeFetch({});
    const error = await run(impl).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NoProviderError);
    expect((error as NoProviderError).statuses.map((s) => [s.id, s.kind, s.retryAt])).toEqual([
      ["a", "limit", NOW + 5000],
      ["b", "invalid", null],
      ["c", "unreachable", null],
    ]);
    expect(calls).toEqual(["c"]);
  });

  it("records requests and tokens per provider per day, and stops at the daily limit", async () => {
    await db.aiProviders.add(provider({ id: "a", order: 0, dailyLimit: 1 }));
    const { impl } = fakeFetch({ a: () => ok("x") });
    await run(impl);
    const usage = await usageToday("a", new Date(NOW));
    expect(usage).toMatchObject({ requests: 1, tokensIn: 7, tokensOut: 3 });
    await expect(run(impl)).rejects.toBeInstanceOf(NoProviderError);
  });

  it("warns at 80% of the daily limit", () => {
    const p = provider({ id: "a", order: 0, dailyLimit: 10 });
    const share = limitShare(p, { providerId: "a", date: "", requests: 8, tokensIn: 0, tokensOut: 0 });
    expect(LIMIT_WARNING).toBe(0.8);
    expect(share !== null && share >= LIMIT_WARNING).toBe(true);
  });

  it("lists only free models for OpenRouter", async () => {
    const impl = (() =>
      Promise.resolve(new Response(JSON.stringify({ data: [{ id: "x/paid" }, { id: "x/model:free" }] })))) as unknown as typeof fetch;
    const models = await loadModels(provider({ id: "or", order: 0, baseUrl: "https://openrouter.ai/api/v1" }), impl);
    expect(models).toEqual(["x/model:free"]);
  });
});

describe("time-aware questions", () => {
  const now = new Date(2026, 11, 17, 15, 0, 0); // 17 Dec 2026
  const days = (r: { from: number; to: number } | null) =>
    r ? [new Date(r.from).toDateString(), new Date(r.to).toDateString()] : null;

  it('understands "last March"', () => {
    expect(days(parseTimeRange("what was I reading last March?", now))).toEqual(["Sun Mar 01 2026", "Tue Mar 31 2026"]);
  });
  it('understands "in 2025"', () => {
    expect(days(parseTimeRange("links I saved in 2025", now))).toEqual(["Wed Jan 01 2025", "Wed Dec 31 2025"]);
  });
  it('understands "yesterday"', () => {
    expect(days(parseTimeRange("what did I save yesterday", now))).toEqual(["Wed Dec 16 2026", "Wed Dec 16 2026"]);
  });
  it("leaves questions without a date alone", () => {
    expect(parseTimeRange("what may I plant along the south wall?", now)).toBeNull();
    expect(parseTimeRange("how do I feed a sourdough starter", now)).toBeNull();
  });
});

describe("chunking and ranking", () => {
  it("makes ~400-word chunks with ~50 words of overlap, as exact slices", () => {
    const text = Array.from({ length: 1000 }, (_, i) => `w${i}`).join(" \n");
    const chunks = chunkText(text);
    expect(chunks.map((c) => c.text.split(/\s+/).length)).toEqual([400, 400, 300]);
    expect(chunks[1]?.text.startsWith("w350")).toBe(true);
    for (const c of chunks) expect(text.slice(c.start, c.end)).toBe(c.text);
  });

  it("fuses rankings with reciprocal rank fusion", () => {
    expect(rrf([["a", "b", "c"], ["c", "a", "d"]])).toEqual(["a", "c", "b", "d"]);
  });

  it("treats cosine above 0.95 as a duplicate", () => {
    expect(isDuplicateScore(0.951)).toBe(true);
    expect(isDuplicateScore(0.95)).toBe(false);
  });
});

describe("duplicates", () => {
  it("matches the same address despite tracking tags, www and a trailing slash", async () => {
    expect(normalizeUrl("https://www.Example.com/post/?utm_source=x#top")).toBe(normalizeUrl("http://example.com/post"));
    const first = await captureText("https://example.com/post");
    const found = await findDuplicateForCapture("https://www.example.com/post/?utm_campaign=y");
    expect(found?.id).toBe(first?.id);
    expect(await findDuplicateForCapture("https://example.com/other")).toBeNull();
  });

  it("spots the exact same text", async () => {
    const first = await captureText("Buy oat milk");
    expect((await findDuplicateForCapture("Buy oat milk"))?.id).toBe(first?.id);
  });

  it("merge keeps the older item, unions tags and removes the newer one", async () => {
    const older = await createItem({ type: "note", title: "A", content: "one", tags: ["x"] });
    const newer = await createItem({ type: "note", title: "A again", content: "two", tags: ["y"] });
    await mergeItems(older.id, newer.id);
    const kept = await db.items.get(older.id);
    expect(kept?.tags).toEqual(["x", "y"]);
    expect(kept?.content).toBe("one\n\ntwo");
    expect((await db.items.get(newer.id))?.deletedAt).not.toBeNull();
  });
});

describe("ask", () => {
  it("normalizes a question: lowercase, trim, collapse spaces", () => {
    expect(normalizeQuestion("  What   did I\tsave?  ")).toBe("what did i save?");
  });

  it("marks a cached answer stale once many items were added", () => {
    expect(isStale({ itemCountAtCreation: 40 }, 45)).toBe(false);
    expect(isStale({ itemCountAtCreation: 40 }, 50)).toBe(true);
  });

  it("tells the model to answer only from numbered sources and cite them", () => {
    const [system, user] = buildMessages("q?", [
      { n: 1, itemId: "i", position: 0, title: "T", type: "note", capturedAt: NOW, text: "body" },
    ]);
    expect(system?.content).toMatch(/only the numbered sources/i);
    expect(system?.content).toMatch(/\[1\]/);
    expect(system?.content).toMatch(/do not contain the answer/i);
    expect(user?.content).toContain("[1] T");
  });
});

describe("auto-tagging and summaries", () => {
  it("keeps 1 to 5 normalized tags from a messy reply", () => {
    const { tags, summary } = parseEnrichment('Sure!\n```json\n{"tags":["Deep Work","#focus","a","b","c","d"],"summary":" Two sentences. "}\n```');
    expect(tags).toEqual(["deep-work", "focus", "a", "b", "c"]);
    expect(summary).toBe("Two sentences.");
  });

  it("summarizes only items over about 300 words", () => {
    const words = (n: number) => Array.from({ length: n }, () => "word").join(" ");
    expect(needsSummary({ content: words(300), summary: null })).toBe(false);
    expect(needsSummary({ content: words(301), summary: null })).toBe(true);
  });

  it("reads five TL;DR bullets", () => {
    expect(parseBullets("- a\n* b\n1. c\n• d\n- e\n- f")).toEqual(["a", "b", "c", "d", "e"]);
  });
});
