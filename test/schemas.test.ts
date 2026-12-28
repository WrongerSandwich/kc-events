import { describe, expect, it } from "vitest";
import { parseConfig } from "../src/config.js";
import { parseRegistry } from "../src/registry.js";
import { parseDataset, emptyDataset } from "../src/dataset.js";
import { testConfig } from "./fakes/config.js";

describe("config", () => {
  it("defaults match the spec", () => {
    const config = parseConfig({});
    expect(config.horizonWeeks).toBe(8);
    expect(config.spendCapUsd).toBe(5);
    expect(config.models).toEqual({ extraction: "openai/gpt-6-luna", curation: "anthropic/claude-sonnet-5.5" });
    expect(config.kinds).toEqual([
      "music",
      "theater/dance",
      "comedy",
      "art/exhibitions",
      "festivals/markets",
      "food/drink",
      "sports",
      "film",
      "talks/readings",
      "outdoors/community",
      "other",
    ]);
    expect(config.geography).toBe("Kansas City metro on both sides of the state line");
  });

  it("takes a pause for a host that asked for one, and none by default (#349)", () => {
    expect(parseConfig({}).hostPauseSeconds).toEqual({});
    expect(parseConfig({ hostPauseSeconds: { "tickets.kauffmancenter.org": 30 } }).hostPauseSeconds).toEqual({ "tickets.kauffmancenter.org": 30 });
  });

  it.each([
    ["no pause at all", { "tickets.venue.test": 0 }],
    ["a negative pause", { "tickets.venue.test": -30 }],
    ["a pause in words", { "tickets.venue.test": "30s" }],
    ["a pause long enough to stall a run", { "tickets.venue.test": 3000 }],
    ["a URL where a host goes", { "https://tickets.venue.test/overview/": 30 }],
    ["a host with its port", { "tickets.venue.test:443": 30 }],
    ["a path under the host", { "tickets.venue.test/overview": 30 }],
    ["one host in two spellings", { "tickets.venue.test": 30, "Tickets.Venue.test": 60 }],
  ])("refuses %s for a host", (_, hostPauseSeconds) => {
    expect(() => parseConfig({ hostPauseSeconds })).toThrow(/hostPauseSeconds/);
  });

  it("takes a host's saved pages a day, five at most and none by default", () => {
    expect(parseConfig({}).savedPagesPerDay).toEqual({});
    expect(parseConfig({ savedPagesPerDay: { "tickets.venue.test": 2 } }).savedPagesPerDay).toEqual({ "tickets.venue.test": 2 });
    for (const refused of [{ "tickets.venue.test": 0 }, { "tickets.venue.test": 6 }, { "https://tickets.venue.test/": 2 }, { "tickets.venue.test": 2, "Tickets.Venue.test": 1 }]) {
      expect(() => parseConfig({ savedPagesPerDay: refused })).toThrow(/savedPagesPerDay/);
    }
  });

  it("rejects a secret written into the config file", () => {
    expect(() => parseConfig({ openRouterApiKey: "sk-or-123" })).toThrow();
  });
});

