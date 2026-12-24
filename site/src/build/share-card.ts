/**
 * An event's share card (the preview a chat app shows for its link): the site's light scheme at 1200x630, the date tile,
 * the title, when and where, and the venue's drawing when it has one (#149). Drawn at build, one PNG per published
 * event (pages/e/[id].png.ts), so a link in a group chat says which event it is.
 *
 * satori lays the words out and turns them into outlines, so the PNG does not depend on the fonts of the machine that
 * builds it; sharp draws the SVG. Neither reads CSS variables or oklch, so the colours are read out of tokens.css and
 * converted here, and a token that changes changes the cards.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import satori from "satori";
import sharp from "sharp";
import { kindName } from "../lib/landing";
import { MARK_INNER, MARK_VIEWBOX } from "../lib/mark";
import { kindIcons } from "../lib/kind-icons";
import { slugify } from "../lib/slugs";
import type { Tile } from "../lib/tile";
import type { PublishedVenue } from "../lib/types";
import { ART_ROLES, artColours, venueDrawing } from "../lib/venue-art";
import { siteConfig } from "../site.config";

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;

/** An oklch() colour as sRGB hex, out-of-gamut channels clipped, as the browser shows it near enough. */
export function oklchHex(l: number, c: number, h: number): string {
  const [a, b] = [c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)];
  const [L, M, S] = [l + 0.3963377774 * a + 0.2158037573 * b, l - 0.1055613458 * a - 0.0638541728 * b, l - 0.0894841775 * a - 1.291485548 * b].map((x) => x ** 3) as [number, number, number];
  const rgb = [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
  const channel = (x: number) => Math.round(255 * Math.min(1, Math.max(0, x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)));
  return `#${rgb.map((x) => channel(x).toString(16).padStart(2, "0")).join("")}`;
}

/** Read from the site's folder, where every build and test runs: an import would be empty under vitest, which drops CSS. */
const tokens = readFileSync("src/styles/tokens.css", "utf8");

/** A colour token's light-scheme value (its first in tokens.css) in hex. Throws for one that is not there. */
export function tokenHex(name: string): string {
  const found = new RegExp(`--${name}:\\s*oklch\\(([\\d.]+) ([\\d.]+) ([\\d.]+)\\)`).exec(tokens);
  if (found === null) throw new Error(`tokens.css has no oklch colour --${name}`);
  return oklchHex(Number(found[1]), Number(found[2]), Number(found[3]));
}

const require = createRequire(import.meta.url);
const font = (name: string, path: string, weight: 500 | 600 | 700) => ({ name, weight, style: "normal" as const, data: readFileSync(require.resolve(path)) });
let fonts: ReturnType<typeof font>[] | undefined;
/** woff, since satori reads no woff2; the latin-ext files after the latin, for a name like Dvořák's. */
const loadFonts = () => (fonts ??= [
  ...([500, 600] as const).flatMap((w) => [
    font("Geist", `@fontsource/geist/files/geist-latin-${w}-normal.woff`, w),
    font("Geist Ext", `@fontsource/geist/files/geist-latin-ext-${w}-normal.woff`, w),
  ]),
  font("Josefin Sans", "@fontsource/josefin-sans/files/josefin-sans-latin-700-normal.woff", 700),
]);

type Node = { type: string; props: { style: Record<string, unknown>; children?: unknown } };
const box = (style: Record<string, unknown>, children?: unknown): Node => ({ type: "div", props: { style: { display: "flex", ...style }, children } });
/** Text cut to `lines` lines with an ellipsis. */
const words = (text: string, lines: number, style: Record<string, unknown>) => box({ ...style, display: "block", lineClamp: lines }, text);

/** What a card says. `tile` for a dated event; `line` its date, or a recurring one's schedule. */
export type ShareCard = { title: string; kind: string; tile?: Tile; line: string; where: string; venue?: PublishedVenue; kinds: readonly string[] };

/** The title's size: large enough to read in a chat's thumbnail, smaller as it grows, and smaller still over a drawing. */
export function titleSize(title: string, drawn: boolean): number {
  if (title.length <= 18) return 84;
  if (title.length <= 48) return drawn ? 62 : 70;
  if (drawn) return 46;
  return title.length <= 72 ? 60 : 52;
}

/** The drawing's square, which gives a long title its lines. */
const artBox = (title: string) => (title.length <= 48 ? 280 : 230);

/** The venue's drawing in the card's lower right corner, coloured by the venue's kinds as on the site. */
function drawing(card: ShareCard): string {
  const art = card.venue && venueDrawing(card.venue.slug, "shared");
  if (!art) return "";
  const size = artBox(card.title);
  const colours = artColours(card.venue!.kindCounts ?? {}, card.kinds);
  const groups = ART_ROLES.map((role) => `<g stroke="${tokenHex(`kind-${slugify(colours[role])}`)}">${art[role]}</g>`).join("");
  return `<svg x="${CARD_WIDTH - 64 - size}" y="${CARD_HEIGHT - 48 - size}" width="${size}" height="${size}" viewBox="${art.viewBox}" preserveAspectRatio="xMaxYMax meet" fill="none" stroke-width="${2 / art.scale}" stroke-linecap="round" stroke-linejoin="round">${groups}</svg>`;
}

