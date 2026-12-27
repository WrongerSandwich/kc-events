import { chromium } from "playwright";
import type { PlainFetcher } from "../../src/adapters/fetcher.js";

// What the browser fetcher's tests against a real Chromium share: finding one, and a plain fetcher that reaches the test's local server.

/** Why the last launch tried failed, for CI's error when none works. */
export let launchError: unknown;

/** Playwright's own Chromium, else an installed Chrome (the runner's), else none: the channel a launch works with. */
export async function launchable(): Promise<{ channel?: string } | undefined> {
  for (const channel of [undefined, "chrome"]) {
    try {
      await (await chromium.launch({ channel, timeout: 30_000 })).close();
      return { channel };
    } catch (error) {
      launchError = error; // not installed; try the next
    }
  }
  return undefined;
}

/** A plain fetcher whose walk ends where it starts, with a policy that lets the test's local server through. */
export function plainFetcher(): PlainFetcher {
  return {
    fetch: async (url) => ({ url, finalUrl: url, status: 200, body: "", robotsAllowed: true }),
    robotsAllows: async () => true,
    policy: { check: async () => undefined, pace: async () => undefined, setCrawlDelay: () => undefined },
  };
}
