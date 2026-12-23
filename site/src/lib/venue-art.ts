/**
 * Venue drawings (#149): Joseph Schmitz's line art of ten Kansas City buildings, coloured by what each venue hosts.
 * The drawings are outside the repository's MIT License (src/art/venues/LICENSE); the About page credits him.
 * The files in src/art/venues/ are as the artist delivered them, so a revision is dropped in under the same name. Each
 * holds two drawings of the building, a detailed one (`l-`) and a simpler one (`s-`), which the site does not use: the
 * detailed one is drawn at every size (settled 2026-12-23, after both were tried). Each is three groups of
 * strokes: `base` the building's form, `accent` its main features, `detail` the small marks. The file's black and its
 * stroke widths are left behind: VenueArt.astro and VenueArtSymbols.astro colour the groups by the venue's kinds, ranked
 * over every record at it (PublishedVenue.kindCounts), and set the widths. Strokes only, no fill, so one drawing serves
 * the light and dark schemes.
 */
export type ArtRole = "base" | "accent" | "detail";
/** In the order the groups take the venue's kinds, and are drawn. */
export const ART_ROLES: readonly ArtRole[] = ["base", "accent", "detail"];

/**
 * How a drawing is framed. "own" is cut to the building, for one that stands alone (the venue's page). "shared" is one
 * box for the whole set, every building on its ground line and at its evened-out scale, for drawings seen together.
 */
export type ArtFrame = "own" | "shared";

/**
 * One drawing: its viewBox, the scale it is drawn at in it, and each group's markup, with no colour, width, class or id
 * of its own. Whoever draws it divides the line's width by the scale, so the line stays one weight across the set.
 */
export type VenueDrawing = { viewBox: string; scale: number } & Record<ArtRole, string>;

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
/** The shared frame's height: the tallest building's, the Folly's, with room to spare. */
export const ART_HEIGHT = 124;
/** Room past a shape's edge for half its stroke and a pixel's rounding: in a frame of its own, and in the shared one, whose lines are wider. */
const OWN_EDGE = 1.5;
const SHARED_EDGE = 4;

/**
 * Where each drawing sits in its file: the x its frame starts at, and the top and bottom of its shapes. The files centre
 * a wide building in the box, so its ground floats above a tall one's; the shared frame hangs them all from the ground.
 *
 * `name` is the short name the front page's Around town has room for. `scale` evens the set up in the shared frame: every
 * building is drawn to one width, so a tall one (the Folly) looms over a wide one (T-Mobile Center) until it is brought
 * down a little.
 */
type Placement = { name: string; scale?: number; file: string; x?: number; y: [top: number, bottom: number] };

/** The drawings, by the venue page's slug (venueSlug of the display name). */
export const ART_PLACEMENTS: Record<string, Placement> = {
  "arrowhead-stadium": { name: "Arrowhead Stadium", file: "arrowhead-stadium", y: [22, 99.8] },
  // The library's parking garage, whose front is a shelf of books, stands for the library beside it.
  "central-library-kansas-city-public-library": { name: "Central Library", scale: 0.92, file: "kc-library-bookshelf-garage", y: [9.6, 113.1] },
  // Drawn first, as the trial, in a box 4 units narrower than the others'.
  "folly-theater": { name: "Folly Theater", scale: 0.86, file: "folly-theater", x: -2, y: [7.5, 118.5] },
  "kauffman-center-for-the-performing-arts": { name: "Kauffman Center", scale: 0.95, file: "kauffman-center", y: [10, 112] },
  "midland": { name: "The Midland", scale: 0.93, file: "midland-theatre", y: [3.5, 113.5] },
  "national-wwi-museum-and-memorial": { name: "WWI Museum and Memorial", scale: 0.95, file: "liberty-memorial", y: [5, 112.2] },
  "nelson-atkins-museum-of-art": { name: "Nelson-Atkins Museum", file: "nelson-atkins-museum", y: [24.4, 104.7] },
  "screenland-armour": { name: "Screenland Armour", scale: 0.94, file: "screenland-armour", y: [5.5, 109.5] },
  "t-mobile-center": { name: "T-Mobile Center", file: "t-mobile-center", y: [24.9, 98] },
  "union-station-kansas-city": { name: "Union Station", file: "union-station", y: [22, 100] },
};

const files = import.meta.glob<string>("../art/venues/*.svg", { query: "?raw", import: "default", eager: true });

const round = (n: number) => Math.round(n * 10) / 10;

/**
 * A venue's drawing; undefined for a venue with none. In the shared frame the box grows as the drawing shrinks, keeping
 * its proportions, its middle and its ground line, so every drawing fills the same box.
 */
export function venueDrawing(slug: string, frame: ArtFrame): VenueDrawing | undefined {
  if (!Object.hasOwn(ART_PLACEMENTS, slug)) return undefined;
  const { file, x = 0, y: [top, bottom], ...placement } = ART_PLACEMENTS[slug]!;
  const svg = files[`../art/venues/${file}.svg`];
  if (svg === undefined) throw new Error(`no drawing at src/art/venues/${file}.svg for /v/${slug}`);
  const scale = frame === "own" ? 1 : (placement.scale ?? 1);
  const [width, height] = [ART_WIDTH / scale, ART_HEIGHT / scale];
  const box = frame === "own"
    ? [x, top - OWN_EDGE, ART_WIDTH, bottom - top + 2 * OWN_EDGE]
    : [x + ART_WIDTH / 2 - width / 2, bottom + SHARED_EDGE / scale - height, width, height];
  const group = (role: ArtRole) => artGroup(svg, `l-${role}`);
  return { viewBox: box.map(round).join(" "), scale, base: group("base"), accent: group("accent"), detail: group("detail") };
}
