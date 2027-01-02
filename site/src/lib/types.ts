export type Recurrence = "one-off" | "limited-run" | "recurring";

/**
 * Why an event is a pick (ADR 0014): the job's PICK_REASONS vocabulary, spelled out here as Recurrence is, since nothing
 * under lib/ imports the job; load-dataset.ts, which does, checks the two agree at compile time.
 */
export type PickReason = "rare" | "big-name" | "occasion" | "tradition" | "unusual" | "major-run";

/** An active event as the site sees it: the job's record minus its internals, plus region. */
export type PublishedEvent = {
  id: string;
  title: string;
  /** Local ISO date (YYYY-MM-DD) or date-time with offset, as the job wrote it. Absent for recurring events, and for a limited run already underway when first read. */
  start?: string;
  end?: string;
  /** Recurring events only, e.g. "Every Tuesday, 7pm". */
  schedule?: string;
  /** The venue's display name: the page's name, or the venue research.config.yaml's venueAliases file it under. */
  venue: string;
  /** The page's name when it was a room inside the venue ("Helzberg Hall"); see venueLine. */
  room?: string;
  neighborhood: string;
  region: string;
  /** The page the date and venue were read from; what the verified line names. */
  primaryUrl: string;
  /** The event's own page when the job found one linked from the primary page; where "Details and tickets" goes (see detailsUrl). */
  eventUrl?: string;
  /** The price as the event's own page stated it ("Free", "$25–$45"), when a read of it gave one (#133). */
  price?: string;
  /** Its own page says it is free to anyone who comes (#101); absent when it does not say so, which is not to say it costs. */
  free?: true;
  /** The age limit as the event's own page stated it ("21+", "All ages"), when a read of it gave one (#133). */
  ages?: string;
  /**
   * A limited run's weekdays when its own page stated them (#143), as weekday() numbers (0 is Sunday) in the job's week
   * order, Monday first; without them it is open every day of its span.
   */
  days?: number[];
  /** The days in words ("Fri–Sun"), written by the build (daysPhrase) so the pages need not; present exactly with days. */
  daysLine?: string;
  /** The days are the venue's regular open ones, from its table row, and not the run's own page's; present only with days. */
  venueDays?: true;
  /** Dates within the run its venue is closed on one of those days, a holiday, as its table row gives them; only with venueDays. */
  closed?: string[];
  kind: string;
  recurrence: Recurrence;
  dontMiss: boolean;
  /** The reason the event is a pick (ADR 0014, #272); present exactly when dontMiss is true, as whyLine is. */
  pickReason?: PickReason;
  whyLine?: string;
  lastVerified: string;
  /** Only in the explorer once a search has fetched search.json, for the search to look in; never in the page's payload. */
  description?: string;
};

/** The small half of the build's output, src/generated/meta.ts: what every page and island may import. */
export type PublishedMeta = {
  kinds: string[];
  /** The config's regions in order, then the catch-all. */
  regions: string[];
  lastSuccessfulRun: string;
  /** The local date the build ran on (or SITE_TODAY); islands render with it first, then the visitor's. */
  buildToday: string;
  timeZone: string;
};

/** What the page says each event is, by event id, for the events that have one, ended ones too; only the event page reads it. */
export type PublishedDescriptions = Record<string, string>;

/**
 * A past event's URL that redirects (#303, ADR 0017), by event id: the path it sends to, its venue's page or the
 * event page of the record a duplicate was folded into. Each is a static page of its own, never a listing.
 */
export type PublishedRedirects = Record<string, string>;

/** A venue page's old slug, from before the job filed its name under another venue's, to the page the venue is on now. */
export type MovedVenues = Record<string, string>;

/** One weekly edition (src/lib/edition.ts), for the front page, its own page and its printed sheet; only Astro pages read it. */
export type PublishedEdition = {
  /** The Thursday it is dated. */
  date: string;
  /** What its week draws on: every published event still to come, and the past ones not over before it came out. */
  events: PublishedEvent[];
  /** New to the list, chosen from when each record was first seen, which no published event says. */
  fresh: PublishedEvent[];
  /** Those of its events whose URL goes nowhere by now (ADR 0017), to be named and not linked. */
  unlinked: string[];
};

/** The public /events.json: the published events, each with its description when it has one. */
export type PublishedDataset = {
  schemaVersion: number;
  /** When the build wrote the file, as an ISO instant. */
  generatedAt: string;
  lastSuccessfulRun: string;
  events: (PublishedEvent & { description?: string })[];
};

/** What the site says about the job, taken from the job so the words cannot drift from it; only Astro pages read it. */
export type PublishedAbout = {
  /** The product token in the user agent, which a robots.txt group names. */
  crawler: string;
  /** The job's user agent, verbatim. */
  userAgent: string;
  /** research.config.yaml's `geography`, the footer's one sentence about where the list covers. */
  geography: string;
  /** research.config.yaml's `horizonWeeks`: how far ahead a run reads, which the kind and region pages list through (#138). */
  horizonWeeks: number;
  /** Each config region's neighborhoods, in the config's order, for the region pages; the catch-all lists none. */
  neighborhoods: Record<string, string[]>;
};

/** One weekly run's figures, from its report, for the How it works page's strip and spend bar. */
export type RunFigures = {
  /** The report's run date, YYYY-MM-DD. */
  runDate: string;
  /** From the run's start to its finish, rounded to the minute and never less than one. */
  minutes: number;
  /** Sources the run tried to read: every one but those excluded from it. */
  sourcesTried: number;
  /** Sources that could not be fetched, or that refused the job. */
  sourcesFailed: number;
  found: number;
  new: number;
  updated: number;
  modelCalls: number;
  /** Calls that threw. */
  modelCallsFailed: number;
  spendUsd: number;
  capUsd: number;
  /** Each stage that made a call, most spend first; none when the report records no call's stage. */
  stages: { stage: string; calls: number; usd: number }[];
};

