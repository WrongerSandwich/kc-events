import { describe, expect, it } from "vitest";
import { weekday } from "../src/lib/dates";
import { holidayAhead, HOLIDAYS } from "../src/lib/holidays";
import { event } from "./fixtures/event";

const nye = event({ start: "2026-12-31T21:00:00-06:00" });
const line = { text: "New Year's Eve, Thu Dec 31: what's on", href: "/explore?when=2026-12-31..2026-12-31" };

describe("holidayAhead", () => {
  it("names a holiday from a week before it through the day itself", () => {
    expect(holidayAhead([nye], "2026-12-23")).toBeUndefined();
    expect(holidayAhead([nye], "2026-12-24")).toEqual(line);
    expect(holidayAhead([nye], "2026-12-31")).toEqual({ ...line, text: "New Year's Eve, today: what's on" });
    expect(holidayAhead([nye], "2027-01-01")).toBeUndefined();
  });

  it("says nothing of a day with no event of its own, whatever run is open through it", () => {
    const run = event({ recurrence: "limited-run", start: "2026-12-01", end: "2027-01-10" });
    expect(holidayAhead([run], "2026-12-28")).toBeUndefined();
    expect(holidayAhead([event({ start: "2026-12-30", end: "2027-01-01" })], "2026-12-28")).toEqual(line);
  });

  it("puts Martin Luther King Jr. Day on the third Monday of January", () => {
    const mlk = HOLIDAYS[0]!;
    expect(["2026", "2027", "2028", "2029"].map(mlk.day)).toEqual(["2026-01-19", "2027-01-18", "2028-01-17", "2029-01-15"]);
    for (let y = 2026; y < 2060; y++) expect(weekday(mlk.day(String(y)))).toBe(1);
  });
});
