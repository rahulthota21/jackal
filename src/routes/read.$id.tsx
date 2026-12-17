import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { ArrowLeft, BookOpen, Highlighter, MessageSquarePlus, Trash2 } from "lucide-react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { db, type Highlight, type Item, type ReadingPlace } from "@/lib/db";
import { addHighlight, itemHighlights, placeHighlights, removeHighlight, setHighlightComment } from "@/lib/highlights";
import { canResume, markBlocks, readingBlocks, readingMinutes, readingPlace, saveReadingPlace, type Block, type Seg } from "@/lib/reading";

export const Route = createFileRoute("/read/$id")({
  // `h` is the highlight to jump to (from the Highlights screen).
  validateSearch: z.object({ h: z.string().optional() }),
  head: () => ({
    meta: [
      { title: "Reading · Second Brain" },
      { name: "description", content: "Read a saved item in a clean column and highlight what matters." },
      { property: "og:title", content: "Reading · Second Brain" },
      { property: "og:description", content: "Read a saved item in a clean column and highlight what matters." },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ReadPage,
});

function ReadPage() {
  const { id } = Route.useParams();
  const { h } = Route.useSearch();
  const item = useLiveQuery(async () => (await db.items.get(id)) ?? null, [id]);
  if (item === undefined) return null;
  if (item === null || item.deletedAt !== null || !item.content.trim()) {
    return (
      <div className="rounded-lg border border-border bg-card">
        <EmptyState
          icon={BookOpen}
          title="Nothing to read here yet"
          action={
            <Button asChild variant="outline">
              {item && item.deletedAt === null ? (
                <Link to="/item/$id" params={{ id }}>
                  Open the item
                </Link>
              ) : (
                <Link to="/library">Go to the library</Link>
              )}
            </Button>
          }
        >
          {item && item.deletedAt === null
            ? "This item has no text. Add some, or save a page with the browser extension to get its article."
            : "This item isn't in this browser, or it was deleted."}
        </EmptyState>
      </div>
    );
  }
  return <Reader key={item.id} item={item} jumpTo={h} />;
}

/** The character position in the item's content that a point of the selection stands for. */
function pointOffset(node: Node, offset: number, root: HTMLElement): number | null {
  if (node.nodeType === Node.TEXT_NODE) {
    const el = node.parentElement?.closest<HTMLElement>("[data-s]");
    if (!el || !root.contains(el)) return null;
    return Number(el.dataset["s"]) + offset;
  }
  if (!(node instanceof Element)) return null;
  const child = node.childNodes[offset];
  if (child instanceof Element) {
    const first = child.matches("[data-s]") ? (child as HTMLElement) : child.querySelector<HTMLElement>("[data-s]");
    if (first && root.contains(first)) return Number(first.dataset["s"]);
  }
  // Past the last child: the end of the last piece of text inside.
  const all = node.querySelectorAll<HTMLElement>("[data-s]");
  const last = all[all.length - 1];
  if (last && root.contains(last)) return Number(last.dataset["s"]) + (last.textContent?.length ?? 0);
  return null;
}

function WikiLink({ title, children }: { title: string; children: ReactNode }) {
  const navigate = useNavigate();
  const open = async () => {
    const key = title.trim().toLowerCase();
    const found = await db.items.filter((other) => other.deletedAt === null && other.title.trim().toLowerCase() === key).first();
    if (found) await navigate({ to: "/read/$id", params: { id: found.id } });
    else await navigate({ to: "/library", search: { q: title } });
  };
  return (
    <a
      role="link"
      tabIndex={0}
      className="cursor-pointer text-primary underline underline-offset-2"
      onClick={() => void open()}
      onKeyDown={(event) => {
        if (event.key === "Enter") void open();
      }}
    >
      {children}
    </a>
  );
}

function SegView({ seg, comment, active, onOpen }: { seg: Seg; comment: string | undefined; active: boolean; onOpen: (id: string) => void }) {
  let node: ReactNode = <span data-s={seg.start}>{seg.text}</span>;
  if (seg.code) node = <code className="rounded-xs bg-accent px-1 font-mono text-[0.88em]">{node}</code>;
  if (seg.bold) node = <strong className="font-semibold">{node}</strong>;
  if (seg.href) {
    node = (
      <a href={seg.href} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">
        {node}
      </a>
    );
  } else if (seg.wiki) node = <WikiLink title={seg.wiki}>{node}</WikiLink>;
  if (!seg.mark) return node;
  const id = seg.mark;
  return (
    <mark
      className="highlight-mark"
      role="button"
      tabIndex={0}
      data-h={id}
      data-active={active}
      aria-label={comment ? `Highlight with comment: ${comment}` : "Highlight"}
      onClick={() => onOpen(id)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen(id);
        }
      }}
    >
      {node}
    </mark>
  );
}

type SegProps = { comments: Map<string, string>; activeId: string | null; onOpen: (id: string) => void };

function Segs({ block, comments, activeId, onOpen }: { block: Block } & SegProps) {
  return (
    <>
      {block.segs.map((seg) => (
        <SegView key={seg.start} seg={seg} comment={seg.mark ? comments.get(seg.mark) : undefined} active={!!seg.mark && seg.mark === activeId} onOpen={onOpen} />
      ))}
    </>
  );
}

function BlockView({ block, ...rest }: { block: Block } & SegProps) {
  const inner = <Segs block={block} {...rest} />;
  const common = { "data-b": block.start } as const;
  switch (block.kind) {
    case "h1":
      return <h2 {...common} className="scroll-mt-20 pt-3 text-[1.45em] leading-tight font-semibold">{inner}</h2>;
    case "h2":
      return <h3 {...common} className="scroll-mt-20 pt-2 text-[1.2em] leading-snug font-semibold">{inner}</h3>;
    case "h3":
      return <h4 {...common} className="scroll-mt-20 pt-1 font-semibold">{inner}</h4>;
    case "quote":
      return <blockquote {...common} className="scroll-mt-20 border-l-2 border-primary pl-4 text-muted-foreground">{inner}</blockquote>;
    case "code":
      return <pre {...common} className="scroll-mt-20 overflow-x-auto rounded-md border border-border bg-card p-3 font-mono text-[0.8em] leading-[1.6] whitespace-pre-wrap">{inner}</pre>;
    default:
      return <p {...common} className="scroll-mt-20 whitespace-pre-line">{inner}</p>;
  }
}

/** Consecutive list lines become one list. */
function groupBlocks(blocks: Block[]): (Block | Block[])[] {
  const out: (Block | Block[])[] = [];
  for (const block of blocks) {
    const list = block.kind === "li" || block.kind === "oli" || block.kind === "task";
    const last = out[out.length - 1];
    if (list && Array.isArray(last) && last[0]?.kind === block.kind) last.push(block);
    else out.push(list ? [block] : block);
  }
  return out;
}

function Reader({ item, jumpTo }: { item: Item; jumpTo: string | undefined }) {
  const highlights = useLiveQuery(() => itemHighlights(item.id), [item.id]);
  const rootRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState(0);
  const [place, setPlace] = useState<ReadingPlace | null>(null);
  const [selection, setSelection] = useState<{ start: number; end: number; top: number; left: number } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);

  const placed = useMemo(() => placeHighlights(item.content, highlights ?? []), [item.content, highlights]);
  const blocks = useMemo(() => {
    const all = readingBlocks(item.content);
    // A note's first line is often its title, which already stands above the text.
    const first = all[0];
    const repeatsTitle = first && item.content.slice(first.start, first.end).trim() === item.title.trim();
    return markBlocks(repeatsTitle ? all.slice(1) : all, placed);
  }, [item.content, item.title, placed]);
  const comments = useMemo(() => new Map((highlights ?? []).map((row) => [row.id, row.comment])), [highlights]);
  const minutes = useMemo(() => readingMinutes(item.content), [item.content]);

  // Where reading stopped last time (read once: scrolling here must not move the offer around).
  useEffect(() => {
    void readingPlace(item.id).then((saved) => setPlace(canResume(saved) ? saved : null));
  }, [item.id]);

  // Progress bar and the place to come back to. Only transform changes while scrolling.
  useEffect(() => {
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let moved = false;
    // The place still waiting to be saved; written at once when leaving the page.
    let pending: (() => void) | null = null;
    const measure = () => {
      frame = 0;
      const root = rootRef.current;
      if (!root) return;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const ratio = max <= 4 ? 1 : Math.max(0, Math.min(1, window.scrollY / max));
      if (barRef.current) barRef.current.style.transform = `scaleX(${ratio})`;
      setProgress(ratio);
      if (!moved) return;
      let offset = 0;
      for (const el of root.querySelectorAll<HTMLElement>("[data-b]")) {
        if (el.getBoundingClientRect().bottom > 72) {
          offset = Number(el.dataset["b"]);
          break;
        }
      }
      clearTimeout(timer);
      pending = () => void saveReadingPlace(item.id, offset, ratio);
      timer = setTimeout(() => {
        pending?.();
        pending = null;
      }, 400);
    };
    const onScroll = () => {
      moved = true;
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    const flush = () => {
      pending?.();
      pending = null;
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      pending?.();
    };
  }, [item.id, blocks.length]);

  const resume = () => {
    if (!place) return;
    const root = rootRef.current;
    if (!root) return;
    let target: HTMLElement | null = null;
    for (const el of root.querySelectorAll<HTMLElement>("[data-b]")) {
      if (Number(el.dataset["b"]) > place.offset) break;
      target = el;
    }
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
    setPlace(null);
  };

  // Arriving from the Highlights screen: go to the exact spot and let it glow for a moment.
  const jumped = useRef<string | null>(null);
  useEffect(() => {
    if (!jumpTo || jumped.current === jumpTo || !highlights) return;
    const el = rootRef.current?.querySelector<HTMLElement>(`[data-h="${CSS.escape(jumpTo)}"]`);
    if (!el) return;
    jumped.current = jumpTo;
    el.scrollIntoView({ block: "center" });
    setFlashId(jumpTo);
    const timer = setTimeout(() => setFlashId(null), 1800);
    return () => clearTimeout(timer);
  }, [jumpTo, highlights, blocks]);

  // A selection inside the text offers "Highlight".
  useEffect(() => {
    const onChange = () => {
      const root = rootRef.current;
      const sel = document.getSelection();
      if (!root || !sel || sel.isCollapsed || sel.rangeCount === 0) return setSelection(null);
      const range = sel.getRangeAt(0);
      if (!root.contains(range.commonAncestorContainer)) return setSelection(null);
      const a = pointOffset(range.startContainer, range.startOffset, root);
      const b = pointOffset(range.endContainer, range.endOffset, root);
      if (a === null || b === null || a === b) return setSelection(null);
      const rect = range.getBoundingClientRect();
      setSelection({
        start: Math.min(a, b),
        end: Math.max(a, b),
        top: Math.max(56, rect.top - 48),
        left: Math.max(96, Math.min(window.innerWidth - 96, rect.left + rect.width / 2)),
      });
    };
    document.addEventListener("selectionchange", onChange);
    return () => document.removeEventListener("selectionchange", onChange);
  }, []);

  const highlight = useCallback(
    async (withComment: boolean) => {
      if (!selection) return;
      const row = await addHighlight(item, selection.start, selection.end);
      document.getSelection()?.removeAllRanges();
      setSelection(null);
      if (!row) {
        toast("That overlaps another highlight", { description: "Remove the earlier one first, or select different words." });
        return;
      }
      if (withComment) setOpenId(row.id);
    },
    [item, selection],
  );

  const open = (highlights ?? []).find((row) => row.id === openId) ?? null;
  const segProps: SegProps = { comments, activeId: flashId ?? openId, onOpen: setOpenId };
  const domain = typeof item.sourceMeta["domain"] === "string" ? item.sourceMeta["domain"] : null;
  const byline = typeof item.sourceMeta["byline"] === "string" ? item.sourceMeta["byline"] : null;

  return (
    <article className="mx-auto max-w-[680px]">
      <div className="pointer-events-none fixed inset-x-0 top-12 z-30 h-[3px] md:left-52" role="progressbar" aria-label="Reading progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
        <div ref={barRef} className="h-full origin-left bg-primary" style={{ transform: "scaleX(0)" }} />
      </div>

      <Button asChild variant="ghost" size="sm" className="-ml-3">
        <Link to="/item/$id" params={{ id: item.id }}>
          <ArrowLeft aria-hidden />
          Back to the item
        </Link>
      </Button>

      <h1 className="mt-3 text-display" style={{ fontFamily: "var(--font-reading, var(--font-sans))" }}>
        {item.title || "Untitled"}
      </h1>
      <p className="mt-2 flex flex-wrap gap-x-2 gap-y-1 text-caption text-muted-foreground">
        {byline ? <span>{byline}</span> : null}
        {byline && domain ? <span aria-hidden>·</span> : null}
        {domain ? <span>{domain}</span> : null}
        {byline || domain ? <span aria-hidden>·</span> : null}
        <span>{minutes} min read</span>
        {placed.length > 0 ? (
          <>
            <span aria-hidden>·</span>
            <span>
              {placed.length} {placed.length === 1 ? "highlight" : "highlights"}
            </span>
          </>
        ) : null}
      </p>

      {place ? (
        <div className="mt-4">
          <Button variant="outline" size="sm" onClick={resume}>
            Continue where you left off · {Math.round(place.progress * 100)}%
          </Button>
        </div>
      ) : null}

      <div ref={rootRef} className="reading-column mt-6 flex flex-col gap-[0.9em]" data-testid="reading-text">
        {groupBlocks(blocks).map((entry) => {
          if (!Array.isArray(entry)) return <BlockView key={entry.start} block={entry} {...segProps} />;
          const first = entry[0];
          if (!first) return null;
          const items = entry.map((block) => (
            <li key={block.start} data-b={block.start} className="scroll-mt-20">
              {block.kind === "task" ? (
                <span aria-hidden className="mr-2 inline-block w-4 text-muted-foreground">
                  {block.done ? "☑" : "☐"}
                </span>
              ) : null}
              <span className={block.kind === "task" && block.done ? "text-muted-foreground line-through" : undefined}>
                <Segs block={block} {...segProps} />
              </span>
            </li>
          ));
          if (first.kind === "oli") return <ol key={first.start} className="flex list-decimal flex-col gap-1 pl-6">{items}</ol>;
          if (first.kind === "task") return <ul key={first.start} className="flex flex-col gap-1">{items}</ul>;
          return <ul key={first.start} className="flex list-disc flex-col gap-1 pl-6">{items}</ul>;
        })}
      </div>

      <p className="mt-8 text-caption text-muted-foreground">Select any words to highlight them.</p>

      {(highlights ?? []).length > 0 ? (
        <section className="surface-card mt-4" aria-label="Highlights in this item">
          <h2 className="text-fine text-muted-foreground">Highlights in this item</h2>
          <ul className="mt-2 flex flex-col gap-3">
            {(highlights ?? []).map((row) => (
              <li key={row.id}>
                <button type="button" className="block w-full rounded-xs text-left" onClick={() => setOpenId(row.id)}>
                  <span className="line-clamp-3 border-l-2 border-primary pl-3 text-body">{row.text}</span>
                  {row.comment ? <span className="mt-1 block pl-3 text-caption text-muted-foreground">{row.comment}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {selection ? (
        <div
          className="animate-pop fixed z-40 flex -translate-x-1/2 gap-1 rounded-full border border-border bg-card p-1"
          style={{ top: selection.top, left: selection.left }}
          role="toolbar"
          aria-label="Selected text"
          // Keep the selection while the button is pressed.
          onMouseDown={(event) => event.preventDefault()}
        >
          <Button size="sm" onClick={() => void highlight(false)}>
            <Highlighter aria-hidden />
            Highlight
          </Button>
          <Button size="sm" variant="ghost" className="rounded-full" onClick={() => void highlight(true)}>
            <MessageSquarePlus aria-hidden />
            With comment
          </Button>
        </div>
      ) : null}

      <HighlightDialog highlight={open} onClose={() => setOpenId(null)} />
    </article>
  );
}

function HighlightDialog({ highlight, onClose }: { highlight: Highlight | null; onClose: () => void }) {
  const [comment, setComment] = useState("");
  useEffect(() => setComment(highlight?.comment ?? ""), [highlight?.id, highlight?.comment]);
  return (
    <Dialog open={highlight !== null} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Highlight</DialogTitle>
          <DialogDescription className="sr-only">Add a comment to this highlight or remove it.</DialogDescription>
        </DialogHeader>
        {highlight ? (
          <Fragment>
            <p className="line-clamp-6 border-l-2 border-primary pl-3 text-body">{highlight.text}</p>
            <label className="flex flex-col gap-1.5">
              <span className="text-fine text-muted-foreground">Comment (optional)</span>
              <textarea
                className="field min-h-24 py-2"
                value={comment}
                autoFocus
                placeholder="Why does this matter?"
                onChange={(event) => setComment(event.target.value)}
              />
            </label>
            <DialogFooter className="gap-2 sm:justify-between">
              <Button
                variant="ghost"
                onClick={() => {
                  void removeHighlight(highlight.id);
                  onClose();
                }}
              >
                <Trash2 aria-hidden />
                Remove highlight
              </Button>
              <Button
                onClick={() => {
                  void setHighlightComment(highlight.id, comment);
                  onClose();
                }}
              >
                Save
              </Button>
            </DialogFooter>
          </Fragment>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
