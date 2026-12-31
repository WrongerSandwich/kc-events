// @vitest-environment node
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { buildVenues, readVenueTable as readTable, type VenueRow } from "../src/build/venues";
import { loadPublished } from "../src/build/load-dataset";
import type { VenueCalendar } from "../src/lib/types";
import { addressLine, closedLine, mapUrl, NOTHING_LISTED, venueDirectory, venueJsonLd, venuePath, venueSlug } from "../src/lib/venues";
import { activeEvent, configYaml, dataset, expired, withArchive, write } from "./fixtures/dataset";
import { event } from "./fixtures/event";
import { tempDir } from "./fixtures/temp-dir";

const aliases = { "Kauffman Center for the Performing Arts": ["Kauffman Center", "Helzberg Hall"] };
/** The config the table is checked against (src/venues.ts): the fixture config's neighborhoods and these aliases. */
const tableConfig = { neighborhoods: { "Central KC": ["Crossroads", "Downtown"], "Johnson County": ["Olathe"], Northland: ["Northland"] }, venueAliases: aliases };
const readVenueTable = (path: string | undefined) => readTable(path, tableConfig);

function table(yaml: string): string {
  const path = join(tempDir("kc-venues-"), "venues.yaml");
  writeFileSync(path, yaml);
  return path;
}

const kauffman: Omit<VenueRow, "hours"> = {
  name: "Kauffman Center for the Performing Arts",
  address: { street: "1601 Broadway Blvd", locality: "Kansas City", region: "MO", postalCode: "64108" },
  geo: { lat: 39.0937, lng: -94.5857 },
  url: "https://www.kauffmancenter.org/",
};

describe("venueSlug", () => {
  it("is the name in lowercase words joined by dashes", () => {
    expect(venueSlug("Kauffman Center for the Performing Arts")).toBe("kauffman-center-for-the-performing-arts");
    expect(venueSlug("Kansas City Zoo & Aquarium")).toBe("kansas-city-zoo-aquarium");
    expect(venueSlug("Central Library (Kansas City Public Library)")).toBe("central-library-kansas-city-public-library");
  });

  it("drops a leading The and apostrophes, and ignores case, so spellings of one venue are one page", () => {
    expect(venueSlug("The Truman")).toBe(venueSlug("Truman"));
    expect(venueSlug("ZHOU B ART CENTER KC")).toBe(venueSlug("Zhou B Art Center KC"));
    expect(venueSlug("Mildred’s")).toBe("mildreds");
    expect(venueSlug("St. Paul's Episcopal Church")).toBe("st-pauls-episcopal-church");
    expect(venueSlug("Café Corazón")).toBe("cafe-corazon");
    expect(venueSlug("Salón La Villa")).toBe("salon-la-villa");
  });

  it("keeps a The that is not the first word", () => {
    expect(venueSlug("Theatre in the Park")).toBe("theatre-in-the-park");
  });

  it("is the page's path under /v/", () => {
    expect(venuePath("The Truman")).toBe("/v/truman");
  });
});

