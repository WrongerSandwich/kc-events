import { describe, expect, it } from "vitest";
import { addDays } from "../src/lib/dates";
import { sheetOf } from "../src/lib/sheet";
import { event } from "./fixtures/event";

const DATE = "2026-12-31"; // a Thursday, and New Year's Eve
const show = (id: string, day: string, over: Parameters<typeof event>[0] = {}) => event({ id, title: `Show ${id}`, venue: `Venue ${id}`, start: `${day}T19:00:00-06:00`, ...over });
const edition = (events: ReturnType<typeof event>[]) => ({ date: DATE, events, fresh: [], unlinked: [] });
const busy = Array.from({ length: 7 }, (_, d) => Array.from({ length: 25 }, (_, i) => show(`${d}-${i}`, addDays(DATE, d)))).flat();

describe("the printed sheet", () => {
  it("has the whole of a thin week", () => {
    const sheet = sheetOf(edition([show("a", DATE), show("b", "2027-01-02"), show("pick", "2027-01-03", { dontMiss: true })]));
    expect(sheet.picks.map((e) => e.id)).toEqual(["pick"]);
    // A pick is said once, at the top, and not again under its day.
    expect(sheet.days.map((d) => [d.heading, d.rows.map((r) => r.event.id)])).toEqual([["New Year’s Eve, Thu Dec 31", ["a"]], ["Saturday, January 2", ["b"]]]);
    expect(sheet.listed).toBe(3);
  });

  it("takes from every day of a busy week, more from the weekend and a named day, and leaves the rest", () => {
    const sheet = sheetOf(edition(busy));
    const rows = sheet.days.map((d) => d.rows.length);
    expect(sheet.days).toHaveLength(7);
    expect(Math.min(...rows)).toBeGreaterThanOrEqual(1);
    expect(rows[0]!).toBeGreaterThan(rows[5]!); // New Year's Eve over the Tuesday
    expect(rows[2]!).toBeGreaterThan(rows[5]!); // Saturday over the Tuesday
    expect(rows.reduce((a, b) => a + b)).toBeLessThan(40);
    expect(sheet.listed).toBe(175);
  });

  it("holds fewer events when their titles run long", () => {
    const count = (events: typeof busy) => sheetOf(edition(events)).days.reduce((n, d) => n + d.rows.length, 0);
    expect(count(busy.map((e) => ({ ...e, title: `${e.title} ${"and a very long name ".repeat(5)}` })))).toBeLessThan(count(busy));
  });
});
