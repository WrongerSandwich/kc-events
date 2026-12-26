import { addDays, comingSunday, weekday } from "./dates";
import { firstDay, isDated, isPast, lastDay, nextRunDay } from "./events";
import { fold } from "./fold";
import type { Filters, When, WhenPreset } from "./query";
import type { PublishedEvent } from "./types";

/** The inclusive local-date range a When means from today; undefined is everything. */
export function dateRange(when: When, today: string): { from: string; to: string } | undefined {
  if ("from" in when) return { from: when.from, to: when.to };
  switch (when.preset) {
    case "all": return undefined;
    case "today": return { from: today, to: today };
    case "fri-sun": {
      // Friday is two days before the coming Sunday; once it has come, the weekend runs from today.
      const sunday = comingSunday(today);
      const friday = addDays(sunday, -2);
      return { from: today > friday ? today : friday, to: sunday };
    }
    case "weekend": return { from: today, to: comingSunday(today) };
    // Seven days and thirty days, today among them; the range is inclusive at both ends.
    case "7d": return { from: today, to: addDays(today, 6) };
    case "30d": return { from: today, to: addDays(today, 29) };
  }
}

/** The rail's order: the shortest spans first, so of two presets that are the same days today the first is kept. */
const RAIL_ORDER: readonly WhenPreset[] = ["today", "fri-sun", "weekend", "7d", "30d", "all"];
const daysOf = (preset: WhenPreset, today: string) => {
  const range = dateRange({ preset }, today);
  return range === undefined ? "" : `${range.from}..${range.to}`;
};

/**
 * The presets the When group offers today, less any that is an earlier one's days: on a Friday or a Saturday "This
 * week" is "This weekend", on a Sunday both are "Today", and on a Monday "Next 7 days" is "This week".
 */
export function railPresets(today: string): WhenPreset[] {
  const seen = new Set<string>();
  return RAIL_ORDER.filter((p) => {
    const days = daysOf(p, today);
    if (seen.has(days)) return false;
    seen.add(days);
    return true;
  });
}

/** The rail's preset for a date filter: itself, or the one it offers for the same days today; undefined for a range. */
export function shownPreset(when: When, today: string): WhenPreset | undefined {
  if ("from" in when) return undefined;
  const days = daysOf(when.preset, today);
  return railPresets(today).find((p) => daysOf(p, today) === days);
}

/**
 * The days the When group offers as one-day presets (#183): from Thursday, each of Friday, Saturday and Sunday still
 * to come, never today ("Today" covers it). Monday through Wednesday, and on Sunday, none.
 */
export function dayPresets(today: string): string[] {
  const day = weekday(today);
  if (day < 4) return []; // Sunday is 0
  const sunday = comingSunday(today);
  const days: string[] = [];
  for (let d = addDays(sunday, -2); d <= sunday; d = addDays(d, 1)) if (d > today) days.push(d);
  return days;
}

/**
 * "Keep going" under a bounded date filter (#183): the same filters through the Sunday after the range's end, the
 * events that adds, and how many every date holds. `nextWeek` when the added days are a whole week (the range ended
 * on a Sunday), else they are the rest of this one. Undefined with no end to extend (every date, a shortlist).
 */
export type KeepGoing = { next: Filters; through: string; nextWeek: boolean; added: number; everyDate: Filters; total: number };

export function keepGoing(events: readonly PublishedEvent[], f: Filters, today: string, saved: ReadonlySet<string>): KeepGoing | undefined {
  const range = dateRange(f.when, today);
  if (range === undefined || f.ids.length > 0) return undefined;
  const through = comingSunday(addDays(range.to, 1));
  const next: Filters = { ...f, when: { from: range.from, to: through } };
  const everyDate: Filters = { ...f, when: { preset: "all" } };
  let added = 0;
  let total = 0;
  for (const e of events) {
    if (!matches(e, everyDate, today, saved)) continue;
    total++;
    if (matches(e, next, today, saved) && !matches(e, f, today, saved)) added++;
  }
  return { next, through, nextWeek: weekday(range.to) === 0, added, everyDate, total };
}

/**
 * What each kind's and each region's chip stands for: how many events the filters list with that one alone in its
 * group, the rest of the filters as they are. A kind or region missing from a map has none.
 */
export function facetCounts(events: readonly PublishedEvent[], f: Filters, today: string, saved: ReadonlySet<string>): { kinds: Map<string, number>; regions: Map<string, number> } {
  const kinds = new Map<string, number>();
  const regions = new Map<string, number>();
  const anyKind: Filters = { ...f, kinds: [] };
  const anyRegion: Filters = { ...f, regions: [] };
  for (const e of events) {
    if (matches(e, anyKind, today, saved)) kinds.set(e.kind, (kinds.get(e.kind) ?? 0) + 1);
    if (matches(e, anyRegion, today, saved)) regions.set(e.region, (regions.get(e.region) ?? 0) + 1);
  }
  return { kinds, regions };
}

function inRange(e: PublishedEvent, range: { from: string; to: string }): boolean {
  const last = lastDay(e)!;
  const first = firstDay(e) ?? range.from; // a start-less run has been on since before any range
  if (first > range.to || last < range.from) return false;
  if (e.days === undefined) return true;
  // A run with days must have a day to go on within the range (#143): one of its weekdays, or its closing day once none
  // of them is left before it (nextRunDay), so the front page never lists a pick the explorer's same days leave out.
  const day = nextRunDay(e, first > range.from ? first : range.from);
  return day !== undefined && day <= range.to;
}

