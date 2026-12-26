import { describe, expect, it } from "vitest";
import { SHORTLIST_GROUP, groupResults, resultEvents, rowDate } from "../src/lib/group";
import { DEFAULT_FILTERS, EVERY_DATE, type Filters } from "../src/lib/query";
import { hasBegun } from "../src/lib/events";
import { dateTile } from "../src/lib/tile";
import { event } from "./fixtures/event";
import { found } from "./fixtures/found";

const today = "2026-10-05";
// Every date unless a test says otherwise; the explorer's default is the week (#183).
const f = (over: Partial<Filters> = {}): Filters => ({ ...DEFAULT_FILTERS, when: EVERY_DATE, ...over });
const none = new Set<string>();

const fri7 = event({ id: "fri7", title: "Late show", start: "2026-10-09T19:00:00-05:00", venue: "recordBar" });
const fri5 = event({ id: "fri5", title: "Early show", start: "2026-10-09T17:00:00-05:00", venue: "Knuckleheads" });
const friAll = event({ id: "friAll", title: "Market", start: "2026-10-09", venue: "City Market" });
const tue = event({ id: "tue", title: "Talk", start: "2026-10-06T18:00:00-05:00", venue: "Library" });
const onNow = event({ id: "onNow", title: "Exhibition", recurrence: "limited-run", start: "2026-09-01", end: "2026-10-20", venue: "Nelson-Atkins" });
const onNowSooner = event({ id: "sooner", title: "Closing run", recurrence: "limited-run", start: undefined, end: "2026-10-11", venue: "Spencer" });
const opensLater = event({ id: "later", title: "Opens later", recurrence: "limited-run", start: "2026-10-20", end: "2026-11-14", venue: "Folly" });
const festLater = event({ id: "fest", title: "Festival", start: "2026-10-29", end: "2026-10-31", venue: "Park" });
const festNow = event({ id: "festNow", title: "Fair", start: "2026-10-03", end: "2026-10-07", venue: "Fairground" });
const trivia = event({ id: "trivia", title: "Pub trivia", recurrence: "recurring", start: undefined, schedule: "Tuesdays", kind: "food/drink", venue: "A bar" });
const all = [fri7, fri5, friAll, tue, onNow, onNowSooner, opensLater, trivia];
/** More runs open today, each closing in November. */
const exhibitions = (n: number) => Array.from({ length: n }, (_, i) => event({ id: `ex${i}`, title: `Exhibition ${i}`, recurrence: "limited-run", start: "2026-09-01", end: "2026-11-30", venue: "Kemper" }));

