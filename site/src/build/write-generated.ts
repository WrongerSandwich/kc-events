/**
 * Writes meta.ts, events.ts, ended.ts, redirects.ts, editions.ts, descriptions.ts, changes.ts, venues.ts, about.ts,
 * and how-it-works.ts for the pages and islands to import (modules of their own so each page and island ships only what
 * it renders; the editions go to the front page and their own pages, descriptions, the ended events and the redirects to
 * the event page alone, the changes to the changes page, the venues and what the site says about the job to the Astro
 * pages, and a run's figures to the How it works page), and events.json in the public directory: the published events
 * with their descriptions, never the job's raw file, whose evidence, leads, counters, and held-back records stay in git;
 * and search.json, the descriptions alone, for the explorer's search. Paths and the clock are parameters so a test can
 * write somewhere else.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PUBLISHED_SCHEMA_VERSION } from "../lib/schema-version";
import type { PublishedDataset } from "../lib/types";
import { loadPublished } from "./load-dataset.ts";

/** What the front page may weigh on real data: HTML, CSS, and JS, gzipped. */
export const FRONT_PAGE_BYTES = 57_100; // 50 KB, plus 200 bytes for a run's days (#143), 300 for the calendar subscription line (#136), 300 for the report form's two CSP hashes (#129) and the dependency bump of #152, 200 for the lede saying a model makes the picks (audit 2026-10-21), and 1,400 for the By kind and By region rows, the subscription's https address with its copy button, and the head's colour-scheme, theme-color and locale tags (#188), and 200 for forced colours, phone-sized chips and prefers-contrast (#194; measured 180 on the fixture build), less 700 for the header's Saved link and staleness banner as plain script rather than Svelte islands (#195; measured 717), and 300 for the home critique of 2026-10-24: the picks filter's All chip, the calendar block's heading and two controls, and a span's last day (measured 249), and 100 for the explorer critique of 2026-10-24: a kind as a capitalised label, and a link chip without a pill (measured 42), and 100 for the audit of 2026-10-24: the week strip saying today in words and in forced colours, and the header nav wrapping at large text (measured 78), and 500 for the home re-critique of 2026-10-24: chips counting only what is still to come, a span's last day folding once begun or ended, and the calendar block's steps behind a disclosure (measured 461), and 200 for the home critique of 2026-10-24 late: the first section dated from tomorrow once today is done, and a run's own calendar file as one day to go (measured 142), and 400 for the home critique of 2026-10-25: the next days' picks as cards at the weekend, Today on a run that plays today, and the kind and region lists folded into columns (measured 326), and 500 for the pick tag carrying the reason on each card, leading its why-line, with the six reasons' words (#273; measured 464), and 3,600 for 15 more picks, the ceiling raised from 20 to the curation prompt's 35 (#290; 240 a pick, measured on the committed dataset built as of 2026-11-16, whose front page was 55,519 bytes with its 28), and 1,100 for the Deco direction (#293): the display capitals on headings and labels, the stepped tile and its ring, the crown, the thick and thin rules, and the footer's sunburst on every page (measured 1,074 on the fixture build), and 200 for the site's identity (#304): the Organization that publishes it in the JSON-LD, the WebSite's publisher and alternate name, and the head's link to the dataset (measured 111), and 800 for the front page critique of 2026-11-24: On now, a section of rows for the runs on all week and past Sunday, the rows on one grid with the pick tag under the date, the kind chips one swiping row on phones, and 24 px links on a card (measured 742), and 2,700 for Svelte's own runtime, which every page with an island loads: its batching was reworked in 5.58.1 and the chunk went from 16,772 bytes to 19,402 at 5.60.2, with none of this site's code changed (measured 2,721 against a 49,853 build; 5.61.1 is 19,365, so it is not coming back down), and 5,200 for the venue drawings (#149): the ten large drawings as symbols, one on each pick at a venue that has one, and the Around town section (measured 5,340 against a 52,565 build), and 1,000 for Also this week, up to six rows of the other events in a week with fewer than four picks, all of today's carried since they drop off as they begin (measured 969 against a 57,907 build), and 200 for Save on the lists that load no Svelte runtime, whose script splits the saves store into a file of its own (measured 252 against a 58,876 build), and 300 for the header's mark on the page it is on and the stylesheets and data shared with the explorer (measured 252 against a 59,128 build), less 12,000 for the weekly edition (ADR 0019): plain HTML and a short script where the picks were a Svelte island, with every day of the week listed (measured 46,546 on the fixture build against 59,380; the real page is 49,219 in the week of 2026-12-31 and 53,101 in the busy one of 12-10)
/**
 * The most don't-miss picks the front page was sized for, the top of the curation prompt's calibration figure of 25 to
 * 35 across the horizon (CALIBRATION in src/curation-compare.ts; tests hold the three together): its code budget,
 * measured on the fixture build, leaves room in FRONT_PAGE_BYTES for this many (scripts/size-check.ts). A week over it
 * is a warning, not a failed deploy.
 */
