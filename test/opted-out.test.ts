import { describe, expect, it } from "vitest";
import { parseConfig } from "../src/config.js";
import { emptyDataset, parseDataset, type Dataset, type Event } from "../src/dataset.js";
import { expireOptedOut } from "../src/expiry.js";
import type { CompletionResult } from "../src/ports.js";
import { renderReportMarkdown } from "../src/report.js";
import { optedOutPages, optedOutVenue } from "../src/taxonomy.js";
import { testConfig } from "./fakes/config.js";
import { candidateAt, knuckleheads, PAGE, reply, source, WEEK_1, WEEK_2 } from "./fakes/fixtures.js";
import type { CannedPage } from "./fakes/ports.js";
import { runWith } from "./fakes/run.js";

describe("venues that asked not to be listed (ADR 0018)", () => {
  const calendar = knuckleheads.urls[0]!;
  const other = source("Other", { neighborhood: "Crossroads" });
  const show = (overrides: Parameters<typeof candidateAt>[1] = {}) => candidateAt(knuckleheads, { startDate: "2026-12-12", dateEvidence: "Sat, Dec 12 · Show 8:00 PM", ...overrides });
  const optedOut = testConfig({ optedOutVenues: ["Midwest Trust Center"], venueAliases: { "Midwest Trust Center": ["Yardley Hall"] } });
  const runAt = (now: Date, dataset: Dataset, page: CannedPage, completions: CompletionResult[], config = optedOut) =>
    runWith(now, dataset, { sources: [knuckleheads, other], pages: { [calendar]: page, [other.urls[0]!]: PAGE }, completions, config });
  const storedAs = async (overrides: Partial<Event>) => {
    const first = await runAt(WEEK_1, emptyDataset(), PAGE, [reply(show()), reply()], testConfig());
    return { ...first.dataset, events: first.dataset.events.map((e) => ({ ...e, ...overrides })) };
  };
  const FORBIDDEN: CannedPage = { status: 403, body: "Forbidden" };

  it("a venue is matched as event identity matches venues: by its aliases and its longer forms", () => {
    expect(optedOutVenue("Midwest Trust Center", optedOut)).toBe(true);
    expect(optedOutVenue("Yardley Hall", optedOut)).toBe(true);
    expect(optedOutVenue("Midwest Trust Center at Johnson County Community College", optedOut)).toBe(true);
    expect(optedOutVenue("Knuckleheads", optedOut)).toBe(false);
    expect(optedOutVenue(undefined, optedOut)).toBe(false);
    expect(parseConfig({}).optedOutVenues).toEqual([]);
  });

  it("a reading at one is dropped and counted, whatever source lists it", async () => {
    const readings = reply(show({ title: "Skerryvore", venue: "Yardley Hall", venueEvidence: "Yardley Hall, 1 Main St" }), show());

    const result = await runAt(WEEK_1, emptyDataset(), PAGE, [readings, reply()]);

    expect(result.dataset.events.map((e) => e.title)).toEqual(["Big Show"]);
    expect(result.report.counts).toMatchObject({ new: 1, optedOut: 1 });
    expect(renderReportMarkdown(result.report)).toContain("| Dropped: venue asked not to be listed | 1 |");
  });

  it("a stored event at one is expired as opted-out, before the readings merge", async () => {
    const stored = await storedAs({ venue: "Midwest Trust Center at Johnson County Community College" });

    const second = await runAt(WEEK_2, stored, FORBIDDEN, [reply()]);

    expect(second.dataset.events[0]).toMatchObject({ status: "expired", expiryReason: "opted-out" });
    expect(second.report.counts.expired["opted-out"]).toBe(1);
    expect(renderReportMarkdown(second.report)).toContain("| Expired: opted-out | 1 |");
  });

  it("one held for promotion is expired and no longer held, so the dataset still parses", async () => {
    const held = await storedAs({ venue: "Yardley Hall", status: "unverified", heldForPromotion: true, primaryUrl: "https://museum.test/events", lead: { lane: "discovery", query: "talks in Kansas City" } });

    const second = await runAt(WEEK_2, held, FORBIDDEN, [reply()]);

    expect(second.dataset.events[0]).toMatchObject({ status: "expired", expiryReason: "opted-out" });
    expect(second.dataset.events[0]).not.toHaveProperty("heldForPromotion");
    expect(parseDataset(second.dataset)).toEqual(second.dataset);
  });

  it("releases a hold itself, for the expiry after the own-page pass", () => {
    const held = { id: "evt_000000000001", status: "unverified", heldForPromotion: true, venue: "Yardley Hall" } as unknown as Event;
    expect(expireOptedOut(held, optedOut)).not.toHaveProperty("heldForPromotion");
  });

  it("the midweek re-verification expires one too, and reads no page to do it", async () => {
    const stored = await storedAs({ venue: "Yardley Hall" });

    const midweek = await runWith(new Date("2026-12-10T12:00:00Z"), stored, { sources: [knuckleheads, other], pages: {}, completions: [], config: optedOut, reverifyOnly: { days: 10 } });

    expect(midweek.dataset.events[0]).toMatchObject({ status: "expired", expiryReason: "opted-out" });
    expect(midweek.report.reverification.pagesRead).toBe(0);
  });

  it("a record read from the venue's own listing is the venue's, whatever venue the page gave it", async () => {
    const center = source("Midwest Trust Center", { listedAt: "https://www.jccc.edu/midwest-trust-center/events/" });
    expect(optedOutPages({ sources: [knuckleheads, center] }, optedOut)).toEqual([...center.urls, center.listedAt]);
    expect(optedOutPages({ sources: [knuckleheads, center] }, testConfig())).toEqual([]);
    const stored = await storedAs({});
    const fromCenter = (id: string, primaryUrl: string, rest: Partial<Event>) => ({ ...stored.events[0]!, id, primaryUrl, venue: "Johnson County Community College", ...rest });
    const dataset = {
      ...stored,
      events: [
        ...stored.events,
        fromCenter("evt_0000000000c1", center.listedAt!, { status: "expired", expiryReason: "past" }),
        fromCenter("evt_0000000000c2", center.urls[0]!, { title: "Japan Festival", status: "unverified" }),
        fromCenter("evt_0000000000c3", center.listedAt!, { status: "expired", expiryReason: "duplicate", duplicateOf: stored.events[0]!.id }),
      ],
    } as Dataset;

    const second = await runWith(WEEK_2, dataset, { sources: [knuckleheads, other, center], pages: { [calendar]: FORBIDDEN, [other.urls[0]!]: PAGE, [center.urls[0]!]: PAGE }, completions: [reply(), reply()], config: optedOut });

    const byId = new Map(second.dataset.events.map((e) => [e.id, e]));
    expect(byId.get("evt_0000000000c1")).toMatchObject({ status: "expired", expiryReason: "opted-out" });
    expect(byId.get("evt_0000000000c2")).toMatchObject({ status: "expired", expiryReason: "opted-out" });
    // A duplicate keeps its reason and where it points; the record it was folded into decides it.
    expect(byId.get("evt_0000000000c3")).toMatchObject({ expiryReason: "duplicate" });
    expect(byId.get(stored.events[0]!.id)?.expiryReason).not.toBe("opted-out");
    expect(parseDataset(second.dataset)).toEqual(second.dataset);
  });

  it("a page listing an event expired as opted-out does not bring it back, and the record is named", async () => {
    const stored = await storedAs({ status: "expired", expiryReason: "opted-out" });

    const second = await runAt(WEEK_2, stored, PAGE, [reply(show()), reply()]);

    expect(second.dataset.events).toHaveLength(1);
    expect(second.dataset.events[0]).toMatchObject({ status: "expired", expiryReason: "opted-out" });
    expect(second.report.counts).toMatchObject({ new: 0, updated: 0, optedOut: 1 });
    expect(second.report.skippedAsExpired).toEqual([{ title: "Big Show", primaryUrl: calendar, reason: "opted-out" }]);
  });
});
