import { describe, expect, it } from "vitest";
import { emptyDataset } from "../src/dataset.js";
import { quotedSpan } from "../src/date-span.js";
import { statesDays } from "../src/weekdays.js";
import { candidateAt, judging, source, WEEK_1, WEEK_2 } from "./fakes/fixtures.js";
import { testConfig } from "./fakes/config.js";
import type { CannedPage, ScriptedReply } from "./fakes/ports.js";
import { runWith } from "./fakes/run.js";

/** A garden whose calendar states the weekdays a run plays in its own date line (#196). */
const garden = source("Powell Gardens", { neighborhood: "Crossroads" });
const LIST_URL = garden.urls[0]!;
const OWN_URL = "https://powellgardens.test/events/tower-after-hours/";
const DATE_QUOTE = "Wednesdays, Oct. 7-28, 2026 | 5:30-8 p.m.";
const LIST = {
  status: 200,
  body: `<html><body><div><a href="/events/tower-after-hours/">Tower After Hours</a> ${DATE_QUOTE} · Powell Gardens</div></body></html>`,
};
const OWN_PAGE = { status: 200, body: `<html><body><h1>Tower After Hours</h1><p>${DATE_QUOTE}</p><p>Members free</p></body></html>` };

/** The list's reading: a run of Wednesdays from Oct 7 through Oct 28, linking its own page as link 1. */
const listed = (overrides: Record<string, unknown> = {}): ScriptedReply => ({
  value: {
    events: [
      candidateAt(garden, {
        title: "Tower After Hours",
        startDate: "2026-10-07",
        startTime: "17:30",
        endDate: "2026-10-28",
        endTime: "20:00",
        eventLink: 1,
        dateEvidence: DATE_QUOTE,
        venueEvidence: "Powell Gardens",
        days: ["Wed"],
        ...overrides,
      }),
    ],
  },
  costUsd: 0.01,
});

/** The own page's reading: nothing, unless overridden. */
const ownPage = (overrides: Record<string, unknown> = {}): ScriptedReply => ({
  value: {
    date: null,
    time: null,
    timeEvidence: null,
    price: null,
    priceEvidence: null,
    ages: null,
    agesEvidence: null,
    days: null,
    daysEvidence: null,
    daysLink: null,
    description: null,
    ...overrides,
  },
  costUsd: 0.002,
});

/** Curation flagging every event it is sent. */
const flagAll = (request: { messages: { content: string }[] }) => {
  const ids = [...request.messages[1]!.content.matchAll(/evt_[0-9a-f]{12}/g)].map((m) => m[0]);
  return judging(0.02, ...[...new Set(ids)].map((id) => ({ id, verdict: "pick" as const, reason: "rare" as const, why: "The tower after dark, four Wednesdays only." })));
};

const runAt = (
  now: Date,
  {
    pages = {},
    completions = [listed()],
    dataset = emptyDataset(),
    curate,
  }: { pages?: Record<string, CannedPage>; completions?: ScriptedReply[]; dataset?: ReturnType<typeof emptyDataset>; curate?: typeof flagAll } = {},
) =>
  runWith(now, dataset, {
    sources: [garden],
    pages: { [LIST_URL]: LIST, [OWN_URL]: OWN_PAGE, ...pages },
    completions,
    config: testConfig(),
    ...(curate ? { curate } : {}),
  });

