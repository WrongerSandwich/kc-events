/**
 * Run as `pnpm size` after both builds (`pnpm build` and `pnpm build:e2e`), in CI only (not in `pnpm build`, the
 * deploy build): exits non-zero when a page's compressed transfer (HTML + every CSS and JS file it loads, transitively)
 * exceeds its budget (spec section 9). Font files are not counted: they are the same for every page and woff2 is
 * already compressed; the budget is about markup, styles, and script.
 *
 * The explorer carries every published event, in its rows and in its script, and the front page every don't-miss
 * pick, so on the real build their sizes track the week's data and not the code. CI does run on the home cron's weekly
 * commit, but beside Vercel's build and gating nothing (the manual fallback workflow's commit runs none), so a breach
 * there would only show, red, on the next unrelated pull request. Both are budgeted on the end-to-end build instead,
 * whose fixture dataset and date never change, so their budgets are budgets for code. The data is bounded at build:
 * the explorer's by the 400 KB raw-payload guard (MAX_PAYLOAD_BYTES in src/build/load-dataset.ts), the front page's by
 * a warning past MAX_PICKS (src/build/write-generated.ts). The real explorer is printed too, under a ceiling generous
 * enough for any week the guard lets through (audit E9: 117 KB on the 10-19 run), so a jump in the data is seen.
 * Event pages carry one event each and stay on the real build.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { FRONT_PAGE_BYTES, MAX_PICKS } from "../src/build/write-generated.ts";

/** Paths relative to dist/ of the CSS and JS a page's HTML references: every /_astro/ URL (scripts, stylesheets, island URLs). */
function htmlReferences(html: string): string[] {
  return [...html.matchAll(/\/_astro\/[\w.-]+\.(?:js|css)/g)].map((m) => m[0].slice(1));
}

/**
 * Paths relative to dist/ of the chunks a script imports statically (`import … from "…"`, `import "…"`,
 * `export … from "…"`), relative or /_astro/. A dynamic `import("…")` is not followed: that chunk loads on demand,
 * not with the page.
 */