describe("readVenueTable", () => {
  it("reads a row, splitting its address", () => {
    const rows = readVenueTable(table(`
- name: Kauffman Center for the Performing Arts
  address: 1601 Broadway Blvd, Kansas City, MO 64108
  lat: 39.0937
  lng: -94.5857
  url: https://www.kauffmancenter.org/
`));
    expect(rows).toEqual([kauffman]);
  });

  it("takes a row with an address alone", () => {
    expect(readVenueTable(table("- name: recordBar\n  address: 1544 Grand Blvd, Kansas City, MO 64108\n"))).toEqual([
      { name: "recordBar", address: { street: "1544 Grand Blvd", locality: "Kansas City", region: "MO", postalCode: "64108" } },
    ]);
  });

  it("takes a district's row with a position and no address", () => {
    expect(readVenueTable(table("- name: Crossroads Arts District\n  lat: 39.0901\n  lng: -94.5837\n"))).toEqual([
      { name: "Crossroads Arts District", geo: { lat: 39.0901, lng: -94.5837 } },
    ]);
  });

  it("refuses a row with neither an address nor a position", () => {
    expect(() => readVenueTable(table("- name: recordBar\n  url: https://www.therecordbar.com/\n"))).toThrow(/row "recordBar": row has neither an address nor a position/);
  });

  it("has no rows when given no table", () => {
    expect(readVenueTable(undefined)).toEqual([]);
  });

  it("refuses a table path with no file there, so a moved table cannot drop every address unnoticed", () => {
    const path = join(tempDir("kc-venues-"), "absent.yaml");
    expect(() => readVenueTable(path)).toThrow(`no venue table at ${path}`);
  });

  it.each([
    ["an address not in the one shape", "  address: 1544 Grand Blvd, Kansas City MO 64108\n", /row "recordBar": address is not one line/],
    ["a state other than Missouri or Kansas", "  address: 1544 Grand Blvd, Kansas City, IA 64108\n", /address is not one line/],
    ["lat without lng", "  address: 1544 Grand Blvd, Kansas City, MO 64108\n  lat: 39.09\n", /has lat without lng/],
    ["a position outside the metro (a dropped sign)", "  address: 1544 Grand Blvd, Kansas City, MO 64108\n  lat: 39.09\n  lng: 94.58\n", /lng/],
    ["a key it does not know", "  address: 1544 Grand Blvd, Kansas City, MO 64108\n  slug: rb\n", /recordBar/],
    ["a URL that is not http or https", "  address: 1544 Grand Blvd, Kansas City, MO 64108\n  url: javascript:alert(1)\n", /url is not an http or https URL/],
  ])("refuses %s, naming the row", (_, rest, message) => {
    expect(() => readVenueTable(table(`- name: recordBar\n${rest}`))).toThrow(message);
  });

  it("names a row without a name by its place in the list", () => {
    expect(() => readVenueTable(table("- address: 1544 Grand Blvd, Kansas City, MO 64108\n"))).toThrow(/venue table row 1:/);
  });

  it("takes a row with the job's neighborhood (ADR 0013, #258), which the page does not carry, and refuses one no region lists", () => {
    expect(readVenueTable(table("- name: recordBar\n  address: 1544 Grand Blvd, Kansas City, MO 64108\n  neighborhood: Crossroads\n"))).toEqual([
      { name: "recordBar", address: { street: "1544 Grand Blvd", locality: "Kansas City", region: "MO", postalCode: "64108" } },
    ]);
    expect(() => readVenueTable(table("- name: recordBar\n  address: 1544 Grand Blvd, Kansas City, MO 64108\n  neighborhood: Topeka\n"))).toThrow(/"recordBar" names "Topeka", which no region lists/);
  });

  it("refuses a row keyed on an alias, naming the venue to key it on", () => {
    expect(() => readVenueTable(table("- name: Kauffman Center\n  address: 1601 Broadway Blvd, Kansas City, MO 64108\n"))).toThrow(
      'venue table row "Kauffman Center" is a name venueAliases files under "Kauffman Center for the Performing Arts"; key the row on "Kauffman Center for the Performing Arts"',
    );
    expect(() => readVenueTable(table("- name: Helzberg Hall\n  address: 1601 Broadway Blvd, Kansas City, MO 64108\n"))).toThrow(/key the row on "Kauffman Center for the Performing Arts"/);
  });
});

