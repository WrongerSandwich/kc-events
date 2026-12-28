/**
 * Extraction: one fetched page plus the extraction rules go to the model, candidate events come
 * back, and each candidate becomes an event under cite-or-drop.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import type { RunConfig } from "./config.js";
import { citedDate, ownPageAllowed, WEEKDAYS, type Event, type RecurrenceClass, type Weekday } from "./dataset.js";
import { linkTarget } from "./discovery.js";
import { onHost, samePage, sameSite } from "./hosts.js";
import { calendarDate, givesTitle, givesTitleOrTeams, namesTitle } from "./identity.js";
import { strictResponseFormat, thisRunLines } from "./model-request.js";
import type { CompletionRequest, FetchResult, ModelStage } from "./ports.js";
import type { Source } from "./registry.js";
import { deriveRecurrence } from "./recurrence.js";
import { toKind, toNeighborhood } from "./taxonomy.js";
import { fromLocal, shiftDate, toLocalIso } from "./time.js";
import { quotedSpan, statesMonthDay } from "./date-span.js";
import { namesWeekOfMonth, orderedDays, statedDays, statesDays } from "./weekdays.js";

/** A page body longer than this is cut before it reaches the model; venue calendars rarely need more, link markers included. */
export const MAX_PAGE_CHARS = 70_000;

/**
 * A whole anchor element: its attributes (group 1), read one at a time so a quoted value holding ">"
 * cannot end the tag early, and its content (group 2), which stops at the next anchor's start so
 * an unclosed anchor can neither swallow the next one's text nor take its number.
 */