describe("groupResults", () => {
  it("puts underway spans first, then days ascending with all-day first, then always there when asked", () => {
    const groups = groupResults(all, f({ recurring: true }), today, none);
    expect(groups.map((g) => [g.key, g.heading, g.events.map((e) => e.id)])).toEqual([
      ["on-now", "On now", ["sooner", "onNow"]],
      ["2026-10-06", "Tue Oct 6", ["tue"]],
      ["2026-10-09", "Fri Oct 9", ["friAll", "fri5", "fri7"]],
      ["2026-10-20", "Tue Oct 20", ["later"]],
      ["always-there", "Always there", ["trivia"]],
    ]);
  });

  it("collapses On now past six rows under any when-filter, so the dated days lead, and keeps six or fewer open (#183)", () => {
    const collapsed = (list: typeof all, over: Partial<Filters>) => groupResults(list, f(over), today, none).map((g) => [g.key, g.collapsed]);
    const many = [...all, ...exhibitions(5)]; // seven on now
    const six = [...all, ...exhibitions(4)];
    expect(collapsed(many, {})).toEqual([["on-now", true], ["2026-10-06", false], ["2026-10-09", false], ["2026-10-20", false]]);
    expect(collapsed(many, { kinds: ["music"], recurring: true })[0]).toEqual(["on-now", true]);
    for (const when of [{ preset: "weekend" }, { preset: "7d" }, { preset: "fri-sun" }, { from: "2026-10-05", to: "2026-10-31" }] as const) {
      expect(collapsed(many, { when })[0]).toEqual(["on-now", true]);
      expect(collapsed(six, { when })[0]).toEqual(["on-now", false]);
    }
    expect(collapsed(six, {})[0]).toEqual(["on-now", false]);
  });

  it("keeps On now open in the saved view: a list the reader made is short, and a folded save looks lost (audit B1)", () => {
    const list = [...all, ...exhibitions(5)];
    const saved = new Set(["tue", ...list.filter((e) => e.recurrence === "limited-run").map((e) => e.id)]);
    expect(groupResults(list, f({ saved: true }), today, saved).map((g) => [g.key, g.collapsed])).toEqual([["on-now", false], ["2026-10-06", false], ["2026-10-20", false]]);
  });

  it("leaves On now open when no dated day follows it, so a filter never shows just a closed line", () => {
    expect(groupResults([onNow, onNowSooner, ...exhibitions(5), trivia], f({ recurring: true }), today, none).map((g) => [g.key, g.collapsed])).toEqual([
      ["on-now", false],
      ["always-there", false],
    ]);
  });

  it("lists a multi-day one-off under each day of its span from today, never under On now, which is for runs (#90)", () => {
    const groups = groupResults([festNow, festLater, onNow], f(), today, none);
    expect(groups.map((g) => [g.key, g.events.map((e) => e.id)])).toEqual([
      ["on-now", ["onNow"]],
      ["2026-10-05", ["festNow"]],
      ["2026-10-06", ["festNow"]],
      ["2026-10-07", ["festNow"]],
      ["2026-10-29", ["fest"]],
      ["2026-10-30", ["fest"]],
      ["2026-10-31", ["fest"]],
    ]);
  });

  it("lists a multi-day one-off only under the days a when-filter covers", () => {
    const comedy = event({ id: "comedy", title: "Stand-up", start: "2026-10-09T20:30:00-05:00", end: "2026-10-10" });
    expect(groupResults([comedy], f({ when: { from: "2026-10-10", to: "2026-10-10" } }), today, none).map((g) => g.key)).toEqual(["2026-10-10"]);
    expect(groupResults([comedy], f({ when: { preset: "today" } }), "2026-10-10", none).map((g) => g.key)).toEqual(["2026-10-10"]);
  });

  it("puts a carried-over one-off, whose hour that day is not known, before a day's timed rows", () => {
    const comedy = event({ id: "comedy", title: "Stand-up", start: "2026-10-09T20:30:00-05:00", end: "2026-10-10" });
    const sat = event({ id: "sat", title: "Matinee", start: "2026-10-10T14:00:00-05:00" });
    const satAll = event({ id: "satAll", title: "Market", start: "2026-10-10" });
    const groups = groupResults([comedy, sat, satAll], f(), today, none);
    expect(found(groups.find((g) => g.key === "2026-10-10"), "the Saturday group").events.map((e) => e.id)).toEqual(["satAll", "comedy", "sat"]);
  });

  it("lists a show that runs past midnight under its night only", () => {
    const late = event({ id: "late", title: "Late set", start: "2026-10-09T21:00:00-05:00", end: "2026-10-10T01:00:00-05:00" });
    const groups = groupResults([late], f(), today, none);
    expect(groups.map((g) => g.key)).toEqual(["2026-10-09"]);
    expect(rowDate(late, today).line).toBe("9:00 pm");
    expect(groupResults([late], f(), "2026-10-10", none)).toEqual([]); // the next morning it is past, not under yesterday
  });

  it("counts and exports an event listed under several days once", () => {
    const comedy = event({ id: "comedy", title: "Stand-up", start: "2026-10-09T20:30:00-05:00", end: "2026-10-10" });
    expect(resultEvents(groupResults([comedy, fri7], f(), today, none)).map((e) => e.id)).toEqual(["fri7", "comedy"]);
  });

  it("sorts the always-there group by kind, then title", () => {
    const rec = (id: string, title: string, kind: string) => event({ id, title, kind, recurrence: "recurring", start: undefined, schedule: "Weekly" });
    const groups = groupResults([rec("1", "Zumba", "music"), rec("2", "Bingo", "food/drink"), rec("3", "Anthem", "music"), rec("4", "Trivia", "food/drink")], f({ recurring: true }), today, none);
    expect(groups.map((g) => g.key)).toEqual(["always-there"]);
    expect(groups[0]!.events.map((e) => e.title)).toEqual(["Bingo", "Trivia", "Anthem", "Zumba"]);
  });

  it("omits empty groups and the recurring group by default", () => {
    const groups = groupResults([fri7, tue], f(), today, none);
    expect(groups.map((g) => g.key)).toEqual(["2026-10-06", "2026-10-09"]);
  });

  it("groups by venue when asked, a heading per venue, each venue's events by start", () => {
    const early = event({ id: "early", title: "Matinee", start: "2026-10-08T14:00:00-05:00", venue: "recordBar" });
    const groups = groupResults([fri7, fri5, onNow, early], f({ sort: "venue" }), today, none);
    expect(groups.map((g) => [g.heading, g.collapsed, g.events.map((e) => e.id)])).toEqual([
      ["Knuckleheads", false, ["fri5"]],
      ["Nelson-Atkins", false, ["onNow"]],
      ["recordBar", false, ["early", "fri7"]],
    ]);
    // Keys never collide with a day's or a fixed group's, whatever a venue is called.
    expect(new Set(groups.map((g) => g.key)).size).toBe(3);
    expect(groups.every((g) => g.key.startsWith("venue:"))).toBe(true);
  });

  it("applies the filters", () => {
    const groups = groupResults(all, f({ q: "show" }), today, none);
    expect(groups.flatMap((g) => g.events.map((e) => e.id))).toEqual(["fri5", "fri7"]);
  });
});

