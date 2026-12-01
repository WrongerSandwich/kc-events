/**
 * The controlled lists an event's kind and neighborhood come from. What the model says is matched
 * against the list ignoring case and punctuation and replaced by the list's own spelling; anything
 * else falls to the list's escape hatch.
 */
import { ELSEWHERE_IN_THE_METRO, type RunConfig } from "./config.js";
import { normalizeName, sameVenue } from "./identity.js";
import type { Registry } from "./registry.js";

/** The list's own spelling of a value, or undefined when it is not on the list. */
function fromList(value: string | null, list: readonly string[]): string | undefined {
  if (value === null || normalizeName(value) === "") return undefined;
  return list.find((item) => normalizeName(item) === normalizeName(value));
}

/** A kind from the taxonomy; anything not on it is "other". */
export function toKind(value: string | null, kinds: readonly string[]): string {
  return fromList(value, kinds) ?? "other";
}

/** The region that lists this neighborhood, in any spelling; undefined for the catch-all or anything unlisted. */
export function regionOf(neighborhood: string, config: RunConfig): string | undefined {
  const regions = Object.entries(config.neighborhoods);
  return regions.find(([, neighborhoods]) => fromList(neighborhood, neighborhoods) !== undefined)?.[0];
}

/** Whether a place, as a page or a stored event names it, is one the config puts outside the geography (ADR 0015). */
export function outsidePlace(place: string | null, config: RunConfig): boolean {
  return fromList(place, config.outsidePlaces) !== undefined;
}

/** Whether a venue, as a page or a stored event names it, is one that asked not to be listed (ADR 0018). */
export function optedOutVenue(venue: string | null | undefined, config: RunConfig): boolean {
  if (venue === null || venue === undefined) return false;
  return config.optedOutVenues.some((name) => sameVenue(venue, name, config.venueAliases));
}

/**
 * The listing pages of a registry source that is a venue that asked not to be listed (ADR 0018): a record read from
 * one is that venue's whatever venue the page gave it ("Johnson County Community College" on the center's calendar).
 */
export function optedOutPages(registry: Registry, config: RunConfig): string[] {
  return registry.sources
    .filter((s) => optedOutVenue(s.name, config))
    .flatMap((s) => [...s.urls, ...(s.listedAt === undefined ? [] : [s.listedAt])]);
}

/**
 * The controlled neighborhood list: every region's neighborhoods, then the catch-all. A registry
 * source naming a neighborhood no region lists is a config error, not a new neighborhood.
 */
export function neighborhoodList(config: RunConfig, registry: Registry): string[] {
  const list = [...Object.values(config.neighborhoods).flat(), ELSEWHERE_IN_THE_METRO];
  const offList = registry.sources.filter(({ neighborhood }) => fromList(neighborhood, list) === undefined);
  if (offList.length > 0) {
    const named = offList.map((s) => `${s.name} names "${s.neighborhood}"`).join("; ");
    throw new Error(`registry sources name neighborhoods no region lists in the config: ${named}`);
  }
  return list;
}

/** Where an address landed, as an event stores it: a neighborhood on the list, or the catch-all marked unplaced, with what the extractor proposed instead when it proposed something off the list. */
export type Placement = { neighborhood: string; unplaced?: { proposed?: string } };

/**
 * The neighborhood the extractor proposed, from the list; anything off it, or nothing at all,
 * lands in the elsewhere-in-the-metro catch-all, which the report lists, with the proposal when there was one.
 */
export function toNeighborhood(proposed: string | null, list: readonly string[]): Placement {
  const listed = fromList(proposed, list);
  if (listed !== undefined && listed !== ELSEWHERE_IN_THE_METRO) return { neighborhood: listed };
  const offList = proposed !== null && listed === undefined && normalizeName(proposed) !== "";
  return { neighborhood: ELSEWHERE_IN_THE_METRO, unplaced: offList ? { proposed: proposed.trim() } : {} };
}

/**
 * A stored neighborhood placed again against today's list, for an event no page placed this run: the
 * list's own spelling; for the name of a region (written before neighborhoods were grouped under
 * regions), the event's registry source's neighborhood when that region lists it, so the event keeps
 * its region; anything else, the catch-all, which the run then marks unplaced with no proposal: nothing
 * was proposed here.
 */
export function placeStored(stored: string, list: readonly string[], config: RunConfig, sourceNeighborhood?: string): string {
  const listed = fromList(stored, list);
  if (listed !== undefined) return listed;
  const region = fromList(stored, Object.keys(config.neighborhoods));
  if (region !== undefined && sourceNeighborhood !== undefined && regionOf(sourceNeighborhood, config) === region) {
    return fromList(sourceNeighborhood, list)!;
  }
  return ELSEWHERE_IN_THE_METRO;
}
