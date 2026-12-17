import { ListSkeleton } from "@/components/list-skeleton";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { LayoutGrid, List, SearchX, SlidersHorizontal, Sparkles } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { EmptyState } from "@/components/empty-state";
import { ItemCard, ItemList } from "@/components/item-card";
import { Button } from "@/components/ui/button";
import { useHotkeys } from "@/hooks/use-hotkeys";
import { SaveViewButton, ViewChips } from "@/components/saved-views";
import { flattenCollections } from "@/lib/collections";
import { db, getSetting, ITEM_SOURCES, ITEM_TYPES, setSetting } from "@/lib/db";
import { SOURCE_LABELS, TYPE_META } from "@/lib/item-meta";
import { allTags, queryItems, type ItemFilters } from "@/lib/items";
import { filtersFromSearch } from "@/lib/saved-searches";
import { cleanSearch, librarySearchSchema, type LibrarySearch } from "@/lib/library-search";
import { embedStatus } from "@/lib/embed/engine";
import { semanticItemIds } from "@/lib/retrieve";
import { searchVersion, subscribeSearch } from "@/lib/search";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/library")({
  validateSearch: librarySearchSchema,
  head: () => ({
    meta: [
      { title: "Library · Second Brain" },
      { name: "description", content: "Everything you have saved, searchable and filterable." },
      { property: "og:title", content: "Library · Second Brain" },
      {
        property: "og:description",
        content: "Everything you have saved, searchable and filterable.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: LibraryPage,
});

const PAGE = 60;
const FILTER_KEYS = ["type", "tag", "collection", "source", "status", "from", "to", "show"] as const;

function FilterField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5">
      <span className="text-fine text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function LibraryPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [limit, setLimit] = useState(PAGE);
  const version = useSyncExternalStore(subscribeSearch, searchVersion, () => 0);

  const collections = useLiveQuery(() => db.collections.toArray(), []);
  const tags = useLiveQuery(() => allTags(), []) ?? [];
  const view = useLiveQuery(() => getSetting<"grid" | "list">("libraryView", "grid"), []) ?? "grid";
  const tree = useMemo(() => flattenCollections(collections ?? []), [collections]);

  const activeCount = FILTER_KEYS.filter((key) => search[key]).length;
  const [filtersOpen, setFiltersOpen] = useState(activeCount > 0);

  const set = (patch: LibrarySearch) =>
    void navigate({ to: ".", search: cleanSearch({ ...search, ...patch }), replace: true });
  const clearFilters = () =>
    void navigate({ to: ".", search: cleanSearch({ q: search.q }), replace: true });

  // Meaning-based matches arrive a moment after the keyword ones and are fused in (feature 22).
  const { indexed, modelReady } = useStore(embedStatus);
  const [semantic, setSemantic] = useState<{ q: string; ids: string[] } | null>(null);
  useEffect(() => {
    const q = search.q?.trim() ?? "";
    if (q.length < 3) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void semanticItemIds(q).then((ids) => {
        if (!cancelled) setSemantic({ q, ids });
      });
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [search.q, indexed, modelReady]);
  const semanticIds = semantic && semantic.q === (search.q?.trim() ?? "") ? semantic.ids : undefined;

  const filters = useMemo<ItemFilters>(
    () => filtersFromSearch(search, collections ?? [], semanticIds),
    [search, collections, semanticIds],
  );

  useEffect(() => setLimit(PAGE), [search]);

  const result = useLiveQuery(() => queryItems(filters, limit), [filters, limit, version]);

  const toggleView = () => void setSetting("libraryView", view === "grid" ? "list" : "grid");

  useHotkeys({
    v: toggleView,
    f: () => setFiltersOpen((open) => !open),
    x: clearFilters,
  });

  const filtering = activeCount > 0 || !!search.q;

  return (
    <div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-4">
        <div className="min-w-0">
          <h1 className="text-title">Library</h1>
          <p className="mt-1 truncate text-caption text-muted-foreground" aria-live="polite">
            {result === undefined
              ? " "
              : search.q
                ? `${result.items.length}${result.more ? "+" : ""} ${result.items.length === 1 ? "match" : "matches"} for “${search.q}”`
                : `${result.items.length}${result.more ? "+" : ""} ${result.items.length === 1 ? "item" : "items"}`}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
          <SaveViewButton search={search} />
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={filtersOpen}
            aria-controls="library-filters"
            onClick={() => setFiltersOpen((open) => !open)}
          >
            <SlidersHorizontal aria-hidden />
            Filters{activeCount > 0 ? ` (${activeCount})` : ""}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={view === "grid" ? "Show as list" : "Show as grid"}
            onClick={toggleView}
          >
            {view === "grid" ? <List aria-hidden /> : <LayoutGrid aria-hidden />}
          </Button>
        </div>
      </div>

      <ViewChips current={search} />

      {filtersOpen ? (
        <section
          id="library-filters"
          aria-label="Filters"
          className="surface-card mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
        >
          <FilterField label="Type">
            <select
              className="field"
              value={search.type ?? ""}
              onChange={(event) => set({ type: event.target.value })}
            >
              <option value="">Any type</option>
              {ITEM_TYPES.map((type) => (
                <option key={type} value={type}>
                  {TYPE_META[type].label}
                </option>
              ))}
            </select>
          </FilterField>
          <FilterField label="Tag">
            <select
              className="field"
              value={search.tag ?? ""}
              onChange={(event) => set({ tag: event.target.value })}
            >
              <option value="">Any tag</option>
              {tags.map((tag) => (
                <option key={tag} value={tag}>
                  #{tag}
                </option>
              ))}
            </select>
          </FilterField>
          <FilterField label="Collection">
            <select
              className="field"
              value={search.collection ?? ""}
              onChange={(event) => set({ collection: event.target.value })}
            >
              <option value="">Any collection</option>
              {tree.map((node) => (
                <option key={node.id} value={node.id}>
                  {"\u00a0\u00a0".repeat(node.depth)}
                  {node.name}
                </option>
              ))}
            </select>
          </FilterField>
          <FilterField label="Source">
            <select
              className="field"
              value={search.source ?? ""}
              onChange={(event) => set({ source: event.target.value })}
            >
              <option value="">Any source</option>
              {ITEM_SOURCES.map((source) => (
                <option key={source} value={source}>
                  {SOURCE_LABELS[source]}
                </option>
              ))}
            </select>
          </FilterField>
          <FilterField label="Status">
            <select
              className="field"
              value={search.status ?? ""}
              onChange={(event) => set({ status: event.target.value })}
            >
              <option value="">Inbox and done</option>
              <option value="inbox">Inbox</option>
              <option value="processed">Done</option>
              <option value="archived">Archived</option>
              <option value="all">Everything</option>
            </select>
          </FilterField>
          <FilterField label="Show">
            <select
              className="field"
              value={search.show ?? ""}
              onChange={(event) => set({ show: event.target.value })}
            >
              <option value="">All items</option>
              <option value="pinned">Pinned only</option>
              <option value="favorites">Favorites only</option>
            </select>
          </FilterField>
          <FilterField label="From">
            <input
              type="date"
              className="field"
              value={search.from ?? ""}
              max={search.to}
              onChange={(event) => set({ from: event.target.value })}
            />
          </FilterField>
          <FilterField label="To">
            <input
              type="date"
              className="field"
              value={search.to ?? ""}
              min={search.from}
              onChange={(event) => set({ to: event.target.value })}
            />
          </FilterField>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 sm:col-span-2 lg:col-span-4">
            <Button variant="link" size="sm" className="px-0" disabled={activeCount === 0} onClick={clearFilters}>
              Clear filters
            </Button>
            <Link to="/collections" className="text-caption text-primary">
              Manage collections
            </Link>
          </div>
        </section>
      ) : null}

      <div className="mt-4">
        {result === undefined ? <ListSkeleton /> : result.items.length === 0 ? (
          <div className="rounded-lg border border-border bg-card">
            {filtering ? (
              <EmptyState
                icon={SearchX}
                title="Nothing matches"
                action={
                  <Button
                    variant="outline"
                    onClick={() => void navigate({ to: ".", search: {}, replace: true })}
                  >
                    Clear search and filters
                  </Button>
                }
              >
                No saved item fits this search and these filters. Try fewer words or loosen a
                filter.
              </EmptyState>
            ) : (
              <EmptyState icon={Sparkles} title="Your library is empty">
                Everything you capture shows up here. Press C anywhere to save your first thought.
              </EmptyState>
            )}
          </div>
        ) : view === "grid" ? (
          <div className={cn("grid gap-3 sm:grid-cols-2 lg:grid-cols-3")}>
            {result.items.map((item) => (
              <ItemCard key={item.id} item={item} />
            ))}
          </div>
        ) : (
          <ItemList items={result.items} />
        )}
        {result?.more ? (
          <div className="mt-8 flex justify-center">
            <Button variant="outline" onClick={() => setLimit((n) => n + PAGE)}>
              Show more
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
