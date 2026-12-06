import { describe, expect, it } from "vitest";
import { emptyDataset, parseDataset } from "../src/dataset.js";
import { renderReportMarkdown } from "../src/report.js";
import { candidateAt, judging, source, WEEK_1, WEEK_2, week } from "./fakes/fixtures.js";
import { testConfig } from "./fakes/config.js";
import type { CannedPage, ScriptedReply } from "./fakes/ports.js";
import { runWith } from "./fakes/run.js";

/**
 * An own page read again (#339): a read that took nothing is read at the next run, up to a limit, since a box office
 * can list an event before its page carries any detail; and a read made long before the date is made once more as it nears.
 */
const granada = source("Granada", { neighborhood: "Crossroads" });
const LIST_URL = granada.urls[0]!;
const OWN_URL = "https://granada.test/event/black-country-new-road/";
const TIME_QUOTE = "Show 8:00 pm";
const PRICE_QUOTE = "Tickets $25 – $45";
const DESCRIPTION = "The English band plays songs from its third record, with Dagmar Zuniga opening.";

/** The list, giving the show on the date given. */
const list = (label: string) => ({
  status: 200,
  body: `<html><body><div><a href="/event/black-country-new-road/">Black Country, New Road</a> ${label} · Granada</div></body></html>`,
});
const listing = (startDate: string, dateEvidence: string): ScriptedReply => ({
  value: {
    events: [
      candidateAt(granada, { title: "Black Country, New Road", startDate, startTime: null, eventLink: 1, dateEvidence, venueEvidence: "Granada" }),
    ],
  },
  costUsd: 0.01,
});

