import { addDays, daysBetween, formatDay, formatTime, isDateOnly, weekday } from "./dates";
import { firstDay, isDated, isMultiDay, isPast, lastDay, shortVenueLine, startOn } from "./events";
import { HOLIDAYS } from "./holidays";
import { anchorDate } from "./horizon";
import type { PublishedEvent } from "./types";

// The weekly edition: the front page as a paper dated each Thursday, which covers that day through the next Wednesday.
// An edition is worked out from the records each time the site is built, not stored, so a past one shows its week as
// the records have it now: a date since corrected is the corrected one, and an event since called off is not in it.

/** The first edition. One before it (a build of older data, the end-to-end fixture's) has a date and no number. */
export const FIRST_EDITION = "2026-12-31";
/** How many past editions keep a page: a year of them, as long as a past event's URL goes anywhere (ADR 0017). */
export const EDITIONS_KEPT = 52;
/** The rows a day shows when it leads the page, and when it is one of the rest; the day's link has all of them. */
export const LEAD_ROWS = 14;
export const DAY_ROWS = 6;
/** The rows New to the list shows, and Last chance before its fold. */
export const NEW_ROWS = 6;
export const LAST_ROWS = 8;

const THURSDAY = 4;
/** The hour an evening starts. */
const EVENING = "17";
/** Sorts after any hour: a letter does, where a "~" sorts before the digits. */
const NO_HOUR = "z";

/** An hour as a paper's listings give it: "7 pm", "7:05 pm", "noon". */
export function hour(iso: string): string {
  const time = formatTime(iso).replace(":00 ", " ");
  return time === "12 pm" ? "noon" : time === "12 am" ? "midnight" : time;
}

/** The Thursday on or before a day: the date of the edition that is out on it. */
export function editionDate(day: string): string {
  return addDays(day, -((weekday(day) - THURSDAY + 7) % 7));
}

/** The Wednesday an edition runs through. */
export function editionEnd(date: string): string {
  return addDays(date, 6);
}

export function editionNumber(date: string): number | undefined {
  return date < FIRST_EDITION ? undefined : daysBetween(FIRST_EDITION, date) / 7 + 1;
}

/** The editions with a page, newest first: the one out on `today`, then the past ones from the first on. */
export function editionDates(today: string): string[] {
  const current = editionDate(today);
  const dates = [current];
  for (let d = addDays(current, -7); d >= FIRST_EDITION && dates.length < EDITIONS_KEPT; d = addDays(d, -7)) dates.push(d);
  return dates;
}

export function editionPath(date: string): string {
  return `/week/${date}`;
}

/** An event on one day of the week, and its place in the day's order of showing (daySpread), from 0. */
export type DayRow = { event: PublishedEvent; time?: string; start?: string; rank: number };
export type EditionDay = { date: string; rows: DayRow[] };

/**
 * The days from `from` through `to` with something on, each with what is on it: a one-off on every day it lasts, a run
 * on the day it opens (one already open is Last chance's or a pick's to say). By the hour, those with none last.
 */
export function editionDays(events: readonly PublishedEvent[], from: string, to: string): EditionDay[] {
  const days: EditionDay[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const on = events
      .filter((e) => isDated(e) && (firstDay(e) === date || (e.recurrence === "one-off" && firstDay(e)! < date && lastDay(e)! >= date)))
      .map((event) => ({ event, start: startOn(event, date) }))
      .sort((a, b) => (a.start ?? NO_HOUR).localeCompare(b.start ?? NO_HOUR) || a.event.title.localeCompare(b.event.title));
    if (on.length === 0) continue;
    const ranks = daySpread(on.map((r) => r.event));
    days.push({ date, rows: on.map(({ event, start }) => ({ event, rank: ranks.get(event.id)!, ...(start !== undefined && { start, time: hour(start) }) })) });
  }
  return days;
}

/**
 * The order a day's events are shown in when there is not room for all: the picks, then one from each venue before a
 * second from any, and among those one of each kind before a second of any, so a cinema's six films or a Saturday's
 * twenty bands leave room for the rest. Within a turn the evening's come first (EVENING on), when most people are free
 * to go: by the clock alone a Saturday's few were all its morning's. It claims no judgment beyond the picks'.
 */
