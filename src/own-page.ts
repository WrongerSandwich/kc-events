/**
 * An event's own page read (#123, #133, #254; ADR 0009 amended): every upcoming event with an own page
 * has it read once, before curation, for the time, the price, the age limit, a description, and whether the page calls it
 * cancelled or postponed (#340, own-page-notice). The list stays the primary page; the own
 * page's quotes are kept beside the date and venue quotes.
 */
import { z } from "zod";
import type { RunConfig } from "./config.js";
import { MAX_AGES, MAX_PRICE, WEEKDAYS, type Event, type Weekday } from "./dataset.js";
import { comparable, EXTRACTION_TIMEOUT_MS, localIso, MAX_DESCRIPTION, MAX_QUOTE, MAX_VENUE, quotableText, quotedOn, withoutLinkMarkers, type PageReading } from "./extraction.js";
import { freeWithTicket, NO_FEE, plainlyFree } from "./free.js";
import { calendarDate } from "./identity.js";
import { statedNotice, type OwnPageNotice } from "./own-page-notice.js";
import { strictResponseFormat, thisRunLines } from "./model-request.js";
import type { CompletionRequest, FetchResult } from "./ports.js";
import { givesDays, orderedDays } from "./weekdays.js";

/**
 * A stored description at most this long is a list's line ("X performs with Y."), so an own page's
 * longer one replaces it (#133); a longer stored one stands.
 */
export const LISTING_LINE_LENGTH = 100;

/**
 * Reads in a row that took nothing from an own page before it is kept like any other read (#339). A box office can list an
 * event before its page carries any detail (the Kauffman Center's, 2026-12-02), so a read that took nothing is made again at
 * the next run; a page with nothing to give stops costing a call after this many.
 */
export const EMPTY_READS_KEPT = 3;

/** A kept read made more than this many days before the event's start is made once more as the date nears (#339). */
export const EARLY_READ_DAYS = 21;

/** How near the start, in days, a read made early (EARLY_READ_DAYS) is made once more (#339). */
export const NEAR_READ_DAYS = 14;

/**
 * What the model returns for one event's own page: its date and start time there, its price and age
 * limit as the page states them, each with the words they come from, and a description.
 */
export const ownPageReplySchema = z.object({
  date: z.string().nullable().describe("The date this page gives for the event, YYYY-MM-DD. Null when it gives none."),
  time: z.string().nullable().describe("The event's start time on that date, HH:MM 24-hour local. Null when the page gives none."),
  timeEvidence: z.string().nullable().describe("The exact text from the page body the date and time were read from. Null when there is no time."),
  price: z.string().nullable().describe('The price as the page states it: "Free", "$25", "$25–$45". Null when the page gives none.'),
  priceEvidence: z.string().nullable().describe("The exact text from the page body the price was read from. Null when there is no price."),
  ages: z.string().nullable().describe('The age limit as the page states it: "21+", "All ages". Null when the page gives none.'),
  agesEvidence: z.string().nullable().describe("The exact text from the page body the age limit was read from. Null when there is none."),
  days: z
    .array(z.enum(WEEKDAYS))
    .nullable()
    .describe("The weekdays a run of several weeks plays, when the page states them or lists its performances. Null when it gives only the span."),
  daysEvidence: z.string().nullable().describe("The exact text from the page body the weekdays were read from. Null when there are no days."),
  daysLink: z
    .number()
    .int()
    .nullable()
    .describe("When the page gives no weekdays: the number of a link on it to a page listing the run's performances with their dates. Null otherwise."),
  description: z
    .string()
    .nullable()
    .describe("One or two plain sentences on what the event is, from the page's own text only. Null when the page says nothing about it beyond its title."),
  notice: z
    .enum(["none", "cancelled", "postponed"])
    .describe("Whether this page says this event is cancelled, or postponed off the calendar's date. none when it says neither, and for a policy on cancelled events."),
  noticeEvidence: z.string().nullable().describe("The exact text from the page body that says it is cancelled or postponed. Null when notice is none."),
  noticeDate: z
    .string()
    .nullable()
    .describe("When the notice is about one date among several (one performance of a run): that date, YYYY-MM-DD. Null when it is about the whole event, or notice is none."),
});

/**
 * The reply for an event its list gave no venue (#267): the fields above and the venue, with its quote. Asked only of
 * such an event, so every other call stays the size it was.
 */
