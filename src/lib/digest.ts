import { chat } from "./ai/chat";
import { hasUsableProvider } from "./ai/providers";
import { db, getSetting, setSetting, type Item, type ItemType } from "./db";
import { parseBullets } from "./enrich";
import { snippet } from "./format";
import { createItem, localDay, stableId, updateItem } from "./items";

/*
 * Weekly digest (feature 38): on the first open after a week ends (Monday to Sunday), the
 * week's captures are written up as an ordinary item. AI names the themes when it can; when
 * it can't, the most used tags stand in, so the digest never depends on a provider.
 */

export interface Week {
  /** Monday 00:00, local time. */
  start: number;
  /** The following Monday 00:00. */
  end: number;
  /** YYYY-MM-DD of that Monday. */
  key: string;
}

/** The most recent week that has fully ended. */
export function lastWeek(now: Date): Week {
  const sinceMonday = (now.getDay() + 6) % 7;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - sinceMonday - 7);
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() - sinceMonday);
  return { start: start.getTime(), end: end.getTime(), key: localDay(start) };
}

export function weekTitle(week: Week): string {
  const format = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  const last = new Date(week.end);
  last.setDate(last.getDate() - 1);
  return `Weekly digest · ${format(week.start)} – ${format(last.getTime())} ${last.getFullYear()}`;
}

const TYPE_WORDS: Record<ItemType, [string, string]> = {
  note: ["note", "notes"],
  link: ["link", "links"],
  message: ["message", "messages"],
  pdf: ["PDF", "PDFs"],
  image: ["image", "images"],
  voice: ["voice memo", "voice memos"],
  code: ["code snippet", "code snippets"],
  journal: ["journal page", "journal pages"],
};

/** Square brackets would break a [[link]] or a [text](url). */
function plain(text: string): string {
  return text.replace(/[[\]]/g, "").trim();
}

function reference(item: Pick<Item, "title">): string {
  const title = plain(item.title);
  return title ? `[[${title}]]` : "Untitled";
}

export function tagThemes(items: Pick<Item, "tags">[]): string[] {
  const counts = new Map<string, number>();
  for (const item of items) for (const tag of item.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 5)
    .map(([tag, count]) => `#${tag} · ${count} ${count === 1 ? "item" : "items"}`);
}

export interface DigestInput {
  items: Item[];
  /** Open tasks with the item they sit in. */
  tasks: { text: string; item: Pick<Item, "title"> }[];
  /** Theme lines from AI, or null to fall back to tags. */
  themes: string[] | null;
}

/** The digest as Markdown. Tasks are written as plain lines so they aren't counted twice. */
export function buildDigest({ items, tasks, themes }: DigestInput): string {
  const counts = new Map<ItemType, number>();
  for (const item of items) counts.set(item.type, (counts.get(item.type) ?? 0) + 1);
  const breakdown = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([type, count]) => `${count} ${TYPE_WORDS[type][count === 1 ? 0 : 1]}`)
    .join(", ");
  const lines = [`You saved ${items.length} ${items.length === 1 ? "item" : "items"} last week: ${breakdown}.`];

  const themeLines = themes && themes.length > 0 ? themes : tagThemes(items);
  if (themeLines.length > 0) lines.push("", "## Themes", ...themeLines.map((line) => `- ${line}`));

  if (tasks.length > 0) {
    lines.push("", "## Open tasks", ...tasks.slice(0, 12).map((task) => `- ${plain(task.text) || "Untitled task"} (${reference(task.item)})`));
    if (tasks.length > 12) lines.push(`- and ${tasks.length - 12} more`);
  }

  const links = items.filter((item) => item.type === "link" && item.url);
  if (links.length > 0) {
    lines.push("", "## Notable links", ...links.slice(0, 8).map((item) => `- [${plain(item.title) || item.url}](${item.url})`));
  }

  const listed = items.filter((item) => plain(item.title));
  if (listed.length > 0) {
    lines.push("", "## Everything from the week", ...listed.slice(0, 40).map((item) => `- ${reference(item)}`));
    if (listed.length > 40) lines.push(`- and ${listed.length - 40} more`);
  }
  return lines.join("\n");
}

async function weekItems(week: Week): Promise<Item[]> {
  const items = await db.items.where("capturedAt").between(week.start, week.end, true, false).toArray();
  return items.filter(
    (item) =>
      item.deletedAt === null &&
      item.sourceMeta["digest"] === undefined &&
      !(item.type === "journal" && item.content.trim() === ""),
  );
}

async function openTasks(): Promise<DigestInput["tasks"]> {
  const tasks = await db.tasks.where("done").equals(0).toArray();
  const items = await db.items.bulkGet([...new Set(tasks.map((task) => task.itemId))]);
  const byId = new Map(items.filter((item): item is Item => !!item && item.deletedAt === null && item.status !== "archived").map((item) => [item.id, item]));
  return tasks.flatMap((task) => {
    const item = byId.get(task.itemId);
    return item ? [{ text: task.text, item }] : [];
  });
}

/** Background AI: fails silently and returns null. */
async function aiThemes(items: Item[]): Promise<string[] | null> {
  if (!navigator.onLine || !(await hasUsableProvider())) return null;
  try {
    const listing = items
      .slice(0, 40)
      .map((item) => `- ${item.title || "Untitled"}: ${snippet(item.summary ?? item.content, 160)}`)
      .join("\n");
    const result = await chat({
      maxTokens: 300,
      messages: [
        {
          role: "system",
          content:
            "These are the things one person saved last week. Name the 3 to 5 themes that run through them, one per line, each starting with '- ' and written as one short sentence. Use only what is listed. No introduction and no closing line.",
        },
        { role: "user", content: listing },
      ],
    });
    const themes = parseBullets(result.text);
    return themes.length > 0 ? themes : null;
  } catch {
    return null;
  }
}

export interface DigestResult {
  item: Item;
  usedAi: boolean;
}

/** Writes (or rewrites) the digest for a week. Null when nothing was captured that week. */
export async function writeDigest(week: Week): Promise<DigestResult | null> {
  const items = await weekItems(week);
  if (items.length === 0) return null;
  const themes = await aiThemes(items);
  const content = buildDigest({ items, tasks: await openTasks(), themes });
  // The id comes from the week, so two devices write the same item instead of two.
  const id = await stableId(`digest:${week.key}`);
  const existing = await db.items.get(id);
  const item = existing
    ? await updateItem(id, { content, deletedAt: null })
    : await createItem({
        id,
        type: "note",
        title: weekTitle(week),
        content,
        tags: ["digest"],
        status: "processed",
        sourceMeta: { digest: week.key },
      });
  return item ? { item, usedAi: themes !== null } : null;
}

/** Runs once per week, on the first open after it ends. Returns the new digest, if one was written. */
export async function maybeWriteDigest(now = new Date()): Promise<Item | null> {
  const week = lastWeek(now);
  if ((await getSetting<string | null>("digestWeek", null)) === week.key) return null;
  try {
    // Another device may already have written and synced it.
    if (await db.items.get(await stableId(`digest:${week.key}`))) return null;
    return (await writeDigest(week))?.item ?? null;
  } catch {
    return null;
  } finally {
    await setSetting("digestWeek", week.key);
  }
}

export async function latestDigest(): Promise<Item | null> {
  const digests = await db.items.where("tags").equals("digest").filter((item) => item.deletedAt === null && item.sourceMeta["digest"] !== undefined).toArray();
  return digests.sort((a, b) => String(b.sourceMeta["digest"]).localeCompare(String(a.sourceMeta["digest"])))[0] ?? null;
}
