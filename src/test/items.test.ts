import "fake-indexeddb/auto";
import { Blob as NodeBlob } from "node:buffer";
import { beforeEach, describe, expect, it } from "vitest";

import { createCollection, flattenCollections, removeCollection, withDescendants } from "@/lib/collections";
import { db } from "@/lib/db";
import { buildZip } from "@/lib/export";
import { captureText, createItem, deleteItem, ensureTodayJournal, queryItems, updateItem } from "@/lib/items";
import { initSearch, resetSearch, searchIds } from "@/lib/search";

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
  resetSearch();
  await initSearch();
});

describe("capture", () => {
  it("lands in the Inbox with status inbox", async () => {
    const item = await captureText("Buy oat milk");
    expect(item?.status).toBe("inbox");
    expect(item?.type).toBe("note");
    expect(await db.items.count()).toBe(1);
  });

  it("ignores an empty capture", async () => {
    expect(await captureText("   \n ")).toBeNull();
    expect(await db.items.count()).toBe(0);
  });

  it("changes contentHash only when the content changes", async () => {
    const item = await createItem({ type: "note", title: "A", content: "one" });
    const pinned = await updateItem(item.id, { pinned: 1 });
    expect(pinned?.contentHash).toBe(item.contentHash);
    const edited = await updateItem(item.id, { content: "two" });
    expect(edited?.contentHash).not.toBe(item.contentHash);
  });
});

describe("daily journal", () => {
  it("creates exactly one journal per day", async () => {
    const first = await ensureTodayJournal();
    const second = await ensureTodayJournal();
    expect(second.id).toBe(first.id);
    expect(await db.items.where("type").equals("journal").count()).toBe(1);
  });
});

describe("keyword search", () => {
  it("finds items by prefix and with a typo, and forgets deleted ones", async () => {
    const item = await createItem({ type: "note", title: "Sourdough starter", content: "Feed it daily" });
    expect(searchIds("sourd")).toEqual([item.id]);
    expect(searchIds("sourdoug starter")).toEqual([item.id]);
    await deleteItem(item.id);
    expect(searchIds("sourdough")).toEqual([]);
  });
});

describe("filters", () => {
  it("filters by type, tag, source, collection and date range", async () => {
    const work = await createCollection("Work");
    const sub = await createCollection("Clients", work!.id);
    const day = (d: string) => new Date(`${d}T12:00:00`).getTime();
    const a = await createItem({ type: "note", title: "Alpha", tags: ["x"], capturedAt: day("2026-03-10"), collectionId: sub!.id });
    const b = await createItem({ type: "code", title: "Beta", source: "paste", capturedAt: day("2026-05-01") });
    const all = await db.collections.toArray();

    const ids = async (f: Parameters<typeof queryItems>[0]) =>
      (await queryItems(f, 50)).items.map((i) => i.id);

    expect(await ids({ type: "code" })).toEqual([b.id]);
    expect(await ids({ tag: "x" })).toEqual([a.id]);
    expect(await ids({ source: "paste" })).toEqual([b.id]);
    // A parent collection includes items filed in its sub-collections.
    expect(await ids({ collectionIds: withDescendants(all, work!.id) })).toEqual([a.id]);
    expect(await ids({ from: day("2026-03-01"), to: day("2026-03-31") })).toEqual([a.id]);
    expect(await ids({ q: "beta", type: "note" })).toEqual([]);
  });

  it("hides archived items unless asked for", async () => {
    const item = await createItem({ type: "note", title: "Old", status: "archived" });
    expect((await queryItems({}, 50)).items).toEqual([]);
    expect((await queryItems({ status: "archived" }, 50)).items.map((i) => i.id)).toEqual([item.id]);
  });
});

describe("collections", () => {
  it("nests, and removing a collection keeps its items and lifts its children", async () => {
    const work = await createCollection("Work");
    const sub = await createCollection("Clients", work!.id);
    const item = await createItem({ type: "note", title: "Brief", collectionId: work!.id });
    expect(flattenCollections(await db.collections.toArray()).map((n) => n.path)).toEqual([
      "Work",
      "Work / Clients",
    ]);
    await removeCollection(work!.id);
    expect((await db.items.get(item.id))?.collectionId).toBeNull();
    expect((await db.collections.get(sub!.id))?.parentId).toBeNull();
  });
});

describe("export", () => {
  it("zips data.json, one Markdown file per item and the original files", async () => {
    const note = await createItem({ type: "note", title: "Trip ideas", content: "Hampi in January", tags: ["travel"] });
    const gone = await createItem({ type: "note", title: "Deleted one" });
    await deleteItem(gone.id);
    await db.files.add({ id: "f1", itemId: note.id, blob: new NodeBlob(["png-bytes"], { type: "image/png" }) as unknown as Blob, mime: "image/png", size: 9 });
    await db.aiProviders.add({ id: "p", name: "Groq", baseUrl: "", apiKey: "secret-key", model: "", enabled: 1, order: 0, dailyLimit: null, cooldownUntil: null, lastError: null });

    const result = await buildZip();
    const zip = result.zip;
    const names = Object.keys(zip.files);

    expect(result.itemCount).toBe(1);
    expect(names.filter((n) => n.startsWith("items/") && n.endsWith(".md"))).toHaveLength(1);
    expect(names.some((n) => n.startsWith("files/f1"))).toBe(true);

    const json = await zip.file("data.json")!.async("string");
    expect(JSON.parse(json).items).toHaveLength(1);
    // API keys never leave the browser, not even in a backup.
    expect(json).not.toContain("secret-key");

    const md = await zip.file(names.find((n) => n.endsWith(".md"))!)!.async("string");
    expect(md).toContain('title: "Trip ideas"');
    expect(md).toContain('tags: ["travel"]');
    expect(md).toContain("Hampi in January");
  });
});