/** An own page's reading: everything by default, or what the overrides leave. */
const ownPage = (date: string, overrides: Record<string, unknown> = {}): ScriptedReply => ({
  value: {
    date,
    time: "20:00",
    timeEvidence: TIME_QUOTE,
    price: "$25 – $45",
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
/** A page that names the event and gives nothing else, as a box office's page does before its details are in. */
const bare = (date: string) => ownPage(date, { time: null, timeEvidence: null, price: null, priceEvidence: null, description: null });

const runAt = (
  now: Date,
  {
    dataset = emptyDataset(),
    completions,
    label,
    page,
    ceiling = 150,
    pick = false,
  }: { dataset?: ReturnType<typeof emptyDataset>; completions: ScriptedReply[]; label: string; page?: CannedPage; ceiling?: number; pick?: boolean },
) =>
  runWith(now, dataset, {
    sources: [granada],
    pages: { [LIST_URL]: list(label), [OWN_URL]: page ?? { status: 200, body: `<html><body><h1>Black Country, New Road</h1></body></html>` } },
    completions,
    config: testConfig({ ownPageReadsPerRun: ceiling }),
    ...(pick ? { curate: pickAll } : {}),
  });

/** Curation picking every event it is sent. */
const pickAll = (request: { messages: { content: string }[] }) => {
  const ids = [...request.messages[1]!.content.matchAll(/evt_[0-9a-f]{12}/g)].map((m) => m[0]);
  return judging(0.02, ...[...new Set(ids)].map((id) => ({ id, verdict: "pick" as const, reason: "rare" as const, why: "A band at a room this size." })));
};

const OCT_17 = { label: "Saturday, October 17", date: "2026-10-17" };
/** The own page once its details are in. */
const FULL = { status: 200, body: `<html><body><h1>Black Country, New Road</h1><p>${TIME_QUOTE}</p><p>${PRICE_QUOTE}</p></body></html>` };

describe("an own page that took nothing is read again (#339)", () => {
  it("a read that took nothing is marked empty, and the next run reads the page again and keeps what it gives", async () => {
    const first = await runAt(WEEK_1, { label: OCT_17.label, completions: [listing(OCT_17.date, OCT_17.label), bare(OCT_17.date)] });
    expect(first.dataset.events[0]!.ownPageRead).toEqual({ page: OWN_URL, on: "2026-10-02", empty: 1 });
    expect(parseDataset(JSON.parse(JSON.stringify(first.dataset))).events[0]!.ownPageRead).toEqual({ page: OWN_URL, on: "2026-10-02", empty: 1 });

    const second = await runAt(WEEK_2, { dataset: first.dataset, label: OCT_17.label, page: FULL, completions: [listing(OCT_17.date, OCT_17.label), ownPage(OCT_17.date)] });
    expect(second.calls).toContain(`fetch:${OWN_URL}`);
    expect(second.dataset.events[0]).toMatchObject({ description: DESCRIPTION, price: "$25 – $45", start: "2026-10-17T20:00:00-05:00" });
    expect(second.dataset.events[0]!.ownPageRead).toEqual({ page: OWN_URL, on: "2026-10-09" });
    expect(second.report.ownPages[0]).toMatchObject({ read: 1, kept: 0, reread: 1 });
    expect(renderReportMarkdown(second.report)).toContain("1 read again after an empty read");
  });

  it("a page that gives nothing three runs in a row is kept from then on, until its date changes", async () => {
    const OCT_31 = { label: "Saturday, October 31", date: "2026-10-31" };
    let dataset = emptyDataset();
    for (const [n, empty] of [[1, 1], [2, 2], [3, 3]] as const) {
      const run = await runAt(week(n), { dataset, label: OCT_31.label, completions: [listing(OCT_31.date, OCT_31.label), bare(OCT_31.date)] });
      expect(run.calls).toContain(`fetch:${OWN_URL}`);
      expect(run.dataset.events[0]!.ownPageRead).toMatchObject({ empty });
      dataset = run.dataset;
    }

    const fourth = await runAt(week(4), { dataset, label: OCT_31.label, completions: [listing(OCT_31.date, OCT_31.label)] });
    expect(fourth.calls).not.toContain(`fetch:${OWN_URL}`);
    expect(fourth.report.ownPages[0]).toMatchObject({ read: 0, kept: 1, reread: 0 });
    expect(fourth.dataset.events[0]!.ownPageRead).toEqual({ page: OWN_URL, on: "2026-10-16", empty: 3 });

    const moved = await runAt(week(4), {
      dataset,
      label: "Sunday, November 1",
      completions: [listing("2026-11-01", "Sunday, November 1"), bare("2026-11-01")],
    });
    expect(moved.calls).toContain(`fetch:${OWN_URL}`);
    expect(moved.dataset.events[0]!.ownPageRead).toEqual({ page: OWN_URL, on: "2026-10-23", empty: 1 });
  });

  it("a pick's page read after curation that took nothing is read again by the next run's picks", async () => {
    const first = await runAt(WEEK_1, { ceiling: 0, pick: true, label: OCT_17.label, completions: [listing(OCT_17.date, OCT_17.label), bare(OCT_17.date)] });
    expect(first.dataset.events[0]!.ownPageRead).toEqual({ page: OWN_URL, on: "2026-10-02", empty: 1 });

    const second = await runAt(WEEK_2, {
      ceiling: 0,
      pick: true,
      dataset: first.dataset,
      label: OCT_17.label,
      page: FULL,
      completions: [listing(OCT_17.date, OCT_17.label), ownPage(OCT_17.date)],
    });
    expect(second.report.ownPages).toEqual([expect.objectContaining({ source: "Picks", read: 1, kept: 0, reread: 1 })]);
    expect(second.dataset.events[0]!.ownPageRead).toEqual({ page: OWN_URL, on: "2026-10-09" });
  });
});

describe("a read made long before the date is made once more as it nears (#339)", () => {
  const NOV_14 = { label: "Saturday, November 14", date: "2026-11-14" };
  const AGES_QUOTE = "21+ only";
  const NEW_PRICE_QUOTE = "Tickets $30 – $50";
  const early = { status: 200, body: `<html><body><h1>Black Country, New Road</h1><p>${TIME_QUOTE}</p><p>${PRICE_QUOTE}</p><p>${AGES_QUOTE}</p></body></html>` };
  const later = { status: 200, body: `<html><body><h1>Black Country, New Road</h1><p>${TIME_QUOTE}</p><p>${NEW_PRICE_QUOTE}</p></body></html>` };
  const listed = () => listing(NOV_14.date, NOV_14.label);

  it("is kept until the start is two weeks off, read once then, and what that read does not give stands from the first", async () => {
    const first = await runAt(WEEK_1, { label: NOV_14.label, page: early, completions: [listed(), ownPage(NOV_14.date, { ages: "21+", agesEvidence: AGES_QUOTE })] });
    expect(first.dataset.events[0]!.ownPageRead).toEqual({ page: OWN_URL, on: "2026-10-02" });

    // Five weeks on, the start is still more than two weeks off.
    const waiting = await runAt(week(5), { dataset: first.dataset, label: NOV_14.label, page: later, completions: [listed()] });
    expect(waiting.calls).not.toContain(`fetch:${OWN_URL}`);
    expect(waiting.report.ownPages[0]).toMatchObject({ read: 0, kept: 1 });

    const near = await runAt(week(6), {
      dataset: waiting.dataset,
      label: NOV_14.label,
      page: later,
      completions: [listed(), ownPage(NOV_14.date, { price: "$30 – $50", priceEvidence: NEW_PRICE_QUOTE, description: null })],
    });
    expect(near.calls).toContain(`fetch:${OWN_URL}`);
    expect(near.report.ownPages[0]).toMatchObject({ read: 1, kept: 0, neared: 1 });
    expect(renderReportMarkdown(near.report)).toContain("1 read again as the date neared");
    const event = near.dataset.events[0]!;
    expect(event.ownPageRead).toEqual({ page: OWN_URL, on: "2026-11-06", near: true });
    expect(parseDataset(JSON.parse(JSON.stringify(near.dataset))).events[0]!.ownPageRead).toEqual(event.ownPageRead);
    expect(event).toMatchObject({ price: "$30 – $50", ages: "21+", description: DESCRIPTION, start: "2026-11-14T20:00:00-06:00" });
    expect(event.evidence.price).toEqual({ page: OWN_URL, quote: NEW_PRICE_QUOTE });
    expect(event.evidence.ages).toEqual({ page: OWN_URL, quote: AGES_QUOTE });

    const after = await runAt(week(7), { dataset: near.dataset, label: NOV_14.label, page: later, completions: [listed()] });
    expect(after.calls).not.toContain(`fetch:${OWN_URL}`);
    expect(after.report.ownPages[0]).toMatchObject({ read: 0, kept: 1 });
  });

  it("a read made within three weeks of the start is not made again", async () => {
    // Fifteen days before the start.
    const first = await runAt(week(5), { label: NOV_14.label, page: early, completions: [listed(), ownPage(NOV_14.date)] });
    const next = await runAt(week(6), { dataset: first.dataset, label: NOV_14.label, page: later, completions: [listed()] });
    expect(next.calls).not.toContain(`fetch:${OWN_URL}`);
    expect(next.report.ownPages[0]).toMatchObject({ read: 0, kept: 1, neared: 0 });
  });

  it("a time the read made as the date neared gives replaces the one the first read gave", async () => {
    const first = await runAt(WEEK_1, { label: NOV_14.label, page: early, completions: [listed(), ownPage(NOV_14.date)] });
    expect(first.dataset.events[0]!.start).toBe("2026-11-14T20:00:00-06:00");

    const moved = { status: 200, body: `<html><body><h1>Black Country, New Road</h1><p>Show 7:30 pm</p></body></html>` };
    const near = await runAt(week(6), {
      dataset: first.dataset,
      label: NOV_14.label,
      page: moved,
      completions: [listed(), ownPage(NOV_14.date, { time: "19:30", timeEvidence: "Show 7:30 pm", price: null, priceEvidence: null, description: null })],
    });
    const event = near.dataset.events[0]!;
    expect(event.start).toBe("2026-11-14T19:30:00-06:00");
    expect(event.evidence.time).toEqual({ page: OWN_URL, quote: "Show 7:30 pm" });
    expect(event).toMatchObject({ price: "$25 – $45", description: DESCRIPTION });
  });

  it("the read made as the date neared replaces a shorter description an earlier read gave, and not a longer one", async () => {
    const opening = "The English band plays songs from its third record at the Granada, a stop on its first headlining tour of the country.";
    const lineup = `${opening} Dagmar Zuniga opens, and the band's former singer joins for two songs from the debut.`;
    const first = await runAt(WEEK_1, { label: NOV_14.label, page: early, completions: [listed(), ownPage(NOV_14.date, { description: opening })] });
    expect(first.dataset.events[0]!.description).toBe(opening);

    const nearRead = (description: string) =>
      runAt(week(6), { dataset: first.dataset, label: NOV_14.label, page: early, completions: [listed(), ownPage(NOV_14.date, { description })] });
    expect((await nearRead(lineup)).dataset.events[0]!.description).toBe(lineup);
    expect((await nearRead(DESCRIPTION)).dataset.events[0]!.description).toBe(opening);
  });
});