export const ownPageVenueReplySchema = ownPageReplySchema.extend({
  venue: z.string().nullable().describe("The place this event is held, as the page names it in this event's own details. Null when the page names none for it."),
  venueEvidence: z.string().nullable().describe("The exact text from the page body the venue was read from. Null when there is no venue."),
});

/** A reply as it is read: one without the notice fields (an older fake, a model leaving them out) gives no notice. */
const noticeDefaults = {
  notice: ownPageReplySchema.shape.notice.default("none"),
  noticeEvidence: ownPageReplySchema.shape.noticeEvidence.default(null),
  noticeDate: ownPageReplySchema.shape.noticeDate.default(null),
};
const readReplySchema = ownPageReplySchema.extend(noticeDefaults);
const readVenueReplySchema = ownPageVenueReplySchema.extend(noticeDefaults);

const ownPageResponseFormat = strictResponseFormat("event_page_details", ownPageReplySchema);
const ownPageVenueResponseFormat = strictResponseFormat("event_page_details", ownPageVenueReplySchema);

/**
 * Whether an event is a run already on, whose own page is read for no date and no time: one its list gives no start
 * (#323), or a run with a last day whose stored start is before the run's day (#336), whether the list still gives that
 * opening or the run kept it over a reading giving a later one. Its list date is the opening, past, so a time on it is
 * nothing a reader can use, and the own page's next performance is no disagreement with it.
 */
export function alreadyOn(event: Event, today: string): boolean {
  const start = calendarDate(event.start);
  return start === undefined || (event.end !== undefined && start < today);
}

/**
 * One call over one event's own page: the event page rules, this run's dates, and the event the
 * page is for, by title, venue and the date its list gave, or, for a run already on (alreadyOn), that it is, asking for
 * no date and no time: that the list gives only its last day (#323), or the day it opened (#336). A "ticket" call is over the ticket page
 * a run's own page links (#143), read for its days alone. A "venue" call is the own page's for an event its list gave a
 * cited date and no venue (#267), which asks for the venue too.
 */
export function buildOwnPageRequest(
  event: Event,
  page: FetchResult,
  reading: PageReading,
  rules: string,
  config: RunConfig,
  today: string,
  kind: "own" | "ticket" | "venue" = "own",
): CompletionRequest {
  const system = [
    rules,
    "",
    ...thisRunLines(config, today),
    `- Event: ${event.title}`,
    ...(event.venue !== undefined ? [`- Venue: ${event.venue}`] : []),
    ...(event.start === undefined
      ? [`- The calendar gives no date for this event, only its last day: it is already on. Leave date, time and timeEvidence null.`]
      : alreadyOn(event, today)
        ? [`- This run is already on: it opened ${calendarDate(event.start)}. Leave date, time and timeEvidence null.`]
        : [`- The calendar's date: ${calendarDate(event.start)}`]),
    ...(event.end !== undefined ? [`- The calendar's last day: ${calendarDate(event.end)}`] : []),
    ...(kind === "venue" ? [`- The calendar names no venue for this event: give its venue (venue, venueEvidence) as this page names it.`] : []),
    ...(kind === "ticket" ? [`- This page: the run's ticket page, linked from its own page, read for the weekdays it plays (days); leave the other fields null, and notice "none".`] : []),
  ].join("\n");
  return {
    model: config.models.extraction,
    stage: kind === "ticket" ? "ticket-page" : "own-page",
    messages: [
      { role: "system", content: system },
      { role: "user", content: `Page URL: ${page.finalUrl}\n\n${reading.text}` },
    ],
    responseFormat: kind === "venue" ? ownPageVenueResponseFormat : ownPageResponseFormat,
    // As long as a list page gets: a call past it costs only what the one page would give.
    timeoutMs: EXTRACTION_TIMEOUT_MS,
  };
}

/** A value read from an own page, with the words on it the value comes from. */
export interface Quoted<T = string> {
  value: T;
  quote: string;
}