describe("buildVenues", () => {
  const build = (over: Partial<Parameters<typeof buildVenues>[0]> = {}) =>
    buildVenues({ rows: [], events: [], records: [], aliases, ...over });

  it("makes a page for every venue a published event is at, by name, from its events alone", () => {
    const venues = build({
      events: [
        event({ id: "evt_a", venue: "recordBar" }),
        event({ id: "evt_b", venue: "The Truman", neighborhood: "Midtown" }),
        event({ id: "evt_c", venue: "recordBar" }),
      ],
    });
    expect(venues).toEqual([
      { slug: "recordbar", name: "recordBar", neighborhood: "Crossroads", region: "Central KC" },
      { slug: "truman", name: "The Truman", neighborhood: "Midtown", region: "Central KC" },
    ]);
  });

  it("puts spellings of one venue on one page, named as most of its events name it", () => {
    const venues = build({
      events: [
        event({ id: "evt_a", venue: "ZHOU B ART CENTER KC" }),
        event({ id: "evt_b", venue: "Zhou B Art Center KC" }),
        event({ id: "evt_c", venue: "Zhou B Art Center KC" }),
      ],
    });
    expect(venues.map((v) => [v.slug, v.name])).toEqual([["zhou-b-art-center-kc", "Zhou B Art Center KC"]]);
  });

  it("gives a venue with a row its address, position, and site, under the row's name", () => {
    const venues = build({ rows: [kauffman], events: [event({ venue: "KAUFFMAN CENTER FOR THE PERFORMING ARTS", neighborhood: "Downtown" })] });
    expect(venues).toEqual([{ slug: "kauffman-center-for-the-performing-arts", ...kauffman, neighborhood: "Downtown", region: "Central KC" }]);
  });

  it("makes a page for a row whose venue has nothing coming up", () => {
    const venues = build({ rows: [{ name: "recordBar", address: kauffman.address }], records: [{ venue: "recordBar", kind: "music" }] });
    expect(venues).toEqual([{ slug: "recordbar", name: "recordBar", address: kauffman.address, kindCounts: { music: 1 } }]);
  });

  it("counts every record at a venue by kind, under its display name (#149)", () => {
    const venues = build({
      rows: [kauffman],
      records: [
        { venue: "Kauffman Center", kind: "music" },
        { venue: "Helzberg Hall", kind: "music" },
        { venue: "KAUFFMAN CENTER FOR THE PERFORMING ARTS", kind: "theater/dance" },
        { venue: "recordBar", kind: "music" },
      ],
    });
    // recordBar has a record and no page: no published event, no row.
    expect(venues.map((v) => [v.slug, v.kindCounts])).toEqual([["kauffman-center-for-the-performing-arts", { music: 2, "theater/dance": 1 }]]);
    expect(build({ rows: [kauffman] })[0]!.kindCounts).toBeUndefined();
  });

  it("takes a row for a venueAliases entry no event is at", () => {
    expect(build({ rows: [kauffman] }).map((v) => v.name)).toEqual([kauffman.name]);
  });

  it("knows a venue by any record in the dataset, as the site names it", () => {
    expect(build({ rows: [{ ...kauffman }], records: [{ venue: "Helzberg Hall", kind: "music" }], aliases: { [kauffman.name]: ["Helzberg Hall"] } })).toHaveLength(1);
  });

  it("keeps a row for a venue no record in the dataset names, with a warning, so an archived venue cannot refuse a deploy", () => {
    // The job archives expired records eight weeks on; a row whose venue's last record went that way must not fail the
    // weekly data commit's build. Its page lists nothing until an event appears.
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const venues = build({ rows: [{ ...kauffman, name: "Knuckleheads" }], records: [{ venue: "recordBar", kind: "music" }] });
      expect(venues.map((v) => v.name)).toEqual(["Knuckleheads"]);
      expect(warned).toHaveBeenCalledWith(expect.stringMatching(/^site: venue table row "Knuckleheads" names no venue a record in the dataset is at/));
    } finally {
      warned.mockRestore();
    }
  });

  it("refuses a row spelled other than the site spells the venue", () => {
    expect(() => build({ rows: [{ ...kauffman, name: "the truman" }], records: [{ venue: "The Truman", kind: "music" }] })).toThrow('venue table row "the truman" is spelled other than the site spells "The Truman"; key the row on "The Truman"');
  });

  it("refuses two rows for one page", () => {
    const rows = [{ ...kauffman, name: "The Truman" }, { ...kauffman, name: "Truman" }];
    expect(() => build({ rows, records: [{ venue: "The Truman", kind: "music" }, { venue: "Truman", kind: "music" }] })).toThrow('venue table rows "The Truman" and "Truman" are one venue page, /v/truman; keep one');
  });

  it("refuses a venue name with nothing to make a slug from", () => {
    expect(() => build({ events: [event({ venue: "★" })] })).toThrow(/no letter or digit/);
  });
});

