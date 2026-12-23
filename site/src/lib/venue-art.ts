/**
 * Venue drawings (#149): Joseph Schmitz's line art of ten Kansas City buildings, coloured by what each venue hosts.
 * The drawings are outside the repository's MIT License (src/art/venues/LICENSE); the About page credits him.
 * The files in src/art/venues/ are as the artist delivered them, so a revision is dropped in under the same name.
 * Each holds two drawings of the building, a large one (`l-`, about 150 px on the venue's page, and 52 to 96 px on
 * the front page) and a small one (`s-`, 48 px, in the venue directory and on event pages), and each drawing is
 * three groups of strokes: `base` the building's form, `accent` its main features, `detail` the small marks. The
 * file's black and its stroke widths are left behind: VenueArt.astro and VenueArtSymbols.astro colour the groups by
 * the venue's kinds, ranked over every record at it (PublishedVenue.kindCounts), and set the widths. Strokes only,
 * no fill, so one drawing serves the light and dark schemes.
 */
export type ArtRole = "base" | "accent" | "detail";
export type ArtSize = "large" | "small";
/** In the order the groups take the venue's kinds, and are drawn. */
export const ART_ROLES: readonly ArtRole[] = ["base", "accent", "detail"];

/** One drawing at one size: its viewBox and each group's markup, with no colour, width, class or id of its own. */
export type VenueDrawing = { viewBox: string } & Record<ArtRole, string>;

/**
 * What a kind after the venue's top one needs to colour a group: at least this share of the venue's records, and at
 * least two of them (ART_MIN_RECORDS), so one stray booking, a lone comedy night at a cinema, colours nothing.
 */
export const ART_CUTOFF = 0.1;
export const ART_MIN_RECORDS = 2;

/**
 * The kind each stroke group takes: the venue's top kind the base, the second the accent, the third the detail, with
 * the top kind filling any group left over, so a single-kind venue is all one colour. The top kind always counts; a
 * kind after it is left out under ART_CUTOFF of the records or ART_MIN_RECORDS. A tie goes by `order`, the config's
 * list of kinds, so the ranking is the same on every build. A kind not in that list (an old record's, from before the
 * list changed) has no colour token and is ignored. A venue with no record of a listed kind is "other", the grey.
 */
export function artColours(counts: Record<string, number>, order: readonly string[]): Record<ArtRole, string> {
  const listed = Object.entries(counts).filter(([kind, n]) => n > 0 && order.includes(kind));
  const total = listed.reduce((sum, [, n]) => sum + n, 0);
  const ranked = listed
    .sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0]))
    .filter(([, n], i) => i === 0 || (n >= ART_MIN_RECORDS && n >= total * ART_CUTOFF))
    .map(([kind]) => kind);
  const top = ranked[0] ?? "other";
  return { base: top, accent: ranked[1] ?? top, detail: ranked[2] ?? top };
}

