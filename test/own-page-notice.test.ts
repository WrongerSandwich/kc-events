import { describe, expect, it } from "vitest";
import { emptyDataset, parseDataset, type Dataset, type Event } from "../src/dataset.js";
import { comparable } from "../src/extraction.js";
import { statedNotice } from "../src/own-page-notice.js";
import { renderReportMarkdown } from "../src/report.js";
import { candidateAt, judging, source, storedEvent, WEEK_1, WEEK_2 } from "./fakes/fixtures.js";
import { testConfig } from "./fakes/config.js";
import type { ScriptedReply } from "./fakes/ports.js";
import { runWith } from "./fakes/run.js";

/** An event's own page that says it is cancelled or postponed while its list still shows it (#340). */
const granada = source("Granada", { neighborhood: "Crossroads" });
const LIST_URL = granada.urls[0]!;
const OWN_URL = "https://granada.test/event/winter-songs/";
const TITLE = "Winter Songs";
const CANCELLED = "This event has been cancelled.";
const POSTPONED = "This event has been postponed to November 14, 2026.";

const OCT_17 = { start: "2026-10-17", label: "Saturday, October 17" };
const NOV_14 = { start: "2026-11-14", label: "Saturday, November 14" };
const RUN = { start: "2026-10-10", end: "2026-11-01", label: "October 10 – November 1" };
type Dates = { start: string; end?: string; label: string };

const html = (...lines: string[]) => ({ status: 200, body: `<html><body>${lines.map((line) => `<p>${line}</p>`).join("")}</body></html>` });
const listPage = (at: Dates, href: string | null = "/event/winter-songs/") => html(href === null ? TITLE : `<a href="${href}">${TITLE}</a>`, at.label, "Granada");
const listed = (at: Dates, overrides: Record<string, unknown> = {}): ScriptedReply => ({
  value: {
    events: [
      candidateAt(granada, { title: TITLE, startDate: at.start, startTime: null, endDate: at.end ?? null, eventLink: 1, dateEvidence: at.label, venueEvidence: "Granada", ...overrides }),
    ],
  },
  costUsd: 0.01,
});
const nothingListed: ScriptedReply = { value: { events: [] }, costUsd: 0.01 };
const ownPage = (date: string | null, overrides: Record<string, unknown> = {}): ScriptedReply => ({
  value: {
    date,
    time: null,
    timeEvidence: null,
    price: "$25",
    priceEvidence: "Tickets $25",
    ages: null,
    agesEvidence: null,
    days: null,
    daysEvidence: null,
    daysLink: null,
    description: "An evening of songs for the season by the house band.",
    notice: "none",
    noticeEvidence: null,
    noticeDate: null,
    ...overrides,
  },
  costUsd: 0.002,
});
const says = (notice: "cancelled" | "postponed", noticeEvidence: string | null, noticeDate: string | null = null) => ({ notice, noticeEvidence, noticeDate });

/** One run over the list and the own page as given; the pages hold only what is written on them, so a quote is on one or it is not. */
const runAt = (
  now: Date,
  at: Dates,
  completions: ScriptedReply[],
  {
    dataset = emptyDataset(),
    own = [],
    href,
    ceiling = 150,
    ...rest
  }: { dataset?: Dataset; own?: string[]; href?: string | null; ceiling?: number; curate?: Parameters<typeof runWith>[2]["curate"]; reverifyOnly?: { days: number } } = {},
) =>
  runWith(now, dataset, {
    sources: [granada],
    pages: { [LIST_URL]: listPage(at, href), [OWN_URL]: html(TITLE, "Tickets $25", ...own), "https://granada.test/event/new-songs/": html(TITLE, "Tickets $25") },
    completions,
    pagesCarryQuotes: false,
    config: testConfig({ ownPageReadsPerRun: ceiling }),
    ...rest,
  });

const cancelledRun = () => runAt(WEEK_1, OCT_17, [listed(OCT_17), ownPage(OCT_17.start, says("cancelled", CANCELLED))], { own: [CANCELLED] });
const postponedRun = () => runAt(WEEK_1, OCT_17, [listed(OCT_17), ownPage(NOV_14.start, says("postponed", POSTPONED))], { own: [POSTPONED] });

