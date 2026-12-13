import { describe, expect, it } from "vitest";
import { emptyDataset, type Dataset } from "../src/dataset.js";
import { candidateAt, source, WEEK_1, WEEK_2, WEEK_3 } from "./fakes/fixtures.js";
import { testConfig } from "./fakes/config.js";
import type { CompletionRequest } from "../src/ports.js";
import type { ScriptedReply } from "./fakes/ports.js";
import { runWith } from "./fakes/run.js";

// A run that has opened keeps its opening (#336): a box office's list that dates a run from its next performance
// ("December 3-24" once Nov. 28 has played) gives a later start with the same last day every week while it plays.
// Once the stored start is before the run's day, such a reading leaves the start, and its quote, as stored.

const kauffman = source("Kauffman Center", { kind: "theater", neighborhood: "Crossroads" });
const LIST_URL = kauffman.urls[0]!;
const OWN_URL = "https://kauffmancenter.test/events/the-nutcracker/";
const LIST = {
  status: 200,
  body: `<html><body><div><a href="/events/the-nutcracker/">The Nutcracker</a> Various Times</div></body></html>`,
};

/** WEEK_1's local day is 2026-10-02, WEEK_2's 10-09, WEEK_3's 10-16. */
const OPENING = "October 3 - 24";
const NEXT_SHOW = "October 10 - 24";

/** The list's reading of the run: from 10-03 (or another start) to 10-24, its own page as link 1. */
const run = (overrides: Record<string, unknown> = {}) =>
  candidateAt(kauffman, {
    title: "The Nutcracker",
    startDate: "2026-10-03",
    startTime: null,
    endDate: "2026-10-24",
    eventLink: 1,
    dateEvidence: OPENING,
    venueEvidence: "Kauffman Center",
    ...overrides,
  });
const fromNextShow = (overrides: Record<string, unknown> = {}) => run({ startDate: "2026-10-10", dateEvidence: NEXT_SHOW, ...overrides });

const listed = (...events: Record<string, unknown>[]): ScriptedReply => ({ value: { events }, costUsd: 0.01 });

const TIME_QUOTE = "Saturday, October 10, 2026 7:30 PM";
const PRICE_QUOTE = "Tickets from $35";
const DESCRIPTION = "Kansas City Ballet dances Tchaikovsky's holiday ballet with the Kansas City Symphony.";
const OWN_PAGE = {
  status: 200,
  body: `<html><body><h1>The Nutcracker</h1><p>Oct. 3-24, 2026</p><p>${TIME_QUOTE}</p><p>${PRICE_QUOTE}</p></body></html>`,
};

/** The own page's reading: its next performance's date and time, which a run already on takes neither of, a price and a description. */
const ownPage = (overrides: Record<string, unknown> = {}): ScriptedReply => ({
  value: {
    date: "2026-10-10",
    time: "19:30",
    timeEvidence: TIME_QUOTE,
    price: "$35",
    priceEvidence: PRICE_QUOTE,
    ages: null,
    agesEvidence: null,
    days: null,
    daysEvidence: null,
    daysLink: null,
    description: DESCRIPTION,
    ...overrides,
  },
  costUsd: 0.002,
});

/** One run at `now`, the own-page pass off unless a ceiling is given. */
const runAt = (now: Date, dataset: Dataset, completions: ScriptedReply[], { reverifyOnly, ceiling = 0 }: { reverifyOnly?: { days: number }; ceiling?: number } = {}) =>
  runWith(now, dataset, {
    sources: [kauffman],
    pages: { [LIST_URL]: LIST, [OWN_URL]: OWN_PAGE },
    completions,
    config: testConfig({ ownPageReadsPerRun: ceiling }),
    ...(reverifyOnly ? { reverifyOnly } : {}),
  });

const ownPageRequests = (requests: CompletionRequest[]) => requests.filter((r) => r.stage === "own-page");

const line = (overrides: Record<string, unknown> = {}) => ({
  source: "Upcoming events",
  read: 0,
  timed: 0,
  priced: 0,
  aged: 0,
  dayed: 0,
  described: 0,
  kept: 0,
  reread: 0,
  neared: 0,
  left: 0,
  dateDisagreements: 0,
  failed: 0,
  problems: [],
  ...overrides,
});

/** The run as WEEK_1's list gave it: 10-03 to 10-24. */
const opened = async () => (await runAt(WEEK_1, emptyDataset(), [listed(run())])).dataset;