/** A group's shapes from a delivered file, less the editor's ids and classes. Throws when the group is missing or holds anything but plain shapes. */
export function artGroup(svg: string, id: string): string {
  const inner = new RegExp(`<g id="${id}">([\\s\\S]*?)</g>`).exec(svg)?.[1];
  if (inner === undefined) throw new Error(`venue drawing has no group "${id}"`);
  const shapes = inner.replace(/\s(?:id|class|data-name)="[^"]*"/g, "").replace(/>\s+</g, "><").trim();
  if (!/^(?:<(?:path|rect|line|circle|ellipse|polyline|polygon)(?:\s(?:d|x|y|x1|y1|x2|y2|cx|cy|r|rx|ry|width|height|points|transform)="[^"<>]*")+\s*\/>)+$/.test(shapes)) {
    throw new Error(`venue drawing group "${id}" holds something other than plain shapes`);
  }
  return shapes;
}

/** Every drawing's frame is this many units wide, so all ten come out at one scale and one stroke weight. */
export const ART_WIDTH = 134;
/** The frame height the small drawings share, and the front page's symbols: the tallest, the Folly, with its stroke. */
export const SMALL_HEIGHT = 124;
/** Room past a shape's edge for half its stroke and a pixel's rounding: the strokes are 2 large and 5.5 small (VenueArt.astro). */
const LARGE_EDGE = 1.5;
const SMALL_EDGE = 4;

/**
 * Where each drawing sits in its file: the x its frame starts at, and the top and bottom of its shapes, by size. The
 * files centre a wide building in the box, so its ground floats above a tall one's. The small frames are all hung
 * from the ground instead, so the drawings stand level down a list; a large one stands alone, so its frame is cut to it.
 *
 * `name` is the short name the front page's Around town has room for. `scale` evens the set up there: every building is
 * drawn to one width, so a tall one (the Folly) looms over a wide one (T-Mobile Center) until it is brought down a little.
 */
type Placement = { name: string; scale?: number; file: string; x?: number; large: [top: number, bottom: number]; small: [top: number, bottom: number] };

/** The drawings, by the venue page's slug (venueSlug of the display name). */
export const ART_PLACEMENTS: Record<string, Placement> = {
  "arrowhead-stadium": { name: "Arrowhead Stadium", file: "arrowhead-stadium", large: [22, 99.8], small: [22, 99.8] },
  // The library's parking garage, whose front is a shelf of books, stands for the library beside it.
  "central-library-kansas-city-public-library": { name: "Central Library", scale: 0.92, file: "kc-library-bookshelf-garage", large: [9.6, 113.1], small: [8.6, 106.3] },
  // Drawn first, as the trial, in a box 4 units narrower than the others'.
  "folly-theater": { name: "Folly Theater", scale: 0.86, file: "folly-theater", x: -2, large: [7.5, 118.5], small: [4.7, 120.3] },
  "kauffman-center-for-the-performing-arts": { name: "Kauffman Center", scale: 0.95, file: "kauffman-center", large: [10, 112], small: [6, 106.1] },
  "midland": { name: "The Midland", scale: 0.93, file: "midland-theatre", large: [3.5, 113.5], small: [4.4, 113.5] },
  "national-wwi-museum-and-memorial": { name: "WWI Museum and Memorial", scale: 0.95, file: "liberty-memorial", large: [5, 112.2], small: [5, 112.2] },
  "nelson-atkins-museum-of-art": { name: "Nelson-Atkins Museum", file: "nelson-atkins-museum", large: [24.4, 104.7], small: [21.2, 104.7] },
  "screenland-armour": { name: "Screenland Armour", scale: 0.94, file: "screenland-armour", large: [5.5, 109.5], small: [9.5, 109.5] },
  "t-mobile-center": { name: "T-Mobile Center", file: "t-mobile-center", large: [24.9, 98], small: [24.9, 98] },
  "union-station-kansas-city": { name: "Union Station", file: "union-station", large: [22, 100], small: [24, 99] },
};

const files = import.meta.glob<string>("../art/venues/*.svg", { query: "?raw", import: "default", eager: true });

const round = (n: number) => Math.round(n * 10) / 10;

/** A venue's drawing at a size; undefined for a venue with none. */
export function venueDrawing(slug: string, size: ArtSize): VenueDrawing | undefined {
  if (!Object.hasOwn(ART_PLACEMENTS, slug)) return undefined;
  const { file, x = 0, ...at } = ART_PLACEMENTS[slug]!;
  const svg = files[`../art/venues/${file}.svg`];
  if (svg === undefined) throw new Error(`no drawing at src/art/venues/${file}.svg for /v/${slug}`);
  const [top, bottom] = at[size];
  const [y, height] = size === "large" ? [top - LARGE_EDGE, bottom - top + 2 * LARGE_EDGE] : [bottom + SMALL_EDGE - SMALL_HEIGHT, SMALL_HEIGHT];
  const group = (role: ArtRole) => artGroup(svg, `${size === "large" ? "l" : "s"}-${role}`);
  return { viewBox: `${x} ${round(y)} ${ART_WIDTH} ${round(height)}`, base: group("base"), accent: group("accent"), detail: group("detail") };
}

/** A drawing as the front page's symbol: one <symbol> a venue, which the picks and Around town both draw with <use>. */
export type VenueSymbol = { id: string; viewBox: string; scale: number } & Record<ArtRole, string>;

/**
 * A venue's large drawing for the front page, its three groups apart for their colours, at the set's evened-out scale.
 * The frame grows as the drawing shrinks, keeping its proportions, its middle and its ground line, so every symbol fills the
 * same box; the caller divides the line's width by the scale, so the line stays one weight across the set.
 */
export function venueSymbol(slug: string): VenueSymbol | undefined {
  const art = venueDrawing(slug, "large");
  if (art === undefined) return undefined;
  const { scale = 1, x = 0, large } = ART_PLACEMENTS[slug]!;
  const [width, height] = [ART_WIDTH / scale, SMALL_HEIGHT / scale];
  const viewBox = [x + ART_WIDTH / 2 - width / 2, large[1] + SMALL_EDGE / scale - height, width, height].map(round).join(" ");
  return { id: `venue-art-${slug}`, viewBox, scale, base: art.base, accent: art.accent, detail: art.detail };
}
