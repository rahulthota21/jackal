import { Link } from "@tanstack/react-router";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { duplicatePrompt } from "@/lib/duplicates";
import { formatDate, snippet } from "@/lib/format";
import { useStore } from "@/lib/store";

/** "Looks like you saved this on <date>" with Keep both / Merge / Cancel (feature 19). */
export function DuplicateDialog() {
  const prompt = useStore(duplicatePrompt);
  const answer = (pick: "onKeepBoth" | "onMerge" | "onCancel") => {
    const current = duplicatePrompt.get();
    duplicatePrompt.set(null);
    current?.[pick]();
  };

  return (
    <Dialog open={prompt !== null} onOpenChange={(open) => !open && answer("onCancel")}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            Looks like you saved this on {prompt ? formatDate(prompt.existing.createdAt) : ""}
          </DialogTitle>
          <DialogDescription>
            Keep both, merge the new one into the earlier item, or cancel this capture.
          </DialogDescription>
        </DialogHeader>
        {prompt ? (
          <Link
            to="/item/$id"
            params={{ id: prompt.existing.id }}
            target="_blank"
            className="block rounded-md border border-border px-4 py-3"
          >
            <p className="truncate text-caption-strong">{prompt.existing.title || "Untitled"}</p>
            <p className="line-clamp-2 break-words text-fine leading-normal text-muted-foreground">
              {snippet(prompt.existing.content || prompt.existing.url || "", 140)}
            </p>
          </Link>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => answer("onMerge")}>Merge</Button>
          <Button variant="outline" onClick={() => answer("onKeepBoth")}>
            Keep both
          </Button>
          <Button variant="link" size="sm" onClick={() => answer("onCancel")}>
            Cancel
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
