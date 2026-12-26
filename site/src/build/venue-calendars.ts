/**
 * Build-time: what the newest weekly run made of the calendars that list a venue, so a venue page with nothing on it can
 * say whether they were read and gave nothing, could not be read, or are none the run reads.
 */
import { existsSync, readFileSync } from "node:fs";
import { parse as parseYaml } from "yaml";
import { venueAndRoom, type VenueAliases } from "../../../src/identity.ts";
import { parseRegistry } from "../../../src/registry.ts";
import { hostOf } from "../lib/events";
import type { VenueCalendar } from "../lib/types";
import { venueSlug } from "../lib/venues";
import { readWeeklyReport } from "./how-it-works.ts";

/**
 * Looks up a venue's calendars among the registry's sources: the one of its name (through venueAliases, as an event's
 * venue is), the ones on its site's host, and the ones its events were found on (`sources`), since a library branch or a
 * gallery is listed by its system's or district's calendar. One of them read is enough. Undefined, always, without a
 * registry or a weekly report to go by, and for a venue whose only source was added since that run. A source the
 * registry excludes is not read.
 */
export function venueCalendars(opts: { registryPath?: string | undefined; datasetPath: string; lastSuccessfulRun: string; aliases: VenueAliases }): (venue: { name: string; url?: string; sources?: ReadonlySet<string> }) => VenueCalendar | undefined {
  const report = opts.registryPath !== undefined && existsSync(opts.registryPath) ? readWeeklyReport(opts.datasetPath, opts.lastSuccessfulRun) : undefined;
  if (report === undefined) return () => undefined;
  const active = parseRegistry(parseYaml(readFileSync(opts.registryPath!, "utf8"))).sources.filter((s) => s.status === "active");
  const results = new Map(report.sources.map((s) => [s.name, s.result]));
  return ({ name, url, sources }) => {
    const slug = venueSlug(name);
    const onHost = (urls: readonly string[]) => url !== undefined && urls.some((u) => hostOf(u) === hostOf(url));
    const its = active.filter((s) => sources?.has(s.name) || venueSlug(venueAndRoom(s.name, opts.aliases).venue) === slug || onHost([...s.urls, ...(s.listedAt === undefined ? [] : [s.listedAt])]));
    if (its.length === 0) return { state: "not-read" };
    const did = its.map((s) => results.get(s.name));
    if (did.includes("fetched")) return { state: "read", on: report.runDate };
    return did.some((r) => r === "failed" || r === "blocked") ? { state: "failed", on: report.runDate } : undefined;
  };
}
