/**
 * Event identity (ADR 0007): an event is its primary page plus its normalized title; failing
 * that, its own page (eventUrl) on one calendar date, whatever its title or venue, when the times
 * agree; failing that, the same normalized title (or one cut short, or on the same date one with a
 * series name in front) at the same venue on a date within a few days, or the same or shortened
 * title at the same venue ending on one date, whatever the starts, or two sports one-offs titled as
 * matchups at the same venue on one date, whatever the team names, or, both recurring, the same
 * title at the same venue on any page or a shortened one on the same page; or, for a sighting that
 * names no venue, on the same date the one known event that qualifies, or the one preferred among
 * several; failing all of that, a dated sighting may be one month of a recurring event on the same
 * page. Ids are opaque and fixed at first-seen; matching never compares them, and only follows one
 * as a pointer from a record folded as a duplicate to the record it was folded into.
 */

import type { EventStatus, RecurrenceClass } from "./dataset.js";
import { hostOf, samePage } from "./hosts.js";
import { hasTime } from "./time.js";

/** How far apart two dates can be and still be the same event under the fuzzy match. */
export const FUZZY_DATE_WINDOW_DAYS = 3;
const DAY_MS = 86_400_000;

/**
 * Case, punctuation, whitespace, and a leading "the" do not make a different title or venue. An apostrophe inside a
 * word goes without a space, so "New Year's" and "New Years" are one word, as "BB's" and "BBs" are. Every
 * leading "the" goes, so a normalized name normalizes to itself ("The The Band" is "band" either way).
 */