describe("passed saves (#93)", () => {
  it("lists a save that has passed last in the saved view, under Already happened, the latest first", () => {
    const later = "2026-10-10"; // Friday's shows, Tuesday's talk and the fair are over
    const saved = new Set([fri7.id, tue.id, festNow.id, onNow.id]);
    const groups = groupResults([fri7, tue, festNow, onNow, fri5], f({ saved: true }), later, saved);
    expect(groups.map((g) => [g.heading, g.events.map((e) => e.id)])).toEqual([
      ["On now", ["onNow"]],
      ["Already happened", ["fri7", "festNow", "tue"]], // by last day: the fair closed Wednesday, after the talk
    ]);
  });

  it("leaves passed events out everywhere else", () => {
    const groups = groupResults([fri7, onNow], f(), "2026-10-10", new Set([fri7.id]));
    expect(resultEvents(groups).map((e) => e.id)).toEqual(["onNow"]);
  });
});

describe("venue sort", () => {
  it("orders two shows at one venue on one day by start time, then title", () => {
    const late = event({ id: "late", title: "A late show", start: "2026-10-09T21:00:00-05:00", venue: "recordBar" });
    const early = event({ id: "early", title: "Z early show", start: "2026-10-09T18:00:00-05:00", venue: "recordBar" });
    const groups = groupResults([late, early], f({ sort: "venue" }), today, none);
    expect(groups[0]!.events.map((e) => e.id)).toEqual(["early", "late"]);
  });

  it("puts every room of a venue under the venue's one heading (#91)", () => {
    const kauffman = "Kauffman Center for the Performing Arts";
    const hall = event({ id: "hall", title: "Symphony", start: "2026-10-09T19:00:00-05:00", venue: kauffman, room: "Helzberg Hall" });
    const theatre = event({ id: "theatre", title: "Opera", start: "2026-10-10T19:00:00-05:00", venue: kauffman, room: "Muriel Kauffman Theatre" });
    const lobby = event({ id: "lobby", title: "Open house", start: "2026-10-08T12:00:00-05:00", venue: kauffman });
    const groups = groupResults([hall, theatre, lobby], f({ sort: "venue" }), today, none);
    expect(groups.map((g) => [g.heading, g.events.map((e) => e.id)])).toEqual([[kauffman, ["lobby", "hall", "theatre"]]]);
  });
});

describe("rowDate's datetime", () => {
  it("dates a row's line by the day it leads with: the start, or the closing day where that is the only one it names (#194)", () => {
    expect(rowDate(fri7, today).datetime).toBe("2026-10-09T19:00:00-05:00");
    expect(rowDate(friAll, today).datetime).toBe("2026-10-09");
    expect(rowDate(onNow, today).datetime).toBe("2026-10-20");
    expect(rowDate(onNowSooner, today).datetime).toBe("2026-10-11");
    expect(rowDate(festNow, today).datetime).toBe("2026-10-07");
    expect(rowDate(opensLater, today).datetime).toBe("2026-11-14");
    const timed = event({ id: "timed", title: "Festival", start: "2026-10-29T18:00:00-05:00", end: "2026-10-31T22:00:00-05:00" });
    expect(rowDate(timed, today, false, "2026-10-29").datetime).toBe("2026-10-29T18:00:00-05:00");
    expect(rowDate(timed, today, false, "2026-10-30").datetime).toBe("2026-10-31");
    const timedRun = event({ id: "run", title: "Play", recurrence: "limited-run", start: "2026-10-20T19:30:00-05:00", end: "2026-11-14" });
    expect(rowDate(timedRun, today).datetime).toBe("2026-10-20T19:30:00-05:00");
    const weekly = event({ id: "weekly", title: "Play", recurrence: "limited-run", start: "2026-10-20", end: "2026-11-14", daysLine: "Wednesdays" });
    expect(rowDate(weekly, today).datetime).toBe("2026-11-14");
  });

  it("takes the start for a span that leads with its first day (the venue sort), and gives a schedule none", () => {
    expect(rowDate(festNow, today, true).datetime).toBe("2026-10-03");
    expect(rowDate(opensLater, today, true).datetime).toBe("2026-10-20");
    expect(rowDate(onNow, today, true).datetime).toBe("2026-10-20");
    expect(rowDate(trivia, today).datetime).toBeUndefined();
  });
});

