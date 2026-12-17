import { Link } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { ListChecks, Pencil } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { NoProviderError } from "@/lib/ai/chat";
import { itemChunks, itemText, wordCount } from "@/lib/chunk";
import { db, type Item } from "@/lib/db";
import { embedStatus, relatedItems } from "@/lib/embed/engine";
import { makeTldr } from "@/lib/enrich";
import { TYPE_META } from "@/lib/item-meta";
import { neurons } from "@/lib/neurons";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

/** Read-only view that scrolls to the cited passage and highlights it (feature 27). */
export function CitedPassage({ item, position, onEdit }: { item: Item; position: number; onEdit: () => void }) {
  const markRef = useRef<HTMLElement>(null);
  const text = itemText(item);
  const chunk = itemChunks(item)[position];

  useEffect(() => {
    markRef.current?.scrollIntoView({ block: "center" });
  }, [position]);

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-3">
        <p className="text-caption text-muted-foreground" role="status">
          {chunk
            ? "The highlighted passage is the one that was cited."
            : "This item has changed since it was cited, so the passage can't be highlighted."}
        </p>
        <Button variant="ghost" size="sm" onClick={onEdit}>
          <Pencil aria-hidden />
          Edit
        </Button>
      </div>
      <div
        className={cn(
          "surface-card text-body break-words whitespace-pre-wrap",
          item.type === "code" && "font-mono text-[14px] leading-[1.6] tracking-normal",
        )}
      >
        {chunk ? (
          <>
            {text.slice(0, chunk.start)}
            <mark
              ref={markRef}
              data-testid="cited-passage"
              className="scroll-my-24 rounded-xs bg-primary/15 text-foreground"
            >
              {text.slice(chunk.start, chunk.end)}
            </mark>
            {text.slice(chunk.end)}
          </>
        ) : (
          text
        )}
      </div>
    </div>
  );
}

export function SummaryCard({ item }: { item: Item }) {
  if (!item.summary) return null;
  return (
    <section className="surface-card mt-4" aria-label="Summary">
      <h2 className="text-fine text-muted-foreground">Summary</h2>
      <p className="mt-2 text-body">{item.summary}</p>
    </section>
  );
}

/** TL;DR button on links and PDFs: five bullet points (feature 33). */
export function TldrCard({ item }: { item: Item }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (item.type !== "link" && item.type !== "pdf") return null;

  const bullets = Array.isArray(item.sourceMeta["tldr"]) ? (item.sourceMeta["tldr"] as string[]) : [];
  const hasText = wordCount(item.content) >= 40;

  const run = async (force = false) => {
    setBusy(true);
    setNote(null);
    try {
      const result = await makeTldr(item.id, force);
      if (result.length === 0) setNote("The provider answered, but not with a usable summary. Please try again.");
    } catch (error) {
      if (error instanceof NoProviderError && error.reason === "all-failed") {
        neurons.set({ statuses: error.statuses, onRetry: () => void run(true) });
      } else if (error instanceof NoProviderError) {
        setNote("Add an AI provider in Settings to use TL;DR.");
      } else {
        setNote("That didn't work this time. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="surface-card mt-4" aria-label="TL;DR">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-fine text-muted-foreground">TL;DR</h2>
        <Button variant="secondary" size="sm" disabled={busy || !hasText} onClick={() => void run()}>
          <ListChecks aria-hidden />
          {busy ? "Summarizing…" : bullets.length > 0 ? "Redo TL;DR" : "TL;DR"}
        </Button>
      </div>
      {bullets.length > 0 ? (
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-body">
          {bullets.map((bullet, i) => (
            <li key={i}>{bullet}</li>
          ))}
        </ul>
      ) : null}
      {!hasText ? (
        <p className="mt-2 text-caption text-muted-foreground">
          There's no text to summarize yet. It appears once the page or the PDF has been read; you
          can also paste the text into the notes below.
        </p>
      ) : null}
      {note ? (
        <p className="mt-2 text-caption text-muted-foreground" role="status">
          {note}
        </p>
      ) : null}
    </section>
  );
}

/** Related items (feature 17): the five closest by meaning. */
export function RelatedItems({ item }: { item: Item }) {
  const { indexed, done } = useStore(embedStatus);
  const related = useLiveQuery(async () => {
    const hits = relatedItems(item.id);
    const rows = await db.items.bulkGet(hits.map((hit) => hit.itemId));
    return rows.filter((row): row is Item => !!row && row.deletedAt === null);
  }, [item.id, item.contentHash, indexed, done]);

  if (!related || related.length === 0) return null;
  return (
    <section className="mt-4" aria-labelledby="related-heading">
      <h2 id="related-heading" className="text-tagline">
        Related
      </h2>
      <ul className="mt-3 overflow-hidden rounded-lg border border-border bg-card">
        {related.map((other, index) => {
          const Icon = TYPE_META[other.type].icon;
          return (
            <li key={other.id} className={index > 0 ? "border-t border-border" : undefined}>
              <Link
                to="/item/$id"
                params={{ id: other.id }}
                className="grid min-h-12 grid-cols-[auto_minmax(0,1fr)] items-center gap-3 px-4 py-2 hover:bg-accent"
              >
                <Icon className="size-4 text-muted-foreground" aria-hidden />
                <span className="truncate text-body">{other.title || "Untitled"}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
