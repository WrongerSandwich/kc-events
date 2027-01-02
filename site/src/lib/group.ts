import { addDays, formatDay, formatTime, isDateOnly, isValidDate } from "./dates";
import { firstDay, hasBegun, isDated, isMultiDay, isOnNow, isOpen, isPast, lastDay, nextRunDay, startOn } from "./events";
import { dateRange, matches } from "./filter";
import type { Filters } from "./query";
import { spanDetail } from "./tile";
import type { PublishedEvent } from "./types";

/** The saved view's last group: saves that have passed, listed with their days since no day heading carries them. */
export const PASSED_GROUP = "passed";
/** A shortlist's one group (#132): its events in the link's order, each row carrying its day. */
export const SHORTLIST_GROUP = "shortlist";
/** Today's events that have begun, folded after the rest of today. */
export const EARLIER_GROUP = "earlier-today";
export const ALWAYS_THERE_GROUP = "always-there";
/** The groups after the dated days, which Keep going sits above (#183). */
export function isTrailingGroup(g: ResultGroup): boolean {
  return g.key === ALWAYS_THERE_GROUP || g.key === PASSED_GROUP;
}
/** The most rows "On now" shows open; past it, the group folds to one line (#183). */
export const ON_NOW_OPEN_MAX = 6;

/** `collapsed`: shown as one closed line with its count, opening to its rows. */
export type ResultGroup = { key: string; heading: string; events: PublishedEvent[]; collapsed: boolean };

/**
 * A row's date line and the machine-readable date behind it, for the row's <time datetime> (#194): the day the line
 * leads with, the start (with its time when it has one), or the closing day where that is the only day the line names
 * ("Closes Sat Oct 31", "Through Sat Oct 31", "Wednesdays, through Sat Oct 31"). No datetime for a schedule.
 */
export type RowDate = { line: string; datetime?: string };

/**
 * A row's date line under its group heading: a start time or "No time listed"; for a run on now, "Closes Tue Oct 20", under
 * "On now"; for a run not yet open, "Closes Sat Nov 14" under its opening day, or "Fri–Sun, through Sun Nov 1" under the
 * first of its weekdays; for a
 * multi-day one-off, under its first day "8:30 pm · through Sat Oct 10" (or "Through Sat Oct 10" with no time), under a
 * later one "Through Sat Oct 10", and under its last "Last day" (spanDetail, as on a tile; `day` is the day it is listed
 * under); a recurring event's
 * schedule phrase. Kept short so the explorer's date column stays narrow; a pick on the front page says more (closingLine).
 * With `withDay` (the venue sort, which has no day headings), the day comes first: "Fri Oct 9 · 7:00 pm",
 * "Fri Oct 9 · no time listed", "Tue Oct 20–Sat Nov 14", with no time beside a span, since the one it has is the first
 * day's alone. A dash joins two days only, never an hour and a day, which reads as a time range.
 */
export function rowDate(e: PublishedEvent, today: string, withDay = false, day = today): RowDate {
  if (!isDated(e)) return { line: e.schedule ?? "" };
  const start = e.start!;
  if (isMultiDay(e)) {
    const lastIso = lastDay(e)!;
    const last = formatDay(lastIso);
    const closes = (line: string): RowDate => ({ line, datetime: lastIso });
    // The museum's open days go with its close, whether today is one of them or not.
    if (e.venueDays && isOpen(e, today)) return closes(`${e.closed?.includes(today) ? "Closed today" : e.daysLine}, through ${last}`);
    if (isOnNow(e, today)) return closes(`Closes ${last}`);
    // A run read after it opened has no start: no time, and nothing before its last day to name.
    if (e.start === undefined) return closes(e.daysLine !== undefined ? `${e.daysLine}, through ${last}` : withDay ? `Through ${last}` : `Closes ${last}`);
    const time = isDateOnly(start) ? undefined : formatTime(start);
    if (withDay) return { line: `${formatDay(firstDay(e)!)}–${last}`, datetime: start };
    if (e.recurrence !== "limited-run") return startOn(e, day) ? { line: spanDetail(e, day), datetime: start } : closes(spanDetail(e, day));
    if (e.daysLine !== undefined) return closes(`${e.daysLine}, through ${last}`);
    return time ? { line: `${time} · through ${last}`, datetime: start } : closes(`Closes ${last}`);
  }
  // A date-only start means the page gave no time (a concert, a screening), not that the event runs all day.
  if (!withDay) return { line: isDateOnly(start) ? "No time listed" : formatTime(start), datetime: start };
  return { line: `${formatDay(firstDay(e)!)} · ${isDateOnly(start) ? "no time listed" : formatTime(start)}`, datetime: start };
}