describe("rowDate's line", () => {
  it("gives a multi-day one-off its time on its first day alone, and its last day before that day (#90)", () => {
    const timed = event({ id: "timed", title: "Festival", start: "2026-10-29T18:00:00-05:00", end: "2026-10-31T22:00:00-05:00" });
    expect(rowDate(timed, today, false, "2026-10-29").line).toBe("6:00 pm · through Sat Oct 31");
    expect(rowDate(timed, today, false, "2026-10-30").line).toBe("Through Sat Oct 31");
    expect(rowDate(timed, "2026-10-30").line).toBe("Through Sat Oct 31");
    expect(rowDate(timed, today, true).line).toBe("Thu Oct 29, 6:00 pm, through Sat Oct 31");
    expect(rowDate(timed, "2026-10-30", true).line).toBe("Thu Oct 29, 6:00 pm, through Sat Oct 31");
    const comedy = event({ id: "comedy", title: "Stand-up", start: "2026-10-09T20:30:00-05:00", end: "2026-10-10" });
    expect(rowDate(comedy, "2026-10-09").line).toBe("8:30 pm · through Sat Oct 10");
  });

  it("says a span's last day is its last, whether it is today or a day ahead", () => {
    const comedy = event({ id: "comedy", title: "Stand-up", start: "2026-10-09T20:30:00-05:00", end: "2026-10-10" });
    expect(rowDate(comedy, "2026-10-10").line).toBe("Last day");
    expect(rowDate(comedy, today, false, "2026-10-09").line).toBe("8:30 pm · through Sat Oct 10");
    expect(rowDate(comedy, today, false, "2026-10-10").line).toBe("Last day");
    expect(rowDate(festNow, "2026-10-07").line).toBe("Last day");
  });

  it("never joins a run's opening hour to its closing day with a dash, which reads as a time range", () => {
    const run = event({ id: "run", title: "Play", recurrence: "limited-run", start: "2026-10-20T19:30:00-05:00", end: "2026-11-14" });
    expect(rowDate(run, today).line).toBe("7:30 pm · through Sat Nov 14");
    expect(rowDate(run, today, true).line).toBe("Tue Oct 20, 7:30 pm, through Sat Nov 14");
  });

  it("writes the time, no time listed for a date-only start, a span, or a schedule", () => {
    expect(rowDate(fri7, today).line).toBe("7:00 pm");
    expect(rowDate(friAll, today).line).toBe("No time listed");
    expect(rowDate(onNow, today).line).toBe("Closes Tue Oct 20");
    expect(rowDate(onNowSooner, today).line).toBe("Closes Sun Oct 11");
    expect(rowDate(festNow, today).line).toBe("Through Wed Oct 7");
    expect(rowDate(opensLater, today).line).toBe("Closes Sat Nov 14");
    expect(rowDate(festLater, today).line).toBe("Through Sat Oct 31");
    expect(rowDate(trivia, today).line).toBe("Tuesdays");
  });

  it("puts the day first when there are no day headings (the venue sort)", () => {
    expect(rowDate(fri7, today, true).line).toBe("Fri Oct 9 · 7:00 pm");
    expect(rowDate(friAll, today, true).line).toBe("Fri Oct 9 · no time listed");
    expect(rowDate(onNow, today, true).line).toBe("Closes Tue Oct 20");
    expect(rowDate(onNowSooner, today, true).line).toBe("Closes Sun Oct 11");
    expect(rowDate(festNow, today, true).line).toBe("Sat Oct 3–Wed Oct 7");
    expect(rowDate(opensLater, today, true).line).toBe("Tue Oct 20–Sat Nov 14");
    expect(rowDate(festLater, today, true).line).toBe("Thu Oct 29–Sat Oct 31");
    expect(rowDate(trivia, today, true).line).toBe("Tuesdays");
  });
});

