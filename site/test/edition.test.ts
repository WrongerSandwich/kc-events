import { describe, expect, it } from "vitest";
import { dayLine, dayName, daySpread, EDITIONS_KEPT, editionDate, editionDates, editionDays, editionEnd, editionNumber, editionPicks, hour, lastChance, laterPicks, NEW_ROWS, newToTheList, rowDays, rowPlace } from "../src/lib/edition";
import { addDays } from "../src/lib/dates";
import { event } from "./fixtures/event";

const at = (id: string, start: string, over: Parameters<typeof event>[0] = {}) => event({ id, title: id, start, venue: id, ...over });
const ids = (events: readonly { id: string }[]) => events.map((e) => e.id);
const THU = "2027-01-07";

describe("an edition's date", () => {
  it("is the Thursday on or before a day, and it runs through the next Wednesday", () => {
    expect(editionDate("2027-01-07")).toBe("2027-01-07"); // Thursday itself
    expect(editionDate("2027-01-06")).toBe("2026-12-31"); // the Wednesday before, across the year
    expect(editionDate("2027-01-10")).toBe("2027-01-07");
    expect(editionEnd("2026-12-31")).toBe("2027-01-06");
  });

  it("numbers from the first edition, across a clock change, and gives an older one no number", () => {
    expect(editionNumber("2026-12-31")).toBe(1);
    expect(editionNumber("2027-01-07")).toBe(2);
    expect(editionNumber("2027-03-18")).toBe(12);
    expect(editionNumber("2026-12-24")).toBeUndefined();
  });

  it("keeps a page for each edition from the first on, newest first, and no more than a year of them", () => {
    expect(editionDates("2026-10-05")).toEqual(["2026-10-01"]); // before the first: the week's own alone
    expect(editionDates("2027-01-15")).toEqual(["2027-01-14", "2027-01-07", "2026-12-31"]);
    const later = editionDates("2029-06-01");
    expect(later).toHaveLength(EDITIONS_KEPT);
    expect(later.at(-1)).toBe(addDays(later[0]!, -7 * (EDITIONS_KEPT - 1)));
  });
});

describe("the days of an edition", () => {
  it("lists a one-off on every day it lasts and a run on the day it opens, by the hour with those of no hour last", () => {
    const days = editionDays(
      [
        at("span", "2027-01-08", { end: "2027-01-09" }),
        at("late", "2027-01-08T20:00:00-06:00"),
        at("early", "2027-01-08T10:30:00-06:00"),
        at("run", "2027-01-09T19:00:00-06:00", { recurrence: "limited-run", end: "2027-02-01" }),
        at("open", "2026-12-01", { recurrence: "limited-run", end: "2027-01-09" }),
        at("after", "2027-01-14T19:00:00-06:00"),
        event({ id: "weekly", recurrence: "recurring", start: undefined }),
      ],
      THU,
      editionEnd(THU),
    );
    expect(days.map((d) => [d.date, d.rows.map((r) => r.event.id)])).toEqual([
      ["2027-01-08", ["early", "late", "span"]],
      ["2027-01-09", ["run", "span"]],
    ]);
    expect(days[0]!.rows.map((r) => r.time)).toEqual(["10:30 am", "8 pm", undefined]);
  });

  it("shows the picks first, then one from each venue, the evening's before the morning's", () => {
    const films = ["f1", "f2", "f3"].map((id) => at(id, "2027-01-09T18:00:00-06:00", { venue: "Cinema", kind: "film" }));
    const events = [at("storytime", "2027-01-09T09:00:00-06:00"), at("pick", "2027-01-09T11:00:00-06:00", { dontMiss: true }), ...films, at("band", "2027-01-09T20:00:00-06:00")];
    const rank = daySpread(events);
    expect([...events].sort((a, b) => rank.get(a.id)! - rank.get(b.id)!).map((e) => e.id)).toEqual(["pick", "f1", "band", "storytime", "f2", "f3"]);
  });

  it("says what a day holds, and nothing of a day of one", () => {
    const day = (...starts: string[]) => editionDays(starts.map((s, i) => at(`e${i}`, s)), THU, THU)[0]!;
    expect(dayLine(day("2027-01-07T12:00:00-06:00", "2027-01-07T19:30:00-06:00"))).toBe("2 events, the first at noon and the last at 7:30 pm.");
    expect(dayLine(day("2027-01-07T19:00:00-06:00", "2027-01-07"))).toBe("2 events.");
    expect(dayLine(day("2027-01-07T19:00:00-06:00"))).toBeUndefined();
  });

  it("names the days people go out for by name", () => {
    expect(dayName("2026-12-31")).toBe("New Year’s Eve");
    expect(dayName("2027-01-08")).toBeUndefined();
  });
});

