import { z } from "zod";
import type { OwnPageNotice } from "./own-page-notice.js";
import { EXPIRY_REASONS, type ExpiryReason } from "./dataset.js";
import { ARCHIVE_AFTER_WEEKS } from "./archive.js";
import type { HandPicksReport } from "./hand-picks.js";
import { MOVE_CAUSES, type CloseLine, type PickLine, type PickMove } from "./picks-report.js";
import { PICK_REASONS } from "./dataset.js";
import { markdownList, plural, tableCell } from "./markdown.js";
import { SKIP_REASONS, type SkipReason } from "./skip.js";
import { MODEL_STAGES, type ModelStage, type ServedBy } from "./ports.js";

/** A model call (`ModelCall`) as a report records it: one from a run before #257 has no stage or duration. */
export type RecordedModelCall =
  | { model: string; stage?: ModelStage; ms?: number; servedBy?: ServedBy; costUsd: number }
  | { model: string; stage?: ModelStage; ms?: number; servedBy?: ServedBy; costUsd?: number; error: string };

export type SourceResult = "fetched" | "failed" | "blocked" | "excluded";

export interface SourceReport {
  name: string;
  result: SourceResult;
  /** Candidate events extracted from this source this run. */
  extracted: number;
  /** Why a source was blocked, failed, or excluded. */
  detail?: string;
}

/** The source of the own-page pass's line (#254), the one that counts what its ceiling left. */
export const UPCOMING_OWN_PAGES = "Upcoming events";

/**
 * The own-page pass's reads this run (#254, source UPCOMING_OWN_PAGES; a flagged source's in reports
 * before it, #123), or the picks' (#133, source "Picks"): pages read, times, prices, age limits and
 * descriptions filled, reads kept from an earlier run, events the ceiling left, dates that disagreed
 * with the list, reads that failed, and a line for each of the last two, for any value not taken, and
 * for each host whose robots.txt refused an own page.
 */
export interface OwnPagesReport {
  source: string;
  read: number;
  timed: number;
  priced: number;
  aged: number;
  /** Limited runs given the weekdays they play (#143). */
  dayed: number;
  described: number;
  kept: number;
  /** Of those read, pages read again because an earlier read took nothing from them (#339). */
  reread: number;
  /** Of those read, pages read again as the date neared, after a read made long before it (#339). */
  neared: number;
  /** Events the per-run ceiling left for a later run (#254); 0 on any other line. */
  left: number;
  dateDisagreements: number;
  failed: number;
  problems: string[];
}

/** Candidates the run's page readings dropped or could not cite, by cause. */
export interface CandidateTally {
  /**
   * Dropped because their page placed them outside the geography, by the model's flag or in one of the config's
   * `outsidePlaces` (ADR 0015), or as an away game a team's schedule names no venue for (#81); or a sighting of a
   * record expired as `outside-geography`.
   */
  outsideGeography: number;
  /** Dropped because their venue asked not to be listed (ADR 0018); or a sighting of a record expired as `opted-out`. */
  optedOut: number;
  /** Skipped because their title is a promotion's: a business's standing night, a watch party (#81); or a sighting of a record expired as one (#216). */
  skippedPromotion: number;
  /** Skipped because they are not open to the public: a graduation, a board meeting, an online session (#81); or a sighting of a record expired as such (#216). */
  skippedNotPublic: number;
  /** Dropped because a field the model wrote ran past its length cap. */
  overCap: number;
  /** Held uncitable because a date or time the model wrote does not exist, or the end came before the start. */
  unusableDates: number;
  /** Held unverified because a quote the model gave for the date or venue is not on the page (#74). */
  quoteNotOnPage: number;
  /** Own pages taken from another link than the one the model named, whose text did not name the event (#250). */
  ownPageCorrected: number;
  /** Own pages not taken: the link the model named does not name the event, and no one link does (#250). */
  ownPageDropped: number;
}

/** An event as the report names it: by title and primary page. */
export interface EventRef {
  title: string;
  primaryUrl: string;
}

export const RUN_MODES = ["weekly", "reverify-only"] as const;
export type RunMode = (typeof RUN_MODES)[number];

/** The one-line heading of a report: a weekly run's, or a midweek pass's (#253). */
export function reportTitle(report: Pick<RunReport, "mode" | "runDate">): string {
  return report.mode === "reverify-only" ? `Midweek re-verification ${report.runDate}` : `Run report ${report.runDate}`;
}