describe("a run that has opened keeps its opening (#336)", () => {
  it("a re-reading of its list giving its next performance as the start keeps the stored start and its date quote", async () => {
    const { dataset, report } = await runAt(WEEK_2, await opened(), [listed(fromNextShow())]);

    const [event] = dataset.events;
    expect(event).toMatchObject({ status: "active", start: "2026-10-03", end: "2026-10-24", recurrence: "limited-run", evidence: { date: OPENING } });
    expect(report.counts.keptOpening).toBe(1);
    expect(report.keptOpening).toEqual([{ title: "The Nutcracker", id: event!.id, primaryUrl: LIST_URL, storedStart: "2026-10-03", readStart: "2026-10-10" }]);
  });

  it("a midweek pass's re-reading keeps it the same way", async () => {
    /** Three days after WEEK_2's run: local 2026-10-12, a window through 2026-10-22. */
    const MIDWEEK = new Date(WEEK_2.getTime() + 3 * 24 * 60 * 60 * 1000);
    const weekly = await runAt(WEEK_2, await opened(), [listed(fromNextShow())]);

    const { dataset, report } = await runAt(MIDWEEK, weekly.dataset, [listed(run({ startDate: "2026-10-14", dateEvidence: "October 14 - 24" }))], { reverifyOnly: { days: 10 } });

    expect(report.counts.reverified).toBe(1);
    expect(dataset.events[0]).toMatchObject({ status: "active", start: "2026-10-03", end: "2026-10-24", evidence: { date: OPENING } });
    expect(report.keptOpening).toEqual([{ title: "The Nutcracker", id: dataset.events[0]!.id, primaryUrl: LIST_URL, storedStart: "2026-10-03", readStart: "2026-10-14" }]);
  });

  it("a later start goes through while the stored start is today or later: the run has not opened", async () => {
    const stored = (await runAt(WEEK_1, emptyDataset(), [listed(run({ startDate: "2026-10-09", dateEvidence: "October 9 - 24" }))])).dataset;

    const { dataset, report } = await runAt(WEEK_2, stored, [listed(fromNextShow())]);

    expect(dataset.events[0]).toMatchObject({ start: "2026-10-10", evidence: { date: NEXT_SHOW } });
    expect(report.keptOpening).toEqual([]);
  });

  it("a later start goes through while the stored start is in the future", async () => {
    const stored = (await runAt(WEEK_1, emptyDataset(), [listed(run({ startDate: "2026-10-09", dateEvidence: "October 9 - 24" }))])).dataset;

    // WEEK_1's day is 10-02: the stored 10-09 is a week off.
    const { dataset, report } = await runAt(WEEK_1, stored, [listed(fromNextShow())]);

    expect(dataset.events[0]).toMatchObject({ start: "2026-10-10", evidence: { date: NEXT_SHOW } });
    expect(report.keptOpening).toEqual([]);
  });

  it("stays a limited run when its list gives only its last day, which alone would read as a one-off", async () => {
    const { dataset, report } = await runAt(WEEK_2, await opened(), [listed(run({ startDate: "2026-10-24", dateEvidence: "October 24" }))]);

    expect(dataset.events[0]).toMatchObject({ start: "2026-10-03", end: "2026-10-24", recurrence: "limited-run", evidence: { date: OPENING } });
    expect(report.keptOpening).toEqual([{ title: "The Nutcracker", id: dataset.events[0]!.id, primaryUrl: LIST_URL, storedStart: "2026-10-03", readStart: "2026-10-24" }]);
  });

  it("a later start with another last day goes through", async () => {
    const { dataset, report } = await runAt(WEEK_2, await opened(), [listed(fromNextShow({ endDate: "2026-10-31", dateEvidence: "October 10 - 31" }))]);

    expect(dataset.events[0]).toMatchObject({ start: "2026-10-10", end: "2026-10-31", evidence: { date: "October 10 - 31" } });
    expect(report.keptOpening).toEqual([]);
  });

  it("an earlier start goes through", async () => {
    const { dataset, report } = await runAt(WEEK_2, await opened(), [listed(run({ startDate: "2026-09-26", dateEvidence: "September 26 - October 24" }))]);

    expect(dataset.events[0]).toMatchObject({ start: "2026-09-26", evidence: { date: "September 26 - October 24" } });
    expect(report.keptOpening).toEqual([]);
  });

  it("the same start again is no kept opening", async () => {
    const { dataset, report } = await runAt(WEEK_2, await opened(), [listed(run())]);

    expect(dataset.events[0]).toMatchObject({ start: "2026-10-03" });
    expect(report.counts.keptOpening).toBe(0);
  });

  it("a reading from another source's page keeps the start with the page and quotes that cite it", async () => {
    const ballet = source("KC Ballet", { kind: "theater", neighborhood: "Crossroads" });
    const BALLET_URL = ballet.urls[0]!;
    const balletReading = candidateAt(ballet, {
      title: "The Nutcracker",
      // Within the fuzzy window of the stored 10-03, so the loose match takes it, not the end date alone (#120's keepsStart).
      startDate: "2026-10-05",
      startTime: null,
      endDate: "2026-10-24",
      venue: "Kauffman Center",
      dateEvidence: "Oct 5 – Oct 24",
      venueEvidence: "at the Kauffman Center",
    });

    const { dataset, report } = await runWith(WEEK_2, await opened(), {
      sources: [ballet, kauffman],
      pages: { [BALLET_URL]: { status: 200, body: "<html><body>The Nutcracker</body></html>" }, [LIST_URL]: LIST },
      completions: [listed(balletReading), listed(fromNextShow())],
    });

    const [event] = dataset.events.filter((e) => e.status !== "expired");
    expect(event).toMatchObject({ start: "2026-10-03", primaryUrl: LIST_URL, evidence: { date: OPENING, venue: "Kauffman Center" } });
    expect(report.keptOpening).toEqual([{ title: "The Nutcracker", id: event!.id, primaryUrl: LIST_URL, storedStart: "2026-10-03", readStart: "2026-10-05" }]);
  });
});

