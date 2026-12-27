import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBrowserFetcher } from "../src/adapters/browser-fetcher.js";
import { readPage } from "../src/extraction.js";
import { launchable, plainFetcher } from "./fakes/chromium.js";
import { testConfig } from "./fakes/config.js";

// The browser fetcher in a real Chromium, on a calendar built of web components as the Kansas City Public
// Library's is: its listings are in shadow DOM, which the page's HTML leaves out. Skipped where no browser
// launches; browser-fetcher-timezone.test.ts fails in CI for that.

/** A list component rendering two cards, each a component of its own: a title linking the event's page, and a date the page slots in. */
const PAGE = `<!doctype html><html><body><h1>Events</h1><event-list></event-list><script>
  customElements.define("event-card", class extends HTMLElement {
    connectedCallback() {
      this.attachShadow({ mode: "open" }).innerHTML =
        '<style>.title { color: red }</style><a class="title" href="/event?event=' + this.id + '">' + this.title + '</a> <slot name="when">No date</slot>';
    }
  });
  customElements.define("event-list", class extends HTMLElement {
    connectedCallback() {
      setTimeout(() => {
        this.attachShadow({ mode: "open" }).innerHTML =
          '<event-card id="1" title="Persepolis"><span slot="when">Sun, January 17, 2027</span></event-card><event-card id="2" title="Genealogy 101"></event-card>';
      }, 200);
    }
  });
</script></body></html>`;

const browser = await launchable();

describe.skipIf(!browser)("browser fetcher in a real Chromium, on a page of web components", { timeout: 30_000 }, () => {
  let server: Server;
  let origin: string;

  beforeAll(async () => {
    server = createServer((_request, response) => response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE));
    await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((closed) => server.close(closed));
  });

  it("reads what the components render, slots filled, only when asked for their shadow DOM", async () => {
    const fetcher = createBrowserFetcher(plainFetcher(), { timezone: "America/Chicago", channel: browser!.channel, warn: () => undefined });
    try {
      // The selector is inside two shadow roots: the wait reaches it either way, and only the reading differs.
      const without = await fetcher.fetch(`${origin}/events`, { waitFor: ".title" });
      expect(readPage(without, testConfig()).text).not.toContain("Persepolis");

      const reading = readPage(await fetcher.fetch(`${origin}/events`, { waitFor: ".title", shadowDom: true }), testConfig());
      expect(reading.text.replace(/\s+/g, " ").trim()).toBe("Events Persepolis [1] Sun, January 17, 2027 Genealogy 101 [2] No date");
      expect(reading.links).toEqual([`${origin}/event?event=1`, `${origin}/event?event=2`]);
    } finally {
      await fetcher.close();
    }
  });
});
