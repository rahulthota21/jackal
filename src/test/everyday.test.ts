import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseClip, saveClip } from "@/lib/clip";
import { db } from "@/lib/db";
import { diffLines, diffSummary } from "@/lib/diff";
import { addHighlight, placeHighlights, resolveHighlight, searchHighlights } from "@/lib/highlights";
import {
  createItem,
  deleteItem,
  emptyExpiredTrash,
  itemVersions,
  MAX_VERSIONS,
  purgeItem,
  restoreItem,
  restoreVersion,
  trashDaysLeft,
  trashedItems,
  updateItem,
  VERSION_GAP_MS,
} from "@/lib/items";
import { canResume, markBlocks, readingBlocks, readingMinutes } from "@/lib/reading";
import { completeReminder, dueReminders, reminderPresets, setReminder, takeUnannounced } from "@/lib/reminders";
import { countSavedSearch, sameSearch, saveSearch } from "@/lib/saved-searches";
import { initSearch, resetSearch } from "@/lib/search";
import { BUILTIN_TEMPLATES, createFromTemplate, fillTemplate, listTemplates, saveAsTemplate } from "@/lib/templates";

const DAY = 86_400_000;

beforeEach(async () => {
  vi.useRealTimers();
  await Promise.all(db.tables.map((table) => table.clear()));
  resetSearch();
  await initSearch();
});

describe("Trash", () => {
  it("keeps a deleted item for 30 days and lets it be restored", async () => {
    const item = await createItem({ type: "note", title: "Keep me", content: "text" });
    await deleteItem(item.id);
    expect((await trashedItems()).map((i) => i.id)).toEqual([item.id]);
    expect(trashDaysLeft({ deletedAt: Date.now() })).toBe(30);
    await restoreItem(item.id);
    expect(await trashedItems()).toEqual([]);
    expect((await db.items.get(item.id))?.deletedAt).toBeNull();
  });

  it("empties automatically after 30 days, not before", async () => {
    const old = await createItem({ type: "note", title: "Old", content: "x" });
    const recent = await createItem({ type: "note", title: "Recent", content: "y" });
    const now = Date.now();
    await db.items.update(old.id, { deletedAt: now - 31 * DAY });
    await db.items.update(recent.id, { deletedAt: now - 29 * DAY });
    expect(await emptyExpiredTrash(now)).toBe(1);
    expect(await db.items.get(old.id)).toBeUndefined();
    expect(await db.items.get(recent.id)).toBeDefined();
  });

  it("delete forever removes the item with its file, highlights, versions and reminders", async () => {
    const item = await createItem({ type: "note", title: "Gone", content: "alpha beta gamma" });
    await db.files.put({ id: "f1", itemId: item.id, blob: new Blob(["x"]), mime: "text/plain", size: 1 });
    await addHighlight(item, 0, 5);
    await setReminder(item.id, Date.now() + 1000);
    await updateItem(item.id, { content: "changed" });
    await deleteItem(item.id);
    await purgeItem(item.id);
    expect(await db.items.count()).toBe(0);
    expect(await db.files.count()).toBe(0);
    expect(await db.highlights.count()).toBe(0);
    expect(await db.versions.count()).toBe(0);
    expect(await db.reminders.count()).toBe(0);
  });
});

describe("version history", () => {
  it("keeps the earlier text when content changes, and restores it", async () => {
    const item = await createItem({ type: "note", title: "Plan", content: "first draft" });
    await updateItem(item.id, { content: "second draft" });
    const versions = await itemVersions(item.id);
    expect(versions.map((v) => v.content)).toEqual(["first draft"]);
    const first = versions[0];
    expect(first).toBeDefined();
    if (!first) return;
    const restored = await restoreVersion(first.id);
    expect(restored?.content).toBe("first draft");
    // The text that was replaced is kept too, so the restore can be undone.
    expect((await itemVersions(item.id)).map((v) => v.content)).toContain("second draft");
  });

  it("does not save a version for changes that leave the text alone", async () => {
    const item = await createItem({ type: "note", title: "Plan", content: "text" });
    await updateItem(item.id, { pinned: 1 });
    await updateItem(item.id, { tags: ["a"] });
    expect(await itemVersions(item.id)).toEqual([]);
  });

  it("keeps only the last 20 versions", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const item = await createItem({ type: "note", title: "Long", content: "v0" });
    for (let n = 1; n <= 25; n += 1) {
      vi.setSystemTime(new Date(Date.now() + VERSION_GAP_MS + 1000));
      await updateItem(item.id, { content: `v${n}` });
    }
    const versions = await itemVersions(item.id);
    expect(versions).toHaveLength(MAX_VERSIONS);
    expect(versions[0]?.content).toBe("v24");
    expect(versions[versions.length - 1]?.content).toBe("v5");
  });

  it("compares two texts line by line", () => {
    const lines = diffLines("one\ntwo\nthree", "one\n2\nthree\nfour");
    expect(lines).toEqual([
      { kind: "same", text: "one" },
      { kind: "del", text: "two" },
      { kind: "add", text: "2" },
      { kind: "same", text: "three" },
      { kind: "add", text: "four" },
    ]);
    expect(diffSummary(lines)).toEqual({ added: 2, removed: 1 });
  });
});