const ANCHOR = /<a\b((?:\s+[^\s<>"'=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s<>"']+))?)*)\s*\/?>((?:(?!<a\b)[\s\S])*?)<\/a\s*>/gi;
const HREF = /\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/i;
/** A number in brackets, as `readPage` writes after a link, with any space before it. */
const BRACKETED_NUMBER = /\s*\[(\d+)\]/g;

const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** A clock time, 00:00 to 23:59; a one-digit hour is padded before use. */
const LOCAL_TIME = /^([01]?\d|2[0-3]):[0-5]\d$/;

/**
 * What the extraction model returns for one page. Everything is required and nullable rather
 * than optional so the generated JSON schema is valid in strict mode. Dates and times are
 * local wall-clock strings; the run attaches the configured timezone.
 */
export const candidateSchema = z.object({
  title: z.string().describe("The event's title as the page gives it, without the venue name appended."),
  startDate: z.string().nullable().describe("First (or only) date, YYYY-MM-DD, read from the page body. Null when the page gives none."),
  startTime: z.string().nullable().describe("Show or start time on the first date, HH:MM 24-hour local. Null when the page gives none."),
  endDate: z.string().nullable().describe("Last date of a multi-date run, YYYY-MM-DD. Null for a single date."),
  endTime: z.string().nullable().describe("End time on the last date, HH:MM, when the page gives one."),
  schedule: z
    .string()
    .nullable()
    .describe('For something that repeats with no end date (weekly trivia, a monthly market): how it repeats, as a short phrase from the page, e.g. "Every Tuesday, 7pm". Null otherwise.'),
  venue: z.string().nullable().describe("The venue name as the page gives it. Null when the page does not name one."),
  neighborhood: z
    .string()
    .nullable()
    .describe(
      "The neighborhood from the Neighborhoods list under This run that the venue's address or location falls in. When none fits, the neighborhood or city the address is in. Null when the page gives no address or location and the venue is not the source's own.",
    ),
  outsideGeography: z.boolean().describe("True when the page places the event outside the Geography under This run."),
  kind: z.string().describe("One kind from the Kinds list under This run; other when none fits."),
  eventLink: z
    .number()
    .int()
    .nullable()
    .describe("The number in brackets after the link on this page that goes to this event's own page (its details or tickets): 12 for \"[12]\". Null when the event has no link of its own."),
  dateEvidence: z.string().nullable().describe("The exact text from the page body the dates and times were read from. Null when there is none."),
  venueEvidence: z.string().nullable().describe("The exact text from the page body the venue was read from. Null when there is none."),
  notice: z.enum(["none", "cancelled", "postponed"]).describe("Whether the page says the event is cancelled or postponed."),
  description: z
    .string()
    .nullable()
    .describe("One or two plain sentences on what the event is, from the page's own text only. Null when the page says nothing about it beyond its listing line."),
  days: z
    .array(z.enum(WEEKDAYS))
    .nullable()
    .describe(
      'For a dated run of more than a few days whose date text names the weekdays it plays ("Wednesdays, Oct. 7-28", "Thursdays through Oct 25"): those weekdays. Null when the text gives only the span, for a one-off, for a recurring thing, and when the run plays every day.',
    ),
});

/**
 * What the page lists that starts after the horizon, which the rules leave out of the events (#264): a
 * page whose every event is past the horizon still lists something, and how far it lists.
 */
export const afterHorizonSchema = z.object({
  listed: z.boolean().describe("True when the page lists at least one event starting after the Horizon under This run, which are left out of events."),
  latestStart: z.string().nullable().describe("The latest start date, YYYY-MM-DD, among the events the page lists after the horizon. Null when it lists none."),
});

/** The reply as the model is asked for it, every field required for strict mode. */
const strictReplySchema = z.object({ events: z.array(candidateSchema), afterHorizon: afterHorizonSchema });

/** The reply as it is read: one without `afterHorizon` (an older fake, a model leaving it out) lists nothing after the horizon. */
export const extractionReplySchema = strictReplySchema.extend({ afterHorizon: afterHorizonSchema.default({ listed: false, latestStart: null }) });

/**
 * The latest start among what a reply says the page lists after the horizon (#264), when it lists anything
 * there. A page that does reaches past the horizon whatever date it gives, so one that is no date, or not
 * after `lastDay`, reads as the horizon's next day.
 */
export function afterHorizonOf(reported: z.infer<typeof afterHorizonSchema>, lastDay: string): string | undefined {
  if (!reported.listed) return undefined;
  const { latestStart } = reported;
  return latestStart !== null && LOCAL_DATE.test(latestStart) && latestStart > lastDay ? latestStart : shiftDate(lastDay, 1);
}

/** The longest description the model may write for an event, from a list or an event's own page. */
export const MAX_DESCRIPTION = 300;

/** The longest quote the model may give for a date, a venue, or an own page's time. */
export const MAX_QUOTE = 500;

/** The longest venue name the model may give, from a list or an event's own page (#267). */
export const MAX_VENUE = 150;

/**
 * The longest each free-text field the model writes may be, so one runaway page cannot grow the
 * dataset past what the site will build. Checked candidate by candidate rather than in the response
 * format, so one long candidate costs only itself and no provider's strict mode has to accept a
 * length keyword.
 */
export const cappedCandidateSchema = candidateSchema.extend({
  title: z.string().max(200),
  venue: z.string().max(MAX_VENUE).nullable(),
  description: z.string().max(MAX_DESCRIPTION).nullable(),
  // Each part of a two-part date quote is held to the cap, not the two joined (#337).
  dateEvidence: z
    .string()
    .nullable()
    .superRefine((quote, ctx) => {
      if (quote !== null && !dateQuoteWithinCap(quote))
        ctx.addIssue({ code: "too_big", origin: "string", maximum: MAX_QUOTE, inclusive: true, input: quote });
    }),
  venueEvidence: z.string().max(MAX_QUOTE).nullable(),
  schedule: z.string().max(200).nullable(),
});

/** The first field of the candidate that runs past its cap, and the cap, or undefined when none does. */
export function overCap(candidate: Candidate): { field: string; cap: number } | undefined {
  const parsed = cappedCandidateSchema.safeParse(candidate);
  const issue = parsed.success ? undefined : parsed.error.issues.find((i) => i.code === "too_big");
  return issue ? { field: String(issue.path[0]), cap: Number(issue.maximum) } : undefined;
}

export type Candidate = z.infer<typeof candidateSchema>;

/** Two minutes for one page; a call past it costs only its page, not the weekly run's time budget. */
export const EXTRACTION_TIMEOUT_MS = 120_000;

/** The strict JSON schema sent as the response format on every extraction call. */
export const extractionResponseFormat = strictResponseFormat("extracted_events", strictReplySchema);

/** What every extraction call and every candidate in one run shares. */
export interface ExtractionContext {
  config: RunConfig;
  /** The extraction rules document, the first editorial surface. */
  rules: string;
  /** The run's local date, so relative dates on the page resolve. */
  today: string;
  /** The run's start, stamped as first-seen and last-verified. */
  nowIso: string;
  /** The controlled neighborhood list: every region's neighborhoods, then the catch-all. */
  neighborhoods: string[];
}

/** Where a page came from: a registry source, or a discovery search that led to it. */
export type PageOrigin = { lane: "registry"; source: Source } | { lane: "discovery"; query: string };

/** The stages that read a page for its events: the registry lane, a discovery lead, a re-verification. */
export type ExtractionStage = Extract<ModelStage, "extraction" | "discovery" | "reverification">;

export function buildExtractionRequest(
  page: FetchResult,
  reading: PageReading,
  origin: PageOrigin,
  context: ExtractionContext,
  stage: ExtractionStage,
): CompletionRequest {
  const { config, rules, today, neighborhoods } = context;
  const sourceLines =
    origin.lane === "registry"
      ? [
          `- Source: ${origin.source.name} (${origin.source.kind}, ${origin.source.neighborhood})`,
          ...(origin.source.checkHints ? [`- Source hints: ${origin.source.checkHints}`] : []),
        ]
      : [`- Source: none; this page was found by the web search "${origin.query}"`];
  const system = [
    rules,
    "",
    ...thisRunLines(config, today),
    `- Geography: ${config.geography}`,
    `- Kinds: ${config.kinds.join(", ")}`,
    `- Neighborhoods: ${neighborhoods.join(", ")}`,
    ...sourceLines,
  ].join("\n");
  const user = `Page URL: ${page.finalUrl}\n\n${reading.text}`;
  return {
    model: config.models.extraction,
    stage,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    responseFormat: extractionResponseFormat,
    timeoutMs: EXTRACTION_TIMEOUT_MS,
  };
}

/** A page as the model reads it: its text, with each followable link marked by number, and what the numbers lead to. */
export interface PageReading {
  text: string;
  /** Link n on the page is `links[n - 1]`. */
  links: string[];
  /** What link n says, each distinct text it is linked under (#250): `linkTexts[n - 1]`, empty for a link with no text. */
  linkTexts: string[][];
  /** The text ran past `MAX_PAGE_CHARS` and was cut, so the run report can name the page (#226). */
  truncated?: true;
}

/**
 * The page's text with every link a reader could follow kept as a number in brackets after the
 * linked text ("Cheekface [12]"), the same URL getting the same number wherever it is linked. The
 * model names an event's own page by number, so it never writes a URL. Not numbered: the page
 * itself (as fetched or as it redirected), and anything `linkTarget` rules out (assets, ignored
 * and aggregator hosts). The page's schema.org events follow the text, numbered the same way (see
 * `eventDataSection`). A feed has no anchors and is passed through. A JSON answer carrying HTML is
 * read as that HTML (see `htmlInJson`).
 */
export function readPage(page: FetchResult, config: RunConfig): PageReading {
  const body = htmlInJson(page.body) ?? page.body;
  if (!isHtml(body)) return cappedReading(body, [], []);
  const links: string[] = [];
  const linkTexts: string[][] = [];
  const linkNumber: LinkNumber = (href, text) => {
    const link = linkTarget(href, page, config);
    if (link === undefined || samePage(link, page.url) || samePage(link, page.finalUrl)) return undefined;
    let n = links.indexOf(link) + 1;
    if (n === 0) {
      links.push(link);
      n = linkTexts.push([]);
    }
    if (text !== "" && !linkTexts[n - 1]!.includes(text)) linkTexts[n - 1]!.push(text);
    return n;
  };
  const marked = withoutScripts(body).replace(ANCHOR, (_, attributes: string, content: string) => {
    const href = attributes.match(HREF);
    const n = href ? linkNumber(href[1] ?? href[2] ?? href[3] ?? "", anchorText(content)) : undefined;
    // Spaced as the tags were, so adjacent anchors do not run together once the tags are gone.
    return n === undefined ? ` ${content} ` : ` ${content} [${n}] `;
  });
  const section = eventDataSection(body, linkNumber, config.timezone);
  return cappedReading(section ? `${htmlText(marked)}\n\n${section}` : htmlText(marked), links, linkTexts);
}

/** What an anchor says, on one line: its text, or, for an image with no text, the image's alt text. */
function anchorText(content: string): string {
  const text = htmlText(content).replace(/\s+/g, " ");
  if (text !== "") return text;
  const alts = [...content.matchAll(/<img\b[^>]*?\salt\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((m) => decoded(m[1] ?? m[2] ?? ""));
  return alts.join(" ").replace(/\s+/g, " ").trim();
}

/**
 * The HTML in a body that is a JSON object, as a calendar paging by script fetches its later pages
 * (#226): every top-level string that is HTML, in order. Undefined for any other body, JSON with no
 * HTML in it included, which is read as it is.
 */
function htmlInJson(body: string): string | undefined {
  if (!body.trimStart().startsWith("{")) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const html = Object.values(value).filter((field): field is string => typeof field === "string" && isHtml(field));
  return html.length > 0 ? html.join("\n") : undefined;
}

/** A reading of this text, capped, marked truncated when the cap cut it. */
function cappedReading(text: string, links: string[], linkTexts: string[][]): PageReading {
  return text.length > MAX_PAGE_CHARS ? { text: capped(text), links, linkTexts, truncated: true } : { text, links, linkTexts };
}

/** The number a link to this href is marked with, given the first time it is asked for, with what the link says kept beside it; undefined for a link not marked. */
type LinkNumber = (href: string, text: string) => number | undefined;

function isHtml(body: string): boolean {
  return /<\s*(!doctype|html|body|div)\b/i.test(body);
}

function withoutScripts(body: string): string {
  return body.replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ");
}

/**
 * A whole tag: its name, then its attributes read one at a time, so a quoted value holding ">" (a
 * utility class such as `[&>span]:underline`) cannot end it early and spill the rest into the text. A
 * quoted value stops at a "<", so a quote left open cannot run on through the text and the tags after it.
 */
const TAG = /<\/?[a-z][^\s<>/]*(?:\s+[^\s<>"'=]+(?:\s*=\s*(?:"[^"<]*"|'[^'<]*'|[^\s<>"']+))?)*\s*\/?>/gi;

/** HTML becomes readable text, as does a JSON answer carrying HTML; anything else (an ICS or RSS feed) is passed through. All are capped. */
export function pageText(raw: string): string {
  const body = htmlInJson(raw) ?? raw;
  return capped(isHtml(body) ? htmlText(body) : body);
}

/** HTML as the lines of text a browser would show, uncapped. */
function htmlText(body: string): string {
  return decoded(withoutTags(withoutScripts(body).replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr|section|article|header|footer)>/gi, "\n")))
    .replace(/[ \t ]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

/** Every tag made a space: whole tags first, then whatever a malformed one left. */
function withoutTags(html: string): string {
  return html.replace(TAG, " ").replace(/<[^>]+>/g, " ");
}

function decoded(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, decodeCharacterReference);
}

/** Text longer than the cap is cut at the end of the last line that fits, so no line is left half read. */
function capped(text: string, cap = MAX_PAGE_CHARS, mark = "\n[page truncated]"): string {
  if (text.length <= cap) return text;
  const lineEnd = text.lastIndexOf("\n", cap);
  return `${text.slice(0, lineEnd > 0 ? lineEnd : cap)}${mark}`;
}

/** An `application/ld+json` script's opening tag; its body runs to the next `</script`, found by `indexOf`, so no unclosed script costs a rescan. */
const LD_JSON_OPENING = /<script\b[^<>]{0,500}?\btype\s*=\s*["']?application\/ld\+json\b[^<>]{0,500}>/gi;
/** The most of an event's own description the section carries; the model writes two sentences from it. */
const MAX_EVENT_DATA_DESCRIPTION = 300;
/** The most the section takes of the reading, so a page listing its whole year in code (Replay Lounge: 145 events) leaves room for its text. */
export const MAX_EVENT_DATA_CHARS = 20_000;

/**
 * The page's schema.org events (its `application/ld+json` scripts), one line each: name and its link's
 * number, start and end as local wall-clock times, place, and description. Calendars often give the
 * time or the blurb only there (#98), and the text drops scripts. Undefined when the page has none.
 */
function eventDataSection(body: string, linkNumber: LinkNumber, timeZone: string): string | undefined {
  const events: Record<string, unknown>[] = [];
  for (const opening of body.matchAll(LD_JSON_OPENING)) {
    const start = opening.index + opening[0].length;
    const end = body.indexOf("</script", start);
    if (end === -1) break;
    try {
      collectEvents(JSON.parse(body.slice(start, end)), events);
    } catch {
      // A script that is not JSON says nothing the model could use.
    }
  }
  const lines = new Set(events.map((event) => eventDataLine(event, linkNumber, timeZone)).filter((line) => line !== undefined));
  if (lines.size === 0) return undefined;
  return capped(["Event data in the page's code (schema.org)", ...lines].join("\n"), MAX_EVENT_DATA_CHARS, "\n[event data truncated]");
}

/** Every object typed as an event (Event, MusicEvent, TheaterEvent, and so on), wherever it sits; an event's own parts are not walked. */
function collectEvents(value: unknown, into: Record<string, unknown>[]): void {
  if (Array.isArray(value)) {
    for (const item of value) collectEvents(item, into);
    return;
  }
  if (value === null || typeof value !== "object") return;
  const types: unknown[] = ([] as unknown[]).concat((value as Record<string, unknown>)["@type"]);
  if (types.some((type) => typeof type === "string" && /Event$/.test(type))) into.push(value as Record<string, unknown>);
  else for (const child of Object.values(value)) collectEvents(child, into);
}

/** One event's line, or undefined for one with no name or no start. */
function eventDataLine(event: Record<string, unknown>, linkNumber: LinkNumber, timeZone: string): string | undefined {
  const name = plainText(event.name);
  const start = localDateTime(plainText(event.startDate), timeZone);
  if (!name || !start) return undefined;
  const n = typeof event.url === "string" ? linkNumber(event.url, name) : undefined;
  const end = localDateTime(plainText(event.endDate), timeZone);
  const place = placeText(event.location);
  const description = clipped(plainText(event.description), MAX_EVENT_DATA_DESCRIPTION);
  return [
    n === undefined ? name : `${name} [${n}]`,
    `starts ${start}`,
    ...(end ? [`ends ${end}`] : []),
    ...(place ? [`at ${place}`] : []),
    ...(description ? [description] : []),
  ].join(" | ");
}

const DATE_TIME = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/i;

/**
 * An event data date or date-time as the model should read it: "2026-10-16 19:00" in the run's
 * timezone, whatever offset the page wrote it in (UTC included), so the model does no offset
 * arithmetic; a date alone stays a date. Anything else is left as the page gave it.
 */
function localDateTime(value: string, timeZone: string): string {
  const match = value.match(DATE_TIME);
  if (!match) return value;
  const [, date, time, offset] = match;
  if (!time) return date!;
  if (!offset) return `${date} ${time}`;
  const instant = new Date(value.replace(" ", "T"));
  if (Number.isNaN(instant.getTime())) return value;
  return toLocalIso(instant, timeZone).slice(0, 16).replace("T", " ");
}

function clipped(text: string, cap: number): string {
  return text.length > cap ? `${text.slice(0, cap).trimEnd()}…` : text;
}

/** A place's name, street, and town, whichever it gives; the first, when there are several. */
function placeText(location: unknown): string {
  const place = Array.isArray(location) ? location[0] : location;
  if (typeof place === "string") return plainText(place);
  if (place === null || typeof place !== "object") return "";
  const { name, address } = place as Record<string, unknown>;
  if (address === null || typeof address !== "object") return joinedParts([name, address]);
  const { streetAddress, addressLocality } = address as Record<string, unknown>;
  return joinedParts([name, streetAddress, addressLocality]);
}

function joinedParts(parts: unknown[]): string {
  return [...new Set(parts.map(plainText).filter(Boolean))].join(", ");
}

/**
 * A value from the event data as one line of plain text. Sites escape the HTML in it and then escape
 * that again ("&lt;p&gt;", "&amp;amp;"), so references are decoded around the tags' removal.
 */
function plainText(value: unknown): string {
  if (typeof value !== "string") return "";
  return decoded(withoutTags(decoded(value)))
    .replace(/\s+/g, " ")
    .trim();
}

/** The named references that show up in event listings; a name not listed here is left as it was. */
const NAMED_REFERENCES: Record<string, string> = {
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'",
  ndash: "–", mdash: "—", hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", bull: "•", middot: "·", copy: "©", reg: "®", trade: "™", deg: "°",
};

/** One HTML character reference (`&#x27;`, `&#8211;`, `&ndash;`) as the character a browser would show. */
function decodeCharacterReference(reference: string, body: string): string {
  if (body.startsWith("#")) {
    const codePoint = body[1]?.toLowerCase() === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    return Number.isInteger(codePoint) && codePoint > 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : reference;
  }
  return NAMED_REFERENCES[body.toLowerCase()] ?? reference;
}

/**
 * A fresh id for an event first seen now. Opaque: it only has to be unique and never change, so
 * it is hashed from what makes this sighting distinct rather than from anything matching uses: its
 * page, title, calendar date (a page may list one title on two nights, #77), and the run.
 */
export function newEventId(primaryUrl: string, title: string, nowIso: string, start?: string): string {
  const digest = createHash("sha256").update(`${primaryUrl}\n${title}\n${calendarDate(start) ?? ""}\n${nowIso}`).digest("hex");
  return `evt_${digest.slice(0, 12)}`;
}

/** Where a candidate came from: how its page was found, and the page itself. */
export type CandidateOrigin = PageOrigin & {
  /** The page this candidate was read from, normalized, and so its primary URL. */
  pageUrl: string;
  /** What the page's numbered links lead to, as `readPage` gave them. */
  links: string[];
  /** What each numbered link says, as `readPage` gave it. */
  linkTexts: string[][];
  /** The titles the model read on the page, every candidate's, so a link naming another of them is known for that one's (#250). */
  titles: string[];
  /** The page's text as quotes are compared with it, from `quotableText`. */
  quotableText: string;
};

/**
 * One candidate after cite-or-drop: the event as read off a page this run (marked unplaced, with what
 * the extractor proposed instead, when its address mapped to no neighborhood on the list), and
 * whether the page says it is cancelled.
 */
export interface Sighting {
  event: Event;
  cancelled: boolean;
  /** Why a date or time the model wrote could not be used, which made the candidate uncitable. */
  dateProblem?: string;
  /**
   * Which quote of an otherwise citable candidate is not on its page, which held it unverified, with
   * the page's quotable text, so a known event's stored quotes can be checked against the page this
   * run read (#124). `why` says why it cannot cite: that it is not on the page, or, for a two-part date quote whose
   * parts are (#337), what else is wrong with it; a sighting made elsewhere (a saved trial's) may not say.
   */
  quoteProblem?: { phrase: string; why?: string; pageText: string };
  /**
   * That the reading is held only for want of a venue (#267): a dated event, not recurring, whose start and date quote
   * on the page are good, and the page named no venue but links the event's own page on its own site (venuePage), which
   * may supply one (readOwnPages in run).
   */
  wantsVenue?: true;
  /** Why the weekdays the model named for a run were not taken (#196); the event stands without them. */
  daysProblem?: string;
  /** That a reading given a schedule was read as the span its date quote gives instead (#218), for the source's line. */
  spanNote?: string;
  /** That the link the model named does not name the event (#250), so another was taken or none, with the source's line saying which. */
  ownPageNote?: { outcome: "corrected" | "dropped"; note: string };
  /**
   * The page this reading came from, against which a known event's stored quotes and own page are checked (#251).
   * A sighting made elsewhere (a saved trial's, a test's) may have none, and then keeps no stored quote or own page on that account.
   */
  page?: SightedPage;
}

/** What a sighting keeps of its page (#251): the quotable text, and the numbered links with what each says. */
export interface SightedPage {
  quotable: string;
  links: string[];
  linkTexts: string[][];
}

/**
 * Cite-or-drop: the candidate is keyed to the page it was read from, and becomes active only when
 * the model quoted evidence there for both a usable date and a venue; anything less is held
 * unverified. A date or time that does not exist (February 30th, 24:00), or an end before the
 * start, makes the whole candidate uncitable, since the model misread something; only the unusable
 * value is left out of what is stored. An end is compared by date alone: a show that runs past
 * midnight can be given an end time earlier than its start on the same date. A recurring event's date is its schedule phrase, which it
 * carries instead of a start and end. A venue the page did not name stays absent rather than borrowing the source's.
 * The event's own page, when the model named one of the page's links by number, rides along
 * whatever the status, and so does the description; neither plays any part in verifying. Both
 * quotes must be on the page (#74): the model quotes the page as `readPage` gave it, so the job's
 * own link markers are stripped from every text field first, and a quote then counts only when it
 * occurs in the page's quotable text. A verified limited run whose date quote names the weekdays the
 * model gave it carries them as its days (#196), quoted from this page (listDays); the days are the
 * date line's, so they come and go with it.
 */
export function candidateToSighting(candidate: Candidate, origin: CandidateOrigin, context: ExtractionContext): Sighting {
  const { timezone } = context.config;
  const primaryUrl = origin.pageUrl;
  const unmarked = (text: string | null) => nonEmpty(text === null ? null : withoutLinkMarkers(text, origin.links.length));
  const title = unmarked(candidate.title) ?? candidate.title.trim();
  const ownPage = linkedPage(candidate.eventLink, title, origin, context.config.discovery.platformHosts);
  const eventUrl = ownPage.url;
  const startAt = localIso(candidate.startDate, candidate.startTime, timezone);
  const endAt = localIso(candidate.endDate, candidate.endTime, timezone);
  const start = startAt.iso;
  const endsFirst = start !== undefined && endAt.iso !== undefined && endAt.iso.slice(0, 10) < start.slice(0, 10);
  const end = endsFirst ? undefined : endAt.iso;
  const dateProblem = startAt.problem ?? endAt.problem ?? (endsFirst ? `an end (${endAt.iso!.slice(0, 10)}) before its start` : undefined);
  const dateEvidence = unmarked(candidate.dateEvidence);
  const read = { start, end, schedule: nonEmpty(candidate.schedule) };
  const span = deriveRecurrence(read) === "recurring" && !namesWeekOfMonth(read.schedule ?? "") ? spanOverSchedule(dateEvidence, context) : undefined;
  const recurrence = deriveRecurrence(span ?? read);
  const when = recurrence === "recurring" ? { schedule: read.schedule } : (span ?? { start, end });
  const venueEvidence = unmarked(candidate.venueEvidence);
  const venue = unmarked(candidate.venue);
  const description = unmarked(candidate.description);
  const placement = toNeighborhood(candidate.neighborhood, context.neighborhoods);

  const cited =
    dateProblem === undefined &&
    citedDate({ recurrence, ...when }) !== undefined &&
    dateEvidence !== undefined &&
    venue !== undefined &&
    venueEvidence !== undefined;
  const dateReading: DateReading = { recurrence, title, ...when };
  const quoteProblem = cited ? quoteNotOnPage({ date: dateEvidence, venue: venueEvidence }, origin.quotableText, dateReading) : undefined;
  const verified = cited && quoteProblem === undefined;
  const wantsVenue =
    dateProblem === undefined &&
    recurrence !== "recurring" &&
    when.start !== undefined &&
    venue === undefined &&
    dateEvidence !== undefined &&
    dateQuoteProblem(dateEvidence, origin.quotableText, dateReading) === undefined &&
    eventUrl !== undefined &&
    venuePage(eventUrl, primaryUrl, context.config.discovery.platformHosts);
  // A reading held to its quoted span (#218) was given as recurring, so the model named no days for it: it takes those its quote states.
  const namedDays = span === undefined ? candidate.days : (candidate.days ?? statedDays(dateEvidence!));
  const days = verified && recurrence === "limited-run" ? listDays(namedDays, dateEvidence!) : {};

  const event: Event = {
    id: newEventId(primaryUrl, title, context.nowIso, when.start),
    title,
    ...(description !== undefined ? { description } : {}),
    ...(when.start !== undefined ? { start: when.start } : {}),
    ...(when.end !== undefined ? { end: when.end } : {}),
    ...(when.schedule !== undefined ? { schedule: when.schedule } : {}),
    ...(venue !== undefined ? { venue } : {}),
    ...placement,
    primaryUrl,
    ...(eventUrl !== undefined ? { eventUrl } : {}),
    ...(days.value !== undefined ? { days: days.value } : {}),
    kind: toKind(candidate.kind, context.config.kinds),
    recurrence,
    dontMiss: false,
    firstSeen: context.nowIso,
    ...(verified ? { lastVerified: context.nowIso } : {}),
    status: verified ? "active" : "unverified",
    verificationFailures: 0,
    consecutiveOutages: 0,
    lead: origin.lane === "registry" ? { lane: "registry", source: origin.source.name } : { lane: "discovery", query: origin.query },
    evidence: {
      ...(dateEvidence !== undefined ? { date: dateEvidence } : {}),
      ...(venueEvidence !== undefined ? { venue: venueEvidence } : {}),
      ...(days.value !== undefined ? { days: { page: primaryUrl, quote: dateEvidence! } } : {}),
    },
  };
  return {
    event,
    cancelled: candidate.notice === "cancelled",
    ...(dateProblem !== undefined ? { dateProblem } : {}),
    ...(wantsVenue ? { wantsVenue: true as const } : {}),
    ...(quoteProblem !== undefined ? { quoteProblem: { ...quoteProblem, pageText: origin.quotableText } } : {}),
    ...(days.problem !== undefined ? { daysProblem: days.problem } : {}),
    ...(ownPage.note !== undefined ? { ownPageNote: ownPage.note } : {}),
    ...(span !== undefined ? { spanNote: `was given a schedule, but its date quote gives the span ${span.start.slice(0, 10)} to ${span.end.slice(0, 10)}; read as that span` } : {}),
    page: { quotable: origin.quotableText, links: origin.links, linkTexts: origin.linkTexts },
  };
}

/**
 * Whether an event's own page may supply the venue its list left out (#267): it is on the list's own site, its
 * registrable domain, and on no ticketing platform, whose page names the box office rather than the room.
 */
export function venuePage(eventUrl: string, primaryUrl: string, platformHosts: readonly string[]): boolean {
  return sameSite(eventUrl, primaryUrl) && !onHost(eventUrl, platformHosts);
}

/**
 * The span a reading the model gave a schedule and no end, so recurring, is held to (#218): the one month-day span
 * its date quote gives ("SATURDAYS & SUNDAYS / Nov 28th – Dec 20th"), as local dates. A season named
 * by months alone ("Every Sunday, April thru October") gives none and stays recurring, and so does a
 * quote with two spans or none. A schedule naming a week of the month is never held to one (namesWeekOfMonth).
 */
function spanOverSchedule(dateQuote: string | undefined, context: ExtractionContext): { start: string; end: string } | undefined {
  if (dateQuote === undefined) return undefined;
  const span = quotedSpan(dateQuote, context.today);
  if (span === undefined) return undefined;
  const { timezone } = context.config;
  return { start: localIso(span.start, null, timezone).iso!, end: localIso(span.end, null, timezone).iso! };
}

/**
 * The weekdays a verified run's date quote gives (#196), in week order and each once: the model's, when
 * the quote states every one of them as days the run plays (statesDays), as the own-page read holds its days to their quote;
 * none when the model named none, or every day of the week, which a run without days already means;
 * and none with a line saying why when the quote does not give them.
 */
function listDays(named: Weekday[] | null, dateQuote: string): { value?: Weekday[]; problem?: string } {
  if (named === null || named.length === 0) return {};
  const days = orderedDays(named);
  if (days.length === WEEKDAYS.length) return {};
  if (!statesDays(dateQuote, days)) return { problem: `named ${days.join(", ")} as its days, which its date quote does not state; no days taken` };
  return { value: days };
}

/**
 * The text without the link markers `readPage` wrote: a bracketed number that is one of the page's
 * link numbers goes, with the space before it. A higher number (a page's own footnote) is page text.
 */
export function withoutLinkMarkers(text: string, linkCount: number): string {
  return text.replace(BRACKETED_NUMBER, (marker, n: string) => (Number(n) >= 1 && Number(n) <= linkCount ? "" : marker));
}

/**
 * The page's text as a quote from it is compared, worked out once per page: the link markers go, and
 * the rest is read as a person would compare two texts: runs of whitespace (a line break included)
 * are one space, case does not count, and curly quotes, dashes and an ellipsis match their plain
 * forms, which a model writes for them as often as not.
 */
export function quotableText(reading: PageReading): string {
  return comparable(withoutLinkMarkers(reading.text, reading.links.length));
}

/**
 * The first of the quotes, date then venue, that cannot cite the reading, as a report phrase: one not in the page's
 * quotable text, or a two-part date quote that does not cite this reading (dateQuoteProblem), with why.
 */
function quoteNotOnPage(quotes: { date: string; venue: string }, quotable: string, reading: DateReading): { phrase: string; why: string } | undefined {
  const dateProblem = dateQuoteProblem(quotes.date, quotable, reading);
  if (dateProblem !== undefined) return { phrase: `quoted "${quotes.date}" for its date`, why: dateProblem };
  return quotedOn(quotes.venue, quotable) ? undefined : { phrase: `quoted "${quotes.venue}" for its venue`, why: NOT_ON_PAGE };
}

/** What a reading's date quote is checked against: the reading's class, its title, and its start and end. */
export interface DateReading {
  recurrence: RecurrenceClass;
  title: string;
  start?: string;
  end?: string;
}

/** Why a quote that does not cite its reading cannot, when nothing more is to be said: it is not on the page. */
export const NOT_ON_PAGE = "which is not on the page";

/**
 * Why a date quote cannot cite this reading, or undefined when it can. A quote within the cap that is on the page whole
 * cites it, as any quote does. Otherwise it may be a two-part quote (#337): a run the calendar lists one row per
 * performance, too far apart for one span, quoted by its first row and its last joined by " … " (quoteParts). That
 * cites a reading with a start and an end on another day, a limited run or the last few nights of one: each part on the
 * page and the first before the last (partsOn), each naming the title or, for a home series, both teams (givesTitleOrTeams), the first stating the start's month
 * and day and the last the end's (statesMonthDay). On a single day, a recurring event, or a run with no start, it cites
 * nothing. Anything else is not on the page, or says why not.
 */
export function dateQuoteProblem(quote: string, quotable: string, reading: DateReading): string | undefined {
  if (wholeQuoteOn(quote, quotable)) return undefined;
  const parts = quoteParts(quote);
  if (parts === undefined || !partsOn(parts, quotable)) return NOT_ON_PAGE;
  const [first, last] = parts;
  const { recurrence, start, end } = reading;
  if (recurrence === "recurring") return "a two-part quote on a recurring event";
  if (start === undefined) return "a two-part quote on a run with no start";
  if (end === undefined || end.slice(0, 10) === start.slice(0, 10)) return "a two-part quote on a single day";
  if (!givesTitleOrTeams(first, reading.title) || !givesTitleOrTeams(last, reading.title)) return "a two-part quote with a part that does not name its title";
  if (!statesMonthDay(first, start.slice(0, 10)) || !statesMonthDay(last, end.slice(0, 10))) return "a two-part quote whose parts are not its first and last dates";
  return undefined;
}

const PART_JOIN = /\s+(?:…|\.\.\.)\s+/;

/** A two-part date quote's two parts, or undefined for a quote not written as two (#337): joined by " … ", three dots read as the ellipsis. */
export function quoteParts(quote: string): [string, string] | undefined {
  const parts = quote.split(PART_JOIN).map((part) => part.trim());
  return parts.length === 2 && parts.every((part) => part !== "") ? [parts[0]!, parts[1]!] : undefined;
}

/**
 * Whether a date quote is within the cap (#337): one quote within it, or a two-part quote each of whose parts is, and
 * no more whitespace about the join than a line break's.
 */
export function dateQuoteWithinCap(quote: string): boolean {
  if (quote.length <= MAX_QUOTE) return true;
  const parts = quoteParts(quote);
  return parts !== undefined && parts.every((part) => part.length <= MAX_QUOTE) && quote.length <= 2 * MAX_QUOTE + 10;
}

/**
 * Whether a date quote is on a page, given the page's quotable text: whole, or, as a two-part quote (#337), each part
 * on it with the first before the last. What the parts cite is checked once, when the reading is (dateQuoteProblem); a
 * stored quote kept on its record has been.
 */
export function dateQuotedOn(quote: string, quotable: string): boolean {
  if (wholeQuoteOn(quote, quotable)) return true;
  const parts = quoteParts(quote);
  return parts !== undefined && partsOn(parts, quotable);
}

/** A quote on the page whole, within the cap: one past it can only be a two-part quote, however it reads. */
function wholeQuoteOn(quote: string, quotable: string): boolean {
  return quote.length <= MAX_QUOTE && quotedOn(quote, quotable);
}

/** Both parts on the page, the first before the last. */
function partsOn(parts: [string, string], quotable: string): boolean {
  const [first, last] = parts.map(comparable) as [string, string];
  const at = quotable.indexOf(first);
  return at !== -1 && quotable.indexOf(last, at + first.length) !== -1;
}

/** Whether a quote is on a page, given the page's quotable text (quotableText). */
export function quotedOn(quote: string, quotable: string): boolean {
  return quotable.includes(comparable(quote));
}

/**
 * Two quotes the page check cannot tell apart (#82): one is on a page exactly when the other is, so a
 * re-reading may keep the stored one without it leaving the page it was just verified against.
 */
export function sameQuote(a: string, b: string): boolean {
  return comparable(a) === comparable(b);
}

/** A text as quotes are compared: whitespace runs are one space, no case, and curly quotes, dashes and an ellipsis in their plain forms. */
export function comparable(text: string): string {
  return text
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[‐‑‒–—―]/g, "-")
    .replace(/…/g, "...")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * The event's own page: link number n on the page, checked against what the link says (#250). A card
 * that is one whole anchor puts the marker after the card's text, so the next card's title sits
 * between [n] and [n+1] and a model may name the card before. Link n stands when its text names the
 * event (namesTitle) or is a generic label ("Buy tickets"), since the text beside it is what the model
 * read. Otherwise, when exactly one of the page's links gives the title in full (givesTitle), that link
 * is the own page; when none or several do and link n gives another title the model read on the page,
 * there is none; either way with a line for the source's report. A link whose text says neither (a
 * team's "Game Details", an image's description, a tour's name) stands as the model gave it. The page
 * taken is never the primary page itself; it stays on the primary page's site or goes to a ticketing
 * platform (#75), since a link anywhere else would send the site's readers wherever a page the job
 * found chose; and it does not end in a script's empty value ("/program/null"). The event falls back
 * to its primary page otherwise.
 */
function linkedPage(n: number | null, title: string, origin: CandidateOrigin, platformHosts: readonly string[]): { url?: string; note?: Sighting["ownPageNote"] } {
  const { links, linkTexts, pageUrl } = origin;
  if (n === null || !Number.isInteger(n) || n < 1 || n > links.length) return {};
  const usable = (link: string) => !samePage(link, pageUrl) && ownPageAllowed(link, pageUrl, platformHosts) && !EMPTY_VALUE_PATH.test(new URL(link).pathname);
  const named = links[n - 1]!;
  const asNamed = usable(named) ? { url: named } : {};
  const texts = linkTexts[n - 1] ?? [];
  if (texts.some((text) => namesTitle(text, title) || GENERIC_LABEL.test(text))) return asNamed;
  const giving = links.flatMap((link, i) => ((linkTexts[i] ?? []).some((text) => givesTitle(text, title)) && usable(link) ? [i + 1] : []));
  const othersTitle = origin.titles.some((other) => texts.some((text) => givesTitle(text, other)));
  if (giving.length !== 1 && !othersTitle) return asNamed;
  const says = texts.length === 0 ? "no text" : `"${clipped(texts.join(" / "), MAX_LINK_TEXT_IN_NOTE)}"`;
  const said = `link ${n} (${says}) does not name it`;
  if (giving.length === 1) return { url: links[giving[0]! - 1]!, note: { outcome: "corrected", note: `${said}; took link ${giving[0]}` } };
  return { note: { outcome: "dropped", note: `${said}; no own page` } };
}

/**
 * Whether a page still links an own page as the event's (#250, #251): one of its links goes there with text
 * naming one of the event's titles. A generic label is not enough here: linkedPage takes one the model named
 * beside the event, but a stored page linked "Learn more" from some card may be another card's.
 */
export function linksOwnPage(url: string, titles: string[], { links, linkTexts }: SightedPage): boolean {
  return links.some((link, i) => samePage(link, url) && (linkTexts[i] ?? []).some((text) => titles.some((title) => namesTitle(text, title))));
}

/** A link text that is a label any event's link could carry and names none: "Tickets", "Buy tickets", "More info", "Details", "RSVP". */
const GENERIC_LABEL =
  /^[^\p{L}\p{N}]*(?:(?:buy|get|book|purchase|find|view|see|read|learn|click|sign|more|event|details?|info(?:rmation)?|tickets?|rsvp|register|registration|here|now|up|and|out)[^\p{L}\p{N}]*)+$/iu;

/** A path ending in a script's empty value, which a page links where it had no page to give (#250). */
const EMPTY_VALUE_PATH = /\/(?:null|undefined)\/?$/i;

/** How much of a link's text the report line about it quotes. */
const MAX_LINK_TEXT_IN_NOTE = 80;

/** The URL in canonical form, or the fallback when it does not parse. */
export function normalizeUrl(url: string, fallback: string): string {
  try {
    return new URL(url).href;
  } catch {
    return fallback;
  }
}

/**
 * A local date and optional time from the model as an ISO string, or why it cannot be used. A date
 * must be a real calendar date (it survives a round trip through Date unchanged) and a time a real
 * clock time; a blank one counts as none given. A date with an unusable time keeps the date.
 */
export function localIso(date: string | null, time: string | null, timezone: string): { iso?: string; problem?: string } {
  const day = nonEmpty(date);
  const clock = nonEmpty(time);
  if (day === undefined) return {};
  if (!realDate(day)) return { problem: `"${day}" is not a real date` };
  if (clock !== undefined && !LOCAL_TIME.test(clock)) return { iso: fromLocal(day, undefined, timezone), problem: `"${clock}" is not a real time` };
  return { iso: fromLocal(day, clock?.padStart(5, "0"), timezone) };
}

function realDate(date: string): boolean {
  if (!LOCAL_DATE.test(date)) return false;
  const parsed = new Date(date);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date);
}

function nonEmpty(text: string | null): string | undefined {
  const trimmed = text?.trim();
  return trimmed ? trimmed : undefined;
}
