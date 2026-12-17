import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";

import { detectDateOrder, importChat, looksLikeWhatsApp, parseTelegramExport, parseWhatsApp } from "@/lib/chat-import";
import { db } from "@/lib/db";
import { buildGraph } from "@/lib/graph";
import { importEntries, inlineTags, notionLinksToWiki, parseNote, type ImportEntry } from "@/lib/import";
import { captureBlob, captureText, createItem, updateItem } from "@/lib/items";
import { backlinks, outgoingLinks, rebuildDerived, syncDerived, toggleTask } from "@/lib/links";
import { pendingKind } from "@/lib/process";
import { initSearch, resetSearch } from "@/lib/search";
import { sharedText } from "@/lib/share";
import { extractWikiLinks, openWikiQuery, parseTasks, setTaskDone } from "@/lib/wiki";

import { AMBIGUOUS_DMY, AMBIGUOUS_MDY, BRACKETED, DMY_24H, MDY_12H } from "./fixtures/whatsapp-samples";

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
  resetSearch();
  await initSearch();
});

const at = (y: number, m: number, d: number, h = 0, min = 0, s = 0) => new Date(y, m - 1, d, h, min, s).getTime();

describe("WhatsApp import", () => {
  it("reads dd/mm/yy with a 24-hour clock", () => {
    const chat = parseWhatsApp(DMY_24H, "WhatsApp Chat with Asha.txt");
    expect(chat.dateOrder).toBe("dmy");
    expect(chat.chatName).toBe("Asha");
    expect(chat.messages.map((m) => m.sender)).toEqual(["Asha", "Rahul", "Asha", "Rahul"]);
    expect(chat.messages[0]?.at).toBe(at(2024, 3, 12, 21, 41));
    expect(chat.messages[2]?.at).toBe(at(2024, 12, 25, 6, 5));
  });

  it("reads mm/dd/yy with a 12-hour clock, including midnight and noon", () => {
    const chat = parseWhatsApp(MDY_12H);
    expect(chat.dateOrder).toBe("mdy");
    expect(chat.messages[0]?.at).toBe(at(2024, 3, 12, 21, 41));
    expect(chat.messages[2]?.at).toBe(at(2024, 12, 25, 0, 5));
    expect(chat.messages[3]?.at).toBe(at(2024, 12, 25, 12, 30));
  });

  it("keeps multi-line messages together", () => {
    const chat = parseWhatsApp(DMY_24H);
    expect(chat.messages[1]?.text).toBe("Yes, for the 25th.\nThe train leaves at 6:15 from platform 4.\nDon't be late.");
  });

  it("leaves out <Media omitted> and system notices", () => {
    const chat = parseWhatsApp(DMY_24H);
    expect(chat.messages).toHaveLength(4);
    expect(chat.messages.some((m) => /omitted|end-to-end/.test(m.text))).toBe(false);
  });

  it("keeps a colon inside the message", () => {
    expect(parseWhatsApp(DMY_24H).messages[3]?.text).toBe("Reached. Flat number is 42B: second floor.");
  });

  it("reads the bracketed style with seconds and narrow spaces", () => {
    const chat = parseWhatsApp(BRACKETED);
    expect(chat.messages).toHaveLength(3);
    expect(chat.messages[0]?.at).toBe(at(2024, 3, 12, 21, 41, 7));
    expect(chat.messages[2]?.text).toBe("See you at 5");
  });

  it("tells day-first from month-first by which order keeps time moving forward", () => {
    expect(parseWhatsApp(AMBIGUOUS_DMY).dateOrder).toBe("dmy");
    expect(parseWhatsApp(AMBIGUOUS_MDY).dateOrder).toBe("mdy");
    expect(detectDateOrder([{ a: 1, b: 2 }])).toBe("dmy");
  });

  it("recognises an export and ignores ordinary text", () => {
    expect(looksLikeWhatsApp(DMY_24H)).toBe(true);
    expect(looksLikeWhatsApp("Shopping list\nmilk\neggs\nbread")).toBe(false);
  });

  it("makes one message item per message, with sender, chat and original time", async () => {
    const chat = parseWhatsApp(DMY_24H, "WhatsApp Chat with Asha.txt");
    const result = await importChat(chat, { groupByDay: false });
    expect(result.created).toBe(4);
    const items = await db.items.orderBy("capturedAt").toArray();
    expect(items.every((item) => item.type === "message" && item.source === "import")).toBe(true);
    expect(items[0]?.sourceMeta.sender).toBe("Asha");
    expect(items[0]?.sourceMeta.chatName).toBe("Asha");
    expect(items[0]?.capturedAt).toBe(at(2024, 3, 12, 21, 41));
  });

  it("groups by day when asked, and adds nothing twice", async () => {
    const chat = parseWhatsApp(DMY_24H, "WhatsApp Chat with Asha.txt");
    expect((await importChat(chat, { groupByDay: true })).created).toBe(2);
    expect(await importChat(chat, { groupByDay: true })).toEqual({ created: 0, skipped: 2 });
    const first = await db.items.orderBy("capturedAt").first();
    expect(first?.content).toContain("Asha: Did you book the tickets?");
    expect(first?.sourceMeta.senders).toEqual(["Asha", "Rahul"]);
  });
});

