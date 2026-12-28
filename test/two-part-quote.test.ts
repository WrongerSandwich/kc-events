import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { emptyDataset } from "../src/dataset.js";
import { MAX_QUOTE } from "../src/extraction.js";
import type { CannedPage } from "./fakes/ports.js";
import { runWith } from "./fakes/run.js";
import { candidateAt, reply, source, storedEvent } from "./fakes/fixtures.js";

/** NOMADA's calendar as the browser rendered it on 2026-12-13: MACBETH one row per performance, Jan 17 to 31, other shows' rows between. */
const NOMADA: CannedPage = { status: 200, body: readFileSync(new URL("./fixtures/pages/nomada.html", import.meta.url), "utf8") };
const ferns = source("In the Lowest Ferns", { urls: ["https://nomada-us.com/events/"], neighborhood: "East Bottoms" });
const CALENDAR_URL = ferns.urls[0]!;
/** The run's day, a Sunday: the calendar's first rows are this week, Macbeth's five weeks on. */
const RUN_DAY = new Date("2026-12-13T12:15:00Z");

const TWO_PART = "Jan 17, 2027\nMACBETH … Jan 31, 2027\nMACBETH";
const macbeth = (overrides: Record<string, unknown> = {}) =>
  candidateAt(ferns, {
    title: "Macbeth",
    startDate: "2027-01-17",
    startTime: null,
    endDate: "2027-01-31",
    venue: "In the Lowest Ferns",
    dateEvidence: TWO_PART,
    venueEvidence: "IN THE LOWEST FERNS by NOMADA",
    description: "Performances Jan 17, 20, 21, 24, 27, 28, 30 and 31.",
    ...overrides,
  });
/** Macbeth as the dataset holds it after a run that read it with the two-part quote. */
const storedMacbeth = () =>
  storedEvent("Macbeth", {
    primaryUrl: CALENDAR_URL,
    venue: "In the Lowest Ferns",
    start: "2027-01-17",
    end: "2027-01-31",
    recurrence: "limited-run",
    lead: { lane: "registry", source: ferns.name },
    evidence: { date: TWO_PART, venue: "IN THE LOWEST FERNS by NOMADA" },
  });
const runOver = (candidate: Record<string, unknown>, dataset = emptyDataset(), page = NOMADA) =>
  runWith(RUN_DAY, dataset, { sources: [ferns], pages: { [CALENDAR_URL]: page }, completions: [reply(candidate)], pagesCarryQuotes: false });

