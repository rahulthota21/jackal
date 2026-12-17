import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { Search, SearchX, SlidersHorizontal, Waypoints } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState, type ComponentType } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { EmptyState } from "@/components/empty-state";
import type { GraphCanvasProps } from "@/components/graph-canvas";
import { Button } from "@/components/ui/button";
import { flattenCollections, withDescendants } from "@/lib/collections";
import { db, ITEM_TYPES } from "@/lib/db";
import { embedStatus, itemVectors } from "@/lib/embed/engine";
import { SHADE_STEPS, buildGraph, mapOfContentText, MAX_GRAPH_ITEMS, MOC_TITLE, SUGGEST_MIN_SCORE, SUGGEST_PER_ITEM, suggestPairs } from "@/lib/graph";
import { TYPE_META } from "@/lib/item-meta";
import { allTags, createItem } from "@/lib/items";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

// Browser only: the constant check keeps the drawing library out of the server bundle.
const GraphCanvas = lazy(
  (): Promise<{ default: ComponentType<GraphCanvasProps> }> =>
    import.meta.env.SSR ? Promise.resolve({ default: () => null }) : import("@/components/graph-canvas"),
);

const searchSchema = z.object({
  type: z.string().optional(),
  tag: z.string().optional(),
  collection: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  /** "on" switches a layer on. */
  suggested: z.string().optional(),
  people: z.string().optional(),
  projects: z.string().optional(),
});
type GraphSearch = z.infer<typeof searchSchema>;