/** The record of one run, committed as Markdown with a JSON twin. */
export interface RunReport {
  /** Local calendar date of the run; reports are named by it. */
  runDate: string;
  /** A weekly run, or a midweek pass that only re-verifies the events of the next few days (#253). */
  mode: RunMode;
  /** For a midweek pass, the days after today its window reaches. */
  windowDays?: number;
  startedAt: string;
  finishedAt: string;
  horizonWeeks: number;
  counts: CandidateTally & {
    found: number;
    new: number;
    updated: number;
    reverified: number;
    heldUnverified: number;
    /** Active events whose primary page could not be loaded this run, or loaded and read as listing nothing where three or more active events cite it (#78), held as they were. */
    heldThroughOutage: number;
    /** Active events whose lead source is excluded from the registry, so their primary page was not fetched (#78); held as through an outage. */
    heldSourceExcluded: number;
    /** Events whose primary page loaded without them, left unstruck because they start after the horizon, which extraction is not asked to read. */
    beyondHorizonUnstruck: number;
    /** Events whose primary page loaded without them, left unstruck because they start after the latest start it listed this run: its window stops short of them (#78). */
    beyondListingUnstruck: number;
    /** Active events made unverified this run by their third consecutive outage. */
    unverifiedByOutageLimit: number;
    /** Active events made unverified this run because their page still lists them but a re-reading cited no date or venue. */
    unverifiedByUncitableReading: number;
    /** Active events an own-page reading held only on a quote left active on their stored citation (#124). */
    keptOnStoredCitation: number;
    /** Runs that had opened and kept their opening over a reading giving a later start (#336). */
    keptOpening: number;
    /** Venue-less sightings that fit two or more known events with none preferred, so no record was made: nothing publishable anyway (#77). */
    venuelessAmbiguous: number;
    /** Discovery-led events held for promotion this run (ADR 0012): found on a host no active registry source is on and no ticketing platform, new this run or read before the rule. */
    heldForPromotion: number;
    /** Events released this run because a person promoted their host into the registry; re-verified against their page from here on. */
    releasedForPromotion: number;
    expired: Record<ExpiryReason, number>;
    /** Expired records moved out of the live dataset into the archive this run: gone more than eight weeks (#82). */
    archived: number;
  };
  spend: {
    totalUsd: number;
    capUsd: number;
    /** Spend reached the cap and it cut work: some model call the run needed was not made. */
    capHit: boolean;
    /**
     * What the cap left undone: fetched pages never extracted, events never re-verified,
     * discovery searches never made and leads never followed, and events due for curation never judged.
     */
    shortfall: { pagesNotExtracted: number; eventsNotReverified: number; queriesNotSearched: number; leadsNotFollowed: number; eventsNotCurated: number; ownPagesNotRead: number };
    /** Every model call that went out, with what OpenRouter's activity page lists it by; the Markdown shows them by stage. */
    modelCalls: RecordedModelCall[];
  };
  /** The discovery lane this run; all zero when it is disabled. */
  discovery: {
    enabled: boolean;
    /** Searches made. */
    queries: number;
    /** Index pages (aggregator pages and platform listings) read for their links; never extracted. Named before platform listings counted. */
    aggregatorPages: number;
    /** Primary pages found by discovery and handed to extraction. */
    pagesExtracted: number;
    /** Leads that could not be fetched, searches that failed, and replies that could not be read. */
    problems: string[];
    /** Leads not followed because their host is an excluded registry source's (ADR 0012): the source, its reason, and how many. */
    leadsOnExcludedSources: { source: string; reason: string; leads: number }[];
    /** Leads not fetched because their host is already suggested for promotion (#255): promotion would read its pages anyway. */
    leadsOnSuggestedHosts: number;
    /**
     * Why the lane did not run, when it did not (#255): turned off for the run, a midweek pass, or its monthly
     * cadence, with the day it last ran. Absent when it ran.
     */
    notRun?: { reason: "off" | "midweek" } | { reason: "cadence"; lastRan: string };
  };
  /**
   * Re-verification this run: pages re-fetched and not re-read because the model call threw, leaving
   * their events as they were; pages read as listing nothing where several active events cite them,
   * counted as an outage; and excluded sources whose events were not fetched (#78).
   */
  reverification: {
    /** Pages fetched and read by re-verification itself; a page a lane read this run is not counted. */
    pagesRead: number;
    problems: string[];
  };
  /** Don't-miss curation this run: only events new or changed since last judged are sent, so a quiet run makes no calls. */
  curation: {
    /** Curation model calls made; events go in batches. */
    calls: number;
    /** Events that received a judgment. */
    judged: number;
    /** Of those, events picked (flagged don't-miss, under a reason; ADR 0014). */
    flagged: number;
    /** Of those judged, events answered as a close call (ADR 0014): nearly a pick, listed in the report and never published. */
    close: number;
    /** Of those judged, events judged again only because the curation prompt changed since, or their judgment predates its hash (#256). */
    rejudgedForPrompt: number;
    /** Replies that could not be read, events the model did not answer, and flags with no why-line. */
    problems: string[];
    /** Active picks, judged this run or before, whose why-line states their own end date; still flagged (#234). */
    datedWhyLines: (ChangeRef & { whyLine: string })[];
    /** Every active pick in the horizon, soonest first (ADR 0014): what a person reads to decide which to overrule. */
    picks: PickLine[];
    /** Every active close call in the horizon, soonest first: the ones a person might pull in. */
    closeCalls: CloseLine[];
    /** Every event whose standing (pick, close, no) changed this run, with the cause. */
    moved: PickMove[];
    /** The picks in the horizon counted by kind, most first. */
    byKind: { name: string; count: number }[];
    /** The picks in the horizon counted by reason, most first. */
    byReason: { name: string; count: number }[];
    /** The entries of data/picks.yaml this run (ADR 0014): applied, stale, and hand-governed events whose facts changed. */
    handPicks: HandPicksReport;
  };
  sources: SourceReport[];
  /** Own pages read for a time the list does not give, by flagged source (#123). */
  ownPages: OwnPagesReport[];
  /** Registry sources at three or more consecutive failures. */
  failingSources: string[];
  /**
   * Registry sources read this run that listed nothing, though the dataset still holds records found on them (it keeps
   * an expired one about eight weeks): a season's end, or a calendar that moved or changed under the reader, which a
   * page that loads never says. `lastVerified` is the latest day any of those records was found. `listsLater` marks one
   * whose page lists something starting after the horizon: its reader works, and it is between seasons.
   */
  quietSources: { source: string; records: number; lastVerified?: string; listsLater?: true }[];
  /**
   * Stored neighborhoods off the list: for events not expired that no page placed this run, each
   * neighborhood value no longer on the list, where those events were placed again, and how many.
   */
  offListNeighborhoods: { stored: string; placed: string; events: number }[];
  /**
   * Events not expired moved this run into their venue's neighborhood by the venue table (#150, #258), by venue: a
   * venue here every week is one whose pages keep saying otherwise.
   */
  venueNeighborhoods: { venue: string; placed: string; events: number }[];
  /**
   * Venues with active events as the run ends and no venue table row (#258), most events first: where the table
   * should grow, since a row gives the venue's page an address and can place its events.
   */
  venuesWithoutRow: { venue: string; events: number }[];
  /**
   * Unmappable neighborhoods: every record not expired that ends the run in the elsewhere-in-the-metro
   * catch-all (#104), with the neighborhood or city the extractor proposed instead, when it proposed
   * one, and whether an earlier report listed it (or counted it, having no venue): the record began the
   * run in the catch-all, marked unplaced by a run since #104, with the same proposal. The Markdown
   * lists only the rest. Reports before #104 listed this run's readings instead, with no id and
   * nothing listed before.
   */
  unmappableNeighborhoods: { eventId?: string; eventTitle: string; venue?: string; proposed?: string; listedBefore: boolean }[];
  /**
   * Hosts the discovery lane has found events on in two or more runs, including this one, suggested
   * for promotion into the registry; never added to it automatically.
   */
  promotionSuggestions: { host: string; runsSeen: number; exampleUrl: string; heldEvents: number }[];
  /** Events held for promotion this run, by host (ADR 0012). */
  heldForPromotion: { host: string; events: number }[];
  /** Events released this run by a host's promotion, by host. */
  releasedForPromotion: { host: string; events: number }[];
  /** The events unverified by the outage limit this run; re-checked each run until their page lists them again. */
  outageLimited: EventRef[];
  /** The events unverified by an uncitable re-reading this run; a model wobble shows up here. Re-checked each run until a reading is verified again. */
  uncitableReadings: EventRef[];
  /**
   * The events kept active on their stored citation this run (#124): a re-reading of their own page
   * quoted something not on it, but their stored quotes are on it and the reading gives the same day and venue (#220). The failed
   * quote is the model's, kept here so its variance stays visible.
   */
  keptOnStoredCitation: (EventRef & { failedQuote: string })[];
  /**
   * The runs that kept their opening this run (#336), still active: the stored start was before the run's day, and a verified
   * reading gave a later start with the same last day, as a box office's list dating a run from its next performance does.
   * Both are calendar days.
   */
  keptOpening: (ChangeRef & { storedStart: string; readStart: string })[];
  /**
   * Cancellations the run did not apply: a page off the event's own site, found by discovery, said a
   * known event is cancelled (ADR 0008, amended #75). The event was left as it was; its own page decides.
   */
  cancellationsFromElsewhere: (EventRef & { reportedBy: string })[];
  /**
   * Events off the site because their own page calls them cancelled (expired) or postponed (unverified), though the list
   * did not (#340): those read so this run (`on` is the run date), and those read so before whose list still gives the
   * date, each with the words it rests on, so a wrong one can be undone by hand.
   */
  calledOffOnOwnPage: (ChangeRef & { says: OwnPageNotice["says"]; page: string; quote: string; on: string })[];
  /**
   * Records expired as a promotion or as not public (#216), as outside the geography (ADR 0015), or as opted-out (ADR 0018), that a page
   * listed again this run, each once: left expired, the sightings counted under the skips or with the readings
   * dropped as outside, named here so a wrong call, or a wrong match, can be undone by hand.
   */
  skippedAsExpired: (EventRef & { reason: SkipReason | "outside-geography" | "opted-out" })[];
  /** Events whose title or primary page changed this run, as they are now and as they were (#82): a flap shows here the week it happens. */
  identityChurn: (EventRef & { was: EventRef })[];
  /**
   * Events whose kind changed this run, the kind before and now (#251): a re-reading keeps the stored kind but over "other"
   * or under a new title, so a wrong reading shows here, to be fixed by hand or by a checkHint.
   */
  kindChanges: (EventRef & { was: string; now: string })[];
  /**
   * Pairs of active records, after the fold, that are likely one event no identity rule joined (#228;
   * `likelyDuplicate`), for a person to check. The run changes neither record.
   */
  likelyDuplicates: { a: LikelyDuplicateRecord; b: LikelyDuplicateRecord }[];
  /** What changed on the site this run, for its changes page (#135; runChanges). Absent in reports before it. */
  changes?: RunChanges;
}

