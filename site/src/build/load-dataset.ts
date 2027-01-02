/**
 * Build-time only: the one place the site reads the research job's files and types. Parses with the
 * job's own schemas, keeps active non-past events, and projects them to what the browser sees.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parse as parseYaml } from "yaml";
import { PRODUCT, USER_AGENT } from "../../../src/adapters/identity.ts";
import { ELSEWHERE_IN_THE_METRO, parseConfig, type RunConfig } from "../../../src/config.ts";
import { DATASET_SCHEMA_VERSION, parseArchive, parseDataset, WEEKDAYS, type Event, type PickReason as JobPickReason, type Weekday } from "../../../src/dataset.ts";
import { plainlyFree } from "../../../src/free.ts";
import { genericVenueName, streetAddress, throughDuplicates, venueAndRoom } from "../../../src/identity.ts";
import { optedOutVenue, outsidePlace, regionOf } from "../../../src/taxonomy.ts";
import { toLocalDate } from "../../../src/time.ts";
import { addDays, daysBetween, isDateOnly, isValidDate, localDate } from "../lib/dates";
import { editionDates, editionEnd, newToTheList } from "../lib/edition";
import { firstDay, isPast, lastDay, playsOn } from "../lib/events";
import type { MovedVenues, PickReason, Published, PublishedDescriptions, PublishedEdition, PublishedEvent, PublishedRedirects } from "../lib/types";
import { venuePath, venueSlug } from "../lib/venues";
import { publishedChanges, readRunChanges } from "./changes.ts";
import { howItWorks } from "./how-it-works.ts";
import { href } from "./href.ts";
import { isProductionBuild, knownOrigin } from "./origin.ts";
import { buildVenues, daysPhrase, hoursHold, readVenueTable, VENUE_PAGE_DAYS, type RecentVenue, type VenueRow } from "./venues.ts";
import { venueCalendars } from "./venue-calendars.ts";

/** True when A and B are the same union (each assignable to the other), never otherwise. */
type SameUnion<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
/** lib/types.ts spells the job's pick reasons out rather than importing them; a reason added on either side alone fails here. */
true satisfies SameUnion<PickReason, JobPickReason>;

/** Bumped by hand when the site is updated for a new dataset shape; a job-side bump fails the build until then. */
export const SITE_EXPECTS_SCHEMA_VERSION = 1;
/** Raw bytes of the projected events; past this the explorer's one-page design needs rethinking. */
export const MAX_PAYLOAD_BYTES = 400_000;
/**
 * Fewest published events a build will deploy (audit E14): a job bug that leaves everything unverified or expired
 * would otherwise replace a good site with an empty one. A real week publishes hundreds (455 on the 10-19 run).
 * SITE_ALLOW_SMALL=1 lifts it, for the fixture builds and the tests (vitest.config.ts sets it).
 */
export const MIN_PUBLISHED = 50;

/** How far the build's today may be from the last successful run's day, either way, before it is taken for a wrong clock or SITE_TODAY. */
export const MAX_DAYS_FROM_RUN = 14;

/** The SITE_TODAY (or today option) that means the last successful run's local day. */
export const LAST_RUN = "last-run";

/** The job's event ids; the sitemap and `view-transition-name` take them as they are. */
const EVENT_ID = /^evt_[0-9a-f]{12}$/;

/** An end that falls before its start: by instant when both carry a time, else by day (a date end on a timed start's day is not before it). */
function endsBeforeStart(start: string, end: string): boolean {
  if (!isDateOnly(start) && !isDateOnly(end)) return Date.parse(end) < Date.parse(start);
  return localDate(end) < localDate(start);
}

/**
 * Why the pages cannot render an event the job's schema lets through, or undefined when they can: a one-off with no
 * start (the tile and the front page read it), an end before the start (an invalid calendar file, a future event
 * dropped as past), a kind with no colour, icon or filter, or an id the sitemap and view transitions cannot carry.
 */
function unrenderable(e: Event, config: RunConfig): string | undefined {
  if (!EVENT_ID.test(e.id)) return `event id ${JSON.stringify(e.id)} is not evt_ and twelve hex digits`;
  if (e.recurrence === "one-off" && e.start === undefined) return `event ${e.id} is a one-off with no start`;
  if (e.start !== undefined && e.end !== undefined && endsBeforeStart(e.start, e.end)) return `event ${e.id} has its end, ${e.end}, before its start, ${e.start}`;
  if (!config.kinds.includes(e.kind)) return `event ${e.id} has kind "${e.kind}", which research.config.yaml does not list`;
  return undefined;
}

