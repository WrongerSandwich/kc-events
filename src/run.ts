import { ELSEWHERE_IN_THE_METRO, type RunConfig } from "./config.js";
import { EXPIRY_REASONS, ownPageAllowed, type Dataset, type Event, type ExpiryReason, type SourceState, type Weekday } from "./dataset.js";
import {
  alreadyOn,
  buildOwnPageRequest,
  EARLY_READ_DAYS,
  EMPTY_READS_KEPT,
  LISTING_LINE_LENGTH,
  NEAR_READ_DAYS,
  readOwnPageReply,
  readTicketPageReply,
  type Quoted,
} from "./own-page.js";
import type { OwnPageNotice } from "./own-page-notice.js";
import { splitArchived } from "./archive.js";
import { runChanges } from "./changes.js";
import { ageUnsighted, expire, expireIndexCited, expireOptedOut, expireOutside, expirePast, expireSkipped, hiddenSinceVerified, isPast, outage, startsAfterHorizon, startsAfterListing, strike } from "./expiry.js";
import {
  afterHorizonOf,
  buildExtractionRequest,
  candidateToSighting,
  comparable,
  dateQuotedOn,
  extractionReplySchema,
  linksOwnPage,
  MAX_PAGE_CHARS,
  NOT_ON_PAGE,
  normalizeUrl,
  overCap,
  quotableText,
  quotedOn,
  readPage,
  sameQuote,
  withoutLinkMarkers,
  type ExtractionContext,
  type ExtractionStage,
  type PageOrigin,
  type Sighting,
  type SightedPage,
  venuePage,
} from "./extraction.js";
import {
  applyJudgment,
  buildCurationRequest,
  cleanStoredWhyLine,
  cleanWhyLine,
  datedWhyLines,
  judgmentProblem,
  pickFields,
  markChanged,
  withLaterJudgment,
  unflagged,
  CURATION_BATCH_SIZE,
  curationReplySchema,
  needsCuration,
  changedSinceJudged,
  promptHash,
  whyLineOverCap,
  WHY_LINE_CAP,
  type CurationContext,
} from "./curation.js";
import {
  activeSourceOnHost,
  discoveryQueries,
  discoveryThisRun,
  excludedSourceOnHost,
  isIndexPage,
  isLead,
  onAdmittedHost,
  outboundLinks,
  suggestedHosts,
  trackDiscoveryHosts,
} from "./discovery.js";
import { applyHandPicks, type HandPick } from "./hand-picks.js";
import { closeCallsInHorizon, countBy, pickMoves, picksInHorizon } from "./picks-report.js";
import { hostOf, onHost, pageKey, samePage, sameSite } from "./hosts.js";
import {
  calendarDate,
  daysApart,
  matchSighting,
  nearDates,
  normalizeName,
  oneMonthOf,
  ruledTitle,
  sameEnd,
  sameEvent,
  sameName,
  sameVenue,
  sameRecurringEvent,
  sameText,
  scheduleSaysWhen,
  variantTitles,
  venueAndRoom,
  type Match,
  type MatchRule,
  type VenueAliases,
} from "./identity.js";
import { listingOf, type ExcludedSource, type Registry, type Source } from "./registry.js";
import { SearchQuotaExhausted, type FetchOptions, type FetchPort, type FetchResult, type ModelPort, type Ports } from "./ports.js";
import { plural } from "./markdown.js";
import { inOrder, type Turn } from "./pool.js";
import { UPCOMING_OWN_PAGES, type CandidateTally, type EventRef, type LikelyDuplicateRecord, type OwnPagesReport, type RunReport, type SourceReport } from "./report.js";
import { likelyDuplicatePairs } from "./likely-duplicates.js";
import { awayGame, SKIP_REASONS, skipReason, type SkipReason } from "./skip.js";
import { deriveRecurrence } from "./recurrence.js";
import { capSpend, SpendCapReached, type CappedModel } from "./spend.js";
import { neighborhoodList, optedOutPages, optedOutVenue, outsidePlace, placeStored } from "./taxonomy.js";
import { hasTime, horizonEnd, shiftDate, toLocalDate, toLocalIso } from "./time.js";
import { venueNeighborhoods, type VenueRow } from "./venues.js";

/** Consecutive failed runs after which a source is flagged in the report. */
export const FAILING_SOURCE_THRESHOLD = 3;

/** Active events a page must be about to strike before a reading of nothing on it counts as an outage instead (#78). */
export const EMPTY_READING_GUARD = 3;

/** The editable prompt documents, read by the CLI and passed in as values. */
export interface Prompts {
  /** The extraction rules document, sent with every extraction call. */
  extractionRules: string;
  /** The curation prompt document, sent with every curation call. */
  curationPrompt: string;
  /** The event page rules, sent with every read of an event's own page (#123, #133). */
  eventPageRules: string;
}

export interface RunInput {
  config: RunConfig;
  prompts: Prompts;
  dataset: Dataset;
  registry: Registry;
  ports: Ports;
  /**
   * A midweek pass (#253): no list read and no search made; the events whose span covers a day from today
   * through today + `days` have their primary pages re-read, and nothing is created.
   */
  reverifyOnly?: { days: number };
  /** The entries of data/picks.yaml (ADR 0014), applied after curation; none when absent. */
  handPicks?: HandPick[];
  /** The rows of data/venues.yaml (ADR 0013, #258): a row's neighborhood places every event at its venue; none when absent. */
  venues?: VenueRow[];
}

export interface RunOutput {
  dataset: Dataset;
  report: RunReport;
  /** Expired records this run moved out of the dataset (#82), for the caller to add to the archive. */
  archived: Event[];
}

/**
 * One run of the research job: a function over values and ports that returns the new
 * dataset and the run report. It performs no I/O of its own.
 */
export async function run({ config: givenConfig, prompts, dataset, registry, ports, handPicks = [], venues = [], reverifyOnly }: RunInput): Promise<RunOutput> {
  const startedAt = ports.clock.now();
  const today = toLocalDate(startedAt, givenConfig.timezone);
  // A midweek pass searches nothing, whatever the config says, and a monthly lane only in a month's first run (#255).
  const lane = discoveryThisRun(givenConfig, { lastRan: dataset.discoveryLastRan, today, midweek: reverifyOnly !== undefined });
  const config = lane.runs ? givenConfig : { ...givenConfig, discovery: { ...givenConfig.discovery, enabled: false } };
  const startedIso = toLocalIso(startedAt, config.timezone);
  // What a lane that ran before suggested for promotion, whose leads this one leaves (#255).
  const suggested = suggestedHosts(dataset.discoveryState, registry, config);
  // Before any fetch: a registry source in no region is a config error.
  const neighborhoods = neighborhoodList(config, registry);
  // Every model call goes through the cap, whatever stage makes it, and is counted for the fuse.
  const model = countOutcomes(capSpend(ports.model, config.spendCapUsd, ports.clock));
  // A midweek pass reads no list, so it leaves the sources' state as it was.
  const registryLane = reverifyOnly ? idleRegistryLane(dataset.sourceState) : await checkRegistry(registry, dataset.sourceState, ports);
  if (!reverifyOnly) assertSomethingFetched(registryLane.sourceReports);
  const extractionContext: ExtractionContext = {
    config,
    rules: prompts.extractionRules,
    today,
    nowIso: startedIso,
    neighborhoods,
  };
  const extraction = await extractFromPages(registryLane.pages, model, extractionContext);
  const sourceReports = registryLane.sourceReports.map((report) => withExtraction(report, extraction.bySource.get(report.name)));
  // Discovery runs after the registry lane, so a page the registry already read is not read again.
  const discovery = await discover({ ...ports, model }, extractionContext, registry, registryLane.attempts.tried, suggested);
  if (!lane.runs) discovery.report.notRun = lane.notRun;
  // An event stored in a place the config puts outside the geography (ADR 0015), or at a venue that asked not to be
  // listed (ADR 0018), expires before the merge, so no sighting refreshes it first and the merge passes over any that
  // names it. Registry sightings merge first: an event both lanes found keeps its registry lead.
  const optedOut = optedOutPages(registry, config);
  const inside = dataset.events.map((e) => expireOptedOut(expireOutside(e, config), config, optedOut));
  const merged = mergeSightings(inside, [...extraction.sightings, ...discovery.sightings], extractionContext);
  // Past events, events citing an index page as their primary page, and promotions or non-public events
  // stored before the skip (#81) expire before re-verification, so nothing is fetched to check a date
  // already gone, a page that is never read, or an event no reading may keep. Duplicates fold after
  // that, among what is left, and before re-verification, so a duplicate is not checked either (and again after the
  // own-page pass, below, when it gave a record a venue).
  const folded = foldDuplicates(
    merged.events.map((e) => expireSkipped(expireIndexCited(expirePast(e, today), config))),
    config.venueAliases,
  );
  // Discovery finds; a person admits (ADR 0012): what discovery found on a host no active registry source is on is
  // held, before re-verification so a held event is not read, and what a promotion since released is sent there.
  const held = holdForPromotion(folded.events, dataset.events, registry, config);
  const current = held.events;
  // A lane that sighted a duplicate sighted the record it was folded into.
  const touched = new Set(merged.touched);
  for (const [duplicate, kept] of folded.foldedInto) if (touched.has(duplicate)) touched.add(kept);
  const laneOutcome = {
    touched,
    released: held.released,
    attempts: combineAttempts(registryLane.attempts, extraction.attempts, discovery.attempts),
  };
  const inWindow = reverifyOnly ? (e: Event) => coversDays(e, today, shiftDate(today, reverifyOnly.days)) : undefined;
  const reverified = await reverify(current, laneOutcome, registry, { ...ports, model }, extractionContext, inWindow);
  if (reverifyOnly) assertSomethingReverified(reverified);
  // A record no reading ever verified goes stale when no lane has sighted it for four runs that could have (#82);
  // a midweek pass is not one of them, so the four stay weekly.
  const sighted = new Set([...touched, ...reverified.sighted]);
  const aged = reverifyOnly
    ? reverified.events
    : reverified.events.map((e) => ageUnsighted(e, { sighted: sighted.has(e.id), laneRan: couldHaveSighted(e, laneOutcome.attempts, registry, config, suggested) }));
  // Every upcoming event's own page is read once, before curation so it judges the fuller description (#254); midweek,
  // only those saved since the last run (saved-pages.ts), so a show need not wait for Monday for a page already here.
  const ownPages = await readOwnPages(
    aged,
    new Set([...merged.awaitingVenue, ...reverified.awaitingVenue]),
    registry,
    { ...ports, model },
    extractionContext,
    prompts.eventPageRules,
    reverifyOnly !== undefined,
  );
  // A venue the pass gave a record (#267) can make it one event with another that the fold before it left as two (#289):
  // when the pass gave any record a venue, the records fold again, by the same rules and with the same hold after,
  // before anything places or judges them. A run whose pass gave no record a venue folds once and writes what it did before.
  const refolded = gaveVenue(aged, ownPages.events)
    ? foldAgain(ownPages.events, ownPages.covered, registry, config)
    : { events: ownPages.events, covered: ownPages.covered, heldByHost: [], releasedByHost: [] };
  const heldByHost = addHostCounts(held.heldByHost, refolded.heldByHost);
  const releasedByHost = addHostCounts(held.releasedByHost, refolded.releasedByHost);
  // A venue the table places puts every event at it there, read this run or not (#150, #258); a reading places the
  // rest from its page, and one no page placed this run is placed from what is stored. The table goes first: its
  // neighborhoods are on the list (the table's parse checks), so the off-list placement leaves them be and reports
  // only what the table did not place.
  // A venue the own-page pass gave (#267) may be one that asked not to be listed (ADR 0018).
  const mappedVenues = placeMappedVenues(refolded.events.map((e) => expireOptedOut(e, config, optedOut)), neighborhoods, config, venues);
  const placed = placeOffList(mappedVenues.events, neighborhoods, config, registry);
  // Made unverified by an uncitable re-reading and still so: a verified reading later this run brought it back, and a past one expired.
  const madeUncitable = new Set([...merged.uncitable, ...reverified.uncitable]);
  const uncitable = placed.events.filter((e) => madeUncitable.has(e.id) && e.status === "unverified");
  // Kept on its stored citation and still active (#124): the failed quote shows, so model variance stays visible.
  const keptOn = new Map([...merged.kept, ...reverified.kept]);
  const kept = placed.events.filter((e) => keptOn.has(e.id) && e.status === "active");
  // A run that kept its opening (#336) and is still active: the day a reading gave it shows beside the one kept.
  const laterStarts = new Map([...merged.laterStarts, ...reverified.laterStarts]);
  const keptOpening = placed.events.filter((e) => laterStarts.has(e.id) && e.status === "active");
  const changed = markChanged(dataset.events, placed.events, startedIso);
  const curation = await curate(changed, model, { config, curationPrompt: prompts.curationPrompt, today }, startedIso);
  // The hand's entries stand over the model's judgments (ADR 0014), before the picks' own pages are read so a hand pick gets its read too.
  const overridden = applyHandPicks(curation.events, handPicks, startedIso);
  // A pick the pass did not read this run (its ceiling left it) has its own page read now, once per date and own page (#133).
  const picks = reverifyOnly
    ? { events: overridden.events, report: [], notRead: 0 }
    : await readPicks(overridden.events, refolded.covered, registry, { ...ports, model }, extractionContext, prompts.eventPageRules);
  assertModelReached(model);
  // Stored why-lines are cleaned as new ones are, so a dirty one is fixed without re-judging.
  const events = picks.events.map(cleanStoredWhyLine);
  // A weekly run the lane sat out lists the hosts already suggested as they stand, so the queue shows every week (#255).
  const relisted = lane.runs || reverifyOnly ? discovery.skippedHosts : new Map(suggested.map((host) => [host, exampleOn(host, events)]));
  const promotion = trackDiscoveryHosts(dataset.discoveryState, discovery.hosts, relisted, { registry, config }, startedIso, events);
  // What expired long enough ago that nothing will revive it leaves the live dataset (#82).
  const { live, archived } = splitArchived(events, today);
  const shortfall = {
    pagesNotExtracted: extraction.pagesNotExtracted + discovery.pagesNotExtracted,
    eventsNotReverified: reverified.notReverified,
    queriesNotSearched: discovery.queriesNotSearched,
    leadsNotFollowed: discovery.leadsNotFollowed,
    eventsNotCurated: curation.notCurated,
    ownPagesNotRead: ownPages.notRead + picks.notRead,
  };

  const finishedIso = toLocalIso(ports.clock.now(), config.timezone);
  // The picks as a person reads them (ADR 0014), against the dataset the run started from.
  const pickLines = picksInHorizon(events, today, config.horizonWeeks, dataset.events);

  const report: RunReport = {
    runDate: today,
    mode: reverifyOnly ? "reverify-only" : "weekly",
    ...(reverifyOnly && { windowDays: reverifyOnly.days }),
    startedAt: startedIso,
    finishedAt: finishedIso,
    horizonWeeks: config.horizonWeeks,
    counts: {
      found: merged.counts.found,
      new: merged.counts.new,
      updated: merged.counts.updated,
      reverified: reverified.reverified,
      // Less what an own page's venue made active since (#267).
      heldUnverified: merged.counts.heldUnverified - [...ownPages.venued].filter((id) => merged.touched.has(id) && !merged.uncitable.has(id)).length,
      heldThroughOutage: reverified.heldThroughOutage,
      heldSourceExcluded: reverified.heldSourceExcluded,
      beyondHorizonUnstruck: reverified.beyondHorizonUnstruck,
      beyondListingUnstruck: reverified.beyondListingUnstruck,
      unverifiedByOutageLimit: reverified.outageLimited.length,
      unverifiedByUncitableReading: uncitable.length,
      keptOnStoredCitation: kept.length,
      keptOpening: keptOpening.length,
      venuelessAmbiguous: merged.counts.venuelessAmbiguous,
      heldForPromotion: countEvents(heldByHost),
      releasedForPromotion: countEvents(releasedByHost),
      ...sumTallies(extraction.tally, discovery.tally, reverified.tally, merged.tally),
      expired: countExpired(dataset.events, events),
      archived: archived.length,
    },
    spend: {
      totalUsd: model.totalUsd(),
      capUsd: config.spendCapUsd,
      // Hit means the cap cut something; a last call that merely crossed it cut nothing.
      capHit: Object.values(shortfall).some((n) => n > 0),
      shortfall,
      modelCalls: model.calls(),
    },
    discovery: discovery.report,
    reverification: { pagesRead: reverified.pagesRead, problems: reverified.problems },
    curation: {
      ...curation.report,
      datedWhyLines: datedWhyLines(events),
      picks: pickLines,
      closeCalls: closeCallsInHorizon(events, today, config.horizonWeeks),
      moved: pickMoves(dataset.events, events, startedIso),
      byKind: countBy(pickLines, "kind"),
      byReason: countBy(pickLines, "reason"),
      handPicks: overridden.report,
    },
    sources: sourceReports,
    ownPages: [...ownPages.report, ...picks.report],
    failingSources: registryLane.failingSources,
    quietSources: quietSources(sourceReports, dataset.events, sourcesListingLater(registry, extraction.attempts.yields, horizonEnd(today, config.horizonWeeks))),
    offListNeighborhoods: placed.report,
    venueNeighborhoods: mappedVenues.report,
    venuesWithoutRow: venuesWithoutRow(events, venues, config),
    unmappableNeighborhoods: unmappableNeighborhoods(dataset.events, live),
    promotionSuggestions: promotion.promotionSuggestions,
    heldForPromotion: heldByHost,
    releasedForPromotion: releasedByHost,
    outageLimited: reverified.outageLimited.map(titleAndUrl),
    uncitableReadings: uncitable.map(titleAndUrl),
    keptOnStoredCitation: kept.map((e) => ({ ...titleAndUrl(e), failedQuote: keptOn.get(e.id)! })),
    keptOpening: keptOpening.map((e) => ({ ...titleAndUrl(e), id: e.id, storedStart: calendarDate(e.start)!, readStart: laterStarts.get(e.id)! })),
    cancellationsFromElsewhere: merged.cancellationsFromElsewhere,
    calledOffOnOwnPage: calledOffOnOwnPage(events, new Set([...merged.stillCalledOff, ...reverified.stillCalledOff]), today),
    skippedAsExpired: merged.skippedAsExpired,
    identityChurn: identityChurn(dataset.events, events),
    kindChanges: kindChanges(dataset.events, events),
    likelyDuplicates: likelyDuplicatesOf(events, config.venueAliases),
    changes: runChanges(dataset.events, events, dataset.lastSuccessfulRun, today),
  };

  return {
    dataset: {
      ...dataset,
      events: live,
      sourceState: registryLane.sourceState,
      discoveryState: promotion.discoveryState,
      // A lane that made no search (a spent quota, every search failed) has not had its month (#255).
      ...(discovery.report.queries > 0 && { discoveryLastRan: today }),
      generatedAt: finishedIso,
      lastSuccessfulRun: finishedIso,
    },
    report,
    archived,
  };
}

/**
 * Whether this run's lanes could have sighted a record (#82): a discovery-led one only with discovery
 * on and its page on no host already suggested for promotion, whose leads the lane leaves (#255); a
 * registry-led one unless its source is excluded or its page was not read (an outage, the spend
 * cap, a reply that could not be read), which says nothing about it, as an outage says nothing for a strike.
 */
function couldHaveSighted(event: Event, attempts: PageAttempts, registry: Registry, config: RunConfig, suggested: readonly string[]): boolean {
  const { lead } = event;
  if (lead.lane === "discovery") return config.discovery.enabled && !onHost(event.primaryUrl, suggested);
  const key = pageKey(event.primaryUrl);
  const excluded = registry.sources.some((s) => s.name === lead.source && s.status === "excluded");
  return !excluded && !attempts.outages.has(key) && !attempts.unread.has(key);
}

/** A page on the host for its promotion suggestion: the first held event's there, else the host's root. */
function exampleOn(host: string, events: Event[]): string {
  return events.find((e) => e.heldForPromotion && onHost(e.primaryUrl, [host]))?.primaryUrl ?? `https://${host}/`;
}

