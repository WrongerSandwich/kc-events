import { describe, expect, it } from "vitest";
import { parseRunReport, renderReportMarkdown, type RunReport } from "../src/report.js";

/** A report with every section holding something, so the snapshot pins each one's wording. */
const full: RunReport = {
  runDate: "2026-10-16",
  mode: "weekly",
  startedAt: "2026-10-16T22:15:00-05:00",
  finishedAt: "2026-10-16T22:41:07-05:00",
  horizonWeeks: 8,
  counts: {
    found: 120,
    new: 9,
    updated: 80,
    reverified: 31,
    heldUnverified: 4,
    heldThroughOutage: 3,
    heldSourceExcluded: 2,
    beyondHorizonUnstruck: 1,
    beyondListingUnstruck: 1,
    unverifiedByOutageLimit: 1,
    unverifiedByUncitableReading: 1,
    keptOnStoredCitation: 1,
    keptOpening: 1,
    venuelessAmbiguous: 1,
    heldForPromotion: 5,
    releasedForPromotion: 2,
    outsideGeography: 6,
    optedOut: 2,
    skippedPromotion: 2,
    skippedNotPublic: 1,
    overCap: 1,
    unusableDates: 1,
    quoteNotOnPage: 2,
    ownPageCorrected: 1,
    ownPageDropped: 0,
    expired: { past: 12, "two-strike": 3, cancelled: 1, "index-page": 1, duplicate: 2, promotion: 1, "not-public": 1, stale: 1, "outside-geography": 0, "opted-out": 0 },
    archived: 7,
  },
  spend: {
    totalUsd: 5.01234,
    capUsd: 5,
    capHit: true,
    shortfall: { pagesNotExtracted: 2, eventsNotReverified: 1, queriesNotSearched: 3, leadsNotFollowed: 1, eventsNotCurated: 4, ownPagesNotRead: 0 },
    modelCalls: [
      { model: "test/extraction", stage: "extraction", ms: 40_000, servedBy: { model: "test/extraction", provider: "Test", generationId: "gen-1" }, costUsd: 0.01 },
      { model: "test/extraction", stage: "extraction", ms: 50_000, costUsd: 0.0234 },
      { model: "test/extraction", stage: "own-page", ms: 12_000, costUsd: 0.002 },
      { model: "test/curation", stage: "curation", ms: 180_000, error: "timed out" },
    ],
  },
  discovery: {
    enabled: true,
    queries: 10,
    aggregatorPages: 1,
    pagesExtracted: 4,
    problems: ["https://lead.test/a: HTTP 403"],
    leadsOnExcludedSources: [{ source: "Old Hall", reason: "closed for good", leads: 2 }],
    leadsOnSuggestedHosts: 0,
  },
  reverification: { pagesRead: 3, problems: ["https://venue.test/calendar: the model call threw"] },
  curation: {
    calls: 2,
    judged: 14,
    flagged: 1,
    close: 2,
    rejudgedForPrompt: 3,
    problems: ["evt_1: flagged with no why-line"],
    datedWhyLines: [{ id: "evt_2", title: "Big Blue Pink", primaryUrl: "https://museum.test/big-blue-pink", whyLine: "A retrospective that closes December 13." }],
    picks: [
      {
        id: "evt_3",
        title: "Stewart Copeland",
        venue: "The Granada",
        kind: "music",
        start: "2026-11-07T19:30:00-06:00",
        primaryUrl: "https://thegranada.test/events",
        reason: "rare",
        whyLine: "The Police's drummer on a one-night stop.",
        marks: ["new", "hand"],
      },
      {
        id: "evt_5",
        title: "Electric Poe",
        venue: "Union Cemetery",
        kind: "theater/dance",
        start: "2026-10-14",
        end: "2026-11-01",
        primaryUrl: "https://thecoterie.test/season",
        reason: "unusual",
        whyLine: "Poe staged outdoors before a cemetery's holding vault.",
        marks: [],
      },
    ],
    closeCalls: [
      {
        id: "evt_4",
        title: "Twin Peaks: Conversation with the Stars",
        venue: "Kauffman Center",
        kind: "talks/readings",
        start: "2026-11-15T19:00:00-06:00",
        primaryUrl: "https://kauffman.test/events",
        closeNote: "Nearly rare, but the page says nothing of who appears.",
      },
    ],
    moved: [
      { id: "evt_4", title: "Twin Peaks: Conversation with the Stars", primaryUrl: "https://kauffman.test/events", from: "pick", to: "close", cause: "re-judged under a new prompt" },
      { id: "evt_3", title: "Stewart Copeland", primaryUrl: "https://thegranada.test/events", from: "no", to: "pick", cause: "hand pick" },
    ],
    byKind: [
      { name: "music", count: 1 },
      { name: "theater/dance", count: 1 },
    ],
    byReason: [
      { name: "rare", count: 1 },
      { name: "unusual", count: 1 },
    ],
    handPicks: { applied: 1, stale: [{ id: "evt_x", title: "Electric Poe", note: "no such event" }], changed: [{ id: "evt_3", title: "Stewart Copeland" }] },
  },
  sources: [
    { name: "Knuckleheads", result: "fetched", extracted: 12 },
    { name: "Pipe | Hall", result: "failed", extracted: 0, detail: "HTTP 503 | retry later\n  then gave up" },
    { name: "Blocked Place", result: "blocked", extracted: 0, detail: "robots.txt disallows the page" },
  ],
  ownPages: [
    {
      source: "Upcoming events",
      read: 3,
      timed: 2,
      priced: 0,
      aged: 0,
      dayed: 0,
      described: 0,
      kept: 0,
      reread: 0,
      neared: 0,
      left: 5,
      dateDisagreements: 1,
      failed: 0,
      problems: ["\"Show\": https://lied.test/event/show gives 2026-10-13, the list 2026-10-12; nothing taken"],
    },
    { source: "Picks", read: 2, timed: 0, priced: 2, aged: 1, dayed: 1, described: 1, kept: 4, reread: 0, neared: 0, left: 0, dateDisagreements: 0, failed: 0, problems: [] },
  ],
  failingSources: ["Pipe | Hall"],
  quietSources: [{ source: "Public Library", records: 12, lastVerified: "2026-09-28" }, { source: "Brew Fest", records: 1 }, { source: "Choir", records: 5, lastVerified: "2026-09-28", listsLater: true }],
  offListNeighborhoods: [{ stored: "Downtown East", placed: "Crossroads", events: 2 }],
  venueNeighborhoods: [{ venue: "Bruce R. Watkins Cultural Heritage Center", placed: "Swope Park", events: 2 }],
  venuesWithoutRow: [
    { venue: "Central Resource Library", events: 19 },
    { venue: "1900 Building", events: 1 },
  ],
  unmappableNeighborhoods: [
    { eventId: "evt_1", eventTitle: "Barn Dance", venue: "Red Barn", proposed: "Kearney", listedBefore: false },
    { eventId: "evt_2", eventTitle: "Pop-up", listedBefore: false },
    { eventId: "evt_3", eventTitle: "Corn Maze", venue: "Some Farm", proposed: "Louisburg", listedBefore: true },
  ],
  promotionSuggestions: [{ host: "promoter.test", runsSeen: 2, exampleUrl: "https://promoter.test/show", heldEvents: 3 }],
  heldForPromotion: [{ host: "promoter.test", events: 3 }],
  releasedForPromotion: [{ host: "newvenue.test", events: 2 }],
  outageLimited: [{ title: "Quiet Show", primaryUrl: "https://down.test/calendar" }],
  uncitableReadings: [{ title: "Wobble Night", primaryUrl: "https://venue.test/calendar" }],
  keptOnStoredCitation: [{ title: "Steady Night", primaryUrl: "https://venue.test/calendar", failedQuote: 'quoted "Fri · Buy Tickets" for its date' }],
  keptOpening: [{ title: "The Nutcracker", id: "evt_85c33d2453a6", primaryUrl: "https://venue.test/calendar", storedStart: "2026-11-28", readStart: "2026-12-03" }],
  cancellationsFromElsewhere: [{ title: "Big Show", primaryUrl: "https://venue.test/calendar", reportedBy: "https://blog.test/news" }],
  calledOffOnOwnPage: [
    { title: "Winter Gala", id: "evt_00000000000a", primaryUrl: "https://venue.test/calendar", says: "cancelled", page: "https://venue.test/gala", quote: "This event has been cancelled", on: "2026-10-16" },
    { title: "Late Set", id: "evt_00000000000b", primaryUrl: "https://venue.test/calendar", says: "postponed", page: "https://venue.test/late", quote: "POSTPONED", on: "2026-09-25" },
  ],
  skippedAsExpired: [{ title: "Speed Dating", primaryUrl: "https://venue.test/calendar", reason: "promotion" }],
  identityChurn: [{ title: "Big Show: Encore", primaryUrl: "https://venue.test/calendar", was: { title: "Big Show", primaryUrl: "https://venue.test/old" } }],
  kindChanges: [{ title: "Late Laughs", primaryUrl: "https://venue.test/calendar", was: "other", now: "comedy" }],
  likelyDuplicates: [
    {
      a: { id: "evt_000000000001", title: "GloWild", primaryUrl: "https://zoo.test/events", firstDay: "2026-10-01", end: "2026-12-27" },
      b: { id: "evt_000000000002", title: "GloWild", primaryUrl: "https://zoo.test/", firstDay: "2026-11-01", end: "2026-11-30" },
    },
    {
      a: { id: "evt_000000000003", title: "Open Studio", primaryUrl: "https://venue.test/calendar", firstDay: null, end: null },
      b: { id: "evt_000000000004", title: "Open Studio Night", primaryUrl: "https://venue.test/calendar", firstDay: null, end: null },
    },
  ],
};

