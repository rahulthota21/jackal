import { isArchiveSwipe } from "@/lib/gestures";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { Archive, Check, FolderInput, Inbox as InboxIcon, Tag } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { EmptyState } from "@/components/empty-state";
import { TagEditor } from "@/components/tag-editor";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useHotkeys } from "@/hooks/use-hotkeys";
import { flattenCollections } from "@/lib/collections";
import { db, type Item, type ItemStatus } from "@/lib/db";
import { relativeDay, snippet } from "@/lib/format";
import { TYPE_META } from "@/lib/item-meta";
import { updateItem } from "@/lib/items";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/inbox")({
  head: () => ({
    meta: [
      { title: "Inbox · Second Brain" },
      { name: "description", content: "Sort what you captured: archive, tag, move or open." },
      { property: "og:title", content: "Inbox · Second Brain" },
      {
        property: "og:description",
        content: "Sort what you captured: archive, tag, move or open.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: InboxPage,
});

function InboxPage() {
  const navigate = useNavigate();
  const items = useLiveQuery(
    async () =>
      (
        await db.items
          .where("status")
          .equals("inbox")
          .filter((item) => item.deletedAt === null)
          .sortBy("capturedAt")
      ).reverse(),
    [],
  );
  const collections = useLiveQuery(() => db.collections.toArray(), []);
  const tree = useMemo(() => flattenCollections(collections ?? []), [collections]);

  const [index, setIndex] = useState(0);
  const [tagging, setTagging] = useState<string | null>(null);
  const [moving, setMoving] = useState<Item | null>(null);
  const tagRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());

  const count = items?.length ?? 0;
  const selectedIndex = Math.min(index, Math.max(count - 1, 0));
  const selected = items?.[selectedIndex];

  useEffect(() => {
    if (tagging) tagRef.current?.focus();
  }, [tagging]);

  useEffect(() => {
    if (selected) rowRefs.current.get(selected.id)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const setStatus = (item: Item, status: ItemStatus, message: string) => {
    void updateItem(item.id, { status });
    toast(message, {
      description: item.title || "Untitled",
      action: { label: "Undo", onClick: () => void updateItem(item.id, { status: "inbox" }) },
    });
  };

  const touch = useRef<{ x: number; y: number } | null>(null);
  const archive = (item: Item) => setStatus(item, "archived", "Archived");
  const done = (item: Item) => setStatus(item, "processed", "Marked as done");
  const open = (item: Item) => void navigate({ to: "/item/$id", params: { id: item.id } });

  const move = (item: Item, collectionId: string, label: string) => {
    void updateItem(item.id, { collectionId, status: "processed" });
    setMoving(null);
    toast(`Moved to ${label}`, {
      description: item.title || "Untitled",
      action: {
        label: "Undo",
        onClick: () =>
          void updateItem(item.id, { collectionId: item.collectionId, status: "inbox" }),
      },
    });
  };

  const step = (delta: number) => (event: KeyboardEvent) => {
    event.preventDefault();
    setTagging(null);
    setIndex(Math.min(Math.max(selectedIndex + delta, 0), Math.max(count - 1, 0)));
  };

  useHotkeys({
    j: step(1),
    ArrowDown: step(1),
    k: step(-1),
    ArrowUp: step(-1),
    Enter: (event) => {
      // Leave Enter alone when a button or link has focus.
      if (event.target instanceof HTMLElement && event.target.closest("a,button")) return;
      if (selected) open(selected);
    },
    a: () => selected && archive(selected),
    d: () => selected && done(selected),
    t: (event) => {
      if (!selected) return;
      event.preventDefault();
      setTagging(selected.id);
    },
    m: (event) => {
      if (!selected) return;
      event.preventDefault();
      setMoving(selected);
    },
  });

  return (
    <div>
      <h1 className="text-title">Inbox</h1>
      <p className="mt-1 text-caption text-muted-foreground">
        {count > 0 ? (
          <>
            {count} to sort. <kbd>J</kbd> <kbd>K</kbd> to move, <kbd>A</kbd> archive, <kbd>D</kbd>{" "}
            done, <kbd>T</kbd> tag, <kbd>M</kbd> move, <kbd>Enter</kbd> open.
          </>
        ) : (
          "New captures wait here until you sort them."
        )}
      </p>

      <div className="mt-4">
        {items === undefined ? null : count === 0 ? (
          <div className="rounded-lg border border-border bg-card">
            <EmptyState icon={InboxIcon} title="Inbox zero">
              Nothing is waiting. Anything you capture lands here first, so you can save now and
              sort later.
            </EmptyState>
          </div>
        ) : (
          <ul aria-label="Inbox items" className="overflow-hidden rounded-lg border border-border bg-card">
            {items.map((item, i) => {
              const { label, icon: Icon } = TYPE_META[item.type];
              const isSelected = i === selectedIndex;
              const text = item.type === "link" && !item.content ? (item.url ?? "") : item.content;
              return (
                <li
                  key={item.id}
                  ref={(el) => {
                    if (el) rowRefs.current.set(item.id, el);
                    else rowRefs.current.delete(item.id);
                  }}
                  aria-current={isSelected ? "true" : undefined}
                  className={cn(
                    "scroll-my-24 px-4 py-2 md:px-4",
                    i > 0 && "border-t border-border",
                    isSelected && "bg-accent",
                  )}
                  onTouchStart={event => { const t = event.touches[0]; if (t) touch.current = { x: t.clientX, y: t.clientY }; }}
                  onTouchEnd={event => { const t = event.changedTouches[0]; const a = touch.current; touch.current = null; if (t && a && isArchiveSwipe(t.clientX - a.x, t.clientY - a.y)) { event.preventDefault(); archive(item); } }}
                  onMouseDown={() => setIndex(i)}
                >
                  <div className="grid grid-cols-1 items-center gap-x-4 sm:grid-cols-[minmax(0,1fr)_auto]">
                    <Link
                      to="/item/$id"
                      params={{ id: item.id }}
                      className="grid min-h-14 min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-4 py-1"
                    >
                      <Icon className="size-[18px] shrink-0 text-muted-foreground" aria-label={label} />
                      <span className="min-w-0">
                        <span className="block truncate text-body-strong">
                          {item.title || "Untitled"}
                        </span>
                        <span className="block truncate text-caption text-muted-foreground">
                          {relativeDay(item.capturedAt)}
                          {text ? ` · ${snippet(text, 120)}` : ""}
                        </span>
                      </span>
                    </Link>
                    <div className="-ml-2 flex shrink-0 items-center sm:ml-0">
                      <Button variant="ghost" size="icon" aria-label="Archive" title="Archive (A)" onClick={() => archive(item)}>
                        <Archive aria-hidden />
                      </Button>
                      <Button variant="ghost" size="icon" aria-label="Mark as done" title="Mark as done (D)" onClick={() => done(item)}>
                        <Check aria-hidden />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Tag"
                        title="Tag (T)"
                        aria-expanded={tagging === item.id}
                        onClick={() => {
                          setIndex(i);
                          setTagging(tagging === item.id ? null : item.id);
                        }}
                      >
                        <Tag aria-hidden />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Move to a collection"
                        title="Move (M)"
                        onClick={() => setMoving(item)}
                      >
                        <FolderInput aria-hidden />
                      </Button>
                    </div>
                  </div>
                  {tagging === item.id || item.tags.length > 0 ? (
                    <div className="pb-2 sm:pl-[34px]">
                      {tagging === item.id ? (
                        <TagEditor
                          ref={tagRef}
                          tags={item.tags}
                          onChange={(tags) => void updateItem(item.id, { tags })}
                          onEscape={() => setTagging(null)}
                        />
                      ) : (
                        <p className="truncate text-caption text-muted-foreground">
                          {item.tags.map((tag) => `#${tag}`).join("  ")}
                        </p>
                      )}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <Dialog open={moving !== null} onOpenChange={(open) => !open && setMoving(null)}>
        <DialogContent className="top-[16%] max-w-md translate-y-0 gap-0 overflow-hidden p-0 [&>button]:hidden">
          <DialogTitle className="sr-only">Move to a collection</DialogTitle>
          <DialogDescription className="sr-only">
            Choose a collection. The item leaves the Inbox.
          </DialogDescription>
          <Command className="bg-card">
            <CommandInput placeholder="Move to…" className="h-[52px] text-body" />
            <CommandList className="max-h-[50dvh] p-2">
              <CommandEmpty className="px-4 py-8 text-center text-caption text-muted-foreground">
                {tree.length === 0 ? (
                  <>
                    You have no collections yet.{" "}
                    <Link to="/collections" className="text-primary underline underline-offset-2">
                      Create one
                    </Link>
                  </>
                ) : (
                  "No collection has that name."
                )}
              </CommandEmpty>
              {tree.map((node) => (
                <CommandItem
                  key={node.id}
                  value={`${node.path} ${node.id}`}
                  className="min-h-9 pointer-coarse:min-h-11 rounded-sm text-caption"
                  onSelect={() => moving && move(moving, node.id, node.name)}
                >
                  {node.path}
                </CommandItem>
              ))}
            </CommandList>
          </Command>
        </DialogContent>
      </Dialog>
    </div>
  );
}