describe("a run that has opened has its own page read as a run already on (#336)", () => {
  it("asks for no date and no time, takes neither, and its own page's date is no disagreement; price and description are taken", async () => {
    const { dataset, requests, report } = await runAt(WEEK_2, await opened(), [listed(fromNextShow()), ownPage()], { ceiling: 150 });

    const [request] = ownPageRequests(requests);
    const system = request!.messages[0]!.content;
    expect(system).toContain("- This run is already on: it opened 2026-10-03. Leave date, time and timeEvidence null.");
    expect(system).toContain("- The calendar's last day: 2026-10-24");
    expect(system).not.toContain("The calendar's date");
    const [event] = dataset.events;
    expect(event).toMatchObject({ start: "2026-10-03", price: "$35", description: DESCRIPTION, ownPageRead: { page: OWN_URL, on: "2026-10-09" } });
    expect(event!.evidence.time).toBeUndefined();
    expect(event!.evidence.price).toEqual({ page: OWN_URL, quote: PRICE_QUOTE });
    expect(report.ownPages).toEqual([line({ read: 1, priced: 1, described: 1 })]);
  });

  it("is read so when its list still gives the opening, too", async () => {
    const { dataset, requests } = await runAt(WEEK_2, await opened(), [listed(run()), ownPage()], { ceiling: 150 });

    expect(ownPageRequests(requests)[0]!.messages[0]!.content).toContain("- This run is already on: it opened 2026-10-03.");
    expect(dataset.events[0]).toMatchObject({ start: "2026-10-03", price: "$35" });
    expect(dataset.events[0]!.evidence.time).toBeUndefined();
  });

  it("the read is kept at the next run while the list gives the same last day and own page, whatever start it gives", async () => {
    const first = await runAt(WEEK_2, await opened(), [listed(fromNextShow()), ownPage()], { ceiling: 150 });

    const kept = await runAt(WEEK_3, first.dataset, [listed(run({ startDate: "2026-10-17", dateEvidence: "October 17 - 24" }))], { ceiling: 150 });

    expect(ownPageRequests(kept.requests)).toEqual([]);
    expect(kept.dataset.events[0]).toMatchObject({ start: "2026-10-03", price: "$35", description: DESCRIPTION, ownPageRead: { page: OWN_URL, on: "2026-10-09" } });
    expect(kept.report.ownPages).toEqual([line({ kept: 1 })]);
  });

  it("a new last day drops the kept read, and the page is read again", async () => {
    const first = await runAt(WEEK_2, await opened(), [listed(fromNextShow()), ownPage()], { ceiling: 150 });

    const moved = await runAt(WEEK_3, first.dataset, [listed(run({ startDate: "2026-10-17", endDate: "2026-10-31", dateEvidence: "October 17 - 31" })), ownPage({ date: "2026-10-17", time: null, timeEvidence: null })], { ceiling: 150 });

    expect(ownPageRequests(moved.requests)).toHaveLength(1);
    expect(moved.dataset.events[0]).toMatchObject({ start: "2026-10-17", end: "2026-10-31", ownPageRead: { page: OWN_URL, on: "2026-10-16" } });
  });

  it("a read made before it opened is kept once it has, with the time it gave the opening", async () => {
    const OPENING_NIGHT = "Saturday, October 3, 2026 7:30 PM";
    const pages = { [LIST_URL]: LIST, [OWN_URL]: { status: 200, body: `${OWN_PAGE.body}<p>${OPENING_NIGHT}</p>` } };
    const before = await runWith(WEEK_1, emptyDataset(), {
      sources: [kauffman],
      pages,
      completions: [listed(run()), ownPage({ date: "2026-10-03", timeEvidence: OPENING_NIGHT })],
      config: testConfig({ ownPageReadsPerRun: 150 }),
    });
    expect(before.dataset.events[0]).toMatchObject({ start: "2026-10-03T19:30:00-05:00", price: "$35" });

    const { dataset, requests } = await runWith(WEEK_2, before.dataset, { sources: [kauffman], pages, completions: [listed(fromNextShow())], config: testConfig({ ownPageReadsPerRun: 150 }) });

    expect(ownPageRequests(requests)).toEqual([]);
    expect(dataset.events[0]).toMatchObject({
      start: "2026-10-03T19:30:00-05:00",
      price: "$35",
      ownPageRead: { page: OWN_URL, on: "2026-10-02" },
      evidence: { date: OPENING, time: { page: OWN_URL, quote: OPENING_NIGHT } },
    });
  });
});