/** The pairs of active records likely one event (#228), each with its days, for the report; the records are left as they are. */
function likelyDuplicatesOf(events: Event[], aliases: VenueAliases): RunReport["likelyDuplicates"] {
  const record = (e: Event): LikelyDuplicateRecord => ({ id: e.id, ...titleAndUrl(e), firstDay: calendarDate(e.start) ?? null, end: calendarDate(e.end) ?? null });
  const active = events.filter((e) => e.status === "active");
  return likelyDuplicatePairs(active, aliases).map(([a, b]) => ({ a: record(a), b: record(b) }));
}

/** Every event whose title or primary page differs from what the run started with, now and before (#82). */
function identityChurn(previous: Event[], events: Event[]): RunReport["identityChurn"] {
  const before = new Map(previous.map((e) => [e.id, e]));
  return events.flatMap((event) => {
    const was = before.get(event.id);
    if (!was || (was.title === event.title && was.primaryUrl === event.primaryUrl)) return [];
    return [{ ...titleAndUrl(event), was: titleAndUrl(was) }];
  });
}

/** Every event whose kind differs from what the run started with, before and now (#251). */
function kindChanges(previous: Event[], events: Event[]): RunReport["kindChanges"] {
  const before = new Map(previous.map((e) => [e.id, e]));
  return events.flatMap((event) => {
    const was = before.get(event.id);
    return was && was.kind !== event.kind ? [{ ...titleAndUrl(event), was: was.kind, now: event.kind }] : [];
  });
}

function titleAndUrl(event: Event): EventRef {
  return { title: event.title, primaryUrl: event.primaryUrl };
}

/** Events by host, as the report lists them. */
type HostCounts = RunReport["heldForPromotion"];

const countEvents = (hosts: HostCounts): number => hosts.reduce((n, h) => n + h.events, 0);

/**
 * The hold on what discovery finds (ADR 0012). A discovery-led event not expired whose primary page is on
 * a host no active registry source is on and no ticketing platform is held for promotion: stored
 * unverified and marked, whether it is new this run or was read in a run before the rule, and whether
 * its reading is verified or not; the reading is kept, so promotion releases it as it was read. A held
 * event whose host a person has since promoted, a registry source now being on it, is released: the
 * marker goes, it stays unverified, and re-verification reads it from its page this run, which is what
 * brings it back. An expired event carries no marker: there is nothing to release. A registry-led
 * event is never held, whatever host its page has moved to, since a person admitted its source; an
 * excluded source's events are held as through an outage instead (#78). Held and released are judged
 * against the dataset the run started from: a held event discovery found again this run was refreshed
 * from its page (refresh), which rebuilt the record without the marker, and is held still, not anew;
 * one the promoted source's own page refreshed to active this run was released by that promotion.
 * Returns the events held and released this run, by host, for the report.
 */
function holdForPromotion(
  events: Event[],
  previous: Event[],
  registry: Registry,
  config: RunConfig,
): { events: Event[]; released: Set<string>; heldByHost: HostCounts; releasedByHost: HostCounts } {
  const heldBefore = new Set(previous.filter((e) => e.heldForPromotion).map((e) => e.id));
  const heldByHost = new Map<string, number>();
  const releasedByHost = new Map<string, number>();
  const released = new Set<string>();
  const count = (into: Map<string, number>, event: Event) => {
    const host = hostOf(event.primaryUrl) ?? event.primaryUrl;
    into.set(host, (into.get(host) ?? 0) + 1);
  };
  const checked = events.map((event) => {
    const { heldForPromotion: marked, ...unmarked } = event;
    if (event.status === "expired") return marked ? unmarked : event;
    if (event.lead.lane === "discovery" && !onAdmittedHost(event.primaryUrl, registry, config)) {
      if (!heldBefore.has(event.id)) count(heldByHost, event);
      return marked && event.status === "unverified" ? event : { ...event, status: "unverified" as const, heldForPromotion: true as const };
    }
    if (heldBefore.has(event.id)) {
      count(releasedByHost, event);
      released.add(event.id);
    }
    return marked ? unmarked : event;
  });
  return { events: checked, released, heldByHost: listedByHost(heldByHost), releasedByHost: listedByHost(releasedByHost) };
}

/** Counts by host as the report lists them: most events first, then by host. */
function listedByHost(counts: Map<string, number>): HostCounts {
  return [...counts].map(([host, events]) => ({ host, events })).sort((a, b) => b.events - a.events || a.host.localeCompare(b.host));
}

/** Two holds' counts by host as one (#289). */
function addHostCounts(a: HostCounts, b: HostCounts): HostCounts {
  if (b.length === 0) return a;
  const counts = new Map(a.map(({ host, events }) => [host, events]));
  for (const { host, events } of b) counts.set(host, (counts.get(host) ?? 0) + events);
  return listedByHost(counts);
}

/**
 * A run in which every active registry source failed is a broken network (a runner whose address
 * the venues block), not news about the sources: carried on, it would count an outage against
 * every active event and hide them all in three runs. It fails instead, before any model call, so the
 * CLI writes nothing and the last committed dataset stands. A partial outage is a normal run.
 */
function assertSomethingFetched(sourceReports: SourceReport[]): void {
  const checked = sourceReports.filter((r) => r.result !== "excluded");
  if (checked.length === 0 || !checked.every((r) => r.result === "failed")) return;
  const details = checked.map((r) => `  ${r.name}: ${r.detail ?? "failed"}`).join("\n");
  throw new Error(`none of the ${checked.length} active registry sources could be fetched; the run stops so no event is struck:\n${details}`);
}

/** The registry lane of a midweek pass (#253): nothing fetched, the sources' state kept. */
function idleRegistryLane(sourceState: Dataset["sourceState"]): Awaited<ReturnType<typeof checkRegistry>> {
  return { sourceReports: [], sourceState, failingSources: [], pages: [], attempts: noAttempts() };
}

/**
 * A midweek pass that fetched pages and got none of them back stops before any write, as a weekly run
 * that fetches no source does, so a dead network cannot count an outage against every event in the window.
 */
function assertSomethingReverified({ pagesTried, pagesFetched }: { pagesTried: number; pagesFetched: number }): void {
  if (pagesTried > 0 && pagesFetched === 0) {
    throw new Error(`no page could be fetched for re-verification (${plural(pagesTried, "page")} tried); nothing was written`);
  }
}

/**
 * Whether an event's span covers a day from `from` through `to`: it starts in that range, or started before it and has
 * not ended (#151, #253), or it has no start and has not ended, a run already on whose page gives only its last day
 * ("On view through Feb 28", #323). An event with neither start nor end (one that recurs) covers none.
 */
export function coversDays(e: Event, from: string, to: string): boolean {
  const date = calendarDate(e.start);
  const end = calendarDate(e.end);
  if (date === undefined) return end !== undefined && end >= from;
  if (date > to) return false;
  return date >= from || (end !== undefined && end >= from);
}

/** A capped model that also counts how its calls ended, for the fuse. */
interface CountedModel extends CappedModel {
  outcomes(): { succeeded: number; failed: number; lastError?: string };
}

/**
 * Counts the calls that came back and the calls that threw. A call the spend cap refused was never
 * made, so it counts as neither.
 */
function countOutcomes(model: CappedModel): CountedModel {
  let succeeded = 0;
  let failed = 0;
  let lastError: string | undefined;
  return {
    async complete(request) {
      try {
        const result = await model.complete(request);
        succeeded++;
        return result;
      } catch (error) {
        if (!(error instanceof SpendCapReached)) {
          failed++;
          lastError = errorMessage(error);
        }
        throw error;
      }
    },
    exhausted: model.exhausted,
    totalUsd: model.totalUsd,
    calls: model.calls,
    outcomes: () => ({ succeeded, failed, ...(lastError !== undefined ? { lastError } : {}) }),
  };
}

/**
 * The fuse: a model call that throws costs one page or one batch, but a run in which calls were
 * made and none came back read nothing, and its dataset and report would say so for every event.
 * It fails instead, so the CLI writes nothing and the last committed dataset stands. A run that
 * made no model call, or whose calls the cap refused, is a normal run.
 */
function assertModelReached(model: CountedModel): void {
  const { succeeded, failed, lastError } = model.outcomes();
  if (failed === 0 || succeeded > 0) return;
  throw new Error(`no model call succeeded: all ${plural(failed, "call")} failed, the last with "${lastError}"; the run stops so nothing is written`);
}