describe("an own page that says its event is cancelled (#340)", () => {
  it("expires the event as cancelled with the page's words, takes nothing else from the page, and the report quotes it", async () => {
    const { dataset, report } = await cancelledRun();
    const [event] = dataset.events;
    expect(event).toMatchObject({ status: "expired", expiryReason: "cancelled", ownPageRead: { page: OWN_URL, on: "2026-10-02", notice: { says: "cancelled", quote: CANCELLED } } });
    expect(event).not.toHaveProperty("price");
    expect(event).not.toHaveProperty("description");
    expect(report.counts.expired.cancelled).toBe(1);
    expect(report.calledOffOnOwnPage).toEqual([
      { title: TITLE, id: event!.id, primaryUrl: LIST_URL, says: "cancelled", page: OWN_URL, quote: CANCELLED, on: "2026-10-02" },
    ]);
    expect(renderReportMarkdown(report)).toContain(`- ${TITLE} (${event!.id}): ${OWN_URL} says "${CANCELLED}"; expired as cancelled\n`);
  });

  it("is news on the changes page when the event was on the site", async () => {
    // The first run's ceiling is 0, so the page is first read in the second.
    const first = await runAt(WEEK_1, OCT_17, [listed(OCT_17)], { ceiling: 0 });
    expect(first.dataset.events[0]!.status).toBe("active");
    const { report } = await runAt(WEEK_2, OCT_17, [listed(OCT_17), ownPage(OCT_17.start, says("cancelled", CANCELLED))], { dataset: first.dataset, own: [CANCELLED] });
    expect(report.changes!.gone).toEqual([expect.objectContaining({ title: TITLE, reason: "cancelled" })]);
  });

  it("stays expired while the list goes on giving the date, with no second read, and the report says so", async () => {
    const first = await cancelledRun();
    const { dataset, report, calls } = await runAt(WEEK_2, OCT_17, [listed(OCT_17)], { dataset: first.dataset, own: [CANCELLED] });
    expect(dataset.events).toEqual(first.dataset.events);
    expect(calls).not.toContain(`fetch:${OWN_URL}`);
    expect(report.counts.expired.cancelled).toBe(0);
    expect(renderReportMarkdown(report)).toContain("expired as cancelled, since 2026-10-02; its list still gives the date");
  });

  it("stays expired when the reading names no own page, on a list that no longer links it too", async () => {
    const first = await cancelledRun();
    for (const href of ["/event/winter-songs/", null]) {
      const { dataset } = await runAt(WEEK_2, OCT_17, [listed(OCT_17, { eventLink: null })], { dataset: first.dataset, href });
      expect(dataset.events).toEqual(first.dataset.events);
    }
  });

  it("comes back when the list gives another date, and its own page is read again", async () => {
    const first = await cancelledRun();
    const { dataset, calls } = await runAt(WEEK_2, NOV_14, [listed(NOV_14), ownPage(NOV_14.start)], { dataset: first.dataset });
    expect(calls).toContain(`fetch:${OWN_URL}`);
    expect(dataset.events).toHaveLength(1);
    expect(dataset.events[0]).toMatchObject({ status: "active", start: NOV_14.start, price: "$25", ownPageRead: { page: OWN_URL, on: "2026-10-09" } });
    expect(dataset.events[0]!.ownPageRead).not.toHaveProperty("notice");
    expect(dataset.events[0]).not.toHaveProperty("expiryReason");
  });

  it("comes back when the list links another own page", async () => {
    const first = await cancelledRun();
    const { dataset } = await runAt(WEEK_2, OCT_17, [listed(OCT_17), ownPage(OCT_17.start)], { dataset: first.dataset, href: "/event/new-songs/" });
    expect(dataset.events[0]).toMatchObject({ status: "active", eventUrl: "https://granada.test/event/new-songs/" });
  });

  it("a pick's page read after curation, when the ceiling left it, takes the pick off too", async () => {
    const pick = storedEvent(TITLE, {
      start: "2026-10-17",
      venue: "Granada",
      neighborhood: "Crossroads",
      primaryUrl: LIST_URL,
      eventUrl: OWN_URL,
      dontMiss: true,
      pickReason: "rare",
      whyLine: "A rare night.",
      lead: { lane: "registry", source: "Granada" },
      evidence: { date: OCT_17.label, venue: "Granada" },
    });
    const { dataset, report } = await runAt(WEEK_2, OCT_17, [listed(OCT_17), ownPage(OCT_17.start, says("cancelled", CANCELLED))], {
      dataset: { ...emptyDataset(), events: [pick] },
      own: [CANCELLED],
      ceiling: 0,
      curate: () => judging(0.02),
    });
    expect(dataset.events[0]).toMatchObject({ status: "expired", expiryReason: "cancelled", lastChanged: "2026-10-09T22:15:00-05:00" });
    expect(report.curation.picks).toEqual([]);
    expect(report.calledOffOnOwnPage).toHaveLength(1);
  });

  it("an event waiting on its own page for a venue expires, and makes no second record next week", async () => {
    const noVenue = { venue: null, venueEvidence: null };
    const first = await runAt(WEEK_1, OCT_17, [listed(OCT_17, noVenue), ownPage(OCT_17.start, { venue: null, venueEvidence: null, ...says("cancelled", CANCELLED) })], { own: [CANCELLED] });
    expect(first.dataset.events[0]).toMatchObject({ status: "expired", expiryReason: "cancelled" });
    const second = await runAt(WEEK_2, OCT_17, [listed(OCT_17, noVenue)], { dataset: first.dataset });
    expect(second.dataset.events).toEqual(first.dataset.events);
  });
});

