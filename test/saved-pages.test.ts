import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { emptyDataset, type Dataset, type Event } from "../src/dataset.js";
import { loadAttempts, savePages, withSavedPages } from "../src/saved-pages.js";
import { cannedFetcher, fakePorts, type CannedPage, type ScriptedReply } from "./fakes/ports.js";
import { testConfig, testPrompts } from "./fakes/config.js";
import { candidateAt, reply, source, WEEK_1 } from "./fakes/fixtures.js";
import { run } from "../src/run.js";

// Own pages saved between runs, a few a day, from a host that answers a few pages and then a bot challenge.

const granada = source("Granada", { neighborhood: "Crossroads" });
const LIST_URL = granada.urls[0]!;
const SHOWS = [
  ["First Show", "2026-10-08", "Thursday, October 8"],
  ["Second Show", "2026-10-24", "Saturday, October 24"],
  ["Third Show", "2026-10-31", "Saturday, October 31"],
  ["Fourth Show", "2026-11-07", "Saturday, November 7"],
] as const;
const urlOf = (title: string) => `https://granada.test/event/${title.toLowerCase().replace(" ", "-")}/`;
const [FIRST, SECOND, THIRD, FOURTH] = SHOWS.map(([title]) => urlOf(title)) as [string, string, string, string];
const LIST = {
  status: 200,
  body: `<html><body>${SHOWS.map(([title, , day]) => `<div><a href="${new URL(urlOf(title)).pathname}">${title}</a> ${day} · Granada</div>`).join("")}</body></html>`,
};
const page = { status: 200, body: "<html><body><p>Show 8:00 pm</p></body></html>" };
const PAGES: Record<string, CannedPage> = { [FIRST]: page, [SECOND]: page, [THIRD]: page, [FOURTH]: page };
const config = testConfig({ savedPagesPerDay: { "granada.test": 2 }, ownPageReadsPerRun: 150, concurrency: 1 });
const listed = () =>
  reply(...SHOWS.map(([title, startDate, dateEvidence], i) => candidateAt(granada, { title, startDate, startTime: null, eventLink: i + 1, dateEvidence, venueEvidence: "Granada" })));
const ownPage = (date: string): ScriptedReply => ({
  value: { date, time: "20:00", timeEvidence: "Show 8:00 pm", price: null, priceEvidence: null, ages: null, agesEvidence: null, days: null, daysEvidence: null, daysLink: null, description: null },
  costUsd: 0.002,
});

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "kc-saved-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

/** A run on the day whose fetcher has the directory's saved pages in front of the canned ones. */
async function runOn(now: Date, today: string, dataset: Dataset, pages: Record<string, CannedPage>, completions: ScriptedReply[], reverifyOnly?: { days: number }) {
  const fakes = fakePorts(now, { pages: { [LIST_URL]: LIST, ...pages }, completions });
  const ports = { ...fakes.ports, fetcher: withSavedPages(fakes.ports.fetcher, loadAttempts(dir, today)) };
  const result = await run({ config, prompts: testPrompts(), dataset, registry: { sources: [granada] }, ports, ...(reverifyOnly && { reverifyOnly }) });
  return { ...result, calls: fakes.calls };
}

/** The four shows as a run left them, every own page unread since the host challenged the first. */
async function fourUnread(): Promise<Event[]> {
  const { dataset } = await runOn(WEEK_1, "2026-10-02", emptyDataset(), { [FIRST]: "challenged" }, [listed()]);
  expect(dataset.events.map((e) => e.ownPageRead)).toEqual([undefined, undefined, undefined, undefined]);
  return dataset.events;
}

async function save(events: Event[], today: string, pages: Record<string, CannedPage> = PAGES) {
  const calls: string[] = [];
  const outcome = await savePages({ dir, events, config, today, fetcher: cannedFetcher(pages, calls, "") });
  return { ...outcome, calls };
}