/** The card as an SVG with its words as outlines. */
export async function shareCardSvg(card: ShareCard): Promise<string> {
  const [ink, muted, ground] = [tokenHex("fg"), tokenHex("fg-muted"), tokenHex("bg")];
  const [hue, tint] = [tokenHex(`kind-${slugify(card.kind)}`), tokenHex(`kind-${slugify(card.kind)}-tint`)];
  const art = drawing(card);
  const caps = { fontFamily: "Josefin Sans", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.12em" };
  const tile = card.tile && box({ flexDirection: "column", alignItems: "center", width: 188, height: 226, marginRight: 44, paddingTop: 34, flexShrink: 0, color: hue }, [
    box({ ...caps, fontSize: 30, lineHeight: 1 }, card.tile.top),
    box({ fontSize: 104, fontWeight: 600, lineHeight: 1, marginTop: 4, letterSpacing: "-0.03em" }, card.tile.day),
    box({ ...caps, fontSize: 30, lineHeight: 1, marginTop: 10 }, card.tile.month),
  ]);
  const tree = box({ boxSizing: "border-box", width: CARD_WIDTH, height: CARD_HEIGHT, flexDirection: "column", padding: "0 64px", color: ink, fontFamily: "Geist, Geist Ext" }, [
    box({ ...caps, height: 96, alignItems: "center", paddingLeft: 58, paddingTop: 8, fontSize: 32, letterSpacing: "0.16em" }, siteConfig.name),
    box({ marginTop: 50 }, [
      ...(tile ? [tile] : []),
      box({ flexDirection: "column", width: CARD_WIDTH - 128 - (tile ? 232 : 0) }, [
        box({ alignItems: "center", paddingLeft: 42, height: 32, fontSize: 28, fontWeight: 600, color: hue }, kindName(card.kind)),
        words(card.title, 3, { marginTop: 14, fontSize: titleSize(card.title, art !== ""), fontWeight: 600, lineHeight: 1.12, letterSpacing: "-0.025em" }),
      ]),
    ]),
    box({ position: "absolute", left: 64, bottom: 52, width: art === "" ? CARD_WIDTH - 128 : CARD_WIDTH - 128 - artBox(card.title) - 40, flexDirection: "column" }, [
      words(card.line, 2, { fontSize: card.line.length > 48 ? 36 : 40, fontWeight: 600, lineHeight: 1.2, letterSpacing: "-0.015em" }),
      words(card.where, 2, { marginTop: 8, fontSize: 34, fontWeight: 500, lineHeight: 1.25, color: muted }),
    ]),
  ]);
  const text = await satori(tree as unknown as Parameters<typeof satori>[0], { width: CARD_WIDTH, height: CARD_HEIGHT, fonts: loadFonts() });
  // What is not words goes under them: the ground, the header's mark and its thick and thin rule, the tile's stepped
  // shape (tokens.css's --shoulders), the kind's icon, the drawing.
  const s = 12; // a shoulder's step
  const [x, y, w, h] = [64, 153, 188, 226];
  const shoulders = `M${x} ${y + 2 * s}h${s}v${-s}h${s}v${-s}h${w - 4 * s}v${s}h${s}v${s}h${s}V${y + h}H${x}z`;
  const drops = ["sports", "comedy", "festivals-markets", "talks-readings", "music"]
    .reduce((svg, kind, i) => svg.replace(`class="drop drop-${i + 1}"`, `fill="${tokenHex(`kind-${kind}`)}"`), MARK_INNER);
  const iconX = card.tile ? 64 + 188 + 44 : 64;
  const under = [
    `<rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="${ground}"/>`,
    `<svg x="64" y="26" width="42" height="42" viewBox="${MARK_VIEWBOX}" fill="${ink}">${drops}</svg>`,
    `<rect y="96" width="${CARD_WIDTH}" height="6" fill="${ink}"/><rect y="106" width="${CARD_WIDTH}" height="2" fill="${ink}"/>`,
    card.tile ? `<path d="${shoulders}" fill="${tint}"/>` : "",
    `<svg x="${iconX}" y="147" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="${hue}" color="${hue}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${kindIcons[slugify(card.kind)] ?? ""}</svg>`,
    art,
  ].join("");
  return text.replace(/^(<svg[^>]*>)/, (open) => open + under);
}

/** The card as a PNG, in a palette: flat colour and line, so it is a few tens of KB. Undithered: dithering left bands of a tint in the ground. */
export async function shareCardPng(card: ShareCard): Promise<Buffer> {
  return sharp(Buffer.from(await shareCardSvg(card))).png({ palette: true, colours: 64, dither: 0 }).toBuffer();
}
