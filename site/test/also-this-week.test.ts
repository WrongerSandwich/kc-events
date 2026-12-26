import { describe, expect, it } from "vitest";
import { ALSO_SHOWN, alsoShown, alsoThisWeek, alsoWhen, THIN_WEEK, weekWords } from "../src/lib/front-rows";
import { event } from "./fixtures/event";

const wed = "2026-10-07";
const show = (id: string, start: string, over = {}) => event({ id, title: id, start, ...over });
const pick = (id: string) => show(id, "2026-10-08T19:00:00-05:00", { dontMiss: true, pickReason: "rare" });
const ids = (list: { id: string }[]) => list.map((e) => e.id);

describe("also this week", () => {
  const today = Array.from({ length: 8 }, (_, i) => show(`t${i}`, `${wed}T1${i}:00:00-05:00`));
  const later = Array.from({ length: 8 }, (_, i) => show(`s${i}`, `2026-10-10T1${i}:00:00-05:00`));

  it("fills in only a week short of picks", () => {
    const picks = Array.from({ length: THIN_WEEK }, (_, i) => pick(`p${i}`));
    expect(alsoThisWeek([...picks, ...today], wed)).toEqual([]);
    expect(ids(alsoThisWeek([...picks.slice(1), ...today], wed))).toEqual(ids(today));
  });

  it("carries all of today's and enough after, and shares the rows across the days left", () => {
    const also = alsoThisWeek([...later, ...today], wed);
    expect(ids(also)).toEqual([...ids(today), ...ids(later).slice(0, ALSO_SHOWN)]);
    expect(ids(alsoShown(also, wed))).toEqual(["t0", "t1", "t2", "s0", "s1", "s2"]);
    expect(ids(alsoShown(also, wed, `${wed}T15:30`))).toEqual(["t6", "t7", "s0", "s1", "s2", "s3"]);
    expect(ids(alsoShown(also, "2026-10-08", "2026-10-08T09:00"))).toEqual(ids(later).slice(0, ALSO_SHOWN));
  });

  it("leaves out picks, runs, regulars, what has passed and what is after Sunday", () => {
    const list = [
      pick("p"), show("past", "2026-10-06T19:00:00-05:00"), show("monday", "2026-10-12"), show("sunday", "2026-10-11"),
      show("run", "2026-10-08", { recurrence: "limited-run", end: "2026-10-30" }),
      show("trivia", wed, { recurrence: "recurring", start: undefined, schedule: "Tuesdays" }),
      show("span", "2026-10-06T18:00:00-05:00", { end: "2026-10-08" }),
    ];
    expect(ids(alsoThisWeek(list, wed))).toEqual(["span", "sunday"]);
    expect(alsoWhen(list.at(-1)!, wed)).toEqual(["Wed Oct 7"]); // the span began yesterday; its hour was that day's
    expect(alsoWhen(list[3]!, wed)).toEqual(["Sun Oct 11"]);
  });

  it("names the span as the first section does", () => {
    expect([wed, "2026-10-08", "2026-10-11", "2026-10-12"].map(weekWords)).toEqual(["this week", "this weekend", "this weekend", "this week"]);
  });
});
