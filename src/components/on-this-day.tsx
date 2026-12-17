import { Link } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { CalendarClock, Shuffle } from "lucide-react";
import { useEffect, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { ItemList } from "@/components/item-card";
import type { Item } from "@/lib/db";
import { localDay } from "@/lib/items";
import { relativeDay, snippet } from "@/lib/format";
import { TYPE_META } from "@/lib/item-meta";
import { onThisDay, rediscover } from "@/lib/review";

/**
 * On this day (feature 36): what was saved on this date in earlier months and years, plus one
 * older item picked at random for today. `compact` is the Home version: it shows nothing at
 * all while there is nothing to show.
 */
export function OnThisDay({ compact = false }: { compact?: boolean }) {
  const today = localDay();
  const memories = useLiveQuery(() => onThisDay(), [today]);
  const [found, setFound] = useState<Item | null | undefined>(undefined);
  useEffect(() => {
    if (!memories) return;
    let live = true;
    // Never the same item twice on one screen.
    const shownAbove = new Set(memories.flatMap((memory) => memory.items.map((item) => item.id)));
    void rediscover(shownAbove)
      .catch(() => null)
      .then((item) => {
        if (live) setFound(item);
      });
    return () => {
      live = false;
    };
  }, [memories]);

  if (memories === undefined || found === undefined) {
    return compact ? null : <div className="surface-card animate-breathe h-24" aria-busy="true" aria-label="Loading" />;
  }
  const shown = compact ? memories.slice(0, 2) : memories;
  const pick = found;
  if (compact && shown.length === 0 && !pick) return null;

  const PickIcon = pick ? TYPE_META[pick.type].icon : null;

  return (
    <section aria-labelledby="on-this-day-heading">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="on-this-day-heading" className="text-tagline">
          On this day
        </h2>
        {compact ? (
          <Link to="/review" className="text-caption text-primary">
            Review
          </Link>
        ) : null}
      </div>

      <div className="stagger mt-3 flex flex-col gap-3">
        {shown.map((memory) => (
          <div key={memory.monthsAgo}>
            <h3 className="mb-1.5 text-fine text-muted-foreground">{memory.label}</h3>
            <ItemList items={compact ? memory.items.slice(0, 3) : memory.items} />
          </div>
        ))}

        {pick && PickIcon ? (
          <Link to="/item/$id" params={{ id: pick.id }} className="surface-card card-link block">
            <p className="flex items-center gap-1.5 text-fine text-primary">
              <Shuffle className="size-3.5" aria-hidden />
              Rediscover · saved {relativeDay(pick.capturedAt).toLowerCase()}
            </p>
            <h3 className="mt-2 flex items-center gap-2 text-body-strong">
              <PickIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 truncate">{pick.title || "Untitled"}</span>
            </h3>
            {pick.content ? (
              <p className="mt-1 line-clamp-2 break-words text-caption text-muted-foreground">{snippet(pick.content, 220)}</p>
            ) : null}
          </Link>
        ) : null}

        {shown.length === 0 && !pick ? (
          <div className="rounded-lg border border-border bg-card">
            <EmptyState icon={CalendarClock} title="Nothing from this day yet">
              Once you've been saving for a while, the things you captured on this date in earlier
              months and years show up here, along with one older item to rediscover each day.
            </EmptyState>
          </div>
        ) : null}
      </div>
    </section>
  );
}