describe("an own page that says its event is postponed (#340)", () => {
  it("hides the event as unverified on its old date, never taking the page's new one, and the report quotes it", async () => {
    const { dataset, report } = await postponedRun();
    const [event] = dataset.events;
    expect(event).toMatchObject({ status: "unverified", start: OCT_17.start, ownPageRead: { notice: { says: "postponed", quote: POSTPONED } } });
    expect(event).not.toHaveProperty("expiryReason");
    expect(report.ownPages[0]).toMatchObject({ read: 1, dateDisagreements: 0, problems: [] });
    expect(renderReportMarkdown(report)).toContain(`says "${POSTPONED}"; postponed, so hidden until its list gives a new date\n`);
  });

  it("stays hidden, with no strike and no second read, while the list goes on giving the old date", async () => {
    const first = await postponedRun();
    const { dataset, report, calls } = await runAt(WEEK_2, OCT_17, [listed(OCT_17)], { dataset: first.dataset });
    expect(dataset.events).toEqual(first.dataset.events);
    expect(calls).not.toContain(`fetch:${OWN_URL}`);
    expect(report.calledOffOnOwnPage).toEqual([expect.objectContaining({ says: "postponed", on: "2026-10-02" })]);
  });

  it("stays hidden through a midweek pass that re-reads the list", async () => {
    const first = await postponedRun();
    const { dataset, report } = await runAt(WEEK_2, OCT_17, [listed(OCT_17)], { dataset: first.dataset, reverifyOnly: { days: 10 } });
    expect(dataset.events).toEqual(first.dataset.events);
    expect(report.calledOffOnOwnPage).toHaveLength(1);
  });

  it("is back under its id when the list gives the new date, though its own page still says it was postponed to it", async () => {
    const first = await postponedRun();
    const { dataset, report } = await runAt(WEEK_2, NOV_14, [listed(NOV_14), ownPage(NOV_14.start, says("postponed", POSTPONED))], { dataset: first.dataset, own: [POSTPONED] });
    expect(dataset.events).toHaveLength(1);
    expect(dataset.events[0]).toMatchObject({ id: first.dataset.events[0]!.id, status: "active", start: NOV_14.start, price: "$25" });
    expect(report.calledOffOnOwnPage).toEqual([]);
    expect(report.ownPages[0]!.problems).toEqual([expect.stringContaining("gives the list's date as the new one; the event stands")]);
  });

  it("is struck as any hidden event is once the list drops it", async () => {
    const first = await postponedRun();
    const second = await runAt(WEEK_2, OCT_17, [nothingListed], { dataset: first.dataset });
    expect(second.dataset.events[0]).toMatchObject({ status: "unverified", verificationFailures: 1 });
  });
});