describe("the weekdays a limited run plays, from the list's own date quote (#196)", () => {
  it("a run whose date quote names its weekdays gains them, quoted from the list", async () => {
    const { dataset } = await runAt(WEEK_1);
    expect(dataset.events[0]).toMatchObject({
      recurrence: "limited-run",
      start: "2026-10-07T17:30:00-05:00",
      end: "2026-10-28T20:00:00-05:00",
      days: ["Wed"],
      evidence: { date: DATE_QUOTE, days: { page: LIST_URL, quote: DATE_QUOTE } },
    });
  });

  it("extraction is asked for the days", async () => {
    const { requests } = await runAt(WEEK_1);
    const schema = requests[0]!.responseFormat.schema as { properties: { events: { items: { properties: object } } } };
    expect(Object.keys(schema.properties.events.items.properties)).toContain("days");
  });

  it("days come back in week order, each once", async () => {
    const { dataset } = await runAt(WEEK_1, {
      completions: [listed({ days: ["Sun", "Wed", "Wed"], dateEvidence: "Wednesdays and Sundays, Oct. 7-28, 2026" })],
    });
    expect(dataset.events[0]!.days).toEqual(["Wed", "Sun"]);
  });

  it("days the date quote does not name are not taken, and the source's line says so", async () => {
    const { dataset, report } = await runAt(WEEK_1, { completions: [listed({ days: ["Thu", "Sun"] })] });
    expect(dataset.events[0]).toMatchObject({ status: "active" });
    expect(dataset.events[0]).not.toHaveProperty("days");
    expect(dataset.events[0]!.evidence).not.toHaveProperty("days");
    expect(report.sources[0]!.detail).toContain(`"Tower After Hours" on ${LIST_URL} named Thu, Sun as its days, which its date quote does not state; no days taken`);
  });

  it("weekends state Saturday and Sunday", async () => {
    const { dataset } = await runAt(WEEK_1, { completions: [listed({ days: ["Sat", "Sun"], dateEvidence: "Oct. 9 – Nov. 1 (Weekends) | 7:30 p.m." })] });
    expect(dataset.events[0]!.days).toEqual(["Sat", "Sun"]);
  });

  it("a weekday beside a date is the date's, not a day the run plays", async () => {
    const { dataset, report } = await runAt(WEEK_1, {
      completions: [listed({ days: ["Fri"], startDate: "2026-10-02", endDate: "2027-02-05", dateEvidence: "Fri, October 2, 2026 – Fri, February 5, 2027" })],
    });
    expect(dataset.events[0]).toMatchObject({ recurrence: "limited-run" });
    expect(dataset.events[0]).not.toHaveProperty("days");
    expect(report.sources[0]!.detail).toContain("does not state; no days taken");
  });

  it("every day of the week is no days", async () => {
    const { dataset, report } = await runAt(WEEK_1, {
      completions: [listed({ days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], dateEvidence: "Monday through Sunday, Oct. 7-28, 2026" })],
    });
    expect(dataset.events[0]).not.toHaveProperty("days");
    expect(report.sources[0]!.detail ?? "").not.toContain("no days taken");
  });

  it.each([
    ["a one-off", { endDate: null, endTime: null, dateEvidence: "Wednesday, Oct. 7, 2026 | 5:30-8 p.m." }, "one-off"],
    ["a recurring thing", { startDate: null, startTime: null, endDate: null, endTime: null, schedule: "Wednesdays, 5:30-8 p.m.", dateEvidence: "Wednesdays, 5:30-8 p.m." }, "recurring"],
  ])("%s takes no days, whatever the model says", async (_, overrides, recurrence) => {
    const { dataset, report } = await runAt(WEEK_1, { completions: [listed(overrides)] });
    expect(dataset.events[0]).toMatchObject({ recurrence });
    expect(dataset.events[0]).not.toHaveProperty("days");
    expect(report.sources[0]!.detail ?? "").not.toContain("no days taken");
  });

  it("an unverified reading carries no days", async () => {
    const { dataset } = await runAt(WEEK_1, { completions: [listed({ venue: null, venueEvidence: null })] });
    expect(dataset.events[0]).toMatchObject({ status: "unverified" });
    expect(dataset.events[0]).not.toHaveProperty("days");
  });

  it("a later reading of the list refreshes the days, and one without them drops them", async () => {
    const first = await runAt(WEEK_1);
    const moved = await runAt(WEEK_2, {
      dataset: first.dataset,
      completions: [listed({ days: ["Wed", "Thu"], dateEvidence: "Wednesdays and Thursdays, Oct. 7-28, 2026" })],
    });
    expect(moved.dataset.events[0]).toMatchObject({ id: first.dataset.events[0]!.id, days: ["Wed", "Thu"] });
    const dropped = await runAt(WEEK_2, { dataset: first.dataset, completions: [listed({ days: null })] });
    expect(dropped.dataset.events[0]).not.toHaveProperty("days");
    expect(dropped.dataset.events[0]!.evidence).not.toHaveProperty("days");
  });

  describe("beside the own-page read of a pick (#143)", () => {
    it("an own page giving no days leaves the list's, and its ticket page is not followed", async () => {
      const ticketed = { status: 200, body: OWN_PAGE.body.replace("Members free", `<a href="https://tickets.test/run/1">Get Tickets</a>`) };
      const { dataset, calls, report } = await runAt(WEEK_1, {
        pages: { [OWN_URL]: ticketed },
        completions: [listed(), ownPage({ daysLink: 1 })],
        curate: flagAll,
      });
      expect(dataset.events[0]).toMatchObject({
        dontMiss: true,
        days: ["Wed"],
        evidence: { days: { page: LIST_URL, quote: DATE_QUOTE } },
        ownPageRead: { page: OWN_URL, on: "2026-10-02" },
      });
      expect(calls.filter((c) => c.includes("tickets.test"))).toEqual([]);
      expect(report.ownPages[0]).toMatchObject({ source: "Picks", read: 1, dayed: 0 });
    });

    it("an own page whose days do not hold leaves the list's", async () => {
      const { dataset, report } = await runAt(WEEK_1, {
        completions: [listed(), ownPage({ days: ["Wed", "Thu"], daysEvidence: "Wednesdays and Thursdays after hours" })],
        curate: flagAll,
      });
      expect(dataset.events[0]).toMatchObject({ days: ["Wed"], evidence: { days: { page: LIST_URL, quote: DATE_QUOTE } } });
      expect(report.ownPages[0]!.problems).toEqual([expect.stringContaining("not on the page")]);
    });

    it("an own page stating the days gives them over the list's", async () => {
      const OWN_QUOTE = "Open Wednesdays and Thursdays after hours";
      const { dataset, report } = await runAt(WEEK_1, {
        pages: { [OWN_URL]: { status: 200, body: OWN_PAGE.body.replace("Members free", OWN_QUOTE) } },
        completions: [listed(), ownPage({ days: ["Wed", "Thu"], daysEvidence: OWN_QUOTE })],
        curate: flagAll,
      });
      expect(dataset.events[0]).toMatchObject({ days: ["Wed", "Thu"], evidence: { days: { page: OWN_URL, quote: OWN_QUOTE } } });
      expect(report.ownPages[0]).toMatchObject({ dayed: 1 });
    });

    it("a kept own-page read that gave no days takes the list's new reading of them", async () => {
      const first = await runAt(WEEK_1, { completions: [listed(), ownPage({ description: "An evening opening of the tower with drinks and music on its terrace." })], curate: flagAll });
      expect(first.dataset.events[0]).toMatchObject({ days: ["Wed"], ownPageRead: { page: OWN_URL } });
      const { dataset, report } = await runAt(WEEK_2, {
        dataset: first.dataset,
        completions: [listed({ days: ["Wed", "Thu"], dateEvidence: "Wednesdays and Thursdays, Oct. 7-28, 2026" })],
        curate: flagAll,
      });
      expect(dataset.events[0]).toMatchObject({ days: ["Wed", "Thu"], ownPageRead: { page: OWN_URL, on: "2026-10-02" } });
      expect(report.ownPages[0]).toMatchObject({ kept: 1 });
    });

    it("a kept own-page read that gave the days keeps them over the list's", async () => {
      const OWN_QUOTE = "Open Wednesdays and Thursdays after hours";
      const first = await runAt(WEEK_1, {
        pages: { [OWN_URL]: { status: 200, body: OWN_PAGE.body.replace("Members free", OWN_QUOTE) } },
        completions: [listed(), ownPage({ days: ["Wed", "Thu"], daysEvidence: OWN_QUOTE })],
        curate: flagAll,
      });
      const { dataset } = await runAt(WEEK_2, { dataset: first.dataset, completions: [listed()], curate: flagAll });
      expect(dataset.events[0]).toMatchObject({ days: ["Wed", "Thu"], evidence: { days: { page: OWN_URL, quote: OWN_QUOTE } } });
    });
  });
});

