import { Link } from "@tanstack/react-router";
import { Pin, Star } from "lucide-react";

import { CardPreview } from "@/components/card-preview";
import type { Item } from "@/lib/db";
import { relativeDay, snippet } from "@/lib/format";
import { TYPE_META } from "@/lib/item-meta";

function preview(item: Item): string {
  if (item.type === "link" && item.url) return item.content ? snippet(item.content) : item.url;
  return snippet(item.content);
}

function Marks({ item }: { item: Item }) {
  return (
    <>
      {item.pinned ? <Pin className="size-3.5 shrink-0" aria-label="Pinned" /> : null}
      {item.favorite ? <Star className="size-3.5 shrink-0" aria-label="Favorite" /> : null}
    </>
  );
}

export function ItemCard({ item }: { item: Item }) {
  const { label, icon: Icon } = TYPE_META[item.type];
  const text = preview(item);
  return (
    <Link
      to="/item/$id"
      params={{ id: item.id }}
      className="surface-card card-link flex min-h-32 flex-col"
      style={{ viewTransitionName: `item-${item.id}` }}
    >
      <div className="flex items-center gap-1.5 text-caption text-muted-foreground">
        <Icon className="size-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <Marks item={item} />
      </div>
      <h3 className="mt-2 line-clamp-2 text-body-strong">{item.title || "Untitled"}</h3>
      <CardPreview item={item} />
      {text && item.type !== "code" ? (
        <p className="mt-1 line-clamp-3 break-words text-caption text-muted-foreground">{text}</p>
      ) : null}
      <div className="mt-auto flex items-center gap-2 pt-3 text-fine text-muted-foreground">
        <span className="shrink-0">{relativeDay(item.capturedAt)}</span>
        <span className="min-w-0 flex-1 truncate text-right">
          {item.tags.slice(0, 3).map((tag) => `#${tag}`).join("  ")}
        </span>
      </div>
    </Link>
  );
}

export function ItemRow({ item }: { item: Item }) {
  const { label, icon: Icon } = TYPE_META[item.type];
  const text = preview(item);
  return (
    <Link
      to="/item/$id"
      params={{ id: item.id }}
      className="grid min-h-12 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-4 py-2 transition-colors hover:bg-accent"
    >
      <Icon className="size-[18px] shrink-0 text-muted-foreground" aria-label={label} />
      <div className="min-w-0">
        <h3 className="truncate text-body-strong">{item.title || "Untitled"}</h3>
        {text ? <p className="truncate text-caption text-muted-foreground">{text}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-2 text-fine text-muted-foreground">
        <Marks item={item} />
        <span>{relativeDay(item.capturedAt)}</span>
      </div>
    </Link>
  );
}

/** A hairline-divided list inside one card. */
export function ItemList({ items }: { items: Item[] }) {
  return (
    <ul className="overflow-hidden rounded-lg border border-border bg-card">
      {items.map((item, index) => (
        <li key={item.id} className={index > 0 ? "border-t border-border" : undefined}>
          <ItemRow item={item} />
        </li>
      ))}
    </ul>
  );
}