describe("a notice that is not the event's (#340)", () => {
  it("a run with one performance cancelled goes on, with what its page gives, and the report has a line", async () => {
    const quote = "The Saturday, October 17 performance has been cancelled.";
    for (const noticeDate of ["2026-10-17", null]) {
      const { dataset, report } = await runAt(WEEK_1, RUN, [listed(RUN), ownPage(RUN.start, says("cancelled", quote, noticeDate))], { own: [quote] });
      expect(dataset.events[0]).toMatchObject({ status: "active", recurrence: "limited-run", price: "$25" });
      expect(dataset.events[0]!.ownPageRead).toEqual({ page: OWN_URL, on: "2026-10-02" });
      expect(report.calledOffOnOwnPage).toEqual([]);
      expect(report.ownPages[0]!.problems).toEqual([`"${TITLE}": ${OWN_URL} says "${quote}" of ${noticeDate ?? "one date"}, not of the whole event; the event stands`]);
    }
  });

  it("a whole run cancelled expires", async () => {
    const quote = "All performances have been cancelled.";
    const { dataset } = await runAt(WEEK_1, RUN, [listed(RUN), ownPage(RUN.start, says("cancelled", quote))], { own: [quote] });
    expect(dataset.events[0]).toMatchObject({ status: "expired", expiryReason: "cancelled" });
  });

  it("a refund policy's cancelled leaves the event on, however short the quote cut from it", async () => {
    const policy = "All sales are final. If the event is cancelled, tickets are refunded within 10 days.";
    for (const quote of ["cancelled", "If the event is cancelled, tickets are refunded"]) {
      const { dataset, report } = await runAt(WEEK_1, OCT_17, [listed(OCT_17), ownPage(OCT_17.start, says("cancelled", quote))], { own: [policy] });
      expect(dataset.events[0]).toMatchObject({ status: "active", price: "$25" });
      expect(report.calledOffOnOwnPage).toEqual([]);
      expect(report.ownPages[0]!.problems).toEqual([expect.stringContaining("which is a policy, a condition or a denial there; not taken as cancelled")]);
    }
  });

  it("a cancellation with no quote, or one not on the page, leaves the event on", async () => {
    for (const quote of [null, CANCELLED]) {
      const { dataset, report } = await runAt(WEEK_1, OCT_17, [listed(OCT_17), ownPage(OCT_17.start, says("cancelled", quote))]);
      expect(dataset.events[0]!.status).toBe("active");
      expect(report.ownPages[0]!.problems).toHaveLength(1);
    }
  });

  it("a page giving another date and a cancellation may be about another night, so the event stands, with both lines", async () => {
    const { dataset, report } = await runAt(WEEK_1, OCT_17, [listed(OCT_17), ownPage("2026-10-24", says("cancelled", CANCELLED))], { own: [CANCELLED] });
    expect(dataset.events[0]!.status).toBe("active");
    expect(report.ownPages[0]!.problems).toEqual([
      expect.stringContaining("gives 2026-10-24, the list 2026-10-17; nothing taken"),
      expect.stringContaining("but for another date; the event stands"),
    ]);
  });
});

