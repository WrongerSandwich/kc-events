import { describe, expect, it } from "vitest";
import { anchorDate, bucketDontMiss, closingLine, horizon, horizonBounds, horizonHeading, HORIZONS } from "../src/lib/horizon";
import { isOnNowPick, onNowPicks, rowWhen } from "../src/lib/front-rows";
import { events } from "../src/generated/events";
import { meta } from "../src/generated/meta";
import { isDated, isPast } from "../src/lib/events";
import { matches } from "../src/lib/filter";
import { DEFAULT_FILTERS } from "../src/lib/query";
import { addDays } from "../src/lib/dates";
import { event } from "./fixtures/event";

describe("horizon", () => {
  it("bounds the first bucket at the coming Sunday and the second at today plus fourteen", () => {
    expect(horizonBounds("2026-10-05")).toEqual({ sunday: "2026-10-11", twoWeeks: "2026-10-19" });
    expect(horizonBounds("2026-10-11")).toEqual({ sunday: "2026-10-11", twoWeeks: "2026-10-25" });
    expect(horizonBounds("2026-12-30")).toEqual({ sunday: "2027-01-03", twoWeeks: "2027-01-13" });
    // The DST Sunday: clocks fall back at 2:00 on 2026-11-01; date arithmetic must not shift a day.
    expect(horizonBounds("2026-11-01")).toEqual({ sunday: "2026-11-01", twoWeeks: "2026-11-15" });
  });

  it("heads the first bucket by weekday, every day of the week, always with dates", () => {
    expect(horizonHeading("through-sunday", "2026-10-05")).toBe("This week, Oct 5–11"); // Mon
    expect(horizonHeading("through-sunday", "2026-10-06")).toBe("This week, Oct 6–11"); // Tue
    expect(horizonHeading("through-sunday", "2026-10-07")).toBe("This week, Oct 7–11"); // Wed
    expect(horizonHeading("through-sunday", "2026-10-08")).toBe("This weekend, Oct 8–11"); // Thu
    expect(horizonHeading("through-sunday", "2026-10-09")).toBe("This weekend, Oct 9–11"); // Fri
    expect(horizonHeading("through-sunday", "2026-10-10")).toBe("This weekend, Oct 10–11"); // Sat
    expect(horizonHeading("through-sunday", "2026-10-11")).toBe("This weekend, Oct 11"); // Sun
    expect(horizonHeading("through-sunday", "2026-11-01")).toBe("This weekend, Nov 1"); // the DST Sunday
    expect(horizonHeading("through-sunday", "2026-12-30")).toBe("This week, Dec 30, 2026–Jan 3, 2027"); // across the year, which formatRange now names
    expect(horizonHeading("next-two-weeks", "2026-10-05")).toBe("Next two weeks, through Oct 19");
    expect(horizonHeading("next-two-weeks", "2026-11-01")).toBe("Next two weeks, through Nov 15");
    expect(horizonHeading("further-out", "2026-10-05")).toBe("Later, after Oct 19");
  });

  it("dates the first bucket from tomorrow when today is done, and says Tomorrow when that is Sunday", () => {
    expect(horizonHeading("through-sunday", "2026-10-09", true)).toBe("This weekend, Oct 10–11"); // Fri night
    expect(horizonHeading("through-sunday", "2026-10-10", true)).toBe("Tomorrow, Sun Oct 11"); // Sat night
    expect(horizonHeading("through-sunday", "2026-10-11", true)).toBe("This weekend, Oct 11"); // Sun: no tomorrow in it
    expect(horizonHeading("through-sunday", "2026-10-06", true)).toBe("This week, Oct 7–11"); // Tue night
    expect(horizonHeading("through-sunday", "2026-10-07", true)).toBe("This weekend, Oct 8–11"); // Wed night: from Thursday
    expect(horizonHeading("next-two-weeks", "2026-10-10", true)).toBe("Next two weeks, through Oct 24");
  });

  it("buckets around the DST Sunday by local date", () => {
    const today = "2026-11-01";
    expect(horizon(event({ start: "2026-11-01T01:30:00-05:00" }), today)).toBe("through-sunday");
    expect(horizon(event({ start: "2026-11-01T19:00:00-06:00" }), today)).toBe("through-sunday");
    expect(horizon(event({ start: "2026-11-02T19:00:00-06:00" }), today)).toBe("next-two-weeks");
    expect(horizon(event({ start: "2026-11-15" }), today)).toBe("next-two-weeks");
    expect(horizon(event({ start: "2026-11-16" }), today)).toBe("further-out");
  });

  it("anchors a one-off on its start and a limited run on its opening, or today once it is open", () => {
    const today = "2026-10-05";
    expect(anchorDate(event({ start: "2026-10-09T19:00:00-05:00" }), today)).toBe("2026-10-09");
    expect(anchorDate(event({ start: "2026-10-09", end: "2026-10-11" }), today)).toBe("2026-10-09");
    expect(anchorDate(event({ recurrence: "limited-run", start: "2026-09-20", end: "2026-11-14" }), today)).toBe(today);
    expect(anchorDate(event({ recurrence: "limited-run", start: "2026-10-05", end: "2026-11-14" }), today)).toBe(today);
    expect(anchorDate(event({ recurrence: "limited-run", start: "2026-10-20", end: "2026-11-14" }), today)).toBe("2026-10-20");
    expect(anchorDate(event({ recurrence: "limited-run", start: undefined, end: "2026-10-31" }), today)).toBe(today);
    expect(anchorDate(event({ recurrence: "recurring", start: undefined, schedule: "Tuesdays" }), today)).toBeUndefined();
  });

  it("anchors a run with days on the first day it plays, open now or opening later", () => {
    const today = "2026-10-05"; // a Monday
    const weekends = { recurrence: "limited-run" as const, days: [5, 6, 0], daysLine: "Fri–Sun" };
    expect(anchorDate(event({ ...weekends, start: "2026-09-20", end: "2026-11-01" }), today)).toBe("2026-10-09");
    expect(anchorDate(event({ ...weekends, start: "2026-10-14", end: "2026-11-01" }), today)).toBe("2026-10-16");
    expect(anchorDate(event({ ...weekends, start: undefined, end: "2026-11-01" }), today)).toBe("2026-10-09");
    expect(anchorDate(event({ ...weekends, days: [1], daysLine: "Mon", start: "2026-09-20", end: "2026-11-01" }), today)).toBe(today);
  });

  it("buckets by anchor against the bounds", () => {
    const today = "2026-10-05";
    expect(horizon(event({ start: "2026-10-06" }), today)).toBe("through-sunday");
    expect(horizon(event({ start: "2026-10-11" }), today)).toBe("through-sunday");
    expect(horizon(event({ start: "2026-10-12" }), today)).toBe("next-two-weeks");
    expect(horizon(event({ start: "2026-10-19" }), today)).toBe("next-two-weeks");
    expect(horizon(event({ start: "2026-10-20" }), today)).toBe("further-out");
    expect(horizon(event({ recurrence: "limited-run", start: "2026-09-01", end: "2026-10-10" }), today)).toBe("through-sunday");
    expect(horizon(event({ recurrence: "limited-run", start: undefined, end: "2026-12-31" }), today)).toBe("through-sunday"); // on now
    expect(horizon(event({ recurrence: "limited-run", start: "2026-10-08", end: "2026-10-25" }), today)).toBe("through-sunday"); // opens this week
    expect(horizon(event({ recurrence: "limited-run", start: "2026-10-30", end: "2026-12-31" }), today)).toBe("further-out");
    expect(horizon(event({ recurrence: "recurring", start: undefined, schedule: "Tuesdays" }), today)).toBeUndefined();
  });

  it("puts a limited run closing exactly this Sunday in the first bucket", () => {
    const run = event({ recurrence: "limited-run", start: "2026-09-01", end: "2026-10-11" });
    expect(horizon(run, "2026-10-05")).toBe("through-sunday");
    expect(anchorDate(run, "2026-10-05")).toBe("2026-10-05");
  });

  it("buckets a fixed event the same way whichever day of the week is today", () => {
    // Monday 2026-10-05 through Sunday 2026-10-11: the coming Sunday is always 10-11, and today plus fourteen is 10-19 to 10-25.
    for (let i = 0; i < 7; i++) {
      const today = addDays("2026-10-05", i);
      expect(horizon(event({ start: "2026-10-11T19:00:00-05:00" }), today), `Sunday on ${today}`).toBe("through-sunday");
      expect(horizon(event({ start: "2026-10-12" }), today), `next Monday on ${today}`).toBe("next-two-weeks");
      expect(horizon(event({ start: "2026-10-19" }), today), `the 19th on ${today}`).toBe("next-two-weeks");
      expect(horizon(event({ start: "2026-10-26" }), today), `the 26th on ${today}`).toBe("further-out");
    }
  });

  it("buckets across the year boundary", () => {
    const today = "2026-12-30"; // the coming Sunday is Jan 3
    expect(horizon(event({ start: "2027-01-03" }), today)).toBe("through-sunday");
    expect(horizon(event({ start: "2027-01-04" }), today)).toBe("next-two-weeks");
    expect(horizon(event({ start: "2027-01-13" }), today)).toBe("next-two-weeks");
    expect(horizon(event({ start: "2027-01-14" }), today)).toBe("further-out");
  });

  describe("committed data", () => {
    it("is total over every non-past dated event in the committed dataset for a week of todays", () => {
      for (let i = 0; i < 7; i++) {
        const today = addDays(meta.buildToday, i);
        let checked = 0;
        for (const e of events) {
          if (!isDated(e) || isPast(e, today)) continue;
          expect(HORIZONS).toContain(horizon(e, today));
          checked++;
        }
        // A dataset with nothing dated in the week after its run would otherwise pass this test having checked nothing.
        expect(checked, `events checked for ${today}`).toBeGreaterThan(0);
      }
    });

    it("holds the same picks this week as the explorer link under them, for a week of todays", () => {
      // "This week's picks in the explorer" (when=weekend&picks=1) must not list fewer than the cards above it: on
      // 2026-11-09 it left out the page's first card, a run with no listed weekday left before its close.
      const link = { ...DEFAULT_FILTERS, when: { preset: "weekend" as const }, dontMiss: true };
      for (let i = 0; i < 7; i++) {
        const today = addDays(meta.buildToday, i);
        const page = bucketDontMiss(events, today)["through-sunday"].map((e) => e.id).sort();
        const explorer = events.filter((e) => matches(e, link, today, new Set())).map((e) => e.id).sort();
        expect(explorer, `picks for the week from ${today}`).toEqual(page);
      }
    });
  });

  it("groups and sorts the don't-miss events, leaving empty buckets present", () => {
    const today = "2026-10-05";
    const a = event({ id: "a", dontMiss: true, whyLine: "x", start: "2026-10-10" });
    const b = event({ id: "b", dontMiss: true, whyLine: "x", start: "2026-10-06T20:00:00-05:00" });
    const c = event({ id: "c", dontMiss: true, whyLine: "x", recurrence: "limited-run", start: "2026-09-01", end: "2026-11-20" });
    const d = event({ id: "d", dontMiss: false, start: "2026-10-06" });
    const r = event({ id: "r", recurrence: "recurring", start: undefined, schedule: "Tuesdays" });
    const buckets = bucketDontMiss([a, b, c, d, r], today);
    expect(buckets["through-sunday"].map((e) => e.id)).toEqual(["b", "a", "c"]); // c is on now and open past Sunday
    expect(buckets["next-two-weeks"]).toEqual([]);
    expect(buckets["further-out"]).toEqual([]);
  });

  it("keeps a run closing this week in date order, ahead of the dated picks after today", () => {
    const today = "2026-10-05";
    const closing = event({ id: "closing", dontMiss: true, recurrence: "limited-run", start: "2026-09-01", end: "2026-10-11" });
    const lingering = event({ id: "lingering", dontMiss: true, recurrence: "limited-run", start: "2026-09-01", end: "2026-12-13" });
    const show = event({ id: "show", dontMiss: true, start: "2026-10-07" });
    expect(bucketDontMiss([lingering, show, closing], today)["through-sunday"].map((e) => e.id)).toEqual(["closing", "show", "lingering"]);
  });

  it("sorts a run on now that plays only at the weekend under its next day, not today", () => {
    const today = "2026-10-26"; // a Monday: Electric Poe on the 10-26 front page
    const poe = event({ id: "poe", dontMiss: true, recurrence: "limited-run", start: "2026-10-14", end: "2026-11-01", days: [5, 6, 0], daysLine: "Fri–Sun" });
    const wed = event({ id: "wed", dontMiss: true, start: "2026-10-28T19:00:00-05:00" });
    const sat = event({ id: "sat", dontMiss: true, start: "2026-10-31T19:00:00-05:00" });
    expect(bucketDontMiss([sat, poe, wed], today)["through-sunday"].map((e) => e.id)).toEqual(["wed", "poe", "sat"]);
  });

  it("orders one day's events by start time, all-day first, then title", () => {
    const today = "2026-10-05";
    const late = event({ id: "late", title: "A late show", dontMiss: true, start: "2026-10-16T20:00:00-05:00" });
    const early = event({ id: "early", title: "Z early show", dontMiss: true, start: "2026-10-16T18:00:00-05:00" });
    const allDay = event({ id: "day", title: "M all day", dontMiss: true, start: "2026-10-16" });
    expect(bucketDontMiss([late, early, allDay], today)["next-two-weeks"].map((e) => e.id)).toEqual(["day", "early", "late"]);
  });

  it("writes the closing line for runs", () => {
    const today = "2026-10-05";
    expect(closingLine(event({ recurrence: "limited-run", start: "2026-09-20", end: "2026-10-11" }), today)).toBe("Closes Sun Oct 11");
    expect(closingLine(event({ recurrence: "limited-run", start: "2026-10-20", end: "2026-11-14" }), today)).toBe("Opens Tue Oct 20, closes Sat Nov 14");
    expect(closingLine(event({ recurrence: "limited-run", start: undefined, end: "2026-10-31" }), today)).toBe("Closes Sat Oct 31");
    expect(closingLine(event({ recurrence: "limited-run", start: undefined, end: "2026-10-03" }), today)).toBe("Closed Sat Oct 3");
    // A one-off is never "On now", which is for runs (#90): its time, if it has one, and its last day.
    expect(closingLine(event({ start: "2026-10-09", end: "2026-10-11" }), today)).toBe("Through Sun Oct 11");
    expect(closingLine(event({ start: "2026-10-09", end: "2026-10-11" }), "2026-10-10")).toBe("Through Sun Oct 11");
    expect(closingLine(event({ start: "2026-10-09T20:30:00-05:00", end: "2026-10-10" }), today)).toBe("8:30 pm · through Sat Oct 10");
    // The hour is the first day's alone.
    expect(closingLine(event({ start: "2026-10-09T20:30:00-05:00", end: "2026-10-11" }), "2026-10-10")).toBe("Through Sun Oct 11");
  });
});