/** One record of a likely duplicate pair: its first calendar day, null for a recurring record, and its end's, null when it has none. */
export type LikelyDuplicateRecord = ChangeRef & { firstDay: string | null; end: string | null };

/** An event in the changes section: its id, for the site to find it by, and what the Markdown lists. */
export type ChangeRef = EventRef & { id: string };

/** The run's difference from the dataset it started from, as the site's changes page shows it (#135). */
export interface RunChanges {
  /** The last successful run of the dataset this run started from; null on the first run. */
  comparedWith: string | null;
  /** Active and flagged don't-miss now, and not flagged before. */
  newPicks: ChangeRef[];
  /** Active before and now, with the start it had before. */
  moved: (ChangeRef & { from: string })[];
  /** Active before, and expired this run as cancelled or as no longer listed (two strikes). */
  gone: (ChangeRef & { reason: GoneReason })[];
}

/** The expiry reasons that put an event in the changes section's gone: a past, duplicate, or held-back record is not news. */
export const GONE_REASONS = ["cancelled", "two-strike"] as const satisfies readonly ExpiryReason[];
export type GoneReason = (typeof GONE_REASONS)[number];

const count = z.number().int().nonnegative();
/** A count, or a list, that a report written before it existed does not carry: zero, or empty. */
const countSince = count.default(0);
/** A flag that a report written before it existed does not carry: false. */
const flagSince = z.boolean().default(false);
const listSince = <T extends z.ZodType>(item: T) => z.array(item).default([]);
const eventRef = z.strictObject({ title: z.string(), primaryUrl: z.string() });
const changeRef = eventRef.extend({ id: z.string() });
const pickLineFields = { ...changeRef.shape, venue: z.string(), kind: z.string(), start: z.string().optional(), end: z.string().optional() };
const pickLine = z.strictObject({ ...pickLineFields, reason: z.enum(PICK_REASONS), whyLine: z.string(), marks: z.array(z.enum(["new", "hand"])) });
const closeLine = z.strictObject({ ...pickLineFields, closeNote: z.string() });
const named = z.strictObject({ name: z.string(), count });
const likelyDuplicateRecord = changeRef.extend({ firstDay: z.iso.date().nullable(), end: z.iso.date().nullable() });
const hostEvents = z.strictObject({ host: z.string(), events: count });
const servedBy = z.strictObject({ model: z.string(), provider: z.string().optional(), generationId: z.string() });
const callMade = { model: z.string(), stage: z.enum(MODEL_STAGES).optional(), ms: z.number().nonnegative().optional() };