/**
 * What an own page's reading gives the event: another date than the list's, which a person should
 * look at and from which nothing is taken; a reply that could not be read; or what it gives on the
 * list's date (or giving no date), each field only when it holds, with a line for each one left out
 * that is worth one. A time comes only on the list's date, with a quote on the page that gives that
 * time, so a run already on (alreadyOn: no start, #323, or one opened before today, #336) takes none, and its page's date is not read; a price or an age limit only with a quote on the page that states it (ADR 0002). One that
 * fails that, a time that does not exist, or a value past its cap, is left out. A description, written
 * as the list's is, carries no quote. A venue is read only when asked for (wantsVenue, #267), and taken only with a
 * quote on the page that names it; one asked for and not taken is a line. A page that says the event is cancelled or
 * postponed (statedNotice, #340) gives that and nothing else: a cancellation only on the list's date, since a page giving
 * another may be about another night, and a postponement whatever date the page now gives, since a new one is the point.
 * A disagreement carries the line for a notice not taken.
 */
export type OwnPageReading =
  | { kind: "disagrees"; date: string; problem?: string }
  | { kind: "called-off"; notice: OwnPageNotice }
  | { kind: "unreadable" }
  | { kind: "read"; start?: Quoted; price?: Quoted; ages?: Quoted; venue?: Quoted; days?: Quoted<Weekday[]>; ticketPage?: string; description?: string; problems: string[] };

export function readOwnPageReply(
  value: unknown,
  event: Event,
  reading: PageReading,
  { timezone, today }: { timezone: string; today: string },
  wantsVenue = false,
): OwnPageReading {
  const parsed = (wantsVenue ? readVenueReplySchema : readReplySchema).safeParse(value);
  if (!parsed.success) return { kind: "unreadable" };
  const venueReply = wantsVenue ? (parsed.data as z.infer<typeof readVenueReplySchema>) : undefined;
  const reply = parsed.data;
  // A run already on (#323, #336) has no list date to disagree with or to set a time on: its page's date and time are not taken.
  const day = alreadyOn(event, today) ? undefined : reply.date?.trim();
  const disagrees = day !== undefined && day !== "" && day !== calendarDate(event.start);
  const quotable = quotableText(reading);
  const unmarked = unmarkedIn(reading);
  const noticed = statedNotice({ says: reply.notice, quote: unmarked(reply.noticeEvidence), date: reply.noticeDate?.trim() || undefined }, event, quotable);
  if (noticed.notice !== undefined) {
    const aboutThisDate = !disagrees || noticed.notice.says === "postponed" || reply.noticeDate?.trim() === calendarDate(event.start);
    if (aboutThisDate) return { kind: "called-off", notice: noticed.notice };
    return { kind: "disagrees", date: day!, problem: `says "${noticed.notice.quote}", but for another date; the event stands` };
  }
  if (disagrees) return { kind: "disagrees", date: day!, ...(noticed.problem !== undefined ? { problem: noticed.problem } : {}) };
  const problems: string[] = noticed.problem !== undefined ? [noticed.problem] : [];

  const time = day ? ownPageTime(reply.time, unmarked(reply.timeEvidence), day, quotable, timezone) : {};
  if (time.problem !== undefined) problems.push(`${time.problem}; no time taken`);
  const stated = (given: string | null, evidence: string | null, cap: number, noun: string): Quoted | undefined => {
    const value = unmarked(given);
    const quote = unmarked(evidence);
    if (!value || !quote) return undefined;
    const problem =
      value.length > cap
        ? `its ${noun} ran past the ${cap}-character cap`
        : quote.length > MAX_QUOTE
          ? `its ${noun} quote ran past the ${MAX_QUOTE}-character cap`
          : !quotedOn(quote, quotable)
            ? `quoted "${quote}" for its ${noun}, which is not on the page`
            : !statesValue(quote, value)
              ? `quoted "${quote}" for its ${noun}, which does not give "${value}"`
              : undefined;
    if (problem === undefined) return { value, quote };
    problems.push(`${problem}; no ${noun} taken`);
    return undefined;
  };
  const statedPrice = stated(reply.price, reply.priceEvidence, MAX_PRICE, "price");
  const condition = statedPrice && freeCondition(statedPrice, reading.text);
  if (condition !== undefined) problems.push(`${condition}; no price taken`);
  const price = condition === undefined ? statedPrice : undefined;
  const ages = stated(reply.ages, reply.agesEvidence, MAX_AGES, "age limit");
  const venue = venueReply && stated(venueReply.venue, venueReply.venueEvidence, MAX_VENUE, "venue");
  // A venue given and not held has its line from stated; one not given at all gets this one.
  if (venueReply && (!unmarked(venueReply.venue) || !unmarked(venueReply.venueEvidence))) problems.push("named no venue for it; no venue taken");
  const days = event.recurrence === "limited-run" ? statedDays(reply, quotable, unmarked, problems) : undefined;
  const ticketPage = event.recurrence === "limited-run" && days === undefined ? linkedPage(reply.daysLink, reading, problems) : undefined;
  const description = unmarked(reply.description);
  const describes = description !== "" && description.length <= MAX_DESCRIPTION;
  if (description.length > MAX_DESCRIPTION) problems.push(`its description ran past the ${MAX_DESCRIPTION}-character cap; no description taken`);
  return {
    kind: "read",
    ...(time.start !== undefined ? { start: time.start } : {}),
    ...(price !== undefined ? { price } : {}),
    ...(ages !== undefined ? { ages } : {}),
    ...(venue !== undefined ? { venue } : {}),
    ...(days !== undefined ? { days } : {}),
    ...(ticketPage !== undefined ? { ticketPage } : {}),
    ...(describes ? { description } : {}),
    problems,
  };
}