describe("On now and the rows' spans (the front page critique of 2026-11-24)", () => {
  const run = (start: string, end: string) => event({ recurrence: "limited-run", start, end, dontMiss: true });

  it("takes a run open today and past the coming Sunday, never one that opens or closes by then, nor a one-off", () => {
    // Monday Oct 5; the week's Sunday is Oct 11.
    expect(isOnNowPick(run("2026-09-01", "2026-10-12"), "2026-10-05")).toBe(true);
    expect(isOnNowPick(run("2026-09-01", "2026-10-11"), "2026-10-05")).toBe(false); // closes Sunday: this week's news
    expect(isOnNowPick(run("2026-10-08", "2026-12-01"), "2026-10-05")).toBe(false); // opens Thursday
    expect(isOnNowPick(event({ start: "2026-10-01", end: "2026-10-20", dontMiss: true }), "2026-10-05")).toBe(false);
  });

  it("lists them soonest to close first", () => {
    const a = { ...run("2026-09-01", "2026-12-01"), id: "a", title: "A" };
    const b = { ...run("2026-09-01", "2026-11-01"), id: "b", title: "B" };
    expect(onNowPicks([a, b, run("2026-10-08", "2026-12-01")], "2026-10-05").map((e) => e.id)).toEqual(["b", "a"]);
  });

  it("gives a one-off's span its last day alone within a month", () => {
    expect(rowWhen(event({ start: "2026-12-04", end: "2026-12-06" }), "2026-11-24")).toBe("Fri Dec 4–6");
    expect(rowWhen(event({ start: "2026-12-30", end: "2027-01-02" }), "2026-11-24")).toBe("Wed Dec 30–Jan 2");
  });
});
