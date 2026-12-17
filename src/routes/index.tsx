import { Button } from "@/components/ui/button";
import { useUi } from "@/components/ui-state";
import { Mic, Paperclip, Plus } from "lucide-react";
import { CountUp } from "@/components/success-moment";
import { ListSkeleton } from "@/components/list-skeleton";
import { getSetting } from "@/lib/db";
import { currentStreak, type Streak } from "@/lib/flashcards";
import { localDay } from "@/lib/items";
import { lastWeek } from "@/lib/digest";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { BookOpen, ChevronRight, Inbox, Layers, ListTodo, MessageCircleQuestion, Sparkles, Waypoints } from "lucide-react";

import { CaptureBox } from "@/components/capture-box";
import { EmptyState } from "@/components/empty-state";
import { ItemCard } from "@/components/item-card";
import { MorningBrief } from "@/components/morning-brief";
import { OnThisDay } from "@/components/on-this-day";
import { DueReminders } from "@/components/remind-menu";
import { db } from "@/lib/db";
import { dueCards } from "@/lib/flashcards";
import { ensureTodayJournal } from "@/lib/items";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Home · Second Brain" },
      {
        name: "description",
        content: "Capture anything in one box and pick up where you left off.",
      },
      { property: "og:title", content: "Home · Second Brain" },
      {
        property: "og:description",
        content: "Capture anything in one box and pick up where you left off.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: HomePage,
});

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return "Still up";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function HomePage() {
  const navigate = useNavigate();
  const { setCaptureOpen } = useUi();

  const inboxCount = useLiveQuery(
    () =>
      db.items
        .where("status")
        .equals("inbox")
        .filter((item) => item.deletedAt === null)
        .count(),
    [],
  );

  const pinned = useLiveQuery(
    async () =>
      (
        await db.items
          .where("pinned")
          .equals(1)
          .filter((item) => item.deletedAt === null)
          .sortBy("updatedAt")
      ).reverse(),
    [],
  );

  // An untouched journal page is not "recent work", so it stays out of this list.
  const recent = useLiveQuery(
    () =>
      db.items
        .orderBy("updatedAt")
        .reverse()
        .filter(
          (item) =>
            item.deletedAt === null &&
            item.status !== "archived" &&
            !(item.type === "journal" && item.content.trim() === ""),
        )
        .limit(6)
        .toArray(),
    [],
  );

  const openTasks = useLiveQuery(() => db.tasks.where("done").equals(0).count(), []);

  const dueCount = useLiveQuery(async () => (await dueCards()).length, []);

  const openJournal = () =>
    void ensureTodayJournal().then((item) =>
      navigate({ to: "/item/$id", params: { id: item.id } }),
    );

  const savedWeek = useLiveQuery(() => db.items.where("capturedAt").aboveOrEqual(lastWeek(new Date()).end).filter(i => i.deletedAt === null && !(i.type === "journal" && !i.content.trim())).count(), []);
  const streak = useLiveQuery(() => getSetting<Streak | null>("reviewStreak", null), []);
  const streakDays = currentStreak(streak ?? null, localDay());
  const today = new Date().toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  return (
    <div className="flex flex-col gap-7">
      <section>
        <p className="truncate text-caption text-muted-foreground">{today}</p>
        <h1 className="mt-1 text-title">{greeting()}.</h1>
        <div className="mt-4">
          <CaptureBox large />
        </div>
      </section>

      <section aria-label="Quick actions" className="-mt-4 flex flex-wrap gap-1">
        <Button variant="ghost" size="sm" onClick={() => setCaptureOpen(true)}><Plus aria-hidden/>Note</Button>
        <Button variant="ghost" size="sm" onClick={() => { const button = document.querySelector<HTMLButtonElement>('button[aria-label="Record a voice memo"]'); button?.click(); }}><Mic aria-hidden/>Voice</Button>
        <Button variant="ghost" size="sm" onClick={() => document.querySelector<HTMLInputElement>('input[type="file"]')?.click()}><Paperclip aria-hidden/>File</Button>
        <Button asChild variant="ghost" size="sm"><Link to="/ask"><MessageCircleQuestion aria-hidden/>Ask</Link></Button>
      </section>
      <section aria-label="Your stats" className="flex flex-wrap gap-2">
        {[{ label: "saved this week", value: savedWeek ?? 0, to: "/library" as const }, { label: "day review streak", value: streakDays, to: "/review" as const }, { label: "cards due", value: dueCount ?? 0, to: "/review" as const }, { label: "in Inbox", value: inboxCount ?? 0, to: "/inbox" as const }].map(stat => <Link key={stat.label} to={stat.to} className="pressable inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-caption"><span className="text-caption-strong"><CountUp value={stat.value}/></span><span className="text-muted-foreground">{stat.label}</span></Link>)}
      </section>
      <MorningBrief />

      <DueReminders />

      <section className="stagger grid grid-cols-2 gap-2 lg:grid-cols-3" aria-label="Today">
        <Link to="/inbox" className="surface-card card-link flex items-center gap-3 px-3.5 py-3">
          <Inbox className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-body-strong">Inbox</h2>
            <p className="truncate text-caption text-muted-foreground">
              {inboxCount === undefined
                ? " "
                : inboxCount === 0
                  ? "All sorted. Nothing waiting."
                  : `${inboxCount} ${inboxCount === 1 ? "item" : "items"} to sort`}
            </p>
          </div>
          <ChevronRight className="hidden size-4 shrink-0 text-muted-foreground sm:block" aria-hidden />
        </Link>
        <button
          type="button"
          onClick={openJournal}
          className="surface-card card-link flex items-center gap-3 px-3.5 py-3 text-left"
        >
          <BookOpen className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-body-strong">Today's journal</h2>
            <p className="truncate text-caption text-muted-foreground">One page for today, ready to write.</p>
          </div>
          <ChevronRight className="hidden size-4 shrink-0 text-muted-foreground sm:block" aria-hidden />
        </button>
        <Link to="/tasks" className="surface-card card-link flex items-center gap-3 px-3.5 py-3">
          <ListTodo className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-body-strong">Tasks</h2>
            <p className="truncate text-caption text-muted-foreground">
              {openTasks === undefined
                ? " "
                : openTasks === 0
                  ? "Nothing open."
                  : `${openTasks} open ${openTasks === 1 ? "task" : "tasks"}`}
            </p>
          </div>
          <ChevronRight className="hidden size-4 shrink-0 text-muted-foreground sm:block" aria-hidden />
        </Link>
        <Link to="/review" className="surface-card card-link flex items-center gap-3 px-3.5 py-3">
          <Layers className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-body-strong">Review</h2>
            <p className="truncate text-caption text-muted-foreground">
              {dueCount === undefined
                ? " "
                : dueCount === 0
                  ? "No cards due."
                  : `${dueCount} ${dueCount === 1 ? "card" : "cards"} due`}
            </p>
          </div>
          <ChevronRight className="hidden size-4 shrink-0 text-muted-foreground sm:block" aria-hidden />
        </Link>
        <Link to="/ask" className="surface-card card-link flex items-center gap-3 px-3.5 py-3">
          <MessageCircleQuestion className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-body-strong">Ask</h2>
            <p className="truncate text-caption text-muted-foreground">Question your own notes.</p>
          </div>
          <ChevronRight className="hidden size-4 shrink-0 text-muted-foreground sm:block" aria-hidden />
        </Link>
        <Link to="/graph" className="surface-card card-link flex items-center gap-3 px-3.5 py-3">
          <Waypoints className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-body-strong">Graph</h2>
            <p className="truncate text-caption text-muted-foreground">See how your items connect.</p>
          </div>
          <ChevronRight className="hidden size-4 shrink-0 text-muted-foreground sm:block" aria-hidden />
        </Link>
      </section>

      {pinned && pinned.length > 0 ? (
        <section aria-labelledby="pinned-heading">
          <h2 id="pinned-heading" className="text-tagline">
            Pinned
          </h2>
          <div className="stagger mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {pinned.map((item) => (
              <ItemCard key={item.id} item={item} />
            ))}
          </div>
        </section>
      ) : null}

      <OnThisDay compact />

      <section aria-labelledby="recent-heading">
        <div className="flex items-baseline justify-between gap-4">
          <h2 id="recent-heading" className="text-tagline">
            Recent
          </h2>
          {recent && recent.length > 0 ? (
            <Link to="/library" className="text-caption text-primary">
              See everything
            </Link>
          ) : null}
        </div>
        {recent === undefined ? <ListSkeleton /> : recent.length === 0 ? (
          <div className="mt-4 rounded-lg border border-border bg-card">
            <EmptyState icon={Sparkles} title="A quiet, empty mind">
              Nothing here yet. Type or paste something into the box above and press Enter. It is
              saved on this device straight away.
            </EmptyState>
          </div>
        ) : (
          <div className="stagger mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {recent.map((item) => (
              <ItemCard key={item.id} item={item} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
