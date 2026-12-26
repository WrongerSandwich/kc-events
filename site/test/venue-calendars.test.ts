// @vitest-environment node
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { venueCalendars } from "../src/build/venue-calendars";
import { tempDir } from "./fixtures/temp-dir";

/** The committed report of a real weekly run, and a registry of sources it names. */
const REPORT = new URL("../../data/runs/2026-12-21.json", import.meta.url);

function lookup(withReport = true) {
  const dir = tempDir("calendars-");
  mkdirSync(join(dir, "runs"));
  if (withReport) copyFileSync(REPORT, join(dir, "runs", "2026-12-21.json"));
  const source = (name: string, url: string, more = "status: active") => `  - { name: "${name}", urls: ["${url}"], kind: music, neighborhood: Downtown, ${more} }\n`;
  writeFileSync(join(dir, "registry.yaml"), `sources:\n${[
    source("Kansas City Public Library", "https://kclibrary.org/events"),
    source("Kansas City Symphony", "https://www.kcsymphony.org/calendar", 'status: excluded, reason: "names no hall"'),
    source("A Source Added Since", "https://new.test/events"),
  ].join("")}`);
  return venueCalendars({ registryPath: join(dir, "registry.yaml"), datasetPath: join(dir, "events.json"), lastSuccessfulRun: "2026-12-21T07:00:00-06:00", aliases: { "Kansas City Public Library": ["KC Library"] } });
}

describe("venueCalendars", () => {
  it("finds a venue's source by its name, its site's host or where its events were found, and says what the last weekly run made of it", () => {
    const calendarOf = lookup();
    const read = { state: "read", on: "2026-12-21" };
    expect(calendarOf({ name: "Kansas City Public Library" })).toEqual(read);
    expect(calendarOf({ name: "Plaza Branch", url: "https://www.kclibrary.org/plaza" })).toEqual(read);
    expect(calendarOf({ name: "Waldo Branch", sources: new Set(["Kansas City Public Library"]) })).toEqual(read);
  });

  it("calls a source the registry excludes, and a venue with none, not read, and says nothing of one added since the run", () => {
    const calendarOf = lookup();
    expect(calendarOf({ name: "Kansas City Symphony" })).toEqual({ state: "not-read" });
    expect(calendarOf({ name: "Some Bar", url: "https://bar.test/" })).toEqual({ state: "not-read" });
    expect(calendarOf({ name: "A Source Added Since" })).toBeUndefined();
  });

  it("says nothing at all without a report to say it from", () => {
    expect(lookup(false)({ name: "Kansas City Public Library" })).toBeUndefined();
  });
});