/** Throws on an active event the pages cannot render (see unrenderable): the build refuses rather than publish it. */
function assertRenderable(e: Event, config: RunConfig): void {
  const problem = unrenderable(e, config);
  if (problem !== undefined) throw new Error(problem);
}

/** Throws when the job's dataset schema version is not the one this site was written against. */
export function checkSchemaVersion(jobVersion: number, siteVersion: number = SITE_EXPECTS_SCHEMA_VERSION): void {
  if (jobVersion !== siteVersion) {
    throw new Error(`dataset schema version ${jobVersion} but the site expects ${siteVersion}; update site/src/build and bump SITE_EXPECTS_SCHEMA_VERSION`);
  }
}

/** A listed neighborhood's region; a neighborhood that names a region is that region; anything else is the catch-all. */
export function regionFor(neighborhood: string, config: RunConfig): string {
  const listed = regionOf(neighborhood, config);
  if (listed !== undefined) return listed;
  const named = Object.keys(config.neighborhoods).find((r) => r.toLowerCase() === neighborhood.trim().toLowerCase());
  return named ?? ELSEWHERE_IN_THE_METRO;
}

/** A published venue that names no one place: generic words only ("Galleries") or a street address. */
function vagueVenue(venue: string): boolean {
  return genericVenueName(venue) || streetAddress(venue);
}

/** "A (2), B (1)": each value with how many times it occurs, in first-seen order. */
function tally(values: string[]): string {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].map(([v, c]) => `${v} (${c})`).join(", ");
}

/**
 * Whether an event's price says free (#101): the price as stored and the quote behind it each say so with no condition
 * (plainlyFree), and so does every other quote read from the same page (`onItsPage`): the zoo gives each Penguin March a
 * record, one quoted "FREE" from the page's table and the next "FREE with zoo admission!" from the sentence above it.
 */
function saysFree(e: Event, onItsPage: readonly string[]): boolean {
  return e.price !== undefined && [e.price, ...onItsPage].every(plainlyFree);
}

/** The price quotes stored from each own page, by its URL. */
function priceQuotes(events: readonly Event[]): Map<string, string[]> {
  const quotes = new Map<string, string[]>();
  for (const { evidence: { price } } of events) if (price !== undefined) quotes.set(price.page, [...(quotes.get(price.page) ?? []), price.quote]);
  return quotes;
}

/**
 * A title as the site gives it: the page's own, and in front of it "Listening session: " when the event's description says
 * that is what it is, since "spIN Focus - Johnny Cash" reads as a concert in a list, where no description shows. The
 * extraction rules ask for those words; the job's record keeps the page's title, which next week's reading is matched to.
 */
export function publishedTitle(e: Pick<Event, "title" | "kind" | "description">): string {
  const played = e.kind === "music" && /\blistening (?:session|event|program)\b/i.test(e.description ?? "");
  return played && !/\blisten(?:ing)?\b/i.test(e.title) ? `Listening session: ${e.title}` : e.title;
}

/** The non-null assertions on venue and lastVerified hold because the job schema's refine (src/dataset.ts) requires both on every active event. */
export function project(e: Event, config: RunConfig, quotes: ReadonlyMap<string, readonly string[]>): PublishedEvent {
  const { venue, room } = venueAndRoom(e.venue!, config.venueAliases);
  const out: PublishedEvent = {
    id: e.id,
    title: publishedTitle(e),
    venue,
    ...(room !== undefined && { room }),
    neighborhood: e.neighborhood,
    region: regionFor(e.neighborhood, config),
    primaryUrl: href(e.primaryUrl, `event ${e.id}`),
    kind: e.kind,
    recurrence: e.recurrence,
    dontMiss: e.dontMiss,
    lastVerified: e.lastVerified!,
  };
  if (e.eventUrl !== undefined) out.eventUrl = href(e.eventUrl, `event ${e.id}`);
  if (e.start !== undefined) out.start = e.start;
  if (e.end !== undefined) out.end = e.end;
  if (e.schedule !== undefined) out.schedule = e.schedule;
  if (e.pickReason !== undefined) out.pickReason = e.pickReason;
  if (e.whyLine !== undefined) out.whyLine = e.whyLine;
  // "Free" that its evidence does not bear out is no price at all: the site says neither free nor paid (#101).
  const free = saysFree(e, quotes.get(e.evidence.price?.page ?? "") ?? []);
  if (free) out.free = true;
  if (e.price !== undefined && (free || !plainlyFree(e.price))) out.price = e.price;
  if (e.ages !== undefined) out.ages = e.ages;
  if (e.days !== undefined) Object.assign(out, publishedDays(e.days));
  return out;
}

