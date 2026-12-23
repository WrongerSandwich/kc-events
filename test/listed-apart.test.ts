import { describe, expect, it } from "vitest";
import { emptyDataset } from "../src/dataset.js";
import { findMatch, sameEvent } from "../src/identity.js";
import { candidateAt, reply, source } from "./fakes/fixtures.js";
import type { CannedPage } from "./fakes/ports.js";
import { runWith } from "./fakes/run.js";

const VENUE = "The Comedy Club of Kansas City";
const club = source(VENUE, { urls: ["https://www.thecomedyclubkc.com/events"], neighborhood: "East Bottoms" });
const LIST = club.urls[0]!;

/** The club's New Year's Eve show and the same comic's own nights after it, as its list gave them on 2026-12-21. */
const nye = { primaryUrl: LIST, title: "J. Chris Newberg Comedy & Jazz NYE", venue: VENUE, start: "2026-12-31T18:00:00-06:00", eventUrl: `${LIST}/147724` };
const nights = { primaryUrl: LIST, title: "J. Chris Newberg", venue: VENUE, start: "2027-01-01T19:00:00-06:00", end: "2027-01-02", eventUrl: `${LIST}/147725` };

describe("two listings one page keeps apart (#352)", () => {
  it("are two events under two titles, on two dates, with two own pages", () => {
    expect(findMatch(nights, [nye], {})).toBeUndefined();
    expect(findMatch(nye, [nights], {})).toBeUndefined();
    expect(sameEvent(nye, nights, [nye, nights], {})).toBe(false);
  });

  it.each([
    ["one title", { title: nye.title }],
    ["one date", { start: "2026-12-31T20:30:00-06:00", end: undefined }],
    ["one own page", { eventUrl: nye.eventUrl }],
    ["no own page on one of them", { eventUrl: undefined }],
    ["two primary pages", { primaryUrl: "https://promoter.test/shows" }],
  ])("are still one event with %s", (_, overrides) => {
    expect(findMatch({ ...nights, ...overrides }, [nye], {})).toBe(nye);
  });

  it("are both stored from one reading, and both kept the week after", async () => {
    const show = (name: string, startDate: string, url: string) => ({ "@type": "ComedyEvent", name, startDate, url, location: { name: VENUE } });
    const data = [
      show(nye.title, "2026-12-31T18:00:00-06:00", nye.eventUrl),
      show(nights.title, "2027-01-01T19:00:00-06:00", nights.eventUrl),
      show(nights.title, "2027-01-02T20:30:00-06:00", nights.eventUrl),
    ];
    const page: CannedPage = {
      status: 200,
      body: `<html><body><a href="${nye.eventUrl}">${nye.title.replace("&", "&amp;")}</a> <a href="${nights.eventUrl}">${nights.title}</a><script type="application/ld+json">${JSON.stringify(data)}</script></body></html>`,
    };
    const at = (overrides: Record<string, unknown>) => candidateAt(club, { venue: VENUE, venueEvidence: `at ${VENUE}`, ...overrides });
    const reading = () =>
      reply(
        at({ title: nye.title, startDate: "2026-12-31", startTime: "18:00", eventLink: 1, dateEvidence: "starts 2026-12-31 18:00" }),
        at({ title: nights.title, startDate: "2027-01-01", startTime: "19:00", endDate: "2027-01-02", eventLink: 2, dateEvidence: "J. Chris Newberg | starts 2027-01-01 19:00 … J. Chris Newberg | starts 2027-01-02 20:30" }),
      );
    const runOn = (day: string, dataset = emptyDataset()) =>
      runWith(new Date(day), dataset, { sources: [club], pages: { [LIST]: page }, completions: [reading()], pagesCarryQuotes: false });
    const stored = (dataset: Awaited<ReturnType<typeof runOn>>["dataset"]) => dataset.events.map((e) => [e.title, e.status, e.start!.slice(0, 10), e.end?.slice(0, 10)]);
    const both = [
      [nye.title, "active", "2026-12-31", undefined],
      [nights.title, "active", "2027-01-01", "2027-01-02"],
    ];

    const first = await runOn("2026-12-21T12:15:00Z");
    expect(stored(first.dataset)).toEqual(both);
    const second = await runOn("2026-12-28T12:15:00Z", first.dataset);
    expect(stored(second.dataset)).toEqual(both);
    expect(second.dataset.events.map((e) => e.id)).toEqual(first.dataset.events.map((e) => e.id));
  });
});
