import { createFileRoute, Link } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { Highlighter, Search, SearchX } from "lucide-react";
import { z } from "zod";

import { EmptyState } from "@/components/empty-state";
import { db } from "@/lib/db";
import { relativeDay } from "@/lib/format";
import { searchHighlights, type HighlightWithItem } from "@/lib/highlights";
import { TYPE_META } from "@/lib/item-meta";

export const Route = createFileRoute("/highlights")({
  validateSearch: z.object({ q: z.string().optional() }),
  head: () => ({
    meta: [
      { title: "Highlights · Second Brain" },
      { name: "description", content: "Every passage you highlighted, searchable, each linked back to its exact spot." },
      { property: "og:title", content: "Highlights · Second Brain" },
      { property: "og:description", content: "Every passage you highlighted, searchable, each linked back to its exact spot." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: HighlightsPage,
});

function HighlightsPage() {
  const { q } = Route.useSearch();
  const navigate = Route.useNavigate();
  // Counting both tables makes the list refresh when a highlight or an item changes.
  const rows = useLiveQuery(async () => {
    await Promise.all([db.highlights.count(), db.items.count()]);
    return searchHighlights(q ?? "");
  }, [q]);

  const groups: { itemId: string; rows: HighlightWithItem[] }[] = [];
  for (const row of rows ?? []) {
    const group = groups.find((g) => g.itemId === row.item.id);
    if (group) group.rows.push(row);
    else groups.push({ itemId: row.item.id, rows: [row] });
  }

  return (
    <div>
      <h1 className="text-title">Highlights</h1>
      <p className="mt-1 text-caption text-muted-foreground" aria-live="polite">
        {rows === undefined ? " " : `${rows.length} ${rows.length === 1 ? "highlight" : "highlights"}${q ? ` matching “${q}”` : ""}`}
      </p>
      <div className="relative mt-4 max-w-xl">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input
          type="search"
          aria-label="Search highlights"
          placeholder="Search highlights and comments"
          className="field-pill w-full pl-9"
          value={q ?? ""}
          onChange={(event) => void navigate({ to: ".", search: event.target.value ? { q: event.target.value } : {}, replace: true })}
        />
      </div>

      <div className="mt-4 flex flex-col gap-3">
        {rows === undefined ? null : rows.length === 0 ? (
          <div className="rounded-lg border border-border bg-card">
            {q ? (
              <EmptyState icon={SearchX} title="No highlight matches">
                Try fewer words. The search looks at the highlighted text, your comments and item titles.
              </EmptyState>
            ) : (
              <EmptyState icon={Highlighter} title="No highlights yet">
                Open any item, press Read, then select some words and choose Highlight. Everything you mark shows up here, linked back to its exact spot.
              </EmptyState>
            )}
          </div>
        ) : (
          groups.map((group) => {
            const item = group.rows[0]?.item;
            if (!item) return null;
            const Icon = TYPE_META[item.type].icon;
            return (
              <section key={group.itemId} className="surface-card" aria-label={item.title || "Untitled"}>
                <Link to="/item/$id" params={{ id: item.id }} className="flex items-center gap-2 text-caption text-muted-foreground">
                  <Icon className="size-4 shrink-0" aria-hidden />
                  <span className="min-w-0 truncate">{item.title || "Untitled"}</span>
                </Link>
                <ul className="mt-2 flex flex-col">
                  {group.rows.map(({ highlight, found }) => (
                    <li key={highlight.id} className="border-t border-border first:border-t-0">
                      <Link to="/read/$id" params={{ id: item.id }} search={{ h: highlight.id }} className="block rounded-xs py-2.5">
                        <span className="line-clamp-4 border-l-2 border-primary pl-3 text-body">{highlight.text}</span>
                        {highlight.comment ? <span className="mt-1 block pl-3 text-caption text-muted-foreground">{highlight.comment}</span> : null}
                        <span className="mt-1 block pl-3 text-fine text-muted-foreground">
                          {relativeDay(highlight.createdAt)}
                          {found ? "" : " · the text has changed since, so the spot can't be shown"}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}