export const Route = createFileRoute("/graph")({
  validateSearch: searchSchema,
  head: () => ({
    meta: [
      { title: "Graph · Second Brain" },
      { name: "description", content: "How your items connect through links, shared tags and similar meaning." },
      { property: "og:title", content: "Graph · Second Brain" },
      { property: "og:description", content: "How your items connect through links, shared tags and similar meaning." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: GraphPage,
});

const day = (value: string | undefined, end: boolean): number | undefined => {
  if (!value) return undefined;
  const ms = new Date(`${value}T${end ? "23:59:59.999" : "00:00:00"}`).getTime();
  return Number.isNaN(ms) ? undefined : ms;
};

function Toggle({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (on: boolean) => void; hint?: string }) {
  return (
    <label className="flex min-h-9 cursor-pointer items-center gap-2 text-caption pointer-coarse:min-h-11" title={hint}>
      <input type="checkbox" role="switch" className="size-[18px] shrink-0 accent-primary" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  );
}

function GraphPage() {
  const navigate = useNavigate();
  const search = Route.useSearch();
  const go = Route.useNavigate();
  const set = (patch: GraphSearch) => {
    const next: Record<string, string> = {};
    for (const [key, value] of Object.entries({ ...search, ...patch })) if (value) next[key] = value;
    void go({ to: ".", search: next, replace: true });
  };
  const filtering = !!(search.type || search.tag || search.collection || search.from || search.to);
  const [filtersOpen, setFiltersOpen] = useState(filtering);
  const [query, setQuery] = useState("");
  const [focusId, setFocusId] = useState<string | null>(null);

  const people = search.people === "on";
  const projects = search.projects === "on";
  const suggestedOn = search.suggested === "on";

  const raw = useLiveQuery(
    async () => ({
      items: await db.items.toArray(),
      links: await db.links.toArray(),
      collections: await db.collections.toArray(),
      facts: people || projects ? await db.facts.where("kind").anyOf(["person", "project"]).toArray() : [],
    }),
    [people, projects],
  );
  const tags = useLiveQuery(() => allTags(), []) ?? [];
  const tree = useMemo(() => flattenCollections(raw?.collections ?? []), [raw?.collections]);

  // Suggested links: found on this device from the search-by-meaning index, a slice at a time.
  const { indexed } = useStore(embedStatus);
  const [suggested, setSuggested] = useState<[string, string][] | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const itemCount = raw?.items.length ?? 0;
  useEffect(() => {
    if (!suggestedOn || !raw) return;
    let cancelled = false;
    setSuggesting(true);
    const newest = [...raw.items].filter((item) => item.deletedAt === null).sort((a, b) => b.capturedAt - a.capturedAt).map((item) => item.id);
    void suggestPairs(itemVectors(newest)).then((pairs) => {
      if (cancelled) return;
      setSuggested(pairs);
      setSuggesting(false);
    });
    return () => {
      cancelled = true;
    };
    // Recomputed when items are added or embedded, not on every edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestedOn, itemCount, indexed]);

  const graph = useMemo(() => {
    if (!raw) return null;
    return buildGraph(raw.items, raw.links, {
      filters: {
        type: search.type,
        tag: search.tag,
        collectionIds: search.collection ? withDescendants(raw.collections, search.collection) : undefined,
        from: day(search.from, false),
        to: day(search.to, true),
      },
      suggested: suggestedOn ? (suggested ?? []) : [],
      facts: raw.facts,
      people,
      projects,
    });
  }, [raw, search.type, search.tag, search.collection, search.from, search.to, suggestedOn, suggested, people, projects]);

  const itemNodes = graph?.nodes.filter((node) => node.kind === "item") ?? [];
  // Each collection in the picture gets its own shade of the accent.
  const shadeOf = useMemo(() => {
    const map = new Map<string, number>();
    for (const node of itemNodes) {
      if (node.collectionId && !map.has(node.collectionId)) map.set(node.collectionId, 1 + (map.size % (SHADE_STEPS.length - 1)));
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph]);
  const legend = [...shadeOf.entries()].map(([id, shade]) => ({ id, shade, name: raw?.collections.find((c) => c.id === id)?.name ?? "Collection" })).slice(0, 8);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || !graph) return [];
    return graph.nodes.filter((node) => node.label.toLowerCase().includes(q)).sort((a, b) => b.degree - a.degree).slice(0, 6);
  }, [query, graph]);

  const createMoc = async () => {
    const recent = await db.items
      .orderBy("updatedAt")
      .reverse()
      .filter((item) => item.deletedAt === null && item.type !== "journal" && !!item.title.trim() && item.title !== MOC_TITLE)
      .limit(8)
      .toArray();
    const note = await createItem({ type: "note", title: MOC_TITLE, content: mapOfContentText(recent.map((item) => item.title)), status: "processed", tags: ["moc"] });
    toast("Map of Content created", { description: recent.length > 0 ? `It links to your ${recent.length} most recent items.` : "Add [[links]] to it as you save things." });
    await navigate({ to: "/item/$id", params: { id: note.id } });
  };

  const empty = graph !== null && graph.nodes.length === 0;
  const nothingAtAll = empty && !filtering && !suggestedOn && !people && !projects;

  return (
    <div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-4">
        <div className="min-w-0">
          <h1 className="text-title">Graph</h1>
          <p className="mt-1 text-caption text-muted-foreground">
            Solid lines are [[links]], thin lines are shared tags, dashed lines are suggested links. Bigger dots have more connections.
          </p>
        </div>
        <Button variant="ghost" size="sm" aria-expanded={filtersOpen} aria-controls="graph-filters" onClick={() => setFiltersOpen((open) => !open)}>
          <SlidersHorizontal aria-hidden />
          Filters
        </Button>
      </div>

      {nothingAtAll ? null : (
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1">
          <div className="relative min-w-0 flex-1 basis-56">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <input
              type="search"
              aria-label="Find in the graph"
              placeholder="Find a dot by name"
              className="field-pill h-9 min-h-0 w-full py-0 pl-9 pointer-coarse:h-11"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && matches[0]) setFocusId(matches[0].id);
              }}
            />
          </div>
          <Toggle
            label={suggesting ? "Suggested links (looking…)" : "Suggested links"}
            hint={`Items whose meaning is nearly the same (similarity above ${SUGGEST_MIN_SCORE}), at most ${SUGGEST_PER_ITEM} per item.`}
            checked={suggestedOn}
            onChange={(on) => set({ suggested: on ? "on" : "" })}
          />
          <Toggle label="People" hint="People found in your notes, joined to the notes that mention them." checked={people} onChange={(on) => set({ people: on ? "on" : "" })} />
          <Toggle label="Projects" hint="Projects found in your notes, joined to the notes that mention them." checked={projects} onChange={(on) => set({ projects: on ? "on" : "" })} />
        </div>
      )}
      {matches.length > 0 ? (
        <ul className="mt-2 flex flex-wrap gap-2" aria-label="Matching dots">
          {matches.map((node) => (
            <li key={node.id}>
              <button
                type="button"
                aria-pressed={focusId === node.id}
                className={cn(
                  "pressable inline-flex min-h-8 max-w-56 items-center rounded-full border bg-card px-3 text-caption pointer-coarse:min-h-11",
                  focusId === node.id ? "border-ring font-semibold" : "border-border",
                )}
                onClick={() => setFocusId(node.id)}
              >
                <span className="truncate">{node.label}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : query.trim() && graph && graph.nodes.length > 0 ? (
        <p className="mt-2 text-caption text-muted-foreground">No dot has that name.</p>
      ) : null}

      {filtersOpen ? (
        <section id="graph-filters" aria-label="Filters" className="surface-card mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className="text-fine text-muted-foreground">Type</span>
            <select className="field" value={search.type ?? ""} onChange={(event) => set({ type: event.target.value })}>
              <option value="">Any type</option>
              {ITEM_TYPES.map((type) => (
                <option key={type} value={type}>
                  {TYPE_META[type].label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className="text-fine text-muted-foreground">Tag</span>
            <select className="field" value={search.tag ?? ""} onChange={(event) => set({ tag: event.target.value })}>
              <option value="">Any tag</option>
              {tags.map((tag) => (
                <option key={tag} value={tag}>
                  #{tag}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className="text-fine text-muted-foreground">Collection</span>
            <select className="field" value={search.collection ?? ""} onChange={(event) => set({ collection: event.target.value })}>
              <option value="">Any collection</option>
              {tree.map((node) => (
                <option key={node.id} value={node.id}>
                  {"\u00a0\u00a0".repeat(node.depth)}
                  {node.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className="text-fine text-muted-foreground">From</span>
            <input type="date" className="field" value={search.from ?? ""} max={search.to} onChange={(event) => set({ from: event.target.value })} />
          </label>
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className="text-fine text-muted-foreground">To</span>
            <input type="date" className="field" value={search.to ?? ""} min={search.from} onChange={(event) => set({ to: event.target.value })} />
          </label>
        </section>
      ) : null}

      <div className="mt-3">
        {graph === null ? (
          <div className="h-[68dvh] min-h-80 animate-breathe rounded-lg border border-border bg-card" aria-hidden />
        ) : empty ? (
          <div className="rounded-lg border border-border bg-card">
            {nothingAtAll ? (
              <EmptyState
                icon={Waypoints}
                title="Nothing is connected yet"
                action={<Button onClick={() => void createMoc()}>Create a starter “Map of Content” note</Button>}
              >
                A link joins two notes: type [[ while writing and pick a title. Notes that share a tag are joined too. A Map of Content is a note
                made mostly of links, a table of contents you grow yourself; the starter one links to your most recent items so the graph has
                something to show.
              </EmptyState>
            ) : (
              <EmptyState
                icon={SearchX}
                title="Nothing to draw with these settings"
                action={
                  <Button variant="outline" onClick={() => void go({ to: ".", search: {}, replace: true })}>
                    Clear filters
                  </Button>
                }
              >
                No connected items match. Loosen a filter or switch a layer off.
              </EmptyState>
            )}
          </div>
        ) : (
          <>
            <Suspense fallback={<div className="h-[68dvh] min-h-80 rounded-lg border border-border bg-card" />}>
              <GraphCanvas
                nodes={graph.nodes}
                edges={graph.edges}
                shadeOf={shadeOf}
                focusId={focusId}
                onOpen={(id) => void navigate({ to: "/item/$id", params: { id } })}
              />
            </Suspense>
            <p className="mt-3 text-caption text-muted-foreground" role="status">
              {itemNodes.length} connected {itemNodes.length === 1 ? "item" : "items"} · {graph.edges.length} {graph.edges.length === 1 ? "line" : "lines"}
              {itemNodes.length >= MAX_GRAPH_ITEMS ? ` (the ${MAX_GRAPH_ITEMS} newest are drawn)` : ""}
              {suggestedOn && !suggesting ? ` · ${graph.edges.filter((edge) => edge.kind === "suggested").length} suggested` : ""}
            </p>
            {legend.length > 0 ? (
              <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-fine text-muted-foreground" aria-label="Collections by shade">
                {legend.map((entry) => (
                  <li key={entry.id} className="flex items-center gap-1.5">
                    <span
                      aria-hidden
                      className="size-2.5 rounded-full"
                      style={{
                        backgroundColor: `color-mix(in oklab, var(--primary) ${Math.round((1 - Math.abs(SHADE_STEPS[entry.shade] ?? 0)) * 100)}%, ${(SHADE_STEPS[entry.shade] ?? 0) >= 0 ? "var(--foreground)" : "var(--card)"})`,
                      }}
                    />
                    {entry.name}
                  </li>
                ))}
              </ul>
            ) : null}
            {/* The same connections as a plain list, for keyboards and screen readers. */}
            <details className="mt-4">
              <summary className="inline-flex min-h-9 pointer-coarse:min-h-11 cursor-pointer items-center text-caption text-primary">
                Show as a list
              </summary>
              <ul className="mt-2 overflow-hidden rounded-lg border border-border bg-card">
                {[...itemNodes].sort((a, b) => b.degree - a.degree).slice(0, 200).map((node, index) => (
                  <li key={node.id} className={index > 0 ? "border-t border-border" : undefined}>
                    <Link
                      to="/item/$id"
                      params={{ id: node.id }}
                      className="grid min-h-9 pointer-coarse:min-h-11 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-2 hover:bg-accent"
                    >
                      <span className="truncate text-body">{node.label}</span>
                      <span className="text-fine text-muted-foreground">
                        {node.degree} {node.degree === 1 ? "connection" : "connections"}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          </>
        )}
      </div>
    </div>
  );
}