describe("the run report", () => {
  it("renders every section, escaping a table cell's pipe and newline", () => {
    expect(renderReportMarkdown(full)).toMatchInlineSnapshot(`
      "# Run report 2026-10-16

      Started 2026-10-16T22:15:00-05:00, finished 2026-10-16T22:41:07-05:00. Horizon 8 weeks.

      ## Counts

      | Count | Value |
      | --- | ---: |
      | Found | 120 |
      | New | 9 |
      | Updated | 80 |
      | Re-verified | 31 |
      | Held unverified | 4 |
      | Held through an outage | 3 |
      | Held: lead source excluded | 2 |
      | Not struck: starts after the horizon | 1 |
      | Not struck: starts after the last date the page listed | 1 |
      | Unverified by outage limit | 1 |
      | Unverified by an uncitable re-reading | 1 |
      | Kept on its stored citation | 1 |
      | Kept its opening: a later start read for a run already on | 1 |
      | Not created: a venue-less sighting fitting more than one known event, none preferred | 1 |
      | Held for promotion | 5 |
      | Released for promotion | 2 |
      | Dropped: outside geography | 6 |
      | Dropped: venue asked not to be listed | 2 |
      | Skipped as promotion | 2 |
      | Skipped as not public | 1 |
      | Dropped: a field past its length cap | 1 |
      | Uncitable: a date or time that does not exist, or an end before the start | 1 |
      | Unverified: a quote not on its page | 2 |
      | Own page: the named link's text does not name the event | 1 corrected, 0 dropped |
      | Stored neighborhoods off the list, placed again | 2 |
      | Expired: past | 12 |
      | Expired: two-strike | 3 |
      | Expired: cancelled | 1 |
      | Expired: index-page | 1 |
      | Expired: duplicate | 2 |
      | Expired: promotion | 1 |
      | Expired: not-public | 1 |
      | Expired: stale | 1 |
      | Expired: outside-geography | 0 |
      | Expired: opted-out | 0 |
      | Archived: expired more than 8 weeks back | 7 |
      | Identity churn: title or primary page changed | 1 |

      ## Spend

      5.0123 USD of a 5 USD cap. **Cap hit: no model calls were made after it.** Shortfall: 2 pages not extracted, 1 event not re-verified, 3 discovery searches not made, 1 discovery lead not followed, 4 events not curated, 0 own pages not read; they stay as they were and are checked next run.

      | Stage | Calls | Failed | USD | Minutes |
      | --- | ---: | ---: | ---: | ---: |
      | extraction | 2 | 0 | 0.0334 | 1.5 |
      | own-page | 1 | 0 | 0.0020 | 0.2 |
      | curation | 1 | 1 | 0.0000 | 3.0 |

      Minutes add up each call's own time; calls made side by side overlap, so they can sum past the run's.

      ## Sources

      | Source | Result | Extracted | Detail |
      | --- | --- | ---: | --- |
      | Knuckleheads | fetched | 12 |  |
      | Pipe \\| Hall | failed | 0 | HTTP 503 \\| retry later then gave up |
      | Blocked Place | blocked | 0 | robots.txt disallows the page |

      ## Own pages

      - Upcoming events: 3 own pages read, 2 times, 0 prices, 0 age limits, 0 runs' days, 0 descriptions filled, 0 kept from an earlier read, 5 left for next run, 1 date disagreement, 0 failures
      - Upcoming events: "Show": https://lied.test/event/show gives 2026-10-13, the list 2026-10-12; nothing taken
      - Picks: 2 own pages read, 0 times, 2 prices, 1 age limit, 1 run's days, 1 description filled, 4 kept from an earlier read, 0 date disagreements, 0 failures

      ## Discovery

      10 searches, 1 index page read for links, 4 primary pages extracted.

      - 2 leads not followed: Old Hall is excluded (closed for good)

      - https://lead.test/a: HTTP 403

      ## Re-verification

      3 pages re-read.

      - https://venue.test/calendar: the model call threw

      ## Curation

      14 events judged in 2 calls, 1 picked, 2 close calls. 3 re-judged under a changed prompt.

      - evt_1: flagged with no why-line

      Why-lines that state their pick's end date, which the card already shows (still flagged):

      - evt_2 "Big Blue Pink": "A retrospective that closes December 13."

      ### Picks

      By kind: music 1, theater/dance 1. By reason: rare 1, unusual 1.

      - 2026-11-07 Stewart Copeland at The Granada [rare]: The Police's drummer on a one-night stop. (new, hand) \`evt_3\`
      - 2026-10-14–2026-11-01 Electric Poe at Union Cemetery [unusual]: Poe staged outdoors before a cemetery's holding vault. \`evt_5\`

      ### Close calls

      - 2026-11-15 Twin Peaks: Conversation with the Stars at Kauffman Center: Nearly rare, but the page says nothing of who appears. \`evt_4\`

      ### Moved this run

      - Twin Peaks: Conversation with the Stars: pick → close (re-judged under a new prompt) \`evt_4\`
      - Stewart Copeland: no → pick (hand pick) \`evt_3\`

      ### Hand picks

      1 entry applied.

      Stale entries, not applied:

      - evt_x "Electric Poe": no such event

      Hand-governed events whose facts changed this run:

      - evt_3 "Stewart Copeland"

      ## Failing sources

      - Pipe | Hall

      ## Sources gone quiet

      Read this run and giving no event, though events found on them in the last weeks are still in the dataset. A season may be over, or the calendar may have moved or changed: open the page and look. One whose page lists events after the horizon is only between seasons.

      - Public Library: 12 earlier records, the last seen 2026-09-28
      - Brew Fest: 1 earlier record
      - Choir: 5 earlier records, the last seen 2026-09-28; its page lists events after the horizon

      ## Unmappable neighborhoods

      In the catch-all as the run ends: 3 events, 1 of them in an earlier report.

      - Barn Dance at Red Barn: the extractor proposed "Kearney"
      - 1 new one with no venue

      ## Stored neighborhoods off the list

      - "Downtown East": 2 events placed in Crossroads

      ## Venue neighborhoods

      - Bruce R. Watkins Cultural Heritage Center: 2 events placed in Swope Park by the venue table

      ## Venues without a row

      Venues with active events and no row in data/venues.yaml, most events first; a row gives the venue's page an address and can place its events in a neighborhood (ADR 0013).

      - Central Resource Library: 19 events
      - 1900 Building: 1 event

      ## Unverified by outage limit

      - Quiet Show: https://down.test/calendar

      ## Unverified by an uncitable re-reading

      - Wobble Night: https://venue.test/calendar

      ## Kept on its stored citation

      - Steady Night: https://venue.test/calendar (quoted "Fri · Buy Tickets" for its date)

      ## Kept its opening

      - The Nutcracker (evt_85c33d2453a6): opened 2026-11-28; the reading gave 2026-12-03

      ## Cancellations from elsewhere

      - https://blog.test/news says Big Show (https://venue.test/calendar) is cancelled; the event was left as it was

      ## Called off on their own page

      - Winter Gala (evt_00000000000a): https://venue.test/gala says "This event has been cancelled"; expired as cancelled
      - Late Set (evt_00000000000b): https://venue.test/late says "POSTPONED"; postponed, so hidden until its list gives a new date, since 2026-09-25; its list still gives the date

      ## Skipped: expired as a promotion, not public, outside the geography or opted out

      - Speed Dating: https://venue.test/calendar (expired as promotion; left so)

      ## Identity churn

      - Big Show (https://venue.test/old) is now Big Show: Encore (https://venue.test/calendar)

      ## Kind changes

      - Late Laughs (https://venue.test/calendar): was other, now comedy

      ## Likely duplicates

      - GloWild (evt_000000000001, 2026-10-01 to 2026-12-27, https://zoo.test/events) and GloWild (evt_000000000002, 2026-11-01 to 2026-11-30, https://zoo.test/)
      - Open Studio (evt_000000000003, recurring, https://venue.test/calendar) and Open Studio Night (evt_000000000004, recurring, https://venue.test/calendar)

      ## Held for promotion

      - promoter.test: 3 events held
      - newvenue.test: 2 events released

      ## Promotion suggestions

      - promoter.test: events found in 2 runs, 3 held events promotion would release, e.g. https://promoter.test/show
      "
    `);
  });

  it("parses through the schema as it is", () => {
    expect(parseRunReport(JSON.parse(JSON.stringify(full)))).toEqual(full);
  });

  it("fills the fields a report from before them does not carry", () => {
    const { reverification, offListNeighborhoods, venueNeighborhoods, venuesWithoutRow, heldForPromotion, releasedForPromotion, outageLimited, uncitableReadings, keptOnStoredCitation, keptOpening, cancellationsFromElsewhere, skippedAsExpired, identityChurn, kindChanges, likelyDuplicates, ...older } = full;
    const { archived, heldThroughOutage, quoteNotOnPage, keptOnStoredCitation: keptCount, keptOpening: openingCount, expired, ...counts } = full.counts;
    const { stale, ...expiredBefore } = expired;
    const parsed = parseRunReport({ ...older, counts: { ...counts, expired: expiredBefore }, spend: { ...full.spend, modelCalls: undefined } });

    expect(parsed.counts).toMatchObject({ archived: 0, heldThroughOutage: 0, quoteNotOnPage: 0, keptOnStoredCitation: 0, keptOpening: 0, expired: { ...expiredBefore, stale: 0 } });
    expect(parsed).toMatchObject({ reverification: { problems: [] }, offListNeighborhoods: [], venueNeighborhoods: [], venuesWithoutRow: [], identityChurn: [], kindChanges: [], likelyDuplicates: [], keptOnStoredCitation: [], keptOpening: [], skippedAsExpired: [], spend: { modelCalls: [] } });
  });

  it("fills a report from before picks carried reasons (ADR 0014) with no close calls, no lists and no hand picks, and renders its empty sections", () => {
    const { close, picks, closeCalls, moved, byKind, byReason, handPicks, ...olderCuration } = full.curation;
    const parsed = parseRunReport({ ...full, curation: olderCuration });

    expect(parsed.curation).toMatchObject({ close: 0, picks: [], closeCalls: [], moved: [], byKind: [], byReason: [], handPicks: { applied: 0, stale: [], changed: [] } });
    const rendered = renderReportMarkdown(parsed);
    expect(rendered).toContain("### Picks\n\n_None._\n\n### Close calls\n\n_None._\n\n### Moved this run\n\n_None._\n\n### Hand picks\n\n0 entries applied.\n\n## Failing sources");
  });

  it("reads a model call from before stages were recorded, and shows it on a row of its own", () => {
    const parsed = parseRunReport({ ...full, spend: { ...full.spend, modelCalls: [{ model: "test/extraction", costUsd: 0.01 }] } });

    expect(parsed.spend.modelCalls).toEqual([{ model: "test/extraction", costUsd: 0.01 }]);
    expect(renderReportMarkdown(parsed)).toContain("| not recorded | 1 | 0 | 0.0100 | 0.0 |");
  });

  it("refuses a key it does not name", () => {
    expect(() => parseRunReport({ ...full, renamed: 1 })).toThrow();
    expect(() => parseRunReport({ ...full, counts: { ...full.counts, fuond: 1 } })).toThrow();
  });
});