/** A run listed one row per performance, cited by its first row and its last (#337). */
describe("a two-part date quote", () => {
  it("makes a run read from its first row to its last one active limited run", async () => {
    const { dataset, report } = await runOver(macbeth());

    expect(dataset.events).toHaveLength(1);
    expect(dataset.events[0]).toMatchObject({
      title: "Macbeth",
      status: "active",
      recurrence: "limited-run",
      start: "2027-01-17",
      end: "2027-01-31",
      evidence: { date: TWO_PART },
    });
    expect(dataset.events[0]).not.toHaveProperty("days");
    expect(report.counts.quoteNotOnPage).toBe(0);
  });

  it("cites a run's last few nights too, once its earlier rows are gone, though so short a span is a one-off", async () => {
    const tail = "Jan 28, 2027\nMACBETH … Jan 31, 2027\nMACBETH";

    const { dataset } = await runOver(macbeth({ startDate: "2027-01-28", dateEvidence: tail }));

    expect(dataset.events[0]).toMatchObject({ status: "active", recurrence: "one-off", start: "2027-01-28", end: "2027-01-31", evidence: { date: tail } });
  });

  it.each([
    ["on a single day", { endDate: null }, "a two-part quote on a single day"],
    ["on a recurring thing", { startDate: null, endDate: null, schedule: "Most nights in January" }, "a two-part quote on a recurring event"],
    ["with its parts out of order", { dateEvidence: "Jan 31, 2027\nMACBETH … Jan 17, 2027\nMACBETH" }, "which is not on the page"],
    ["with a part not on the page", { dateEvidence: "Jan 17, 2027\nMACBETH … Feb 1, 2027\nMACBETH" }, "which is not on the page"],
    ["with a part that does not name the title", { dateEvidence: "Jan 17, 2027\nMACBETH … Jan 31, 2027" }, "a part that does not name its title"],
    ["whose first part is not its start", { startDate: "2027-01-20" }, "not its first and last dates"],
    ["whose last part is not its end", { endDate: "2027-01-30" }, "not its first and last dates"],
  ])("is refused %s, as a quote not on the page is", async (_, overrides, why) => {
    const { dataset, report } = await runOver(macbeth(overrides));

    expect(dataset.events[0]).toMatchObject({ status: "unverified" });
    expect(report.counts.quoteNotOnPage).toBe(1);
    expect(report.sources[0]!.detail).toContain(`"Macbeth" on ${CALENDAR_URL} quoted "Jan`);
    expect(report.sources[0]!.detail).toContain(why);
  });

  /** The Comedy Club's list on 2026-12-21: the dates are in its event data, one line per show, which the reader writes in figures. */
  describe("over a page's event data", () => {
    const club = source("The Comedy Club of Kansas City", { urls: ["https://www.thecomedyclubkc.com/events"], neighborhood: "East Bottoms" });
    const show = (name: string, startDate: string) => ({ "@type": "ComedyEvent", name, startDate, location: { name: "The Comedy Club of Kansas City" } });
    const shows = [
      show("Emma Willmann", "2027-01-08T18:00:00-06:00"),
      show("Emma Willmann", "2027-01-08T20:30:00-06:00"),
      show("Emma Willmann", "2027-01-09T18:00:00-06:00"),
      show("Emma Willmann", "2027-01-09T20:30:00-06:00"),
    ];
    const page: CannedPage = { status: 200, body: `<html><body><p>Comedy</p><script type="application/ld+json">${JSON.stringify(shows)}</script></body></html>` };
    const quote = "Emma Willmann | starts 2027-01-08 18:00 … Emma Willmann | starts 2027-01-09 20:30";
    const willmann = (overrides: Record<string, unknown> = {}) =>
      candidateAt(club, {
        title: "Emma Willmann",
        startDate: "2027-01-08",
        startTime: "18:00",
        endDate: "2027-01-09",
        venue: "The Comedy Club of Kansas City",
        dateEvidence: quote,
        venueEvidence: "at The Comedy Club of Kansas City",
        ...overrides,
      });
    const read = (candidate: Record<string, unknown>) =>
      runWith(new Date("2026-12-21T12:15:00Z"), emptyDataset(), { sources: [club], pages: { [club.urls[0]!]: page }, completions: [reply(candidate)], pagesCarryQuotes: false });

    it("cites a weekend whose rows give their dates in figures", async () => {
      const { dataset, report } = await read(willmann());

      expect(report.counts.quoteNotOnPage).toBe(0);
      expect(dataset.events).toHaveLength(1);
      expect(dataset.events[0]).toMatchObject({ title: "Emma Willmann", status: "active", end: "2027-01-09", evidence: { date: quote } });
    });

    it.each([
      ["start", { startDate: "2027-01-07" }],
      ["end", { endDate: "2027-01-10" }],
      ["year", { startDate: "2026-01-08" }],
    ])("is still refused when the figures are not its %s", async (_, overrides) => {
      const { dataset, report } = await read(willmann(overrides));

      expect(report.counts.quoteNotOnPage).toBe(1);
      expect(report.sources[0]!.detail).toContain("not its first and last dates");
      expect(dataset.events.filter((e) => e.status === "active")).toHaveLength(0);
    });
  });

  /** The Mavericks' schedule on 2026-12-28: three home games on three days, too long for one quote, a theme night naming the teams below its puck drop. */
  describe("over a home series", () => {
    const club = source("Kansas City Mavericks", { urls: ["https://kcmavericks.com/"], neighborhood: "East Bottoms", kind: "sports" });
    const teams = "Cable Dahmer Arena\nRC\nRapid City Rush\nat\nKC\nKansas City Mavericks";
    const first = "Friday,\nJanuary 29th, 2027\nRapid City Rush @ Kansas City Mavericks\nPuck Drops:\n7:05 PM CT";
    const last = "Sunday,\nJanuary 31st, 2027\nSensory Sunday\nPuck Drops:\n4:05 PM CT";
    const page: CannedPage = { status: 200, body: `<html><body><pre>${first}\n${teams}\nSaturday,\nJanuary 30th, 2027\nFirst Responders Night\n${"x".repeat(MAX_QUOTE)}\n${last}\n${teams}</pre></body></html>` };
    const read = (dateEvidence: string) =>
      runWith(new Date("2026-12-28T12:17:00Z"), emptyDataset(), {
        sources: [club],
        pages: { [club.urls[0]!]: page },
        completions: [
          reply(
            candidateAt(club, {
              title: "Kansas City Mavericks vs Rapid City Rush",
              startDate: "2027-01-29",
              startTime: "19:05",
              endDate: "2027-01-31",
              venue: "Cable Dahmer Arena",
              dateEvidence,
              venueEvidence: "Cable Dahmer Arena",
            }),
          ),
        ],
        pagesCarryQuotes: false,
      });

    it("cites it by its first game and its last, each naming both teams", async () => {
      const quote = `${first} … ${last}\n${teams}`;

      const { dataset, report } = await read(quote);

      expect(report.counts.quoteNotOnPage).toBe(0);
      expect(dataset.events[0]).toMatchObject({ status: "active", start: "2027-01-29T19:05:00-06:00", end: "2027-01-31", evidence: { date: quote } });
    });

    it("is refused when a part names neither the game nor both teams", async () => {
      const { dataset, report } = await read(`${first} … ${last}`);

      expect(report.sources[0]!.detail).toContain("a part that does not name its title");
      expect(dataset.events[0]).toMatchObject({ status: "unverified" });
    });
  });

  it("is held to the cap part by part, not as a whole", async () => {
    const filler = "x".repeat(MAX_QUOTE - 40);
    const first = `Jan 17, 2027\nMACBETH ${filler}`;
    const last = `Jan 31, 2027\nMACBETH ${filler}`;
    const page: CannedPage = { status: 200, body: `<html><body><div>${first}</div><div>Jan 22, 2027 Something else</div><div>${last}</div><div>IN THE LOWEST FERNS by NOMADA</div></body></html>` };
    const joined = `${first} … ${last}`;
    expect(joined.length).toBeGreaterThan(MAX_QUOTE);

    const { dataset, report } = await runOver(macbeth({ dateEvidence: joined }), emptyDataset(), page);

    expect(report.counts.overCap).toBe(0);
    expect(dataset.events[0]).toMatchObject({ status: "active", evidence: { date: joined } });
  });

  it("is dropped at the cap when a part runs past it", async () => {
    const { report } = await runOver(macbeth({ dateEvidence: `Jan 17, 2027\nMACBETH ${"x".repeat(MAX_QUOTE)} … Jan 31, 2027\nMACBETH` }));

    expect(report.counts.overCap).toBe(1);
  });

  it("past the cap is never one quote, though the page has it whole", async () => {
    const filler = "x".repeat(MAX_QUOTE - 40);
    const whole = `Big Show Tue, Jan 5, 2027 ${filler} … ${filler}`;
    const page: CannedPage = { status: 200, body: `<html><body><div>${whole}</div><div>IN THE LOWEST FERNS by NOMADA</div></body></html>` };

    const { dataset, report } = await runOver(macbeth({ title: "Big Show", startDate: "2027-01-05", endDate: null, dateEvidence: whole }), emptyDataset(), page);

    expect(dataset.events[0]).toMatchObject({ status: "unverified" });
    expect(report.counts.quoteNotOnPage).toBe(1);
  });

  it("stored on a run is kept over another quote of the run, while both its parts are still on the page", async () => {
    const known = storedMacbeth();
    const fuller = "Jan 17, 2027\nMACBETH\nIN THE LOWEST FERNS by NOMADA … Jan 31, 2027\nMACBETH\nIN THE LOWEST FERNS by NOMADA";

    const { dataset: after } = await runOver(macbeth({ dateEvidence: fuller }), { ...emptyDataset(), events: [known] });

    expect(after.events.find((e) => e.id === known.id)).toMatchObject({ status: "active", evidence: { date: TWO_PART } });
  });

  it("stored on a run keeps the run on its citation when a reading's quote is not on the page", async () => {
    const known = storedMacbeth();

    const { dataset: after, report } = await runOver(macbeth({ dateEvidence: "January 17 through 31" }), { ...emptyDataset(), events: [known] });

    expect(after.events.find((e) => e.id === known.id)).toMatchObject({ status: "active", evidence: { date: TWO_PART } });
    expect(report.counts.keptOnStoredCitation).toBe(1);
  });
});