/**
 * The JSON twin as committed in `data/runs/`. A field added after the first run defaults to zero or
 * empty, as a report written before it would have counted it, so every committed report parses into
 * today's `RunReport`; a key this does not name is refused, so a renamed field fails here first. A
 * model call's stage and duration (#257) have no honest default, so a call from before them has none.
 */
export const runReportSchema: z.ZodType<RunReport, unknown> = z.strictObject({
  runDate: z.iso.date(),
  mode: z.enum(RUN_MODES).default("weekly"),
  windowDays: z.number().int().positive().optional(),
  startedAt: z.iso.datetime({ offset: true }),
  finishedAt: z.iso.datetime({ offset: true }),
  horizonWeeks: z.number().int().positive(),
  counts: z.strictObject({
    found: count,
    new: count,
    updated: count,
    reverified: count,
    heldUnverified: count,
    heldThroughOutage: countSince,
    heldSourceExcluded: countSince,
    beyondHorizonUnstruck: countSince,
    beyondListingUnstruck: countSince,
    unverifiedByOutageLimit: countSince,
    unverifiedByUncitableReading: countSince,
    keptOnStoredCitation: countSince,
    keptOpening: countSince,
    venuelessAmbiguous: countSince,
    heldForPromotion: countSince,
    releasedForPromotion: countSince,
    outsideGeography: count,
    optedOut: countSince,
    skippedPromotion: countSince,
    skippedNotPublic: countSince,
    overCap: countSince,
    unusableDates: countSince,
    quoteNotOnPage: countSince,
    ownPageCorrected: countSince,
    ownPageDropped: countSince,
    expired: z.strictObject(Object.fromEntries(EXPIRY_REASONS.map((r) => [r, countSince])) as Record<ExpiryReason, typeof countSince>),
    archived: countSince,
  }),
  spend: z.strictObject({
    totalUsd: z.number().nonnegative(),
    capUsd: z.number().positive(),
    capHit: z.boolean(),
    shortfall: z.strictObject({ pagesNotExtracted: count, eventsNotReverified: count, queriesNotSearched: count, leadsNotFollowed: count, eventsNotCurated: count, ownPagesNotRead: countSince }),
    modelCalls: listSince(
      z.union([
        z.strictObject({ ...callMade, servedBy: servedBy.optional(), costUsd: z.number().nonnegative() }),
        z.strictObject({ ...callMade, servedBy: servedBy.optional(), costUsd: z.number().nonnegative().optional(), error: z.string() }),
      ]),
    ),
  }),
  discovery: z.strictObject({
    enabled: z.boolean(),
    queries: count,
    aggregatorPages: count,
    pagesExtracted: count,
    problems: z.array(z.string()),
    leadsOnExcludedSources: listSince(z.strictObject({ source: z.string(), reason: z.string(), leads: count })),
    leadsOnSuggestedHosts: countSince,
    notRun: z
      .discriminatedUnion("reason", [
        z.strictObject({ reason: z.enum(["off", "midweek"]) }),
        z.strictObject({ reason: z.literal("cadence"), lastRan: z.iso.date() }),
      ])
      .optional(),
  }),
  reverification: z.strictObject({ pagesRead: countSince, problems: z.array(z.string()) }).default({ pagesRead: 0, problems: [] }),
  curation: z.strictObject({
    calls: count,
    judged: count,
    flagged: count,
    close: countSince,
    rejudgedForPrompt: countSince,
    problems: z.array(z.string()),
    datedWhyLines: listSince(changeRef.extend({ whyLine: z.string() })),
    picks: listSince(pickLine),
    closeCalls: listSince(closeLine),
    moved: listSince(
      z.strictObject({
        id: z.string(),
        title: z.string(),
        primaryUrl: z.string(),
        from: z.enum(["pick", "close", "no"]),
        to: z.enum(["pick", "close", "no"]),
        cause: z.enum(MOVE_CAUSES),
      }),
    ),
    byKind: listSince(named),
    byReason: listSince(named),
    handPicks: z
      .strictObject({
        applied: count,
        stale: z.array(z.strictObject({ id: z.string(), title: z.string(), note: z.string() })),
        changed: z.array(z.strictObject({ id: z.string(), title: z.string() })),
      })
      .default({ applied: 0, stale: [], changed: [] }),
  }),
  sources: z.array(z.strictObject({ name: z.string(), result: z.enum(["fetched", "failed", "blocked", "excluded"]), extracted: count, detail: z.string().optional() })),
  ownPages: listSince(
    z.strictObject({
      source: z.string(),
      read: count,
      timed: count,
      priced: countSince,
      aged: countSince,
      dayed: countSince,
      described: countSince,
      kept: countSince,
      reread: countSince,
      neared: countSince,
      left: countSince,
      dateDisagreements: count,
      failed: count,
      problems: z.array(z.string()),
    }),
  ),
  failingSources: z.array(z.string()),
  quietSources: listSince(z.strictObject({ source: z.string(), records: count, lastVerified: z.iso.date().optional(), listsLater: z.literal(true).optional() })),
  offListNeighborhoods: listSince(z.strictObject({ stored: z.string(), placed: z.string(), events: count })),
  venueNeighborhoods: listSince(z.strictObject({ venue: z.string(), placed: z.string(), events: count })),
  venuesWithoutRow: listSince(z.strictObject({ venue: z.string(), events: count })),
  unmappableNeighborhoods: z.array(
    z.strictObject({ eventId: z.string().optional(), eventTitle: z.string(), venue: z.string().optional(), proposed: z.string().optional(), listedBefore: flagSince }),
  ),
  promotionSuggestions: z.array(z.strictObject({ host: z.string(), runsSeen: count, exampleUrl: z.string(), heldEvents: countSince })),
  heldForPromotion: listSince(hostEvents),
  releasedForPromotion: listSince(hostEvents),
  outageLimited: listSince(eventRef),
  uncitableReadings: listSince(eventRef),
  keptOnStoredCitation: listSince(eventRef.extend({ failedQuote: z.string() })),
  keptOpening: listSince(changeRef.extend({ storedStart: z.iso.date(), readStart: z.iso.date() })),
  cancellationsFromElsewhere: listSince(eventRef.extend({ reportedBy: z.string() })),
  calledOffOnOwnPage: listSince(changeRef.extend({ says: z.enum(["cancelled", "postponed"]), page: z.string(), quote: z.string(), on: z.iso.date() })),
  skippedAsExpired: listSince(eventRef.extend({ reason: z.enum([...SKIP_REASONS, "outside-geography", "opted-out"]) })),
  identityChurn: listSince(eventRef.extend({ was: eventRef })),
  kindChanges: listSince(eventRef.extend({ was: z.string(), now: z.string() })),
  likelyDuplicates: listSince(z.strictObject({ a: likelyDuplicateRecord, b: likelyDuplicateRecord })),
  changes: z
    .strictObject({
      comparedWith: z.iso.datetime({ offset: true }).nullable(),
      newPicks: z.array(changeRef),
      moved: z.array(changeRef.extend({ from: z.string() })),
      gone: z.array(changeRef.extend({ reason: z.enum(GONE_REASONS) })),
    })
    .optional(),
});