function staticImports(js: string, from: string): string[] {
  return [...js.matchAll(/\b(?:import|from)\s*["']((?:\.{1,2})?\/[\w./-]+\.(?:js|css))["']/g)].map((m) =>
    m[1]!.startsWith("/") ? m[1]!.slice(1) : posix.join(posix.dirname(from), m[1]!),
  );
}

/** The gzipped bytes of a page and everything it loads with it, and the assets counted. */
export function measure(dist: string, page: string): { bytes: number; assets: string[] } {
  const html = readFileSync(join(dist, page), "utf8");
  let bytes = gzipSync(html).length;
  const seen = new Set<string>();
  const queue = htmlReferences(html);
  while (queue.length > 0) {
    const asset = queue.pop()!;
    if (seen.has(asset) || !existsSync(join(dist, asset))) continue;
    seen.add(asset);
    const content = readFileSync(join(dist, asset), "utf8");
    bytes += gzipSync(content).length;
    if (asset.endsWith(".js")) queue.push(...staticImports(content, asset));
  }
  return { bytes, assets: [...seen] };
}

/**
 * About what one more don't-miss pick adds to the front page, gzipped, up to FIRST_PICK_CEILING (measured 2026-10-11:
 * 16 real picks against the fixture's 4, so the real week's other weight on the page is in it too).
 */
export const PICK_BYTES = 375;
/** The pick ceiling the front page was first sized for (#92), at PICK_BYTES a pick. */
export const FIRST_PICK_CEILING = 20;
/**
 * What each pick past FIRST_PICK_CEILING adds, gzipped (#290; measured 2026-11-21 on the committed dataset built as of 11-16:
 * 15 of its 28 picks taken off came to 3,623 bytes, 15 of its close calls made picks to 3,522).
 */
export const MORE_PICK_BYTES = 240;
/** The don't-miss picks the fixture build publishes (e2e/fixtures/events.json on its SITE_TODAY; a test holds it). */
export const FIXTURE_PICKS = 4;

/** Each page's budget in gzipped bytes and the build it is measured on: "real" is dist/, "fixture" is the end-to-end build. */
export const BUDGETS: { page: string; budget: number; build: "real" | "fixture" }[] = [
  // The front page's code budget: what is left of its real-data budget once a week at the pick ceiling is paid for, the
  // picks to the first ceiling at PICK_BYTES and those past it at MORE_PICK_BYTES, so raising the ceiling (#290) grew
  // the real-data budget by the picks' cost alone and gave the code no more room.
  {
    page: "index.html",
    budget: FRONT_PAGE_BYTES - (FIRST_PICK_CEILING - FIXTURE_PICKS) * PICK_BYTES - (MAX_PICKS - FIRST_PICK_CEILING) * MORE_PICK_BYTES,
    build: "fixture",
  },
  // 50 KB, plus 200 bytes for a run's days (#143), 250 for each row's link to its venue's page (#137), and 100 for the calendar
  // writer's page link and extra properties, which the feeds use (#136), and 300 for the report form's two CSP hashes, which every
  // page's policy carries (#129), and the dependency bump of #152, and 200 each for the saved view's own empty state and for the
  // scroll padding that keeps a focused row clear of the sticky bar (audit 2026-10-21), and 750 for opening on the week with
  // day chips and Keep going (#183), and 100 for the no-script note's links to the kind and region pages, and 400 for the
  // calendar writer's notes, categories and free time, and the export named after its slice (#190), and 350 for each row's
  // kind chip linking its kind's page, the footer's Venues link, and the head's colour-scheme, theme-color and locale tags (#188),
  // and 300 for one component vocabulary: Save's bookmark and names, the bar's icons, chips as links, per-row link names (#181),
  // and 300 for the front page's next pass: a row's Don't miss on its date line on phones, the staleness banner's warning sign
  // in every page's sprite, and the closing-date wording (#184; measured 284 on the fixture build), and 400 for the next
  // accessibility pass: a <time> on each row, Skip past results, forced colours, phone-sized chips and prefers-contrast (#194;
  // measured 399), less 500 for the header's Saved link and staleness banner as plain script rather than Svelte islands (#195; measured 551),
  // and 1,300 for the explorer critique of 2026-10-24: a count on each kind and region chip, the empty state's ways out, the
  // phone sheet's Show button, the date presets offered once a day, Sort in the bar, and the Show switches' lines (measured 1,247),
  // and 300 for the audit of 2026-10-24: 24 px row targets from 1024 px, an off switch for the / shortcut, and the open
  // sheet scrolling a tabbed-to control clear of its Show button (measured 263), and 200 for the home critique of 2026-10-24
  // late: the calendar writer putting a run in one event's own file as one day to go, which the export bundles (measured 161),
  // and 1,700 for the explorer critique of 2026-10-25: the phone bar's swiping row of kind chips, stuck lines, icon-only
  // Clear and saved view buttons and Filters control, Export after the results, quiet Saves on phone rows, the Every
  // date pill, the fades at the rail's and the kind row's ends, and the sheet's Show button unfilled in the dark
  // (measured 1,670 against a 55,006 build), and 400 for the pick tag carrying the reason on each row, with the six
  // reasons' words and the "Pick:" a screen reader hears (#273; measured 363), and 100 for a run with days listed under
  // the day it can next be gone to, its closing day when none of its weekdays is left, open or still to open (measured 51
  // against a 57,049 build), and 700 for the Deco direction's shared pieces (#293): the display capitals on the page's
  // heading, the thick and thin rules, the stepped shapes' tokens and the footer's sunburst (measured 681 against a
  // 57,079 build), and 2,700 for Svelte's own runtime (5.57.3 to 5.60.2: its chunk went from 16,772 bytes to 19,402 when
  // its batching was reworked in 5.58.1, with none of this site's code changed; measured 2,716 against a 57,737 build),
  // and 300 for a search covering every date and today's begun events folding into Earlier today (measured 265 against a
  // 60,585 build), and 1,600 for the phone bar's date menu, a span's last day said in its rows, and the saves store in a
  // file of its own (measured 1,551 against a 60,850 build), and 800 for the header's mark on the page it is on, the saved
  // view's own heading, short venue names, and a folded group found open, at the same row, on coming back (measured 744
  // against a 62,411 build), and 750 for search in everyday words and in the descriptions it fetches, the saved view's
  // title, and an exhibition kept on now on a day its museum is shut (measured 714 against a 63,155 build)
  { page: "explore.html", budget: 64_050, build: "fixture" },
  // The real explorer, the week's events and all: about 190 KB at the raw-payload guard, so this trips only on a jump.
  { page: "explore.html", budget: 200_000, build: "real" },
  // A page with no island of its own loads no Svelte runtime: the header's Saved link and staleness banner are plain
  // script (#195; audit 2026-10-21, A18). The 404 stands for those pages: 13.3 KB with the Deco direction's shared
  // pieces (#293; measured 678 over a 12,654 build), against 32.8 KB with the runtime, so this trips if it comes back.
  { page: "404.html", budget: 13_700, build: "fixture" },
  // How it works: the page with the most markup, nine sections of diagrams drawn in HTML, and the one stylesheet of its
  // own (src/styles/how-it-works.css, 3.4 KB since #310), with no island and no script. Its content does not grow with the week:
  // a run changes the strip's figures and the spend bar's segments, never their number. 29.6 KB measured (16 KB over
  // the 404's shell; the facts pass's corrections were 380 bytes of it), so this trips on a runtime or a second copy
  // of the sheet, and on a section added without a look. And 300 for the diagrams' Deco dress (#310): the thick and thin
  // rule heading each figure, the double hairline between the run's phases, the labels in the display capitals, the
  // phases as a list of lists, and a swatch on each line of the spend key (measured 280 against a 29,815 build). And 200 for the
  // saves store the header reads in a file of its own, now that the lists' Save reads it too (measured 142 against a 30,273 build). And 200 for
  // the header and layout taking a page that sets the site's name itself, and the stylesheets split for it (measured 173 over 30,473).
  { page: "about/how-it-works.html", budget: 30_700, build: "fixture" },
];

function main(): void {
  const dirs = {
    real: new URL("../dist/", import.meta.url).pathname,
    fixture: new URL("../dist-e2e/", import.meta.url).pathname,
  };
  for (const [build, dir] of Object.entries(dirs)) {
    if (!existsSync(dir)) {
      console.error(`no ${dir}: run \`pnpm ${build === "real" ? "build" : "build:e2e"}\` first`);
      process.exit(1);
    }
  }
  const dist = dirs.real;
  let failed = false;
  const check = (page: string, budget: number, bytes: number, assets: string[]) => {
    const ok = bytes <= budget;
    if (!ok) failed = true;
    console.log(`${ok ? "ok  " : "OVER"} ${page}: ${bytes} / ${budget} bytes gzipped (${assets.length} assets)`);
  };
  for (const { page, budget, build } of BUDGETS) {
    const { bytes, assets } = measure(dirs[build], page);
    check(`${page} (${build === "fixture" ? "fixture" : "real"} data)`, budget, bytes, assets);
  }
  // Event pages share their scripts and differ only in markup, so the largest one is the one that could go over; venue
  // pages (#137) likewise, their markup growing with the venue's events. A kind or region page (#138) lists a whole
  // slice through the horizon with no island, so its ceiling is for the data: Central KC was 59 KB on the 10-19 run.
  // Venue, kind and region pages load no Svelte runtime since #195, which took 20 KB off each (Screenland's venue page
  // 36.9 to 17.1 KB, Central KC 58.3 to 38.4 KB, on the 10-19 run), so their ceilings came down by as much. The event
  // page's ceiling rises with its data too: the 10-26 run's largest (Judy Chicago at the Nerman) was 40.0 KB, so 45 KB.
  // A venue's rows have had a Save since 2026-12-23, a button each and its script: 1.4 KB on the largest, so 22 KB.
  for (const [dir, kind, budget] of [["e", "event", 45_000], ["v", "venue", 22_000], ["k", "kind", 80_000], ["r", "region", 80_000]] as const) {
    const pagesDir = join(dist, dir);
    const pages = existsSync(pagesDir) ? readdirSync(pagesDir).filter((f) => f.endsWith(".html")) : [];
    const largest = pages
      .map((f) => ({ page: `${dir}/${f}`, ...measure(dist, `${dir}/${f}`) }))
      .reduce<{ page: string; bytes: number; assets: string[] } | undefined>((max, m) => (max === undefined || m.bytes > max.bytes ? m : max), undefined);
    if (largest) check(`${largest.page} (largest ${kind} page)`, budget, largest.bytes, largest.assets);
  }
  if (failed) process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1]!).href) main();
