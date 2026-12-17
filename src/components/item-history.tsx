import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { Item } from "@/lib/db";
import { diffLines, diffSummary } from "@/lib/diff";
import { formatDateTime } from "@/lib/format";
import { itemVersions, MAX_VERSIONS, restoreVersion } from "@/lib/items";
import { cn } from "@/lib/utils";

/** Version history (feature 16): look at an earlier text, compare it with now, put it back. */
export function ItemHistory({ item, open, onOpenChange }: { item: Item; open: boolean; onOpenChange: (open: boolean) => void }) {
  const versions = useLiveQuery(() => (open ? itemVersions(item.id) : Promise.resolve([])), [item.id, open, item.updatedAt]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [compare, setCompare] = useState(false);
  useEffect(() => {
    if (!open) {
      setSelectedId(null);
      setCompare(false);
    }
  }, [open]);

  const selected = versions?.find((version) => version.id === selectedId) ?? versions?.[0] ?? null;
  const diff = useMemo(
    () => (selected && compare ? diffLines(`${selected.title}\n\n${selected.content}`, `${item.title}\n\n${item.content}`) : null),
    [selected, compare, item.title, item.content],
  );
  const summary = diff ? diffSummary(diff) : null;

  const restore = async () => {
    if (!selected) return;
    await restoreVersion(selected.id);
    toast("Version restored", { description: "The text it replaced is kept in the history, so you can go back." });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-3xl grid-rows-[auto_minmax(0,1fr)] overflow-hidden">
        <DialogHeader>
          <DialogTitle>Version history</DialogTitle>
          <DialogDescription>
            The last {MAX_VERSIONS} versions of this item are kept on this device. While you type, a new one is saved every few minutes.
          </DialogDescription>
        </DialogHeader>
        {versions === undefined ? null : versions.length === 0 ? (
          <p className="py-6 text-body text-muted-foreground">No earlier versions yet. They appear here once you change the text.</p>
        ) : (
          <div className="grid min-h-0 gap-4 md:grid-cols-[200px_minmax(0,1fr)]">
            <ul className="flex max-h-40 flex-col gap-0.5 overflow-y-auto md:max-h-none" aria-label="Versions">
              {versions.map((version) => (
                <li key={version.id}>
                  <button
                    type="button"
                    aria-current={selected?.id === version.id}
                    className={cn(
                      "pressable w-full rounded-sm px-2.5 py-2 text-left text-caption pointer-coarse:min-h-11 hover:bg-accent",
                      selected?.id === version.id && "bg-accent font-semibold",
                    )}
                    onClick={() => setSelectedId(version.id)}
                  >
                    {formatDateTime(version.at)}
                  </button>
                </li>
              ))}
            </ul>
            {selected ? (
              <div className="flex min-h-0 min-w-0 flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div role="radiogroup" aria-label="What to show" className="flex gap-1">
                    {[
                      { value: false, label: "This version" },
                      { value: true, label: "Compare with current" },
                    ].map((option) => (
                      <button
                        key={option.label}
                        type="button"
                        role="radio"
                        aria-checked={compare === option.value}
                        className={cn(
                          "pressable min-h-8 rounded-full border px-3 text-caption pointer-coarse:min-h-11",
                          compare === option.value ? "border-ring font-semibold" : "border-border",
                        )}
                        onClick={() => setCompare(option.value)}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                  <Button size="sm" className="ml-auto" onClick={() => void restore()}>
                    Restore this version
                  </Button>
                </div>
                {summary ? (
                  <p className="text-fine text-muted-foreground" role="status">
                    {summary.added === 0 && summary.removed === 0
                      ? "Same as the current text."
                      : `Since this version: ${summary.added} ${summary.added === 1 ? "line" : "lines"} added, ${summary.removed} removed. Added lines are tinted; removed lines are struck through.`}
                  </p>
                ) : null}
                <div className="min-h-32 flex-1 overflow-y-auto rounded-md border border-border bg-card p-3 text-caption" data-testid="version-text">
                  {diff ? (
                    diff.map((line, index) => (
                      <div
                        key={index}
                        className={cn("min-h-[1.4em] px-2 break-words whitespace-pre-wrap", line.kind === "add" && "diff-add", line.kind === "del" && "diff-del")}
                      >
                        <span className="sr-only">{line.kind === "add" ? "Added: " : line.kind === "del" ? "Removed: " : ""}</span>
                        {line.text}
                      </div>
                    ))
                  ) : (
                    <>
                      <p className="text-body-strong">{selected.title || "Untitled"}</p>
                      <p className="mt-2 break-words whitespace-pre-wrap">{selected.content}</p>
                    </>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