/** Reads a committed JSON twin, filling the fields it predates. */
export function parseRunReport(raw: unknown): RunReport {
  return runReportSchema.parse(raw);
}

export function renderReportMarkdown(report: RunReport): string {
  const { counts, spend } = report;
  return `# ${reportTitle(report)}

Started ${report.startedAt}, finished ${report.finishedAt}. ${
    report.mode === "reverify-only"
      ? `Re-verified the events of today and the next ${plural(report.windowDays ?? 0, "day")} only: no list read, no search made, nothing created, no own page read but those saved since the last run.`
      : `Horizon ${report.horizonWeeks} weeks.`
  }

## Counts

| Count | Value |
| --- | ---: |
| Found | ${counts.found} |
| New | ${counts.new} |
| Updated | ${counts.updated} |
| Re-verified | ${counts.reverified} |
| Held unverified | ${counts.heldUnverified} |
| Held through an outage | ${counts.heldThroughOutage} |
| Held: lead source excluded | ${counts.heldSourceExcluded} |
| Not struck: starts after the horizon | ${counts.beyondHorizonUnstruck} |
| Not struck: starts after the last date the page listed | ${counts.beyondListingUnstruck} |
| Unverified by outage limit | ${counts.unverifiedByOutageLimit} |
| Unverified by an uncitable re-reading | ${counts.unverifiedByUncitableReading} |
| Kept on its stored citation | ${counts.keptOnStoredCitation} |
| Kept its opening: a later start read for a run already on | ${counts.keptOpening} |
| Not created: a venue-less sighting fitting more than one known event, none preferred | ${counts.venuelessAmbiguous} |
| Held for promotion | ${counts.heldForPromotion} |
| Released for promotion | ${counts.releasedForPromotion} |
| Dropped: outside geography | ${counts.outsideGeography} |
| Dropped: venue asked not to be listed | ${counts.optedOut} |
| Skipped as promotion | ${counts.skippedPromotion} |
| Skipped as not public | ${counts.skippedNotPublic} |
| Dropped: a field past its length cap | ${counts.overCap} |
| Uncitable: a date or time that does not exist, or an end before the start | ${counts.unusableDates} |
| Unverified: a quote not on its page | ${counts.quoteNotOnPage} |
| Own page: the named link's text does not name the event | ${counts.ownPageCorrected} corrected, ${counts.ownPageDropped} dropped |
| Stored neighborhoods off the list, placed again | ${report.offListNeighborhoods.reduce((n, r) => n + r.events, 0)} |
${EXPIRY_REASONS.map((reason) => `| Expired: ${reason} | ${counts.expired[reason]} |`).join("\n")}
| Archived: expired more than ${ARCHIVE_AFTER_WEEKS} weeks back | ${counts.archived} |
| Identity churn: title or primary page changed | ${report.identityChurn.length} |

## Spend

${spend.totalUsd.toFixed(4)} USD of a ${spend.capUsd} USD cap.${spend.capHit ? ` **Cap hit: no model calls were made after it.** Shortfall: ${plural(spend.shortfall.pagesNotExtracted, "page")} not extracted, ${plural(spend.shortfall.eventsNotReverified, "event")} not re-verified, ${plural(spend.shortfall.queriesNotSearched, "discovery search", "discovery searches")} not made, ${plural(spend.shortfall.leadsNotFollowed, "discovery lead")} not followed, ${plural(spend.shortfall.eventsNotCurated, "event")} not curated, ${plural(spend.shortfall.ownPagesNotRead, "own page")} not read; they stay as they were and are checked next run.` : ""}${spendByStage(spend.modelCalls)}

## Sources

${
  report.sources.length === 0
    ? "_No sources checked._"
    : [
        "| Source | Result | Extracted | Detail |",
        "| --- | --- | ---: | --- |",
        ...report.sources.map((s) => `| ${tableCell(s.name)} | ${s.result} | ${s.extracted} | ${tableCell(s.detail ?? "")} |`),
      ].join("\n")
}

## Own pages

${markdownList(
  report.ownPages.flatMap((o) => [
    `${o.source}: ${plural(o.read, "own page")} read, ${plural(o.timed, "time")}, ${plural(o.priced, "price")}, ${plural(o.aged, "age limit")}, ${plural(o.dayed, "run's days", "runs' days")}, ${plural(o.described, "description")} filled, ${o.kept} kept from an earlier read, ${o.reread > 0 ? `${o.reread} read again after an empty read, ` : ""}${o.neared > 0 ? `${o.neared} read again as the date neared, ` : ""}${o.source === UPCOMING_OWN_PAGES ? `${o.left} left for next run, ` : ""}${plural(o.dateDisagreements, "date disagreement")}, ${plural(o.failed, "failure")}`,
    ...o.problems.map((p) => `${o.source}: ${p}`),
  ]),
)}

## Discovery

${
  report.discovery.enabled
    ? `${plural(report.discovery.queries, "search", "searches")}, ${plural(report.discovery.aggregatorPages, "index page")} read for links, ${plural(report.discovery.pagesExtracted, "primary page")} extracted.${
        report.discovery.leadsOnSuggestedHosts > 0 ? ` ${plural(report.discovery.leadsOnSuggestedHosts, "lead")} skipped on hosts already suggested for promotion.` : ""
      }${
        report.discovery.leadsOnExcludedSources.length > 0
          ? `\n\n${markdownList(report.discovery.leadsOnExcludedSources.map((l) => `${plural(l.leads, "lead")} not followed: ${l.source} is excluded (${l.reason})`))}`
          : ""
      }${report.discovery.problems.length > 0 ? `\n\n${markdownList(report.discovery.problems)}` : ""}`
    : discoveryNotRun(report.discovery.notRun)
}

## Re-verification

${plural(report.reverification.pagesRead, "page")} re-read.

${markdownList(report.reverification.problems)}

## Curation

${plural(report.curation.judged, "event")} judged in ${plural(report.curation.calls, "call")}, ${report.curation.flagged} picked, ${plural(report.curation.close, "close call")}.${
  report.curation.rejudgedForPrompt > 0 ? ` ${report.curation.rejudgedForPrompt} re-judged under a changed prompt.` : ""
}${
  report.curation.problems.length > 0 ? `\n\n${markdownList(report.curation.problems)}` : ""
}${
  report.curation.datedWhyLines.length > 0
    ? `\n\nWhy-lines that state their pick's end date, which the card already shows (still flagged):\n\n${markdownList(
        report.curation.datedWhyLines.map((d) => `${d.id} "${d.title}": "${d.whyLine}"`),
      )}`
    : ""
}

${picksSection(report.curation)}

## Failing sources

${markdownList(report.failingSources)}

## Sources gone quiet

Read this run and giving no event, though events found on them in the last weeks are still in the dataset. A season may be over, or the calendar may have moved or changed: open the page and look. One whose page lists events after the horizon is only between seasons.

${markdownList(report.quietSources.map((s) => `${s.source}: ${plural(s.records, "earlier record")}${s.lastVerified === undefined ? "" : `, the last seen ${s.lastVerified}`}${s.listsLater ? "; its page lists events after the horizon" : ""}`))}

## Unmappable neighborhoods

${unmappableSection(report.unmappableNeighborhoods)}

## Stored neighborhoods off the list

${markdownList(report.offListNeighborhoods.map((r) => `"${r.stored}": ${plural(r.events, "event")} placed in ${r.placed}`))}

## Venue neighborhoods

${markdownList(report.venueNeighborhoods.map((r) => `${r.venue}: ${plural(r.events, "event")} placed in ${r.placed} by the venue table`))}

## Venues without a row

Venues with active events and no row in data/venues.yaml, most events first; a row gives the venue's page an address and can place its events in a neighborhood (ADR 0013).

${markdownList(report.venuesWithoutRow.map((r) => `${r.venue}: ${plural(r.events, "event")}`))}

## Unverified by outage limit

${eventList(report.outageLimited)}

## Unverified by an uncitable re-reading

${eventList(report.uncitableReadings)}

## Kept on its stored citation

${markdownList(report.keptOnStoredCitation.map((e) => `${e.title}: ${e.primaryUrl} (${e.failedQuote})`))}

## Kept its opening

${markdownList(report.keptOpening.map((e) => `${e.title} (${e.id}): opened ${e.storedStart}; the reading gave ${e.readStart}`))}

## Cancellations from elsewhere

${markdownList(report.cancellationsFromElsewhere.map((c) => `${c.reportedBy} says ${c.title} (${c.primaryUrl}) is cancelled; the event was left as it was`))}

## Called off on their own page

${markdownList(
  report.calledOffOnOwnPage.map(
    (c) =>
      `${c.title} (${c.id}): ${c.page} says "${c.quote}"; ${c.says === "cancelled" ? "expired as cancelled" : "postponed, so hidden until its list gives a new date"}${c.on === report.runDate ? "" : `, since ${c.on}; its list still gives the date`}`,
  ),
)}

## Skipped: expired as a promotion, not public, outside the geography or opted out

${markdownList(report.skippedAsExpired.map((e) => `${e.title}: ${e.primaryUrl} (expired as ${e.reason}; left so)`))}

## Identity churn

${markdownList(report.identityChurn.map((c) => `${c.was.title} (${c.was.primaryUrl}) is now ${c.title} (${c.primaryUrl})`))}

## Kind changes

${markdownList(report.kindChanges.map((c) => `${c.title} (${c.primaryUrl}): was ${c.was}, now ${c.now}`))}

## Likely duplicates

${markdownList(report.likelyDuplicates.map(({ a, b }) => `${likelyDuplicateLine(a)} and ${likelyDuplicateLine(b)}`))}

## Held for promotion

${markdownList([
  ...report.heldForPromotion.map((h) => `${h.host}: ${plural(h.events, "event")} held`),
  ...report.releasedForPromotion.map((h) => `${h.host}: ${plural(h.events, "event")} released`),
])}

## Promotion suggestions

${markdownList(report.promotionSuggestions.map((p) => `${p.host}: events found in ${p.runsSeen} runs, ${plural(p.heldEvents, "held event")} promotion would release, e.g. ${p.exampleUrl}`))}
${report.changes === undefined ? "" : changesSection(report.changes)}`;
}