describe("Telegram export", () => {
  it("reads messages with plain and formatted text", () => {
    const chats = parseTelegramExport({
      name: "Family",
      messages: [
        { type: "service", date_unixtime: "1700000000" },
        { type: "message", date_unixtime: "1700000000", from: "Asha", text: "hello" },
        { type: "message", date_unixtime: "1700000060", from: "Rahul", text: ["see ", { type: "link", text: "https://example.com" }] },
        { type: "message", date_unixtime: "1700000120", from: "Asha", text: "" },
      ],
    });
    expect(chats).toHaveLength(1);
    expect(chats[0]?.chatName).toBe("Family");
    expect(chats[0]?.messages).toEqual([
      { sender: "Asha", text: "hello", at: 1_700_000_000_000 },
      { sender: "Rahul", text: "see https://example.com", at: 1_700_000_060_000 },
    ]);
  });
});

describe("wiki links", () => {
  it("finds targets, ignoring aliases and headings", () => {
    expect(extractWikiLinks("See [[Project Plan]] and [[project plan|the plan]] and [[Notes#Intro]].")).toEqual(["Project Plan", "Notes"]);
  });

  it("knows when the caret is inside an unfinished link", () => {
    expect(openWikiQuery("see [[Pro", 9)).toEqual({ start: 4, query: "Pro" });
    expect(openWikiQuery("see [[Pro]] then", 16)).toBeNull();
    expect(openWikiQuery("no link here", 5)).toBeNull();
  });

  it("records links and shows backlinks on the target", async () => {
    const plan = await createItem({ type: "note", title: "Project Plan", content: "the plan" });
    const note = await createItem({ type: "note", title: "Monday", content: "Worked on [[project plan]] and [[Nowhere Yet]]." });
    await rebuildDerived();
    expect((await backlinks(plan.id)).map((item) => item.id)).toEqual([note.id]);
    const out = await outgoingLinks(note);
    expect(out.linked.map((item) => item.id)).toEqual([plan.id]);
    expect(out.missing).toEqual(["Nowhere Yet"]);
  });

  it("removes a link when the text no longer has it", async () => {
    const plan = await createItem({ type: "note", title: "Project Plan" });
    const note = await createItem({ type: "note", title: "Monday", content: "[[Project Plan]]" });
    await rebuildDerived();
    const edited = await updateItem(note.id, { content: "nothing" });
    if (edited) await syncDerived(edited);
    expect(await backlinks(plan.id)).toEqual([]);
  });
});

describe("tasks", () => {
  const text = "Shopping\n- [ ] milk\n- [x] eggs\n```\n- [ ] not a task, it is code\n```\n* [ ] bread";

  it("finds checkbox lines and skips code", () => {
    expect(parseTasks(text).map((task) => [task.text, task.done])).toEqual([
      ["milk", false],
      ["eggs", true],
      ["bread", false],
    ]);
  });

  it("ticks only the chosen line", () => {
    expect(setTaskDone(text, 2, true)).toBe(text.replace("* [ ] bread", "* [x] bread"));
    expect(setTaskDone(text, 1, false)).toBe(text.replace("- [x] eggs", "- [ ] eggs"));
    expect(setTaskDone(text, 9, true)).toBeNull();
  });

  it("ticking in the Tasks list updates the item", async () => {
    const item = await createItem({ type: "note", title: "List", content: "- [ ] milk\n- [ ] eggs" });
    await syncDerived(item);
    const tasks = await db.tasks.where("itemId").equals(item.id).toArray();
    expect(tasks).toHaveLength(2);
    const eggs = tasks.find((task) => task.text === "eggs");
    if (!eggs) throw new Error("task missing");
    await toggleTask(eggs);
    expect((await db.items.get(item.id))?.content).toBe("- [ ] milk\n- [x] eggs");
  });
});