describe("statesDays", () => {
  it.each([
    ["Wednesdays, Oct. 7-28, 2026 | 5:30-8 p.m.", ["Wed"], true],
    ["Thursdays through Oct 25", ["Thu"], true],
    ["Fridays and Saturdays, Nov 6–21", ["Fri", "Sat"], true],
    ["Thursday–Sunday, Oct 14–Nov 1", ["Thu", "Fri", "Sat", "Sun"], true],
    ["Oct. 9 – Nov. 1 (Weekends) | 7:30 p.m.", ["Sat", "Sun"], true],
    ["Fri & Sat through Nov 1", ["Fri", "Sat"], true],
    ["Nov. 1 – Nov. 22: Sat & Sun, 9 a.m. – 3 p.m.", ["Sat", "Sun"], true],
    ["Fri & Sat 7:30pm, Oct 9 – Oct 31", ["Fri", "Sat"], true],
    ["Fri, October 2, 2026 – Fri, February 5, 2027", ["Fri"], false],
    ["Friday, Sept. 25 - Wednesday, Nov. 11", ["Fri", "Wed"], false],
    ["Sat 24 Oct – Sun 1 Nov", ["Sat", "Sun"], false],
    ["Oct 14 – Nov 1", ["Fri"], false],
    ["Wednesdays, Oct. 7-28", ["Wed", "Thu"], false],
  ])("%s states %s: %s", (quote, days, expected) => {
    expect(statesDays(quote, days as never)).toBe(expected);
  });
});