/** The day a group's rows are read under: a day group's own, else today (Earlier today's, On now's). */
export function groupDay(g: ResultGroup, today: string): string {
  return isValidDate(g.key) ? g.key : today;
}

/** The full start (date-only before timed on one day); a start-less run sorts by its last day, a recurring event first. */
function sortStart(e: PublishedEvent): string {
  return e.start ?? lastDay(e) ?? "";
}

/** Within one day's group: what has no hour that day first (startOn), then by time of day; the same zone's wall times compare as strings. */
function byTimeThenTitle(day: string): (a: PublishedEvent, b: PublishedEvent) => number {
  const time = (e: PublishedEvent) => startOn(e, day)?.slice(11) ?? "";
  return (a, b) => time(a).localeCompare(time(b)) || a.title.localeCompare(b.title);
}

/**
 * The days a dated event is listed under: a one-off's every day from today within the when-filter, else its first day;
 * a run with days that is open but does not play today, its next day within the when-filter that it does (#143), or its
 * closing day when none is left (nextRunDay); a run with days still to open, the first of them from its opening, the
 * day the when-filter holds it for (inRange) and the front page sorts it by (anchorDate), not an opening day it does
 * not play on.
 */
function listedDays(e: PublishedEvent, today: string, range: { from: string; to: string } | undefined): string[] {
  const first = firstDay(e) ?? today; // a start-less run opened before today
  // The latest of its first day, today and the when-filter's first day.
  const from = [first, today, range?.from ?? first].reduce((a, b) => (a > b ? a : b));
  if (isOpen(e, today) || e.days) {
    // matches has held that the day is on or before the filter's last.
    const next = nextRunDay(e, from);
    return next === undefined ? [] : [next];
  }
  if (e.recurrence === "limited-run" || !isMultiDay(e)) return [first];
  const to = range !== undefined && range.to < lastDay(e)! ? range.to : lastDay(e)!;
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  return days;
}

/** Every event in the groups once, in order: a multi-day one-off is under each of its days but is one event to count or export. */
export function resultEvents(groups: readonly ResultGroup[]): PublishedEvent[] {
  const seen = new Set<string>();
  return groups.flatMap((g) => g.events).filter((e) => {
    if (seen.has(e.id)) return false;
    seen.add(e.id);
    return true;
  });
}

/**
 * The explorer's results: "On now" (limited runs open today), then one group per day, a multi-day one-off under each of
 * its days (#90), then "Always there" when recurring events are included, then, in the saved view, "Already happened";
 * sorted by venue, one group per venue instead (a passed save among them, its row marked).
 * Under the date sort, "On now" is collapsed when it has more than ON_NOW_OPEN_MAX rows, whatever the when-filter
 * (#183): its runs (often dozens of exhibitions closing months out) would otherwise push the first dated day off the
 * first screen, even on a weekend's slice. A short one stays open.
 * With `now`, the visitor's wall clock (never at build, which cannot know the hour), today's events that have begun
 * leave today's group for "Earlier today", one closed line after it, as the front page folds its started picks.
 */