/**
 * What a run's ticket page, followed from its own page (#143), gives: its days with their quote, or nothing, with a
 * line for each problem worth one. Its date, time, price and the rest are the own page's to give, so they are not read.
 */
export function readTicketPageReply(value: unknown, reading: PageReading): { kind: "unreadable" } | { kind: "read"; days?: Quoted<Weekday[]>; problems: string[] } {
  const parsed = readReplySchema.safeParse(value);
  if (!parsed.success) return { kind: "unreadable" };
  const problems: string[] = [];
  const unmarked = unmarkedIn(reading);
  const days = statedDays(parsed.data, quotableText(reading), unmarked, problems);
  return { kind: "read", ...(days !== undefined ? { days } : {}), problems };
}

/**
 * The weekdays a reply gives a run, in week order and each once, with a quote on the page that names each of them
 * (givesDays); none when it gives none, or every day of the week, which is what a run without days already means, or
 * when the quote fails, with a line saying why.
 */
function statedDays(
  reply: z.infer<typeof ownPageReplySchema>,
  quotable: string,
  unmarked: (text: string | null) => string,
  problems: string[],
): Quoted<Weekday[]> | undefined {
  const quote = unmarked(reply.daysEvidence);
  if (reply.days === null || reply.days.length === 0 || !quote) return undefined;
  const days = orderedDays(reply.days);
  const problem =
    days.length === WEEKDAYS.length
      ? "named every day of the week"
      : quote.length > MAX_QUOTE
        ? `its days quote ran past the ${MAX_QUOTE}-character cap`
        : !quotedOn(quote, quotable)
          ? `quoted "${quote}" for its days, which is not on the page`
          : !givesDays(quote, days)
            ? `quoted "${quote}" for its days, which does not give ${days.join(", ")}`
            : undefined;
  if (problem === undefined) return { value: days, quote };
  problems.push(`${problem}; no days taken`);
  return undefined;
}

/** The page a reply's link number names, or none, with a line when the page has no such link. */
function linkedPage(link: number | null, reading: PageReading, problems: string[]): string | undefined {
  if (link === null) return undefined;
  const url = reading.links[link - 1];
  if (url === undefined) problems.push(`named link ${link} for its performances, which the page does not have; not followed`);
  return url;
}

/** The start an own page's time and quote give on the list's date, or why they give none when that is worth a line. */
function ownPageTime(time: string | null, quote: string, day: string, quotable: string, timezone: string): { start?: Quoted; problem?: string } {
  if (!time?.trim() || !quote) return {};
  const at = localIso(day, time, timezone);
  if (at.problem !== undefined || at.iso === undefined) return { problem: at.problem ?? `"${time}" is not a real time` };
  if (quote.length > MAX_QUOTE) return { problem: `its time quote ran past the ${MAX_QUOTE}-character cap` };
  if (!quotedOn(quote, quotable)) return { problem: `quoted "${quote}" for its time, which is not on the page` };
  if (!givesTime(quote, at.iso.slice(11, 16))) return { problem: `quoted "${quote}" for its time, which does not give ${time.trim()}` };
  return { start: { value: at.iso, quote } };
}

/** A reply's text with the page's link markers taken out and trimmed; "" for none. */
function unmarkedIn(reading: PageReading): (text: string | null) => string {
  return (text) => (text === null ? "" : withoutLinkMarkers(text, reading.links.length).trim());
}