/** A season's market read as recurring though its date quote gives the span it runs (#218). */
describe("a recurring reading whose date quote gives a month-day span is that span (#218)", () => {
  const MERRY_QUOTE = "SATURDAYS & SUNDAYS\nNov 28th – Dec 20th | 10AM – 4PM";
  const pageWith = (quote: string): CannedPage => ({
    status: 200,
    body: `<html><body><div><a href="/events/tower-after-hours/">Tower After Hours</a> ${quote.replace("\n", "<br>")} · Powell Gardens</div></body></html>`,
  });
  const scheduled = (schedule: string, dateEvidence: string, overrides: Record<string, unknown> = {}) =>
    listed({ startDate: null, startTime: null, endDate: null, endTime: null, days: null, schedule, dateEvidence, ...overrides });

  it("a weekend market over a dated span is a limited run with its days, and the source's line says so", async () => {
    const { dataset, report } = await runAt(WEEK_1, {
      pages: { [LIST_URL]: pageWith(MERRY_QUOTE) },
      completions: [scheduled("Saturdays & Sundays, 10AM – 4PM", MERRY_QUOTE)],
    });
    expect(dataset.events[0]).toMatchObject({
      status: "active",
      recurrence: "limited-run",
      start: "2026-11-28",
      end: "2026-12-20",
      days: ["Sat", "Sun"],
      evidence: { date: MERRY_QUOTE, days: { page: LIST_URL, quote: MERRY_QUOTE } },
    });
    expect(dataset.events[0]).not.toHaveProperty("schedule");
    expect(report.sources[0]!.detail).toContain(
      `"Tower After Hours" on ${LIST_URL} was given a schedule, but its date quote gives the span 2026-11-28 to 2026-12-20; read as that span`,
    );
  });

  it("a season named by months alone stays recurring", async () => {
    const quote = "EVERY SUNDAY | 8AM - 3PM: Curated, outdoor street fair - April thru October!";
    const { dataset, report } = await runAt(WEEK_1, {
      pages: { [LIST_URL]: pageWith(quote) },
      completions: [scheduled("Every Sunday, 8AM - 3PM, April thru October", quote)],
    });
    expect(dataset.events[0]).toMatchObject({ recurrence: "recurring", schedule: "Every Sunday, 8AM - 3PM, April thru October" });
    expect(dataset.events[0]).not.toHaveProperty("start");
    expect(report.sources[0]!.detail ?? "").not.toContain("read as that span");
  });

  // A week of the month is not something days can say, so a run between the dates would be on every night of them (#266).
  it("a monthly show billed over dated years stays recurring on its schedule (#266)", async () => {
    const quote = "Fri , October 2, 2026 – Fri , February 5, 2027";
    const { dataset, report } = await runAt(WEEK_1, {
      pages: { [LIST_URL]: pageWith(quote) },
      completions: [scheduled("First Friday of the month", quote)],
    });
    expect(dataset.events[0]).toMatchObject({ status: "active", recurrence: "recurring", schedule: "First Friday of the month", evidence: { date: quote } });
    expect(dataset.events[0]).not.toHaveProperty("start");
    expect(dataset.events[0]).not.toHaveProperty("end");
    expect(report.sources[0]!.detail ?? "").not.toContain("read as that span");
  });

  it.each(["every second Saturday", "First-Friday Nights", "The last Sunday of each month", "3rd Thursdays, 7pm", "First & Third Fridays"])(
    "a schedule naming a week of the month, %s, stays recurring over a dated span (#266)",
    async (schedule) => {
      const { dataset } = await runAt(WEEK_1, {
        pages: { [LIST_URL]: pageWith(MERRY_QUOTE) },
        completions: [scheduled(schedule, MERRY_QUOTE)],
      });
      expect(dataset.events[0]).toMatchObject({ recurrence: "recurring", schedule });
      expect(dataset.events[0]).not.toHaveProperty("start");
    },
  );

  it("a dated row among a market's hours by season stays recurring (#221)", async () => {
    const quote = "Farmers Market Hours by Season: April–November: Sat & Sun, 8:00 a.m. – 3:00 p.m. Nov. 1 – Nov. 22: Sat & Sun, 9:00 a.m. – 3:00 p.m.";
    const { dataset, report } = await runAt(WEEK_1, {
      pages: { [LIST_URL]: pageWith(quote) },
      completions: [scheduled("Sat & Sun, 9:00 a.m. – 3:00 p.m.", quote)],
    });
    expect(dataset.events[0]).toMatchObject({ status: "active", recurrence: "recurring", schedule: "Sat & Sun, 9:00 a.m. – 3:00 p.m." });
    expect(dataset.events[0]).not.toHaveProperty("start");
    expect(report.sources[0]!.detail ?? "").not.toContain("read as that span");
  });

  it("a quote with two spans is left as the model read it", async () => {
    const quote = "Saturdays, Nov 7 – Nov 21 and Dec 5 – Dec 19";
    const { dataset } = await runAt(WEEK_1, {
      pages: { [LIST_URL]: pageWith(quote) },
      completions: [scheduled("Saturdays", quote)],
    });
    expect(dataset.events[0]).toMatchObject({ recurrence: "recurring", schedule: "Saturdays" });
  });
});