/**
 * An exhibition with no days of its own takes its venue's open days and holiday closures from the venue table (hours), so
 * the Nelson-Atkins's are not "on now" on a Tuesday or on New Year's Day, when it is shut. Only art and exhibitions: a
 * play or a rink at the same address keeps its own hours. A museum open all week has no days to give. Hours past the
 * row's `through`, when they change with the season, are not used.
 */
function withVenueDays(e: PublishedEvent, rows: ReadonlyMap<string, VenueRow>, today: string): PublishedEvent {
  const hours = rows.get(venueSlug(e.venue))?.hours;
  if (!hoursHold(hours, today) || e.days !== undefined || e.recurrence !== "limited-run" || e.kind !== "art/exhibitions") return e;
  if (hours.open.length === WEEKDAYS.length) return e;
  const out: PublishedEvent = { ...e, ...publishedDays(hours.open.map(([d]) => d)), venueDays: true };
  // Only the closures a reader of this run could meet: ahead, before it closes, on a day it would be open.
  const closed = (hours.closed ?? []).flatMap(({ from, to }) => {
    const days: string[] = [];
    for (let d = from < today ? today : from; d <= to && d <= lastDay(e)!; d = addDays(d, 1)) if (d >= (firstDay(e) ?? today) && playsOn(out, d)) days.push(d);
    return days;
  });
  return closed.length > 0 ? { ...out, closed } : out;
}

/** Weekdays as the site has them: weekday() numbers, and in words. */
function publishedDays(days: readonly Weekday[]): { days: number[]; daysLine: string } {
  return { days: days.map((d) => (WEEKDAYS.indexOf(d) + 1) % 7), daysLine: daysPhrase(days) };
}

/**
 * The records in the job's archive files, `data/archive/<year>.json` (#82), beside the dataset: none when the directory
 * is not there. Parsed with the job's own schema; a file that does not parse fails the build, naming it.
 */
export function readArchive(dir: string, config: RunConfig): Event[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .flatMap((f) => {
      try {
        return parseArchive(JSON.parse(readFileSync(join(dir, f), "utf8")), config).events;
      } catch (error) {
        throw new Error(`site: the archive file ${basename(dir)}/${f} does not parse`, { cause: error });
      }
    });
}

/**
 * A record the site published at some point: active, or expired as past having once been verified (the job expires an
 * unverified record as past too, which was never on the site), and not one its own page called off (#340): a postponed
 * event whose old date has passed did not end. What keeps a venue page up (ADR 0016) and a past event's
 * URL alive (ADR 0017).
 */
function oncePublished(e: Event): boolean {
  return e.status === "active" || (e.status === "expired" && e.expiryReason === "past" && e.lastVerified !== undefined && e.ownPageRead?.notice === undefined);
}

/**
 * The records that keep a venue page up (#300, VENUE_PAGE_DAYS): published once (oncePublished), whose last day (the end, else the start) is
 * within the last 365 days or later, outside no place the config puts outside the geography (ADR 0015), most recent
 * first. An active record with no date, a recurring one, keeps its venue as of today. A record expired for another
 * reason (a duplicate, a promotion, an index page) was never a listing the venue's page should keep; nor is a venue
 * that names no one place, a street address or generic words (vagueVenue), which no one searches for by that name.
 */
export function recentVenues(records: readonly Event[], config: RunConfig, today: string): RecentVenue[] {
  const cutoff = addDays(today, -VENUE_PAGE_DAYS);
  return records
    .flatMap((e) => {
      if (e.venue === undefined || !oncePublished(e) || outsidePlace(e.neighborhood, config)) return [];
      const venue = venueAndRoom(e.venue, config.venueAliases).venue;
      if (vagueVenue(venue)) return [];
      const last = e.end ?? e.start;
      const day = last === undefined ? (e.status === "active" ? today : undefined) : localDate(last);
      return day !== undefined && day >= cutoff ? [{ venue, e, day }] : [];
    })
    .sort((a, b) => b.day.localeCompare(a.day))
    .map(({ venue, e }) => ({ venue, neighborhood: e.neighborhood, region: regionFor(e.neighborhood, config) }));
}