describe("shortlist (#132)", () => {
  it("lists exactly the shortlisted events, in the link's order, under one Shortlist heading", () => {
    const groups = groupResults(all, f({ ids: ["fri7", "trivia", "onNow", "tue"] }), today, none);
    expect(groups.map((g) => [g.key, g.heading, g.collapsed, g.events.map((e) => e.id)])).toEqual([
      [SHORTLIST_GROUP, "Shortlist · 4 events", false, ["fri7", "trivia", "onNow", "tue"]],
    ]);
  });

  it("applies the other filters on top, counting what is left", () => {
    const groups = groupResults(all, f({ ids: ["fri7", "tue", "friAll"], when: { from: "2026-10-09", to: "2026-10-09" } }), today, none);
    expect(groups.map((g) => [g.heading, g.events.map((e) => e.id)])).toEqual([["Shortlist · 2 events", ["fri7", "friAll"]]]);
    expect(groupResults(all, f({ ids: ["tue"] }), today, none)[0]!.heading).toBe("Shortlist · 1 event");
    expect(groupResults(all, f({ ids: ["tue"], kinds: ["film"] }), today, none)).toEqual([]);
  });

  it("leaves out a shortlisted event that has passed", () => {
    const past = event({ id: "past", title: "Gone", start: "2026-10-01T19:00:00-05:00" });
    expect(resultEvents(groupResults([...all, past], f({ ids: ["past", "tue"] }), today, none)).map((e) => e.id)).toEqual(["tue"]);
  });

  it("keeps the link's order and heading under the venue sort too", () => {
    const groups = groupResults(all, f({ ids: ["fri7", "tue"], sort: "venue" }), today, none);
    expect(groups.map((g) => [g.heading, g.events.map((e) => e.id)])).toEqual([["Shortlist · 2 events", ["fri7", "tue"]]]);
  });
});

describe("earlier today (the UX review of 2026-12-23)", () => {
  const fri = "2026-10-09";
  const keys = (list: typeof all, now: string | undefined, over: Partial<Filters> = {}, saved: ReadonlySet<string> = none) =>
    groupResults(list, f(over), fri, saved, now).map((g) => [g.key, g.events.map((e) => e.id), g.collapsed]);
  const sat = event({ id: "sat", title: "Saturday", start: "2026-10-10T19:00:00-05:00" });

  it("folds what has begun after the rest of today, and takes today's place once all of it has", () => {
    const list = [fri7, fri5, friAll, sat];
    expect(keys(list, undefined).map(([k]) => k)).toEqual([fri, "2026-10-10"]);
    expect(keys(list, `${fri}T16:59`).map(([k]) => k)).toEqual([fri, "2026-10-10"]);
    expect(keys(list, `${fri}T17:00`)).toEqual([[fri, ["friAll", "fri7"], false], ["earlier-today", ["fri5"], true], ["2026-10-10", ["sat"], false]]);
    expect(keys([fri7, fri5, sat], `${fri}T21:00`)).toEqual([["earlier-today", ["fri5", "fri7"], true], ["2026-10-10", ["sat"], false]]);
  });

  it("is open when it is all there is, and never folds a save", () => {
    expect(keys([fri5], `${fri}T21:00`)).toEqual([["earlier-today", ["fri5"], false]]);
    expect(keys([fri5, sat], `${fri}T21:00`, { saved: true }, new Set(["fri5", "sat"])).map(([k]) => k)).toEqual([fri, "2026-10-10"]);
  });

  it("folds a span only on its last day, once a timed end has passed, and has the card's answer to whether it has begun", () => {
    const span = event({ id: "span", title: "Span", start: "2026-10-08T14:00:00-05:00", end: "2026-10-09T15:00:00-05:00" });
    const night = event({ id: "night", title: "Night", start: "2026-10-09T20:00:00-05:00", end: "2026-10-10T01:00:00-05:00" });
    const cases = [span, night, fri5, friAll, onNow, event({ id: "s2", title: "S2", start: "2026-10-08T17:00:00-05:00", end: "2026-10-09" }), event({ id: "s3", title: "S3", start: "2026-10-09T17:00:00-05:00", end: "2026-10-10" })];
    for (const e of cases) for (const hour of ["09:00", "15:00", "17:00", "20:00", "23:59"]) {
      const now = `${fri}T${hour}`;
      expect([e.id, hour, hasBegun(e, now)]).toEqual([e.id, hour, dateTile(e, fri, now).started === true]);
    }
    expect(["09:00", "15:00"].map((hour) => hasBegun(span, `${fri}T${hour}`))).toEqual([false, true]);
    expect(hasBegun(found(cases.find((e) => e.id === "s2"), "s2"), `${fri}T23:59`)).toBe(false);
  });
});
