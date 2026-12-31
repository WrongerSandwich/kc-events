/**
 * Build-time: the venue table, data/venues.yaml (#137, ADR 0013), and the venue pages made from it and the published
 * events. A table row adds an address, a position, and the venue's site to a page every venue with a published event
 * has anyway; a row whose venue has nothing coming up still makes one, and so does a venue for a year after its last
 * published event (VENUE_PAGE_DAYS, ADR 0016). The row's neighborhood is the job's (#258): the
 * run places the venue's events by it, and a page's neighborhood still comes from its events.
 */
import { existsSync, readFileSync } from "node:fs";
import { parse as parseYaml } from "yaml";
import { WEEKDAYS, type Weekday } from "../../../src/dataset.ts";
import { venueAndRoom, type VenueAliases } from "../../../src/identity.ts";
import { ADDRESS, parseVenueTable, type VenueTableConfig } from "../../../src/venues.ts";
import type { Geo, PublishedEvent, PublishedVenue, VenueAddress, VenueCalendar, VenueHours } from "../lib/types";
import { venueSlug } from "../lib/venues";

export type VenueRow = { name: string; address?: VenueAddress; geo?: Geo; url?: string; hours?: OpenHours };

/** A row's hours as the table has them, its days in the week's order and each closure as its first and last date. */
export type OpenHours = { open: [Weekday, string][]; closed?: { from: string; to: string }[]; source: string; read: string; through?: string };

/**
 * Days a venue page stays up after the last day of its last published event (#300): a page that earned a place in
 * search results keeps it through a quiet season, listing nothing, rather than turning into a 404 the week its last
 * event passes. Published is active, or expired as past; see `recentVenues` in load-dataset.ts.
 */
export const VENUE_PAGE_DAYS = 365;

/** A record that keeps its venue's page up: the venue as the site names it, and where the record placed it. */
export type RecentVenue = { venue: string; neighborhood: string; region: string };

function splitAddress(line: string): VenueAddress {
  const [, street, locality, region, postalCode] = ADDRESS.exec(line)!;
  return { street: street!, locality: locality!, region: region as "MO" | "KS", postalCode: postalCode! };
}

/**
 * The rows of a venue table file, parsed as the job parses it (src/venues.ts, against the config's aliases and
 * neighborhoods) and with each address split; none when no path is given. Throws naming the row that does not parse,
 * and when the file is not there: a table moved or renamed would otherwise drop every address from the site without a
 * word.
 */
export function readVenueTable(path: string | undefined, config: VenueTableConfig): VenueRow[] {
  if (path === undefined) return [];
  if (!existsSync(path)) throw new Error(`no venue table at ${path}`);
  return parseVenueTable(parseYaml(readFileSync(path, "utf8")), config).map((r) => ({
    name: r.name,
    ...(r.address !== undefined && { address: splitAddress(r.address) }),
    ...(r.lat !== undefined && { geo: { lat: r.lat, lng: r.lng! } }),
    ...(r.url !== undefined && { url: r.url }),
    ...(r.hours !== undefined && { hours: openHours(r.hours) }),
  }));
}

function openHours({ open, closed, source, read, through }: NonNullable<ReturnType<typeof parseVenueTable>[number]["hours"]>): OpenHours {
  return {
    open: WEEKDAYS.flatMap((d) => (open[d] === undefined ? [] : [[d, open[d]] as [Weekday, string]])),
    ...(closed !== undefined && { closed: closed.map((c) => ({ from: c.split("/")[0]!, to: c.split("/").at(-1)! })).sort((a, b) => a.from.localeCompare(b.from)) }),
    source,
    read,
    ...(through !== undefined && { through }),
  };
}

/** Whether a row's hours are still the ones to go by: they are not past `through`, when they change with the season. */
export function hoursHold(h: OpenHours | undefined, today: string): h is OpenHours {
  return h !== undefined && (h.through === undefined || today <= h.through);
}

/**
 * A run's weekdays in a few characters (#143), written here so no page carries the code: a stretch of three or more in a
 * row as a span, the rest listed, the last after "&": "Fri–Sun", "Sat & Sun", "Tue, Thu & Sat", "Mon, Wed–Fri"; one that runs on from Sunday
 * into Monday is one stretch, "Thu–Mon".
 */
export function daysPhrase(days: readonly Weekday[]): string {
  const runs: Weekday[][] = [];
  for (const d of days) {
    const last = runs.at(-1);
    if (last !== undefined && WEEKDAYS.indexOf(last.at(-1)!) + 1 === WEEKDAYS.indexOf(d)) last.push(d);
    else runs.push([d]);
  }
  const [first, last] = [runs[0]!, runs.at(-1)!];
  if (runs.length > 1 && first[0] === "Mon" && last.at(-1) === "Sun" && first.length + last.length >= 3) runs.splice(0, runs.length, ...runs.slice(1, -1), [...last, ...first]);
  const parts = runs.flatMap((r) => (r.length >= 3 ? [`${r[0]}–${r.at(-1)}`] : r));
  if (parts.length === 1) return parts[0]!;
  return runs.at(-1)!.length >= 3 ? parts.join(", ") : `${parts.slice(0, -1).join(", ")} & ${parts.at(-1)}`;
}

/** "10 am", "8:30 pm", "noon". */
function clock(time: string): string {
  const [h, m] = time.split(":").map(Number) as [number, number];
  if (h === 12 && m === 0) return "noon";
  return `${h % 12 === 0 ? 12 : h % 12}${m === 0 ? "" : `:${String(m).padStart(2, "0")}`} ${h < 12 ? "am" : "pm"}`;
}

