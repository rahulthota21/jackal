import { Link } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { Download, FileText, RotateCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { db, type Item } from "@/lib/db";
import { downloadBlob } from "@/lib/export";
import { TYPE_META } from "@/lib/item-meta";
import { createItem } from "@/lib/items";
import { backlinks, outgoingLinks, toggleTask } from "@/lib/links";
import { pendingKind, processStatus, retryProcessing } from "@/lib/process";
import { useStore } from "@/lib/store";

export function useFileUrl(fileId: string | null): { url: string | null; blob: Blob | null } {
  const file = useLiveQuery(async () => (fileId ? ((await db.files.get(fileId)) ?? null) : null), [fileId]);
  const url = useMemo(() => (file ? URL.createObjectURL(file.blob) : null), [file]);
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  return { url, blob: file?.blob ?? null };
}

/** The original file of a PDF, voice memo or attachment. */
export function FileAttachment({ item }: { item: Item }) {
  const { url, blob } = useFileUrl(item.type === "image" ? null : item.fileRef);
  if (!item.fileRef || item.type === "image") return null;
  const name = typeof item.sourceMeta.fileName === "string" ? item.sourceMeta.fileName : "file";
  if (!url || !blob) {
    return (
      <p className="surface-card mt-4 text-caption text-muted-foreground">
        The original file isn't in this browser. If you restored a backup, the file wasn't part of it.
      </p>
    );
  }
  return (
    <div className="surface-card mt-4 grid gap-4">
      {item.type === "voice" ? (
        // The transcript below is the text alternative for this recording.
        <audio controls src={url} className="w-full" aria-label={`Recording: ${item.title}`} />
      ) : null}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <p className="flex min-w-0 items-center gap-2 text-caption text-muted-foreground">
          <FileText className="size-4 shrink-0" aria-hidden />
          <span className="truncate">{name}</span>
        </p>
        <div className="flex shrink-0 gap-2">
          {item.type === "pdf" ? (
            <Button asChild variant="outline" size="sm">
              <a href={url} target="_blank" rel="noopener noreferrer">
                Open PDF
              </a>
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" onClick={() => downloadBlob(blob, name)}>
            <Download aria-hidden />
            Download
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Says what is still being worked out for this item, in plain words. */
export function ProcessingNote({ item }: { item: Item }) {
  const kind = pendingKind(item);
  const { active } = useStore(processStatus);
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  const noText = item.type === "pdf" && item.sourceMeta["noText"] === true;
  if (!kind && !noText) return null;

  let message: string;
  if (noText) message = "This PDF has no selectable text (it may be a scan), so only its title is searchable.";
  else if (kind === "ocr") message = "Reading the text in this image. It becomes searchable in a moment.";
  else if (kind === "pdf") message = "Reading this PDF. Its text becomes searchable in a moment.";
  else if (kind === "transcribe") {
    message = !online
      ? "The recording is saved. It will be transcribed when you're back online."
      : active === "transcribe"
        ? "Transcribing…"
        : "The recording is saved. Transcription needs a Groq key in Settings → AI providers, and starts by itself once one is there.";
  } else return null;

  return (
    <div className="mt-4 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-lg border border-border bg-card px-4 py-4" role="status">
      <p className="text-caption text-muted-foreground">{message}</p>
      {kind ? (
        <Button variant="ghost" size="sm" onClick={() => retryProcessing(item.id)}>
          <RotateCw aria-hidden />
          Try again
        </Button>
      ) : null}
    </div>
  );
}

function ItemRows({ items }: { items: Item[] }) {
  return (
    <ul className="mt-2 overflow-hidden rounded-md border border-border">
      {items.map((other, index) => {
        const Icon = TYPE_META[other.type].icon;
        return (
          <li key={other.id} className={index > 0 ? "border-t border-border" : undefined}>
            <Link
              to="/item/$id"
              params={{ id: other.id }}
              className="grid min-h-9 pointer-coarse:min-h-11 grid-cols-[auto_minmax(0,1fr)] items-center gap-3 px-4 py-2 hover:bg-accent"
            >
              <Icon className="size-4 text-muted-foreground" aria-hidden />
              <span className="truncate text-body">{other.title || "Untitled"}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** Links out of this item, and backlinks: the items that link to it (feature 15). */
export function LinksSection({ item }: { item: Item }) {
  const linkCount = useLiveQuery(() => db.links.count(), []);
  const data = useLiveQuery(
    async () => ({ out: await outgoingLinks(item), back: await backlinks(item.id) }),
    [item.id, item.content, item.title, linkCount],
  );
  if (!data) return null;
  const { out, back } = data;
  if (out.linked.length === 0 && out.missing.length === 0 && back.length === 0) return null;

  return (
    <section className="surface-card mt-4 grid gap-3" aria-label="Links">
      {out.linked.length > 0 || out.missing.length > 0 ? (
        <div>
          <h2 className="text-fine text-muted-foreground">Links in this item</h2>
          {out.linked.length > 0 ? <ItemRows items={out.linked} /> : null}
          {out.missing.length > 0 ? (
            <ul className="mt-3 flex flex-wrap gap-2">
              {out.missing.map((title) => (
                <li key={title}>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void createItem({ type: "note", title, status: "processed" })}
                  >
                    Create "{title}"
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {back.length > 0 ? (
        <div>
          <h2 className="text-fine text-muted-foreground">Linked from (backlinks)</h2>
          <ItemRows items={back} />
        </div>
      ) : null}
    </section>
  );
}

/** The checkboxes written in this item ("- [ ] …"), tickable without editing the text. */
export function ItemTasks({ item }: { item: Item }) {
  const tasks = useLiveQuery(() => db.tasks.where("itemId").equals(item.id).toArray(), [item.id]);
  if (!tasks || tasks.length === 0) return null;
  const sorted = [...tasks].sort((a, b) => Number(a.id.split(":").pop()) - Number(b.id.split(":").pop()));
  return (
    <section className="surface-card mt-4" aria-label="Tasks in this item">
      <h2 className="text-fine text-muted-foreground">Tasks</h2>
      <ul className="mt-2">
        {sorted.map((task) => (
          <li key={task.id}>
            <label className="flex min-h-9 pointer-coarse:min-h-11 cursor-pointer items-center gap-3 text-body">
              <input
                type="checkbox"
                className="size-[18px] shrink-0 accent-primary"
                checked={task.done === 1}
                onChange={() => void toggleTask(task)}
              />
              <span className={task.done ? "animate-pop text-muted-foreground line-through" : undefined}>{task.text || "Untitled task"}</span>
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}