/** What a thrown model call did to a page: it was not read, and the report says why. */
function modelFailed(error: unknown): string {
  return `the model call failed (${errorMessage(error)})`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A page fetched from a registry source this run, ready for extraction. */
interface SourcePage {
  source: Source;
  page: FetchResult;
}

/** The sources with a page that lists something starting after the horizon (#264), which extraction leaves out of what they gave. */
function sourcesListingLater(registry: Registry, yields: PageAttempts["yields"], lastDay: string): Set<string> {
  const listsLater = (url: string) => (yields.get(pageKey(url))?.latestStart ?? "") > lastDay;
  return new Set(registry.sources.filter((s) => s.urls.some(listsLater)).map((s) => s.name));
}

/**
 * The sources read this run that listed nothing, with what the dataset the run started from still holds of theirs
 * (RunReport.quietSources): first the ones whose pages list nothing later either, the likelier to be broken.
 */
function quietSources(sources: readonly SourceReport[], stored: readonly Event[], listingLater: ReadonlySet<string>): RunReport["quietSources"] {
  const quiet = sources.flatMap(({ name, result, extracted }) => {
    if (result !== "fetched" || extracted > 0) return [];
    const theirs = stored.filter((e) => e.lead.lane === "registry" && e.lead.source === name);
    if (theirs.length === 0) return [];
    const lastVerified = theirs.flatMap((e) => (e.lastVerified === undefined ? [] : [calendarDate(e.lastVerified)!])).sort().at(-1);
    return [{ source: name, records: theirs.length, ...(lastVerified !== undefined && { lastVerified }), ...(listingLater.has(name) && { listsLater: true as const }) }];
  });
  return [...quiet.filter((q) => !q.listsLater), ...quiet.filter((q) => q.listsLater)];
}

/**
 * The registry lane's fetching: checks every active source, skips excluded ones, and carries
 * each source's consecutive failure count forward, for the sources the registry still names. A blocked source's count is left alone:
 * it is neither a success nor a transient failure.
 */
async function checkRegistry(registry: Registry, previous: Record<string, SourceState>, ports: Ports) {
  const sourceReports: SourceReport[] = [];
  const pages: SourcePage[] = [];
  const attempts = noAttempts();
  // A source taken out of the registry leaves no state behind (#82); an excluded one keeps its count for when it returns.
  const sourceState = Object.fromEntries(Object.entries(previous).filter(([name]) => registry.sources.some((s) => s.name === name)));
  const failuresOf = (name: string) => sourceState[name]?.consecutiveFailures ?? 0;

  for (const source of registry.sources) {
    if (source.status === "excluded") {
      sourceReports.push({ name: source.name, result: "excluded", extracted: 0, detail: source.reason });
      continue;
    }
    const checked = await checkSource(source, ports);
    for (const url of [...source.urls, ...checked.pages.map((p) => p.finalUrl), ...(source.listedAt ? [source.listedAt] : [])]) attempts.tried.add(pageKey(url));
    for (const url of checked.outages) attempts.outages.add(pageKey(url));
    for (const url of checked.gone) attempts.gone.add(pageKey(url));
    // A page of the listing that did not come back leaves what it lists unknown: an outage for the listing, never its strike (#226).
    if (source.listedAt && checked.outages.length + checked.gone.length > 0) attempts.outages.add(pageKey(source.listedAt));
    sourceReports.push(checked.report);
    pages.push(...checked.pages.map((page) => ({ source, page })));
    if (checked.report.result === "fetched") sourceState[source.name] = { consecutiveFailures: 0 };
    if (checked.report.result === "failed") sourceState[source.name] = { consecutiveFailures: failuresOf(source.name) + 1 };
  }

  const failingSources = registry.sources
    .filter((s) => s.status === "active" && failuresOf(s.name) >= FAILING_SOURCE_THRESHOLD)
    .map((s) => s.name);
  // Extraction, not fetching, finds the pages not read and the calendars that now redirect to an index page.
  return { sourceReports, sourceState, failingSources, pages, attempts };
}

/**
 * Fetches every URL of one active source, honoring robots.txt, and reports how it went.
 * Any failed URL marks the source failed, so it can still reach the failing-source flag;
 * otherwise a URL blocked by robots.txt marks it blocked, so Evan decides what to do.
 * The detail names every failed and blocked URL either way. Pages that did come back are
 * returned for extraction whatever the source's overall result. URLs that failed as an outage
 * are returned so re-verification does not strike the events on them, and URLs gone or disallowed
 * so it strikes every event on them, whatever its date. Also how the model comparison (#222) saves its pages.
 */
export async function checkSource(source: Source, ports: Ports): Promise<{ report: SourceReport; pages: FetchResult[]; outages: string[]; gone: string[] }> {
  const blocked: string[] = [];
  const failed: string[] = [];
  const outages: string[] = [];
  const gone: string[] = [];
  const pages: FetchResult[] = [];
  for (const url of source.urls) {
    const fetched = await fetchReadable(url, ...fetcherFor(source, ports));
    if ("page" in fetched) {
      pages.push(fetched.page);
      continue;
    }
    if (fetched.failure === "disallowed") blocked.push(url);
    else failed.push(fetched.problem);
    if (fetched.failure === "outage") outages.push(url);
    else gone.push(url);
  }

  const report: SourceReport = { name: source.name, result: "fetched", extracted: 0 };
  const problems = [...failed, ...(blocked.length > 0 ? [`robots.txt disallows ${blocked.join(", ")}`] : [])];
  if (failed.length > 0) return { report: { ...report, result: "failed", detail: problems.join("; ") }, pages, outages, gone };
  if (blocked.length > 0) return { report: { ...report, result: "blocked", detail: problems.join("; ") }, pages, outages, gone };
  return { report, pages, outages, gone };
}

/** What extraction made of one source's pages this run. */
interface SourceExtraction {
  extracted: number;
  problems: string[];
  /** Sightings a page's second read had that its first did not, summed over the pages both of whose reads came back (#224). */
  secondReadAdded?: number;
}

/**
 * Hands every fetched page to the extraction model with the rules document and turns the
 * candidates into sightings under cite-or-drop. A reply that fails validation, or a call that
 * throws, yields nothing from that page. Once the spend cap refuses a call, every page left is counted
 * as not extracted; like an unreadable reply, that tells nothing about the events on it. A page whose
 * redirects ended on an index page is not extracted at all. The attempts returned add to the
 * registry lane's: the pages not read (in full), each page's yield, and the outages.
 *
 * At `extractionReads: 2` each page is read twice, both calls started together (#224). The first
 * read's sightings go ahead of the second's, so the first verified sighting stands and the second
 * confirms it or covers what the first missed. A page is not extracted only when both calls fail. Its
 * candidate count and tally come from one read, the first that came back readable, so they do not
 * double; the other read adds only problems that one did not have. It is read in full when either
 * read was, and its yield is the larger listing and the later latest start of the two.
 *
 * The last page of a listing (`listedAt`) whose own latest start falls inside the horizon gets a
 * problem line saying the next page may be needed (#229); it changes nothing and holds nothing. Empty pages of a
 * listing past its end (#327) get one line too, and hold nothing either.
 */
async function extractFromPages(pages: SourcePage[], model: ModelPort, context: ExtractionContext) {
  const sightings: Sighting[] = [];
  const bySource = new Map<string, SourceExtraction>();
  const attempts = noAttempts();
  const tally = noTally();
  let pagesNotExtracted = 0;
  const lastDay = horizonEnd(context.today, context.config.horizonWeeks);
  const listingPages = new Map<Source, Map<string, ListingPage>>();
  // The reads go out several pages at once (#252) and are taken up below one page at a time in registry order, so what the
  // merge and the report see does not depend on which page came back first.
  const settledReads = await inOrder(pages, context.config.concurrency, ({ source, page }, turn) =>
    isIndexPage(page.finalUrl, context.config)
      ? Promise.resolve(undefined)
      : turn(() => Promise.allSettled(Array.from({ length: context.config.extractionReads }, () => extractPage(page, { lane: "registry", source }, model, context, "extraction")))),
  );

  for (const [index, { source, page }] of pages.entries()) {
    const outcome = bySource.get(source.name) ?? { extracted: 0, problems: [] };
    bySource.set(source.name, outcome);
    // The page as fetched, as it redirected, and the listing it is a page of (#226).
    const keys = [...new Set([page.url, page.finalUrl, ...(source.listedAt ? [source.listedAt] : [])].map(pageKey))];
    const markUnread = () => {
      for (const key of keys) attempts.unread.add(key);
    };
    if (isIndexPage(page.finalUrl, context.config)) {
      // A calendar that now redirects to an index page says nothing about its events; like a lead
      // that does (see discover), they are held as through an outage, not struck (#111).
      attempts.outages.add(pageKey(page.url));
      if (source.listedAt) attempts.outages.add(pageKey(source.listedAt));
      outcome.problems.push(`${page.finalUrl} is an index page and was not extracted`);
      continue;
    }
    const settled = settledReads[index]!;
    const reads = settled.flatMap((s) => (s.status === "fulfilled" ? [s.value] : []));
    const failures = settled.flatMap((s, i) => (s.status === "rejected" ? [{ read: i, error: s.reason as unknown }] : []));
    // The reading the page's counts come from: the first that was read, else the first that came back.
    const counted = reads.find((r) => r.sightings !== undefined) ?? reads[0];
    if (counted === undefined) {
      const { error } = failures[0]!;
      markUnread();
      if (error instanceof SpendCapReached) pagesNotExtracted++;
      outcome.problems.push(`${page.finalUrl} not extracted: ${failedBecause(error)}`);
      continue;
    }
    addTally(tally, counted.tally);
    for (const read of reads) if (read.sightings) sightings.push(...read.sightings);
    const yields = reads.flatMap((read) => (read.sightings ? [yieldOf(read.sightings, read.tally, read.afterHorizon)] : []));
    const pageYield = yields.length > 0 ? widestYield(yields) : undefined;
    if (pageYield) {
      for (const key of keys) {
        // A listing's pages together list what each lists (#226); a page read on its own is its own yield.
        const sofar = source.listedAt && key === pageKey(source.listedAt) ? attempts.yields.get(key) : undefined;
        attempts.yields.set(key, sofar ? joinedYield(sofar, pageYield) : pageYield);
      }
    }
    const inFull = reads.some(readInFull);
    if (!inFull) markUnread();
    // A page of a listing read as listing nothing (a wobble, or a page that rendered empty), or cut at the cap, leaves
    // unknown whether its events are still listed; the other pages cannot say, so the listing's events are held (#226).
    // Unless it is past the end of the listing (#327), which only all of the listing's pages can tell: an empty page read
    // in full and not cut waits for that below, holding nothing yet.
    const cut = reads.some((r) => r.truncated);
    const cutOrEmpty = cut ? "was cut at the cap" : pageYield?.listed === 0 ? "read as listing nothing" : undefined;
    if (source.listedAt) {
      const listing = listingPages.get(source) ?? new Map<string, ListingPage>();
      listingPages.set(source, listing);
      const emptyInFull = !cut && inFull && pageYield?.listed === 0;
      listing.set(page.url, { listed: pageYield?.listed ?? 0, emptyInFull, finalUrl: page.finalUrl });
      if (cutOrEmpty && !emptyInFull) {
        attempts.unread.add(pageKey(source.listedAt));
        outcome.problems.push(`${page.finalUrl} ${cutOrEmpty}, so the events listed at ${source.listedAt} are held, not struck`);
      }
    }
    // A listing's last page still listing inside the horizon may have more past it, on a page the registry does not list (#229).
    const reach = pageYield?.latestStart;
    if (source.listedAt && page.url === source.urls.at(-1) && reach !== undefined && reach <= lastDay) {
      outcome.problems.push(`${page.url} lists through ${reach}, inside the horizon (${lastDay}); events past it may be on a page not read, so add the next page`);
    }
    outcome.extracted += counted.extracted;
    outcome.problems.push(...counted.problems);
    for (const read of reads) if (read !== counted) outcome.problems.push(...read.problems.filter((p) => !counted.problems.includes(p)));
    for (const { read, error } of failures) outcome.problems.push(`the ${read === 0 ? "first" : "second"} read of ${page.finalUrl} failed: ${failedBecause(error)}`);
    // Only when both calls came back are these the first and second reads in call order.
    const [first, second] = reads;
    if (first?.sightings && second?.sightings) outcome.secondReadAdded = (outcome.secondReadAdded ?? 0) + addedBy(second.sightings, first.sightings);
  }

  // With every page of a listing read, an empty page read in full holds the listing unless it is past the end (#327).
  for (const [source, listing] of listingPages) {
    const outcome = bySource.get(source.name)!;
    const end = endOfListing(source.urls, listing);
    for (const [index, url] of source.urls.entries()) {
      const read = listing.get(url);
      if (!read?.emptyInFull || (end && index >= end.start)) continue;
      attempts.unread.add(pageKey(source.listedAt!));
      outcome.problems.push(`${read.finalUrl} read as listing nothing, so the events listed at ${source.listedAt} are held, not struck`);
    }
    if (end) {
      const first = end.start + 1;
      const past = first === source.urls.length ? `page ${first} lists` : `pages ${first}–${source.urls.length} list`;
      outcome.problems.push(`${past} nothing after page ${end.last + 1}, the end of the listing`);
    }
  }

  return { sightings, tally, pagesNotExtracted, bySource, attempts };
}

/** What one page of a listing (`listedAt`) amounted to, for telling whether it is past the listing's end (#327). */
interface ListingPage {
  listed: number;
  /** Loaded, read in full, not cut at the cap, and listing nothing. */
  emptyInFull: boolean;
  finalUrl: string;
}

/**
 * Where a listing ends (#327), when its last pages are past the end: `start`, the index in `urls` of the first of the
 * run of pages at the end each of which loaded, was read in full, was not cut and listed nothing, and `last`, that of
 * the last page before the run that listed something. A page between the two (one that did not come back, was cut or
 * was not read in full) is not past the end, nor is an empty page before it. A calendar running down (the Johnson County Library's search, paged from
 * today forward) leaves its last URLs empty until it publishes more; they say nothing of the events it lists, so they
 * hold none of them. Undefined when no page is past the end: the last page lists, did not come back, was cut or not
 * read in full, or no page lists anything. A page that wobbles empty right after the last that lists is the risk
 * accepted: its events take one strike, and two are needed to expire them.
 */
function endOfListing(urls: string[], listing: Map<string, ListingPage>): { last: number; start: number } | undefined {
  let start = urls.length;
  while (start > 0 && listing.get(urls[start - 1]!)?.emptyInFull) start--;
  if (start === urls.length) return undefined;
  const last = urls.slice(0, start).findLastIndex((url) => (listing.get(url)?.listed ?? 0) > 0);
  return last < 0 ? undefined : { last, start };
}

const failedBecause = (error: unknown) => (error instanceof SpendCapReached ? "spend cap reached" : modelFailed(error));

/** A sighting's identity within one page: its title and first day, or "recurring". */
const pageIdentity = (s: Sighting) => `${comparable(s.event.title)}|${s.event.recurrence === "recurring" ? "recurring" : (calendarDate(s.event.start) ?? "")}`;

/** How many identities the later read of a page has that the earlier does not. */
function addedBy(later: Sighting[], earlier: Sighting[]): number {
  const seen = new Set(earlier.map(pageIdentity));
  return new Set(later.map(pageIdentity).filter((id) => !seen.has(id))).size;
}

/** Two reads' yields of one page as one: the larger listing and the later latest start. */
function widestYield(yields: PageYield[]): PageYield {
  return yieldFrom(Math.max(...yields.map((y) => y.listed)), yields.map((y) => y.latestStart));
}

const noTally = (): CandidateTally => ({
  outsideGeography: 0,
  optedOut: 0,
  skippedPromotion: 0,
  skippedNotPublic: 0,
  overCap: 0,
  unusableDates: 0,
  quoteNotOnPage: 0,
  ownPageCorrected: 0,
  ownPageDropped: 0,
});

/** The tally each reason to skip a candidate counts under (#81). */
const SKIPPED_AS: Record<SkipReason, keyof CandidateTally> = { promotion: "skippedPromotion", "not-public": "skippedNotPublic" };

function addTally(into: CandidateTally, from: CandidateTally): void {
  for (const cause of Object.keys(into) as (keyof CandidateTally)[]) into[cause] += from[cause];
}

/**
 * Whether a page's reading says everything the page lists: the reply was read and no candidate was
 * dropped over a cap. Otherwise an event missing from the reading may still be on the page, so the
 * page counts as unread for it and it is not struck.
 */
function readInFull(read: { sightings?: Sighting[]; tally: CandidateTally }): boolean {
  return read.sightings !== undefined && read.tally.overCap === 0;
}

/**
 * What a page's reading amounted to, for judging an event it leaves out (#78): how many things it
 * listed, its sightings and the candidates skipped as promotions or not public (#81), which the page
 * did list (a candidate with no title, or outside the geography, is neither, so a reply of only those
 * lists nothing), and the latest start among the sightings, cancelled or not, cited or not, which is
 * as far as the page listed this run. A recurring sighting is listed under no date. What the reply says
 * the page lists after the horizon (#264), left out of the sightings, counts as one more thing listed,
 * and its latest start as a start.
 */
interface PageYield {
  listed: number;
  latestStart?: string;
}

function yieldFrom(listed: number, starts: (string | undefined)[]): PageYield {
  const latestStart = starts.filter((d): d is string => d !== undefined).sort().at(-1);
  return { listed, ...(latestStart !== undefined ? { latestStart } : {}) };
}

/** Two pages of one listing as one (#226): everything both list, and the later latest start. */
function joinedYield(a: PageYield, b: PageYield): PageYield {
  return yieldFrom(a.listed + b.listed, [a.latestStart, b.latestStart]);
}

/** `afterHorizon` is the latest start the reply gives for what the page lists after the horizon, if it lists any. */
function yieldOf(sightings: Sighting[], tally: CandidateTally, afterHorizon: string | undefined): PageYield {
  const starts = sightings.flatMap((s) => (s.event.recurrence === "recurring" ? [] : [calendarDate(s.event.start)]));
  const listed = Object.values(SKIPPED_AS).reduce((n, cause) => n + tally[cause], sightings.length) + (afterHorizon !== undefined ? 1 : 0);
  return yieldFrom(listed, [...starts, afterHorizon]);
}

function sumTallies(...tallies: CandidateTally[]): CandidateTally {
  const sum = noTally();
  for (const t of tallies) addTally(sum, t);
  return sum;
}

/**
 * One extraction call over one page. Sightings are absent when the reply could not be read. A
 * candidate with no title cannot be an event; one outside the geography, or with a field past its
 * length cap, is dropped and counted. One with a date or time that cannot be used is kept, held
 * uncitable, counted, and reported. A page whose text was cut at the cap is reported as cut (#226). The
 * model comparison (#222) reads its saved pages through this too.
 */
export async function extractPage(
  page: FetchResult,
  origin: PageOrigin,
  model: ModelPort,
  context: ExtractionContext,
  stage: ExtractionStage,
): Promise<{
  sightings?: Sighting[];
  extracted: number;
  tally: CandidateTally;
  problems: string[];
  truncated?: true;
  /** The latest start of what the page lists after the horizon, when the reply says it lists any (#264). */
  afterHorizon?: string;
}> {
  const reading = readPage(page, context.config);
  const cut = reading.truncated ? [`${page.finalUrl} was cut at the ${MAX_PAGE_CHARS}-character cap`] : [];
  const reply = await model.complete(buildExtractionRequest(page, reading, origin, context, stage));
  const parsed = extractionReplySchema.safeParse(reply.value);
  if (!parsed.success) {
    return {
      extracted: 0,
      tally: noTally(),
      problems: [`extraction reply for ${page.finalUrl} was not in the expected shape`, ...cut],
    };
  }
  const pageUrl = origin.lane === "registry" ? listingOf(origin.source, page.finalUrl) : page.finalUrl;
  const candidateOrigin = {
    ...origin,
    pageUrl: normalizeUrl(pageUrl, pageUrl),
    links: reading.links,
    linkTexts: reading.linkTexts,
    titles: parsed.data.events.map((candidate) => withoutLinkMarkers(candidate.title, reading.links.length)),
    quotableText: quotableText(reading),
  };
  const sightings: Sighting[] = [];
  const problems: string[] = [...cut];
  const tally = noTally();
  for (const candidate of parsed.data.events) {
    if (candidate.title.trim() === "") {
      problems.push(`a candidate on ${page.finalUrl} had no title and was skipped`);
      continue;
    }
    const skipped = skipReason(candidate);
    if (skipped !== undefined) {
      tally[SKIPPED_AS[skipped]]++;
      continue;
    }
    if (candidate.outsideGeography || awayGame(candidate) || outsidePlace(candidate.neighborhood, context.config)) {
      tally.outsideGeography++;
      continue;
    }
    if (optedOutVenue(candidate.venue, context.config)) {
      tally.optedOut++;
      continue;
    }
    const capped = overCap(candidate);
    if (capped) {
      tally.overCap++;
      problems.push(`a candidate on ${page.finalUrl} ran past the ${capped.cap}-character cap on ${capped.field} and was dropped`);
      continue;
    }
    const sighting = candidateToSighting(candidate, candidateOrigin, context);
    if (sighting.dateProblem !== undefined) {
      tally.unusableDates++;
      problems.push(`"${sighting.event.title}" on ${page.finalUrl} had ${sighting.dateProblem} and was held uncitable`);
    }
    if (sighting.quoteProblem !== undefined) {
      tally.quoteNotOnPage++;
      problems.push(`"${sighting.event.title}" on ${page.finalUrl} ${sighting.quoteProblem.phrase}, ${sighting.quoteProblem.why ?? NOT_ON_PAGE}, and was held unverified`);
    }
    if (sighting.daysProblem !== undefined) problems.push(`"${sighting.event.title}" on ${page.finalUrl} ${sighting.daysProblem}`);
    if (sighting.spanNote !== undefined) problems.push(`"${sighting.event.title}" on ${page.finalUrl} ${sighting.spanNote}`);
    if (sighting.ownPageNote !== undefined) {
      tally[sighting.ownPageNote.outcome === "corrected" ? "ownPageCorrected" : "ownPageDropped"]++;
      problems.push(`"${sighting.event.title}" on ${page.finalUrl}: ${sighting.ownPageNote.note}`);
    }
    sightings.push(sighting);
  }
  const afterHorizon = afterHorizonOf(parsed.data.afterHorizon, horizonEnd(context.today, context.config.horizonWeeks));
  return {
    sightings,
    extracted: parsed.data.events.length,
    tally,
    problems,
    ...(reading.truncated ? { truncated: true as const } : {}),
    ...(afterHorizon ? { afterHorizon } : {}),
  };
}

function withExtraction(report: SourceReport, extraction: SourceExtraction | undefined): SourceReport {
  if (!extraction) return report;
  const added = extraction.secondReadAdded !== undefined ? `the second read added ${extraction.secondReadAdded}` : undefined;
  const detail = [report.detail, added, ...extraction.problems].filter(Boolean).join("; ");
  return { ...report, extracted: extraction.extracted, ...(detail ? { detail } : {}) };
}

/**
 * Folds this run's sightings into the dataset, registry lane first. A sighting matching a known
 * event (ADR 0007) is applied to it, unless the event was already read verified this run by a page
 * that speaks for it; an unmatched one is new, unless it is cancelled or already past: nothing
 * to publish. Matching includes expired events, so a page listing one again revives it under
 * its old id rather than starting a duplicate; all but those expired as index-page, which were
 * never read from an event's own page, so a reading of the real page starts a new event. A record
 * expired as a promotion or as not public is matched and not revived (#216): that is a call about
 * what the thing is, not news a page can overturn, so the sighting is counted as skipped, the
 * record named in the report, and nothing is made of it, not even a second night. A record
 * expired as duplicate stands for the record it was folded into (#77), which takes its sightings;
 * one folded before that pointer was kept takes none. Within one page's reading, a verified
 * candidate with a known event's title on a date outside the fuzzy window, where the page also
 * lists the event on or near its own date, is a second event: the page lists the show twice, so it
 * starts a record rather than confirming or moving the first, whichever night the page gives first.
 * A cancellation applies only to a known event whose date is inside the window: a cancelled later
 * night is not the earlier night's cancellation. A dated sighting that is one month of a recurring
 * event confirms it and no more: a month's dates would make the standing event dated; a cancelled
 * month is no listing of the standing event at all, so a page that lists nothing else of it strikes
 * it (cancellationReaches and the month rule in applySighting, which re-verification applies too). A venue-less
 * sighting that fits two or more known events with none preferred creates nothing (nothing
 * publishable anyway) and is counted. A sighting from a page with no standing toward the event (see
 * Standing) is not a sighting of it at all (#78): the event is left as it was, strikes included, for
 * re-verification to check its own page; when such a page says cancelled, the report says who said
 * what. When one page lists the show twice within the fuzzy window, the night nearest the stored
 * start is the event's reading, whichever the page gives first (#78); the other confirms it at most.
 */
export function mergeSightings(existing: Event[], sightings: Sighting[], { today, nowIso, config }: ExtractionContext) {
  const aliases = config.venueAliases;
  const events = [...existing];
  const touched = new Set<string>();
  const refreshed = new Set<string>();
  const created = new Set<string>();
  const readVerified = new Set<string>();
  const uncitable = new Set<string>();
  const kept = new Map<string, string>();
  /** Runs that kept their opening (#336), with the later day the reading gave. */
  const laterStarts = new Map<string, string>();
  const awaitingVenue = new Set<string>();
  /** Events a list still gives on the date their own page called off (#340), left as they were. */
  const stillCalledOff = new Set<string>();
  const cancellationsFromElsewhere: RunReport["cancellationsFromElsewhere"] = [];
  const skippedAsExpired = new Map<string, RunReport["skippedAsExpired"][number]>();
  const tally = noTally();
  let venuelessAmbiguous = 0;

  const create = (event: Event, wantsVenue = false) => {
    events.push(event);
    if (wantsVenue) awaitingVenue.add(event.id);
    touched.add(event.id);
    created.add(event.id);
    if (event.status === "active") readVerified.add(event.id);
  };

  for (const sighting of sightings) {
    const { event, cancelled } = sighting;
    const match = matchSighting(event, events.filter(matchable), aliases);
    if (match.kind !== "matched") {
      if (cancelled || isPast(event, today)) continue;
      if (match.kind === "ambiguous") {
        venuelessAmbiguous++;
        continue;
      }
      create(event, sighting.wantsVenue);
      continue;
    }
    const { event: known, rule } = match;
    // Expired as a promotion or not public is a call about what the thing is; a page listing it again does not overturn it (#216).
    const skippedAs = expiredAsSkip(known);
    if (skippedAs !== undefined) {
      tally[SKIPPED_AS[skippedAs]]++;
      skippedAsExpired.set(known.id, { ...titleAndUrl(known), reason: skippedAs });
      continue;
    }
    // Expired as outside the geography is a call about where it is; a page listing it again is counted with the readings dropped as outside, and named (ADR 0015).
    if (known.status === "expired" && known.expiryReason === "outside-geography") {
      tally.outsideGeography++;
      skippedAsExpired.set(known.id, { ...titleAndUrl(known), reason: "outside-geography" });
      continue;
    }
    // Expired as at a venue that asked not to be listed is the venue's call (ADR 0018); no page listing it again overturns it.
    if (known.status === "expired" && known.expiryReason === "opted-out") {
      tally.optedOut++;
      skippedAsExpired.set(known.id, { ...titleAndUrl(known), reason: "opted-out" });
      continue;
    }
    if (cancelled && !cancellationReaches(event, known, rule)) continue;
    const standing = standingOf(event, known, config.discovery.platformHosts);
    if (cancelled && standing === "none") {
      cancellationsFromElsewhere.push({ ...titleAndUrl(known), reportedBy: event.primaryUrl });
      continue;
    }
    // A verified sighting far from the known event's date, on a page that also lists the event on or near its date
    // (in this reading, before or after this sighting), is a second event: the page lists the show twice. Not one
    // that ends on the event's end date (#68): its start is another reading of the one run, not another night.
    if (event.status === "active" && !cancelled && !nearDates(event, known) && !sameEnd(event, known) && listsNear(known, sighting, sightings)) {
      if (!isPast(event, today)) create(event);
      continue;
    }
    // The first verified reading this run stands; a later page listing the same event, citably or not, only confirms it.
    if (readVerified.has(known.id) && !cancelled) continue;
    // A page with no standing says nothing about the event; its own page decides, in re-verification.
    if (standing === "none") continue;
    // Of this run's verified sightings of the event from pages with standing, the one nearest its stored start is its reading.
    if (event.status === "active" && !cancelled && hasNearerSighting(known, sighting, sightings, events.filter(matchable), config)) continue;
    touched.add(known.id);
    const applied = applySighting(known, sighting, standing, rule, { nowIso, today }, aliases);
    // A reading kept on its own page's venue (#267) is verified too.
    // One left called off (#340) is not read verified, so a later page giving it a new date still brings it back.
    if ((event.status === "active" || applied.refreshed) && !applied.calledOff && rule !== "month") readVerified.add(known.id);
    events[events.indexOf(known)] = applied.event;
    if (applied.calledOff) stillCalledOff.add(known.id);
    else stillCalledOff.delete(known.id);
    if (applied.awaitsVenue) awaitingVenue.add(known.id);
    if (applied.refreshed && !created.has(known.id)) refreshed.add(known.id);
    if (applied.uncitable) uncitable.add(known.id);
    if (applied.keptOn !== undefined) kept.set(known.id, applied.keptOn);
    else if (applied.refreshed) kept.delete(known.id);
    if (applied.keptOpening !== undefined) laterStarts.set(known.id, applied.keptOpening);
  }

  // Events this run made unverified are counted on their own, not as held.
  const heldUnverified = events.filter((e) => touched.has(e.id) && !uncitable.has(e.id) && e.status === "unverified").length;
  return {
    events,
    touched,
    uncitable,
    kept,
    laterStarts,
    awaitingVenue,
    stillCalledOff,
    cancellationsFromElsewhere,
    tally,
    skippedAsExpired: [...skippedAsExpired.values()],
    counts: { found: touched.size, new: created.size, updated: refreshed.size, heldUnverified, venuelessAmbiguous },
  };
}

/**
 * How far a sighting's page may speak for the known event it matched (ADR 0008, amended #75), from
 * most to least. The event's own primary page can do everything, including hide the event when its
 * re-reading cites nothing (#16). A page that speaks for the event, the registry lane's (a source a
 * person admitted) or one on the event's own site, its primary page's registrable domain, can
 * cancel and refresh it: a ticket subdomain of the venue can cancel its show. Any other page, one
 * the search ranked, has no standing (#78): it says nothing about the event, not even that it is
 * still listed, so the event goes to re-verification against its own page as if the page had not
 * been read. A ticketing platform the config lists is no one's site, since any organizer can put a
 * page on it, so two pages there never speak for each other.
 */
type Standing = "own-page" | "speaks-for" | "none";

function standingOf(sighting: Event, known: Event, platformHosts: readonly string[]): Standing {
  if (samePage(sighting.primaryUrl, known.primaryUrl)) return "own-page";
  const ownSite = sameSite(sighting.primaryUrl, known.primaryUrl) && !onHost(known.primaryUrl, platformHosts);
  return sighting.lead.lane === "registry" || ownSite ? "speaks-for" : "none";
}

/**
 * Whether another of this run's verified, uncancelled sightings of a known event, from a page with
 * standing, starts nearer the event's stored start than this one (#78). When one does, this sighting
 * is not the event's reading: a page that lists the show on two nights within the fuzzy window names
 * the night nearest the one stored, whichever it gives first, so the record does not jump to the
 * earlier night for being listed first. Two nights the same distance away leave the first to stand.
 * The other sighting counts only when the event is its match among every known event (the pool),
 * not merely a fit: one that is another event's sighting cannot stand in for this one.
 */
function hasNearerSighting(known: Event, sighting: Sighting, sightings: Sighting[], pool: Event[], config: RunConfig): boolean {
  const distance = (s: Sighting) => daysApart(s.event, known);
  const matchesKnown = (other: Sighting) => {
    const match = matchSighting(other.event, pool, config.venueAliases);
    return match.kind === "matched" && match.event.id === known.id;
  };
  return sightings.some(
    (other) =>
      other !== sighting &&
      other.event.status === "active" &&
      !other.cancelled &&
      distance(other) < distance(sighting) &&
      matchesKnown(other) &&
      standingOf(other.event, known, config.discovery.platformHosts) !== "none",
  );
}

/**
 * Whether a cancelled sighting says anything about the known event it matched (#77): not when it is
 * one month of a recurring event (a month off is not the standing event's cancellation), nor when
 * its date is outside the fuzzy window of the event's (a later night's cancellation is not this
 * night's). Such a sighting is no listing of the event at all. One that ends on the event's end
 * date (#68) reaches whatever its start: a run that closes on that date is the one run.
 */
function cancellationReaches(sighting: Event, known: Event, rule: MatchRule): boolean {
  return rule !== "month" && (nearDates(sighting, known) || sameEnd(sighting, known));
}

/**
 * Whether the page a sighting was read from also lists the known event's title on or near the
 * event's date, elsewhere in this run's sightings, cancelled or not, cited or not (#77). When it
 * does, a sighting of that title far from the date is another night of the show, not a date move.
 */
function listsNear(known: Event, sighting: Sighting, sightings: Sighting[]): boolean {
  return sightings.some(
    (other) => other !== sighting && samePage(other.event.primaryUrl, sighting.event.primaryUrl) && sameName(other.event.title, sighting.event.title) && nearDates(other.event, known),
  );
}

/** The skip a known event was expired under, when it was expired as a promotion or as not public (#216); else nothing. */
function expiredAsSkip(event: Event): SkipReason | undefined {
  const reason = event.status === "expired" ? event.expiryReason : undefined;
  return SKIP_REASONS.find((skip) => skip === reason);
}

/**
 * A known event a sighting can be matched to: not one expired as index-page, nor one expired as
 * duplicate before the record it was folded into was kept (#77); a duplicate with that pointer
 * stands for the record, and matching follows it there.
 */
function matchable(event: Event): boolean {
  return event.expiryReason !== "index-page" && (event.expiryReason !== "duplicate" || event.duplicateOf !== undefined);
}

/**
 * What a sighting of a known event does to it, from a page with standing (see Standing) and under
 * the rule that matched them. Saying cancelled expires it (an event already expired keeps its
 * reason); a verified reading refreshes it; a reading of the event's own primary page with nothing
 * citable makes an active event unverified, keeping its old reading and curation, since the rules no
 * longer support publishing it, and leaves any other event's status alone. Another page with nothing
 * citable, such as one that names no venue, cannot cancel or hide the event: it was matched on
 * title and date alone. A dated sighting that is one month of a recurring event confirms it and no
 * more, whatever its page (#77): a month's dates would make the standing event dated. Short of a
 * cancellation, the page still lists the event, so it is not missing and any strike and any run of
 * outages is cleared. A page with no standing never gets here (#78): it clears nothing. One
 * exception to hiding (#124): an own-page reading held only because a quote is not on the page
 * keeps an active event on its stored reading, verified now (keptOn, the failed quote), when the
 * event's stored quotes are on the page this run read and the reading puts it on the same day at the
 * same venue (keepsStoredCitation, #220): the page has not changed, only the model's quote has.
 * A reading of its own primary page held only for want of a venue (wantsVenue, #267) stands with the
 * venue the event's own page gave it while it gives the same date and own page (keepsOwnPageVenue),
 * and is a verified reading; otherwise an event not expired takes the reading, unverified and with no
 * venue, for the own-page pass to read its venue (awaitsVenue). An event its own page called off (#340) stays as that
 * left it, whatever else the reading says, while the reading gives the date it was called off on (staysCalledOff); a
 * cancellation here still expires one only postponed.
 */
function applySighting(
  known: Event,
  sighting: Sighting,
  standing: Exclude<Standing, "none">,
  rule: MatchRule,
  { nowIso, today }: { nowIso: string; today: string },
  aliases: VenueAliases,
): { event: Event; refreshed: boolean; uncitable: boolean; keptOn?: string; keptOpening?: string; awaitsVenue?: true; calledOff?: true } {
  const { cancelled } = sighting;
  const fromOwnPage = standing === "own-page";
  const confirmsOnly = rule === "month";
  const event = fromOwnPage && !confirmsOnly && keepsOwnPageVenue(known, sighting) ? withStoredVenue(known, sighting.event, nowIso) : sighting.event;
  const mayCancel = !confirmsOnly && (fromOwnPage || event.status === "active");
  if (cancelled && mayCancel) return { event: known.status === "expired" ? known : expire(known, "cancelled"), refreshed: false, uncitable: false };
  if (!confirmsOnly && staysCalledOff(known, sighting, fromOwnPage, today)) {
    // The list still gives it, so it is not missing: a postponed event takes no strike for it.
    const event = known.status === "expired" ? known : { ...known, verificationFailures: 0, consecutiveOutages: 0 };
    return { event, refreshed: false, uncitable: false, calledOff: true };
  }
  if (event.status === "active" && !confirmsOnly) {
    // A run that has opened keeps its opening over a verified reading dating it from a later performance (#336): the day the reading gave, for the report.
    const keptOpening = keepsOpening(known, event, today) ? { keptOpening: calendarDate(event.start)! } : {};
    return { event: refresh(known, event, rule, { page: sighting.page, aliases }, today), refreshed: true, uncitable: false, ...keptOpening };
  }
  if (sighting.wantsVenue && fromOwnPage && !confirmsOnly && known.status !== "expired") {
    const reading = refresh(known, event, rule, { page: sighting.page, aliases });
    const awaiting = { ...reading, ...(known.lastVerified !== undefined ? { lastVerified: known.lastVerified } : {}) };
    return { event: awaiting, refreshed: false, uncitable: known.status === "active", awaitsVenue: true };
  }
  const listed = { ...known, verificationFailures: 0, consecutiveOutages: 0 };
  if (known.status === "active" && fromOwnPage && !confirmsOnly) {
    if (keepsStoredCitation(known, sighting, aliases)) return { event: { ...listed, lastVerified: nowIso }, refreshed: false, uncitable: false, keptOn: sighting.quoteProblem!.phrase };
    return { event: { ...listed, status: "unverified" }, refreshed: false, uncitable: true };
  }
  const cleared = known.verificationFailures === 0 && known.consecutiveOutages === 0;
  return { event: cleared ? known : listed, refreshed: false, uncitable: false };
}

/**
 * Whether an event its own page called off (#340, ownPageRead.notice) stays so over a reading: while a list goes on giving
 * the date the page called off, that the list still shows it is what was already known. The event's own primary page
 * brings it back with another date or another own page, the terms any own-page read is kept on (keepsOwnPageRead), but not
 * by naming no own page, which a reading can do on an unchanged list. Any other page brings it back only with another
 * date, since its own link says nothing about the page that was read.
 */
function staysCalledOff(known: Event, { event, page }: Sighting, fromPrimary: boolean, today: string): boolean {
  if (known.ownPageRead?.notice === undefined) return false;
  if (!fromPrimary) return sameEnd(event, known) || sameDay(event, known);
  const reading = page !== undefined ? withStoredOwnPage(known, event, page) : event;
  return keepsOwnPageRead(known, { ...reading, eventUrl: reading.eventUrl ?? known.ownPageRead.page }, today);
}

/**
 * The events their own page has off the site, for the report (#340): those called off this run, and those called off
 * before that a list still gives on the date (`still`).
 */
function calledOffOnOwnPage(events: Event[], still: Set<string>, today: string): RunReport["calledOffOnOwnPage"] {
  return events.flatMap((e) => {
    const { notice, page, on } = e.ownPageRead ?? {};
    if (notice === undefined || page === undefined || on === undefined || (on !== today && !still.has(e.id))) return [];
    return [{ ...titleAndUrl(e), id: e.id, says: notice.says, page, quote: notice.quote, on }];
  });
}

/**
 * Whether a reading held only for want of a venue (wantsVenue) keeps the venue the event's own page gave it (#267), as
 * keepsOwnPageTime keeps a time: the reading gives the same date and the same own page the venue was quoted from.
 */
function keepsOwnPageVenue(known: Event, { event, wantsVenue }: Sighting): boolean {
  const quote = known.evidence.venue;
  if (!wantsVenue || typeof quote !== "object" || known.venue === undefined || event.eventUrl === undefined) return false;
  return calendarDate(event.start) === calendarDate(known.start) && samePage(event.eventUrl, quote.page);
}

/** The reading verified with the stored venue its own page gave (keepsOwnPageVenue), and that venue's quote. */
function withStoredVenue(known: Event, reading: Event, nowIso: string): Event {
  return { ...reading, venue: known.venue!, status: "active", lastVerified: nowIso, evidence: { ...reading.evidence, venue: known.evidence.venue! } };
}

/** A quote read from the primary page, not an own page's (#267). */
function listQuote(quote: Event["evidence"]["venue"]): string | undefined {
  return typeof quote === "string" ? quote : undefined;
}

/**
 * Whether an active event read from its own page by a reading held only on a quote (#124) stays on
 * its stored citation: the stored date and venue quotes are both on the page this run read, and the
 * reading puts the event on the same day at the same venue. Since #220 that is all it asks of the
 * reading: a recurring event's schedule is the model's own wording, and a time taken from an own
 * page never matches the list's doors time, so neither the schedule's words nor the time need agree.
 * The day and the venue still must, since a calendar page keeps a moved show's old date quote while
 * another show plays that night, and a single-venue page names its venue on every listing: the
 * stored quotes on the page cannot say the event has not moved. A dated reading of a recurring
 * event, or the other way about, is not the same day. Any other failed reading (a date that does
 * not exist, no date or venue at all) has no quote problem and hides it.
 */
function keepsStoredCitation(known: Event, { event, quoteProblem }: Sighting, aliases: VenueAliases): boolean {
  if (quoteProblem === undefined) return false;
  const { pageText } = quoteProblem;
  const { date } = known.evidence;
  // A venue quoted from the event's own page (#267) is not on the list, so it cannot say the list has not changed.
  const venue = listQuote(known.evidence.venue);
  if (date === undefined || venue === undefined || !dateQuotedOn(date, pageText) || !quotedOn(venue, pageText)) return false;
  return sameDay(event, known) && event.venue !== undefined && known.venue !== undefined && sameVenue(event.venue, known.venue, aliases);
}

function sameDay(reading: Event, known: Event): boolean {
  if (known.recurrence === "recurring" || reading.recurrence === "recurring") return known.recurrence === reading.recurrence;
  const day = calendarDate(reading.start);
  return day !== undefined && day === calendarDate(known.start);
}

/**
 * Folds records that turn out to be the same event (ADR 0007, amended): any two not expired that
 * match each other under the identity rules, two dated records under the dated rules and two
 * recurring records under the recurring one (#119); a dated and a recurring record are never a
 * pair but under the month rule. The record seen first is kept, a tie going to the one earlier in
 * the dataset, which was created first; the other expires as duplicate, naming the kept record
 * (duplicateOf), so a later sighting of it goes to the kept record (#77). One fold sets the
 * first-seen rule aside: a dated record that is one month of a recurring event folds into it
 * (firstMonthPair). A kept record that is not active takes an active duplicate's reading under its
 * own id and first-seen. Two recurring records' fold ends with the fuller schedule of the pair
 * (withFullerSchedule). Either way the kept record ends with the judgment of the pair's
 * later-judged record (withLaterJudgment). Folding repeats until nothing matches, since a fold can
 * leave a venue-less record with one candidate where it had two. The result depends only on the
 * dataset. Returns which record each duplicate was folded into.
 */
export function foldDuplicates(events: Event[], aliases: VenueAliases): { events: Event[]; foldedInto: Map<string, string> } {
  const byId = new Map(events.map((e) => [e.id, e]));
  const foldedInto = new Map<string, string>();
  const nextPair = () => {
    const events = [...byId.values()];
    return firstMatchingPair(events, aliases) ?? firstMonthPair(events);
  };
  for (let pair = nextPair(); pair; pair = nextPair()) {
    const [kept, duplicate] = pair;
    // A recurring record keeps its own reading against a dated month's, even when hidden: the month's
    // dates would make it dated. Re-verification checks a hidden one against its page this run.
    // Nor does one its own page postponed (#340) come back by a duplicate that has not heard.
    const takesReading = kept.ownPageRead?.notice === undefined && kept.status !== "active" && duplicate.status === "active" && (kept.recurrence !== "recurring" || duplicate.recurrence === "recurring");
    byId.set(kept.id, withLaterJudgment(withFullerSchedule(takesReading ? refresh(kept, duplicate) : kept, duplicate), duplicate));
    byId.set(duplicate.id, { ...expire(duplicate, "duplicate"), duplicateOf: kept.id });
    foldedInto.set(duplicate.id, kept.id);
  }
  return { events: [...byId.values()], foldedInto };
}

/**
 * The first two records, in order seen (ties in dataset order), that are the same event: the one to
 * keep, then its duplicate. Two dated records are compared under sameEvent, as before; two
 * recurring records under the recurring rule alone (#119), not the exact rule too: that one ignores
 * venue, and two recurring readings of one page with one title and no venue cannot be published,
 * so there is nothing to fold. A dated and a recurring record are never a pair here.
 */
function firstMatchingPair(events: Event[], aliases: VenueAliases): [Event, Event] | undefined {
  const live = events.filter((e) => e.status !== "expired").sort((a, b) => Date.parse(a.firstSeen) - Date.parse(b.firstSeen));
  const dated = live.filter((e) => e.recurrence !== "recurring");
  const samePair = (a: Event, b: Event) =>
    a.recurrence === "recurring" ? sameRecurringEvent(a, b, aliases) : b.recurrence !== "recurring" && sameEvent(a, b, dated, aliases);
  for (const [j, later] of live.entries()) {
    const kept = live.slice(0, j).find((earlier) => samePair(earlier, later));
    if (kept) return [kept, later];
  }
  return undefined;
}

/**
 * The record a fold keeps, with the duplicate's schedule and date quote when the kept record's
 * schedule only repeats one of the pair's titles and the duplicate's says when (#119): "First
 * Friday" gives way to "First Friday of every month". Where both or neither say when, the kept
 * record's stands. Only from a duplicate on the kept record's own primary page: the quote must be
 * on the page the record cites (ADR 0002). Only two recurring records carry a schedule, so any
 * other pair is left as it is.
 */
function withFullerSchedule(kept: Event, duplicate: Event): Event {
  if (kept.recurrence !== "recurring" || !samePage(kept.primaryUrl, duplicate.primaryUrl)) return kept;
  const titles = [kept.title, duplicate.title];
  if (scheduleSaysWhen(kept.schedule, titles) || !scheduleSaysWhen(duplicate.schedule, titles)) return kept;
  return { ...kept, schedule: duplicate.schedule, evidence: { ...kept.evidence, date: duplicate.evidence.date } };
}

/**
 * Whether a re-reading of a recurring event from its own primary page gives a schedule that only
 * repeats one of the event's titles where the stored one says when (#119): the page bills "First
 * Friday" once with "First Friday of every month" and once with "First Friday", and the kept record
 * should not flap between them. The stored schedule and its date quote stand.
 */
function holdsSchedule(known: Event, sighting: Event): boolean {
  if (sighting.recurrence !== "recurring" || !samePage(known.primaryUrl, sighting.primaryUrl)) return false;
  const titles = [known.title, sighting.title];
  return scheduleSaysWhen(known.schedule, titles) && !scheduleSaysWhen(sighting.schedule, titles);
}

/**
 * A dated record that is one month of a recurring record (#63), both not expired: the recurring
 * record to keep, then the dated one. The recurring record is kept even when it was seen later,
 * unlike other folds, which keep the record seen first: the dated record is only one reading of it.
 */
function firstMonthPair(events: Event[]): [Event, Event] | undefined {
  const live = events.filter((e) => e.status !== "expired");
  for (const dated of live.filter((e) => e.recurrence !== "recurring")) {
    const recurring = live.find((e) => e.recurrence === "recurring" && oneMonthOf(dated, e));
    if (recurring) return [recurring, dated];
  }
  return undefined;
}

/**
 * A known event re-read from a page: the new reading, under the known event's identity and
 * curation. A reading that makes it recurring drops its flag: recurring events are never on
 * the don't-miss list, and curation will not look at it again. A reading with no description keeps
 * the known one: a listing line that says nothing more does not wipe what a fuller page said. Like
 * every other field, the description is only taken from a verified reading. The stored title is
 * kept when the new one is a form of it, cut short or with a series name in front (#75): the page
 * billed the same event two ways, and the site should not flap between them. So are the stored title
 * and description when the new one differs only in whitespace or punctuation, the stored own page when
 * the new one is the same page (samePage), and each stored quote when the quote check cannot tell it
 * from the new one, so it is on the page just as surely (#82): the weekly diff carries what changed,
 * not how a reading happened to spell it. A recurring event's stored schedule, with its quote, stands
 * over a new one from the same page that only repeats a title (#119, holdsSchedule). A limited run
 * matched by its end date alone keeps its stored start, with the page and quotes that cite it, over a
 * sighting giving another (#120, keepsStart). A verified re-reading from a page with standing (reread,
 * #251) keeps more of what the model only re-worded on an unchanged page (stickyFields, withStoredQuotes).
 */
function refresh(known: Event, sighting: Event, rule?: MatchRule, reread?: Reread, today?: string): Event {
  const refreshed = refreshReading(known, sighting, reread, today);
  const opening = today !== undefined && keepsOpening(known, sighting, today);
  // A run's opening read from another page keeps the page and quotes that cite it, as keepsStart's does.
  const storedStart = keepsStart(known, sighting, rule) || (opening && !samePage(sighting.primaryUrl, known.primaryUrl));
  const record = storedStart ? withStoredStart(known, refreshed) : opening ? withOpening(known, refreshed) : refreshed;
  // A reading that brings back an event its own page called off (#340) starts its own page over: it is read again.
  return known.ownPageRead?.notice !== undefined ? withoutOwnPageRead(record) : record;
}

/** A record with no own-page read, so its own page is read again (#340). */
function withoutOwnPageRead({ ownPageRead: _ownPageRead, ...event }: Event): Event {
  return event;
}

/** A refreshed record with the stored start and the page, quotes and own-page read that cite it (#120, keepsStart). */
function withStoredStart(known: Event, refreshed: Event): Event {
  const { eventUrl: _eventUrl, price: _price, ages: _ages, days: _days, ownPageRead: _ownPageRead, ...reading } = refreshed;
  // The class follows the span the record keeps, not the reading's: a list giving only a run's last days reads as a one-off.
  const rest = { ...reading, recurrence: deriveRecurrence({ start: known.start, end: reading.end, schedule: reading.schedule }) };
  // The own page's read (#133) belongs with the start and own page it was read on, and its quotes with the evidence.
  return {
    ...rest,
    start: known.start,
    primaryUrl: known.primaryUrl,
    ...(known.eventUrl !== undefined ? { eventUrl: known.eventUrl } : {}),
    ...(known.price !== undefined ? { price: known.price } : {}),
    ...(known.ages !== undefined ? { ages: known.ages } : {}),
    ...(keepsDays(known, rest) ? { days: known.days } : {}),
    ...(known.ownPageRead !== undefined ? { ownPageRead: known.ownPageRead } : {}),
    evidence: rest.recurrence === "limited-run" ? known.evidence : withoutDaysQuote(known.evidence),
  };
}

/**
 * A refreshed record with the stored opening of a run that has opened (#336, keepsOpening), read from its own primary
 * page: the stored start with its date quote and any own page's time on it, the class of the span it keeps, and the
 * rest of the reading, a run's days among it while the span is still a limited run.
 */
function withOpening(known: Event, refreshed: Event): Event {
  const recurrence = deriveRecurrence({ start: known.start, end: refreshed.end, schedule: refreshed.schedule });
  const { time: _time, date: _date, ...evidence } = refreshed.evidence;
  const { days: _days, ...reading } = refreshed;
  const run = recurrence === "limited-run";
  return {
    ...(run ? refreshed : reading),
    start: known.start,
    recurrence,
    evidence: {
      ...(run ? evidence : withoutDaysQuote(evidence)),
      ...(known.evidence.date !== undefined ? { date: known.evidence.date } : {}),
      ...(known.evidence.time !== undefined ? { time: known.evidence.time } : {}),
    },
  };
}

/**
 * Whether a run that has opened keeps its opening over a reading (#336): its stored start is before the run's day, and
 * the reading gives a later start and the same last day. A box office's list that dates a run from its next performance
 * moves the start of a run already playing every week; the run opened when it opened. Whatever page the reading came
 * from and whatever rule matched it, in the weekly run and the midweek pass alike. An earlier start, another last day,
 * a reading with no start, or a stored start today or later go through as before. A run postponed once its stored
 * opening has passed keeps the old date: an accepted risk. A fold passes no day, so it takes a reading as before (ADR 0007).
 */
function keepsOpening(known: Event, sighting: Event, today: string): boolean {
  const [stored, read] = [calendarDate(known.start), calendarDate(sighting.start)];
  if (stored === undefined || read === undefined || known.end === undefined || sighting.end === undefined) return false;
  return stored < today && read > stored && calendarDate(sighting.end) === calendarDate(known.end);
}

/**
 * Whether a sighting matched to a limited run only by their shared end date (#68) gives a start
 * other than the stored one, or none (#120). A run is named by when it closes; the start a page
 * gives is its opening or the day the page listed it, so a later reading does not replace an earlier
 * one, and the order pages are read in cannot flap it. The stored start stays with the page and
 * quotes that cite it, since the sighting's page need not carry them (ADR 0002). A stored run with
 * no start takes the sighting's. A date move goes through on the other rules, and from the record's
 * own page under any title: that page is the one the start was read from. A fold passes no rule,
 * so it takes a reading as before (ADR 0007: the fold keeps the record seen first).
 */
function keepsStart(known: Event, sighting: Event, rule: MatchRule | undefined): boolean {
  if (rule !== "same-end" || samePage(sighting.primaryUrl, known.primaryUrl)) return false;
  return known.start !== undefined && calendarDate(sighting.start) !== calendarDate(known.start);
}

/**
 * Whether a re-reading keeps the time an event's own page gave its start (#123): the reading gives the
 * same date with no time, and the same own page. The time stands, with its quote, and the own page is
 * not read again; a new date, a time of the list's own, or another own page drops it.
 */
function keepsOwnPageTime(known: Event, sighting: Event): boolean {
  const { time } = known.evidence;
  if (time === undefined || sighting.start === undefined || hasTime(sighting.start) || sighting.eventUrl === undefined) return false;
  return calendarDate(sighting.start) === calendarDate(known.start) && samePage(sighting.eventUrl, time.page);
}

/** Evidence without a run's days quote, for a record that is no longer a limited run. */
function withoutDaysQuote({ days: _days, ...evidence }: Event["evidence"]): Event["evidence"] {
  return evidence;
}

/**
 * Whether a re-reading keeps what an event's own page gave it (#133): the reading gives the same date
 * and the same own page that was read, or, for a run already on with no start (#323), still no start, the same last day
 * and the same own page, or, for a run that has opened before the run's day (#336), the same last day and the same own
 * page, whatever start the list now gives. The price, age limit and a run's days (#143) stand with their quotes, the own page's
 * description stands over a shorter one, and the page is not read again; a new date or another own
 * page drops them, and a pick's page is read again. A fold passes no day, and keeps a read on the date alone.
 */
function keepsOwnPageRead(known: Event, sighting: Event, today?: string): boolean {
  const read = known.ownPageRead;
  if (read === undefined || sighting.eventUrl === undefined || !samePage(sighting.eventUrl, read.page)) return false;
  const sameEnd = sighting.end !== undefined && calendarDate(sighting.end) === calendarDate(known.end);
  if (sighting.start === undefined) return known.start === undefined && sameEnd;
  if (today !== undefined && known.start !== undefined && alreadyOn(known, today)) return sameEnd;
  return calendarDate(sighting.start) === calendarDate(known.start);
}

/** Whether a record keeps the days it carries (#143): the reading still makes it a limited run. Enough on its own for a stored start kept with its quotes (keepsStart); a kept own-page read also asks where they came from (keepsOwnPageDays). */
function keepsDays(known: Event, sighting: Event): boolean {
  return known.days !== undefined && sighting.recurrence === "limited-run";
}

/**
 * Whether a kept own-page read keeps a run's days (#143): the reading still makes it a limited run, and the days were the
 * own page's (or its ticket page's), not the list's. Days quoted from the list (#196) are the date line's, so the list's
 * new reading of them stands, and the own page's stand over it.
 */
function keepsOwnPageDays(known: Event, sighting: Event): boolean {
  return keepsDays(known, sighting) && !fromList(known);
}

/** Whether a run's days were quoted from its primary page (#196) rather than read from an own page. */
function fromList(event: Event): boolean {
  return event.evidence.days !== undefined && samePage(event.evidence.days.page, event.primaryUrl);
}

/**
 * What a kept own-page read carries over (keepsOwnPageRead): the read, the price and age limit, a run's days it gave, and the
 * stored description over a list that still gives none or only a line (LISTING_LINE_LENGTH), which the read replaced.
 */
function ownPageFields(known: Event, sighting: Event): Partial<Event> {
  const listLine = sighting.description === undefined || sighting.description.length <= LISTING_LINE_LENGTH;
  const fuller = listLine && known.description !== undefined && known.description.length > (sighting.description?.length ?? 0);
  return {
    ownPageRead: known.ownPageRead!,
    ...(known.price !== undefined ? { price: known.price } : {}),
    ...(known.ages !== undefined ? { ages: known.ages } : {}),
    ...(keepsOwnPageDays(known, sighting) ? { days: known.days! } : {}),
    ...(fuller ? { description: known.description! } : {}),
  };
}

/** A verified re-reading from a page with standing (#251): the page it was read from, when the sighting carries it, and the venue aliases. */
interface Reread {
  page: SightedPage | undefined;
  aliases: VenueAliases;
}

/** The new reading under the known event's identity and curation, by the field rules refresh gives. */
function refreshReading(known: Event, sighting: Event, reread?: Reread, today?: string): Event {
  // The stored own page goes first: what an own page gave (#123, #133) is kept by it.
  const reading = reread?.page !== undefined ? withStoredOwnPage(known, sighting, reread.page) : sighting;
  const record = refreshFields(known, reading, today);
  if (reread === undefined) return record;
  return withStoredQuotes(known, { ...record, ...stickyFields(known, reading, reread.aliases, today) }, reread.page);
}

/**
 * What a verified re-reading from a page with standing keeps of the stored record (#251), since on an
 * unchanged page a model re-words a description, re-files a kind and re-spells a venue from week to
 * week: the stored description, unless there is none or it is a listing line (LISTING_LINE_LENGTH) and
 * the new one is longer, or it may be an own page's read that the reading no longer keeps
 * (keepsOwnPageRead: another own page or date), when the reading's stands as before; the stored kind,
 * unless it is "other" and the new one is not, or the title changed (neither the same name nor a
 * variant of it), when the reading's stands and the report lists the change (kindChanges); and the
 * stored spelling of the same venue (sameVenue). A different venue replaces it.
 */
function stickyFields(known: Event, sighting: Event, aliases: VenueAliases, today?: string): Partial<Event> {
  const { description } = known;
  const ownPageDropped = known.ownPageRead !== undefined && !keepsOwnPageRead(known, sighting, today);
  const listLineOutgrown = description !== undefined && description.length <= LISTING_LINE_LENGTH && (sighting.description?.length ?? 0) > description.length;
  const sameTitle = sameName(known.title, sighting.title) || variantTitles(known.title, sighting.title);
  const kindKept = sameTitle && !(known.kind === "other" && sighting.kind !== "other");
  const venueKept = known.venue !== undefined && sighting.venue !== undefined && sameVenue(known.venue, sighting.venue, aliases);
  return {
    ...(description !== undefined && !listLineOutgrown && !ownPageDropped ? { description } : {}),
    ...(kindKept ? { kind: known.kind } : {}),
    ...(venueKept ? { venue: known.venue! } : {}),
  };
}

/**
 * The reading with the stored own page when the page it was read from still links that page with text naming the event
 * (#250, #251, linksOwnPage), whatever link the model named this time; otherwise the reading's own page, checked when it was read.
 */
function withStoredOwnPage(known: Event, sighting: Event, page: SightedPage): Event {
  if (known.eventUrl === undefined || !linksOwnPage(known.eventUrl, [known.title, sighting.title], page)) return sighting;
  return { ...sighting, eventUrl: known.eventUrl };
}

/**
 * The record with the stored date and venue quotes that are still on the page this run read (#251), whatever the reading
 * quoted, so a re-cut quote is not news. A date quote is kept only while the record keeps the stored class, start and end
 * (a recurring event's schedule is the model's own wording, as keepsStoredCitation holds, #220), and a venue quote only while
 * it keeps the stored venue: a quote is kept for what it cites. With no page, the reading's stand.
 */
function withStoredQuotes(known: Event, record: Event, page: SightedPage | undefined): Event {
  if (page === undefined) return record;
  const onPage = (quote: string | undefined): quote is string => quote !== undefined && quotedOn(quote, page.quotable);
  const { date, venue } = known.evidence;
  const sameWhen = record.recurrence === known.recurrence && record.start === known.start && record.end === known.end;
  return {
    ...record,
    evidence: {
      ...record.evidence,
      // A two-part quote (#337) cites the run's first and last dates, which the same start and end still are.
      ...(sameWhen && date !== undefined && dateQuotedOn(date, page.quotable) ? { date } : {}),
      ...(record.venue === known.venue && onPage(listQuote(venue)) ? { venue } : {}),
    },
  };
}

/** The reading under the known event's identity and curation, by the field rules every refresh applies. */
function refreshFields(known: Event, sighting: Event, today?: string): Event {
  const ownPageKept = keepsOwnPageRead(known, sighting, today);
  // A hand entry's marks (ADR 0014) ride along too; a reading that makes the event recurring drops them, and the entry is reported stale.
  const curated =
    sighting.recurrence === "recurring"
      ? {}
      : { ...pickFields(known), ...(known.pickedBy !== undefined ? { pickedBy: known.pickedBy, modelJudgment: known.modelJudgment } : {}) };
  /** The stored value under its field when the new one is the same by the given test, else nothing, so the new one stands. */
  const keepIfSame = (field: string, was: string | undefined, now: string | undefined, same: (a: string, b: string) => boolean) =>
    was !== undefined && now !== undefined && same(was, now) ? { [field]: was } : {};
  return {
    ...(known.description !== undefined ? { description: known.description } : {}),
    ...sighting,
    ...(variantTitles(known.title, sighting.title)
      ? { title: ruledTitle(known.title, sighting.title, [known.venue, sighting.venue].filter((v) => v !== undefined)) ?? known.title }
      : keepIfSame("title", known.title, sighting.title, sameText)),
    ...keepIfSame("description", known.description, sighting.description, sameText),
    ...keepIfSame("eventUrl", known.eventUrl, sighting.eventUrl, samePage),
    ...(holdsSchedule(known, sighting) ? { schedule: known.schedule } : {}),
    ...(keepsOwnPageTime(known, sighting) ? { start: known.start } : {}),
    ...(ownPageKept ? ownPageFields(known, sighting) : {}),
    evidence: {
      ...sighting.evidence,
      ...keepIfSame("date", known.evidence.date, sighting.evidence.date, sameQuote),
      ...keepIfSame("venue", listQuote(known.evidence.venue), listQuote(sighting.evidence.venue), sameQuote),
      ...(holdsSchedule(known, sighting) ? { date: known.evidence.date } : {}),
      ...(keepsOwnPageTime(known, sighting) ? { time: known.evidence.time } : {}),
      ...(ownPageKept && known.evidence.price !== undefined ? { price: known.evidence.price } : {}),
      ...(ownPageKept && known.evidence.ages !== undefined ? { ages: known.evidence.ages } : {}),
      ...(ownPageKept && keepsOwnPageDays(known, sighting) ? { days: known.evidence.days! } : {}),
    },
    id: known.id,
    firstSeen: known.firstSeen,
    lead: known.lead,
    ...curated,
    ...(known.lastChanged !== undefined ? { lastChanged: known.lastChanged } : {}),
    ...(known.lastJudged !== undefined ? { lastJudged: known.lastJudged } : {}),
    ...(known.judgedWith !== undefined ? { judgedWith: known.judgedWith } : {}),
  };
}

/**
 * Re-verification: every active event neither lane sighted is checked against its primary page,
 * and so is every event hidden since it was verified (by outages, ADR 0008, an uncitable
 * re-reading, or its own page calling it postponed, #340), each run until it is past. A hidden event a lane sighted is checked too when the
 * lanes did not try its primary page: a lane's reading is keyed to the page it read, so an event
 * keyed to another page that the lane's reading did not match stays as it was. An event citing an index page has already
 * expired, so none is fetched here. A page either lane already tried this run is not fetched
 * again; it counts as that attempt ended. A page that loaded and no longer lists the event is a
 * strike, unless the page said nothing about it (#78): the event starts after the horizon, less two
 * days of slack, where extraction was not asked for it; or after the latest start the page listed
 * this run, so the page's window stops short of it. Either way the event is left as it was, and the
 * report counts it. A page that is gone or that robots.txt now disallows is a strike whatever the
 * event's date. A page that could not be loaded (see fetchReadable), or a registry calendar or
 * discovery lead whose redirects ended on an index page (#111), is an outage: it holds an active
 * event as it was, up to the outage limit. So is a page that loaded and read as listing nothing where three or more active
 * events would be struck (#78): a page that renders empty, or a model that returns nothing, is not
 * news about each event; the report names the page. An excluded source's page is not fetched at all
 * (#78): a person took the source out of the run, so its events are held as through an outage, and
 * the report names the source; they are checked again when it is active. An event held for promotion
 * is not read at all while it is held (ADR 0012): no fetch, no model call; one released this run is
 * read whether or not it was ever verified, since its page is what brings it back. A
 * page that does list the event applies the sighting as in the registry lane, which revives a
 * hidden event whose reading is verified and hides an active one whose reading is not. When the
 * model's reply about a page could not be read, or the call threw, nothing is known either way and
 * the event is left alone: a bad reply is not a dead page. Once the spend cap is reached, pages still to check are
 * not fetched and their events are left alone too, counted as not re-verified.
 */
async function reverify(
  events: Event[],
  lane: LaneOutcome,
  registry: Registry,
  ports: Ports & { model: CappedModel },
  context: ExtractionContext,
  /** For a midweek pass, the events to re-verify: those whose span covers a day of its window (#253). */
  inWindow?: (e: Event) => boolean,
) {
  const problems: string[] = [];
  const sighted = (e: Event) => lane.touched.has(e.id);
  const pending = events.filter((e) => {
    if (inWindow && !inWindow(e)) return false;
    if (e.heldForPromotion || lane.attempts.unread.has(pageKey(e.primaryUrl))) return false;
    if (e.status === "active") return !sighted(e);
    return (hiddenSinceVerified(e) || lane.released.has(e.id)) && !(sighted(e) && lane.attempts.tried.has(pageKey(e.primaryUrl)));
  });
  const onPage = (url: string) => pending.filter((e) => e.primaryUrl === url);
  const sightingsAt = new Map<string, Sighting[]>();
  /** What each page read this run, by either lane or here, listed. */
  const yieldAt = new Map<string, PageYield>();
  const outageAt = new Set<string>();
  const goneAt = new Set<string>();
  /** Pages read with a candidate dropped over its cap: what is missing from the reading may be on the page. */
  const partlyReadAt = new Set<string>();
  /** Pages not fetched because they are an excluded source's: an outage for their events, by the source. */
  const excludedAt = new Map<string, ExcludedSource>();
  const lastDay = horizonEnd(context.today, context.config.horizonWeeks);
  const refreshed = new Set<string>();
  /** Events a re-read page listed, citably or not. */
  const listedHere = new Set<string>();
  const tally = noTally();
  let notReverified = 0;
  /** Pages this stage asked for, those that came back (read, gone or disallowed), and those it read. */
  let pagesTried = 0;
  let pagesFetched = 0;
  let pagesRead = 0;

  const urls = [...new Set(pending.map((e) => e.primaryUrl))];
  const origins = urls.map((url) => originFor(onPage(url)[0]!, url, registry));
  // The pages no lane read are fetched and read several at once (#252); below, each page is taken up in order.
  const done = await inOrder(urls, context.config.concurrency, async (url, turn, i): Promise<PageRead | "cap" | undefined> => {
    const key = pageKey(url);
    const origin = origins[i]!;
    if (excludedSourceOf(origin, url, registry) || lane.attempts.outages.has(key) || lane.attempts.tried.has(key)) return undefined;
    if (ports.model.exhausted()) return "cap";
    // The page is fetched the way its source's pages are; a discovered page the way the pages of the active source on its host are, else plainly (#287).
    const onSourceHost = origin.lane === "discovery" ? activeSourceOnHost(url, registry, context.config) : undefined;
    const route = origin.lane === "registry" ? fetcherFor(origin.source, ports) : onSourceHost ? discoveredPageFetcherFor(onSourceHost, url, ports) : plainly(ports);
    return fetchAndRead(url, route, origin, "reverification", ports.model, context, turn);
  });

  for (const [i, url] of urls.entries()) {
    const key = pageKey(url);
    // An excluded source's page holds its events whoever read it this run: the exclusion was a decision about the source.
    const excluded = excludedSourceOf(origins[i]!, url, registry);
    if (excluded) {
      excludedAt.set(url, excluded);
      outageAt.add(url);
      continue;
    }
    if (lane.attempts.outages.has(key)) {
      outageAt.add(url);
      continue;
    }
    if (lane.attempts.tried.has(key)) {
      if (lane.attempts.gone.has(key)) goneAt.add(url);
      sightingsAt.set(url, []);
      const yielded = lane.attempts.yields.get(key);
      if (yielded) yieldAt.set(url, yielded);
      continue;
    }
    const page = done[i];
    // Past the cap, before the fetch or (with pages read together) by the time its call came up, the page is left alone.
    if (page === "cap" || (page?.kind === "failed" && page.error instanceof SpendCapReached)) {
      notReverified += onPage(url).length;
      continue;
    }
    if (page !== undefined) {
      pagesTried++;
      if (page.kind !== "not-fetched" || page.failure !== "outage") pagesFetched++;
    }
    if (page?.kind === "not-fetched") {
      if (page.failure === "outage") {
        outageAt.add(url);
        continue;
      }
      goneAt.add(url);
      sightingsAt.set(url, []);
      continue;
    }
    if (page?.kind !== "read") {
      if (page?.kind === "failed") problems.push(`${url} not re-read: ${modelFailed(page.error)}; ${plural(onPage(url).length, "event")} left unchanged`);
      continue;
    }
    const { read } = page;
    pagesRead++;
    addTally(tally, read.tally);
    problems.push(...read.problems);
    if (read.sightings) {
      sightingsAt.set(url, read.sightings);
      yieldAt.set(url, yieldOf(read.sightings, read.tally, read.afterHorizon));
      if (!readInFull(read)) partlyReadAt.add(url);
    }
  }

  // The empty-reading guard: a page that loaded and read as listing nothing, where it would strike three or more
  // events, is a wobble (the model's, or a page that rendered empty), not news about each of them.
  for (const [url, yielded] of yieldAt) {
    if (yielded.listed > 0 || !sightingsAt.has(url) || goneAt.has(url) || partlyReadAt.has(url)) continue;
    // A midweek pass re-reads the page for its window's events alone, but the reading is as empty for every event
    // citing it, so the guard counts them all, as a weekly run's would (#253).
    const citing = inWindow ? events.filter((e) => e.primaryUrl === url) : onPage(url);
    const wouldStrike = citing.filter((e) => e.status === "active" && !startsAfterHorizon(e, lastDay)).length;
    if (wouldStrike < EMPTY_READING_GUARD) continue;
    sightingsAt.delete(url);
    outageAt.add(url);
    problems.push(`${url} loaded but read as listing nothing where ${plural(wouldStrike, "active event")} cite it; counted as an outage for them, not ${plural(wouldStrike, "strike")}`);
  }
  for (const source of new Set(excludedAt.values())) {
    const urls = [...excludedAt].filter(([, s]) => s === source).map(([url]) => url);
    const held = urls.reduce((n, url) => n + onPage(url).length, 0);
    problems.push(`${source.name} is excluded (${source.reason}): ${plural(held, "event")} on ${plural(urls.length, "page")} not fetched, held as through an outage`);
  }

  let heldThroughOutage = 0;
  let heldSourceExcluded = 0;
  let beyondHorizonUnstruck = 0;
  let beyondListingUnstruck = 0;
  const outageLimited: Event[] = [];
  const uncitable = new Set<string>();
  const kept = new Map<string, string>();
  const laterStarts = new Map<string, string>();
  const awaitingVenue = new Set<string>();
  const stillCalledOff = new Set<string>();
  const matchableEvents = events.filter(matchable);
  const matches = new Map<Sighting, Match<Event>>();
  const matchOf = (sighting: Sighting) => {
    if (!matches.has(sighting)) matches.set(sighting, matchSighting(sighting.event, matchableEvents, context.config.venueAliases));
    return matches.get(sighting)!;
  };
  const checked = events.map((event) => {
    if (!pending.includes(event)) return event;
    const url = event.primaryUrl;
    if (outageAt.has(url)) {
      const held = outage(event);
      if (event.status === "active" && held.status === "active") {
        if (excludedAt.has(url)) heldSourceExcluded++;
        else heldThroughOutage++;
      }
      if (event.status === "active" && held.status === "unverified") outageLimited.push(held);
      return held;
    }
    const sightings = sightingsAt.get(url);
    if (!sightings) return event;
    const listed = sightingFor(event, sightings, matchOf);
    if (!listed) {
      if (partlyReadAt.has(url)) return event;
      if (goneAt.has(url)) return strike(event);
      if (startsAfterHorizon(event, lastDay)) {
        beyondHorizonUnstruck++;
        return event;
      }
      if (startsAfterListing(event, yieldAt.get(url)?.latestStart)) {
        beyondListingUnstruck++;
        return event;
      }
      return strike(event);
    }
    // The page read here is the event's primary page, whatever page the sighting cites.
    const applied = applySighting(event, listed.sighting, "own-page", listed.rule, context, context.config.venueAliases);
    listedHere.add(event.id);
    if (applied.refreshed) refreshed.add(event.id);
    if (applied.uncitable) uncitable.add(event.id);
    if (applied.keptOn !== undefined) kept.set(event.id, applied.keptOn);
    if (applied.keptOpening !== undefined) laterStarts.set(event.id, applied.keptOpening);
    if (applied.awaitsVenue) awaitingVenue.add(event.id);
    if (applied.calledOff) stillCalledOff.add(event.id);
    return applied.event;
  });
  return {
    events: checked,
    reverified: refreshed.size,
    sighted: listedHere,
    notReverified,
    pagesTried,
    pagesFetched,
    pagesRead,
    tally,
    heldThroughOutage,
    heldSourceExcluded,
    beyondHorizonUnstruck,
    beyondListingUnstruck,
    outageLimited,
    uncitable,
    kept,
    laterStarts,
    awaitingVenue,
    stillCalledOff,
    sightings: [...sightingsAt.values()].flat(),
    problems,
  };
}

/**
 * The excluded registry source whose page an event's primary page is, if any (#78): the source its
 * lead names, or one that lists the page among its URLs, for an event found elsewhere. A person took
 * the source out of the run, so its pages are not fetched for re-verification either.
 */
function excludedSourceOf(origin: PageOrigin, url: string, registry: Registry): ExcludedSource | undefined {
  if (origin.lane === "registry" && origin.source.status === "excluded") return origin.source;
  return registry.sources.find((s): s is ExcludedSource => s.status === "excluded" && [...s.urls, ...(s.listedAt ? [s.listedAt] : [])].some((u) => samePage(u, url)));
}

/**
 * The sighting on a re-read page that is a known event, and by which rule it matched: of those
 * matching, the one whose start is nearest the event's stored start, the first of them on a tie
 * (#77, #78): a page that lists the show twice gives the event's own night among them, and a show
 * given only on another night has moved. A cancelled sighting that does not reach the event
 * (cancellationReaches) is no sighting of it. A sighting is matched against every record, as the merge matches
 * it, and is this event's only when it is the record taken: a page billing one title every Saturday and listing
 * only the next gives that Saturday to its own record, not to next week's too, which would move onto its date.
 * `matchOf` is that match, the same whichever event asks, so the caller works it out once a sighting.
 */
function sightingFor(event: Event, sightings: Sighting[], matchOf: (sighting: Sighting) => Match<Event>): { sighting: Sighting; rule: MatchRule } | undefined {
  const matching = sightings.flatMap((sighting) => {
    const match = matchOf(sighting);
    if (match.kind !== "matched" || match.event.id !== event.id || (sighting.cancelled && !cancellationReaches(sighting.event, event, match.rule))) return [];
    return [{ sighting, rule: match.rule }];
  });
  return matching.sort((a, b) => daysApart(a.sighting.event, event) - daysApart(b.sighting.event, event))[0];
}

/**
 * The own-page pass (#254; ADR 0009 amended by #123, #133). Before curation, every active event with an own page whose
 * span covers a day from today through the horizon (coversDays) has that page read (readOwnPage), the way its source's
 * pages are fetched, unless a run read it before on the date and own page the list still gives (refresh keeps that
 * read), which the line counts as kept. Nearest start first, at most `ownPageReadsPerRun` of them; the rest are left
 * for a later run, nearest first again, and counted, never as a shortfall of the spend cap. A host whose robots.txt
 * refused one of them, or that answered one with a bot challenge (#344), is not fetched again this pass (hostGate).
 * `covered` holds every event the pass kept a read for or planned, read or not (the spend cap's shortfall counts one
 * it did not reach, and a held host's pages are planned), so the picks' pass neither counts nor tries it again. An event this run's list reading left awaiting a venue (awaitingVenue, #267) is read
 * too, asking for the venue, when it is still unverified and not held for promotion and its own page is on its
 * primary page's site and no ticketing platform (a ticket page names the box office, not the room); every run reads
 * it until a venue holds. `venued` holds the events a venue made active. With `savedOnly` (a midweek pass) only the
 * pages saved before the run (saved-pages.ts) are read, and no other is counted.
 */
async function readOwnPages(
  events: Event[],
  awaitingVenue: Set<string>,
  registry: Registry,
  ports: Ports & { model: CappedModel },
  context: ExtractionContext,
  rules: string,
  savedOnly: boolean,
): Promise<{ events: Event[]; report: OwnPagesReport[]; notRead: number; covered: Set<string>; venued: Set<string> }> {
  const { config, today } = context;
  const venued = new Set<string>();
  // At a ceiling of 0 the pass is off, and only the picks' pass reads.
  if (config.ownPageReadsPerRun === 0) return { events, report: [], notRead: 0, covered: new Set(), venued };
  const lastDay = horizonEnd(today, config.horizonWeeks);
  const line = ownPagesLine(UPCOMING_OWN_PAGES);
  const due: number[] = [];
  const covered = new Set<string>();
  const wantsVenue = (event: Event) =>
    awaitingVenue.has(event.id) &&
    event.status === "unverified" &&
    event.heldForPromotion === undefined &&
    event.eventUrl !== undefined &&
    venuePage(event.eventUrl, event.primaryUrl, config.discovery.platformHosts);
  const again = new Map<string, ReadAgain>();
  events.forEach((event, i) => {
    if (event.eventUrl === undefined || !coversDays(event, today, lastDay)) return;
    if (savedOnly && !isSaved(event.eventUrl, ownPageRouteFor(event, registry, config, ports))) return;
    const stored = storedRead(event, today);
    // A read asking for the venue is made every run until one holds (#267), so it is no read made again.
    if ((stored === "empty" || stored === "near") && !wantsVenue(event)) again.set(event.id, stored);
    if (wantsVenue(event)) due.push(i);
    else if (event.status !== "active") return;
    else if (stored === "kept") {
      line.kept++;
      covered.add(event.id);
    } else due.push(i);
  });
  // Nearest first; a stable sort keeps the dataset's order among events as near.
  const nearest = due.sort((a, b) => compareNearness(events[a]!, events[b]!, today));
  const planned = nearest.slice(0, config.ownPageReadsPerRun);
  line.left = nearest.length - planned.length;

  const gate = hostGate();
  const chosen = planned.map((i) => events[i]!);
  const plans = chosen.map((event) => {
    const readAgain = again.get(event.id);
    return {
      route: ownPageRouteFor(event, registry, config, ports),
      line,
      gate,
      ...(wantsVenue(event) ? { venue: true as const } : {}),
      ...(readAgain ? { again: readAgain } : {}),
    };
  });
  const outcomes = await readOwnPagesTogether(chosen, plans, ports, context, rules);
  line.problems.push(...gate.lines());

  let notRead = 0;
  const out = [...events];
  planned.forEach((index, k) => {
    const outcome = outcomes[k]!;
    covered.add(events[index]!.id);
    if (outcome === "not-read") notRead++;
    else out[index] = outcome;
    if (outcome !== "not-read" && events[index]!.status !== "active" && outcome?.status === "active") venued.add(outcome.id);
  });
  return { events: out, report: line.kept + nearest.length > 0 ? [line] : [], notRead, covered, venued };
}

/**
 * The active events whose own page the pass would read on this day, in its order: in the horizon, with no read kept,
 * nearest first. What the daily job saves pages for (saved-pages.ts).
 */
export function ownPagesDue(events: Event[], config: RunConfig, today: string): Event[] {
  const lastDay = horizonEnd(today, config.horizonWeeks);
  return events
    .filter((e) => e.status === "active" && e.eventUrl !== undefined && coversDays(e, today, lastDay) && storedRead(e, today) !== "kept")
    .sort((a, b) => compareNearness(a, b, today));
}

/** Whether fetching the page by this route gives a copy saved before the run (saved-pages.ts) and asks its host nothing. */
const isSaved = (url: string, [fetcher]: FetchRoute): boolean => fetcher.saved?.(url) === true;

/**
 * Whether the own-page pass gave any record a venue (#289), which can make it match another record: the pass leaves
 * the events in the order it was given them. A venue is all it can change that identity compares: another date leaves
 * the event as the list read it, and a time joining a start on its date cannot make a match (sameMoment).
 */
function gaveVenue(before: Event[], after: Event[]): boolean {
  return after.some((event, i) => event.venue !== before[i]!.venue);
}

/**
 * foldDuplicates again (#289), over the records as the own-page pass left them, so curation never judges two records
 * of one event; then the hold for promotion, as after the first fold, since a kept record that takes a duplicate's
 * reading takes its primary page too (ADR 0012). The hold is judged against the records as they came to this fold, so
 * its counts are only what this fold changed, for the report to add to the first's. A kept record that now has the
 * own page of a duplicate the pass covered (it took the duplicate's reading, or they shared the page) is covered too,
 * so the picks' pass after curation neither lists it as kept nor tries again a page whose read failed.
 */
function foldAgain(
  events: Event[],
  covered: Set<string>,
  registry: Registry,
  config: RunConfig,
): { events: Event[]; covered: Set<string>; heldByHost: HostCounts; releasedByHost: HostCounts } {
  const folded = foldDuplicates(events, config.venueAliases);
  const before = new Map(events.map((e) => [e.id, e]));
  const after = new Map(folded.events.map((e) => [e.id, e]));
  const stillCovered = new Set(covered);
  for (const [duplicate, kept] of folded.foldedInto) {
    const page = before.get(duplicate)!.eventUrl;
    const keptPage = after.get(kept)!.eventUrl;
    if (covered.has(duplicate) && page !== undefined && keptPage !== undefined && samePage(page, keptPage)) stillCovered.add(kept);
  }
  // The run's first hold judged against the dataset the run started from; this one against what that hold left.
  const held = holdForPromotion(folded.events, events, registry, config);
  return { events: held.events, covered: stillCovered, heldByHost: held.heldByHost, releasedByHost: held.releasedByHost };
}

/**
 * Two events by how soon they are on, the sooner first: by start, an event running since before today
 * as on today, so a long run does not go ahead of tonight's shows; a date-only start sorts as that day's
 * first moment. An event with no start, a run already on (#323), sorts as on today too.
 */
function compareNearness(a: Event, b: Event, today: string): number {
  const [x, y] = [a, b].map((e) => (e.start === undefined || e.start < today ? today : e.start));
  return x! < y! ? -1 : x! > y! ? 1 : 0;
}

/**
 * The way an event's own page is fetched: its active registry source's way (ownPageFetcherFor), or for a
 * discovered event the way of the active source on the own page's host (#287), else plainly.
 */
function ownPageRouteFor(event: Event, registry: Registry, config: RunConfig, ports: Ports): FetchRoute {
  const { lead, eventUrl } = event;
  const source =
    lead.lane === "registry"
      ? registry.sources.find((s): s is Source => s.name === lead.source && s.status === "active")
      : eventUrl !== undefined
        ? activeSourceOnHost(eventUrl, registry, config)
        : undefined;
  return source ? ownPageFetcherFor(source, ports) : plainly(ports);
}

/** The own-page pass's hold on hosts that refused an own page this run, by robots.txt or by a bot challenge (hostGate). */
interface HostGate {
  /** The fetch made by the route in its host's turn, or "held" when the host refused an earlier own page; a saved page is never held. */
  fetch(url: string, title: string, route: FetchRoute): Promise<Fetched | "held">;
  lines(): string[];
}

/** Whether a fetch's failure is its host refusing the job: robots.txt disallowing the page, or a bot challenge answered in its place (#344). */
const refusedByHost = (fetched: NotFetched): boolean => fetched.failure === "disallowed" || fetched.challenged === true;

/**
 * Own pages fetched one host at a time, in the order their reads start (#254), so once a host refuses one, by its
 * robots.txt or by answering with a bot challenge (#344), its later own pages are held back for the rest of the pass:
 * no fetch and no call. A host, not a path, as the refusals met so far are a whole site's (Kauffman's own pages all
 * pass through queue-it, and its bot protection challenges every page once it has challenged one). A held page's event
 * is left as it was, with no read recorded, so a later run reads it. The fetch policy already pauses between pages of
 * one origin, so taking a host's pages in turn costs no time. `lines` gives one report line per refusing host, naming
 * the page refused (robotsRefusal's problem, or the challenge's) and counting those held back. A refusal on a
 * redirect's hop to another host (#288) is held on the host asked, which the job would ask again, and the line says
 * that is where the held pages are.
 */
function hostGate(): HostGate {
  const last = new Map<string, Promise<void>>();
  const refused = new Map<string, { problem: string; title: string; held: number; elsewhere: boolean }>();
  return {
    async fetch(url, title, route) {
      if (isSaved(url, route)) return fetchReadable(url, ...route);
      const host = hostOf(url) ?? url;
      const before = last.get(host) ?? Promise.resolve();
      let done!: () => void;
      last.set(host, new Promise((resolve) => (done = resolve)));
      await before;
      try {
        const refusal = refused.get(host);
        if (refusal) {
          refusal.held++;
          return "held";
        }
        const fetched = await fetchReadable(url, ...route);
        if (!("page" in fetched) && refusedByHost(fetched)) {
          const elsewhere = fetched.refusedAt !== undefined && (hostOf(fetched.refusedAt) ?? fetched.refusedAt) !== host;
          refused.set(host, { problem: fetched.problem, title, held: 0, elsewhere });
        }
        return fetched;
      } finally {
        done();
      }
    },
    lines: () =>
      [...refused].map(
        ([host, r]) => `${host}: ${r.problem} ("${r.title}")${r.held > 0 ? `; ${plural(r.held, "more own page")} on ${r.elsewhere ? host : "it"} not fetched this run` : ""}`,
      ),
  };
}

/**
 * The second reading for picks (#133). After curation, every active pick with an own page whose span
 * covers a day from today through the horizon (it starts in that range, or started before today and
 * has not ended, #151, or has no start and has not ended, #323) has that page read (readOwnPage), the way its source's pages are
 * fetched, unless the own-page pass covered it this run (#254: kept a read for it or tried it), or a run
 * read it before on the date and own page the list still gives (refresh keeps that read), which the
 * report counts as kept. So with the pass on it reads only a pick the pass's ceiling left. A host that refuses one
 * of them, by robots.txt or a bot challenge, is held for the rest of them as in the own-page pass (hostGate, #344).
 */
async function readPicks(
  events: Event[],
  covered: Set<string>,
  registry: Registry,
  ports: Ports & { model: CappedModel },
  context: ExtractionContext,
  rules: string,
): Promise<{ events: Event[]; report: OwnPagesReport[]; notRead: number }> {
  const { config, today } = context;
  const lastDay = horizonEnd(today, config.horizonWeeks);
  const line = ownPagesLine("Picks");
  const isPick = (e: Event) => e.status === "active" && e.dontMiss && e.eventUrl !== undefined && !covered.has(e.id) && coversDays(e, today, lastDay);

  let notRead = 0;
  let picks = 0;
  // This pass's own hold on refusing hosts (#344): the own-page pass's covered every event it planned, held ones included.
  const gate = hostGate();
  const plans: (OwnPagePlan | undefined)[] = [];
  for (const event of events) {
    if (!isPick(event)) {
      plans.push(undefined);
      continue;
    }
    picks++;
    const stored = storedRead(event, today);
    if (stored === "kept") {
      line.kept++;
      plans.push(undefined);
      continue;
    }
    plans.push({ route: ownPageRouteFor(event, registry, config, ports), line, gate, ...(stored !== "none" ? { again: stored } : {}) });
  }
  const outcomes = await readOwnPagesTogether(events, plans, ports, context, rules);
  line.problems.push(...gate.lines());
  const out = events.map((event, i) => {
    const outcome = outcomes[i];
    if (outcome === "not-read") notRead++;
    return outcome === undefined || outcome === "not-read" ? event : outcome;
  });
  return { events: out, report: picks > 0 ? [line] : [], notRead };
}

/**
 * The own pages planned for these events read several at once (#252) by readOwnPage, an event with no plan left
 * unread (undefined). Each read reports into a line of its own, added to its plan's line in event order, so the
 * counts and problems come out as reading one page at a time gives them.
 */
async function readOwnPagesTogether(
  events: Event[],
  plans: (OwnPagePlan | undefined)[],
  ports: Ports & { model: CappedModel },
  context: ExtractionContext,
  rules: string,
): Promise<(Event | "not-read" | undefined)[]> {
  const done = await inOrder(events, context.config.concurrency, async (event, turn, i) => {
    const plan = plans[i];
    if (!plan) return undefined;
    const own = ownPagesLine(plan.line.source);
    return { outcome: await readOwnPage(event, plan, ports, context, rules, own, turn), own };
  });
  return done.map((read, i) => {
    if (!read) return undefined;
    addOwnPagesLine(plans[i]!.line, read.own);
    return read.outcome;
  });
}

/** How one event's own page is read: the way it is fetched, the line it reports into, and the pass's robots gate, if any. */
interface OwnPagePlan {
  route: FetchRoute;
  line: OwnPagesReport;
  gate?: HostGate;
  /** That the read asks for the venue too, for an event its list gave none (#267). */
  venue?: true;
  /** Why a page read before is read again (storedRead, #339). */
  again?: ReadAgain;
}

/** Why a page read before is read again (#339): the read took nothing from it, or was made long before the date, which now nears. */
type ReadAgain = "empty" | "near";

/**
 * What the own-page pass makes of an event's stored read (#339): none on this own page; one that took nothing, read
 * again until EMPTY_READS_KEPT of them in a row; one made more than EARLY_READ_DAYS before the start, read once more
 * when the start is NEAR_READ_DAYS away or less (an event with no start, a run already on, is not); else kept.
 */
function storedRead(event: Event, today: string): "none" | "kept" | ReadAgain {
  const read = event.ownPageRead;
  if (read === undefined || event.eventUrl === undefined || !samePage(read.page, event.eventUrl)) return "none";
  if (read.empty !== undefined && read.empty < EMPTY_READS_KEPT) return "empty";
  const start = calendarDate(event.start);
  if (read.near || start === undefined) return "kept";
  const early = read.on < shiftDate(start, -EARLY_READ_DAYS);
  return early && start <= shiftDate(today, NEAR_READ_DAYS) ? "near" : "kept";
}

/** One own-pages line's counts and problems added to another's; the counts are every number a line starts with. */
function addOwnPagesLine(into: OwnPagesReport, from: OwnPagesReport) {
  const counts = Object.keys(ownPagesLine("")).filter((key): key is OwnPagesCount => typeof from[key as keyof OwnPagesReport] === "number");
  for (const key of counts) into[key] += from[key];
  into.problems.push(...from.problems);
}

type OwnPagesCount = { [K in keyof OwnPagesReport]: OwnPagesReport[K] extends number ? K : never }[keyof OwnPagesReport];

/** A line of the report's own pages, with nothing read yet. */
function ownPagesLine(source: string): OwnPagesReport {
  return { source, read: 0, timed: 0, priced: 0, aged: 0, dayed: 0, described: 0, kept: 0, reread: 0, neared: 0, left: 0, dateDisagreements: 0, failed: 0, problems: [] };
}

/**
 * One event's own page fetched by the route given (through the fetch policy) and read, one call, for
 * the time, price, age limit and description (readOwnPageReply). A time on the list's date joins a
 * start that has none; the list stays the primary page, so identity, standing and the date and venue
 * quotes are untouched. The price and age limit are what this read gives, or nothing; a description
 * replaces only none, or one a list line's length (LISTING_LINE_LENGTH) when the page's is longer.
 * Another date is left for a person and reported. Any failure, a fetch or a model call, costs only
 * the read: the event stays as it was, with no strike or outage, and the line says why. Once the
 * spend cap is reached the page is not read, and the caller counts it. The call waits for its turn
 * (see inOrder), so with pages read together the own pages' calls go out in event order; a ticket
 * page's call (readTicketPage) follows its own page's reply and keeps no turn. Through a robots gate
 * (the pass's, #254), a page its host's robots.txt already refused this run is neither fetched nor
 * counted, and a refusal is counted as a failure whose line the gate gives. A read asking for the venue (#267) that
 * gives one, quoted on this page, makes the event active with that venue and its quote, which names this page. A page that
 * says the event is cancelled or postponed takes it off the site instead, and gives nothing else (calledOff, #340).
 */
async function readOwnPage(
  event: Event,
  { route, gate, venue: asksVenue, again }: OwnPagePlan,
  ports: Ports & { model: CappedModel },
  context: ExtractionContext,
  rules: string,
  line: OwnPagesReport,
  turn: Turn,
): Promise<Event | "not-read"> {
  const { config, today } = context;
  const url = event.eventUrl!;
  const failed = (problem: string) => {
    line.failed++;
    line.problems.push(`"${event.title}": ${problem}`);
    return event;
  };
  if (ports.model.exhausted()) return "not-read";
  const fetched = gate ? await gate.fetch(url, event.title, route) : await fetchReadable(url, ...route);
  if (fetched === "held") return event;
  // The gate's own line names a refusing host's page; the event is left as it was, with no read recorded and no call spent.
  if (!("page" in fetched) && gate && refusedByHost(fetched)) {
    line.failed++;
    return event;
  }
  if (!("page" in fetched)) return failed(`${fetched.problem}; nothing taken`);
  const reading = readPage(fetched.page, config);
  let reply: Awaited<ReturnType<ModelPort["complete"]>>;
  try {
    reply = await turn(() => ports.model.complete(buildOwnPageRequest(event, fetched.page, reading, rules, config, today, asksVenue ? "venue" : "own")));
  } catch (error) {
    if (error instanceof SpendCapReached) return "not-read";
    return failed(`${url} not read: ${modelFailed(error)}`);
  }
  const outcome = readOwnPageReply(reply.value, event, reading, { timezone: config.timezone, today }, asksVenue === true);
  if (outcome.kind === "unreadable") return failed(`the reply for ${url} was not in the expected shape`);
  line.read++;
  if (again === "empty") line.reread++;
  if (again === "near") line.neared++;
  if (outcome.kind === "disagrees") {
    line.dateDisagreements++;
    line.problems.push(`"${event.title}": ${url} gives ${outcome.date}, the list ${calendarDate(event.start)}; nothing taken`);
    if (outcome.problem !== undefined) line.problems.push(`"${event.title}": ${url} ${outcome.problem}`);
    return event;
  }
  if (outcome.kind === "called-off") return calledOff(event, { page: url, on: today, notice: outcome.notice }, context.nowIso);
  for (const problem of outcome.problems) line.problems.push(`"${event.title}": ${url} ${problem}`);
  const { start, price, ages, venue, description } = outcome;
  // Days the list's own date line gave (#196) stand unless this page gives its own; its ticket page is not followed for them.
  const listed = fromList(event) ? { value: event.days!, ...event.evidence.days! } : undefined;
  const followed =
    outcome.days === undefined && outcome.ticketPage !== undefined && listed === undefined ? await readTicketPage(event, outcome.ticketPage, route, ports, context, rules, line, gate) : undefined;
  const ownDays = outcome.days ? { ...outcome.days, page: url } : followed !== "unread" ? followed : undefined;
  // A page read again (#339) keeps what an earlier read of it gave and this read does not, with its quote.
  const earlier = <T>(value: T | undefined, quote: { page: string; quote: string } | undefined) =>
    again !== undefined && value !== undefined && quote !== undefined ? { value, ...quote } : undefined;
  const fresh = <T>(read: Quoted<T> | undefined) => (read ? { value: read.value, page: url, quote: read.quote } : undefined);
  const days = ownDays ?? listed ?? earlier(event.days, event.evidence.days);
  const priced = fresh(price) ?? earlier(event.price, event.evidence.price);
  const aged = fresh(ages) ?? earlier(event.ages, event.evidence.ages);
  // A time joins a start that has none; a page read again replaces the time an earlier read of it gave.
  const timeBefore = event.evidence.time;
  const timed = start !== undefined && (!hasTime(event.start) || (again !== undefined && timeBefore !== undefined && samePage(timeBefore.page, url) && start.value !== event.start));
  // A description replaces none or a list line; the read made as the date nears replaces a shorter one, whatever gave it.
  const stored = event.description;
  const described =
    description !== undefined &&
    (stored === undefined || ((stored.length <= LISTING_LINE_LENGTH || again === "near") && description.length > stored.length));
  if (timed) line.timed++;
  if (price) line.priced++;
  if (ages) line.aged++;
  if (ownDays) line.dayed++;
  if (described) line.described++;
  // A read that took nothing is marked so the next run reads the page again (#339), up to EMPTY_READS_KEPT in a row; the read
  // made again as the date neared is marked so it is made once.
  const tookNothing = start === undefined && !price && !ages && !venue && !ownDays && description === undefined;
  const emptyBefore = again === "empty" ? (event.ownPageRead?.empty ?? 0) : 0;
  const read = again === "near" ? { page: url, on: today, near: true as const } : tookNothing ? { page: url, on: today, empty: emptyBefore + 1 } : { page: url, on: today };
  const { price: _price, ages: _ages, days: _days, ...unread } = event;
  const { price: _priceQuote, ages: _agesQuote, days: _daysQuote, ...evidence } = event.evidence;
  // The venue the list left out, quoted from this page (#267), verifies the event: the list cited its date.
  const { runsUnsighted: _runsUnsighted, ...verified } = unread;
  return {
    ...(venue ? { ...verified, venue: venue.value, status: "active" as const, lastVerified: context.nowIso } : unread),
    ...(timed ? { start: start.value } : {}),
    ...(priced ? { price: priced.value } : {}),
    ...(aged ? { ages: aged.value } : {}),
    ...(days ? { days: days.value } : {}),
    ...(described ? { description } : {}),
    // A ticket page that could not be read leaves the read unrecorded, so the next run reads both again (#143).
    ...(followed !== "unread" ? { ownPageRead: read } : {}),
    evidence: {
      ...evidence,
      ...(timed ? { time: { page: url, quote: start.quote } } : {}),
      ...(priced ? { price: { page: priced.page, quote: priced.quote } } : {}),
      ...(aged ? { ages: { page: aged.page, quote: aged.quote } } : {}),
      ...(venue ? { venue: { page: url, quote: venue.quote } } : {}),
      ...(days ? { days: { page: days.page, quote: days.quote } } : {}),
    },
  };
}

/**
 * An event its own page says is cancelled or postponed (#340), with that page's words on its read: a cancelled one
 * expires, and a postponed one is unverified, hidden until its list gives a new date, since the date it was listed on is
 * off and only the list's page may give another (ADR 0009). Nothing else is taken from the page. The read stands while
 * the list gives the same date (staysCalledOff). Its change is stamped here, since the picks' pass runs after markChanged.
 */
function calledOff(event: Event, ownPageRead: NonNullable<Event["ownPageRead"]> & { notice: OwnPageNotice }, nowIso: string): Event {
  const read = { ...event, ownPageRead, lastChanged: nowIso };
  return ownPageRead.notice.says === "cancelled" ? expire(read, "cancelled") : { ...read, status: "unverified" };
}

/**
 * A run's ticket page, followed from its own page when that gives no weekdays and links a page of performances (#143),
 * fetched and read, one more call, for the days alone. It must be on the run's primary page's site, its own page's, or
 * a ticketing platform, and not the list itself, whose quotes are the list's (#196). It is fetched through the browser, waiting for the platform's selector, on a platform the
 * config lists as rendered by script (platformWaitFor), and the source's way otherwise. A page that could not be read
 * (a fetch or model failure, or the spend cap) is "unread", with a line saying why, so the caller does not record the
 * read and the next run follows the link again; a page read that gives no days, or none that hold, gives undefined.
 * Its fetch goes through the pass's hold on refusing hosts (hostGate, #344) when there is one: a host already held is
 * not asked, and one that refuses this page is held for the pages after it, either way "unread" with the gate's line
 * for the host in place of one here.
 */
async function readTicketPage(
  event: Event,
  url: string,
  route: FetchRoute,
  ports: Ports & { model: CappedModel },
  { config, today }: ExtractionContext,
  rules: string,
  line: OwnPagesReport,
  gate?: HostGate,
): Promise<(Quoted<Weekday[]> & { page: string }) | "unread" | undefined> {
  const note = (text: string) => line.problems.push(`"${event.title}": ${text}`);
  const unread = (text: string) => {
    note(`${text}; no days taken, read again next run`);
    return "unread" as const;
  };
  const { platformHosts, platformWaitFor } = config.discovery;
  if (!ownPageAllowed(url, event.primaryUrl, platformHosts)) {
    note(`${event.eventUrl} links its performances at ${url}, which is not on the venue's site or a ticketing platform; not followed`);
    return undefined;
  }
  // Days quoted from the primary page are the list's (fromList), so a link back to it is not a page of performances.
  if (samePage(url, event.primaryUrl)) {
    note(`${event.eventUrl} links its performances at ${url}, the list itself; not followed`);
    return undefined;
  }
  if (ports.model.exhausted()) return unread(`${url} not read: the spend cap was reached`);
  const waitFor = Object.entries(platformWaitFor).find(([host]) => onHost(url, [host]))?.[1];
  const [fetcher, options] = waitFor !== undefined ? [ports.browserFetcher, { waitFor }] : route;
  const fetched = gate ? await gate.fetch(url, event.title, [fetcher, options]) : await fetchReadable(url, fetcher, options);
  if (fetched === "held") return "unread";
  if (!("page" in fetched)) return gate && refusedByHost(fetched) ? "unread" : unread(fetched.problem);
  const reading = readPage(fetched.page, config);
  let reply: Awaited<ReturnType<ModelPort["complete"]>>;
  try {
    reply = await ports.model.complete(buildOwnPageRequest(event, fetched.page, reading, rules, config, today, "ticket"));
  } catch (error) {
    return unread(`${url} not read: ${error instanceof SpendCapReached ? "the spend cap was reached" : modelFailed(error)}`);
  }
  const outcome = readTicketPageReply(reply.value, reading);
  if (outcome.kind === "unreadable") return unread(`the reply for ${url} was not in the expected shape`);
  for (const text of outcome.problems) note(`${url} ${text}`);
  return outcome.days === undefined ? undefined : { ...outcome.days, page: url };
}

/** What the two lanes leave for re-verification: which events they sighted, which the hold released this run, and which pages they tried. */
interface LaneOutcome {
  touched: Set<string>;
  /** Events released from the hold for promotion this run (ADR 0012): read from their page whether or not they were ever verified. */
  released: Set<string>;
  attempts: PageAttempts;
}

/** The pages a lane tried this run and how each attempt ended, all as page keys (pageKey), so two spellings of one URL are one page. */
interface PageAttempts {
  /**
   * Every URL requested or redirected to that said something about its page; never one the spend cap kept
   * from being requested, nor a lead that led to an index page. A registry calendar that redirected to an
   * index page is here and in outages too: re-verification checks outages first (#111).
   */
  tried: Set<string>;
  /** URLs that could not be loaded, or whose redirects ended on an index page (a discovery lead, or a registry calendar, #111): an outage, not a reading. */
  outages: Set<string>;
  /** URLs that are gone (404, 410) or that robots.txt disallows: a strike for every event citing them. */
  gone: Set<string>;
  /** Pages that came back but were not read, or not in full: an unreadable reply, the spend cap, or a candidate dropped over its cap. */
  unread: Set<string>;
  /** What each page whose reply was read listed: how many candidates, and the latest start among them (#78). */
  yields: Map<string, PageYield>;
}

function noAttempts(): PageAttempts {
  return { tried: new Set(), outages: new Set(), gone: new Set(), unread: new Set(), yields: new Map() };
}

function combineAttempts(...all: PageAttempts[]): PageAttempts {
  return {
    tried: new Set(all.flatMap((a) => [...a.tried])),
    outages: new Set(all.flatMap((a) => [...a.outages])),
    gone: new Set(all.flatMap((a) => [...a.gone])),
    unread: new Set(all.flatMap((a) => [...a.unread])),
    yields: new Map(all.flatMap((a) => [...a.yields])),
  };
}

/**
 * The fetcher a registry source's pages go through, and what it is told: the browser for a source
 * the registry gives `fetch: browser` (listings rendered by script, or a site that answers the plain
 * fetcher 406 and Chromium 200, #58), the plain fetcher otherwise.
 */
function fetcherFor(source: Source, ports: Ports): FetchRoute {
  if (source.fetch !== "browser") return plainly(ports);
  return [ports.browserFetcher, browserOptions(source, source.waitFor)];
}

/** What the browser is told for one of a source's pages: the selector to wait for, if any, and whether to read shadow DOM. Undefined when there is nothing to tell it. */
function browserOptions(source: Source, waitFor: string | undefined): FetchOptions | undefined {
  if (waitFor === undefined && !source.shadowDom) return undefined;
  return { ...(waitFor !== undefined ? { waitFor } : {}), ...(source.shadowDom ? { shadowDom: true } : {}) };
}

/**
 * The fetcher an event's own page goes through: its source's, but a browser waits for the source's
 * `eventPageWaitFor`, else for the network to go quiet, never for the list's `waitFor`, which an own
 * page does not render (#153).
 */
function ownPageFetcherFor(source: Source, ports: Ports): FetchRoute {
  if (source.fetch !== "browser") return plainly(ports);
  return [ports.browserFetcher, browserOptions(source, source.eventPageWaitFor)];
}

/**
 * The fetcher a page discovery found on an active source's host goes through for re-verification (#287):
 * the source's, waiting for the list's `waitFor` only on one of the source's listing pages (its URLs, or
 * the `listedAt` they make one listing at); any other page there renders no listing, so it waits as an
 * own page does (ownPageFetcherFor), never for a selector it will not show.
 */
function discoveredPageFetcherFor(source: Source, url: string, ports: Ports): FetchRoute {
  const listing = [...source.urls, ...(source.listedAt ? [source.listedAt] : [])].some((u) => samePage(u, url));
  return listing ? fetcherFor(source, ports) : ownPageFetcherFor(source, ports);
}

type FetchRoute = [fetcher: FetchPort, options?: FetchOptions];

const plainly = (ports: Ports): FetchRoute => [ports.fetcher];

/** HTTP statuses that say a page is gone, which is a reading of it; any other failure is an outage. */
const GONE_STATUSES = new Set([404, 410]);

/**
 * A page not fetched; one robots.txt disallowed on a redirect's hop carries that hop's URL, the fetch result's `finalUrl`,
 * as `refusedAt` (#288). An outage that was a bot challenge answered in place of the page is `challenged` (#344), which
 * only the own-page pass's hold on its host looks at: everywhere else it is the outage it is.
 */
type NotFetched = { problem: string; failure: "outage" | "gone" | "disallowed"; refusedAt?: string; challenged?: true };
type Fetched = { page: FetchResult } | NotFetched;

/**
 * A page fetched and, when it came back readable, read once (fetchAndRead): the fetch's failure, the page left
 * unread, its reading, or the model's error. A stage reading pages together (#252) gets these back from the pool
 * and takes them up in its own order.
 */
type PageRead =
  | ({ kind: "not-fetched" } & NotFetched)
  | { kind: "left"; page: FetchResult }
  | { kind: "read"; page: FetchResult; read: Awaited<ReturnType<typeof extractPage>> }
  | { kind: "failed"; page: FetchResult; error: unknown };

/**
 * A page fetched by the route given and read once its turn comes (see inOrder), unless `leave` says to leave it
 * unread. A model call that throws, the spend cap's refusal included, is the read's failure, for the caller to judge.
 */
async function fetchAndRead(
  url: string,
  route: FetchRoute,
  origin: PageOrigin,
  stage: ExtractionStage,
  model: ModelPort,
  context: ExtractionContext,
  turn: Turn,
  leave: (page: FetchResult) => boolean = () => false,
): Promise<PageRead> {
  const fetched = await fetchReadable(url, ...route);
  if (!("page" in fetched)) return { kind: "not-fetched", ...fetched };
  const { page } = fetched;
  if (leave(page)) return { kind: "left", page };
  try {
    return { kind: "read", page, read: await turn(() => extractPage(page, origin, model, context, stage)) };
  } catch (error) {
    return { kind: "failed", page, error };
  }
}

/**
 * A page that came back readable, or the problem with it and what kind of failure it was: an
 * outage (it could not be loaded: a thrown network error, which includes a robots.txt that could
 * not be reached, or a failing status, or a bot challenge answered in its place, whatever the status, #344), gone
 * (404, 410), or disallowed by robots.txt, at the URL asked or at a redirect's hop (refusedAt). A challenge is never
 * a page: read as one it lists nothing and says nothing, which would strike a list's events and count an own page empty.
 */
async function fetchReadable(url: string, fetcher: FetchPort, options?: FetchOptions): Promise<Fetched> {
  try {
    const page = await fetcher.fetch(url, options);
    if (!page.robotsAllowed) return robotsRefusal(url, page.finalUrl);
    if (page.challenge !== undefined) return { problem: `${url}: answered with ${page.challenge}'s bot challenge, not the page`, failure: "outage", challenged: true };
    if (page.status >= 200 && page.status < 300) return { page };
    return { problem: `${url}: HTTP ${page.status}`, failure: GONE_STATUSES.has(page.status) ? "gone" : "outage" };
  } catch (error) {
    return { problem: `${url}: ${errorMessage(error)}`, failure: "outage" };
  }
}

/**
 * A page robots.txt disallowed. A refusal on a redirect's hop (`at`, the fetch result's `finalUrl`) names the hop,
 * and the host whose robots.txt refused it when that is another, since the host asked may answer 200 another day
 * (Kauffman's ticket host sends to queue-it only while its waiting room is up, #288).
 */
function robotsRefusal(url: string, at: string): NotFetched {
  if (at === url) return { problem: `robots.txt disallows ${url}`, failure: "disallowed" };
  const host = hostOf(at);
  const of = host !== undefined && host !== hostOf(url) ? ` of ${host}` : "";
  return { problem: `robots.txt${of} disallows ${at}, where ${url} redirects`, failure: "disallowed", refusedAt: at };
}

/** What the discovery lane found, and what it leaves for merging, re-verification, and the report. */
interface DiscoveryLaneOutcome {
  sightings: Sighting[];
  /** The primary pages the lane tried; never an index page. */
  attempts: PageAttempts;
  /** Host to an example page, for every host whose page yielded a verified sighting this run, held for promotion or not. */
  hosts: Map<string, string>;
  /** Host already suggested for promotion to the first lead on it the lane left unfetched this run (#255). */
  skippedHosts: Map<string, string>;
  report: RunReport["discovery"];
  tally: CandidateTally;
  pagesNotExtracted: number;
  queriesNotSearched: number;
  leadsNotFollowed: number;
}

/**
 * The discovery lane: each query goes through the search port and each result is a lead. A lead
 * to an index page is fetched only to read its outbound links, which are followed as leads
 * in turn; its text never reaches extraction. Any other lead is a primary page, fetched (robots.txt
 * and all, as the fetcher always does) and extracted under the same cite-or-drop rules as the
 * registry lane, with the query as the lead of what it finds. A URL is followed once a run, and
 * not at all when the registry lane already tried it, nor when its host is an excluded registry
 * source's (ADR 0012): a person took that host out of the run, whichever lane reaches it, and the
 * report counts the leads by source. Nor is a lead on a host already suggested for promotion (#255):
 * promotion would read its pages anyway, so the report only counts them. Once the spend cap is reached, searches and leads still to go
 * are skipped and counted, so nothing is fetched that could not be read. What the lane finds on a host
 * no one admitted is held for promotion after merging (holdForPromotion), not here.
 */
async function discover(
  ports: Ports & { model: CappedModel },
  context: ExtractionContext,
  registry: Registry,
  registryTried: Set<string>,
  suggested: readonly string[],
): Promise<DiscoveryLaneOutcome> {
  const { config } = context;
  const outcome: DiscoveryLaneOutcome = {
    sightings: [],
    attempts: noAttempts(),
    hosts: new Map(),
    skippedHosts: new Map(),
    report: { enabled: config.discovery.enabled, queries: 0, aggregatorPages: 0, pagesExtracted: 0, problems: [], leadsOnExcludedSources: [], leadsOnSuggestedHosts: 0 },
    tally: noTally(),
    pagesNotExtracted: 0,
    queriesNotSearched: 0,
    leadsNotFollowed: 0,
  };
  const { report, attempts } = outcome;
  /** Pages followed this run, as page keys. */
  const followed = new Set<string>();

  /** Whether a lead is on an excluded source's host, before its fetch or where its redirects ended; counted for the report by source. */
  const onExcludedHost = (url: string): boolean => {
    const excluded = excludedSourceOnHost(url, registry);
    if (!excluded) return false;
    const line = report.leadsOnExcludedSources.find((l) => l.source === excluded.name);
    if (line) line.leads++;
    else report.leadsOnExcludedSources.push({ source: excluded.name, reason: excluded.reason, leads: 1 });
    return true;
  };

  /** Whether a lead is on a host already suggested for promotion; counted for the report, with the host's first such lead. */
  const onSuggestedHost = (url: string): boolean => {
    const host = suggested.find((h) => onHost(url, [h]));
    if (host === undefined) return false;
    report.leadsOnSuggestedHosts++;
    if (!outcome.skippedHosts.has(host)) outcome.skippedHosts.set(host, url);
    return true;
  };

  /** Whether a lead is to be fetched: not when already followed this run, on an excluded or already suggested host, or once the cap is reached. */
  const toFollow = (url: string): boolean => {
    if (followed.has(pageKey(url)) || registryTried.has(pageKey(url))) return false;
    followed.add(pageKey(url));
    if (onExcludedHost(url) || onSuggestedHost(url)) return false;
    if (ports.model.exhausted()) {
      outcome.leadsNotFollowed++;
      return false;
    }
    return true;
  };

  /** A lead whose fetch failed: an outage or a page gone, and the problem said. */
  const notFetched = (url: string, { failure, problem }: NotFetched) => {
    if (failure === "outage") attempts.outages.add(pageKey(url));
    else attempts.gone.add(pageKey(url));
    report.problems.push(problem);
  };

  /** An aggregator's page fetched for its outbound links, each a lead; none when it is not followed or could not be fetched. */
  const linksOn = async (url: string): Promise<string[]> => {
    if (!toFollow(url)) return [];
    const fetched = await fetchReadable(url, ports.fetcher);
    if (!("page" in fetched)) {
      notFetched(url, fetched);
      return [];
    }
    report.aggregatorPages++;
    return outboundLinks(fetched.page, config);
  };

  /**
   * A lead's page fetched and, unless its redirects end on an index page or an excluded host, read once its turn
   * comes; nothing when it is not followed. What it did is taken up afterwards, in lead order (takeUp).
   */
  const readLead = async (url: string, query: string, turn: Turn): Promise<PageRead | undefined> => {
    if (!toFollow(url)) return undefined;
    const leave = (page: FetchResult) =>
      isIndexPage(page.finalUrl, config) || excludedSourceOnHost(page.finalUrl, registry) !== undefined || onHost(page.finalUrl, suggested);
    return fetchAndRead(url, plainly(ports), { lane: "discovery", query }, "discovery", ports.model, context, turn, leave);
  };

  /**
   * A lead's page taken up as a primary page. A lead counts as tried only once its fetch has said
   * something about the page: it loaded, or it is gone. One the cap skipped is no reading, so
   * re-verification is left to judge it, and one that could not be loaded is an outage. One whose
   * redirects end on an index page cannot be read as a primary page either; it is an outage too, so
   * the events citing it are held up to the outage limit rather than struck.
   */
  const takeUp = (url: string, done: PageRead | undefined) => {
    if (!done) return;
    if (done.kind === "not-fetched") {
      notFetched(url, done);
      if (done.failure !== "outage") attempts.tried.add(pageKey(url));
      return;
    }
    const { page } = done;
    if (done.kind === "left") {
      attempts.outages.add(pageKey(url));
      if (isIndexPage(page.finalUrl, config)) report.problems.push(`${url} led to an index page and was not extracted`);
      // A lead whose redirects end on an excluded host is not read either (ADR 0012); like one that could not be read, it says nothing about its events.
      // Nor one whose redirects end on a host already suggested (#255), which is counted with the leads skipped there.
      else if (!onExcludedHost(page.finalUrl)) onSuggestedHost(page.finalUrl);
      return;
    }
    const pageUrls = [url, page.finalUrl].map(pageKey);
    for (const u of pageUrls) attempts.tried.add(u);
    if (done.kind === "failed") {
      for (const u of pageUrls) attempts.unread.add(u);
      if (done.error instanceof SpendCapReached) outcome.pagesNotExtracted++;
      else report.problems.push(`${url} not extracted: ${modelFailed(done.error)}`);
      return;
    }
    const { read } = done;
    report.pagesExtracted++;
    addTally(outcome.tally, read.tally);
    report.problems.push(...read.problems);
    if (!readInFull(read)) for (const u of pageUrls) attempts.unread.add(u);
    if (!read.sightings) return;
    for (const u of pageUrls) attempts.yields.set(u, yieldOf(read.sightings, read.tally, read.afterHorizon));
    outcome.sightings.push(...read.sightings);
    const host = hostOf(page.finalUrl);
    if (host && !outcome.hosts.has(host) && read.sightings.some((s) => s.event.status === "active")) outcome.hosts.set(host, normalizeUrl(page.finalUrl, url));
  };

  const queries = config.discovery.enabled ? discoveryQueries(config, context.today) : [];
  for (const [i, query] of queries.entries()) {
    if (ports.model.exhausted()) {
      outcome.queriesNotSearched++;
      continue;
    }
    let results: Awaited<ReturnType<Ports["search"]["search"]>>;
    try {
      results = await ports.search.search(query);
    } catch (error) {
      // A spent quota fails every query the same way: say so once and make no more.
      if (error instanceof SearchQuotaExhausted) {
        report.problems.push(`search quota exhausted (${errorMessage(error)}); ${plural(queries.length - i - 1, "search", "searches")} not made`);
        break;
      }
      report.problems.push(`search "${query}" failed: ${errorMessage(error)}`);
      continue;
    }
    report.queries++;
    // The query's leads are read several at once (#252) and taken up in order, so the lane's sightings and report do not
    // depend on which page came back first. The leads before an aggregator are read before it is fetched, as one at a
    // time would, so the cap they reach keeps it from being fetched; its links then join the leads after it.
    let leads: string[] = [];
    const readLeads = async () => {
      const done = await inOrder(leads, config.concurrency, (url, turn) => readLead(url, query, turn));
      for (const [i, url] of leads.entries()) takeUp(url, done[i]);
      leads = [];
    };
    for (const result of results.slice(0, config.discovery.resultsPerQuery)) {
      const url = normalizeUrl(result.url, "");
      if (!isLead(url, config)) continue;
      if (isIndexPage(url, config)) {
        await readLeads();
        leads.push(...(await linksOn(url)));
      } else leads.push(url);
    }
    await readLeads();
  }
  return outcome;
}

/**
 * Where an event's page is read as coming from: its lead's discovery search, or its registry
 * source; a source since removed from the registry has the event's own kind and neighborhood
 * standing in, so the extraction request has the same shape.
 */
function originFor(event: Event, url: string, registry: Registry): PageOrigin {
  const lead = event.lead;
  if (lead.lane === "discovery") return { lane: "discovery", query: lead.query };
  const registered = registry.sources.find((s) => s.name === lead.source);
  return {
    lane: "registry",
    source: registered ?? { name: lead.source, urls: [url], kind: event.kind, neighborhood: event.neighborhood, status: "active" },
  };
}

/**
 * Every event not expired at a venue the venue table places (#150, #258), by its display name (see venueAndRoom),
 * placed in the row's neighborhood, whatever its page said or was stored; never the catch-all, so it carries no
 * unplaced mark. For the report, each venue that moved an event, and how many. An expired event is left as it is: a
 * reading that revives it is placed again then.
 */
function placeMappedVenues(events: Event[], list: string[], config: RunConfig, venues: readonly VenueRow[]) {
  const mapped = new Map(Object.entries(venueNeighborhoods(venues)).map(([venue, n]) => [normalizeName(venue), { venue, neighborhood: placeStored(n, list, config) }]));
  const report: RunReport["venueNeighborhoods"] = [];
  const placed = events.map((event) => {
    if (event.status === "expired" || event.venue === undefined) return event;
    const entry = mapped.get(normalizeName(venueAndRoom(event.venue, config.venueAliases).venue));
    if (entry === undefined || entry.neighborhood === event.neighborhood) return event;
    const line = report.find((r) => r.venue === entry.venue);
    if (line) line.events++;
    else report.push({ venue: entry.venue, placed: entry.neighborhood, events: 1 });
    const { unplaced: _, ...rest } = event;
    return { ...rest, neighborhood: entry.neighborhood };
  });
  return { events: placed, report };
}

/**
 * The venues with active events and no venue table row (#258), most events first, by display name (see venueAndRoom):
 * where the table should grow, since a row gives the venue's page an address and can place its events.
 */
function venuesWithoutRow(events: Event[], venues: readonly VenueRow[], config: RunConfig): RunReport["venuesWithoutRow"] {
  const rows = new Set(venues.map((r) => normalizeName(r.name)));
  // Keyed as the table is, so two spellings of one unaliased venue are one line, under the spelling seen first.
  const counts = new Map<string, { venue: string; events: number }>();
  for (const event of events) {
    if (event.status !== "active" || event.venue === undefined) continue;
    const { venue } = venueAndRoom(event.venue, config.venueAliases);
    const key = normalizeName(venue);
    if (rows.has(key)) continue;
    const line = counts.get(key);
    if (line) line.events++;
    else counts.set(key, { venue, events: 1 });
  }
  return [...counts.values()].sort((a, b) => b.events - a.events || a.venue.localeCompare(b.venue));
}

/**
 * Every event not expired whose stored neighborhood is off the list, placed again (see placeStored),
 * and for the report, each stored value, where it went, and how many events. A config that renames or
 * regroups neighborhoods would otherwise leave the old names on every event no page re-reads,
 * unnoticed. One in the catch-all not marked unplaced, placed there before #104 or by this, is marked with
 * no proposal, so the next report knows this one counted it (#104). An expired event is left as it is: a
 * reading that revives it places it from its page.
 */
function placeOffList(events: Event[], list: string[], config: RunConfig, registry: Registry) {
  const report: RunReport["offListNeighborhoods"] = [];
  const placed = events.map((event) => {
    if (event.status === "expired") return event;
    const { lead } = event;
    const source = lead.lane === "registry" ? registry.sources.find((s) => s.name === lead.source) : undefined;
    const neighborhood = placeStored(event.neighborhood, list, config, source?.neighborhood);
    const mark = neighborhood === ELSEWHERE_IN_THE_METRO && event.unplaced === undefined ? { unplaced: {} } : {};
    if (neighborhood === event.neighborhood) return { ...event, ...mark };
    const line = report.find((r) => r.stored === event.neighborhood && r.placed === neighborhood);
    if (line) line.events++;
    else report.push({ stored: event.neighborhood, placed: neighborhood, events: 1 });
    return { ...event, neighborhood, ...mark };
  });
  return { events: placed, report };
}

/**
 * Curation: every event due for it (active, not recurring, new or changed since last judged) goes
 * to the curation model in batches with the curation prompt. A judgment is applied to the event it
 * names; an event the reply does not name, or names with a flag but no why-line or one past the
 * cap, is left unjudged
 * and comes up again next run (the second losing any flag it had, since a flag with no why-line is no flag), and a judgment naming no event in the batch is reported. A reply that cannot be read, or a call that throws, leaves its whole batch unjudged. Once
 * the spend cap is reached, events still to judge are not sent and are counted as not curated.
 */
/**
 * The order events go to curation in: by kind, then date, an undated event last in its kind, then id (ADR 0014). A
 * batch's neighbours are then comparable, so a batch of mixed kinds does not move the model's threshold; the
 * comparison command forms its batches the same way, so what it measures is what the run does.
 */
export function byKindThenDate(a: Event, b: Event): number {
  return a.kind.localeCompare(b.kind) || (a.start ?? "￿").localeCompare(b.start ?? "￿") || a.id.localeCompare(b.id);
}

async function curate(events: Event[], model: CappedModel, context: CurationContext, nowIso: string) {
  const judgedWith = promptHash(context.curationPrompt);
  const due = events.filter((e) => needsCuration(e, judgedWith)).sort(byKindThenDate);
  const judged = new Map<string, Event>();
  const unjudgedFlags = new Map<string, Event>();
  const report: Pick<RunReport["curation"], "calls" | "judged" | "flagged" | "close" | "rejudgedForPrompt" | "problems"> = { calls: 0, judged: 0, flagged: 0, close: 0, rejudgedForPrompt: 0, problems: [] };
  let notCurated = 0;

  for (let i = 0; i < due.length; i += CURATION_BATCH_SIZE) {
    const batch = due.slice(i, i + CURATION_BATCH_SIZE);
    if (model.exhausted()) {
      notCurated += batch.length;
      continue;
    }
    // A call that throws was still made.
    report.calls++;
    let reply: Awaited<ReturnType<CappedModel["complete"]>>;
    try {
      reply = await model.complete(buildCurationRequest(batch, context));
    } catch (error) {
      if (error instanceof SpendCapReached) throw error;
      report.problems.push(`a curation call was not read: ${modelFailed(error)}; ${batch.length} event(s) left unjudged`);
      continue;
    }
    const parsed = curationReplySchema.safeParse(reply.value);
    if (!parsed.success) {
      report.problems.push(`a curation reply was not in the expected shape; ${batch.length} event(s) left unjudged`);
      continue;
    }
    const answered = new Set<string>();
    let unknown = 0;
    for (const judgment of parsed.data.judgments) {
      const event = batch.find((e) => e.id === judgment.id);
      if (!event) {
        unknown++;
        continue;
      }
      if (answered.has(event.id)) continue;
      answered.add(event.id);
      const problem = judgmentProblem(judgment);
      if (problem !== undefined) {
        report.problems.push(`"${event.title}" was ${problem} and was left unjudged`);
        if (judgment.verdict === "pick") unjudgedFlags.set(event.id, unflagged(event));
        continue;
      }
      if (whyLineOverCap(judgment)) {
        report.problems.push(`"${event.title}" was ${judgment.verdict === "pick" ? "picked with a why-line" : "a close call with a note"} past the ${WHY_LINE_CAP}-character cap and was left unjudged`);
        continue;
      }
      judged.set(event.id, applyJudgment(event, judgment, nowIso, judgedWith));
      // Due only because another prompt judged it, or none recorded one (#256).
      if (!changedSinceJudged(event)) report.rejudgedForPrompt++;
    }
    if (unknown > 0) report.problems.push(`${unknown} judgment(s) named no event in the batch and were ignored`);
    const unanswered = batch.length - answered.size;
    if (unanswered > 0) report.problems.push(`${unanswered} event(s) in a batch were not answered and were left unjudged`);
  }

  report.judged = judged.size;
  report.flagged = [...judged.values()].filter((e) => e.dontMiss).length;
  report.close = [...judged.values()].filter((e) => e.closeCall).length;
  return { events: events.map((e) => judged.get(e.id) ?? unjudgedFlags.get(e.id) ?? e), report, notCurated };
}

/** How many events became expired this run, by reason. */
function countExpired(previous: Event[], events: Event[]): Record<ExpiryReason, number> {
  const wasExpired = new Set(previous.filter((e) => e.status === "expired").map((e) => e.id));
  const counts = Object.fromEntries(EXPIRY_REASONS.map((reason) => [reason, 0])) as Record<ExpiryReason, number>;
  for (const e of events) if (e.status === "expired" && e.expiryReason && !wasExpired.has(e.id)) counts[e.expiryReason]++;
  return counts;
}

/**
 * The run report's unmappable neighborhoods (#104): every record not expired that ends the run in the
 * catch-all, read from the records rather than this run's readings, since a reading in the catch-all
 * may not be the one that stands. Each is marked listed before when it began the run in the catch-all,
 * not expired, marked unplaced with the same proposal: a run since #104 wrote it so, and that run's
 * report listed it, or counted it when it had no venue. It is counted now but not listed again.
 */
function unmappableNeighborhoods(previous: Event[], events: Event[]): RunReport["unmappableNeighborhoods"] {
  const inCatchAll = (e: Event) => e.status !== "expired" && e.neighborhood === ELSEWHERE_IN_THE_METRO;
  const proposedBefore = new Map(previous.filter((e) => inCatchAll(e) && e.unplaced !== undefined).map((e) => [e.id, e.unplaced!.proposed]));
  return events.filter(inCatchAll).map((e) => {
    const proposed = e.unplaced?.proposed;
    return {
      eventId: e.id,
      eventTitle: e.title,
      ...(e.venue !== undefined ? { venue: e.venue } : {}),
      ...(proposed !== undefined ? { proposed } : {}),
      // A record marked with no proposal maps to undefined, so has() tells it from one not marked or not there.
      listedBefore: proposedBefore.has(e.id) && proposedBefore.get(e.id) === proposed,
    };
  });
}