/**
 * The Spend section's table: for each stage that made a call, how many, how many threw, what they
 * cost and how long they took added up. Nothing when no call went out.
 */
function spendByStage(calls: RecordedModelCall[]): string {
  if (calls.length === 0) return "";
  const rows = new Map<ModelStage | undefined, { calls: number; failed: number; usd: number; ms: number }>();
  for (const call of calls) {
    const row = rows.get(call.stage) ?? { calls: 0, failed: 0, usd: 0, ms: 0 };
    row.calls++;
    if ("error" in call) row.failed++;
    row.usd += call.costUsd ?? 0;
    row.ms += call.ms ?? 0;
    rows.set(call.stage, row);
  }
  const order: (ModelStage | undefined)[] = [...MODEL_STAGES, undefined];
  return [
    "",
    "",
    "| Stage | Calls | Failed | USD | Minutes |",
    "| --- | ---: | ---: | ---: | ---: |",
    ...order.flatMap((stage) => {
      const row = rows.get(stage);
      return row ? [`| ${stage ?? "not recorded"} | ${row.calls} | ${row.failed} | ${row.usd.toFixed(4)} | ${(row.ms / 60_000).toFixed(1)} |`] : [];
    }),
    "",
    "Minutes add up each call's own time; calls made side by side overlap, so they can sum past the run's.",
  ].join("\n");
}