/**
 * Everything a search looks in, folded as the terms are, so "cafe" finds "Café" and "johnson county" a region; and
 * apart, the event's description, once the explorer has fetched it. Kept by event: one keystroke asks for each several
 * times over (the list, the chips' counts, Keep going).
 */
const folded = new WeakMap<PublishedEvent, { line: string; about: string }>();
function searchable(e: PublishedEvent): { line: string; about: string } {
  let text = folded.get(e);
  if (text === undefined) {
    text = {
      line: ` ${fold([e.title, e.venue, e.room ?? "", e.neighborhood, e.region, e.kind, e.whyLine ?? ""].join(" "))} `,
      about: ` ${fold(e.description ?? "")} `,
    };
    folded.set(e, text);
  }
  return text;
}

/** A one-off on a month and day ("12-31"), in whichever year it is; a run open every day is not that day's event. */
function isOn(e: PublishedEvent, monthDay: string): boolean {
  if (e.recurrence !== "one-off") return false;
  const [first, last] = [firstDay(e)!, lastDay(e)!];
  return [first, last].some((d) => { const day = `${d.slice(0, 4)}-${monthDay}`; return first <= day && day <= last; });
}

/**
 * What people type that a listing seldom says in those words, and what else counts as saying it: a holiday by its date,
 * a sport by its team, a kind by another name for it. An event that says the typed words themselves still matches.
 * Plain functions, none made by a call: a call here would keep this file in the front page's script, which searches nothing.
 */
const MEANINGS: readonly [asked: RegExp, also: (e: PublishedEvent, text: string) => boolean][] = [
  [/ (nye|new year( s|s)? eve) /, (e) => isOn(e, "12-31")],
  [/ new year( s|s)?( day)? (?!eve )/, (e) => isOn(e, "12-31") || isOn(e, "01-01")],
  [/ valentine( s|s)?( day)? /, (e) => isOn(e, "02-14")],
  [/ (july 4|july 4th|4th of july|fourth of july) /, (e) => isOn(e, "07-04")],
  [/ (mlk|martin luther king)( jr)?( day)? /, (_, text) => / (mlk|martin luther king) /.test(text)],
  [/ hockey /, (_, text) => / mavericks /.test(text)],
  [/ football /, (_, text) => / chiefs /.test(text)],
  [/ baseball /, (_, text) => / (royals|monarchs) /.test(text)],
  [/ soccer /, (_, text) => / (sporting (kc|kansas city)|(kc|kansas city) current|comets) /.test(text)],
  [/ free /, (e) => e.free === true],
  [/ (kids?|child|children|family|families) /, (_, text) => / (kids?|child|children|family|families) /.test(text)],
  [/ (movies?|cinema) /, (e) => e.kind === "film"],
  [/ (concerts?|live music|gigs?) /, (e) => e.kind === "music"],
  [/ (theatre|plays?) /, (e) => e.kind === "theater/dance"],
  [/ (stand ?up|comedians?) /, (e) => e.kind === "comedy"],
];

/**
 * Whether every word of a search is somewhere in the event: anywhere in its line, but only from a word's start in its
 * description, whose sentences would otherwise give "art" every "part" and "start". A phrase in MEANINGS is one ask,
 * met by what it stands for.
 */
function isFound(e: PublishedEvent, q: string): boolean {
  const { line, about } = searchable(e);
  let rest = ` ${q} `;
  for (const [asked, also] of MEANINGS) if (asked.test(rest) && also(e, line + about)) rest = rest.replace(asked, " ");
  return rest.split(" ").every((t) => t === "" || line.includes(t) || about.includes(` ${t}`));
}

/**
 * The explorer's predicate: AND across filters, OR within kind and region, every search term somewhere. A passed event
 * is out, unless it is a save in the saved view, which shows what has passed as passed.
 */
export function matches(e: PublishedEvent, f: Filters, today: string, saved: ReadonlySet<string>): boolean {
  if (isPast(e, today) && !(f.saved && saved.has(e.id))) return false;
  if (f.ids.length > 0 && !f.ids.includes(e.id)) return false;
  if (!isDated(e)) {
    // Without the switch, an always-there event shows where the reader named it: in a shortlist, among their saves, or
    // in a search ("farmers market"), the last two over every date only, since it has none to hold a range to.
    const named = f.ids.length > 0 || ((f.saved || f.q.trim() !== "") && dateRange(f.when, today) === undefined);
    if (!f.recurring && !named) return false;
  } else {
    const range = dateRange(f.when, today);
    if (range !== undefined && !inRange(e, range)) return false;
  }
  if (f.kinds.length > 0 && !f.kinds.includes(e.kind)) return false;
  if (f.regions.length > 0 && !f.regions.includes(e.region)) return false;
  if (f.dontMiss && !e.dontMiss) return false;
  if (f.free && !e.free) return false;
  if (f.saved && !saved.has(e.id)) return false;
  const q = fold(f.q);
  return q === "" || isFound(e, q);
}
