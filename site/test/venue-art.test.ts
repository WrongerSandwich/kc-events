// @vitest-environment node
import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { venues } from "../src/generated/venues";
import { ART_CUTOFF, ART_MIN_RECORDS, ART_PLACEMENTS, ART_ROLES, artColours, artGroup, venueDrawing, venueSymbol } from "../src/lib/venue-art";

const order = ["music", "theater/dance", "comedy", "art/exhibitions", "festivals/markets", "food/drink", "sports", "film", "talks/readings", "outdoors/community", "other"];

describe("artColours", () => {
  it("gives every group the one kind of a single-kind venue", () => {
    expect(artColours({ comedy: 8 }, order)).toEqual({ base: "comedy", accent: "comedy", detail: "comedy" });
  });

  it("gives the groups the kinds by rank: base, accent, detail", () => {
    expect(artColours({ film: 2, "talks/readings": 3, "theater/dance": 4, music: 13 }, order)).toEqual({ base: "music", accent: "theater/dance", detail: "talks/readings" });
  });

  it("fills the detail with the top kind for a two-kind venue", () => {
    expect(artColours({ film: 5, "art/exhibitions": 3 }, order)).toEqual({ base: "film", accent: "art/exhibitions", detail: "film" });
  });

  it("leaves out a kind under the cutoff: a tenth of the records, and at least two of them", () => {
    expect(ART_CUTOFF).toBe(0.1);
    expect(ART_MIN_RECORDS).toBe(2);
    // 2 of 20 is at the cutoff and counts; 2 of 21 is under it; a lone record never counts, however few there are.
    expect(artColours({ comedy: 18, other: 2 }, order).accent).toBe("other");
    expect(artColours({ comedy: 19, other: 2 }, order).accent).toBe("comedy");
    expect(artColours({ comedy: 8, other: 1 }, order).accent).toBe("comedy");
  });

  it("always takes the top kind, even a lone record, and breaks a tie by the config's order", () => {
    expect(artColours({ film: 1 }, order)).toEqual({ base: "film", accent: "film", detail: "film" });
    expect(artColours({ film: 3, music: 3, comedy: 3 }, order)).toEqual({ base: "music", accent: "comedy", detail: "film" });
  });

  it("ignores a kind the config does not list, and is grey with none it does", () => {
    expect(artColours({ film: 18, music: 2, zines: 20 }, order)).toEqual({ base: "film", accent: "music", detail: "film" });
    expect(artColours({ zines: 1 }, order)).toEqual({ base: "other", accent: "other", detail: "other" });
    expect(artColours({}, order)).toEqual({ base: "other", accent: "other", detail: "other" });
  });
});

describe("artGroup", () => {
  it("takes a group's shapes without the editor's ids and classes", () => {
    expect(artGroup('<svg><g id="l-base">\n  <path id="Vector" data-name="V 1" class="cls-1" d="M1,2h3"/>\n  <rect class="cls-1" x="1" y="2" width="3" height="4"/>\n</g></svg>', "l-base")).toBe('<path d="M1,2h3"/><rect x="1" y="2" width="3" height="4"/>');
  });

  it("refuses a missing group, and one holding a script, a style or a colour", () => {
    expect(() => artGroup("<svg></svg>", "l-base")).toThrow('no group "l-base"');
    for (const inner of ["<script>x</script>", '<path d="M0,0" onload="x"/>', '<path d="M0,0" stroke="#000"/>', ""]) {
      expect(() => artGroup(`<g id="s-base">${inner}</g>`, "s-base"), inner).toThrow("something other than plain shapes");
    }
  });
});

describe("venueDrawing", () => {
  it("has both sizes for every placed venue, each keyed on a page the site makes", () => {
    for (const slug of Object.keys(ART_PLACEMENTS)) {
      expect(venues.map((v) => v.slug), slug).toContain(slug);
      for (const size of ["large", "small"] as const) {
        const art = venueDrawing(slug, size)!;
        for (const role of ART_ROLES) expect(art[role], `${slug} ${size} ${role}`).toMatch(/^</);
      }
    }
  });

  it("places every delivered file once", () => {
    const files = readdirSync(new URL("../src/art/venues/", import.meta.url)).filter((f) => f.endsWith(".svg")).map((f) => f.replace(/\.svg$/, ""));
    expect(Object.values(ART_PLACEMENTS).map((p) => p.file).sort()).toEqual(files.sort());
  });

  it("gives the small drawings one frame size, so they stand level in a list", () => {
    const frames = Object.keys(ART_PLACEMENTS).map((slug) => venueDrawing(slug, "small")!.viewBox.split(" ").slice(2).join(" "));
    expect(new Set(frames)).toEqual(new Set(["134 124"]));
  });

  it("is undefined for a venue with none", () => {
    expect(venueDrawing("recordbar", "large")).toBeUndefined();
    expect(venueDrawing("constructor", "large")).toBeUndefined();
  });
});

describe("venueSymbol", () => {
  it("keeps every drawing's box in one proportion, whatever its scale, so they share a ground line", () => {
    for (const slug of Object.keys(ART_PLACEMENTS)) {
      const { viewBox, scale, base, accent, detail } = venueSymbol(slug)!;
      const [, y, width, height] = viewBox.split(" ").map(Number) as [number, number, number, number];
      expect(width / height, slug).toBeCloseTo(134 / 124, 2);
      expect(width * scale, slug).toBeCloseTo(134, 0);
      // The ground sits one line's half-width over the foot of the box, in the box's own terms.
      expect((y + height - ART_PLACEMENTS[slug]!.large[1]) * scale, slug).toBeCloseTo(4, 0);
      for (const group of [base, accent, detail]) expect(group).toMatch(/^<.*\/>$/s);
    }
  });

  it("is undefined for a venue with none", () => {
    expect(venueSymbol("recordbar")).toBeUndefined();
  });
});