describe("an edition's picks and last chances", () => {
  const closing = at("closing", "2026-12-01", { recurrence: "limited-run", end: "2027-01-10" });
  const on = at("on", "2026-12-01", { recurrence: "limited-run", end: "2027-03-01" });

  it("parts the picks that open, close or happen in the week from runs on all through it, and keeps the rest for later", () => {
    const pick = (e: typeof on) => ({ ...e, dontMiss: true });
    const events = [pick(on), pick(closing), pick(at("show", "2027-01-08T19:00:00-06:00")), pick(at("next", "2027-01-20T19:00:00-06:00")), at("plain", "2027-01-08T19:00:00-06:00")];
    const { week, on: throughout } = editionPicks(events, THU);
    expect(ids(week).sort()).toEqual(["closing", "show"]);
    expect(ids(throughout)).toEqual(["on"]);
    expect(ids(laterPicks(events, THU))).toEqual(["next"]);
    // From the Saturday, Friday's show is over.
    expect(ids(editionPicks(events, THU, "2027-01-09").week)).toEqual(["closing"]);
  });

  it("lists the open runs closing by its Wednesday, soonest first, and none that opens in it or is over", () => {
    const soon = at("soon", "2026-12-01", { recurrence: "limited-run", end: "2027-01-08" });
    const opens = at("opens", "2027-01-08", { recurrence: "limited-run", end: "2027-01-10" });
    expect(ids(lastChance([closing, on, soon, opens], THU))).toEqual(["soon", "closing"]);
    expect(ids(lastChance([closing, soon], THU, "2027-01-09"))).toEqual(["closing"]);
  });
});

describe("new to the list", () => {
  it("is what was first found in the seven days through the edition and is on after its week", () => {
    const seen: Record<string, string> = { fresh: "2027-01-04", today: THU, old: "2026-12-31", thisWeek: "2027-01-04", since: "2027-01-08" };
    const events = [at("fresh", "2027-02-02T19:00:00-06:00"), at("today", "2027-01-20"), at("old", "2027-02-03"), at("thisWeek", "2027-01-09"), at("since", "2027-02-04"), at("unknown", "2027-02-05")];
    expect(ids(newToTheList(events, THU, (id) => seen[id]))).toEqual(["today", "fresh"]);
  });

  it("is a few of them, by date", () => {
    const events = Array.from({ length: 10 }, (_, i) => at(`e${i}`, addDays("2027-02-01", i)));
    const fresh = newToTheList(events, THU, () => THU);
    expect(fresh).toHaveLength(NEW_ROWS);
    expect([...ids(fresh)].sort()).toEqual(ids(fresh));
  });
});

describe("a row's words", () => {
  it("gives the hour as a paper does", () => {
    expect(["T19:00", "T19:05", "T12:00", "T00:00"].map((t) => hour(`2027-01-08${t}:00-06:00`))).toEqual(["7 pm", "7:05 pm", "noon", "midnight"]);
  });
  it("says free or the price after the venue, and a span by both its days", () => {
    expect(rowPlace(event({ free: true, price: "$0" }))).toMatch(/ · Free$/);
    expect(rowPlace(event({ price: "$20" }))).toMatch(/ · \$20$/);
    expect(rowDays(event({ start: "2027-01-30", end: "2027-02-21" }))).toBe("Sat Jan 30 – Sun Feb 21");
    expect(rowDays(event({ start: "2027-02-20T20:00:00-06:00" }))).toBe("Sat Feb 20, 8 pm");
  });
});
