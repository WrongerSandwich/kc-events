import { z } from "zod";
import { normalizeName } from "./identity.js";

const DEFAULT_MODELS = { extraction: "openai/gpt-6-luna", curation: "anthropic/claude-sonnet-5.5" };

/** The catch-all for an address that maps to nothing on the neighborhood list; it is in no region. */
export const ELSEWHERE_IN_THE_METRO = "Elsewhere in the metro";

export const DEFAULT_KINDS = [
  "music",
  "theater/dance",
  "comedy",
  "art/exhibitions",
  "festivals/markets",
  "food/drink",
  "sports",
  "film",
  "talks/readings",
  "outdoors/community",
  "other",
] as const;

/**
 * Third-party listing sites: read only as an index of leads, never extracted from (ADR 0001).
 * A host matches itself and its subdomains.
 */
export const DEFAULT_AGGREGATOR_HOSTS = [
  "do816.com",
  "visitkc.com",
  "thepitchkc.com",
  "kansascity.com",
  "kcparent.com",
  "allevents.in",
  "songkick.com",
  "bandsintown.com",
  "patch.com",
  "feverup.com",
] as const;

/** Hosts never followed as leads: social media and the like, which need a login or carry no primary page. */
export const DEFAULT_IGNORED_HOSTS = [
  "facebook.com",
  "instagram.com",
  "x.com",
  "twitter.com",
  "tiktok.com",
  "youtube.com",
  "linkedin.com",
  "pinterest.com",
  "reddit.com",
  "google.com",
  "apple.com",
] as const;

/**
 * Ticketing and event platforms many organizers sell through: their event pages are primary pages,
 * but the host is no one source, so it is never suggested for promotion.
 */
export const DEFAULT_PLATFORM_HOSTS = [
  "eventbrite.com",
  "ticketmaster.com",
  "livenation.com",
  "axs.com",
  "dice.fm",
  "etix.com",
  "seetickets.us",
  "tixr.com",
  "universe.com",
  "simpletix.com",
  "ovationtix.com",
] as const;

/**
 * A ticketing platform's listing pages (search, browse, category): index pages like an aggregator's,
 * while the platform's event pages stay primary pages. Host to path prefixes; a host matches itself
 * and its subdomains, and a prefix matches the URL path at a segment boundary.
 */
export const DEFAULT_PLATFORM_INDEX_PATHS: Record<string, string[]> = {
  "ticketmaster.com": ["/discover/", "/search"],
  "eventbrite.com": ["/d/", "/b/"],
};

const discoverySchema = z.strictObject({
  enabled: z.boolean().default(false),
  /**
   * How often the lane runs when it is on (#255): every run, or only in the first run of a calendar month, the
   * dataset's `discoveryLastRan` saying when it last did. `pnpm research --discovery` runs it whatever this says.
   */
  cadence: z.enum(["weekly", "monthly"]).default("weekly"),
  /** The geography in the few words a search engine wants; queries are built from it. */
  place: z.string().min(1).default("Kansas City"),
  resultsPerQuery: z.number().int().positive().default(5),
  linksPerAggregatorPage: z.number().int().positive().default(10),
  aggregatorHosts: z.array(z.string().min(1)).default([...DEFAULT_AGGREGATOR_HOSTS]),
  ignoredHosts: z.array(z.string().min(1)).default([...DEFAULT_IGNORED_HOSTS]),
  platformHosts: z.array(z.string().min(1)).default([...DEFAULT_PLATFORM_HOSTS]),
  platformIndexPaths: z
    .record(z.string().min(1), z.array(z.string().startsWith("/")).min(1))
    .default(() => structuredClone(DEFAULT_PLATFORM_INDEX_PATHS)),
  /**
   * Ticketing platforms whose pages are rendered by script (#143), each with a CSS selector for one rendered listing:
   * a page of performances on one, followed from an event's own page, is fetched through the browser, waiting for it.
   */
  platformWaitFor: z.record(z.string().min(1), z.string().min(1)).default({}),
});

/** A hostname as `URL.hostname` gives one: dot-separated labels of letters, digits and hyphens. */
const HOSTNAME = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
/**
 * The longest pause a host may be given (#349). The own-page pass waits it once for every page on the host, so one a
 * typo made of minutes (3000 for 30) would run the weekly job past its 90-minute limit.
 */
export const MAX_HOST_PAUSE_SECONDS = 120;
/** The most pages a day saved from one host: the job is for a host that refuses the job after a few. */
const MAX_SAVED_PAGES_PER_DAY = 5;

/**
 * The run config: a typed object loaded from the committed config file.
 * Strict, so a secret pasted into the file is rejected; secrets come from env only.
 */
