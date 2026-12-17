import { db, type Item, type Template } from "./db";
import { createItem, ensureTodayJournal, updateItem } from "./items";

/* Templates (feature 17): five built in, plus any note saved as one. Built-ins live in code,
   so they need no seeding and can't be lost; saved ones live in the templates table. */

export interface TemplateDef {
  id: string;
  name: string;
  title: string;
  content: string;
  builtin: boolean;
}

export const JOURNAL_TEMPLATE_ID = "builtin:journal";

export const BUILTIN_TEMPLATES: TemplateDef[] = [
  {
    id: "builtin:meeting",
    name: "Meeting",
    title: "Meeting · {{date}}",
    content: "**With:** \n**When:** {{date}}, {{time}}\n\n## Agenda\n- \n\n## Notes\n\n\n## Decisions\n- \n\n## Next steps\n- [ ] \n",
    builtin: true,
  },
  {
    id: "builtin:project",
    name: "Project",
    title: "Project: ",
    content: "## Goal\n\n\n## Why it matters\n\n\n## Milestones\n- [ ] \n- [ ] \n\n## Open questions\n- \n\n## Links\n- \n",
    builtin: true,
  },
  {
    id: "builtin:book",
    name: "Book",
    title: "Book: ",
    content: "**Author:** \n**Finished:** \n\n## In one sentence\n\n\n## Ideas worth keeping\n- \n\n## Quotes\n> \n\n## What I'll do differently\n- \n",
    builtin: true,
  },
  {
    id: "builtin:idea",
    name: "Idea",
    title: "Idea: ",
    content: "## The idea\n\n\n## Who is it for\n\n\n## Why now\n\n\n## Smallest first step\n- [ ] \n",
    builtin: true,
  },
  {
    id: JOURNAL_TEMPLATE_ID,
    name: "Daily journal",
    title: "",
    content: "## How today went\n\n\n## Grateful for\n- \n\n## On my mind\n\n\n## Tomorrow\n- [ ] \n",
    builtin: true,
  },
];

/** Replaces {{date}}, {{time}} and {{weekday}} with the moment the note is created. */
export function fillTemplate(text: string, now = new Date()): string {
  const values: Record<string, string> = {
    date: now.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }),
    time: now.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }),
    weekday: now.toLocaleDateString(undefined, { weekday: "long" }),
  };
  return text.replace(/\{\{\s*(date|time|weekday)\s*\}\}/g, (_, key: string) => values[key] ?? "");
}

export async function listTemplates(): Promise<TemplateDef[]> {
  const saved = (await db.templates.toArray())
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((row) => ({ id: row.id, name: row.name, title: row.title, content: row.content, builtin: false }));
  return [...BUILTIN_TEMPLATES, ...saved];
}

/** "Save as template" on a note: keeps its title and text under a name. */
export async function saveAsTemplate(item: Pick<Item, "title" | "content">, name: string): Promise<Template> {
  const row: Template = {
    id: crypto.randomUUID(),
    name: name.trim() || item.title.trim() || "Untitled template",
    title: item.title,
    content: item.content,
    updatedAt: Date.now(),
  };
  await db.templates.put(row);
  return row;
}

export async function deleteTemplate(id: string): Promise<void> {
  await db.templates.delete(id);
}

/** Makes a new note from a template. The Daily journal template fills today's journal instead. */
export async function createFromTemplate(template: TemplateDef, now = new Date()): Promise<Item> {
  const content = fillTemplate(template.content, now);
  if (template.id === JOURNAL_TEMPLATE_ID) {
    const journal = await ensureTodayJournal();
    if (journal.content.includes(content.trim())) return journal;
    const next = journal.content.trim() ? `${journal.content.trimEnd()}\n\n${content}` : content;
    return (await updateItem(journal.id, { content: next })) ?? journal;
  }
  return createItem({
    type: "note",
    title: fillTemplate(template.title, now),
    content,
    status: "processed",
    sourceMeta: { template: template.name },
  });
}