describe("venueDirectory", () => {
  const venue = (slug: string, name: string, region?: string) => ({ slug, name, ...(region !== undefined && { neighborhood: region, region }) });

  it("lists venues under their region in the config's order, by slug within it, with their event counts", () => {
    const groups = venueDirectory(
      [venue("truman", "The Truman", "Central KC"), venue("granada", "The Granada", "Northland"), venue("recordbar", "recordBar", "Central KC")],
      [event({ id: "evt_a", venue: "recordBar" }), event({ id: "evt_b", venue: "The Truman" }), event({ id: "evt_c", venue: "recordBar" }), event({ id: "evt_d", venue: "The Granada" })],
      ["Central KC", "Johnson County", "Northland"],
    );
    expect(groups.map((g) => [g.heading, g.venues.map((v) => `${v.venue.name} ${v.events}`)])).toEqual([
      ["Central KC", ["recordBar 2", "The Truman 1"]],
      ["Northland", ["The Granada 1"]],
    ]);
  });

  it("lists a venue with a row and nothing coming up last, under its own heading", () => {
    const groups = venueDirectory([venue("kauffman", "Kauffman Center"), venue("recordbar", "recordBar", "Central KC")], [event()], ["Central KC"]);
    expect(groups.map((g) => [g.heading, g.venues.map((v) => v.venue.name)])).toEqual([
      ["Central KC", ["recordBar"]],
      [NOTHING_LISTED, ["Kauffman Center"]],
    ]);
  });
});

describe("the directory's venues with nothing coming up", () => {
  it("groups them by whether the last weekly run read their calendars, a heading for each that has any", () => {
    const quiet = (slug: string, calendar?: VenueCalendar) => ({ slug, name: slug, ...(calendar !== undefined && { calendar }) });
    const groups = venueDirectory([quiet("a", { state: "not-read" }), quiet("b", { state: "read", on: "2026-10-05" }), quiet("c"), quiet("d", { state: "not-read" })], [], []);
    expect(groups.map((g) => [g.heading, g.quiet, g.venues.map((v) => v.venue.slug)])).toEqual([
      ["Calendar read, nothing coming up", true, ["b"]],
      ["Calendar not read", true, ["a", "d"]],
      [NOTHING_LISTED, true, ["c"]],
    ]);
  });
});

describe("closedLine", () => {
  const hours = { line: "Mon 10 am–5 pm", source: "https://museum.test/visit", read: "2026-12-20" };
  it("names the closures of the next eight weeks, or says there are none, or that the museum's site names none", () => {
    const closed = [{ from: "2026-12-24", to: "2027-01-04" }, { from: "2027-01-18", to: "2027-01-18" }, { from: "2027-07-04", to: "2027-07-04" }];
    expect(closedLine({ ...hours, closed }, "2026-12-31")).toBe("Closed Thu Dec 24–Mon Jan 4 and Mon Jan 18.");
    expect(closedLine({ ...hours, closed: closed.slice(2) }, "2026-12-31")).toBe("No holiday closures in the next eight weeks.");
    expect(closedLine(hours, "2026-12-31")).toBe("Its site names no holiday closures, so check before going on one.");
  });
});