/** Why the discovery lane did not run (#255); a report from before the reason was kept says only that it was off. */
function discoveryNotRun(notRun: RunReport["discovery"]["notRun"]): string {
  if (notRun === undefined) return "_Disabled._";
  if (notRun.reason !== "cadence") return notRun.reason === "off" ? "_Not run: discovery is off for this run._" : "_Not run: a midweek pass searches nothing._";
  return `_Not run: the lane runs in a month's first run, and last ran ${notRun.lastRan}._`;
}

/** The site's changes page in words (#135): new picks, moves with the start they had, and what went. */
function changesSection(changes: RunChanges): string {
  const heading = changes.comparedWith === null ? "## Changes (first run)" : `## Changes since the run of ${changes.comparedWith}`;
  const lines = [
    ...changes.newPicks.map((e) => `${e.title} (${e.primaryUrl}), a new pick`),
    ...changes.moved.map((e) => `${e.title} (${e.primaryUrl}), from ${e.from}`),
    ...changes.gone.map((e) => `${e.title} (${e.primaryUrl}), ${e.reason === "cancelled" ? "cancelled" : "no longer listed"}`),
  ];
  return `\n${heading}\n\n${markdownList(lines)}\n`;
}

/**
 * The records ending the run in the catch-all (#104): a line counting them all and those an earlier
 * report listed or counted, then the rest, but for those with no venue, which are counted in one line.
 */