export function groupResults(events: PublishedEvent[], f: Filters, today: string, saved: ReadonlySet<string>, now?: string): ResultGroup[] {
  const hits = events.filter((e) => matches(e, f, today, saved));

  // A shortlist keeps the order its sender gave it, whatever the sort.
  if (f.ids.length > 0) {
    const byId = new Map(hits.map((e) => [e.id, e]));
    const listed = f.ids.map((id) => byId.get(id)).filter((e): e is PublishedEvent => e !== undefined);
    if (listed.length === 0) return [];
    return [{ key: SHORTLIST_GROUP, heading: `Shortlist · ${listed.length} ${listed.length === 1 ? "event" : "events"}`, events: listed, collapsed: false }];
  }

  if (f.sort === "venue") {
    const sorted = [...hits].sort((a, b) => a.venue.localeCompare(b.venue) || sortStart(a).localeCompare(sortStart(b)) || a.title.localeCompare(b.title));
    const byVenue = new Map<string, PublishedEvent[]>();
    for (const e of sorted) {
      const list = byVenue.get(e.venue);
      if (list) list.push(e);
      else byVenue.set(e.venue, [e]);
    }
    return [...byVenue].map(([venue, events]) => ({ key: `venue:${venue}`, heading: venue, events, collapsed: false }));
  }

  // An exhibition whose museum is shut today stays with the rest on now, its row saying its days, rather than heading
  // the next open day with every other one there.
  const onView = (e: PublishedEvent) => isOnNow(e, today) || (e.venueDays === true && isOpen(e, today));
  const onNow = hits.filter(onView).sort((a, b) => lastDay(a)!.localeCompare(lastDay(b)!) || a.title.localeCompare(b.title));
  const range = dateRange(f.when, today);
  const byDay = new Map<string, PublishedEvent[]>();
  // The saved view keeps its days whole, for the reason its On now never folds (below).
  const begun = now === undefined || f.saved ? [] : hits.filter((e) => hasBegun(e, now)).sort(byTimeThenTitle(today));
  for (const e of hits) {
    if (!isDated(e) || onView(e) || isPast(e, today) || begun.includes(e)) continue;
    for (const day of listedDays(e, today, range)) byDay.set(day, [...(byDay.get(day) ?? []), e]);
  }
  const always = hits.filter((e) => !isDated(e)).sort((a, b) => a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title));
  // Only the saved view lets a passed event through (matches); the latest to have passed first.
  const passed = hits.filter((e) => isPast(e, today)).sort((a, b) => lastDay(b)!.localeCompare(lastDay(a)!) || sortStart(b).localeCompare(sortStart(a)) || a.title.localeCompare(b.title));

  const groups: ResultGroup[] = [];
  // Collapsed only when dated days follow it to lead instead; alone, a closed line would hide every result. The saved
  // view is a list the reader made, short and shown whole: a save folded away looks lost.
  if (onNow.length > 0) groups.push({ key: "on-now", heading: "On now", events: onNow, collapsed: onNow.length > ON_NOW_OPEN_MAX && byDay.size > 0 && !f.saved });
  const days: ResultGroup[] = [...byDay.keys()].sort().map((day) => ({ key: day, heading: formatDay(day), events: byDay.get(day)!.sort(byTimeThenTitle(day)), collapsed: false }));
  // After what is left of today, or in its place; open when it is all there is, so a search or Today never reads as empty.
  if (begun.length > 0) days.splice(byDay.has(today) ? 1 : 0, 0, { key: EARLIER_GROUP, heading: "Earlier today", events: begun, collapsed: groups.length + days.length > 0 });
  groups.push(...days);
  if (always.length > 0) groups.push({ key: ALWAYS_THERE_GROUP, heading: "Always there", events: always, collapsed: false });
  if (passed.length > 0) groups.push({ key: PASSED_GROUP, heading: "Already happened", events: passed, collapsed: false });
  return groups;
}
