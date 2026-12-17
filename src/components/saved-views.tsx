import { Link } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { Bookmark, BookmarkCheck } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { db, type SavedSearch } from "@/lib/db";
import type { LibrarySearch } from "@/lib/library-search";
import { countSavedSearch, deleteSavedSearch, isEmptySearch, listSavedSearches, sameSearch, saveSearch } from "@/lib/saved-searches";
import { searchVersion, subscribeSearch } from "@/lib/search";
import { cn } from "@/lib/utils";

export function useSavedSearches(): SavedSearch[] {
  return useLiveQuery(() => listSavedSearches(), []) ?? [];
}

/** The number of items a view matches right now; it follows every save, edit and delete. */
function LiveCount({ saved }: { saved: SavedSearch }) {
  const version = useSyncExternalStore(subscribeSearch, searchVersion, () => 0);
  const count = useLiveQuery(async () => {
    await db.items.count();
    return countSavedSearch(saved);
  }, [saved.id, saved.updatedAt, version]);
  return (
    <span className="text-fine text-muted-foreground tabular-nums" aria-label={count === undefined ? undefined : `${count} items`}>
      {count ?? ""}
    </span>
  );
}

/** Saved views in the sidebar (feature 18). */
export function SidebarViews({ itemClass }: { itemClass: string }) {
  const views = useSavedSearches();
  if (views.length === 0) return null;
  return (
    <nav aria-label="Saved views" className="mt-3 flex flex-col gap-0.5">
      <h2 className="px-2.5 pb-1 text-fine text-muted-foreground">Views</h2>
      {views.map((view) => (
        <Link key={view.id} to="/library" search={view.search} className={itemClass}>
          <Bookmark className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{view.name}</span>
          <LiveCount saved={view} />
        </Link>
      ))}
    </nav>
  );
}

/** Saved views as chips above the Library (the sidebar isn't there on a phone). */
export function ViewChips({ current }: { current: LibrarySearch }) {
  const views = useSavedSearches();
  if (views.length === 0) return null;
  return (
    <nav aria-label="Saved views" className="mt-3 flex flex-wrap gap-2">
      {views.map((view) => {
        const active = sameSearch(view.search, current);
        return (
          <Link
            key={view.id}
            to="/library"
            search={view.search}
            aria-current={active ? "page" : undefined}
            className={cn(
              "pressable inline-flex min-h-8 items-center gap-2 rounded-full border bg-card px-3 text-caption pointer-coarse:min-h-11",
              active ? "border-ring font-semibold" : "border-border",
            )}
          >
            <span className="max-w-40 truncate">{view.name}</span>
            <LiveCount saved={view} />
          </Link>
        );
      })}
    </nav>
  );
}

/** "Save view" for the search and filters showing now, or "Remove view" when they are already saved. */
export function SaveViewButton({ search }: { search: LibrarySearch }) {
  const views = useSavedSearches();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const existing = views.find((view) => sameSearch(view.search, search));
  if (isEmptySearch(search)) return null;

  if (existing) {
    return (
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          void deleteSavedSearch(existing.id);
          toast("View removed", { description: `“${existing.name}” is no longer in the sidebar. Your items are untouched.` });
        }}
      >
        <BookmarkCheck className="text-primary" aria-hidden />
        Saved as “{existing.name}” · Remove
      </Button>
    );
  }

  const suggested = search.q || (search.tag ? `#${search.tag}` : "") || search.type || "My view";
  const save = async () => {
    const row = await saveSearch(name || suggested, search);
    setOpen(false);
    setName("");
    toast("View saved", { description: `“${row.name}” is in the sidebar with a live count.` });
  };
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        <Bookmark aria-hidden />
        Save view
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Save this view</DialogTitle>
            <DialogDescription>Keeps this search and its filters in the sidebar, with a count that stays up to date.</DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <label className="flex flex-col gap-1.5">
              <span className="text-fine text-muted-foreground">Name</span>
              <input className="field" autoFocus value={name} placeholder={suggested} onChange={(event) => setName(event.target.value)} />
            </label>
            <DialogFooter>
              <Button type="submit">Save view</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
