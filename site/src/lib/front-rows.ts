import { dayOfMonth, formatDay, formatShort, formatTime, weekday } from "./dates";
import { firstDay, hasBegun, isDated, isMultiDay, isPast, isOpen, isUnderway, lastDay, startOn } from "./events";
import { anchorDate, bucketDontMiss, horizonBounds } from "./horizon";
import type { PublishedEvent } from "./types";

// The front page's alone, apart from horizon.ts, which the explorer's chunk shares: what is here costs the front page
// only.

/**
 * The date on a front page row after this week, the day the row is sorted by (anchorDate). A run with days can wait
 * there while open, for its next weekday after Sunday or for its closing day, so it is never "From" an opening that
 * has passed; one still to open is "From" the first day it plays.
 */
export function rowWhen(e: PublishedEvent, today: string): string {
  if (!isMultiDay(e)) return formatDay(firstDay(e)!);
  if (e.recurrence !== "limited-run") return `${formatDay(firstDay(e)!)}–${spanEnd(firstDay(e)!, lastDay(e)!)}`;
  const day = anchorDate(e, today)!;
  if (!isUnderway(e, today)) return `From ${formatDay(day)}`;
  return day === lastDay(e) ? `Closes ${formatDay(day)}` : formatDay(day);
}

/** A span's last day after its first: "6" in the same month ("Fri Dec 4–6"), "Jan 2" in another. */
function spanEnd(first: string, last: string): string {
  return first.slice(0, 7) === last.slice(0, 7) ? String(dayOfMonth(last)) : formatShort(last);
}

/**
 * A run already open today that stays open past the coming Sunday: on the front page it leaves This week for On now,
 * since a run on all week is not the week's news, and its tile could only give a close weeks off ("Closes 3 Jan"). A
 * run that opens or closes by Sunday stays a card in This week (the front page critique of 2026-11-24).
 */
export function isOnNowPick(e: PublishedEvent, today: string): boolean {
  return e.recurrence === "limited-run" && isOpen(e, today) && lastDay(e)! > horizonBounds(today).sunday;
}

/** This week's picks that are on now (isOnNowPick), the soonest to close first. */
export function onNowPicks(week: PublishedEvent[], today: string): PublishedEvent[] {
  return week
    .filter((e) => isOnNowPick(e, today))
    .sort((a, b) => lastDay(a)!.localeCompare(lastDay(b)!) || a.title.localeCompare(b.title));
}

/** Fewer picks than this through Sunday, runs on now among them, and the front page fills in with what else is on. */
export const THIN_WEEK = 4;
/** The most rows of it. */
export const ALSO_SHOWN = 6;

/** The day a one-off is next on: its first, or today once a span is underway. */
const nextDay = (e: PublishedEvent, today: string) => (firstDay(e)! < today ? today : firstDay(e)!);

/**
 * At most ALSO_SHOWN of a sorted list, a day at a time in turn, then back in order: the soonest six alone were all
 * Saturday's, and a Sunday of nine events looked empty.
 */
function acrossDays(sorted: readonly PublishedEvent[], today: string): PublishedEvent[] {
  const taken = new Map<string, number>();
  const turn = new Map(sorted.map((e) => {
    const day = nextDay(e, today);
    const n = taken.get(day) ?? 0;
    taken.set(day, n + 1);
    return [e, n];
  }));
  const kept = new Set([...sorted].sort((a, b) => turn.get(a)! - turn.get(b)!).slice(0, ALSO_SHOWN)); // a stable sort: each turn soonest first
  return sorted.filter((e) => kept.has(e));
}

/**
 * In a thin week, the one-offs through Sunday that are not picks, soonest first: by date alone, so the list claims no
 * judgment. Chosen at build, as the page carries no other event: all of today's, since they drop off as they begin
 * (alsoShown), and enough after them, across the days left, to fill the rows. Only what a row shows is kept. Empty in
 * any other week.
 */
export function alsoThisWeek(events: readonly PublishedEvent[], today: string): PublishedEvent[] {
  if (bucketDontMiss([...events], today)["through-sunday"].length >= THIN_WEEK) return [];
  const soonest = inOrder(events.filter((e) => isDated(e) && e.recurrence === "one-off" && !e.dontMiss), today);
  const later = acrossDays(soonest.filter((e) => nextDay(e, today) > today), today);
  return soonest
    .filter((e) => nextDay(e, today) === today || later.includes(e))
    .map(({ whyLine: _why, price: _price, ages: _ages, free: _free, eventUrl: _url, ...e }) => e);
}

/** Those of alsoThisWeek still to be gone to, at most ALSO_SHOWN across the days left (acrossDays); `now` is the visitor's clock, unknown at build. */
export function alsoShown(also: readonly PublishedEvent[], today: string, now?: string): PublishedEvent[] {
  return acrossDays(inOrder(also, today).filter((e) => now === undefined || !hasBegun(e, now)), today);
}

/** What is on from today through Sunday, by the day it is next on, then the hour, then the title. */
function inOrder(events: readonly PublishedEvent[], today: string): PublishedEvent[] {
  const key = (e: PublishedEvent) => `${nextDay(e, today)}${startOn(e, nextDay(e, today))?.slice(10, 16) ?? ""}`;
  return events
    .filter((e) => !isPast(e, today) && nextDay(e, today) <= horizonBounds(today).sunday)
    .sort((a, b) => key(a).localeCompare(key(b)) || a.title.localeCompare(b.title));
}

/** Such a row's date, its hour on a line of its own when the page gave one for that day (startOn). */
export function alsoWhen(e: PublishedEvent, today: string): string[] {
  const day = nextDay(e, today);
  const start = startOn(e, day);
  return start === undefined ? [formatDay(day)] : [formatDay(day), formatTime(start)];
}

/** "this week" Monday to Wednesday, "this weekend" Thursday to Sunday, as the first section's heading has it. */
export function weekWords(today: string): string {
  return weekday(today) === 0 || weekday(today) >= 4 ? "this weekend" : "this week";
}
