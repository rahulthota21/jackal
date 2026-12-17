import { useEffect, useId, useRef, useState } from "react";

import { db, type Item } from "@/lib/db";
import { TYPE_META } from "@/lib/item-meta";
import { searchIds } from "@/lib/search";
import { cn } from "@/lib/utils";
import { openWikiQuery } from "@/lib/wiki";

type TextareaProps = Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "onChange" | "value"> & {
  value: string;
  onChange: (value: string) => void;
  ref?: React.Ref<HTMLTextAreaElement>;
};

/** A textarea that grows with its content. */
export function AutoTextarea({ value, onChange, className, ...props }: TextareaProps) {
  const inner = useRef<HTMLTextAreaElement | null>(null);
  const { ref, ...rest } = props;

  useEffect(() => {
    const el = inner.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);

  return (
    <textarea
      {...rest}
      ref={(el) => {
        inner.current = el;
        if (typeof ref === "function") ref(el);
        else if (ref) ref.current = el;
      }}
      value={value}
      className={cn("block w-full resize-none overflow-hidden bg-transparent", className)}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

/** The note editor: typing "[[" suggests item titles to link to (feature 15). */
export function WikiTextarea({ value, onChange, exceptId, ...props }: TextareaProps & { exceptId?: string }) {
  const inner = useRef<HTMLTextAreaElement | null>(null);
  const [open, setOpen] = useState<{ start: number; query: string } | null>(null);
  const [options, setOptions] = useState<Item[]>([]);
  const [active, setActive] = useState(0);
  const caretAfter = useRef<number | null>(null);
  const listId = useId();
  const { ref, onKeyDown, ...rest } = props;

  useEffect(() => {
    if (!open) {
      setOptions([]);
      return;
    }
    let cancelled = false;
    const q = open.query.trim();
    const load = q
      ? db.items.bulkGet(searchIds(q).slice(0, 12))
      : db.items.orderBy("updatedAt").reverse().limit(12).toArray();
    void load.then((rows) => {
      if (cancelled) return;
      const lower = q.toLowerCase();
      const found = rows.filter((row): row is Item => !!row && row.deletedAt === null && row.id !== exceptId && !!row.title.trim());
      // Titles that start with what was typed come first.
      found.sort((a, b) => Number(b.title.toLowerCase().startsWith(lower)) - Number(a.title.toLowerCase().startsWith(lower)));
      setOptions(found.slice(0, 6));
      setActive(0);
    });
    return () => {
      cancelled = true;
    };
  }, [open, exceptId]);

  // Put the caret back after a suggestion was inserted.
  useEffect(() => {
    if (caretAfter.current === null || !inner.current) return;
    inner.current.setSelectionRange(caretAfter.current, caretAfter.current);
    caretAfter.current = null;
  }, [value]);

  const pick = (item: Item) => {
    const el = inner.current;
    if (!el || !open) return;
    const caret = el.selectionStart;
    const closing = value.slice(caret).startsWith("]]") ? "" : "]]";
    const insert = `[[${item.title.trim()}${closing}`;
    caretAfter.current = open.start + insert.length + (closing ? 0 : 2);
    onChange(value.slice(0, open.start) + insert + value.slice(caret));
    setOpen(null);
  };

  const showing = open !== null && options.length > 0;

  return (
    <div>
      <AutoTextarea
        {...rest}
        ref={(el) => {
          inner.current = el;
          if (typeof ref === "function") ref(el);
          else if (ref) ref.current = el;
        }}
        value={value}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showing}
        aria-controls={showing ? listId : undefined}
        aria-activedescendant={showing ? `${listId}-${active}` : undefined}
        data-suggesting={showing ? "true" : undefined}
        onChange={(next) => {
          onChange(next);
          const el = inner.current;
          setOpen(el ? openWikiQuery(next, el.selectionStart) : null);
        }}
        onBlur={() => setOpen(null)}
        onKeyDown={(event) => {
          if (showing) {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const step = event.key === "ArrowDown" ? 1 : -1;
              setActive((i) => (i + step + options.length) % options.length);
              return;
            }
            if (event.key === "Enter" || event.key === "Tab") {
              const option = options[active];
              if (option) {
                event.preventDefault();
                pick(option);
                return;
              }
            }
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setOpen(null);
              return;
            }
          }
          onKeyDown?.(event);
        }}
      />
      {showing ? (
        <ul
          id={listId}
          role="listbox"
          aria-label="Link to an item"
          className="sticky bottom-24 z-10 mt-3 overflow-hidden rounded-md border border-border bg-card md:bottom-6"
        >
          {options.map((option, index) => {
            const Icon = TYPE_META[option.type].icon;
            return (
              <li
                key={option.id}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === active}
                className={cn(
                  "grid min-h-9 pointer-coarse:min-h-11 cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-center gap-3 px-4 text-caption",
                  index > 0 && "border-t border-border",
                  index === active && "bg-accent",
                )}
                // mousedown, so the textarea keeps its focus and caret
                onMouseDown={(event) => {
                  event.preventDefault();
                  pick(option);
                }}
              >
                <Icon className="size-4 text-muted-foreground" aria-hidden />
                <span className="truncate">{option.title}</span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
