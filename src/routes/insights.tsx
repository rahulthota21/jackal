import { createFileRoute, Link } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { BarChart3 } from "lucide-react";
import { useMemo } from "react";

import { EmptyState } from "@/components/empty-state";
import { db } from "@/lib/db";
import { computeInsights, latestRecap } from "@/lib/insights";
import { TYPE_META } from "@/lib/item-meta";

export const Route = createFileRoute("/insights")({
  head: () => ({
    meta: [
      { title: "Insights · Second Brain" },
      { name: "description", content: "A year of captures at a glance: heatmap, types, top tags and your busiest days." },
      { property: "og:title", content: "Insights · Second Brain" },
      { property: "og:description", content: "A year of captures at a glance: heatmap, types, top tags and your busiest days." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: InsightsPage,
});

// The one accent at five strengths.
const LEVELS = ["bg-accent", "bg-primary/25", "bg-primary/50", "bg-primary/75", "bg-primary"];

function Bars({ rows, label }: { rows: { key: string; name: React.ReactNode; count: number }[]; label: string }) {
  const max = Math.max(1, ...rows.map((row) => row.count));
  return (
    <ul className="grid gap-2" aria-label={label}>
      {rows.map((row) => (
        <li key={row.key} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_auto] items-center gap-3 text-caption">
          <span className="truncate">{row.name}</span>
          <span className="h-2 overflow-hidden rounded-full bg-accent" aria-hidden>
            <span className="block h-full origin-left rounded-full bg-primary" style={{ width: `${(row.count / max) * 100}%` }} />
          </span>
          <span className="text-muted-foreground tabular-nums">{row.count}</span>
        </li>
      ))}
    </ul>
  );
}

function InsightsPage() {
  const items = useLiveQuery(() => db.items.toArray(), []);
  const recap = useLiveQuery(() => latestRecap(), []);
  const insights = useMemo(() => (items ? computeInsights(items) : null), [items]);

  if (!insights) return null;
  const months: { index: number; label: string }[] = [];
  insights.weeks.forEach((week, index) => {
    const first = week.find((day) => day !== null);
    if (!first) return;
    const date = new Date(`${first.day}T12:00:00`);
    const label = date.toLocaleDateString(undefined, { month: "short" });
    if (months[months.length - 1]?.label !== label && (date.getDate() <= 7 || index === 0)) months.push({ index, label });
  });
  const fmt = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });

  return (
    <div>
      <h1 className="text-title">Insights</h1>
      <p className="mt-1 text-caption text-muted-foreground">Counted on this device from what you've saved. Nothing is sent anywhere.</p>

      {insights.total === 0 ? (
        <div className="mt-4 rounded-lg border border-border bg-card">
          <EmptyState icon={BarChart3} title="Nothing to count yet">
            Save a few things and this page fills in: a year of captures as a heatmap, your types, top tags and busiest days.
          </EmptyState>
        </div>
      ) : (
        <div className="mt-4 flex flex-col gap-3">
          <section className="surface-card" aria-labelledby="heat-heading">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h2 id="heat-heading" className="text-tagline">
                Last 12 months
              </h2>
              <p className="text-caption text-muted-foreground tabular-nums">
                {insights.activeDays} active {insights.activeDays === 1 ? "day" : "days"} · longest run {insights.longestStreak}{" "}
                {insights.longestStreak === 1 ? "day" : "days"}
              </p>
            </div>
            <div className="mt-3 overflow-x-auto pb-1">
              <div className="inline-block min-w-max">
                <div className="relative h-4 text-fine text-muted-foreground" aria-hidden>
                  {months.map((month) => (
                    <span key={`${month.index}-${month.label}`} className="absolute" style={{ left: month.index * 14 }}>
                      {month.label}
                    </span>
                  ))}
                </div>
                <div className="flex gap-[3px]" role="img" aria-label={`Capture heatmap: ${insights.activeDays} active days in the last 12 months`} data-testid="heatmap">
                  {insights.weeks.map((week, index) => (
                    <div key={index} className="flex flex-col gap-[3px]">
                      {week.map((day, d) =>
                        day ? (
                          <span
                            key={day.day}
                            className={`size-[11px] rounded-[3px] ${LEVELS[day.level] ?? LEVELS[0]}`}
                            data-level={day.level}
                            title={`${fmt(day.day)}: ${day.count} ${day.count === 1 ? "capture" : "captures"}`}
                          />
                        ) : (
                          <span key={d} className="size-[11px]" />
                        ),
                      )}
                    </div>
                  ))}
                </div>
                <p className="mt-2 flex items-center gap-1 text-fine text-muted-foreground">
                  Less
                  {LEVELS.map((level) => (
                    <span key={level} className={`size-[11px] rounded-[3px] ${level}`} aria-hidden />
                  ))}
                  More
                </p>
              </div>
            </div>
          </section>

          <div className="grid gap-3 md:grid-cols-2">
            <section className="surface-card" aria-labelledby="types-heading">
              <h2 id="types-heading" className="text-tagline">
                By type
              </h2>
              <div className="mt-3">
                <Bars
                  label="Items by type"
                  rows={insights.byType.map((row) => {
                    const Icon = TYPE_META[row.type].icon;
                    return {
                      key: row.type,
                      count: row.count,
                      name: (
                        <Link to="/library" search={{ type: row.type, status: "all" }} className="inline-flex items-center gap-1.5 underline-offset-2 hover:underline">
                          <Icon className="size-3.5 text-muted-foreground" aria-hidden />
                          {TYPE_META[row.type].label}
                        </Link>
                      ),
                    };
                  })}
                />
              </div>
            </section>
            <section className="surface-card" aria-labelledby="tags-heading">
              <h2 id="tags-heading" className="text-tagline">
                Top tags
              </h2>
              <div className="mt-3">
                {insights.topTags.length === 0 ? (
                  <p className="text-caption text-muted-foreground">No tags yet. Add some on any item, or let AI tag new captures.</p>
                ) : (
                  <Bars
                    label="Top tags"
                    rows={insights.topTags.map((row) => ({
                      key: row.tag,
                      count: row.count,
                      name: (
                        <Link to="/library" search={{ tag: row.tag }} className="underline-offset-2 hover:underline">
                          #{row.tag}
                        </Link>
                      ),
                    }))}
                  />
                )}
              </div>
            </section>
            <section className="surface-card" aria-labelledby="weekdays-heading">
              <h2 id="weekdays-heading" className="text-tagline">
                Busiest days of the week
              </h2>
              <div className="mt-3">
                <Bars label="Captures by weekday" rows={insights.weekdays.map((row) => ({ key: row.label, name: row.label, count: row.count }))} />
              </div>
            </section>
            <section className="surface-card" aria-labelledby="busiest-heading">
              <h2 id="busiest-heading" className="text-tagline">
                Busiest days this year
              </h2>
              <ol className="mt-3 grid gap-2">
                {insights.busiest.map((row) => (
                  <li key={row.day} className="flex items-baseline justify-between gap-3 text-caption">
                    <Link to="/library" search={{ from: row.day, to: row.day, status: "all" }} className="underline-offset-2 hover:underline">
                      {fmt(row.day)}
                    </Link>
                    <span className="text-muted-foreground tabular-nums">
                      {row.count} {row.count === 1 ? "capture" : "captures"}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          </div>

          <section className="surface-card" aria-labelledby="recap-heading">
            <h2 id="recap-heading" className="text-tagline">
              Monthly recap
            </h2>
            {recap ? (
              <p className="mt-2 text-body">
                <Link to="/item/$id" params={{ id: recap.id }} className="text-primary underline underline-offset-2">
                  {recap.title}
                </Link>
              </p>
            ) : (
              <p className="mt-2 text-caption text-muted-foreground">
                A recap note is written the first time you open the app in a new month, for the month that just ended. None yet.
              </p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