describe("import", () => {
  it("keeps Obsidian tags and links", () => {
    const note = parseNote(
      "Vault/Ideas/Garden.md",
      "---\ntags: [plants, Outdoor]\ncreated: 2024-05-01\n---\n# Garden\n\nPlant #tomatoes near [[Compost|the compost]].\n`#not-a-tag`\n",
    );
    expect(note.title).toBe("Garden");
    expect(note.tags).toEqual(["plants", "outdoor", "tomatoes"]);
    expect(note.content).toContain("[[Compost|the compost]]");
    expect(note.content.startsWith("# Garden")).toBe(false);
    expect(note.capturedAt).toBe(Date.parse("2024-05-01"));
  });

  it("reads list-style tags and ignores headings as tags", () => {
    expect(parseNote("a.md", "---\ntags:\n  - one\n  - two\n---\nbody").tags).toEqual(["one", "two"]);
    expect(inlineTags("# Heading\n## Another\ntext #real")).toEqual(["real"]);
  });

  it("turns Notion page links into wiki links and drops the id from titles", () => {
    expect(notionLinksToWiki("See [Trip plan](Trip%20plan%200123456789abcdef0123456789abcdef.md) and [site](https://example.com/a.md).")).toBe(
      "See [[Trip plan]] and [site](https://example.com/a.md).",
    );
    expect(parseNote("Export/Trip plan 0123456789abcdef0123456789abcdef.md", "# Trip plan\n\nPack bags").title).toBe("Trip plan");
  });

  it("imports a folder: notes, collections from folders, links resolved, nothing twice", async () => {
    // Built by hand: the test browser's File has no text() method.
    const file = (path: string, text: string): ImportEntry => ({
      path,
      text: () => Promise.resolve(text),
      blob: () => Promise.resolve(new Blob([text])),
      modifiedAt: 1_700_000_000_000,
    });
    const files = [
      file("Vault/Compost.md", "Turn it weekly."),
      file("Vault/Ideas/Garden.md", "Plant near [[Compost]]. #plants"),
      file("Vault/.obsidian/workspace.md", "ignore me"),
      file("Vault/picture.png", "binary"),
    ];
    const result = await importEntries(files);
    expect(result).toMatchObject({ created: 2, skipped: 0, kind: "markdown" });
    const garden = await db.items.filter((item) => item.title === "Garden").first();
    const compost = await db.items.filter((item) => item.title === "Compost").first();
    expect(garden?.tags).toEqual(["plants"]);
    expect(garden?.source).toBe("import");
    expect((await db.collections.toArray()).map((c) => c.name)).toEqual(["Ideas"]);
    expect(garden?.collectionId).toBeTruthy();
    expect(compost?.collectionId).toBeNull();
    expect((await backlinks(compost?.id ?? "")).map((item) => item.title)).toEqual(["Garden"]);
    expect((await importEntries(files)).created).toBe(0);
  });
});

describe("capture after the fact", () => {
  it("saves a link with its address and domain, and fetches nothing", async () => {
    const item = await captureText("https://www.example.com/article");
    expect(item?.type).toBe("link");
    expect(item?.url).toBe("https://www.example.com/article");
    expect(item?.sourceMeta["domain"]).toBe("example.com");
    expect(item && pendingKind(item)).toBeNull();
  });

  it("saves an image, a PDF and a recording before any text exists", async () => {
    const blob = new Blob(["x"], { type: "application/octet-stream" });
    const image = await captureBlob("image", blob, "shot.png", "paste");
    const pdf = await captureBlob("pdf", blob, "Report.pdf", "manual");
    const voice = await captureBlob("voice", blob, "memo.webm", "manual");
    expect([pendingKind(image), pendingKind(pdf), pendingKind(voice)]).toEqual(["ocr", "pdf", "transcribe"]);
    expect(pdf.title).toBe("Report");
    expect(pdf.content).toBe("");
    expect(await db.files.count()).toBe(3);
  });

  it("works out what a share carries", () => {
    expect(sharedText({ title: "Article", text: "https://example.com/a", url: "" })).toBe("https://example.com/a");
    expect(sharedText({ title: "", text: "Look at this", url: "https://example.com/a" })).toBe("Look at this\n\nhttps://example.com/a");
    expect(sharedText({ title: "Just a title", text: "", url: "" })).toBe("Just a title");
  });
});

describe("graph", () => {
  it("joins items by links and by shared tags, and leaves loners out", async () => {
    const a = await createItem({ type: "note", title: "A", tags: ["x"] });
    const b = await createItem({ type: "note", title: "B", tags: ["x"] });
    const c = await createItem({ type: "note", title: "C" });
    await createItem({ type: "note", title: "Alone", tags: ["solo"] });
    const graph = buildGraph(await db.items.toArray(), [{ fromItemId: a.id, toItemId: c.id }]);
    expect(graph.nodes.map((node) => node.label).sort()).toEqual(["#x", "A", "B", "C"]);
    expect(graph.edges).toHaveLength(3);
    expect(graph.edges.filter((edge) => edge.kind === "link")).toEqual([{ source: a.id, target: c.id, kind: "link" }]);
    expect(b.id).toBeTruthy();
  });
});