export const MAX_PICKS = 35;
/** The low end of the curation prompt's figure, for the warning's words alone. */
const PROMPT_LOW_PICKS = 25;

export function writeGenerated(opts: { datasetPath: string; configPath: string; venuesPath?: string; registryPath?: string; outDir: string; publicDir: string; today?: string; now?: Date }): { eventCount: number; buildToday: string } {
  const { events, ended, redirects, descriptions, about, changes, venues, movedVenues, howItWorks, editions, ...meta } = loadPublished({
    datasetPath: opts.datasetPath,
    configPath: opts.configPath,
    ...(opts.venuesPath === undefined ? {} : { venuesPath: opts.venuesPath }),
    ...(opts.registryPath === undefined ? {} : { registryPath: opts.registryPath }),
    ...(opts.today === undefined ? {} : { today: opts.today }),
  });

  mkdirSync(opts.outDir, { recursive: true });
  const header = "// Generated by src/build/generate.ts from the dataset; do not edit.\n";
  writeFileSync(join(opts.outDir, "meta.ts"), `${header}import type { PublishedMeta } from "../lib/types";\nexport const meta: PublishedMeta = ${JSON.stringify(meta)};\n`);
  writeFileSync(join(opts.outDir, "events.ts"), `${header}import type { PublishedEvent } from "../lib/types";\nexport const events: PublishedEvent[] = ${JSON.stringify(events)};\n`);
  // Past events' pages (#303) in modules of their own, which only the event page imports: no list, feed or payload can
  // pick them up by importing the events.
  writeFileSync(join(opts.outDir, "ended.ts"), `${header}import type { PublishedEvent } from "../lib/types";\nexport const ended: PublishedEvent[] = ${JSON.stringify(ended)};\n`);
  writeFileSync(join(opts.outDir, "redirects.ts"), `${header}import type { PublishedRedirects } from "../lib/types";\nexport const redirects: PublishedRedirects = ${JSON.stringify(redirects)};\n`);
  writeFileSync(join(opts.outDir, "descriptions.ts"), `${header}import type { PublishedDescriptions } from "../lib/types";\nexport const descriptions: PublishedDescriptions = ${JSON.stringify(descriptions)};\n`);
  writeFileSync(join(opts.outDir, "changes.ts"), `${header}import type { PublishedChanges } from "../lib/types";\nexport const changes: PublishedChanges = ${JSON.stringify(changes)};\n`);
  writeFileSync(join(opts.outDir, "venues.ts"), `${header}import type { MovedVenues, PublishedVenue } from "../lib/types";\nexport const venues: PublishedVenue[] = ${JSON.stringify(venues)};\nexport const movedVenues: MovedVenues = ${JSON.stringify(movedVenues)};\n`);
  writeFileSync(join(opts.outDir, "about.ts"), `${header}import type { PublishedAbout } from "../lib/types";\nexport const about: PublishedAbout = ${JSON.stringify(about)};\n`);
  writeFileSync(join(opts.outDir, "how-it-works.ts"), `${header}import type { PublishedHowItWorks } from "../lib/types";\nexport const howItWorks: PublishedHowItWorks = ${JSON.stringify(howItWorks)};\n`);
  writeFileSync(join(opts.outDir, "editions.ts"), `${header}import type { PublishedEdition } from "../lib/types";\nexport const editions: PublishedEdition[] = ${JSON.stringify(editions)};\n`);
  const dontMiss = events.filter((e) => e.dontMiss);
  if (dontMiss.length > MAX_PICKS) {
    console.warn(`site: ${dontMiss.length} don't-miss picks, over the curation prompt's ${PROMPT_LOW_PICKS} to ${MAX_PICKS} and the ${MAX_PICKS} the front page's ${FRONT_PAGE_BYTES / 1000} KB budget was sized for; curation is flagging more than it should`);
  }

  mkdirSync(opts.publicDir, { recursive: true });
  const published: PublishedDataset = {
    schemaVersion: PUBLISHED_SCHEMA_VERSION,
    generatedAt: (opts.now ?? new Date()).toISOString(),
    lastSuccessfulRun: meta.lastSuccessfulRun,
    events: events.map((e) => (descriptions[e.id] === undefined ? e : { ...e, description: descriptions[e.id]! })),
  };
  writeFileSync(join(opts.publicDir, "events.json"), JSON.stringify(published));
  // The descriptions alone, by event id, half of events.json: the explorer fetches them when a search begins.
  const listed = events.flatMap((e) => (descriptions[e.id] === undefined ? [] : [[e.id, descriptions[e.id]!]]));
  writeFileSync(join(opts.publicDir, "search.json"), JSON.stringify(Object.fromEntries(listed)));
  return { eventCount: events.length, buildToday: meta.buildToday };
}