function unmappableSection(inCatchAll: RunReport["unmappableNeighborhoods"]): string {
  if (inCatchAll.length === 0) return markdownList([]);
  const before = inCatchAll.filter((u) => u.listedBefore).length;
  const ofThem = before === 0 ? "none" : before === inCatchAll.length ? "all" : `${before}`;
  const newHere = inCatchAll.filter((u) => !u.listedBefore);
  const venueless = newHere.filter((u) => u.venue === undefined).length;
  const lines = [
    ...newHere
      .filter((u) => u.venue !== undefined)
      .map((u) => `${u.eventTitle} at ${u.venue}: ${u.proposed !== undefined ? `the extractor proposed "${u.proposed}"` : "no neighborhood proposed"}`),
    ...(venueless > 0 ? [`${plural(venueless, "new one", "new ones")} with no venue`] : []),
  ];
  const total = `In the catch-all as the run ends: ${plural(inCatchAll.length, "event")}, ${ofThem} of them in an earlier report.`;
  return lines.length === 0 ? total : `${total}\n\n${markdownList(lines)}`;
}

/** A record of a likely duplicate pair as the Markdown shows it: title, then id, days and primary page. */
function likelyDuplicateLine(r: LikelyDuplicateRecord): string {
  const days = r.firstDay === null ? "recurring" : r.end === null || r.end === r.firstDay ? r.firstDay : `${r.firstDay} to ${r.end}`;
  return `${r.title} (${r.id}, ${days}, ${r.primaryUrl})`;
}

function eventList(events: EventRef[]): string {
  return markdownList(events.map((e) => `${e.title}: ${e.primaryUrl}`));
}

/** A pick's dates as the report shows them: the start, a run's start–end, or "through" an end alone. */
function pickDates({ start, end }: { start?: string; end?: string }): string {
  const [from, to] = [start?.slice(0, 10), end?.slice(0, 10)];
  if (from !== undefined && to !== undefined && to !== from) return `${from}–${to}`;
  if (from !== undefined) return from;
  return `through ${to}`;
}

const counted = (counts: { name: string; count: number }[]) => counts.map((c) => `${c.name} ${c.count}`).join(", ");

/** The picks, close calls, moves and hand entries of the run (ADR 0014), the part of the report a person reads to overrule the model. */
function picksSection({ picks, closeCalls, moved, byKind, byReason, handPicks }: RunReport["curation"]): string {
  // Each line ends with the event's id, what an entry in data/picks.yaml names.
  const pickLines = picks.map((p) => `${pickDates(p)} ${p.title} at ${p.venue} [${p.reason}]: ${p.whyLine}${p.marks.length > 0 ? ` (${p.marks.join(", ")})` : ""} \`${p.id}\``);
  const closeLines = closeCalls.map((c) => `${pickDates(c)} ${c.title} at ${c.venue}: ${c.closeNote} \`${c.id}\``);
  const moveLines = moved.map((m) => `${m.title}: ${m.from} → ${m.to} (${m.cause}) \`${m.id}\``);
  return [
    "### Picks",
    ...(picks.length > 0 ? [`By kind: ${counted(byKind)}. By reason: ${counted(byReason)}.`] : []),
    markdownList(pickLines),
    "### Close calls",
    markdownList(closeLines),
    "### Moved this run",
    markdownList(moveLines),
    "### Hand picks",
    `${plural(handPicks.applied, "entry", "entries")} applied.`,
    ...(handPicks.stale.length > 0 ? ["Stale entries, not applied:", markdownList(handPicks.stale.map((s) => `${s.id} "${s.title}": ${s.note}`))] : []),
    ...(handPicks.changed.length > 0 ? ["Hand-governed events whose facts changed this run:", markdownList(handPicks.changed.map((c) => `${c.id} "${c.title}"`))] : []),
  ].join("\n\n");
}
