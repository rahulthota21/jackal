import { Link } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { Sunrise, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { BRIEF_DISMISSED, BRIEF_TIME, briefIsEmpty, buildBrief, dismissBrief } from "@/lib/brief";
import { db, getSetting, setSetting } from "@/lib/db";
import { localDay } from "@/lib/items";
import { askNotifications, notificationsState } from "@/lib/reminders";

/** The morning brief (feature 9): shown on Home on the first open of the day, until dismissed. */
export function MorningBrief() {
  const today = localDay();
  const dismissed = useLiveQuery(() => getSetting<string | null>(BRIEF_DISMISSED, null), []);
  const brief = useLiveQuery(async () => {
    await Promise.all([db.items.count(), db.tasks.count(), db.reminders.count()]);
    return buildBrief();
  }, [today]);
  if (dismissed === undefined || dismissed === today || !brief || briefIsEmpty(brief)) return null;
  const memory = brief.memories[0];
  const row = "flex min-h-9 items-center justify-between gap-3 border-t border-border py-1.5 text-body first:border-t-0 pointer-coarse:min-h-11";
  return (
    <section className="surface-card animate-rise" aria-labelledby="brief-heading">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <h2 id="brief-heading" className="flex items-center gap-2 text-tagline">
          <Sunrise className="size-5 text-primary" strokeWidth={1.75} aria-hidden />
          Your morning brief
        </h2>
        <Button variant="ghost" size="icon" aria-label="Dismiss the morning brief for today" onClick={() => void dismissBrief()}>
          <X aria-hidden />
        </Button>
      </div>
      <ul className="mt-1">
        {brief.reminders.length > 0 ? (
          <li className={row}>
            <span>
              {brief.reminders.length} {brief.reminders.length === 1 ? "reminder is due" : "reminders are due"}
              <span className="text-muted-foreground"> · {brief.reminders[0]?.item.title || "Untitled"}</span>
            </span>
            {brief.reminders[0] ? (
              <Link to="/item/$id" params={{ id: brief.reminders[0].item.id }} className="shrink-0 text-caption text-primary underline underline-offset-2">
                Open
              </Link>
            ) : null}
          </li>
        ) : null}
        {brief.cardsDue > 0 ? (
          <li className={row}>
            <span>
              {brief.cardsDue} {brief.cardsDue === 1 ? "card" : "cards"} due for review
            </span>
            <Link to="/review" className="shrink-0 text-caption text-primary underline underline-offset-2">
              Review
            </Link>
          </li>
        ) : null}
        {brief.openTasks > 0 ? (
          <li className={row}>
            <span>
              {brief.openTasks} open {brief.openTasks === 1 ? "task" : "tasks"}
            </span>
            <Link to="/tasks" className="shrink-0 text-caption text-primary underline underline-offset-2">
              Tasks
            </Link>
          </li>
        ) : null}
        {brief.yesterday.length > 0 ? (
          <li className={row}>
            <span className="min-w-0 truncate">
              Yesterday you saved {brief.yesterday.length} {brief.yesterday.length === 1 ? "item" : "items"}
              <span className="text-muted-foreground"> · {brief.yesterday.slice(0, 2).map((item) => item.title || "Untitled").join(", ")}</span>
            </span>
            <Link
              to="/library"
              search={{ from: localDay(new Date(Date.now() - 86_400_000)), to: localDay(new Date(Date.now() - 86_400_000)), status: "all" }}
              className="shrink-0 text-caption text-primary underline underline-offset-2"
            >
              See them
            </Link>
          </li>
        ) : null}
        {memory && memory.items[0] ? (
          <li className={row}>
            <span className="min-w-0 truncate">
              On this day, {memory.label}
              <span className="text-muted-foreground"> · {memory.items[0].title || "Untitled"}</span>
            </span>
            <Link to="/item/$id" params={{ id: memory.items[0].id }} className="shrink-0 text-caption text-primary underline underline-offset-2">
              Open
            </Link>
          </li>
        ) : null}
      </ul>
    </section>
  );
}

/** Settings: an optional notification for the brief at a chosen time. */
export function BriefSettings() {
  const time = useLiveQuery(() => getSetting<string | null>(BRIEF_TIME, null), []);
  const state = notificationsState();
  const on = !!time;
  return (
    <div className="grid gap-3">
      <label className="flex min-h-9 cursor-pointer items-center gap-3 text-body pointer-coarse:min-h-11">
        <input
          type="checkbox"
          role="switch"
          className="size-[18px] shrink-0 accent-primary"
          checked={on}
          disabled={state === "unsupported"}
          onChange={(event) => {
            if (!event.target.checked) return void setSetting(BRIEF_TIME, null);
            // Saved first: the permission question can take a while, or never be answered.
            void setSetting(BRIEF_TIME, "08:00").then(() => askNotifications());
          }}
        />
        Notify me about the brief
      </label>
      {on ? (
        <label className="flex max-w-40 flex-col gap-1.5">
          <span className="text-fine text-muted-foreground">Time</span>
          <input type="time" className="field" value={time ?? "08:00"} onChange={(event) => void setSetting(BRIEF_TIME, event.target.value || "08:00")} />
        </label>
      ) : null}
      <p className="text-caption text-muted-foreground">
        This only works while Second Brain is open in a tab, or installed and running: with no server, nothing can wake a closed app. If it's closed
        at that time, the brief is waiting on Home when you open it.
        {state === "denied" ? " Notifications are blocked for this site in your browser settings, so the brief will show as a message inside the app instead." : ""}
        {state === "unsupported" ? " This browser doesn't support notifications." : ""}
      </p>
    </div>
  );
}
