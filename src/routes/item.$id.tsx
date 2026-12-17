import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  BookOpen,
  ExternalLink,
  FileQuestion,
  History,
  LayoutTemplate,
  MessageCircleQuestion,
  MoreHorizontal,
  Pencil,
  Pin,
  Star,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { z } from "zod";

import { CodeBlock } from "@/components/code-block";
import { CitedPassage, RelatedItems, SummaryCard, TldrCard } from "@/components/item-extras";
import { EmptyState } from "@/components/empty-state";
import { ItemFlashcards } from "@/components/item-flashcards";
import { ItemHistory } from "@/components/item-history";
import { LocalGraph } from "@/components/local-graph";
import { RemindMenu } from "@/components/remind-menu";
import { SaveTemplateDialog } from "@/components/template-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { FileAttachment, ItemTasks, LinksSection, ProcessingNote, useFileUrl } from "@/components/item-links";
import { TagEditor } from "@/components/tag-editor";
import { AutoTextarea, WikiTextarea } from "@/components/wiki-textarea";
import { Button } from "@/components/ui/button";
import { dialogOpen, isTyping, useHotkeys } from "@/hooks/use-hotkeys";
import { flattenCollections } from "@/lib/collections";
import { db, ITEM_STATUSES, type Item, type ItemStatus } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { SOURCE_LABELS, STATUS_LABELS, TYPE_META } from "@/lib/item-meta";
import { deleteItem, restoreItem, updateItem } from "@/lib/items";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/item/$id")({
  // `cite` is the passage a citation points at (feature 27).
  validateSearch: z.object({ cite: z.number().optional() }),
  head: () => ({
    meta: [
      { title: "Item · Second Brain" },
      { name: "description", content: "A saved item in your second brain." },
      { property: "og:title", content: "Item · Second Brain" },
      { property: "og:description", content: "A saved item in your second brain." },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ItemPage,
});

function ItemPage() {
  const { id } = Route.useParams();
  const { cite } = Route.useSearch();
  const item = useLiveQuery(async () => (await db.items.get(id)) ?? null, [id]);

  if (item === undefined) return null;
  if (item === null || item.deletedAt !== null) {
    return (
      <div className="rounded-lg border border-border bg-card">
        <EmptyState
          icon={FileQuestion}
          title="This item isn't here"
          action={
            <Button asChild variant="outline">
              <Link to="/library">Go to the library</Link>
            </Button>
          }
        >
          It may have been deleted, or it was saved in a different browser. Your other items are
          safe.
        </EmptyState>
      </div>
    );
  }
  return <ItemEditor key={item.id} item={item} cite={cite} />;
}

function ImagePreview({ fileId, alt }: { fileId: string; alt: string }) {
  const { url } = useFileUrl(fileId);
  if (!url) return null;
  return (
    <img
      src={url}
      alt={alt}
      className="max-h-[70dvh] w-auto max-w-full rounded-lg border border-border"
    />
  );
}

function ItemEditor({ item, cite }: { item: Item; cite: number | undefined }) {
  const [reading, setReading] = useState(cite !== undefined);
  const navigate = useNavigate();
  const router = useRouter();
  const [title, setTitle] = useState(item.title);
  const [content, setContent] = useState(item.content);
  const [editingCode, setEditingCode] = useState(false);
  const [saved, setSaved] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const tagRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLTextAreaElement>(null);
  const latest = useRef({ title, content, dirty: false });

  const collections = useLiveQuery(() => db.collections.toArray(), []);
  const tree = useMemo(() => flattenCollections(collections ?? []), [collections]);

  // Text that changes behind the editor (a transcript arriving, a task ticked elsewhere, a sync)
  // replaces what is shown, unless there are unsaved edits here.
  const base = useRef({ title: item.title, content: item.content });
  useEffect(() => {
    const prev = base.current;
    base.current = { title: item.title, content: item.content };
    setContent((current) => (current === prev.content ? item.content : current));
    setTitle((current) => (current === prev.title ? item.title : current));
  }, [item.title, item.content]);

  // Autosave shortly after typing stops, and once more when leaving the page.
  useEffect(() => {
    const dirty = title !== item.title || content !== item.content;
    latest.current = { title, content, dirty };
    if (!dirty) {
      setSaved(true);
      return;
    }
    setSaved(false);
    const timer = setTimeout(() => {
      void updateItem(item.id, { title, content });
    }, 400);
    return () => clearTimeout(timer);
  }, [title, content, item.id, item.title, item.content]);

  useEffect(
    () => () => {
      const { title: t, content: c, dirty } = latest.current;
      if (dirty) void updateItem(item.id, { title: t, content: c });
    },
    [item.id],
  );

  const { label, icon: TypeIcon } = TYPE_META[item.type];
  const isCode = item.type === "code";
  const language = typeof item.sourceMeta.language === "string" ? item.sourceMeta.language : null;

  const togglePin = () => void updateItem(item.id, { pinned: item.pinned ? 0 : 1 });
  const toggleFavorite = () => void updateItem(item.id, { favorite: item.favorite ? 0 : 1 });
  const toggleArchive = () =>
    void updateItem(item.id, { status: item.status === "archived" ? "processed" : "archived" });

  const goBack = () => {
    if (window.history.length > 1) router.history.back();
    else void navigate({ to: "/library" });
  };

  const remove = async () => {
    latest.current.dirty = false;
    await deleteItem(item.id);
    toast("Moved to the Trash", {
      description: `${item.title || "Untitled"} · kept for 30 days`,
      action: {
        label: "Undo",
        onClick: () =>
          void restoreItem(item.id).then(() =>
            navigate({ to: "/item/$id", params: { id: item.id } }),
          ),
      },
    });
    void navigate({ to: "/library" });
  };
  const removeRef = useRef(remove);
  removeRef.current = remove;

  const editContent = () => {
    setReading(false);
    if (isCode) setEditingCode(true);
    setTimeout(() => contentRef.current?.focus(), 0);
  };

  useHotkeys({
    p: togglePin,
    f: toggleFavorite,
    a: toggleArchive,
    t: (event) => {
      event.preventDefault();
      tagRef.current?.focus();
    },
    e: (event) => {
      event.preventDefault();
      editContent();
    },
    Escape: goBack,
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key !== "Backspace") return;
      if (isTyping(event.target) || dialogOpen()) return;
      event.preventDefault();
      void removeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <article style={{ viewTransitionName: `item-${item.id}` }}>
      <div className="flex items-center justify-between gap-4">
        <Button variant="ghost" size="sm" className="-ml-3" onClick={goBack}>
          <ArrowLeft aria-hidden />
          Back
        </Button>
        <span className="text-fine text-muted-foreground" aria-live="polite">
          {saved ? "Saved on this device" : "Saving…"}
        </span>
      </div>

      <p className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-muted-foreground">
        <TypeIcon className="size-4 shrink-0" aria-hidden />
        <span>{label}</span>
        <span aria-hidden>·</span>
        <span>{SOURCE_LABELS[item.source]}</span>
        <span aria-hidden>·</span>
        <time dateTime={new Date(item.capturedAt).toISOString()}>
          {formatDateTime(item.capturedAt)}
        </time>
      </p>

      <AutoTextarea
        value={title}
        onChange={(value) => setTitle(value.replace(/\n/g, " "))}
        rows={1}
        aria-label="Title"
        placeholder="Untitled"
        className="mt-2 rounded-sm text-title placeholder:text-muted-foreground"
      />

      <div className="mt-4 -ml-3 flex flex-wrap items-center gap-1">
        <Button variant="ghost" size="sm" aria-pressed={item.pinned === 1} onClick={togglePin}>
          <Pin className={cn(item.pinned && "fill-current text-primary")} aria-hidden />
          {item.pinned ? "Pinned" : "Pin"}
        </Button>
        <Button variant="ghost" size="sm" aria-pressed={item.favorite === 1} onClick={toggleFavorite}>
          <Star className={cn(item.favorite && "fill-current text-primary")} aria-hidden />
          {item.favorite ? "Favorited" : "Favorite"}
        </Button>
        <Button variant="ghost" size="sm" onClick={toggleArchive}>
          {item.status === "archived" ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />}
          {item.status === "archived" ? "Unarchive" : "Archive"}
        </Button>
        <RemindMenu item={item} />
        {!isCode && content.trim() ? (
          <Button asChild variant="ghost" size="sm">
            <Link to="/read/$id" params={{ id: item.id }}>
              <BookOpen aria-hidden />
              Read
            </Link>
          </Button>
        ) : null}
        <Button asChild variant="ghost" size="sm">
          <Link to="/ask" search={{ item: item.id }}>
            <MessageCircleQuestion aria-hidden />
            Ask about this item
          </Link>
        </Button>
        <Button variant="ghost" size="sm" onClick={() => void remove()}>
          <Trash2 aria-hidden />
          Delete
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" aria-label="More actions">
              <MoreHorizontal aria-hidden />
              More
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-48">
            <DropdownMenuItem className="min-h-9 pointer-coarse:min-h-11" onSelect={() => setHistoryOpen(true)}>
              <History aria-hidden />
              Version history
            </DropdownMenuItem>
            <DropdownMenuItem className="min-h-9 pointer-coarse:min-h-11" onSelect={() => setTemplateOpen(true)}>
              <LayoutTemplate aria-hidden />
              Save as template
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <ItemHistory item={item} open={historyOpen} onOpenChange={setHistoryOpen} />
      <SaveTemplateDialog item={item} open={templateOpen} onOpenChange={setTemplateOpen} />

      {item.url ? (
        <div className="surface-card mt-4 grid grid-cols-1 items-center gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
          <a
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            className="min-w-0 break-all text-body text-primary"
          >
            {item.url}
          </a>
          <Button asChild variant="outline" className="justify-self-start">
            <a href={item.url} target="_blank" rel="noopener noreferrer">
              <ExternalLink aria-hidden />
              Open original
            </a>
          </Button>
        </div>
      ) : null}

      {typeof item.sourceMeta["description"] === "string" && item.sourceMeta["description"] ? (
        <p className="mt-4 text-body text-muted-foreground">{item.sourceMeta["description"]}</p>
      ) : null}

      <ProcessingNote item={item} />
      <FileAttachment item={item} />

      {typeof item.sourceMeta["previewFile"] === "string" ? (
        <div className="mt-4">
          <ImagePreview fileId={item.sourceMeta["previewFile"]} alt="" />
        </div>
      ) : null}

      {item.type === "image" && item.fileRef ? (
        <div className="mt-4">
          <ImagePreview fileId={item.fileRef} alt={item.title} />
        </div>
      ) : null}

      <SummaryCard item={item} />
      <TldrCard item={item} />

      <div className="mt-4">
        {reading && cite !== undefined ? (
          <CitedPassage item={item} position={cite} onEdit={() => setReading(false)} />
        ) : isCode && !editingCode ? (
          <div>
            <CodeBlock code={content} language={language} />
            <Button variant="ghost" size="sm" className="mt-2 -ml-3" onClick={editContent}>
              <Pencil aria-hidden />
              Edit code
            </Button>
          </div>
        ) : (
          <div className="surface-card">
            <WikiTextarea
              exceptId={item.id}
              ref={contentRef}
              value={content}
              onChange={setContent}
              rows={isCode ? 6 : 8}
              aria-label="Content"
              spellCheck={!isCode}
              placeholder={
                item.type === "journal"
                  ? "How is today going?"
                  : item.type === "link" || item.type === "image" || item.type === "pdf" || item.type === "voice"
                    ? "Add your own notes…"
                    : "Write something… Type [[ to link another item, or - [ ] for a task."
              }
              className={cn(
                "min-h-40 rounded-xs text-body placeholder:text-muted-foreground focus-visible:outline-hidden",
                !isCode && "reading-column",
                isCode && "font-mono text-[14px] leading-[1.6] tracking-normal",
              )}
            />
            {isCode ? (
              <Button variant="secondary" size="sm" className="mt-4" onClick={() => setEditingCode(false)}>
                Done
              </Button>
            ) : null}
          </div>
        )}
      </div>

      <ItemTasks item={item} />
      {item.type !== "image" && item.type !== "voice" ? <ItemFlashcards item={item} /> : null}
      <LinksSection item={item} />
      <LocalGraph item={item} />
      <RelatedItems item={item} />

      <section className="surface-card mt-4" aria-label="Details">
        <div className="grid gap-3">
          <div>
            <h2 className="text-fine text-muted-foreground">Tags</h2>
            <TagEditor
              ref={tagRef}
              className="mt-2 -ml-1"
              tags={item.tags}
              onChange={(tags) => void updateItem(item.id, { tags })}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <label className="flex min-w-0 flex-col gap-1.5">
              <span className="text-fine text-muted-foreground">Collection</span>
              <select
                className="field"
                value={item.collectionId ?? ""}
                onChange={(event) =>
                  void updateItem(item.id, { collectionId: event.target.value || null })
                }
              >
                <option value="">No collection</option>
                {tree.map((node) => (
                  <option key={node.id} value={node.id}>
                    {"\u00a0\u00a0".repeat(node.depth)}
                    {node.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex min-w-0 flex-col gap-1.5">
              <span className="text-fine text-muted-foreground">Status</span>
              <select
                className="field"
                value={item.status}
                onChange={(event) =>
                  void updateItem(item.id, { status: event.target.value as ItemStatus })
                }
              >
                {ITEM_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {STATUS_LABELS[status]}
                  </option>
                ))}
              </select>
            </label>
            {isCode ? (
              <label className="flex min-w-0 flex-col gap-1.5">
                <span className="text-fine text-muted-foreground">Language</span>
                <input
                  key={language ?? ""}
                  className="field"
                  defaultValue={language ?? ""}
                  placeholder="Detected automatically"
                  onBlur={(event) => {
                    const next = event.target.value.trim().toLowerCase();
                    if (next === (language ?? "")) return;
                    const { language: _old, ...rest } = item.sourceMeta;
                    void updateItem(item.id, {
                      sourceMeta: next ? { ...rest, language: next } : rest,
                    });
                  }}
                />
              </label>
            ) : null}
          </div>
          <p className="text-fine text-muted-foreground">
            Created {formatDateTime(item.createdAt)} · Edited {formatDateTime(item.updatedAt)}
          </p>
        </div>
      </section>
    </article>
  );
}