describe("the day's saving", () => {
  it("saves the nearest events' pages up to the day's allowance, and none more however often it is started", async () => {
    const events = await fourUnread();

    expect(await save([...events].reverse(), "2026-10-02")).toEqual({ lines: [`saved ${FIRST}`, `saved ${SECOND}`], problems: 0, calls: [`fetch:${FIRST}`, `fetch:${SECOND}`] });
    expect(await save(events, "2026-10-02")).toMatchObject({ calls: [], problems: 0 });
    expect((await save(events, "2026-10-03")).calls).toEqual([`fetch:${THIRD}`, `fetch:${FOURTH}`]);
    expect(await save(events, "2026-10-04")).toEqual({ lines: ["granada.test: nothing to save"], problems: 0, calls: [] });
  });

  it("asks a host nothing more the day it answers with a challenge, and tries that page again the next day", async () => {
    const events = await fourUnread();
    const challenged = { ...PAGES, [FIRST]: "challenged" as const };

    const first = await save(events, "2026-10-02", challenged);
    expect(first.calls).toHaveLength(1);
    expect(first.problems).toBe(1);
    expect((await save(events, "2026-10-02")).calls).toEqual([]);
    expect((await save(events, "2026-10-03")).calls).toEqual([`fetch:${FIRST}`, `fetch:${SECOND}`]);
  });

  it("leaves a page that failed for a week, so it does not take a place every day", async () => {
    const events = await fourUnread();
    await save(events, "2026-10-02", { ...PAGES, [FIRST]: "gone" });

    expect((await save(events, "2026-10-03")).calls).toEqual([`fetch:${THIRD}`, `fetch:${FOURTH}`]);
    const withdrawn = events.map((e) => (e.eventUrl === FIRST ? { ...e, start: "2026-10-12" } : e));
    expect((await save(withdrawn, "2026-10-10")).calls).toContain(`fetch:${FIRST}`);
  });

  it("tries a page that gave no answer again the next day", async () => {
    const events = await fourUnread();
    expect(await save(events, "2026-10-02", { ...PAGES, [FIRST]: new Error("ENOTFOUND") })).toMatchObject({ lines: [`not saved ${FIRST}: ENOTFOUND`, `saved ${SECOND}`], problems: 1 });

    expect((await save(events, "2026-10-03")).calls).toEqual([`fetch:${FIRST}`, `fetch:${THIRD}`]);
  });

  it("drops a page a run has read since, and passes over a file that does not read", async () => {
    const events = await fourUnread();
    await save(events, "2026-10-02");
    await writeFile(join(dir, "broken.json"), "{");
    expect(loadAttempts(dir, "2026-10-03").size).toBe(2);

    const read = events.map((e) => (e.eventUrl === FIRST ? { ...e, ownPageRead: { page: FIRST, on: "2026-10-05" } } : e));
    await save(read, "2026-10-05", {});
    expect([...loadAttempts(dir, "2026-10-05").keys()]).not.toContain(FIRST);
    expect(await readdir(dir)).not.toContain("broken.json");
  });
});

describe("a run with saved pages", () => {
  it("reads the saved copies without asking the host, and past a challenge on another page of it", async () => {
    const events = await fourUnread();
    await save(events, "2026-10-02", { [FIRST]: "gone", [SECOND]: page });

    const { dataset, calls } = await runOn(new Date(WEEK_1.getTime() + 3 * 86_400_000), "2026-10-05", { ...emptyDataset(), events }, { [FIRST]: "challenged" }, [listed(), ownPage("2026-10-24")]);

    expect(calls.filter((c) => c.startsWith("fetch:"))).not.toContain(`fetch:${SECOND}`);
    expect(calls.filter((c) => c.startsWith("fetch:"))).not.toContain(`fetch:${THIRD}`);
    expect(dataset.events.map((e) => [e.title, e.ownPageRead?.on])).toEqual([
      ["First Show", undefined],
      ["Second Show", "2026-10-05"],
      ["Third Show", undefined],
      ["Fourth Show", undefined],
    ]);
    expect(dataset.events[1]!.start).toBe("2026-10-24T20:00:00-05:00");
  });

  it("midweek reads the saved pages and no other", async () => {
    const events = await fourUnread();
    await save(events, "2026-10-02");

    const { dataset, calls, report } = await runOn(
      new Date(WEEK_1.getTime() + 3 * 86_400_000),
      "2026-10-05",
      { ...emptyDataset(), events },
      PAGES,
      [listed(), ownPage("2026-10-08"), ownPage("2026-10-24")],
      { days: 10 },
    );

    expect(calls.filter((c) => c.startsWith("fetch:"))).toEqual([`fetch:${LIST_URL}`]);
    expect(dataset.events.map((e) => e.ownPageRead?.on)).toEqual(["2026-10-05", "2026-10-05", undefined, undefined]);
    expect(report.ownPages).toMatchObject([{ read: 2, left: 0, kept: 0, failed: 0 }]);
  });
});