/**
 * Whether a quote states a value as the page wrote it: the value is in the quote, compared as a quote
 * is with its page and with no whitespace counted, so "$25 – $45" is in "Tickets $25-$45". A quote saying there is no
 * fee or charge ("has no entry fee", "There is no fee.", "no cover charge") states "Free" (#263).
 */
export function statesValue(quote: string, value: string): boolean {
  const bare = (text: string) => comparable(text).replace(/\s/g, "");
  if (value.trim().toLowerCase() === "free" && NO_FEE.test(quote) && !/\$\s?\d/.test(quote)) return true;
  return bare(quote).includes(bare(value));
}

/**
 * Why a price of plain "Free" does not hold (#101), or undefined when it does or the price says something else: its own
 * quote puts a condition on it ("free unless noted"), or the page does elsewhere, where a quote of "FREE" alone hides
 * it ("FREE with zoo admission"). A price that carries its condition ("Free with zoo admission") is what the page says.
 */
function freeCondition(price: Quoted, text: string): string | undefined {
  if (!plainlyFree(price.value)) return undefined;
  if (!plainlyFree(price.quote)) return `quoted "${price.quote}" for its price, which does not say it is free to everyone`;
  const withTicket = freeWithTicket(text);
  return withTicket === undefined ? undefined : `quoted "${price.quote}" for its price, but the page says "${withTicket}"`;
}

/**
 * Whether a quote gives a clock time (HH:MM, 24-hour) as a page would write it: the hour on a
 * 12-hour clock with the right am or pm, its minutes left off only on the hour ("7:00 pm", "7pm",
 * "7 p.m." for 19:00), or with its minutes after a colon or point and no am or pm ("19:00", "7.00").
 * A bare number is not taken for an hour, so a quote of the date alone ("October 12") does not cite
 * noon, and "7 pm" does not cite 07:00.
 */
export function givesTime(quote: string, time: string): boolean {
  const [hour, minutes] = [Number(time.slice(0, 2)), time.slice(3, 5)];
  const h12 = String(hour % 12 || 12);
  const minute = `[:.]${minutes}(?!\\d)`;
  const meridiem = `\\s?[ap]\\.?\\s?m\\b`;
  const marked = `${h12}(?:${minute})${minutes === "00" ? "?" : ""}\\s?${hour < 12 ? "a" : "p"}\\.?\\s?m\\b`;
  const clock = `(?:${[...new Set([h12, String(hour), String(hour).padStart(2, "0")])].join("|")})${minute}(?!${meridiem})`;
  return new RegExp(`(?<![\\d:.])(?:${marked}|${clock})`, "i").test(quote) || rangeStarts(quote).includes(time);
}

/**
 * A range with am or pm on its end hour alone ("6-7 pm", "3-7 p.m.", "6\n- 7 pm"), so a start only the end marks
 * (#263). A line break may fall either side of the dash. A day number is no start: one after a month ("Nov. 6 – 7 pm")
 * or a slash ("11/6 - 7 pm") is the date the time is on.
 */
const HALF_MARKED_RANGE =
  /(?<![\d:./])(?<!\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*)(\d{1,2})(?:[:.](\d{2}))?\s*[-–—]\s*(\d{1,2})(?:[:.]\d{2})?\s?([ap])\.?\s?m\b/gi;

/**
 * The starts (HH:MM, 24-hour) of the ranges a quote writes with am or pm on the end hour alone. The start takes the
 * end's am or pm, save that a start after the end on a 12-hour clock before a pm end is am: "11–1 pm" starts at 11:00,
 * "12–2 pm" at noon. Both hours must be on a 12-hour clock, so "13-14 pm" is no range.
 */
function rangeStarts(quote: string): string[] {
  return [...quote.matchAll(HALF_MARKED_RANGE)].flatMap(([, start, minutes = "00", end, meridiem = ""]) => {
    const [from, to] = [Number(start), Number(end)];
    if (from < 1 || from > 12 || to < 1 || to > 12) return [];
    const crossesNoon = from % 12 > to % 12;
    const pm = meridiem.toLowerCase() === "p" && !crossesNoon;
    return [`${String((from % 12) + (pm ? 12 : 0)).padStart(2, "0")}:${minutes}`];
  });
}