export function normalizeName(title: string): string {
  return title
    .toLowerCase()
    .replace(/(?<=\p{L})['’‘ʼ](?=\p{L})/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/^(?:the )+/, "");
}

/**
 * Two texts in the same words, in the same case, differing at most in whitespace and punctuation
 * (#82): a re-reading that writes "A big show, with friends." as "A big show with friends" changes
 * nothing worth storing.
 */
export function sameText(a: string, b: string): boolean {
  const bare = (text: string) => text.replace(/[\s\p{P}]+/gu, "");
  return bare(a) === bare(b);
}

/** Two names (titles or venues) are the same when they normalize alike; two absent names are the same too. */
export function sameName(a: string | undefined, b: string | undefined): boolean {
  return a === undefined || b === undefined ? a === b : normalizeName(a) === normalizeName(b);
}

/**
 * Venue aliases from the run config: a venue's display name to the other names it goes by (a room
 * inside it, a program that runs there). Hand-kept; compared normalized.
 */
export type VenueAliases = Record<string, string[]>;

export interface EventIdentity {
  primaryUrl: string;
  title: string;
  venue?: string;
  /** ISO date or date-time; its local calendar date is what the fuzzy match compares. */
  start?: string;
  /** ISO date or date-time; a limited run is named by its closing calendar date (#68). */
  end?: string;
  /** An expired known event is no candidate for a venue-less sighting. */
  status?: EventStatus;
  /** The event's own page, when its primary page links one: with the date, a key of its own (#66), and a tie-breaker for a venue-less sighting. */
  eventUrl?: string;
  /** A recurring event has no date; a dated sighting may be one month of it. */
  recurrence?: RecurrenceClass;
  /** The event's kind: two sports one-offs read as matchups on one day at one venue are one game (#227). */
  kind?: string;
  /** The record's id, looked at only to follow a duplicate pointer; never compared with a sighting's. */
  id?: string;
  /** The id of the record this one was folded into as a duplicate; a match on this record is a match on that one. */
  duplicateOf?: string;
}

/** Which rule matched a sighting to a known event. */
export type MatchRule = "page-and-title" | "own-page" | "fuzzy" | "same-end" | "game" | "recurring" | "venueless" | "month";

/**
 * What a sighting is to the known events: one of them, by a rule; ambiguous, a venue-less sighting
 * that fits two or more with none preferred, so nothing can say which; or none of them.
 */
export type Match<T> = { kind: "matched"; event: T; rule: MatchRule } | { kind: "ambiguous" } | { kind: "none" };

const NONE = { kind: "none" } as const;

/**
 * The known event a sighting is, if any, and by which rule: the match on primary page and title
 * first, then the match on own page and calendar date (#66), then the fuzzy match on title, venue,
 * and nearby date, then the match on title, venue, and end date (#68), then the game match on kind,
 * matchup, venue and date (#227), then for a recurring sighting the recurring event with its title
 * at its venue (#119), then for a sighting with no venue the known event with its title on its date
 * (which names one or none, see candidateForVenueless), then a recurring event the sighting is one
 * month of. A record folded as a duplicate stands for the record it was folded into, as far as that
 * chain goes within `known`: the match is that record, and its date is the one compared. The first
 * rule that takes a record standing for one decides; one whose records' pointers all lead nowhere
 * falls through. Among several records one rule takes, the match is the one compareMatches puts
 * first (#177, #321), so it does not depend on the order of `known`.
 */
export function matchSighting<T extends EventIdentity>(sighting: EventIdentity, known: readonly T[], aliases: VenueAliases): Match<T> {
  /** Of every record a rule takes, each as the record it stands for, the one compareMatches puts first. */
  const pick = (fits: (k: T) => boolean) =>
    known
      .filter(fits)
      .flatMap((k) => throughDuplicates(k, known) ?? [])
      .reduce<T | undefined>((first, k) => (first === undefined || compareMatches(sighting, k, first, aliases) < 0 ? k : first), undefined);
  const pairRules: [MatchRule, (a: EventIdentity, b: EventIdentity) => boolean][] = [
    ["page-and-title", samePageAndTitle],
    ["own-page", sameOwnPageOnDate],
    ["fuzzy", (a, b) => sameEventFuzzily(a, b, aliases)],
    ["same-end", (a, b) => sameEndDate(a, b, aliases)],
    ["game", (a, b) => sameGame(a, b, aliases)],
    ["recurring", (a, b) => sameRecurringEvent(a, b, aliases)],
  ];
  for (const [rule, same] of pairRules) {
    const event = pick((k) => same(sighting, k));
    if (event) return { kind: "matched", event, rule };
  }
  const venueless = candidateForVenueless(sighting, known);
  if (venueless.kind === "matched") return venueless;
  const month = pick((k) => k.recurrence === "recurring" && k.status !== "expired" && oneMonthOf(sighting, k));
  if (month) return { kind: "matched", event: month, rule: "month" };
  return venueless;
}

/**
 * Which of two records one rule takes the sighting is (#177, #321), negative for `a`: the one whose
 * date is nearer, then the one at the sighting's venue, then the earlier start (an undated record
 * after the dated), then the lesser id (an absent one first), page, and title. None of it depends on
 * the order of the known events, so neither does the match.
 */
function compareMatches(sighting: EventIdentity, a: EventIdentity, b: EventIdentity, aliases: VenueAliases): number {
  const atVenue = (k: EventIdentity) => (sighting.venue !== undefined && k.venue !== undefined && sameVenue(sighting.venue, k.venue, aliases) ? 0 : 1);
  return (
    daysApart(sighting, a) - daysApart(sighting, b) ||
    atVenue(a) - atVenue(b) ||
    compareStarts(a.start, b.start) ||
    compare(a.id ?? "", b.id ?? "") ||
    compare(a.primaryUrl, b.primaryUrl) ||
    compare(a.title, b.title)
  );
}

/** Two starts by calendar date, then as written; an absent start after any present one. */
function compareStarts(a: string | undefined, b: string | undefined): number {
  if (a === undefined || b === undefined) return (a === undefined ? 1 : 0) - (b === undefined ? 1 : 0);
  return compare(calendarDate(a)!, calendarDate(b)!) || compare(a, b);
}

/** Two strings by code point, not localeCompare, so the order is the same on every machine. */
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The known event a sighting is, if any; see matchSighting. */
export function findMatch<T extends EventIdentity>(sighting: EventIdentity, known: readonly T[], aliases: VenueAliases): T | undefined {
  return matchedEvent(matchSighting(sighting, known, aliases));
}

function matchedEvent<T>(match: Match<T>): T | undefined {
  return match.kind === "matched" ? match.event : undefined;
}

/**
 * The record a matched record stands for: itself, or through any chain of duplicate pointers the
 * record kept. None when the chain leaves `known` or loops: it points at no record. The site follows a duplicate's
 * URL to its survivor's the same way (#303).
 */
export function throughDuplicates<T extends EventIdentity>(matched: T, known: readonly T[]): T | undefined {
  const seen = new Set<T>();
  let kept: T | undefined = matched;
  while (kept !== undefined && kept.duplicateOf !== undefined && !seen.has(kept)) {
    seen.add(kept);
    const id: string = kept.duplicateOf;
    kept = known.find((k) => k.id === id);
  }
  return kept === undefined || kept.duplicateOf !== undefined ? undefined : kept;
}

/**
 * Whether two records in the dataset are the same event under the rules matchSighting applies to a
 * sighting, either way round, but for the month rule, which folds on its own terms (see
 * foldDuplicates in run); `live` is every record not expired, for the venue-less rule's count.
 * Two records on one page with one title are the same event only when their dates are near: a
 * page that lists a title twice, weeks apart, lists two shows.
 */
export function sameEvent(a: EventIdentity, b: EventIdentity, live: readonly EventIdentity[], aliases: VenueAliases): boolean {
  return (
    (samePageAndTitle(a, b) && nearDates(a, b)) ||
    sameOwnPageOnDate(a, b) ||
    sameEventFuzzily(a, b, aliases) ||
    sameEndDate(a, b, aliases) ||
    sameGame(a, b, aliases) ||
    sameRecurringEvent(a, b, aliases) ||
    venuelessTwins(a, b) ||
    matchedEvent(candidateForVenueless(a, live)) === b ||
    matchedEvent(candidateForVenueless(b, live)) === a
  );
}

/**
 * Two venue-less records on one host with one title on one calendar date (#77): the host listed the
 * event twice, naming no venue either time, so they are two readings of one listing. Without this,
 * three such twins would each have two preferred candidates and none would ever fold.
 */
function venuelessTwins(a: EventIdentity, b: EventIdentity): boolean {
  if (a.venue !== undefined || b.venue !== undefined || a.start === undefined) return false;
  return calendarDate(a.start) === calendarDate(b.start) && onSameHost(a, b) && (sameOrShortenedTitle(a.title, b.title) || sameTitleWithSeries(a.title, b.title));
}

/**
 * A month tag at the end of a title: a month's name or abbreviation in parentheses, with or without
 * a period, optionally with a year ("(Oct. 2026)", "(November)", "(Sept 2026)"). Kept this narrow:
 * a title that differs in any other way is a different event.
 */
const MONTH_TAG = /\s*\(\s*(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?(?:\s+\d{4})?\s*\)\s*$/iu;

/**
 * Whether a dated record is one month of a recurring event (#63): the same primary page, and its
 * title is the recurring event's with a month tag after it. A page that titles a recurring event
 * month by month ("Main Gallery Tours (Oct. 2026)") is read as the one recurring event, but a
 * reading may still give one month as a dated event.
 */
export function oneMonthOf(dated: EventIdentity, recurring: EventIdentity): boolean {
  if (!samePage(dated.primaryUrl, recurring.primaryUrl)) return false;
  const untagged = dated.title.replace(MONTH_TAG, "");
  return untagged !== dated.title && sameName(untagged, recurring.title);
}

/**
 * Two venue names are one venue when they normalize alike, when one contains the other at word
 * boundaries ("The Midland" in "The Midland Theatre - MO"), when they are the same words in another
 * order ("New American Royal Campus" is "American Royal New Campus"), or when the alias list names
 * both under one venue (see aliasName).
 */
export function sameVenue(a: string, b: string, aliases: VenueAliases): boolean {
  const [x, y] = [normalizeName(a), normalizeName(b)];
  if (oneVenueName(x, y)) return true;
  return Object.entries(aliases).some(([venue, names]) => {
    const group = [venue, ...names].map(normalizeName);
    return group.some((n) => aliasName(x, n)) && group.some((n) => aliasName(y, n));
  });
}

/**
 * The venue the alias list files a name under (#91): the display name whose own name or alias the
 * name goes by (see aliasName), for the site to show in place of a room or a short form.
 */
export function aliasedVenue(name: string, aliases: VenueAliases): string | undefined {
  const x = normalizeName(name);
  return Object.entries(aliases).find(([venue, names]) => [venue, ...names].some((n) => aliasName(x, normalizeName(n))))?.[0];
}

/**
 * A page's venue name as the site shows it: the venue the alias list files it under, else the name; and the name as
 * the room when it was neither the venue's name nor a form of it ("Helzberg Hall", not "Kauffman Center"), nor the
 * venue's street address, which a calendar sometimes gives in the venue's place ("644 Massachusetts St" for Liberty
 * Hall): that is where the venue is, not a room in it. A name is a form of the venue's too when it only spells out
 * the venue's "KC" as "Kansas City", or the other way (#291): "Zhou B Art Center Kansas City" is Zhou B Art Center KC.
 */
export function venueAndRoom(name: string, aliases: VenueAliases): { venue: string; room?: string } {
  const venue = aliasedVenue(name, aliases);
  if (venue === undefined) return { venue: name };
  return oneVenueName(kcShortened(name), kcShortened(venue)) || streetAddress(name) ? { venue } : { venue, room: name };
}

/**
 * A venue name normalized, with "Kansas City" written "KC", for the venue and room split the site shows and nothing else (#291). Event identity
 * does not read it, so a "KC" form a page gives is one venue with the "Kansas City" form only when the alias list says so.
 */
function kcShortened(name: string): string {
  return normalizeName(name).replace(/(?<=^| )kansas city(?= |$)/gu, "kc");
}

/**
 * A house number, then a street-type word ("1801 East 18th Street", "2450 Grand Blvd., Suite 301"): a heuristic, which
 * a "1600 Genessee" slips past and a "1900 Building" does not trip.
 */
export function streetAddress(name: string): boolean {
  return /^\s*\d+\s+(?:\S+\s+)*?(?:st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive|ct|court|ln|lane|pkwy|parkway|pl|place|ter|terrace|hwy|highway|cir|circle|way|trail)\b/i.test(name);
}

/** Words that name a room or a kind of place, not any one venue. */
const GENERIC_VENUE_WORDS = new Set(
  "main grand great upper lower east west north south central auditorium auditoriums hall halls gallery galleries pavilion lobby stage theater theatre ballroom studio room atrium courtyard lawn garden gardens plaza patio rooftop terrace chapel annex library branch park center centre amphitheater amphitheatre arena online virtual".split(" "),
);

/** A venue name made only of generic words ("Galleries", "Main Auditorium"): a room the page named without its building. */
export function genericVenueName(name: string): boolean {
  const words = normalizeName(name).split(" ");
  return words[0] !== "" && words.every((w) => GENERIC_VENUE_WORDS.has(w));
}

/** Two normalized venue names that are one venue under any of sameVenue's three rules. */
function oneVenueName(a: string, b: string): boolean {
  return sameOrContained(a, b) || sameWordsReordered(a, b);
}

/**
 * Whether a normalized venue name goes by an alias entry: the same name, the same words in another
 * order, or the entry with a label added ("Bartle Exhibit Hall (A – E)" for "Bartle Exhibit Hall").
 * Never a name shorter than the entry, though contained in it (#77): "Kansas City" would be every
 * entry that starts with it. A short form in use ("Kauffman Center") is an entry of its own. A
 * generic entry ("Pavilion", "Main Auditorium") is that name alone (#91): a name that contains it
 * ("Swope Park Pavilion") is some other venue's room.
 */
function aliasName(name: string, entry: string): boolean {
  if (name === entry) return true;
  if (genericVenueName(entry)) return false;
  return sameWordsReordered(name, entry) || (name.length > entry.length && sameOrContained(entry, name));
}

function sameOrContained(a: string, b: string): boolean {
  const [shorter, longer] = byLength(a, b);
  return shorter !== "" && ` ${longer} `.includes(` ${shorter} `);
}

/**
 * The same words in another order. Not for a name with a letter or number label in it: "Studio A
 * Room B" and "Studio B Room A" are two rooms, though their words are the same.
 */
function sameWordsReordered(a: string, b: string): boolean {
  const words = (name: string) => name.split(" ").sort();
  const [x, y] = [words(a), words(b)];
  if ([...x, ...y].some((word) => word.length < 2 || /\p{N}/u.test(word))) return false;
  return x.join(" ") === y.join(" ");
}

/** The same primary page, whichever way its URL is written, and the same title; the date is not looked at. */
function samePageAndTitle(a: EventIdentity, b: EventIdentity): boolean {
  return samePage(a.primaryUrl, b.primaryUrl) && sameName(a.title, b.title);
}

/** Where a series name in front of a title ends: a bar, a colon, a dash, or a spaced hyphen. */
const TITLE_SEPARATOR = /\||:|–|—|\s-\s/gu;

/**
 * The same title, or one that is the other cut short at a word boundary: a page may bill an
 * event in full one week ("A / Orchestra and Choirs") and give only its lead title the next.
 */
function sameOrShortenedTitle(a: string, b: string): boolean {
  const [shorter, longer] = byLength(withoutAnnualCount(normalizeName(a)), withoutAnnualCount(normalizeName(b)));
  return shorter !== "" && sameOrCutShort(shorter, longer);
}

/** An annual's count in front of a normalized title ("6th annual", "sixth annual", "annual"), which one reading gives and another drops (#246). */
const ANNUAL_COUNT = /^(?:(?:\d+(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth) )?annual (?=\S)/u;

function withoutAnnualCount(name: string): string {
  return name.replace(ANNUAL_COUNT, "");
}

/**
 * The same or shortened title with a series name in front of the longer one: one reading of a page
 * may put the series first ("Pershing Lecture Series | A") where another does not. The shorter title
 * must start right after a separator in the longer, so two events in one series ("Series | A",
 * "Series | B") stay two. Only the same reading of one listing differs this way, so callers ask for
 * the same calendar date: a nearby date would fold "Open Mic" into Thursday's "Comedy Night: Open Mic".
 */
function sameTitleWithSeries(a: string, b: string): boolean {
  const [x, y] = [normalizeName(a), normalizeName(b)];
  const [short, longer] = x.length <= y.length ? [x, b] : [y, a];
  if (short === "") return false;
  return [...longer.matchAll(TITLE_SEPARATOR)].some((m) => sameOrCutShort(short, normalizeName(longer.slice(m.index + m[0].length))));
}

/**
 * Whether two titles are two forms of one title under the rules above, the same cut short or with a
 * series name in front, without being the same title (#75). A page may give an event's title in
 * full one week and its lead title the next; a refresh keeps the stored form rather than flap.
 */
export function variantTitles(a: string, b: string): boolean {
  return !sameName(a, b) && (sameOrShortenedTitle(a, b) || sameTitleWithSeries(a, b));
}

/**
 * Whether a text gives a title in full (#250), word for word as titles are compared (normalizeName),
 * among whatever else it says: a card linked whole gives its date and venue around its title.
 */
export function givesTitle(text: string, title: string): boolean {
  const name = normalizeName(title);
  return name !== "" && ` ${normalizeName(text)} `.includes(` ${name} `);
}

/** The two sides of a home game's title as the extraction rules write it, "Home vs Visitor". */
const SIDES = /^(\S.*?)\s+vs\.?\s+(\S.*)$/iu;

/**
 * Whether a text names an event's title, or, for a home game's title ("Kansas City Mavericks vs Rapid City Rush"),
 * both of its teams in either order: a schedule writes the game "Rapid City Rush @ Kansas City Mavericks", or gives
 * the two names on lines of their own under a theme night's heading.
 */
export function givesTitleOrTeams(text: string, title: string): boolean {
  const sides = SIDES.exec(title.trim());
  return givesTitle(text, title) || (sides !== null && givesTitle(text, sides[1]!) && givesTitle(text, sides[2]!));
}

/**
 * Whether what a link says names an event by its title (#250): the text gives the title, the title
 * gives the text, as a link on the lead title alone does, or the two are forms of one title (variantTitles).
 */
export function namesTitle(text: string, title: string): boolean {
  return givesTitle(text, title) || givesTitle(title, text) || variantTitles(text, title);
}

/**
 * Of two forms of one title, the one cut short of the other, the form the title rules in
 * prompts/extraction-rules.md prefer (#196, #217) when the words the longer adds are what those rules
 * strip: the event's venue at its end, with at most one word before it ("… Exhibition at Union
 * Station"), or a sponsor ("… Presented by …"). A title that is only its presenter ("EMAS Presents")
 * gives way to one that adds the act, which names the event where it named nothing. None otherwise,
 * and a refresh keeps the stored form (variantTitles). The answer depends on the pair alone, so a page
 * giving both forms in turn does not flap. The venues are the names the two readings give the venue.
 */
export function ruledTitle(a: string, b: string, venues: string[]): string | undefined {
  const [x, y] = [normalizeName(a), normalizeName(b)];
  const [[short, shorter], [long, longer]] = x.length <= y.length ? [[x, a], [y, b]] : [[y, b], [x, a]];
  if (short === "" || !long.startsWith(`${short} `)) return undefined;
  if (/(?:^| )presents$/u.test(short)) return longer;
  const added = long.slice(short.length + 1);
  if (/^(?:presented|sponsored) by /u.test(added)) return shorter;
  const atVenue = /^(?:\S+ )?at (.+)$/u.exec(added)?.[1];
  return atVenue !== undefined && venues.some((venue) => namesVenue(atVenue, venue)) ? shorter : undefined;
}

/**
 * Whether the normalized words after an "at" are a venue's name, one cut short of the other ("Union
 * Station" for "Union Station Kansas City"), and not only words for a kind of place. normalizeName again drops
 * the "the" in "at the Kauffman Center".
 */
function namesVenue(words: string, venue: string): boolean {
  const [said, name] = [normalizeName(words), normalizeName(venue)];
  return name !== "" && !genericVenueName(said) && sameOrCutShort(...byLength(said, name));
}

function sameOrCutShort(shorter: string, longer: string): boolean {
  return longer === shorter || longer.startsWith(`${shorter} `);
}

function byLength(a: string, b: string): [string, string] {
  return a.length <= b.length ? [a, b] : [b, a];
}

/** The local calendar date of an ISO date or date-time, as read. */
export function calendarDate(iso: string | undefined): string | undefined {
  return iso?.slice(0, 10);
}

/** Two stored dates on the same calendar date, and at the same HH:MM when both carry a time; two absent dates are the same too. */
export function sameMoment(a: string | undefined, b: string | undefined): boolean {
  if (calendarDate(a) !== calendarDate(b)) return false;
  const [x, y] = [timeOfDay(a), timeOfDay(b)];
  return x === undefined || y === undefined || x === y;
}

/** The HH:MM of a date-time as written (local, with its offset); none for a bare date. */
const timeOfDay = (iso: string | undefined) => (hasTime(iso) ? iso!.slice(11, 16) : undefined);

/** Whole days between two events' calendar dates; none when either has no date, which is as near as can be. */
export function daysApart(a: EventIdentity, b: EventIdentity): number {
  const [x, y] = [calendarDate(a.start), calendarDate(b.start)];
  if (x === undefined || y === undefined) return 0;
  return Math.abs(Date.parse(x) - Date.parse(y)) / DAY_MS;
}

/**
 * Whether two events' dates are within the fuzzy window of each other, or either has none. Two
 * dates apart by more are two occurrences: the same show on another night, not a date that moved.
 */
export function nearDates(a: EventIdentity, b: EventIdentity): boolean {
  return daysApart(a, b) <= FUZZY_DATE_WINDOW_DAYS;
}

/**
 * A nearby date, the same or shortened title (or, on the same date, that title with a series name in
 * front), and the same venue. Dates are compared first, as the cheapest test: folding compares every
 * pair of records. Two listings one page links to own pages of their own are not one (listedApart).
 */
function sameEventFuzzily(a: EventIdentity, b: EventIdentity, aliases: VenueAliases): boolean {
  if (a.venue === undefined || b.venue === undefined || a.start === undefined || b.start === undefined) return false;
  return (
    nearDates(a, b) &&
    (sameOrShortenedTitle(a.title, b.title) || (calendarDate(a.start) === calendarDate(b.start) && sameTitleWithSeries(a.title, b.title))) &&
    sameVenue(a.venue, b.venue, aliases) &&
    !listedApart(a, b)
  );
}

/**
 * Whether one page lists the two as separate things (#352): under two titles, on two dates, each linking an own page
 * of its own. A comic's New Year's Eve show ("J. Chris Newberg Comedy & Jazz NYE", Dec 31) and their own nights after
 * it ("J. Chris Newberg", Jan 1–2) are two events, though one title is the other cut short and the dates are a day
 * apart. The same title, one date, one own page, or a record with none leaves it to the fuzzy match.
 */
function listedApart(a: EventIdentity, b: EventIdentity): boolean {
  return (
    onSamePage(a, b) &&
    !sameName(a.title, b.title) &&
    calendarDate(a.start) !== calendarDate(b.start) &&
    a.eventUrl !== undefined &&
    b.eventUrl !== undefined &&
    !sameOwnPage(a, b)
  );
}

/**
 * Two records that both give an end, on one calendar date, with the same or shortened title at the
 * same venue (#68), whatever their starts: a limited run is named by when it closes, and one source
 * gives an exhibition's opening, another the day it listed it, and a third no start at all. A time
 * on the end is not compared. A record with no venue never qualifies, so the same closing date at
 * two venues stays two events. The title is the same or cut short only, not one with a series name
 * in front: that form belongs to one reading of one listing, which the fuzzy match takes on one date.
 */
function sameEndDate(a: EventIdentity, b: EventIdentity, aliases: VenueAliases): boolean {
  if (a.venue === undefined || b.venue === undefined) return false;
  return sameEnd(a, b) && sameOrShortenedTitle(a.title, b.title) && sameVenue(a.venue, b.venue, aliases);
}

/** Two sides joined by vs, v, @ or at, with or without a period, in any case: a game's title. The second side is captured. */
const MATCHUP = /^\S.*?(?:\s(?:vs?\.?|at)\s|\s*@\s*)(\S.*)$/iu;

/**
 * Two one-off sports records on one calendar date at the same venue, both titled as a matchup
 * (#227): a club's schedule writes one game "Sporting KC vs Austin" one week, "Kansas City vs
 * Austin" or "Sporting Kansas City vs. Austin FC" another, and a home game "Visitor @ Home". The
 * team names are not compared, since no rule tells a club's names apart from another's; one venue
 * holds one game a day. Two times that differ are a doubleheader, two games. A recurring record or a
 * limited run is never a game.
 */
function sameGame(a: EventIdentity, b: EventIdentity, aliases: VenueAliases): boolean {
  if (!isGame(a, aliases) || !isGame(b, aliases)) return false;
  return calendarDate(a.start) !== undefined && sameMoment(a.start, b.start) && sameVenue(a.venue!, b.venue!, aliases);
}

/**
 * A one-off sports record at a venue titled as a matchup. A title whose second side is the venue
 * ("Fan Fest at Children's Mercy Park") names a thing at the ground, not an opponent, so it is no game.
 */
function isGame(event: EventIdentity, aliases: VenueAliases): boolean {
  if (event.recurrence !== "one-off" || event.kind === undefined || normalizeName(event.kind) !== "sports" || event.venue === undefined) return false;
  const secondSide = MATCHUP.exec(event.title.trim())?.[1];
  return secondSide !== undefined && !sameVenue(secondSide, event.venue, aliases);
}

/**
 * Two recurring records at the same venue with the same title on any page, or with one title the
 * other cut short on the same primary page (#119): a market read from two hosts of its own site, or
 * a district's night under its short and full names on one page. A recurring record has no date, so
 * no rule that compares one reaches it. A shortened title joins only on one page: "Open Mic" and
 * "Open Mic Comedy" at one venue on two pages are two things. A record with no venue never
 * qualifies, and a dated record never matches under this rule: a month of a recurring event is
 * the month rule's.
 */
export function sameRecurringEvent(a: EventIdentity, b: EventIdentity, aliases: VenueAliases): boolean {
  if (a.recurrence !== "recurring" || b.recurrence !== "recurring" || a.venue === undefined || b.venue === undefined) return false;
  const titlesMatch = sameName(a.title, b.title) || (onSamePage(a, b) && sameOrShortenedTitle(a.title, b.title));
  return titlesMatch && sameVenue(a.venue, b.venue, aliases);
}

/**
 * Whether a recurring event's schedule says when, rather than only repeating one of the titles the
 * event goes by (#119): a reading of "First Friday" whose schedule is "First Friday" adds nothing;
 * "First Friday of every month" does. Compared like names: case and punctuation apart.
 */
export function scheduleSaysWhen(schedule: string | undefined, titles: readonly string[]): boolean {
  return schedule !== undefined && titles.every((title) => !sameName(schedule, title));
}

/** Whether two events both give an end, on one calendar date: two readings of one run, however their starts differ. */
export function sameEnd(a: EventIdentity, b: EventIdentity): boolean {
  return a.end !== undefined && b.end !== undefined && calendarDate(a.end) === calendarDate(b.end);
}

/**
 * For a sighting that names no venue, the known event with the same or shortened title, with or
 * without a series name in front, on the same calendar date, not expired. With one such event, it is
 * the match. With two or more, the one on the sighting's page is preferred, then the one on its
 * host, then the one whose own page is the sighting's (#77): a program's calendar and its venue's
 * list the same concert, and the venue-less twin the program's page made last week is on the
 * program's host. Where none of that narrows it to one, nothing can say which: the sighting is
 * ambiguous. A recurring event has no date, so it never qualifies; the sighting itself, when it is
 * a record among the known, is no candidate either.
 */
function candidateForVenueless<T extends EventIdentity>(sighting: EventIdentity, known: readonly T[]): Match<T> {
  const date = calendarDate(sighting.start);
  if (sighting.venue !== undefined || date === undefined) return NONE;
  const candidates = known.filter(
    (k) => k !== sighting && k.status !== "expired" && calendarDate(k.start) === date && (sameOrShortenedTitle(sighting.title, k.title) || sameTitleWithSeries(sighting.title, k.title)),
  );
  let pool = candidates;
  for (const prefer of [onSamePage, onSameHost, sameOwnPage]) {
    if (pool.length <= 1) break;
    const narrowed = pool.filter((k) => prefer(sighting, k));
    if (narrowed.length > 0) pool = narrowed;
  }
  if (pool.length === 1) return { kind: "matched", event: pool[0]!, rule: "venueless" };
  return candidates.length > 1 ? { kind: "ambiguous" } : NONE;
}

function onSamePage(a: EventIdentity, b: EventIdentity): boolean {
  return samePage(a.primaryUrl, b.primaryUrl);
}

function onSameHost(a: EventIdentity, b: EventIdentity): boolean {
  const host = hostOf(a.primaryUrl);
  return host !== undefined && host === hostOf(b.primaryUrl);
}

function sameOwnPage(a: EventIdentity, b: EventIdentity): boolean {
  return a.eventUrl !== undefined && b.eventUrl !== undefined && samePage(a.eventUrl, b.eventUrl);
}

/**
 * Two dated records with one own page on one calendar date, whose times agree when both give one
 * (#66): a detail or ticket page names one show, so a page that bills it under the act one week and
 * under its tour or "An Evening with" the next is read as the one event, whatever either reading
 * names as the venue. Same date only: an exhibition's page and a series page serve several, and a
 * matinee and an evening show share a page and a date but not a time. A recurring record has no
 * date and never qualifies.
 */
function sameOwnPageOnDate(a: EventIdentity, b: EventIdentity): boolean {
  if (a.start === undefined || b.start === undefined || a.recurrence === "recurring" || b.recurrence === "recurring") return false;
  return sameOwnPage(a, b) && sameMoment(a.start, b.start);
}