/** A row's hours as its pages say them: the days with the same hours together, in the week's order of the first. */
export function publishedHours(h: OpenHours, today: string): VenueHours {
  const byHours = new Map<string, Weekday[]>();
  for (const [day, hours] of h.open) byHours.set(hours, [...(byHours.get(hours) ?? []), day]);
  return {
    line: [...byHours].map(([hours, days]) => `${daysPhrase(days)} ${hours.split("-").map(clock).join("–")}`).join(", "),
    ...(h.closed !== undefined && { closed: h.closed.filter((c) => c.to >= today) }),
    source: h.source,
    read: h.read,
  };
}

/** The value most of the list gives, the first seen of a tie; undefined for an empty list. */
function mostCommon(values: readonly string[]): string | undefined {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: string | undefined;
  for (const [v, c] of counts) if (best === undefined || c > counts.get(best)!) best = v;
  return best;
}

/**
 * The venue pages: one per slug among the published events' venues, the table's rows, and the `recent` records'
 * venues (most recent first; a venue with nothing coming up is named and placed by them). Throws on a row
 * keyed on a known venue spelled another way (one keyed on an alias is refused as the table is parsed), on two rows
 * for one page, and on a venue name with no letter or digit to make a slug from. A row whose venue no record in the
 * dataset is at only warns: the job archives expired records eight weeks on, so a quiet venue's row would otherwise
 * refuse the weekly data commit's build, and the site would stop refreshing (audit 2026-10-21, E2).
 */
export function buildVenues(opts: { rows: VenueRow[]; events: PublishedEvent[]; records: readonly { venue: string; kind: string; source?: string }[]; aliases: VenueAliases; recent?: readonly RecentVenue[]; today?: string; calendarOf?: (venue: { name: string; url?: string; sources?: ReadonlySet<string> }) => VenueCalendar | undefined }): PublishedVenue[] {
  // The display names exactly as the site shows them, so a row also keeps a venue's spelling: "the truman" is no name.
  const records = opts.records.map((r) => ({ venue: venueAndRoom(r.venue, opts.aliases).venue, kind: r.kind, source: r.source }));
  const known = new Set([...records.map((r) => r.venue), ...Object.keys(opts.aliases)]);
  // Every record at the venue by kind, whatever its status: what it generally hosts, which colours its drawing (#149).
  const kindCounts = new Map<string, Record<string, number>>();
  // The registry sources its records were found on.
  const sources = new Map<string, Set<string>>();
  for (const r of records) {
    const slug = venueSlug(r.venue);
    const counts = kindCounts.get(slug) ?? {};
    counts[r.kind] = (counts[r.kind] ?? 0) + 1;
    kindCounts.set(slug, counts);
    if (r.source !== undefined) sources.set(slug, (sources.get(slug) ?? new Set()).add(r.source));
  }
  const knownBySlug = new Map([...known].map((name) => [venueSlug(name), name]));
  const rows = new Map<string, VenueRow>();
  for (const row of opts.rows) {
    const slug = venueSlug(row.name);
    if (!known.has(row.name)) {
      const spelled = knownBySlug.get(slug);
      if (spelled !== undefined) throw new Error(`venue table row "${row.name}" is spelled other than the site spells "${spelled}"; key the row on "${spelled}"`);
      console.warn(`site: venue table row "${row.name}" names no venue a record in the dataset is at, and venueAliases has no entry for it: its page lists nothing until an event appears there; remove the row if the venue is gone`);
    }
    const other = rows.get(slug);
    if (other !== undefined) throw new Error(`venue table rows "${other.name}" and "${row.name}" are one venue page, /v/${slug}; keep one`);
    rows.set(slug, row);
  }

  const bySlug = new Map<string, PublishedEvent[]>();
  for (const e of opts.events) {
    const slug = venueSlug(e.venue);
    if (slug === "") throw new Error(`event ${e.id} is at "${e.venue}", which has no letter or digit to make a venue page's slug from`);
    bySlug.set(slug, [...(bySlug.get(slug) ?? []), e]);
  }

  const recentBySlug = new Map<string, RecentVenue[]>();
  for (const r of opts.recent ?? []) {
    const slug = venueSlug(r.venue);
    if (slug !== "") recentBySlug.set(slug, [...(recentBySlug.get(slug) ?? []), r]);
  }

  const slugs = new Set([...bySlug.keys(), ...rows.keys(), ...recentBySlug.keys()]);
  const venues = [...slugs].map((slug): PublishedVenue => {
    const row = rows.get(slug);
    // A venue with nothing coming up is named and placed by its latest records, which `recent` lists first.
    const events: readonly RecentVenue[] = bySlug.get(slug) ?? recentBySlug.get(slug) ?? [];
    const neighborhood = mostCommon(events.map((e) => e.neighborhood));
    const name = row?.name ?? mostCommon(events.map((e) => e.venue))!;
    // Only a page with nothing on it says why it might have nothing.
    const calendar = bySlug.has(slug) ? undefined : opts.calendarOf?.({ name, ...(row?.url !== undefined && { url: row.url }), ...(sources.has(slug) && { sources: sources.get(slug)! }) });
    return {
      slug,
      name,
      ...(row?.address !== undefined && { address: row.address }),
      ...(row?.geo !== undefined && { geo: row.geo }),
      ...(row?.url !== undefined && { url: row.url }),
      ...(neighborhood !== undefined && { neighborhood, region: events.find((e) => e.neighborhood === neighborhood)!.region }),
      ...(calendar !== undefined && { calendar }),
      ...(opts.today !== undefined && hoursHold(row?.hours, opts.today) && { hours: publishedHours(row.hours, opts.today) }),
      ...(kindCounts.has(slug) && { kindCounts: kindCounts.get(slug) }),
    };
  });
  return venues.sort((a, b) => a.name.localeCompare(b.name));
}