/** The job's and the site's constants the How it works page states (CONSTANTS in src/build/how-it-works.ts). */
export type HowItWorksConstants = Record<
  | "strikesToExpire" | "outagesToUnverify" | "runsToStale" | "horizonSlackDays" | "fuzzyDateWindowDays" | "failingSourceRuns"
  | "emptyReadingGuard" | "reverifyDays" | "archiveAfterWeeks" | "curationBatchSize" | "whyLineCap" | "maxPageChars" | "maxBodyBytes"
  | "defaultCrawlDelayMs" | "maxCrawlDelayMs" | "calibrationLow" | "calibrationHigh" | "minPublished" | "staleAfterDays"
  | "emptyReadsKept" | "earlyReadDays" | "nearReadDays",
  number
>;

/** What the How it works page is given at build (src/generated/how-it-works.ts), so that no figure on it is typed from a run by hand. */
export type PublishedHowItWorks = {
  /** research.config.yaml's settings the page names. */
  settings: {
    horizonWeeks: number;
    spendCapUsd: number;
    extractionReads: number;
    concurrency: number;
    ownPageReadsPerRun: number;
    extractionModel: string;
    curationModel: string;
    discoveryCadence: string;
    discoveryResultsPerQuery: number;
    /** How many searches discovery makes: one for each kind the config lists but the catch-all, "other". */
    discoverySearches: number;
  };
  constants: HowItWorksConstants;
  /** The cron lines of the weekly run, the midweek pass and the nightly rebuild, and the run's two waits, in minutes. */
  schedule: { weeklyCron: string; midweekCron: string; deployCron: string; runTimeoutMinutes: number; deployWaitMinutes: number };
  /** What this build publishes. */
  counts: { activeEvents: number; picks: number };
  /** The newest weekly run's figures; absent when no weekly report was found beside the dataset. */
  run?: RunFigures;
};

/** An event that went this run: listed as text with its page, since it has no page of its own any more. */
export type GoneEvent = {
  title: string;
  /** The venue's display name, when the expired record is still in the dataset (it always is the week it goes). */
  venue?: string;
  start?: string;
  primaryUrl: string;
  /** "two-strike": twice not found on its page; the changes page says "No longer on the page it was listed on". */
  reason: "cancelled" | "two-strike";
};

/** What the changes page lists (#135), src/generated/changes.ts. */
export type PublishedChanges = {
  /** Published events first seen in the week through the last run, by start. */
  newThisWeek: PublishedEvent[];
  /** The last run against the one before it; absent when its report records none (reports before #135). */
  comparison?: {
    /** The run compared with; null when the last run was the first. */
    comparedWith: string | null;
    newPicks: PublishedEvent[];
    /** Each with the start it had before. */
    moved: { event: PublishedEvent; from: string }[];
    gone: GoneEvent[];
  };
};

/** A venue table row's address (#137), split from its one line ("1601 Broadway Blvd, Kansas City, MO 64108"). */
export type VenueAddress = { street: string; locality: string; region: "MO" | "KS"; postalCode: string };

/** A venue table row's position (#137), in decimal degrees. */
export type Geo = { lat: number; lng: number };

/**
 * What the newest weekly run made of the calendars that list the venue, for a page with nothing on it: read, on a day;
 * none of them read that day, though the run tried; or none that the run reads at all.
 */
export type VenueCalendar = { state: "read" | "failed"; on: string } | { state: "not-read" };

/** A museum's hours, from its table row: "Sat–Mon 10 am–5 pm, Thu & Fri 10 am–9 pm", and where and when they were read. */
export type VenueHours = {
  line: string;
  /** The closures still ahead, soonest first; absent when the venue's own site names none, which is not to say it has none. */
  closed?: { from: string; to: string }[];
  source: string;
  read: string;
};

/**
 * A venue page, /v/<slug> (#137): every venue a published event is at, and every row of data/venues.yaml. The address,
 * position, and site come from the row; a venue with none has its events and its neighborhood alone.
 */
export type PublishedVenue = {
  /** venueSlug of the name; the events at the venue are those whose venue has this slug. */
  slug: string;
  /** The row's name, else the spelling most of its events give. */
  name: string;
  address?: VenueAddress;
  geo?: Geo;
  /** The venue's own site. */
  url?: string;
  /** The neighborhood most of its published events give; absent when it has none. */
  neighborhood?: string;
  region?: string;
  /** Only on a venue with nothing listed, and only when the build has a weekly report and the registry to say it from. */
  calendar?: VenueCalendar;
  /** Only for a museum whose table row gives them. */
  hours?: VenueHours;
  /**
   * How many records are at the venue, by kind, every status and the archive counted (#149): what the venue generally
   * hosts, which colours its drawing. Absent when no record names it.
   */
  kindCounts?: Record<string, number>;
};

/**
 * What loadPublished returns; the generator writes `events` to src/generated/events.ts, `ended` to ended.ts,
 * `redirects` to redirects.ts, `descriptions` to descriptions.ts, `about` to about.ts, `changes` to changes.ts, `venues`
 * and `movedVenues` to venues.ts, `howItWorks` to how-it-works.ts, and the rest to meta.ts. `ended` is the past events whose page stays
 * up, marked ended, for a while (#303), listed nowhere but their own page.
 */
export type Published = PublishedMeta & { events: PublishedEvent[]; ended: PublishedEvent[]; redirects: PublishedRedirects; descriptions: PublishedDescriptions; about: PublishedAbout; changes: PublishedChanges; venues: PublishedVenue[]; movedVenues: MovedVenues; howItWorks: PublishedHowItWorks; editions: PublishedEdition[] };
