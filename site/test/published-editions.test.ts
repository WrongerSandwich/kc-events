// @vitest-environment node
import { describe, expect, it } from "vitest";
import { loadPublished } from "../src/build/load-dataset.ts";
import { activeEvent, dataset, expired, write } from "./fixtures/dataset";

const load = (events: unknown[], today: string) => {
  process.env.SITE_ALLOW_SMALL = "1";
  return loadPublished({ ...write(dataset(events, { lastSuccessfulRun: `${today}T06:30:00-06:00`, generatedAt: `${today}T06:30:00-06:00` })), today });
};

describe("the published editions", () => {
  const show = (id: string, start: string, over = {}) => activeEvent({ id, title: id, start, ...over });
  const events = [
    show("evt_000000000001", "2027-01-15T19:00:00-06:00"),
    show("evt_000000000002", "2027-02-10T19:00:00-06:00", { firstSeen: "2027-01-11T06:30:00-06:00" }),
    expired("evt_000000000003", "recordBar", 0, "past", { start: "2027-01-02T19:00:00-06:00", title: "gone by" }),
    expired("evt_000000000004", "recordBar", 0, "cancelled", { start: "2027-01-03T19:00:00-06:00", title: "called off" }),
  ];

  it("are the week's and each one since the first, a past one with its own week's events", () => {
    const { editions } = load(events, "2027-01-15");
    expect(editions.map((e) => e.date)).toEqual(["2027-01-14", "2027-01-07", "2026-12-31"]);
    const first = editions.at(-1)!;
    expect(first.events.map((e) => e.id)).toEqual(["evt_000000000003"]);
    expect(first.unlinked).toEqual([]); // its ended page is still up
    expect(editions[0]!.events.map((e) => e.id).sort()).toEqual(["evt_000000000001", "evt_000000000002"]);
  });

  it("leave out an event since called off, and say what was new by when it was first seen", () => {
    const { editions } = load(events, "2027-01-15");
    expect(JSON.stringify(editions)).not.toContain("called off");
    expect(editions[0]!.fresh.map((e) => e.id)).toEqual(["evt_000000000002"]);
    expect(editions.at(-1)!.fresh).toEqual([]);
  });
});