/** Days after its last day that a past event's URL keeps an ended page (#303, ADR 0017); a redirect to its venue follows. */
export const ENDED_PAGE_DAYS = 28;
/** Days after its last day that a past event's URL redirects to its venue's page (#303, ADR 0017); a 404 follows. */
export const REDIRECT_DAYS = 365;

/** A record that was once published and has passed, projected as a published event is, with its days since. */
type PastEvent = { e: Event; out: PublishedEvent; daysAgo: number };

/**
 * The records whose URL outlives them (#303, ADR 0017): published once (oncePublished), not outside the geography,
 * renderable, and whose last day is 1 to REDIRECT_DAYS days before today. The last day is the site's (lastDay, as
 * isPast reckons it), so an overnight event counts from its first night and its page is never a 404 between the two.
 * The first of two records with one id, the dataset's ahead of the archive's, stands.
 */
function pastEvents(records: readonly Event[], config: RunConfig, today: string, quotes: ReadonlyMap<string, readonly string[]>): PastEvent[] {
  const seen = new Set<string>();
  return records.flatMap((e) => {
    if (seen.has(e.id)) return [];
    seen.add(e.id);
    // An old record the pages cannot render (a kind since dropped from the config) keeps its 404 rather than fail the build.
    if (!oncePublished(e) || e.venue === undefined || outsidePlace(e.neighborhood, config) || unrenderable(e, config) !== undefined) return [];
    const out = project(e, config, quotes);
    const last = lastDay(out);
    if (last === undefined || last >= today) return [];
    const daysAgo = daysBetween(last, today);
    return daysAgo <= REDIRECT_DAYS ? [{ e, out, daysAgo }] : [];
  });
}

/**
 * Where each redirected URL goes (#303, ADR 0017). A past event ENDED_PAGE_DAYS to REDIRECT_DAYS past goes to its
 * venue's page when this build has one (`venueSlugs`). A record expired as a duplicate, once verified (a URL never
 * published has nothing to keep), goes where the record it was folded into stands, through any chain of folds
 * (throughDuplicates, as the job follows one): that record's page when it has one (`pages`: published or ended), else
 * wherever it redirects. Anything else has none, so its URL 404s.
 */
function pastRedirects(records: readonly Event[], past: readonly PastEvent[], pages: ReadonlySet<string>, venueSlugs: ReadonlySet<string>): PublishedRedirects {
  const redirects: PublishedRedirects = {};
  for (const { out, daysAgo } of past) {
    if (daysAgo > ENDED_PAGE_DAYS && venueSlugs.has(venueSlug(out.venue))) redirects[out.id] = venuePath(out.venue);
  }
  const toVenues = { ...redirects };
  for (const e of records) {
    if (e.expiryReason !== "duplicate" || e.duplicateOf === undefined || e.lastVerified === undefined || pages.has(e.id) || e.id in toVenues) continue;
    const survivor = throughDuplicates(e, records);
    if (survivor === undefined) continue;
    const to = pages.has(survivor.id) ? `/e/${survivor.id}` : toVenues[survivor.id];
    if (to !== undefined) redirects[e.id] = to;
  }
  return redirects;
}

/**
 * Where a venue page's old URL goes once venueAliases files its name under another venue: /v/midland-theater to
 * /v/midland. For each name a record that keeps a venue page up gives (recentVenues) whose own slug has no page in this
 * build, the page the venue is on. A street address or generic words never had a page to move.
 */
function movedVenuePages(records: readonly Event[], config: RunConfig, today: string, venueSlugs: ReadonlySet<string>): MovedVenues {
  const moved: MovedVenues = {};
  for (const { venue } of recentVenues(records, { ...config, venueAliases: {} }, today)) {
    const [from, to] = [venueSlug(venue), venueSlug(venueAndRoom(venue, config.venueAliases).venue)];
    if (from !== "" && !venueSlugs.has(from) && venueSlugs.has(to)) moved[from] = `/v/${to}`;
  }
  return moved;
}

/**
 * The editions with a page (editionDates), each from the records as they stand: what is published, and what once was and
 * has passed. An event called off since is no past event (oncePublished), so it is in none.
 */
