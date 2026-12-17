import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Check, Inbox } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";

import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import type { Item } from "@/lib/db";
import { findUrlDuplicate } from "@/lib/duplicates";
import { captureFile } from "@/lib/files";
import { formatDate } from "@/lib/format";
import { captureText, createItem, domainOf } from "@/lib/items";
import { APP_SOURCE } from "@/lib/clip";
import { sharedText, takeShared } from "@/lib/share";

/*
 * Where the outside world drops things in: the bookmarklet (feature 10) opens
 * /capture?url=&title=&selection=, and the installed app's share sheet (feature 7) lands on
 * /capture?shared=1 after the offline worker has parked what was shared.
 */
export const Route = createFileRoute("/capture")({
  validateSearch: z.object({
    url: z.string().optional(),
    title: z.string().optional(),
    selection: z.string().optional(),
    shared: z.coerce.string().optional(),
    ext: z.coerce.string().optional(),
  }),
  head: () => ({
    meta: [
      { title: "Capture · Second Brain" },
      { name: "description", content: "Save a page or something shared from another app." },
      { property: "og:title", content: "Capture · Second Brain" },
      { property: "og:description", content: "Save a page or something shared from another app." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: CapturePage,
});

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function SharedCapture() {
  const navigate = useNavigate();
  const [state, setState] = useState<"working" | "empty" | "failed">("working");
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      const payload = await takeShared();
      if (!payload) return setState("empty");
      let saved = 0;
      for (const file of payload.files) {
        const outcome = await captureFile(file, "share");
        if (outcome.kind !== "empty") saved += 1;
      }
      const text = sharedText(payload);
      if (text && (await captureText(text, "share", payload.title && payload.title !== text ? { title: payload.title } : {}))) {
        saved += 1;
      }
      if (saved === 0) return setState("empty");
      await navigate({ to: "/inbox", replace: true });
    })().catch(() => setState("failed"));
  }, [navigate]);

  if (state === "working") return <p className="text-body text-muted-foreground" role="status">Saving what you shared…</p>;
  return (
    <div className="rounded-lg border border-border bg-card">
      <EmptyState
        icon={Inbox}
        title={state === "empty" ? "Nothing arrived" : "That didn't save"}
        action={
          <Button asChild variant="outline">
            <Link to="/inbox">Open the Inbox</Link>
          </Button>
        }
      >
        {state === "empty"
          ? "There was nothing to save from that share. Sharing works from the installed app; try it once more."
          : "Something went wrong while saving. Nothing was lost on the other app's side; please share it again."}
      </EmptyState>
    </div>
  );
}

function BookmarkletCapture({ url, pageTitle, selection }: { url: string; pageTitle: string; selection: string }) {
  const [title, setTitle] = useState(pageTitle);
  const [notes, setNotes] = useState(selection);
  const [saved, setSaved] = useState<Item | null>(null);
  const [existing, setExisting] = useState<Item | null>(null);
  const [busy, setBusy] = useState(false);
  const valid = isHttpUrl(url);

  useEffect(() => {
    if (valid) void findUrlDuplicate(url).then(setExisting);
  }, [url, valid]);

  const save = async () => {
    setBusy(true);
    try {
      const item = await createItem({
        type: "link",
        title: title.trim() || url,
        content: notes.trim(),
        url,
        source: "bookmarklet",
        sourceMeta: { domain: domainOf(url) },
        status: "inbox",
        captured: true,
      });
      setSaved(item);
      // Opened as a small window by the bookmarklet: step out of the way once saved.
      if (window.opener) setTimeout(() => window.close(), 900);
    } finally {
      setBusy(false);
    }
  };

  if (!valid) {
    return (
      <div className="rounded-lg border border-border bg-card">
        <EmptyState icon={Inbox} title="No page to save">
          This screen is opened by the bookmarklet from Settings, or by sharing into the installed app.
        </EmptyState>
      </div>
    );
  }

  if (saved) {
    return (
      <div className="surface-card flex flex-col items-start gap-4" role="status">
        <p className="flex items-center gap-2 text-body-strong">
          <Check className="size-5 text-primary" aria-hidden />
          Saved to your Inbox
        </p>
        <p className="text-caption text-muted-foreground">You can close this window.</p>
        <Button asChild variant="outline">
          <Link to="/item/$id" params={{ id: saved.id }}>
            Open it
          </Link>
        </Button>
      </div>
    );
  }

  return (
    <form
      className="surface-card grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label className="flex flex-col gap-1.5">
        <span className="text-fine text-muted-foreground">Title</span>
        <input className="field" value={title} autoFocus onChange={(event) => setTitle(event.target.value)} />
      </label>
      <p className="break-all text-caption text-muted-foreground">{url}</p>
      <label className="flex flex-col gap-1.5">
        <span className="text-fine text-muted-foreground">Selected text and notes</span>
        <textarea
          className="field min-h-32 py-3"
          value={notes}
          placeholder="Optional"
          onChange={(event) => setNotes(event.target.value)}
        />
      </label>
      {existing ? (
        <p className="text-caption text-muted-foreground" role="status">
          Looks like you saved this on {formatDate(existing.createdAt)}.{" "}
          <Link to="/item/$id" params={{ id: existing.id }} className="text-primary underline underline-offset-2">
            Open the earlier one
          </Link>
        </p>
      ) : null}
      <div>
        <Button type="submit" disabled={busy}>
          {existing ? "Save anyway" : "Save to Inbox"}
        </Button>
      </div>
    </form>
  );
}

/** Opened by the browser extension when no app tab was open: the page arrives a moment later. */
function ExtensionCapture() {
  const [saved, setSaved] = useState<{ id: string; title: string } | null>(null);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { source?: string; type?: string; id?: string; title?: string } | null;
      if (event.source !== window || !data || data.source !== APP_SOURCE || data.type !== "saved" || !data.id) return;
      setSaved({ id: data.id, title: data.title ?? "" });
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  if (!saved) {
    return (
      <p className="text-body text-muted-foreground" role="status">
        Waiting for the page from your browser extension…
      </p>
    );
  }
  return (
    <div className="surface-card flex flex-col items-start gap-3" role="status">
      <p className="flex items-center gap-2 text-body-strong">
        <Check className="size-5 text-primary" aria-hidden />
        Saved to your Inbox
      </p>
      <p className="text-caption text-muted-foreground">{saved.title}</p>
      <Button asChild variant="outline">
        <Link to="/item/$id" params={{ id: saved.id }}>
          Open it
        </Link>
      </Button>
    </div>
  );
}

function CapturePage() {
  const { url, title, selection, shared, ext } = Route.useSearch();
  return (
    <div>
      <h1 className="text-title">Capture</h1>
      <div className="mt-4">
        {ext ? (
          <ExtensionCapture />
        ) : shared ? (
          <SharedCapture />
        ) : (
          <BookmarkletCapture url={url ?? ""} pageTitle={title ?? ""} selection={selection ?? ""} />
        )}
      </div>
    </div>
  );
}