describe("quotedSpan", () => {
  const today = "2026-10-23";
  it.each([
    ["SATURDAYS & SUNDAYS Nov 28th – Dec 20th | 10AM – 4PM", { start: "2026-11-28", end: "2026-12-20" }],
    ["Nov. 1 – Nov. 22: Sat & Sun, 9 a.m. – 3 p.m.", { start: "2026-11-01", end: "2026-11-22" }],
    ["Wednesdays, Oct. 7-28 | 5:30-8 p.m.", { start: "2026-10-07", end: "2026-10-28" }],
    ["Saturdays, December 5 through January 9", { start: "2026-12-05", end: "2027-01-09" }],
    ["Fri , October 2, 2026 – Fri , February 5, 2027", { start: "2026-10-02", end: "2027-02-05" }],
    ["Sundays, Oct 18 to Nov 1, 2026", { start: "2026-10-18", end: "2026-11-01" }],
    ["Weekends, Jan 9 – Feb 28", { start: "2027-01-09", end: "2027-02-28" }],
    ["Weekends, Sept 19 – Oct 25", { start: "2026-09-19", end: "2026-10-25" }],
  ])("%s is %o", (quote, span) => {
    expect(quotedSpan(quote, today)).toEqual(span);
  });

  it("a leap day the year before lacks is read in its own year", () => {
    expect(quotedSpan("Feb 29 – Mar 5", "2028-02-01")).toEqual({ start: "2028-02-29", end: "2028-03-05" });
  });

  it.each([
    "EVERY SUNDAY | 8AM - 3PM - April thru October!",
    "SATURDAYS & SUNDAYS, APRIL – OCTOBER 9:00 A.M. – 3:00 P.M.",
    "Every Second Friday, 5 to 8 PM",
    "Saturdays, Nov 7 – Nov 21 and Dec 5 – Dec 19",
    "Nov 30 – Nov 31",
    "Dec 28 – 3",
    "Sept 1 – Sept 30",
    "April–November: Sat & Sun, 8:00 a.m. – 3:00 p.m. Nov. 1 – Nov. 22: Sat & Sun, 9:00 a.m. – 3:00 p.m.",
    "Nov. 1 – Nov. 22: Sat & Sun, 9 a.m. – 3 p.m. Jan–Feb: Saturdays only",
    // A months-only season anywhere in the quote turns the backstop off, even beside a real run: it stays as the model read it.
    "Holiday Market, Nov–Dec: Saturdays, Nov 28 – Dec 20",
  ])("%s gives no span", (quote) => {
    expect(quotedSpan(quote, today)).toBeUndefined();
  });
});