function publishedEditions(opts: { events: readonly PublishedEvent[]; past: readonly PublishedEvent[]; records: readonly Event[]; hasUrl: (id: string) => boolean; today: string }): PublishedEdition[] {
  const all = [...opts.events, ...opts.past];
  const firstSeen = new Map(opts.records.map((e) => [e.id, localDate(e.firstSeen)]));
  return editionDates(opts.today).map((date, i) => {
    const open = all.filter((e) => !isPast(e, date));
    // A past edition lists its own week, its new ones and its picks ahead, so no more of a year's events than that.
    const events = i === 0 ? open : open.filter((e) => e.dontMiss || (firstDay(e) ?? date) <= editionEnd(date));
    const fresh = newToTheList(open, date, (id) => firstSeen.get(id));
    return { date, events, fresh, unlinked: [...new Set([...events, ...fresh].map((e) => e.id))].filter((id) => !opts.hasUrl(id)) };
  });
}

/**
 * `venuesPath`: the venue table (#137); with none, or no file there, every venue page has its events alone.
 * `registryPath`: the job's source registry, which with the newest weekly report says what became of a quiet venue's
 * calendar (venueCalendars); with neither, its page says only that nothing is listed.
 * `archiveDir`: the job's archive, by default `archive/` beside the dataset, which keeps a quiet venue's page up.
 */
