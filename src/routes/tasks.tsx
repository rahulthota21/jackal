import { createFileRoute, Link } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { ListTodo } from "lucide-react";
import { z } from "zod";

import { EmptyState } from "@/components/empty-state";
import { db, type Item, type Task } from "@/lib/db";
import { formatDate } from "@/lib/format";
import { toggleTask } from "@/lib/links";

export const Route = createFileRoute("/tasks")({
  validateSearch: z.object({ show: z.string().optional() }),
  head: () => ({
    meta: [
      { title: "Tasks · Second Brain" },
      { name: "description", content: "Every checkbox from every note, in one list." },
      { property: "og:title", content: "Tasks · Second Brain" },
      { property: "og:description", content: "Every checkbox from every note, in one list." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: TasksPage,
});

interface Row {
  task: Task;
  item: Item;
}

function TaskList({ rows }: { rows: Row[] }) {
  return (
    <ul className="overflow-hidden rounded-lg border border-border bg-card">
      {rows.map(({ task, item }, index) => (
        <li
          key={task.id}
          className={`grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 px-4 py-3 ${index > 0 ? "border-t border-border" : ""}`}
        >
          <span className="flex min-h-9 pointer-coarse:min-h-11 items-center">
            <input
              id={`task-${task.id}`}
              type="checkbox"
              className="size-[18px] accent-primary checked:animate-pop"
              checked={task.done === 1}
              onChange={() => void toggleTask(task)}
            />
          </span>
          <div className="min-w-0 py-2">
            <label
              htmlFor={`task-${task.id}`}
              className={`block cursor-pointer break-words text-body ${task.done ? "text-muted-foreground line-through" : ""}`}
            >
              {task.text || "Untitled task"}
            </label>
            <p className="mt-0.5 flex flex-wrap gap-x-2 text-caption text-muted-foreground">
              <Link to="/item/$id" params={{ id: item.id }} className="min-w-0 truncate text-primary">
                {item.title || "Untitled"}
              </Link>
              {task.dueAt ? <span>· due {formatDate(task.dueAt)}</span> : null}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}

function TasksPage() {
  const { show } = Route.useSearch();
  const showDone = show === "all";
  const rows = useLiveQuery(async () => {
    const tasks = await db.tasks.toArray();
    const items = await db.items.bulkGet([...new Set(tasks.map((task) => task.itemId))]);
    const byId = new Map(items.filter((item): item is Item => !!item && item.deletedAt === null).map((item) => [item.id, item]));
    return tasks
      .map((task) => ({ task, item: byId.get(task.itemId) }))
      .filter((row): row is Row => !!row.item && row.item.status !== "archived")
      .sort(
        (a, b) =>
          (a.task.dueAt ?? Infinity) - (b.task.dueAt ?? Infinity) ||
          b.item.updatedAt - a.item.updatedAt ||
          a.task.id.localeCompare(b.task.id, undefined, { numeric: true }),
      );
  }, []);

  const open = rows?.filter((row) => row.task.done === 0) ?? [];
  const done = rows?.filter((row) => row.task.done === 1) ?? [];

  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <h1 className="text-title">Tasks</h1>
        {done.length > 0 ? (
          <Link
            to="/tasks"
            search={showDone ? {} : { show: "all" }}
            className="inline-flex min-h-9 pointer-coarse:min-h-11 items-center text-caption text-primary"
          >
            {showDone ? "Hide finished" : `Show ${done.length} finished`}
          </Link>
        ) : null}
      </div>
      <p className="mt-1 text-caption text-muted-foreground">
        Every "- [ ]" line from your notes. Ticking one here ticks it in the note.
      </p>

      <div className="mt-4 flex flex-col gap-3">
        {rows === undefined ? null : open.length === 0 ? (
          <div className="rounded-lg border border-border bg-card">
            <EmptyState icon={ListTodo} title={done.length > 0 ? "Everything is ticked off" : "No tasks yet"}>
              {done.length > 0
                ? "Nothing left to do. New checkboxes in any note show up here."
                : "Write a line that starts with - [ ] in any note or journal page, and it appears here."}
            </EmptyState>
          </div>
        ) : (
          <section aria-label="Open tasks">
            <TaskList rows={open} />
          </section>
        )}
        {showDone && done.length > 0 ? (
          <section aria-labelledby="done-heading">
            <h2 id="done-heading" className="mb-3 text-tagline">
              Finished
            </h2>
            <TaskList rows={done} />
          </section>
        ) : null}
      </div>
    </div>
  );
}
