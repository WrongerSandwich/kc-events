// @vitest-environment node
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { CARD_HEIGHT, CARD_WIDTH, oklchHex, shareCardPng, titleSize, tokenHex, type ShareCard } from "../src/build/share-card";
import { meta } from "../src/generated/meta";
import { slugify } from "../src/lib/slugs";

const card: ShareCard = {
  title: "Dvořák’s New World", kind: "music", kinds: ["music", "comedy"], line: "Friday, October 9, 7:00 pm", where: "The Midland",
  tile: { top: "Fri", day: "9", month: "Oct", label: "Fri Oct 9" },
};

describe("share cards", () => {
  it("converts oklch as a browser does", () => {
    expect(oklchHex(1, 0, 0)).toBe("#ffffff");
    expect(oklchHex(0, 0, 0)).toBe("#000000");
    expect(oklchHex(0.985, 0, 0)).toBe("#fafafa"); // --bg, as Base.astro's theme-color has it
    expect(oklchHex(0.628, 0.2577, 29.23)).toBe("#ff0000");
  });

  it("has a shade and a tint for every kind the site lists", () => {
    for (const kind of meta.kinds) for (const token of [`kind-${slugify(kind)}`, `kind-${slugify(kind)}-tint`]) expect(tokenHex(token)).toMatch(/^#[0-9a-f]{6}$/);
    expect(() => tokenHex("no-such")).toThrow(/no-such/);
  });

  it("draws a card at the size the share tags say, on a clean ground", async () => {
    const png = await shareCardPng(card);
    const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([CARD_WIDTH, CARD_HEIGHT]);
    // Under the header's rule and over the tile nothing is drawn; a dithered palette once left bands of tint about here.
    const strip = data.subarray(112 * CARD_WIDTH * 3, 145 * CARD_WIDTH * 3);
    expect(new Set(strip)).toEqual(new Set([0xfa]));
  });

  it("draws a recurring event's, with no date to put in a tile, and a venue's drawing", async () => {
    const { tile: _, ...undated } = card;
    const plain = await shareCardPng({ ...undated, line: "Every Tuesday" });
    const venue = { slug: "midland", name: "The Midland", kindCounts: { music: 9 } } as ShareCard["venue"];
    expect((await shareCardPng({ ...undated, line: "Every Tuesday", venue: venue! })).equals(plain)).toBe(false);
  });

  it("sets a longer title smaller, and smaller again beside a drawing", () => {
    expect(titleSize("Kenny G", true)).toBeGreaterThan(titleSize("x".repeat(40), true));
    expect(titleSize("x".repeat(60), false)).toBeGreaterThan(titleSize("x".repeat(60), true));
  });
});
