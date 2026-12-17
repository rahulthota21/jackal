import * as chrono from "chrono-node";

/*
 * Time-aware questions (feature 25): find a date or period in the question
 * ("last March", "in 2025", "yesterday") so retrieval only looks at items captured then.
 */

export interface TimeRange {
  from: number;
  to: number;
  label: string;
}

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

const day = (y: number, m: number, d: number) => new Date(y, m, d);
const endOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);

function range(from: Date, to: Date, label: string): TimeRange {
  return { from: from.getTime(), to: endOfDay(to).getTime(), label };
}

function monthRange(year: number, month: number): TimeRange {
  const label = day(year, month, 1).toLocaleDateString("en", { month: "long", year: "numeric" });
  return range(day(year, month, 1), day(year, month + 1, 0), label);
}

function yearRange(year: number): TimeRange {
  return range(day(year, 0, 1), day(year, 11, 31), String(year));
}

function dayRange(date: Date, label?: string): TimeRange {
  const text =
    label ?? date.toLocaleDateString("en", { day: "numeric", month: "long", year: "numeric" });
  return range(date, date, text);
}

/** Monday of the week containing `date`. */
function weekStart(date: Date): Date {
  const offset = (date.getDay() + 6) % 7;
  return day(date.getFullYear(), date.getMonth(), date.getDate() - offset);
}

// Words chrono reads as dates but that are usually ordinary English.
const AMBIGUOUS = new Set(["may", "march", "sat", "sun", "mon", "wed", "fri", "second", "now"]);
const DATE_LEAD = /\b(in|on|last|during|since|from|of|this|until|before|after)\s+$/i;

export function parseTimeRange(text: string, now = new Date()): TimeRange | null {
  const lower = text.toLowerCase();
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();

  if (/\btoday\b/.test(lower)) return dayRange(day(y, m, d), "today");
  if (/\byesterday\b/.test(lower)) return dayRange(day(y, m, d - 1), "yesterday");
  if (/\bthis week\b/.test(lower)) return range(weekStart(now), now, "this week");
  if (/\blast week\b/.test(lower)) {
    const start = weekStart(day(y, m, d - 7));
    return range(start, day(start.getFullYear(), start.getMonth(), start.getDate() + 6), "last week");
  }
  if (/\bthis month\b/.test(lower)) return { ...monthRange(y, m), label: "this month" };
  if (/\blast month\b/.test(lower)) {
    const prev = day(y, m - 1, 1);
    return { ...monthRange(prev.getFullYear(), prev.getMonth()), label: "last month" };
  }
  if (/\bthis year\b/.test(lower)) return { ...yearRange(y), label: "this year" };
  if (/\blast year\b/.test(lower)) return { ...yearRange(y - 1), label: "last year" };

  // "last March": the most recent March that is already over.
  const lastMonth = /\blast\s+([a-z]+)\b/.exec(lower);
  if (lastMonth?.[1]) {
    const index = MONTHS.findIndex((name) => name === lastMonth[1] || name.slice(0, 3) === lastMonth[1]);
    if (index >= 0) return monthRange(index < m ? y : y - 1, index);
  }

  for (const result of chrono.parse(text, now, { forwardDate: false })) {
    const word = result.text.trim().toLowerCase();
    if (AMBIGUOUS.has(word) && !DATE_LEAD.test(text.slice(0, result.index))) continue;
    const start = result.start;
    const hasDay = start.isCertain("day") || start.isCertain("weekday");
    const hasMonth = start.isCertain("month");
    const hasYear = start.isCertain("year");
    if (!hasDay && !hasMonth && !hasYear) continue;

    const from = start.date();
    if (hasDay) {
      const to = result.end ? result.end.date() : from;
      const label = result.end
        ? `${from.toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" })} to ${to.toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" })}`
        : undefined;
      return label ? range(from, to, label) : dayRange(from);
    }
    if (hasMonth) {
      let year = from.getFullYear();
      // A bare month name means the most recent one, never one still to come.
      if (!hasYear && day(year, from.getMonth(), 1).getTime() > now.getTime()) year -= 1;
      return monthRange(year, from.getMonth());
    }
    return yearRange(from.getFullYear());
  }

  // "in 2025": chrono leaves a lone year alone.
  const year = /\b(?:in|during|from|of|since)\s+((?:19|20)\d{2})\b/.exec(lower);
  if (year?.[1]) return yearRange(Number(year[1]));

  return null;
}