describe("templates", () => {
  it("has the five built-in templates", () => {
    expect(BUILTIN_TEMPLATES.map((t) => t.name)).toEqual(["Meeting", "Project", "Book", "Idea", "Daily journal"]);
  });

  it("creates a note from a template with the date filled in", async () => {
    const meeting = BUILTIN_TEMPLATES[0];
    if (!meeting) throw new Error("missing");
    const item = await createFromTemplate(meeting, new Date(2026, 11, 17, 9, 30));
    expect(item.type).toBe("note");
    expect(item.title).toContain("2026");
    expect(item.content).toContain("## Agenda");
    expect(item.content).not.toContain("{{");
    expect(fillTemplate("{{date}} {{ time }}", new Date(2026, 0, 2, 3, 4))).not.toContain("{");
  });

  it("the Daily journal template fills today's journal instead of making a second one", async () => {
    const journal = BUILTIN_TEMPLATES.find((t) => t.name === "Daily journal");
    if (!journal) throw new Error("missing");
    const first = await createFromTemplate(journal);
    const second = await createFromTemplate(journal);
    expect(first.type).toBe("journal");
    expect(second.id).toBe(first.id);
    expect(await db.items.where("type").equals("journal").count()).toBe(1);
    expect(second.content.match(/## Grateful for/g)).toHaveLength(1);
  });

  it("saves any note as a template", async () => {
    const note = await createItem({ type: "note", title: "Weekly review", content: "## Wins\n- " });
    await saveAsTemplate(note, "Weekly");
    const mine = (await listTemplates()).find((t) => t.name === "Weekly");
    expect(mine?.builtin).toBe(false);
    if (!mine) return;
    const made = await createFromTemplate(mine);
    expect(made.id).not.toBe(note.id);
    expect(made.content).toBe("## Wins\n- ");
  });
});

describe("saved searches", () => {
  it("counts live: the number follows new and deleted items", async () => {
    await createItem({ type: "note", title: "Recipe: dal", content: "lentils", tags: ["food"] });
    await createItem({ type: "link", title: "Recipe site", url: "https://example.com", tags: ["food"] });
    await createItem({ type: "note", title: "Tax notes", content: "forms" });
    const view = await saveSearch("Food notes", { tag: "food", type: "note" });
    expect(await countSavedSearch(view)).toBe(1);
    const extra = await createItem({ type: "note", title: "Recipe: roti", content: "flour", tags: ["food"] });
    expect(await countSavedSearch(view)).toBe(2);
    await deleteItem(extra.id);
    expect(await countSavedSearch(view)).toBe(1);
    const words = await saveSearch("Recipes", { q: "recipe" });
    expect(await countSavedSearch(words)).toBe(2);
  });

  it("recognises the same search whatever the order of its filters", () => {
    expect(sameSearch({ q: "a", tag: "b" }, { tag: "b", q: "a" })).toBe(true);
    expect(sameSearch({ q: "a" }, { q: "a", tag: "b" })).toBe(false);
  });
});

describe("highlights", () => {
  it("stores the words and finds them again after the text is edited", async () => {
    const item = await createItem({ type: "note", title: "Essay", content: "Sleep is the best study aid there is." });
    const h = await addHighlight(item, 13, 27, "remember this");
    expect(h?.text).toBe("best study aid");
    const edited = "A new opening line.\n\nSleep is the best study aid there is.";
    if (!h) return;
    const range = resolveHighlight(edited, h);
    expect(range && edited.slice(range.start, range.end)).toBe("best study aid");
    expect(resolveHighlight("Nothing left.", h)).toBeNull();
  });

  it("refuses a highlight that overlaps another", async () => {
    const item = await createItem({ type: "note", title: "Essay", content: "alpha beta gamma delta" });
    expect(await addHighlight(item, 0, 10)).not.toBeNull();
    expect(await addHighlight(item, 6, 16)).toBeNull();
    expect(await addHighlight(item, 17, 22)).not.toBeNull();
  });

  it("is searchable by highlighted words and by comment", async () => {
    const item = await createItem({ type: "note", title: "Essay", content: "Compound interest is the eighth wonder." });
    await addHighlight(item, 0, 17, "for the savings talk");
    expect(await searchHighlights("compound")).toHaveLength(1);
    expect(await searchHighlights("savings talk")).toHaveLength(1);
    expect(await searchHighlights("unrelated")).toHaveLength(0);
  });

  it("marks the exact characters in the reading text, even across bold marks", () => {
    const content = "# Title\n\nSome **bold** words here.\n- item one";
    const blocks = readingBlocks(content);
    expect(blocks.map((b) => b.kind)).toEqual(["h1", "p", "li"]);
    // Every piece is an exact slice of the content at its own position.
    for (const block of blocks) for (const seg of block.segs) expect(content.slice(seg.start, seg.start + seg.text.length)).toBe(seg.text);
    const start = content.indexOf("bold");
    const end = content.indexOf("words") + 5;
    const placed = placeHighlights(content, [{ id: "h", itemId: "i", start, end, text: content.slice(start, end), comment: "", createdAt: 0, updatedAt: 0 }]);
    const marked = markBlocks(blocks, placed).flatMap((b) => b.segs).filter((s) => s.mark === "h");
    expect(marked.map((s) => s.text).join("")).toBe("bold words");
  });
});

describe("reminders", () => {
  it("offers later today, tomorrow at 9 and next week at 9", () => {
    const now = new Date(2026, 11, 17, 10, 15);
    const [later, tomorrow, week] = reminderPresets(now);
    expect(new Date(later?.at ?? 0).getHours()).toBe(13);
    expect(new Date(tomorrow?.at ?? 0)).toEqual(new Date(2026, 11, 18, 9, 0));
    expect(new Date(week?.at ?? 0)).toEqual(new Date(2026, 11, 24, 9, 0));
  });

  it("shows a reminder as due once its time has come, and rings only once", async () => {
    const item = await createItem({ type: "note", title: "Call the bank", content: "" });
    const now = Date.now();
    await setReminder(item.id, now + 60_000);
    expect(await dueReminders(now)).toHaveLength(0);
    expect(await dueReminders(now + 61_000)).toHaveLength(1);
    expect(await takeUnannounced(now + 61_000)).toHaveLength(1);
    expect(await takeUnannounced(now + 62_000)).toHaveLength(0);
    const due = await dueReminders(now + 61_000);
    if (due[0]) await completeReminder(due[0].reminder.id);
    expect(await dueReminders(now + 61_000)).toHaveLength(0);
  });

  it("keeps one open reminder per item and stays quiet for items in the Trash", async () => {
    const item = await createItem({ type: "note", title: "Renew passport", content: "" });
    await setReminder(item.id, 1000);
    await setReminder(item.id, 2000);
    expect(await db.reminders.count()).toBe(1);
    await deleteItem(item.id);
    expect(await dueReminders(5000)).toHaveLength(0);
  });
});

describe("reading mode", () => {
  it("estimates reading time from the word count", () => {
    expect(readingMinutes("word ".repeat(40))).toBe(1);
    expect(readingMinutes("word ".repeat(2300))).toBe(10);
  });

  it("offers to continue only for a started, unfinished read", () => {
    const at = (progress: number) => ({ itemId: "i", offset: 10, progress, updatedAt: 0 });
    expect(canResume(null)).toBe(false);
    expect(canResume(at(0.01))).toBe(false);
    expect(canResume(at(0.4))).toBe(true);
    expect(canResume(at(0.99))).toBe(false);
  });
});

describe("pages from the browser extension", () => {
  it("saves a page as a link with its article text, in the Inbox", async () => {
    const clip = parseClip({ mode: "page", url: "https://example.com/post", title: "A post", description: "About things", text: "# A post\n\nBody text." });
    expect(clip).not.toBeNull();
    if (!clip) return;
    const result = await saveClip(clip);
    const item = await db.items.get(result.id);
    expect(item?.type).toBe("link");
    expect(item?.source).toBe("extension");
    expect(item?.status).toBe("inbox");
    expect(item?.content).toContain("Body text.");
    expect(item?.sourceMeta["domain"]).toBe("example.com");
  });

  it("fills in a bare link saved earlier instead of adding a twin", async () => {
    const bare = await createItem({ type: "link", title: "https://example.com/post", url: "https://example.com/post" });
    const clip = parseClip({ mode: "page", url: "https://example.com/post", title: "A post", text: "Body text." });
    if (!clip) throw new Error("clip");
    const result = await saveClip(clip);
    expect(result.merged).toBe(true);
    expect(result.id).toBe(bare.id);
    expect(await db.items.count()).toBe(1);
    expect((await db.items.get(bare.id))?.title).toBe("A post");
  });

  it("refuses anything that isn't a web page", () => {
    expect(parseClip({ url: "javascript:alert(1)", title: "x" })).toBeNull();
    expect(parseClip({ url: "file:///etc/passwd" })).toBeNull();
    expect(parseClip(null)).toBeNull();
    expect(parseClip({ url: "https://example.com", image: "https://example.com/a.png" })?.image).toBeUndefined();
  });
});
