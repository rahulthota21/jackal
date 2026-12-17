import { createFileRoute, Link } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { ArrowUp, CalendarRange, Check, FilePlus2, ListChecks, MessageCircleQuestion, Mic, RefreshCw, Search, X } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { Fragment, useEffect, useRef, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { Thinking } from "@/components/thinking";
import { Button } from "@/components/ui/button";
import { NoProviderError, transcribe } from "@/lib/ai/chat";
import { ask, askTurns, clearAsk, saveAnswerAsNote, type Turn } from "@/lib/ask";
import { db } from "@/lib/db";
import { FACT_KIND_LABELS } from "@/lib/facts";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/format";
import { TYPE_META } from "@/lib/item-meta";
import type { Passage } from "@/lib/retrieve";
import { queryTerms } from "@/lib/search";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/ask")({
  // `item` limits the search to one item ("Ask about this item").
  validateSearch: z.object({ item: z.string().optional() }),
  head: () => ({
    meta: [
      { title: "Ask · Second Brain" },
      { name: "description", content: "Ask a question and get an answer that cites your own saved items." },
      { property: "og:title", content: "Ask · Second Brain" },
      { property: "og:description", content: "Ask a question and get an answer that cites your own saved items." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AskPage,
});

function CitationLink({ passage }: { passage: Passage }) {
  return (
    <Link
      to="/item/$id"
      params={{ id: passage.itemId }}
      search={{ cite: passage.position }}
      title={passage.title}
      aria-label={`Source ${passage.n}: ${passage.title}`}
      className="mx-0.5 inline-flex min-w-6 items-center justify-center rounded-full border border-border bg-card px-1.5 align-baseline text-fine font-semibold leading-5 text-primary"
    >
      {passage.n}
    </Link>
  );
}

/** The answer with [1], [2] turned into links to the exact passage (feature 27). */
function AnswerText({ text, passages, streaming }: { text: string; passages: Passage[]; streaming: boolean }) {
  const parts = text.split(/(\[\d+(?:\s*,\s*\d+)*\])/g);
  return (
    <p className="whitespace-pre-wrap text-body">
      {parts.map((part, i) => {
        if (!/^\[\d/.test(part)) return <Fragment key={i}>{part}</Fragment>;
        const numbers = part.slice(1, -1).split(",").map((n) => Number(n.trim()));
        return (
          <Fragment key={i}>
            {numbers.map((n) => {
              const passage = passages.find((p) => p.n === n);
              return passage ? <CitationLink key={n} passage={passage} /> : <Fragment key={n}>[{n}]</Fragment>;
            })}
          </Fragment>
        );
      })}
      {streaming ? <span className="caret" aria-hidden /> : null}
    </p>
  );
}

function Highlighted({ text, terms }: { text: string; terms: string[] }) {
  if (terms.length === 0) return <>{text}</>;
  const escaped = terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  // Whole words only, so "car" does not light up inside "care".
  const parts = text.split(new RegExp(`(?<![\\p{L}\\p{N}])(${escaped.join("|")})(?![\\p{L}\\p{N}])`, "giu"));
  return (
    <>
      {parts.map((part, i) =>
        terms.includes(part.toLowerCase()) ? (
          <mark key={i} className="rounded-xs bg-primary/15 px-0.5 text-foreground">
            {part}
          </mark>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}

function excerpt(text: string, terms: string[], max = 320): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const lower = flat.toLowerCase();
  const first = terms.map((term) => lower.indexOf(term)).filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? 0;
  const start = Math.max(0, first - 80);
  return `${start > 0 ? "…" : ""}${flat.slice(start, start + max).trim()}${start + max < flat.length ? "…" : ""}`;
}

function Sources({ turn, expanded }: { turn: Turn; expanded: boolean }) {
  const terms = queryTerms(turn.question);
  return (
    <ol className="stagger overflow-hidden rounded-lg border border-border bg-card" aria-label="Sources">
      {turn.passages.map((passage, index) => {
        const Icon = TYPE_META[passage.type].icon;
        return (
          <li key={`${passage.itemId}:${passage.position}`} className={index > 0 ? "border-t border-border" : undefined}>
            <Link
              to="/item/$id"
              params={{ id: passage.itemId }}
              search={{ cite: passage.position }}
              className="grid grid-cols-[auto_minmax(0,1fr)] gap-3 px-4 py-3 hover:bg-accent"
            >
              <span className="text-caption-strong leading-6 text-primary">{passage.n}</span>
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-caption-strong leading-6">
                  <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="truncate">{passage.title}</span>
                  <span className="shrink-0 text-fine font-normal text-muted-foreground">
                    {formatDate(passage.capturedAt)}
                  </span>
                </span>
                {expanded ? (
                  <span className="mt-1 block break-words text-caption text-muted-foreground">
                    <Highlighted text={excerpt(passage.text, terms)} terms={terms} />
                  </span>
                ) : null}
              </span>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}

/** The facts a counting or listing question was answered from, grouped by kind. */
function FactList({ turn, open }: { turn: Turn; open: boolean }) {
  if (turn.facts.length === 0) return null;
  const kinds = [...new Set(turn.facts.map((fact) => fact.kind))];
  return (
    <details className="surface-card" open={open}>
      <summary className="flex min-h-9 cursor-pointer items-center gap-2 text-caption-strong pointer-coarse:min-h-11">
        <ListChecks className="size-4 text-muted-foreground" aria-hidden />
        {turn.facts.length} {turn.facts.length === 1 ? "fact" : "facts"} from all your notes
      </summary>
      <div className="mt-2 grid gap-3">
        {kinds.map((kind) => (
          <div key={kind}>
            <h3 className="text-fine text-muted-foreground">{FACT_KIND_LABELS[kind]}</h3>
            <ul className="mt-1 grid gap-1">
              {turn.facts
                .filter((fact) => fact.kind === kind)
                .map((fact) => (
                  <li key={`${fact.kind}:${fact.value}`} className="text-caption">
                    <span className="text-caption-strong">{fact.value}</span>
                    {fact.detail ? <span className="text-muted-foreground"> · {fact.detail}</span> : null}
                    <span className="text-muted-foreground">
                      {" "}
                      · {fact.itemIds.length} {fact.itemIds.length === 1 ? "note" : "notes"}
                    </span>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
    </details>
  );
}

function SaveAnswer({ turn }: { turn: Turn }) {
  if (turn.savedAs) {
    return (
      <Link to="/item/$id" params={{ id: turn.savedAs }} className="inline-flex items-center gap-1.5 py-1 text-caption text-primary underline underline-offset-2">
        <Check className="size-4" aria-hidden />
        Saved as a note · Open
      </Link>
    );
  }
  return (
    <Button
      variant="link"
      size="sm"
      className="min-h-0 px-0 py-1"
      onClick={() =>
        void saveAnswerAsNote(turn.id).then((item) => {
          if (item) toast("Answer saved as a note", { description: "Its sources are kept as links to your items." });
        })
      }
    >
      <FilePlus2 aria-hidden />
      Save answer as note
    </Button>
  );
}

const SEARCH_ONLY_TEXT: Record<NonNullable<Turn["searchOnlyReason"]>, string> = {
  "no-provider": "No AI provider is set up yet, so here are the most relevant passages from your notes.",
  offline: "You're offline, so here are the most relevant passages from your notes.",
  unavailable: "AI isn't available right now, so here are the most relevant passages from your notes.",
};

function TurnView({ turn }: { turn: Turn }) {
  const busy = turn.status === "thinking";
  return (
    <article aria-label={`Question: ${turn.question}`}>
      <div className="flex justify-end">
        <p className="animate-rise max-w-[85%] rounded-3xl rounded-br-sm bg-primary px-4 py-2 text-body whitespace-pre-wrap text-primary-foreground">
          {turn.question}
        </p>
      </div>
      {turn.standalone ? (
        <p className="mt-1 text-right text-fine text-muted-foreground" data-testid="standalone">
          Understood as: {turn.standalone}
        </p>
      ) : null}

      <div className="mt-3 flex flex-col gap-3">
        {turn.rangeLabel ? (
          <p className="flex items-center gap-1.5 text-caption text-muted-foreground">
            <CalendarRange className="size-4" aria-hidden />
            Looking only at items from {turn.rangeLabel}
          </p>
        ) : null}

        {busy ? (
          <Thinking />
        ) : null}

        {turn.status === "empty" ? (
          <p className="text-body">
            Nothing in your notes matches that{turn.rangeLabel ? ` for ${turn.rangeLabel}` : ""}.
            Try different words, or save something about it first.
          </p>
        ) : null}

        {turn.status === "failed" ? (
          <p className="text-body text-muted-foreground">
            No AI provider could answer just now. Your notes are safe.
          </p>
        ) : null}

        {turn.status === "search-only" && turn.searchOnlyReason ? (
          <>
            <p className="flex items-start gap-2 text-caption">
              <Search className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span>
                <span className="text-caption-strong">Search-only mode.</span>{" "}
                {SEARCH_ONLY_TEXT[turn.searchOnlyReason]}{" "}
                {turn.searchOnlyReason === "no-provider" ? (
                  <Link to="/settings" hash="ai" className="text-primary underline underline-offset-2">
                    Add a provider
                  </Link>
                ) : null}
              </span>
            </p>
            <FactList turn={turn} open />
            <Sources turn={turn} expanded />
          </>
        ) : null}

        {(turn.status === "streaming" || turn.status === "done") && (
          <>
            <div className={cn("surface-card animate-rise", turn.status === "streaming" && "stream-shimmer")} aria-live={turn.status === "streaming" ? "off" : "polite"}>
              <AnswerText text={turn.answer} passages={turn.passages} streaming={turn.status === "streaming"} />
              {turn.truncated ? (
                <p className="mt-3 text-caption text-muted-foreground">
                  The answer was cut off before it finished.
                </p>
              ) : null}
            </div>
            {turn.status === "done" ? (
              <>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-muted-foreground">
                  {turn.cachedAt ? (
                    <span>
                      Answered on {formatDate(turn.cachedAt)}
                      {turn.stale ? " · may be out of date, you've added items since" : ""}
                    </span>
                  ) : turn.providerName ? (
                    <span>Answered by {turn.providerName}</span>
                  ) : null}
                  <Button
                    variant="link"
                    size="sm"
                    className="min-h-0 px-0 py-1"
                    onClick={() => void ask(turn.question, { refresh: true, turnId: turn.id, ...(turn.scope ? { itemId: turn.scope.id } : {}) })}
                  >
                    <RefreshCw aria-hidden />
                    Refresh
                  </Button>
                  <SaveAnswer turn={turn} />
                </div>
                <FactList turn={turn} open={false} />
                <Sources turn={turn} expanded={false} />
              </>
            ) : null}
          </>
        )}
      </div>
    </article>
  );
}

/** Hold to talk (feature 10): records while held, then puts the words in the box to edit. */
function VoiceButton({ onText, disabled }: { onText: (text: string) => void; disabled: boolean }) {
  const [state, setState] = useState<"idle" | "recording" | "transcribing">("idle");
  const recorder = useRef<MediaRecorder | null>(null);
  const wanted = useRef(false);

  const start = async () => {
    if (state !== "idle" || disabled) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      toast("Recording isn't available here", { description: "This browser can't record audio." });
      return;
    }
    wanted.current = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      rec.onstop = () => {
        for (const track of stream.getTracks()) track.stop();
        recorder.current = null;
        const type = (rec.mimeType || "audio/webm").split(";")[0] ?? "audio/webm";
        const blob = new Blob(chunks, { type });
        if (blob.size < 800) {
          setState("idle");
          toast("That was too short", { description: "Hold the button while you speak, then let go." });
          return;
        }
        setState("transcribing");
        const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
        void transcribe(blob, `question.${ext}`)
          .then((text) => {
            if (text) onText(text);
            else toast("No words were heard", { description: "Try again a little closer to the microphone." });
          })
          .catch((error: unknown) => {
            const missing = error instanceof NoProviderError && error.reason === "none-configured";
            toast(missing ? "Voice needs a Groq key" : "That couldn't be transcribed", {
              description: missing
                ? "Speech is turned into text by Groq. Add a Groq provider in Settings → AI providers."
                : navigator.onLine
                  ? "Groq didn't answer just now. You can type the question instead."
                  : "You're offline. You can type the question instead.",
            });
          })
          .finally(() => setState("idle"));
      };
      recorder.current = rec;
      rec.start();
      setState("recording");
      // Let go before the microphone was ready.
      if (!wanted.current) rec.stop();
    } catch {
      wanted.current = false;
      toast("The microphone wasn't available", { description: "Allow microphone access for this site, then try again." });
    }
  };

  const stop = () => {
    wanted.current = false;
    if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop();
  };
  useEffect(() => stop, []);

  return (
    <button
      type="button"
      aria-label={state === "recording" ? "Recording. Let go to finish" : state === "transcribing" ? "Turning your words into text" : "Hold to ask by voice"}
      aria-pressed={state === "recording"}
      disabled={disabled || state === "transcribing"}
      onPointerDown={(event) => {
        event.preventDefault();
        void start();
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onKeyDown={(event) => {
        if ((event.key === " " || event.key === "Enter") && !event.repeat) {
          event.preventDefault();
          void start();
        }
      }}
      onKeyUp={(event) => {
        if (event.key === " " || event.key === "Enter") stop();
      }}
      onContextMenu={(event) => event.preventDefault()}
      className={cn(
        "pressable absolute bottom-1.5 left-1.5 inline-flex size-9 touch-none items-center justify-center rounded-full text-muted-foreground select-none disabled:opacity-40",
        state === "recording" && "animate-ring bg-primary text-primary-foreground",
        state === "transcribing" && "animate-breathe",
      )}
    >
      <Mic className="size-[18px]" aria-hidden />
    </button>
  );
}

function AskPage() {
  const turns = useStore(askTurns);
  const { item: scopeId } = Route.useSearch();
  const navigate = Route.useNavigate();
  const scopeItem = useLiveQuery(async () => (scopeId ? ((await db.items.get(scopeId)) ?? null) : null), [scopeId]);
  const [value, setValue] = useState("");
  const [voiceNote, setVoiceNote] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const last = turns[turns.length - 1];
  const working = last?.status === "thinking" || last?.status === "streaming";

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [turns.length, last?.status, last?.answer.length]);

  const submit = () => {
    const question = value.trim();
    if (!question || working) return;
    setValue("");
    setVoiceNote(false);
    void ask(question, scopeItem && scopeItem.deletedAt === null ? { itemId: scopeItem.id } : {});
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-title">Ask</h1>
          <p className="mt-1 text-caption text-muted-foreground">
            Answers come only from what you've saved, with links to the exact passage.
          </p>
        </div>
        {turns.length > 0 ? (
          <Button variant="ghost" size="sm" onClick={clearAsk}>
            Clear
          </Button>
        ) : null}
      </div>

      {turns.length === 0 ? (
        <div className="rounded-lg border border-border bg-card">
          {scopeItem ? (
            <EmptyState icon={MessageCircleQuestion} title="Ask about this item">
              Questions are answered only from “{scopeItem.title || "Untitled"}”. Try “What are the main points?” or ask about a detail.
            </EmptyState>
          ) : (
            <EmptyState icon={MessageCircleQuestion} title="Ask your brain anything">
              Try “What did I save about sourdough?”, “How many projects am I working on?” or “What was I reading last March?”. You can follow up
              with “and the second one?”.
            </EmptyState>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {turns.map((turn) => (
            <TurnView key={turn.id} turn={turn} />
          ))}
        </div>
      )}

      <form
        className="sticky bottom-20 md:bottom-6"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {scopeItem ? (
          <p className="mb-1.5 flex items-center gap-1 text-caption" data-testid="ask-scope">
            <span className="frosted inline-flex min-w-0 items-center gap-1 rounded-full border border-border py-0.5 pr-0.5 pl-3">
              <span className="min-w-0 truncate">
                Asking about: <Link to="/item/$id" params={{ id: scopeItem.id }} className="text-primary underline underline-offset-2">{scopeItem.title || "Untitled"}</Link>
              </span>
              <button
                type="button"
                aria-label="Ask about everything instead"
                className="pressable inline-flex size-8 shrink-0 items-center justify-center rounded-full pointer-coarse:size-11"
                onClick={() => void navigate({ to: ".", search: {}, replace: true })}
              >
                <X className="size-4" aria-hidden />
              </button>
            </span>
          </p>
        ) : null}
        {voiceNote ? (
          <p className="mb-1.5 pl-4 text-fine text-muted-foreground" role="status">
            That's what was heard. Fix anything that's off, then press Enter.
          </p>
        ) : null}
        <div className="relative">
          <VoiceButton
            disabled={working}
            onText={(text) => {
              setValue((current) => (current.trim() ? `${current.trimEnd()} ${text}` : text));
              setVoiceNote(true);
              inputRef.current?.focus();
            }}
          />
          <textarea
            ref={inputRef}
            value={value}
            rows={1}
            aria-label="Your question"
            placeholder="Ask a question…"
            className="field-pill block max-h-40 min-h-12 w-full resize-none py-[11px] pr-14 pl-12"
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                submit();
              }
            }}
          />
          <button
            type="submit"
            aria-label="Ask"
            disabled={!value.trim() || working}
            className="pressable absolute right-1.5 bottom-1.5 inline-flex size-9 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-30"
          >
            <ArrowUp className="size-[18px]" aria-hidden />
          </button>
        </div>
      </form>
      <div ref={endRef} />
    </div>
  );
}