export function daySpread(events: readonly PublishedEvent[]): Map<string, number> {
  const atVenue = new Map<string, number>();
  const ofKind = new Map<string, number>();
  const turn = (seen: Map<string, number>, key: string) => {
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    return n;
  };
  const evening = (e: PublishedEvent) => e.start !== undefined && !isDateOnly(e.start) && e.start.slice(11, 13) >= EVENING;
  const turns = [...events.filter(evening), ...events.filter((e) => !evening(e))].map((e) => {
    const venue = turn(atVenue, e.venue);
    return { e, pick: e.dontMiss ? 0 : 1, venue, kind: turn(ofKind, `${venue}|${e.kind}`) };
  });
  turns.sort((a, b) => a.pick - b.pick || a.venue - b.venue || a.kind - b.kind); // stable: the evening's first within a turn, then the day's order
  return new Map(turns.map(({ e }, i) => [e.id, i]));
}

/** "New Year’s Eve" on the days people go out for by name (HOLIDAYS); undefined on any other. */
export function dayName(date: string): string | undefined {
  return HOLIDAYS.find(({ day }) => day(date.slice(0, 4)) === date)?.name.replace("'", "’");
}

/** What a day holds, in a line: "13 events, the first at 10 am and the last at 9 pm." Undefined for a day of one. */
export function dayLine(day: EditionDay): string | undefined {
  if (day.rows.length < 2) return undefined;
  const times = [...new Set(day.rows.flatMap((r) => r.time ?? []))];
  const count = `${day.rows.length} events`;
  return times.length < 2 ? `${count}.` : `${count}, the first at ${times[0]} and the last at ${times.at(-1)}.`;
}

/** Runs already open when the edition came out that close while it is out, the soonest first. */
export function lastChance(events: readonly PublishedEvent[], date: string, from = date): PublishedEvent[] {
  return events
    .filter((e) => e.recurrence === "limited-run" && !isPast(e, from) && lastDay(e)! <= editionEnd(date) && (firstDay(e) ?? "") < date)
    .sort((a, b) => lastDay(a)!.localeCompare(lastDay(b)!) || a.title.localeCompare(b.title));
}

/** The picks that can be gone to from `from` through the edition's end, in two: what opens, closes or happens in it, and runs on all through it. */
export function editionPicks(events: readonly PublishedEvent[], date: string, from = date): { week: PublishedEvent[]; on: PublishedEvent[] } {
  const end = editionEnd(date);
  const picks = events
    .filter((e) => e.dontMiss && isDated(e) && !isPast(e, from) && anchorDate(e, from)! <= end)
    .sort((a, b) => anchorDate(a, from)!.localeCompare(anchorDate(b, from)!) || (a.start ?? "").localeCompare(b.start ?? "") || a.title.localeCompare(b.title));
  const throughout = (e: PublishedEvent) => e.recurrence === "limited-run" && (firstDay(e) ?? "") < date && lastDay(e)! > end;
  return { week: picks.filter((e) => !throughout(e)), on: picks.filter(throughout) };
}

/** The picks after the edition's week, by the day each can first be gone to. */
export function laterPicks(events: readonly PublishedEvent[], date: string): PublishedEvent[] {
  const after = addDays(date, 7);
  return events
    .filter((e) => e.dontMiss && isDated(e) && !isPast(e, after) && (firstDay(e) ?? "") >= after)
    .sort((a, b) => a.start!.localeCompare(b.start!) || a.title.localeCompare(b.title));
}

/**
 * New to the list: first found in the seven days through the edition's, and on after its week, since what is on in it
 * is already listed by day. NEW_ROWS of them, chosen as a busy day's are (daySpread), then by date.
 */
export function newToTheList(events: readonly PublishedEvent[], date: string, firstSeen: (id: string) => string | undefined): PublishedEvent[] {
  const since = addDays(date, -7);
  const fresh = events
    .filter((e) => {
      const seen = firstSeen(e.id);
      return seen !== undefined && seen > since && seen <= date && isDated(e) && (firstDay(e) ?? "") > editionEnd(date);
    })
    .sort((a, b) => a.start!.localeCompare(b.start!) || a.title.localeCompare(b.title));
  const ranks = daySpread(fresh);
  return fresh.filter((e) => ranks.get(e.id)! < NEW_ROWS);
}

/** Where, and what it costs when its page says. */
export function rowPlace(e: PublishedEvent): string {
  return [shortVenueLine(e), e.free ? "Free" : e.price].filter(Boolean).join(" · ");
}

/** An event's own days in a line: "Sat Feb 20, 8 pm", "Sat Jan 30 – Sun Feb 21". */
export function rowDays(e: PublishedEvent): string {
  const first = firstDay(e);
  if (first === undefined) return `Through ${formatDay(lastDay(e)!)}`;
  if (isMultiDay(e)) return `${formatDay(first)} – ${formatDay(lastDay(e)!)}`;
  return isDateOnly(e.start!) ? formatDay(first) : `${formatDay(first)}, ${hour(e.start!)}`;
}