describe("venue helpers", () => {
  it("writes the address on one line", () => {
    expect(addressLine(kauffman.address!)).toBe("1601 Broadway Blvd, Kansas City, MO 64108");
  });

  it("searches the map by name and address, so it opens the venue's listing, not a bare pin", () => {
    expect(mapUrl({ slug: "k", ...kauffman })).toBe(
      "https://www.google.com/maps/search/?api=1&query=Kauffman%20Center%20for%20the%20Performing%20Arts%2C%201601%20Broadway%20Blvd%2C%20Kansas%20City%2C%20MO%2064108",
    );
  });

  it("searches the map by position for a row with no address, and has no map for a venue with neither", () => {
    expect(mapUrl({ slug: "crossroads", name: "Crossroads Arts District", geo: { lat: 39.0901, lng: -94.5837 } })).toBe("https://www.google.com/maps/search/?api=1&query=39.0901,-94.5837");
    expect(mapUrl({ slug: "recordbar", name: "recordBar" })).toBeUndefined();
  });

  it("describes a venue with a row as a Place with its address, position, and site", () => {
    const ld = venueJsonLd({ slug: "kauffman-center-for-the-performing-arts", ...kauffman }, "https://www.kcthisweek.com/v/kauffman-center-for-the-performing-arts");
    expect(ld).toEqual({
      "@context": "https://schema.org",
      "@type": "Place",
      "@id": "https://www.kcthisweek.com/v/kauffman-center-for-the-performing-arts",
      name: "Kauffman Center for the Performing Arts",
      address: { "@type": "PostalAddress", streetAddress: "1601 Broadway Blvd", addressLocality: "Kansas City", addressRegion: "MO", postalCode: "64108", addressCountry: "US" },
      geo: { "@type": "GeoCoordinates", latitude: 39.0937, longitude: -94.5857 },
      url: "https://www.kauffmancenter.org/",
    });
  });

  it("describes a venue without one by its name alone", () => {
    expect(venueJsonLd({ slug: "recordbar", name: "recordBar" }, "https://www.kcthisweek.com/v/recordbar")).toEqual({
      "@context": "https://schema.org", "@type": "Place", "@id": "https://www.kcthisweek.com/v/recordbar", name: "recordBar",
    });
  });
});

describe("loadPublished's venues", () => {
  it("reads the table beside the dataset and keys it on the venue as the site shows it", () => {
    const config = `${configYaml}venueAliases:\n  ${kauffman.name}: [Helzberg Hall]\n`;
    const paths = write(dataset([activeEvent({ venue: "Helzberg Hall", neighborhood: "Downtown" }), activeEvent({ id: "evt_000000000002" })]), config);
    const venuesPath = table(`- name: ${kauffman.name}\n  address: 1601 Broadway Blvd, Kansas City, MO 64108\n`);
    const p = loadPublished({ ...paths, venuesPath });
    expect(p.venues.map((v) => [v.slug, v.address?.street])).toEqual([
      ["kauffman-center-for-the-performing-arts", "1601 Broadway Blvd"],
      ["recordbar", undefined],
    ]);
  });

  it("gives an exhibition with no days its museum's open ones, until the row's hours run out", () => {
    const run = { venue: "The Museum", recurrence: "limited-run", start: "2026-09-26", end: "2026-12-13" } as const;
    const paths = write(dataset([
      activeEvent({ ...run, kind: "art/exhibitions" }),
      activeEvent({ ...run, id: "evt_000000000002", kind: "music" }),
      activeEvent({ id: "evt_000000000003", venue: "The Museum", kind: "art/exhibitions" }),
    ]));
    const row = (through: string) => table(`- name: The Museum\n  lat: 39.05\n  lng: -94.58\n  hours: { open: { Mon: 10:00-17:00, Thu: 12:00-20:30, Fri: 12:00-20:30, Sat: 10:00-17:00, Sun: 10:00-17:00 }, closed: [2026-10-01, 2026-10-08/2026-10-10, 2027-01-01], source: https://museum.test/visit, read: 2026-10-01, through: ${through} }\n`);
    const { events, venues } = loadPublished({ ...paths, venuesPath: row("2026-10-05") });
    expect(events[0]).toMatchObject({ days: [1, 4, 5, 6, 0], daysLine: "Thu–Mon", venueDays: true, closed: ["2026-10-08", "2026-10-09", "2026-10-10"] });
    expect(venues.find((v) => v.name === "The Museum")!.hours).toEqual({
      line: "Sat–Mon 10 am–5 pm, Thu & Fri noon–8:30 pm", closed: [{ from: "2026-10-08", to: "2026-10-10" }, { from: "2027-01-01", to: "2027-01-01" }], source: "https://museum.test/visit", read: "2026-10-01",
    });
    for (const e of events.slice(1)) expect(e).not.toHaveProperty("days");
    const later = loadPublished({ ...paths, venuesPath: row("2026-10-04") });
    expect(later.events[0]).not.toHaveProperty("days");
    expect(later.venues.find((v) => v.name === "The Museum")).not.toHaveProperty("hours");
  });

  it("fails the build on a row that names an alias", () => {
    const config = `${configYaml}venueAliases:\n  ${kauffman.name}: [Helzberg Hall]\n`;
    const paths = write(dataset([activeEvent()]), config);
    expect(() => loadPublished({ ...paths, venuesPath: table("- name: Helzberg Hall\n  address: 1601 Broadway Blvd, Kansas City, MO 64108\n") })).toThrow(/key the row on/);
  });
});

