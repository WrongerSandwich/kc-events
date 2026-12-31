import { slugify } from "./slugs";
import { addDays, formatDay } from "./dates";
import type { Geo, PublishedEvent, PublishedVenue, VenueAddress, VenueCalendar, VenueHours } from "./types";

/**
 * A venue page's slug, from the venue's display name (#137): apostrophes dropped, a leading "The" too, so "The Truman"
 * and "Truman", or "Zhou B Art Center KC" in capitals, are one page, as the job's normalizeName has them one venue.
 * Derived, never stored, so a result row links its venue without the explorer carrying a slug for every event.
 */
export function venueSlug(name: string): string {
  return slugify(name.replace(/['’]/g, "").replace(/^\s*the\s+/i, ""));
}

export function venuePath(name: string): string {
  return `/v/${venueSlug(name)}`;
}

/** The venue page a venue name is on; build-time callers only, since the browser has no venue list. */
export function venueNamed(venues: readonly PublishedVenue[], name: string): PublishedVenue | undefined {
  const slug = venueSlug(name);
  return venues.find((v) => v.slug === slug);
}

/** How far ahead a venue's closures are named, in days: the reach of the list itself, eight weeks. */
const CLOSURES_AHEAD = 56;

/**
 * What the hours say of holidays: "Closed Thu Dec 24–Mon Jan 4 and Mon Feb 15.", that none its site names is near, or
 * that its site names none at all, which leaves the reader to check.
 */
export function closedLine(h: VenueHours, today: string): string {
  if (h.closed === undefined) return "Its site names no holiday closures, so check before going on one.";
  const near = h.closed.filter((c) => c.from <= addDays(today, CLOSURES_AHEAD));
  if (near.length === 0) return "No holiday closures in the next eight weeks.";
  const said = near.map((c) => (c.from === c.to ? formatDay(c.from) : `${formatDay(c.from)}–${formatDay(c.to)}`));
  return `Closed ${said.length === 1 ? said[0]! : `${said.slice(0, -1).join(", ")} and ${said.at(-1)!}`}.`;
}

/** The heading of the venue directory's last group: the venues with nothing coming up, when no weekly report says why. */
export const NOTHING_LISTED = "Nothing listed right now";

/**
 * The directory's groups of venues with nothing coming up, by what the last weekly run made of their calendars: an empty
 * calendar is word that nothing is on, and one that was never read is not.
 */
export const QUIET_GROUPS: { state: VenueCalendar["state"] | undefined; heading: string; note?: string }[] = [
  { state: "read", heading: "Calendar read, nothing coming up", note: "The last weekly run read the calendars these venues' listings come from and found nothing ahead." },
  { state: "failed", heading: "Calendar could not be read", note: "The last weekly run could not read the calendars these venues' listings come from, so something may be on." },
  { state: "not-read", heading: "Calendar not read", note: "The weekly run reads no calendar for these venues, so something may be on. Each one's page links its own site, when it has one." },
  { state: undefined, heading: NOTHING_LISTED },
];

/** `quiet`: a group of venues with nothing coming up, which the page folds. */
export type DirectoryGroup = { heading: string; note?: string; quiet?: true; venues: { venue: PublishedVenue; events: number }[] };

/**
 * The venue directory, /venues: every venue page, under its region in the config's order, by slug within it (so "The
 * Truman" sorts as Truman), each with how many published events it has; then the venues with none, by why (QUIET_GROUPS).
 */
export function venueDirectory(venues: readonly PublishedVenue[], events: readonly PublishedEvent[], regions: readonly string[]): DirectoryGroup[] {
  const counts = new Map<string, number>();
  for (const e of events) counts.set(venueSlug(e.venue), (counts.get(venueSlug(e.venue)) ?? 0) + 1);
  const entries = [...venues].sort((a, b) => a.slug.localeCompare(b.slug)).map((venue) => ({ venue, events: counts.get(venue.slug) ?? 0 }));
  const groups: DirectoryGroup[] = regions.map((heading) => ({ heading, venues: entries.filter((x) => x.events > 0 && x.venue.region === heading) }));
  for (const { state, heading, note } of QUIET_GROUPS) {
    groups.push({ heading, ...(note !== undefined && { note }), quiet: true, venues: entries.filter((x) => x.events === 0 && x.venue.calendar?.state === state) });
  }
  return groups.filter((g) => g.venues.length > 0);
}

/** The address on one line, as the table writes it. */
export function addressLine(a: VenueAddress): string {
  return `${a.street}, ${a.locality}, ${a.region} ${a.postalCode}`;
}

/**
 * A map search for the venue; a link, never an embedded map or a third-party script. By name and address, so the map
 * opens the venue's own listing rather than a bare pin; a row with no address (a district) goes by its position.
 * Undefined for a venue with neither.
 */
export function mapUrl(v: PublishedVenue): string | undefined {
  const query = v.address !== undefined ? encodeURIComponent(`${v.name}, ${addressLine(v.address)}`) : v.geo !== undefined ? `${v.geo.lat},${v.geo.lng}` : undefined;
  return query === undefined ? undefined : `https://www.google.com/maps/search/?api=1&query=${query}`;
}

/** schema.org PostalAddress for a table row's address. */
export function postalAddressLd(a: VenueAddress): object {
  return { "@type": "PostalAddress", streetAddress: a.street, addressLocality: a.locality, addressRegion: a.region, postalCode: a.postalCode, addressCountry: "US" };
}

/** schema.org GeoCoordinates for a table row's position. */
export function geoLd(geo: Geo): object {
  return { "@type": "GeoCoordinates", latitude: geo.lat, longitude: geo.lng };
}

/** The venue page's JSON-LD: a Place, with its address, position, and site when its table row gives them. */
export function venueJsonLd(v: PublishedVenue, pageUrl: string): object {
  return {
    "@context": "https://schema.org",
    "@type": "Place",
    name: v.name,
    "@id": pageUrl,
    ...(v.address !== undefined && { address: postalAddressLd(v.address) }),
    ...(v.geo !== undefined && { geo: geoLd(v.geo) }),
    ...(v.url !== undefined && { url: v.url }),
  };
}
