import { CountUp, SuccessMoment } from "@/components/success-moment";
import { successFeedback } from "@/lib/success";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { Flame, Layers, Newspaper, Plus, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { CardForm, CardList } from "@/components/item-flashcards";
import { OnThisDay } from "@/components/on-this-day";
import { DoneMark, TypingDots } from "@/components/thinking";
import { Button } from "@/components/ui/button";
import { dialogOpen, isTyping } from "@/hooks/use-hotkeys";
import { db, getSetting, type Flashcard } from "@/lib/db";
import { lastWeek, latestDigest, writeDigest } from "@/lib/digest";
import { currentStreak, dueCards, GRADE_LABELS, GRADES, gradeCard, intervalLabel, sm2, type Grade, type Streak } from "@/lib/flashcards";
import { formatDate } from "@/lib/format";
import { localDay } from "@/lib/items";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/review")({
  head: () => ({
    meta: [
      { title: "Review · Second Brain" },
      { name: "description", content: "Flashcards, what you saved on this day, and your weekly digest." },
      { property: "og:title", content: "Review · Second Brain" },
      { property: "og:description", content: "Flashcards, what you saved on this day, and your weekly digest." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ReviewPage,
});

function Stat({ label, value, icon }: { label: string; value: string; icon?: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-border bg-card px-3 py-2.5">
      <dt className="text-fine text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 flex items-center gap-1.5 text-tagline tabular-nums">
        {icon}
        {value}
      </dd>
    </div>
  );
}

function Session({ cards, onFinish }: { cards: Flashcard[]; onFinish: (reviewed: number) => void }) {
  const [queue, setQueue] = useState(cards);
  const [position, setPosition] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [reviewed, setReviewed] = useState(0);
  const card = queue[position];
  const item = useLiveQuery(() => (card?.itemId ? db.items.get(card.itemId) : undefined), [card?.itemId]);

  const grade = useCallback(
    (value: Grade) => {
      if (!card || !flipped) return;
      void gradeCard(card, value).then((next) => {
        const again = value === "again" ? [{ ...card, ...next }] : [];
        const total = queue.length + again.length;
        setQueue([...queue, ...again]);
        setReviewed(reviewed + 1);
        setFlipped(false);
        if (position + 1 >= total) onFinish(reviewed + 1);
        else setPosition(position + 1);
      });
    },
    [card, flipped, onFinish, position, queue, reviewed],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target) || dialogOpen()) return;
      if (!flipped && (event.key === " " || event.key === "Enter")) {
        event.preventDefault();
        setFlipped(true);
        return;
      }
      const picked = GRADES[Number(event.key) - 1];
      if (flipped && picked) {
        event.preventDefault();
        grade(picked);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [flipped, grade]);

  const now = useMemo(() => Date.now(), [card?.id, position]);
  if (!card) return null;
  const face = "surface-card flex min-h-52 flex-col items-center justify-center gap-3 px-5 py-8 text-center";

  return (
    <div>
      <div className="flex items-center gap-3">
        <div className="h-1 flex-1 overflow-hidden rounded-full bg-accent" role="progressbar" aria-label="Session progress" aria-valuemin={0} aria-valuemax={queue.length} aria-valuenow={position}>
          <div className="h-full origin-left rounded-full bg-primary transition-transform duration-500 ease-out" style={{ transform: `scaleX(${position / queue.length})` }} />
        </div>
        <p className="shrink-0 text-fine text-muted-foreground tabular-nums">
          {position + 1} of {queue.length}
        </p>
        <Button variant="ghost" size="sm" onClick={() => onFinish(reviewed)}>
          End
        </Button>
      </div>

      <div key={`${card.id}:${position}`} className="flip animate-rise mt-3" data-flipped={flipped}>
        <div className="flip-inner">
          <button
            type="button"
            className={cn(face, "cursor-pointer")}
            aria-hidden={flipped}
            tabIndex={flipped ? -1 : 0}
            onClick={() => setFlipped(true)}
          >
            <span className="text-fine text-muted-foreground">Question</span>
            <span className="max-w-prose break-words text-tagline whitespace-pre-wrap">{card.front}</span>
            <span className="text-fine text-muted-foreground">
              Tap, or press <kbd>Space</kbd>, to see the answer
            </span>
          </button>
          <div className={face} aria-hidden={!flipped} aria-live="polite">
            <span className="max-w-prose break-words text-caption text-muted-foreground whitespace-pre-wrap">{card.front}</span>
            <span className="max-w-prose break-words text-tagline whitespace-pre-wrap">{flipped ? card.back : ""}</span>
            {item && item.deletedAt === null ? (
              <Link to="/item/$id" params={{ id: item.id }} tabIndex={flipped ? 0 : -1} className="max-w-full truncate text-fine text-primary">
                From: {item.title || "Untitled"}
              </Link>
            ) : null}
          </div>
        </div>
      </div>

      {flipped ? (
        <div className="stagger mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="How well did you remember?">
          {GRADES.map((value, index) => (
            <button
              key={value}
              type="button"
              onClick={() => grade(value)}
              className={cn(
                "pressable flex min-h-12 flex-col items-center justify-center rounded-md border px-2 py-1.5",
                value === "good" ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground hover:border-primary",
              )}
            >
              <span className="text-caption-strong">
                {GRADE_LABELS[value]}
                <span className="sr-only">, key {index + 1}, comes back in</span>
              </span>
              <span className={cn("text-fine", value === "good" ? "text-primary-foreground" : "text-muted-foreground")}>
                {intervalLabel(sm2(card, value, now))}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="mt-3 flex justify-center">
          <Button onClick={() => setFlipped(true)}>Show answer</Button>
        </div>
      )}
      <p className="mt-2 hidden text-center text-fine text-muted-foreground md:block">
        <kbd>1</kbd> Again · <kbd>2</kbd> Hard · <kbd>3</kbd> Good · <kbd>4</kbd> Easy
      </p>
    </div>
  );
}

function Flashcards() {
  const due = useLiveQuery(() => dueCards(), []);
  const all = useLiveQuery(() => db.flashcards.toArray(), []);
  const today = localDay();
  const streak = useLiveQuery(() => getSetting<Streak | null>("reviewStreak", null), [today]);
  const [session, setSession] = useState<Flashcard[] | null>(null);
  const [finished, setFinished] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);

  const start = useCallback(() => {
    if (!due || due.length === 0) return;
    setFinished(null);
    setSession(due);
  }, [due]);

  useEffect(() => {
    if (session) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || event.metaKey || event.ctrlKey || isTyping(event.target) || dialogOpen()) return;
      if ((event.target as HTMLElement).closest("a, button")) return;
      event.preventDefault();
      start();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [session, start]);

  const days = currentStreak(streak ?? null, today);
  const loading = due === undefined || all === undefined;
  const upcoming = all && all.length > 0 ? Math.min(...all.map((card) => card.dueAt)) : null;

  return (
    <section aria-labelledby="flashcards-title">
      <div className="flex items-center justify-between gap-3">
        <h2 id="flashcards-title" className="text-tagline">
          Flashcards
        </h2>
        {!session ? (
          <Button variant="ghost" size="sm" aria-expanded={adding} onClick={() => setAdding(!adding)}>
            <Plus aria-hidden />
            New card
          </Button>
        ) : null}
      </div>

      {!session ? (
        <dl className="stagger mt-3 grid grid-cols-3 gap-2">
          <Stat label="Due now" value={loading ? "–" : String(due.length)} />
          <Stat
            label="Streak"
            value={`${days} ${days === 1 ? "day" : "days"}`}
            icon={<Flame className={cn("size-4", days > 0 ? "text-primary" : "text-muted-foreground")} aria-hidden />}
          />
          <Stat label="Cards" value={loading ? "–" : String(all.length)} />
        </dl>
      ) : null}

      {adding && !session ? (
        <div className="surface-card mt-3">
          <CardForm itemId="" autoFocus onDone={() => setAdding(false)} />
        </div>
      ) : null}

      <div className="mt-3">
        {loading ? (
          <div className="surface-card animate-breathe h-40" aria-busy="true" aria-label="Loading cards" />
        ) : session ? (
          <Session
            cards={session}
            onFinish={(reviewed) => {
              setSession(null);
              setFinished(reviewed);
              void successFeedback();
            }}
          />
        ) : finished !== null && finished > 0 ? (
          <div className="surface-card animate-rise flex flex-col items-center py-8 text-center" role="status">
            <DoneMark />
            <h3 className="mt-3 text-tagline">Session complete</h3>
            {[3, 7, 14, 30, 60, 100].includes(days) ? <div className="mt-2"><SuccessMoment label={`${days}-day streak!`} burst /></div> : null}
            <p className="mt-1 text-caption text-muted-foreground">
              <CountUp value={finished} delay={400} /> {finished === 1 ? "card" : "cards"} reviewed
              {days > 0 ? ` · ${days}-day streak` : ""}
              {due.length > 0 ? ` · ${due.length} still due` : ""}
            </p>
            {due.length > 0 ? (
              <Button className="mt-4" onClick={start}>
                <RotateCcw aria-hidden />
                Keep going
              </Button>
            ) : null}
          </div>
        ) : all.length === 0 ? (
          <div className="rounded-lg border border-border bg-card">
            <EmptyState icon={Layers} title="No flashcards yet">
              Open any note and choose "Make cards with AI", or write one yourself with New card.
              Cards come back just before you'd forget them.
            </EmptyState>
          </div>
        ) : due.length === 0 ? (
          <div className="surface-card animate-rise flex flex-col items-center py-8 text-center">
            <DoneMark />
            <h3 className="mt-3 text-tagline">All caught up</h3>
            <p className="mt-1 text-caption text-muted-foreground">
              {upcoming ? `The next card is due ${formatDate(upcoming)}.` : "Nothing is due."}
            </p>
          </div>
        ) : (
          <div className="surface-card animate-rise flex flex-col items-center py-8 text-center">
            <p className="text-display tabular-nums text-primary">{due.length}</p>
            <p className="mt-1 text-caption text-muted-foreground">
              {due.length === 1 ? "card is ready" : "cards are ready"} · about {Math.max(1, Math.round(due.length / 4))} min
            </p>
            <Button className="mt-4" onClick={start}>
              Start review
            </Button>
          </div>
        )}
      </div>

      {!session && all && all.length > 0 ? (
        <details className="mt-3">
          <summary className="inline-flex min-h-9 cursor-pointer items-center text-caption text-primary pointer-coarse:min-h-11">
            All cards ({all.length})
          </summary>
          <div className="mt-2">
            <CardList cards={all} />
          </div>
        </details>
      ) : null}
    </section>
  );
}

function Digest() {
  const latest = useLiveQuery(async () => (await latestDigest()) ?? null, []);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const write = async () => {
    setBusy(true);
    setNote(null);
    try {
      const result = await writeDigest(lastWeek(new Date()));
      setNote(
        !result
          ? "Nothing was saved last week, so there's nothing to digest."
          : result.usedAi
            ? "Last week's digest is ready."
            : "Last week's digest is ready. AI wasn't available, so the themes come from your tags.",
      );
    } catch {
      setNote("The digest couldn't be written just now. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="digest-title">
      <h2 id="digest-title" className="text-tagline">
        Weekly digest
      </h2>
      <div className="surface-card mt-3 grid items-center gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0">
          {latest === undefined ? (
            <p className="animate-breathe text-caption text-muted-foreground">Loading…</p>
          ) : latest ? (
            <>
              <Link to="/item/$id" params={{ id: latest.id }} className="flex items-center gap-2 text-body-strong text-primary">
                <Newspaper className="size-4 shrink-0" aria-hidden />
                <span className="min-w-0 truncate">{latest.title}</span>
              </Link>
              <p className="mt-1 text-caption text-muted-foreground">
                Written on the first open after each week ends. Find them all under the tag #digest.
              </p>
            </>
          ) : (
            <p className="text-caption text-muted-foreground">
              No digest yet. One is written by itself the first time you open the app after a week
              ends: themes, open tasks and notable links, saved as a note.
            </p>
          )}
          {note ? (
            <p className="mt-1 text-caption" role="status">
              {note}
            </p>
          ) : null}
        </div>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void write()}>
          {busy ? <TypingDots /> : null}
          {busy ? "Writing" : latest ? "Rewrite last week's" : "Write last week's now"}
        </Button>
      </div>
    </section>
  );
}

function ReviewPage() {
  return (
    <div className="flex flex-col gap-7">
      <div>
        <h1 className="text-title">Review</h1>
        <p className="mt-1 text-caption text-muted-foreground">
          A few minutes here keeps what you saved in your head, not just on your device.
        </p>
      </div>
      <Flashcards />
      <OnThisDay />
      <Digest />
    </div>
  );
}