export function loadPublished(opts: { datasetPath: string; configPath: string; venuesPath?: string; registryPath?: string; archiveDir?: string; today?: string }): Published {
  const config = parseConfig(parseYaml(readFileSync(opts.configPath, "utf8")));
  checkSchemaVersion(DATASET_SCHEMA_VERSION);
  const parsed = parseDataset(JSON.parse(readFileSync(opts.datasetPath, "utf8")), config);
  // A venue that asked not to be listed (ADR 0018) has nothing on the site, whatever a record's status: no event, ended
  // page, redirect, venue page or change line. The job expires an active one at its next run; until then it warns here.
  // One expired as opted-out is the venue's whatever venue it names: the job read it from the venue's own listing.
  const optedOut = parsed.events.filter((e) => e.status === "active" && optedOutVenue(e.venue, config));
  if (optedOut.length > 0) {
    console.warn(`site: ${optedOut.length} active event${optedOut.length === 1 ? " is" : "s are"} at a venue research.config.yaml says asked not to be listed and were not published; the next run expires them: ${tally(optedOut.map((e) => e.venue!))}`);
  }
  const atOptedOut = (e: Event) => e.expiryReason === "opted-out" || optedOutVenue(e.venue, config);
  const dataset = { ...parsed, events: parsed.events.filter((e) => !atOptedOut(e)) };
  if (dataset.lastSuccessfulRun === null) throw new Error("the dataset records no successful run; nothing to publish");
  const runDay = localDate(dataset.lastSuccessfulRun);
  // `SITE_TODAY=last-run` builds as of the run's own day: what the site tests build with, so they never depend on real today.
  const asked = opts.today ?? process.env.SITE_TODAY;
  const today = asked === LAST_RUN ? runDay : (asked ?? toLocalDate(new Date(), config.timezone));
  if (!isValidDate(today)) {
    const source = opts.today !== undefined ? "the today option" : "SITE_TODAY";
    throw new Error(`the build's today must be a real YYYY-MM-DD date, got "${today}" (from ${source})`);
  }

  if (isProductionBuild() && knownOrigin() === undefined) {
    throw new Error("a production build needs its origin for canonical links and the sitemap: set SITE_ORIGIN (or build on Vercel, which sets VERCEL_PROJECT_PRODUCTION_URL)");
  }
  if (today > addDays(runDay, MAX_DAYS_FROM_RUN) || today < addDays(runDay, -MAX_DAYS_FROM_RUN)) {
    throw new Error(`the build's today, ${today}, is more than ${MAX_DAYS_FROM_RUN} days from the last successful run, ${runDay}: check SITE_TODAY or the weekly run`);
  }

  // An active event in a place the config puts outside the geography is the job's to expire, at its next run (ADR 0015);
  // until then it is held back here, since the catch-all is where it would otherwise be published.
  const outside = dataset.events.filter((e) => e.status === "active" && outsidePlace(e.neighborhood, config));
  if (outside.length > 0) {
    console.warn(`site: ${outside.length} active events are in a place research.config.yaml puts outside the geography and were not published; the next run expires them: ${tally(outside.map((e) => e.neighborhood))}`);
  }
  const active = dataset.events.filter((e) => e.status === "active" && !outside.includes(e));
  const seen = new Set<string>();
  for (const e of active) {
    if (seen.has(e.id)) throw new Error(`duplicate active event id ${e.id}`);
    seen.add(e.id);
    assertRenderable(e, config);
  }
  const quotes = priceQuotes(dataset.events);
  const rows = readVenueTable(opts.venuesPath, config).filter((row) => !optedOutVenue(row.name, config));
  const rowsBySlug = new Map(rows.map((row) => [venueSlug(row.name), row]));
  const published = active.map((e) => ({ e, out: withVenueDays(project(e, config, quotes), rowsBySlug, today) })).filter(({ out }) => !isPast(out, today));
  if (active.length > 0 && published.length === 0) {
    throw new Error(`the dataset has ${active.length} active events but none from ${today} on: no event to publish; check SITE_TODAY or the weekly run`);
  }
  const events = published.map(({ out }) => out);
  if (events.length < MIN_PUBLISHED && process.env.SITE_ALLOW_SMALL !== "1") {
    throw new Error(`only ${events.length} events to publish from ${today} on, fewer than ${MIN_PUBLISHED}: check the weekly run, or set SITE_ALLOW_SMALL=1 to build a small dataset anyway`);
  }
  // Only the event page shows a description, so they stay out of the events every island carries.
  const descriptions: PublishedDescriptions = {};
  for (const { e } of published) if (e.description !== undefined) descriptions[e.id] = e.description;

  const bytes = Buffer.byteLength(JSON.stringify(events));
  if (bytes > MAX_PAYLOAD_BYTES) throw new Error(`projected payload is ${bytes} bytes, over the ${MAX_PAYLOAD_BYTES} limit`);

  const unlisted = events.filter((e) => e.region === ELSEWHERE_IN_THE_METRO && e.neighborhood !== ELSEWHERE_IN_THE_METRO);
  if (unlisted.length > 0) {
    console.warn(`site: ${unlisted.length} published events were mapped to the catch-all because no region lists their neighborhood: ${tally(unlisted.map((e) => e.neighborhood))}`);
  }

  const vague = events.filter((e) => vagueVenue(e.venue));
  if (vague.length > 0) {
    console.warn(`site: ${vague.length} published events name a room or a street address for their venue; add it to venueAliases in research.config.yaml if it is inside a known venue: ${tally(vague.map((e) => e.venue))}`);
  }

  const changes = publishedChanges({
    events: dataset.events,
    published: events,
    changes: readRunChanges(opts.datasetPath, dataset.lastSuccessfulRun),
    runDay,
    venueAliases: config.venueAliases,
  });

  const archived = readArchive(opts.archiveDir ?? join(dirname(opts.datasetPath), "archive"), config).filter((e) => !atOptedOut(e));
  const records = [...dataset.events, ...archived];
  const past = pastEvents(records, config, today, priceQuotes(records));
  const endedPast = past.filter((p) => p.daysAgo <= ENDED_PAGE_DAYS);
  for (const { e } of endedPast) if (e.description !== undefined) descriptions[e.id] = e.description;
  const ended = endedPast.map(({ out }) => out);
  const pages = new Set([...events, ...ended].map((e) => e.id));
  const venues = buildVenues({
    rows,
    events,
    records: records.flatMap((e) => (e.venue === undefined ? [] : [{ venue: e.venue, kind: e.kind, ...(e.lead.lane === "registry" && { source: e.lead.source }) }])),
    aliases: config.venueAliases,
    recent: recentVenues(records, config, today),
    today,
    calendarOf: venueCalendars({ registryPath: opts.registryPath, datasetPath: opts.datasetPath, lastSuccessfulRun: dataset.lastSuccessfulRun, aliases: config.venueAliases }),
  });

  const venueSlugs = new Set(venues.map((v) => v.slug));
  const redirects = pastRedirects(records, past, pages, venueSlugs);

  return {
    events,
    ended,
    redirects,
    editions: publishedEditions({ events, past: past.map(({ out }) => out), records, hasUrl: (id) => pages.has(id) || id in redirects, today }),
    descriptions,
    changes,
    venues,
    movedVenues: movedVenuePages(records, config, today, venueSlugs),
    kinds: config.kinds,
    regions: [...Object.keys(config.neighborhoods), ELSEWHERE_IN_THE_METRO],
    lastSuccessfulRun: dataset.lastSuccessfulRun,
    buildToday: today,
    timeZone: config.timezone,
    about: { crawler: PRODUCT, userAgent: USER_AGENT, geography: config.geography, horizonWeeks: config.horizonWeeks, neighborhoods: config.neighborhoods },
    howItWorks: howItWorks({ config, datasetPath: opts.datasetPath, lastSuccessfulRun: dataset.lastSuccessfulRun, activeEvents: events.length, picks: events.filter((e) => e.dontMiss).length }),
  };
}
