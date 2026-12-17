import { useLiveQuery } from "dexie-react-hooks";
import { X } from "lucide-react";
import { forwardRef, useId, useState } from "react";

import { allTags, mergeTag } from "@/lib/items";
import { cn } from "@/lib/utils";

/** Editable tag chips with suggestions from tags already in use (feature 14). */
export const TagEditor = forwardRef<
  HTMLInputElement,
  {
    tags: string[];
    onChange: (tags: string[]) => void;
    onEscape?: () => void;
    className?: string;
  }
>(function TagEditor({ tags, onChange, onEscape, className }, ref) {
  const [draft, setDraft] = useState("");
  const listId = useId();
  const known = useLiveQuery(() => allTags(), []) ?? [];

  const commit = () => {
    if (!draft.trim()) return;
    onChange(mergeTag(tags, draft));
    setDraft("");
  };

  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      {tags.map((tag) => (
        <span
          key={tag}
          className="inline-flex items-center gap-1 rounded-full border border-border bg-card py-1 pr-1 pl-3 text-caption"
        >
          #{tag}
          <button
            type="button"
            aria-label={`Remove tag ${tag}`}
            onClick={() => onChange(tags.filter((t) => t !== tag))}
            className="pressable inline-flex size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-accent"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </span>
      ))}
      <input
        ref={ref}
        value={draft}
        list={listId}
        aria-label="Add a tag"
        placeholder="Add a tag"
        className="h-9 min-w-28 flex-1 rounded-full border border-transparent bg-transparent px-3 text-caption placeholder:text-muted-foreground focus:border-input focus:bg-card"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === ",") {
            event.preventDefault();
            commit();
          } else if (event.key === "Backspace" && !draft && tags.length > 0) {
            onChange(tags.slice(0, -1));
          } else if (event.key === "Escape") {
            setDraft("");
            event.currentTarget.blur();
            onEscape?.();
          }
        }}
      />
      <datalist id={listId}>
        {known
          .filter((tag) => !tags.includes(tag))
          .map((tag) => (
            <option key={tag} value={tag} />
          ))}
      </datalist>
    </div>
  );
});
