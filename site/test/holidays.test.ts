import { describe, expect, it } from "vitest";
import { weekday } from "../src/lib/dates";
import { HOLIDAYS } from "../src/lib/holidays";

describe("HOLIDAYS", () => {
  it("puts Martin Luther King Jr. Day on the third Monday of January", () => {
    const mlk = HOLIDAYS[0]!;
    expect(["2026", "2027", "2028", "2029"].map(mlk.day)).toEqual(["2026-01-19", "2027-01-18", "2028-01-17", "2029-01-15"]);
    for (let y = 2026; y < 2060; y++) expect(weekday(mlk.day(String(y)))).toBe(1);
  });
});