describe("registry", () => {
  const active = {
    name: "Knuckleheads",
    urls: ["https://knuckleheadskc.com/calendar"],
    kind: "music",
    neighborhood: "East Bottoms",
    status: "active",
  };

  it("accepts active and excluded sources and treats an empty file as an empty registry", () => {
    expect(parseRegistry(null)).toEqual({ sources: [] });
    const registry = parseRegistry({
      sources: [active, { ...active, name: "Blocked Venue", status: "excluded", reason: "robots.txt disallows" }],
    });
    expect(registry.sources.map((s) => s.status)).toEqual(["active", "excluded"]);
  });

  it("rejects an excluded source without a reason", () => {
    expect(() => parseRegistry({ sources: [{ ...active, status: "excluded" }] })).toThrow();
  });

  it("rejects unknown fields, missing urls, and duplicate names", () => {
    expect(() => parseRegistry({ sources: [{ ...active, url: "https://x.test" }] })).toThrow();
    expect(() => parseRegistry({ sources: [{ ...active, urls: [] }] })).toThrow();
    expect(() => parseRegistry({ sources: [active, active] })).toThrow(/unique/);
  });

  it("takes a browser fetch per source, with a selector to wait for only alongside it", () => {
    const registry = parseRegistry({ sources: [active, { ...active, name: "Rendered", fetch: "browser", waitFor: ".show" }] });
    expect(registry.sources.map((s) => s.fetch)).toEqual([undefined, "browser"]);
    expect(() => parseRegistry({ sources: [{ ...active, fetch: "headless" }] })).toThrow();
    expect(() => parseRegistry({ sources: [{ ...active, waitFor: ".show" }] })).toThrow(/waitFor/);
  });

  it("takes a selector for a source's own pages only alongside a browser fetch (#153)", () => {
    const registry = parseRegistry({ sources: [{ ...active, fetch: "browser", eventPageWaitFor: ".showtime" }] });
    expect(registry.sources[0]).toMatchObject({ eventPageWaitFor: ".showtime" });
    expect(() => parseRegistry({ sources: [{ ...active, eventPageWaitFor: ".showtime" }] })).toThrow(/eventPageWaitFor is for a source with fetch: browser/);
  });

  it("lets a browser source ask for its pages' shadow DOM, and no plain one", () => {
    const registry = parseRegistry({ sources: [{ ...active, fetch: "browser", shadowDom: true }] });
    expect(registry.sources[0]).toMatchObject({ shadowDom: true });
    expect(() => parseRegistry({ sources: [{ ...active, shadowDom: true }] })).toThrow(/shadowDom is for a source with fetch: browser/);
  });
});

