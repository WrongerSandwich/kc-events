// @vitest-environment node
// The "data" project (`pnpm test:data`): what the build makes of the committed dataset, where the check needs the week
// to hold something (a one-off, a pick, a recurring event, one whose neighborhood is its region's name, Always there rows). scripts/weekly-run.sh
// runs it on a run's new data, after building the site, before committing (#191). A check whose event the week lacks
// is skipped, not failed: a week with no picks or no such event is not a broken build, and the code is held by the
// unit tests and the end-to-end suite on fixtures. Which Always there picks found nothing goes in the run report.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { alwaysTherePicks } from "../src/always-there";
import { ended } from "../src/generated/ended";
import { events } from "../src/generated/events";
import { redirects } from "../src/generated/redirects";
import { meta } from "../src/generated/meta";
import { pickAlwaysThere } from "../src/lib/always-there";
import { hasStartDay, venueLine } from "../src/lib/events";

const dist = new URL("../dist/", import.meta.url);
const has = (p: string) => existsSync(new URL(p, dist));
const read = (p: string) => readFileSync(new URL(p, dist), "utf8");

// Unlike the unit project, which skips its built-output checks without a matching build, this one is run to check the
// build, so a missing or mismatched dist/ fails it.
const matchesGenerated = has("llms.txt") && read("llms.txt").includes(`Last run: ${meta.lastSuccessfulRun}. ${events.length} active events.`);

const oneOff = events.find((e) => e.recurrence === "one-off");
const recurring = events.find((e) => e.recurrence === "recurring");
// A pick with a start day: one already on with no start carries no Event JSON-LD (eventJsonLd), as GloWild did on 11-26.
const pick = events.find((e) => e.dontMiss && hasStartDay(e));
// The first event whose neighborhood carries its region's name, whichever kind the dataset holds first: "Northland" under Northland, "Kansas City, Kansas" under its own, or the catch-all.
const namedOnce = events.find((e) => e.region === e.neighborhood);
const alwaysThere = pickAlwaysThere(events, alwaysTherePicks);

describe("the build of the committed dataset", () => {
  it("is in dist/, built from the generated modules", () => {
    expect(matchesGenerated, "dist/ is missing or was built from another dataset: run `SITE_TODAY=last-run pnpm build` before `pnpm test:data`").toBe(true);
  });

  // #303: a past event's own URL is all it keeps. Every listing, feed and payload the build writes names none of them.
  const outliving = [...ended.map((e) => e.id), ...Object.keys(redirects)];
  it.skipIf(!matchesGenerated || outliving.length === 0)("keeps ended and redirected events out of every page, feed and file but their own", () => {
    const listings = ["sitemap.xml", "events.json", "llms.txt", "calendar.ics", "explore.html", "index.html", "venues.html", "changes.html"];
    for (const dir of ["calendar", "k", "r", "v"]) for (const f of readdirSync(new URL(`${dir}/`, dist))) listings.push(`${dir}/${f}`);
    for (const file of listings) {
      const text = read(file);
      const named = outliving.filter((id) => text.includes(id));
      expect(named, file).toEqual([]);
    }
    for (const e of ended) {
      expect(read(`e/${e.id}.html`)).toContain("This event has ended.");
      expect(has(`e/${e.id}.ics`)).toBe(false);
    }
    for (const [id, to] of Object.entries(redirects)) expect(read(`e/${id}.html`)).toContain(`<meta http-equiv="refresh" content="0;url=${to}">`);
  });

  it.skipIf(!matchesGenerated || !oneOff)("emits a page and a calendar file per dated event, and none for anything else", () => {
    expect(has(`e/${oneOff!.id}.html`)).toBe(true);
    expect(has(`e/${oneOff!.id}.ics`)).toBe(true);
    expect(read(`e/${oneOff!.id}.html`)).toContain(`href="/e/${oneOff!.id}.ics"`);
    if (recurring) expect(has(`e/${recurring.id}.ics`)).toBe(false);
  });

  it.skipIf(!matchesGenerated || !recurring)("gives a recurring event's page no Add to calendar link", () => {
    expect(read(`e/${recurring!.id}.html`)).not.toContain("Add to calendar");
  });

  it.skipIf(!matchesGenerated || !pick)("carries Event JSON-LD and the share image on a pick's page", () => {
    const html = read(`e/${pick!.id}.html`);
    expect(html).toContain('"@type":"Event"');
    expect(html).toContain('"eventStatus":"https://schema.org/EventScheduled"');
    expect(html).toContain('"addressCountry":"US"');
    // Its own card (share-card.ts), in the share tags and the JSON-LD, and in the build.
    expect(html.split(`/e/${pick!.id}.png`).length - 1).toBe(2);
    expect(has(`e/${pick!.id}.png`)).toBe(true);
    expect(html).toContain('<meta property="og:image:width" content="1200">');
    // Verified from the page linked above when the list is the event's own page, else from the list it was read from (#53).
    expect(html).toMatch(/Date and venue verified .* from (the page linked above|<a [^>]*>the list at [^<]+<\/a>)\./);
  });

  it.skipIf(!matchesGenerated || alwaysThere.length === 0)("leaves a schedule that only repeats its title out of an Always there row", () => {
    const html = read("index.html");
    const detail = (id: string) => html.match(new RegExp(`href="/e/${id}"[^>]*>.*?</a><span class="detail"[^>]*>(.*?)</span>`))?.[1]?.replaceAll("&#39;", "'").replaceAll("&quot;", "\"").replaceAll("&amp;", "&");
    for (const e of alwaysThere) {
      // Every row ends on its venue line, and none opens by repeating its own title.
      expect(detail(e.id), e.title).toMatch(new RegExp(`${RegExp.escape(venueLine(e))}$`));
      expect(detail(e.id), e.title).not.toMatch(new RegExp(`^${RegExp.escape(e.title)} ·`, "i"));
    }
    // While First Friday's record holds the schedule "First Friday" (since the 2026-10-12 run), its row is the venue alone.
    const firstFriday = alwaysThere.find((e) => e.title === "First Friday" && e.schedule === "First Friday");
    if (firstFriday) expect(detail(firstFriday.id)).toBe("Crossroads Arts District");
  });

  it.skipIf(!matchesGenerated || !namedOnce)("names the place once in the location line of an event whose neighborhood is its region's name (#184)", () => {
    // The venue is a link to its page (#137); the line's text is what is read.
    const where = /<p class="where"[^>]*>(.*?)<\/p>/.exec(read(`e/${namedOnce!.id}.html`));
    expect(where, "the event's page has a location line").not.toBeNull();
    // The venue's part is venueLine's, room and all; the place follows it once ("Northland", never "Northland · Northland").
    const text = where![1]!.replace(/<[^>]*>/g, "").replaceAll("&#39;", "'").replaceAll("&quot;", "\"").replaceAll("&amp;", "&");
    expect(text).toBe(`${venueLine(namedOnce!)} · ${namedOnce!.region}`);
  });

  it.skipIf(!matchesGenerated)("gives no two event pages the same title (#189, #301)", () => {
    const titles = new Map<string, string[]>();
    for (const e of events) {
      const title = /<title>(.*?)<\/title>/.exec(read(`e/${e.id}.html`))?.[1];
      expect(title, `e/${e.id}.html has a title`).toBeDefined();
      titles.set(title!.toLowerCase(), [...(titles.get(title!.toLowerCase()) ?? []), e.id]);
    }
    expect([...titles].filter(([, ids]) => ids.length > 1)).toEqual([]);
  });
});