export const configSchema = z
  .strictObject({
  horizonWeeks: z.number().int().positive().default(8),
  timezone: z.string().default("America/Chicago"),
  geography: z
    .string()
    .min(1)
    .default("Kansas City metro on both sides of the state line"),
  spendCapUsd: z.number().positive().default(5),
  /**
   * How many times each registry page is read with the extraction model (#224): at 2, both reads start
   * together and the first's sightings merge ahead of the second's. Discovery, re-verification and own
   * pages are read once either way.
   */
  extractionReads: z.union([z.literal(1), z.literal(2)]).default(2),
  /**
   * How many pages each stage reads at once (#252): registry pages, discovery leads, re-verified pages
   * and own pages. A registry page's two reads count as one page. Their model calls go out in page
   * order, each checked against the spend cap, so up to about two calls for each page in flight can
   * end past the cap. At 1, one page at a time.
   */
  concurrency: z.number().int().positive().default(4),
  /**
   * The most own pages the pass before curation reads in a run (#254), nearest start first; the rest are read
   * at a later run, nearest first again, and the report counts them. At 0 only the picks' pass after curation reads.
   */
  ownPageReadsPerRun: z.number().int().nonnegative().default(150),
  models: z
    .strictObject({
      extraction: z.string().min(1).default(DEFAULT_MODELS.extraction),
      curation: z.string().min(1).default(DEFAULT_MODELS.curation),
    })
    .default(DEFAULT_MODELS),
  kinds: z
    .array(z.string().min(1))
    .min(1)
    .refine((kinds) => kinds.includes("other"), { message: 'kinds must include "other" as the escape hatch' })
    .default([...DEFAULT_KINDS]),
  /** Region to its neighborhoods; the extractor picks from all of them plus the catch-all. With none listed, every address lands in the catch-all. */
  neighborhoods: z
    .record(z.string().min(1), z.array(z.string().min(1)).min(1))
    .superRefine((regions, ctx) => {
      const regionByName = new Map<string, string>();
      for (const [region, neighborhoods] of Object.entries(regions)) {
        for (const neighborhood of neighborhoods) {
          const key = normalizeName(neighborhood);
          if (key === normalizeName(ELSEWHERE_IN_THE_METRO)) {
            ctx.addIssue({ code: "custom", message: `"${neighborhood}" is the catch-all and belongs to no region, but ${region} lists it` });
          } else if (regionByName.has(key)) {
            ctx.addIssue({ code: "custom", message: `"${neighborhood}" is listed under both ${regionByName.get(key)} and ${region}` });
          } else regionByName.set(key, region);
        }
      }
    })
    .default({}),
  discovery: discoverySchema.default(discoverySchema.parse({})),
  /**
   * Venue aliases (ADR 0007): a venue's display name to the other names it goes by, a room inside it
   * or a program that runs there. Event identity treats them all as one venue. Hand-kept.
   */
  venueAliases: z.record(z.string().min(1), z.array(z.string().min(1))).default({}),
  // A venue's neighborhood is a row of the venue table, data/venues.yaml (ADR 0013, amended #258), not of this file.
  /**
   * Places a page may name that are outside the geography (ADR 0015): a reading placed in one is dropped as outside
   * the geography whatever its flag said, and a stored event placed in one is expired as `outside-geography` and
   * never moved to the catch-all. No region may list one, and none is the catch-all.
   */
  outsidePlaces: z.array(z.string().min(1)).default([]),
  /**
   * Venues that asked not to be listed (ADR 0018): a reading at one, matched as event identity matches venues (aliases
   * included), is dropped whatever source lists it, a stored event at one is expired as `opted-out`, and the site
   * publishes nothing at one, ended pages, redirects and venue pages included.
   */
  optedOutVenues: z.array(z.string().min(1)).default([]),
  /**
   * A host to the seconds between two requests to it (#349), for a host whose owner asked for a pace by other means
   * than a robots.txt `Crawl-delay`: the fetch policy waits the longer of this and the crawl delay, and this is not held
   * to the crawl delay's cap. The key is a hostname as a URL gives it, with no scheme, port or path, since anything else
   * would match no request and pause nothing.
   */
  hostPauseSeconds: z
    .record(
      z.string().regex(HOSTNAME, { message: "a host is a hostname alone (tickets.example.org), with no scheme, port or path" }),
      z.number().positive().max(MAX_HOST_PAUSE_SECONDS),
    )
    .default({}),
  /**
   * A host to the own pages saved from it a day, between runs (`saved-pages.ts`), for a host that refuses the job after
   * a few pages. Only for hosts fetched plainly. The key is a hostname, as in `hostPauseSeconds`.
   */
  savedPagesPerDay: z
    .record(
      z.string().regex(HOSTNAME, { message: "a host is a hostname alone (tickets.example.org), with no scheme, port or path" }),
      z.number().int().positive().max(MAX_SAVED_PAGES_PER_DAY),
    )
    .default({}),
})
  .superRefine((config, ctx) => {
    // A host is matched whatever its case, so two spellings of one would leave which value holds to the file's order.
    for (const key of ["hostPauseSeconds", "savedPagesPerDay"] as const) {
      const listed = new Set<string>();
      for (const host of Object.keys(config[key])) {
        if (listed.has(host.toLowerCase())) {
          ctx.addIssue({ code: "custom", path: [key, host], message: `"${host}" is listed twice, in two spellings` });
        }
        listed.add(host.toLowerCase());
      }
    }
    for (const place of config.outsidePlaces) {
      const key = normalizeName(place);
      if (key === normalizeName(ELSEWHERE_IN_THE_METRO)) {
        ctx.addIssue({ code: "custom", path: ["outsidePlaces"], message: `"${place}" is the catch-all, which is inside the geography` });
      }
      for (const [region, neighborhoods] of Object.entries(config.neighborhoods)) {
        if (normalizeName(region) === key) {
          ctx.addIssue({ code: "custom", path: ["outsidePlaces"], message: `"${place}" is outside the geography, but it is a region's name` });
        } else if (neighborhoods.some((n) => normalizeName(n) === key)) {
          ctx.addIssue({ code: "custom", path: ["outsidePlaces"], message: `"${place}" is outside the geography, but ${region} lists it` });
        }
      }
    }
  });

export type RunConfig = z.infer<typeof configSchema>;

export function parseConfig(raw: unknown): RunConfig {
  return configSchema.parse(raw);
}
