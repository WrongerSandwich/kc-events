/**
 * Own pages saved between runs. A host that answers only a few pages before a bot challenge (the Kauffman Center's
 * ticket host, #344) is read a page or two a day by `scripts/save-pages.sh` instead of all at once: the job fetches and
 * keeps the pages, with no model call and no change to the dataset, and the next weekly run or midweek pass reads the
 * kept copies in place of asking the host. Every attempt is one file in the state directory, outside the clone, so a
 * day's allowance holds however often the job is started, and a page that failed is not tried again every day.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { RunConfig } from "./config.js";
import type { Event } from "./dataset.js";
import { hostOf } from "./hosts.js";
import type { FetchPort, FetchResult } from "./ports.js";
import { ownPagesDue } from "./run.js";
import { shiftDate } from "./time.js";

/** How many days a saved page is used for, and how long one that answered with an error waits for another try: a week, so a page always meets a run. */
export const SAVED_PAGE_DAYS = 7;

const attemptSchema = z.object({
  url: z.string(),
  /** The local date of the attempt. */
  on: z.string(),
  /** What the fetcher gave back, or absent when it threw. */
  result: z
    .object({ url: z.string(), finalUrl: z.string(), status: z.number(), body: z.string(), robotsAllowed: z.boolean(), challenge: z.string().optional() })
    .optional(),
  error: z.string().optional(),
});

interface Attempt {
  url: string;
  on: string;
  result?: FetchResult | undefined;
  error?: string | undefined;
}

/** Where the saved pages are: beside the home runs' logs, or nowhere when the environment names no home. */
export function savedPagesDir(env: Record<string, string | undefined>): string {
  return join(env.XDG_STATE_HOME || join(env.HOME || homedir(), ".local", "state"), "kc-this-week", "saved-pages");
}

const fileFor = (dir: string, url: string) => join(dir, `${createHash("sha256").update(url).digest("hex").slice(0, 16)}.json`);

/** The attempts still standing on a day, by URL. A directory that is not there holds none, and a file that does not read is passed over. */
export function loadAttempts(dir: string, today: string): Map<string, Attempt> {
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  } catch {
    return new Map();
  }
  const oldest = shiftDate(today, -SAVED_PAGE_DAYS);
  const attempts = new Map<string, Attempt>();
  for (const file of files) {
    try {
      const attempt = attemptSchema.parse(JSON.parse(readFileSync(join(dir, file), "utf8")));
      if (attempt.on >= oldest) attempts.set(attempt.url, attempt as Attempt);
    } catch {
      // A half-read or foreign file costs its page a fetch, never the run.
    }
  }
  return attempts;
}

/** Whether the host itself turned the job away, by a bot challenge or its robots.txt, so nothing more is asked of it that day. */
const refused = (result: FetchResult) => result.challenge !== undefined || !result.robotsAllowed;

const isPage = (result: FetchResult | undefined): result is FetchResult => result !== undefined && !refused(result) && result.status >= 200 && result.status < 300;

/** The fetcher with the saved pages in front of it: a saved page is given back as it was fetched, and anything else is fetched. */
export function withSavedPages(fetcher: FetchPort, attempts: Map<string, Attempt>): FetchPort {
  const pages = new Map<string, FetchResult>();
  for (const { url, result } of attempts.values()) if (isPage(result)) pages.set(url, result);
  return {
    fetch: async (url, options) => pages.get(url) ?? fetcher.fetch(url, options),
    saved: (url) => pages.has(url),
  };
}

export interface SavePagesOptions {
  dir: string;
  events: Event[];
  config: RunConfig;
  /** The local date. */
  today: string;
  fetcher: FetchPort;
}

/**
 * One day's saving: for each host in the config's `savedPagesPerDay`, the own pages a run would read there, nearest
 * event first, less those already saved or lately failed, up to the day's allowance. The first refusal ends the host's
 * day. Resolves to one line a page, `saved` or the problem, or one line saying there was nothing to save.
 */
export async function savePages({ dir, events, config, today, fetcher }: SavePagesOptions): Promise<{ lines: string[]; problems: number }> {
  mkdirSync(dir, { recursive: true });
  const attempts = loadAttempts(dir, today);
  prune(dir, attempts, events);
  const lines: string[] = [];
  let problems = 0;
  for (const [name, perDay] of Object.entries(config.savedPagesPerDay)) {
    const host = hostOf(`https://${name}`)!;
    const madeToday = [...attempts.values()].filter((a) => a.on === today && hostOf(a.url) === host);
    if (madeToday.some((a) => a.result && refused(a.result))) {
      lines.push(`${host}: nothing to save, it already refused a page today`);
      continue;
    }
    let left = perDay - madeToday.length;
    if (left <= 0) {
      lines.push(`${host}: nothing to save, today's ${perDay} are done`);
      continue;
    }
    // A refusal, or no answer at all, says nothing of the page, so the page is due again the next day.
    const waiting = (url: string) => {
      const result = attempts.get(url)?.result;
      return result === undefined || refused(result);
    };
    const urls = [...new Set(ownPagesDue(events, config, today).map((e) => e.eventUrl!))].filter((url) => hostOf(url) === host && waiting(url));
    if (urls.length === 0) lines.push(`${host}: nothing to save`);
    for (const url of urls) {
      if (left-- <= 0) break;
      const attempt: Attempt = { url, on: today };
      try {
        attempt.result = await fetcher.fetch(url);
      } catch (error) {
        attempt.error = error instanceof Error ? error.message : String(error);
      }
      attempts.set(url, attempt);
      write(fileFor(dir, url), attempt);
      if (isPage(attempt.result)) {
        lines.push(`saved ${url}`);
        continue;
      }
      problems++;
      lines.push(`not saved ${url}: ${problemOf(attempt)}`);
      if (attempt.result && refused(attempt.result)) break;
    }
  }
  return { lines, problems };
}

function problemOf({ result, error }: Attempt): string {
  if (result === undefined) return error ?? "no answer";
  if (result.challenge !== undefined) return `answered with ${result.challenge}'s bot challenge`;
  if (!result.robotsAllowed) return `robots.txt disallows ${result.finalUrl}`;
  return `HTTP ${result.status}`;
}

/** Drops the files past their week, and a page a run has read since it was saved, so one due again is fetched afresh. */
function prune(dir: string, attempts: Map<string, Attempt>, events: Event[]) {
  for (const event of events) {
    const attempt = event.eventUrl === undefined ? undefined : attempts.get(event.eventUrl);
    if (attempt && event.ownPageRead?.page === attempt.url && event.ownPageRead.on > attempt.on) attempts.delete(attempt.url);
  }
  const standing = new Set([...attempts.keys()].map((url) => fileFor(dir, url)));
  for (const file of readdirSync(dir)) {
    const path = join(dir, file);
    if (file.endsWith(".json") && !standing.has(path)) rmSync(path, { force: true });
  }
}

/** Written beside and renamed into place, so a run starting meanwhile never reads half a page. */
function write(path: string, attempt: Attempt) {
  writeFileSync(`${path}.part`, JSON.stringify(attempt));
  renameSync(`${path}.part`, path);
}
