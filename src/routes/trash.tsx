import { createFileRoute } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { EmptyState } from "@/components/empty-state";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { Item } from "@/lib/db";
import { formatDate, snippet } from "@/lib/format";
import { TYPE_META } from "@/lib/item-meta";
import { emptyTrash, purgeItem, restoreItem, TRASH_DAYS, trashDaysLeft, trashedItems } from "@/lib/items";

export const Route = createFileRoute("/trash")({
  head: () => ({
    meta: [
      { title: "Trash · Second Brain" },
      { name: "description", content: "Deleted items stay here for 30 days. Restore them or delete them forever." },
      { property: "og:title", content: "Trash · Second Brain" },
      { property: "og:description", content: "Deleted items stay here for 30 days. Restore them or delete them forever." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: TrashPage,
});

function TrashPage() {
  const items = useLiveQuery(() => trashedItems(), []);
  // What is about to be deleted forever: one item, or "all".
  const [confirm, setConfirm] = useState<Item | "all" | null>(null);

  const restore = async (item: Item) => {
    await restoreItem(item.id);
    toast("Restored", { description: item.title || "Untitled" });
  };

  const remove = async () => {
    if (confirm === "all") {
      const count = await emptyTrash();
      toast("Trash emptied", { description: `${count} ${count === 1 ? "item" : "items"} deleted forever.` });
    } else if (confirm) {
      await purgeItem(confirm.id);
      toast("Deleted forever", { description: confirm.title || "Untitled" });
    }
    setConfirm(null);
  };

  return (
    <div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-4">
        <div className="min-w-0">
          <h1 className="text-title">Trash</h1>
          <p className="mt-1 text-caption text-muted-foreground">
            Deleted items stay here for {TRASH_DAYS} days, then they are removed automatically.
          </p>
        </div>
        {items && items.length > 0 ? (
          <Button variant="destructive" size="sm" onClick={() => setConfirm("all")}>
            Empty Trash
          </Button>
        ) : null}
      </div>

      <div className="mt-4">
        {items === undefined ? null : items.length === 0 ? (
          <div className="rounded-lg border border-border bg-card">
            <EmptyState icon={Trash2} title="The Trash is empty">
              When you delete an item it waits here for {TRASH_DAYS} days, in case you change your mind.
            </EmptyState>
          </div>
        ) : (
          <ul className="overflow-hidden rounded-lg border border-border bg-card">
            {items.map((item, index) => {
              const Icon = TYPE_META[item.type].icon;
              const left = trashDaysLeft(item);
              const text = snippet(item.content, 120);
              return (
                <li key={item.id} className={index > 0 ? "border-t border-border" : undefined}>
                  <div className="grid grid-cols-[minmax(0,1fr)] gap-2 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                    <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-3">
                      <Icon className="mt-0.5 size-[18px] shrink-0 text-muted-foreground" aria-hidden />
                      <div className="min-w-0">
                        <h2 className="truncate text-body-strong">{item.title || "Untitled"}</h2>
                        {text ? <p className="truncate text-caption text-muted-foreground">{text}</p> : null}
                        <p className="text-fine text-muted-foreground">
                          Deleted {item.deletedAt ? formatDate(item.deletedAt) : ""} ·{" "}
                          {left <= 0 ? "removed the next time the app opens" : `${left} ${left === 1 ? "day" : "days"} left`}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <Button variant="outline" size="sm" onClick={() => void restore(item)}>
                        <RotateCcw aria-hidden />
                        Restore
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setConfirm(item)}>
                        Delete forever
                      </Button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <AlertDialog open={confirm !== null} onOpenChange={(open) => (open ? undefined : setConfirm(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm === "all" ? "Empty the Trash?" : "Delete this forever?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === "all"
                ? `All ${items?.length ?? 0} items in the Trash, with their files, highlights and earlier versions, are removed from this device. This can't be undone.`
                : `“${confirm?.title || "Untitled"}”, with its file, highlights and earlier versions, is removed from this device. This can't be undone.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep</AlertDialogCancel>
            <AlertDialogAction onClick={() => void remove()}>Delete forever</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