describe("venue page lifetime", () => {
  const slugs = (paths: ReturnType<typeof write>) => loadPublished(paths).venues.map((v) => v.slug);

  it("keeps the page of a venue whose last event passed 100 days ago, from the archive, listing nothing", () => {
    const paths = withArchive([activeEvent()], [expired("evt_00000000000a", "Knuckleheads", 100, "past", { neighborhood: "Northland" })]);
    const p = loadPublished(paths);
    expect(p.venues.find((v) => v.slug === "knuckleheads")).toEqual({ slug: "knuckleheads", name: "Knuckleheads", neighborhood: "Northland", region: "Northland", kindCounts: { music: 1 } });
    expect(p.events.map((e) => e.venue)).toEqual(["recordBar"]);
  });

  it("keeps a venue whose last record is still in the live dataset, expired as past", () => {
    expect(slugs(write(dataset([activeEvent(), expired("evt_00000000000a", "Knuckleheads", 20)])))).toContain("knuckleheads");
  });

  it("keeps a venue for 365 days after its last event and no longer", () => {
    expect(slugs(withArchive([activeEvent()], [expired("evt_00000000000a", "Knuckleheads", 365)]))).toContain("knuckleheads");
    expect(slugs(withArchive([activeEvent()], [expired("evt_00000000000a", "Knuckleheads", 366)]))).not.toContain("knuckleheads");
    expect(slugs(withArchive([activeEvent()], [expired("evt_00000000000a", "Knuckleheads", 400)]))).not.toContain("knuckleheads");
  });

  it("goes by a run's last day, not its first", () => {
    const run = expired("evt_00000000000a", "Knuckleheads", 500, "past", { recurrence: "limited-run", end: "2026-09-01" });
    expect(slugs(withArchive([activeEvent()], [run]))).toContain("knuckleheads");
  });

  it("makes no page for a venue whose records expired for any other reason", () => {
    for (const reason of ["duplicate", "promotion", "index-page", "outside-geography", "opted-out", "two-strike", "cancelled", "not-public", "stale"]) {
      expect(slugs(withArchive([activeEvent()], [expired("evt_00000000000a", "Knuckleheads", 10, reason)])), reason).not.toContain("knuckleheads");
    }
  });

  it("makes no page for a venue whose record passed without ever being verified, so was never published", () => {
    const never = expired("evt_00000000000a", "Knuckleheads", 10, "past", { lastVerified: undefined, verificationFailures: 1 });
    expect(slugs(withArchive([activeEvent()], [never]))).not.toContain("knuckleheads");
  });

  it("makes no page for a street address or generic words kept as a venue", () => {
    const paths = withArchive([activeEvent()], [expired("evt_00000000000a", "1120 Central Avenue, Kansas City, KS 66102", 10), expired("evt_00000000000b", "Galleries", 10)]);
    expect(slugs(paths)).toEqual(["recordbar"]);
  });

  it("makes no page for a venue in a place outside the geography", () => {
    const config = `${configYaml}outsidePlaces: [Lawrence]\n`;
    const paths = withArchive([activeEvent()], [expired("evt_00000000000a", "Liberty Hall", 10, "past", { neighborhood: "Lawrence" })], config);
    expect(slugs(paths)).not.toContain("liberty-hall");
  });

  it("publishes nothing at a venue that asked not to be listed, by any of its names: no event, ended page, redirect or venue page (ADR 0018)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const config = `${configYaml}optedOutVenues: [Midwest Trust Center]\nvenueAliases:\n  Midwest Trust Center: [Yardley Hall]\n`;
      const paths = withArchive(
        [
          activeEvent(),
          activeEvent({ id: "evt_00000000000a", venue: "Midwest Trust Center at Johnson County Community College", description: "Gone." }),
          expired("evt_00000000000b", "Yardley Hall", 10, "past", { description: "Gone too." }),
          expired("evt_00000000000e", "Yardley Hall", 12, "duplicate", { duplicateOf: "evt_00000000000a" }),
          // Read from the venue's own calendar under another venue name: the run expired it as opted-out (#335).
          expired("evt_00000000000f", "Johnson County Community College", 10, "opted-out", { description: "Gone as well." }),
        ],
        [expired("evt_00000000000c", "Midwest Trust Center", 100), expired("evt_00000000000d", "Johnson County Community College", 100, "opted-out")],
        config,
      );
      const p = loadPublished(paths);
      const gone = ["evt_00000000000a", "evt_00000000000b", "evt_00000000000c", "evt_00000000000d", "evt_00000000000e", "evt_00000000000f"];
      expect(p.events.map((e) => e.id)).toEqual(["evt_000000000001"]);
      expect(p.ended.map((e) => e.id)).toEqual([]);
      expect(Object.keys(p.redirects).filter((id) => gone.includes(id))).toEqual([]);
      expect(Object.keys(p.descriptions).filter((id) => gone.includes(id))).toEqual([]);
      expect(p.venues.map((v) => v.slug)).toEqual(["recordbar"]);
      expect(warn.mock.calls.map((c) => String(c[0])).some((m) => m.includes("1 active event") && m.includes("asked not to be listed"))).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });

  it("places a kept venue where most of its records within the year are, the most recent breaking a tie", () => {
    const knuckleheads = (archived: unknown[]) => loadPublished(withArchive([activeEvent()], archived)).venues.find((v) => v.slug === "knuckleheads");
    const olathe = expired("evt_00000000000a", "Knuckleheads", 200, "past", { neighborhood: "Olathe" });
    const northland = expired("evt_00000000000c", "Knuckleheads", 30, "past", { neighborhood: "Northland" });
    expect(knuckleheads([olathe, northland])).toMatchObject({ neighborhood: "Northland", region: "Northland" });
    expect(knuckleheads([olathe, expired("evt_00000000000b", "Knuckleheads", 190, "past", { neighborhood: "Olathe" }), northland])).toMatchObject({ neighborhood: "Olathe", region: "Johnson County" });
    expect(knuckleheads([olathe, northland, expired("evt_00000000000d", "Knuckleheads", 400, "past", { neighborhood: "Olathe" })])).toMatchObject({ neighborhood: "Northland" });
  });

  it("names a kept venue as its records do, under its alias's venue", () => {
    const config = `${configYaml}venueAliases:\n  ${kauffman.name}: [Helzberg Hall]\n`;
    const paths = withArchive([activeEvent()], [expired("evt_00000000000a", "Helzberg Hall", 30, "past", { neighborhood: "Downtown" })], config);
    expect(loadPublished(paths).venues.map((v) => v.name)).toContain(kauffman.name);
  });

  it("fails the build on an archive file that does not parse, naming it", () => {
    const paths = write(dataset([activeEvent()]));
    const dir = join(dirname(paths.datasetPath), "archive");
    mkdirSync(dir);
    writeFileSync(join(dir, "2025.json"), JSON.stringify({ schemaVersion: 1, events: [{ id: "nope" }] }));
    expect(() => loadPublished(paths)).toThrow(/archive\/2025\.json/);
  });

  it("lists a kept venue under nothing listed in the directory", () => {
    const p = loadPublished(withArchive([activeEvent()], [expired("evt_00000000000a", "Knuckleheads", 100)]));
    const groups = venueDirectory(p.venues, p.events, p.regions);
    expect(groups.at(-1)).toMatchObject({ heading: NOTHING_LISTED, venues: [{ venue: { slug: "knuckleheads" }, events: 0 }] });
  });
});