describe("statedNotice (#340)", () => {
  const night: Event = storedEvent(TITLE, { start: "2026-10-17T20:00:00-05:00" });
  const run: Event = storedEvent(TITLE, { start: "2026-10-10", end: "2026-11-01", recurrence: "limited-run" });
  const verdict = (event: Event, notice: "cancelled" | "postponed", quote: string, page = quote, date?: string) =>
    statedNotice({ says: notice, quote, date }, event, comparable(page)).notice?.says ?? "stands";

  it.each([
    ["CANCELED"],
    ["Winter Songs – CANCELLED"],
    ["Saturday, October 17 – Show Cancelled"],
    ["Due to illness, tonight's show has been called off."],
    ["This performance will not take place."],
    ["This event has been cancelled and ticket holders may request a refund."],
    ["CANCELLED", "Tickets $25 Get Tickets CANCELLED If you bought a ticket, it will be refunded."],
    ["cancelled", "This event has been cancelled. If an event is cancelled, tickets are refunded."],
    ["Cancelled", "When October 17, 2026 Where Granada Cancelled"],
  ])("a night is cancelled by %j", (quote, page?: string) => {
    expect(verdict(night, "cancelled", quote, page)).toBe("cancelled");
  });

  it.each([
    ["cancelled", "Refunds are given only if the show is cancelled or postponed."],
    ["cancelled", "In the event of rain the show may be cancelled."],
    ["Cancelled events are refunded automatically."],
    ["Tickets cannot be cancelled or exchanged."],
    ["Reservations cancelled within 24 hours are charged."],
    ["Refunds for cancelled shows take ten days."],
    ["The show has not been cancelled."],
    ["This show isn't cancelled!"],
    ["Our cancellation policy"],
    ["Sold out"],
    ["The November 7 show has been cancelled."],
  ])("a night stands over %j", (quote, page?: string) => {
    expect(verdict(night, "cancelled", quote, page)).toBe("stands");
  });

  it("a title with the word in it is no notice, and one beside it is", () => {
    const show = { ...night, title: "Cancelled: A Comedy" };
    expect(verdict(show, "cancelled", "Cancelled: A Comedy")).toBe("stands");
    expect(verdict(show, "cancelled", "Cancelled: A Comedy has been cancelled")).toBe("cancelled");
  });

  it("a notice about another night's date is not this night's", () => {
    expect(verdict(night, "cancelled", "CANCELLED", "CANCELLED", "2026-10-18")).toBe("stands");
    expect(verdict(night, "cancelled", "CANCELLED", "CANCELLED", "2026-10-17")).toBe("cancelled");
  });

  it("a night that runs past midnight is one date", () => {
    const late = { ...night, end: "2026-10-18T01:00:00-05:00" };
    expect(verdict(late, "cancelled", "The October 17 party is cancelled.", undefined, "2026-10-17")).toBe("cancelled");
  });

  it.each([
    ["Saturday's performance is cancelled", "stands"],
    ["Tonight's show has been cancelled", "stands"],
    ["The matinee is cancelled", "stands"],
    ["The 10/17 show is cancelled", "stands"],
    ["The run, October 10 – November 1, has been cancelled", "cancelled"],
    ["The exhibition has been cancelled", "cancelled"],
  ])("of a run, %j: %s", (quote, expected) => {
    expect(verdict(run, "cancelled", quote)).toBe(expected);
  });

  it.each([
    ["POSTPONED", "postponed"],
    ["We are sorry to say the October 17 show has been postponed", "postponed"],
    ["Postponed due to weather, October 17", "postponed"],
    ["Rescheduled from October 17 to November 14", "postponed"],
    ["Postponed. New date: November 14", "postponed"],
    ["Rescheduled from September 5 to October 17", "stands"],
    ["Rescheduled from September 5", "stands"],
    ["Postponed until October 17", "stands"],
    ["This show was postponed. New date: October 17", "stands"],
    ["Outdoor shows may be postponed for lightning", "stands"],
  ])("of a night on October 17, %j: %s", (quote, expected) => {
    expect(verdict(night, "postponed", quote)).toBe(expected);
  });

  it("a run postponed to new dates is postponed, and one night of it moved is not the run", () => {
    expect(verdict(run, "postponed", "The run has been postponed to March 6–28, 2027")).toBe("postponed");
    expect(verdict(run, "postponed", "The October 17 performance has been postponed to October 20")).toBe("stands");
  });
});

it("the dataset refuses an active event that its own page called off", async () => {
  const { dataset } = await postponedRun();
  const active = { ...dataset, events: dataset.events.map((e) => ({ ...e, status: "active" })) };
  expect(() => parseDataset(JSON.parse(JSON.stringify(active)))).toThrow(/own page calls cancelled or postponed/);
});