describe("dataset", () => {
  const event = {
    id: "evt_1",
    title: "Big Show",
    start: "2026-10-10T20:00:00-05:00",
    venue: "Knuckleheads",
    neighborhood: "Elsewhere in the metro",
    primaryUrl: "https://knuckleheadskc.com/events/big-show",
    kind: "music",
    recurrence: "one-off",
    dontMiss: false,
    firstSeen: "2026-10-02T22:15:00-05:00",
    lastVerified: "2026-10-02T22:15:00-05:00",
    status: "active",
    verificationFailures: 0,
    consecutiveOutages: 0,
    lead: { lane: "registry", source: "Knuckleheads" },
    evidence: { date: "Sat Oct 10, show 8pm", venue: "Knuckleheads Saloon" },
  };

  it("accepts the empty dataset and a dataset with a fully specified event", () => {
    expect(parseDataset(emptyDataset())).toEqual(emptyDataset());
    const withEvent = { ...emptyDataset(), events: [event], sourceState: { Knuckleheads: { consecutiveFailures: 0 } } };
    expect(parseDataset(withEvent)).toEqual(withEvent);
  });

  it("refuses a one-off whose span is a limited run's (#196), the class a reading would derive", () => {
    const long = { ...event, end: "2026-10-19T20:00:00-05:00" };
    expect(() => parseDataset({ ...emptyDataset(), events: [long] })).toThrow(/a one-off spans a few days at most/);
    expect(parseDataset({ ...emptyDataset(), events: [{ ...long, recurrence: "limited-run" }] }).events[0]).toMatchObject({ recurrence: "limited-run" });
    expect(parseDataset({ ...emptyDataset(), events: [{ ...event, end: "2026-10-12T20:00:00-05:00" }] }).events[0]).toMatchObject({ recurrence: "one-off" });
  });

  it("accepts a run's days quoted from its primary page (#196) as from its own page, and refuses them from anywhere else", () => {
    const run = { ...event, recurrence: "limited-run", end: "2026-10-31T20:00:00-05:00", days: ["Sat"] };
    const quoted = (page: string) => ({ ...run, evidence: { ...event.evidence, days: { page, quote: "Saturdays, Oct 10–31" } } });
    expect(parseDataset({ ...emptyDataset(), events: [quoted(event.primaryUrl)] }).events[0]).toMatchObject({ days: ["Sat"] });
    expect(() => parseDataset({ ...emptyDataset(), events: [quoted("https://elsewhere.example/run")] })).toThrow(/days carry their quote/);
    expect(() => parseDataset({ ...emptyDataset(), events: [run] })).toThrow(/days carry their quote/);
  });

  it("loads an event written before the outage counter existed with no outages", () => {
    const { consecutiveOutages: _, ...older } = event;
    expect(parseDataset({ ...emptyDataset(), events: [older] }).events[0]).toEqual(event);
  });

  it("rejects a negative outage count", () => {
    expect(() => parseDataset({ ...emptyDataset(), events: [{ ...event, consecutiveOutages: -1 }] })).toThrow();
  });

  it("rejects an unknown schema version, unknown top-level fields, and unknown event fields", () => {
    expect(() => parseDataset({ ...emptyDataset(), schemaVersion: 2 })).toThrow();
    expect(() => parseDataset({ ...emptyDataset(), extra: true })).toThrow();
    expect(() => parseDataset({ ...emptyDataset(), events: [{ ...event, blurb: "copied blurb" }] })).toThrow();
  });

  it("rejects an active event missing a cited date or venue, and accepts the same event held unverified", () => {
    const { venue, ...noVenue } = event;
    expect(() => parseDataset({ ...emptyDataset(), events: [noVenue] })).toThrow(/active event/);
    expect(() => parseDataset({ ...emptyDataset(), events: [{ ...event, evidence: { venue: event.evidence.venue } }] })).toThrow(/active event/);
    const { lastVerified, ...held } = { ...noVenue, status: "unverified" };
    expect(parseDataset({ ...emptyDataset(), events: [held] }).events[0]).toEqual(held);
  });

  it("a recurring event carries a schedule instead of a start; nothing else carries a schedule", () => {
    const { start, ...undated } = event;
    const recurring = { ...undated, recurrence: "recurring", schedule: "Every Tuesday, 7pm" };
    expect(parseDataset({ ...emptyDataset(), events: [recurring] }).events[0]).toEqual(recurring);
    expect(() => parseDataset({ ...emptyDataset(), events: [{ ...recurring, start }] })).toThrow(/schedule/);
    expect(() => parseDataset({ ...emptyDataset(), events: [{ ...event, schedule: "Every Tuesday, 7pm" }] })).toThrow(/schedule/);
    const { schedule, ...unscheduled } = recurring;
    expect(() => parseDataset({ ...emptyDataset(), events: [unscheduled] })).toThrow(/active event/);
  });

  it("rejects dates without a timezone offset", () => {
    expect(() => parseDataset({ ...emptyDataset(), events: [{ ...event, start: "2026-10-10T20:00:00" }] })).toThrow();
  });

  it.each(["javascript:alert(1)", "data:text/html,hi", "ftp://knuckleheadskc.com/", "mailto:a@b.test", "https://knuckleheadskc.com/a\nb"])(
    "rejects %j as a primary or event URL",
    (url) => {
      expect(() => parseDataset({ ...emptyDataset(), events: [{ ...event, primaryUrl: url }] })).toThrow(/http/);
      expect(() => parseDataset({ ...emptyDataset(), events: [{ ...event, eventUrl: url }] })).toThrow(/http/);
    },
  );

  it("accepts http and https URLs", () => {
    const http = { ...event, primaryUrl: "http://knuckleheadskc.com/", eventUrl: "HTTPS://knuckleheadskc.com/e/1" };
    expect(parseDataset({ ...emptyDataset(), events: [http] }).events[0]).toEqual(http);
  });

  it("an event's own page is on its primary page's site or a ticketing platform; a config's platform list replaces the default", () => {
    const own = { ...event, eventUrl: "https://tickets.knuckleheadskc.com/e/1" };
    expect(parseDataset({ ...emptyDataset(), events: [own] }).events[0]).toEqual(own);
    const platform = { ...event, eventUrl: "https://www.eventbrite.com/e/1" };
    expect(parseDataset({ ...emptyDataset(), events: [platform] }).events[0]).toEqual(platform);
    const elsewhere = { ...event, eventUrl: "https://kc-shows.test/e/1" };
    expect(() => parseDataset({ ...emptyDataset(), events: [elsewhere] })).toThrow(/own page/);
    const config = testConfig();
    const platformed = { ...config, discovery: { ...config.discovery, platformHosts: ["kc-shows.test"] } };
    expect(parseDataset({ ...emptyDataset(), events: [elsewhere] }, platformed).events[0]).toEqual(elsewhere);
    expect(() => parseDataset({ ...emptyDataset(), events: [platform] }, platformed)).toThrow(/own page/);
  });

  it("an expired event carries its reason, and nothing else carries one", () => {
    const expired = { ...event, status: "expired", expiryReason: "past" };
    expect(parseDataset({ ...emptyDataset(), events: [expired] }).events[0]).toEqual(expired);
    expect(() => parseDataset({ ...emptyDataset(), events: [{ ...event, status: "expired" }] })).toThrow(/expiryReason/);
    expect(() => parseDataset({ ...emptyDataset(), events: [{ ...event, expiryReason: "past" }] })).toThrow(/expiryReason/);
  });

  it("rejects two events with one id, whatever their status", () => {
    const twin = { ...event, title: "Other Show", status: "expired", expiryReason: "duplicate" };
    expect(() => parseDataset({ ...emptyDataset(), events: [event, twin] })).toThrow(/unique.*evt_1/);
  });

  it("an event held for promotion is unverified and discovery-led; the marker is only ever true", () => {
    const held = { ...event, status: "unverified", heldForPromotion: true, lead: { lane: "discovery", query: "music events in Kansas City" } };
    expect(parseDataset({ ...emptyDataset(), events: [held] }).events[0]).toEqual(held);
    expect(() => parseDataset({ ...emptyDataset(), events: [{ ...held, status: "active" }] })).toThrow(/held for promotion/);
    expect(() => parseDataset({ ...emptyDataset(), events: [{ ...held, lead: event.lead }] })).toThrow(/held for promotion/);
    expect(() => parseDataset({ ...emptyDataset(), events: [{ ...held, heldForPromotion: false }] })).toThrow();
  });

  describe("picks with reasons", () => {
    const withEvent = (overrides: Record<string, unknown>) => ({ ...emptyDataset(), events: [{ ...event, ...overrides }] });

    it("a pick needs a reason from the vocabulary as well as a why-line", () => {
      expect(() => parseDataset(withEvent({ dontMiss: true, whyLine: "A reason." }))).toThrow(/pickReason/);
      expect(() => parseDataset(withEvent({ dontMiss: true, whyLine: "A reason.", pickReason: "famous" }))).toThrow();
      expect(() => parseDataset(withEvent({ dontMiss: false, pickReason: "rare" }))).toThrow(/pickReason/);
      expect(parseDataset(withEvent({ dontMiss: true, whyLine: "A reason.", pickReason: "big-name" })).events[0]!.pickReason).toBe("big-name");
    });

    it("a close call carries a note, never a reason, and never sits on a pick or a recurring event", () => {
      expect(() => parseDataset(withEvent({ closeCall: true }))).toThrow(/closeNote/);
      expect(() => parseDataset(withEvent({ closeNote: "orphan" }))).toThrow(/closeNote/);
      expect(() => parseDataset(withEvent({ closeCall: true, closeNote: "Nearly a tradition.", dontMiss: true, whyLine: "x", pickReason: "rare" }))).toThrow(/close call/);
      expect(() => parseDataset(withEvent({ closeCall: false, closeNote: "n" }))).toThrow();
      const recurring = { recurrence: "recurring", schedule: "Every Tuesday", start: undefined, evidence: { date: "Every Tuesday", venue: "Knuckleheads Saloon" } };
      expect(() => parseDataset(withEvent({ ...recurring, closeCall: true, closeNote: "n" }))).toThrow(/close call/);
      expect(parseDataset(withEvent({ closeCall: true, closeNote: "Nearly a tradition." })).events[0]).toMatchObject({ dontMiss: false, closeCall: true, closeNote: "Nearly a tradition." });
    });

    it("a hand-governed event keeps the model's judgment beside it", () => {
      expect(() => parseDataset(withEvent({ pickedBy: "hand", dontMiss: true, whyLine: "x", pickReason: "rare" }))).toThrow(/modelJudgment/);
      expect(() => parseDataset(withEvent({ modelJudgment: { dontMiss: false } }))).toThrow(/pickedBy/);
      expect(() => parseDataset(withEvent({ pickedBy: "model", dontMiss: false, modelJudgment: { dontMiss: false } }))).toThrow();
      const e = parseDataset(withEvent({ pickedBy: "hand", dontMiss: true, whyLine: "x", pickReason: "rare", modelJudgment: { dontMiss: false, closeCall: true, closeNote: "n" } })).events[0]!;
      expect(e.modelJudgment).toEqual({ dontMiss: false, closeCall: true, closeNote: "n" });
    });
  });
});
