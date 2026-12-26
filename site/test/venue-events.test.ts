import { render, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { wireSaves } from "../src/components/list-saves";
import { createSaves } from "../src/lib/saves";

vi.mock("../src/generated/meta", () => ({
  meta: { kinds: ["music"], regions: ["Central KC"], lastSuccessfulRun: "2026-10-05T06:30:00-05:00", buildToday: "2026-10-05", timeZone: "America/Chicago" },
}));

import ResultRow from "../src/components/ResultRow.svelte";
import VenueEvents from "../src/components/VenueEvents.svelte";
import type { VenueCalendar } from "../src/lib/types";
import { event } from "./fixtures/event";

const venue = { slug: "library", name: "Library", url: "https://library.test/" };

describe("VenueEvents (#137)", () => {
  it("groups a venue's events as the explorer does: on now open, then by day, then always there", () => {
    const { container } = render(VenueEvents, { props: {
      venue,
      events: [
        event({ id: "evt_a", title: "Saturday show", start: "2026-10-10T20:00:00-05:00" }),
        event({ id: "evt_b", title: "Friday show", start: "2026-10-09T19:00:00-05:00" }),
        event({ id: "evt_c", title: "An exhibition", recurrence: "limited-run", start: "2026-09-01", end: "2026-11-01" }),
        event({ id: "evt_d", title: "Weekly trivia", recurrence: "recurring", start: undefined, schedule: "Every Tuesday" }),
      ],
    } });
    expect([...container.querySelectorAll("h2")].map((h) => h.textContent)).toEqual(["On now", "Fri Oct 9", "Sat Oct 10", "Always there"]);
    expect([...container.querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["An exhibition", "Friday show", "Saturday show", "Weekly trivia"]);
    expect(container.querySelector("details")).toBeNull();
  });

  it("shows the room each event was in, and not the venue the page is about (#182)", () => {
    const { container } = render(VenueEvents, { props: { venue, events: [event({ venue: "Kauffman Center for the Performing Arts", room: "Helzberg Hall" }), event({ id: "evt_b" })] } });
    expect(container.querySelector("a.venue")).toBeNull();
    expect([...container.querySelectorAll(".where")].map((w) => w.textContent)).toEqual(["Helzberg Hall"]);
  });

  it("renders each row's Save in the page, unpressed and unset, and wires it to the visitor's saves", () => {
    const { container } = render(VenueEvents, { props: { venue, events: [
      event({ id: "evt_a", title: "Two nights", start: "2026-10-09T20:00:00-05:00", end: "2026-10-10" }),
      event({ id: "evt_b", title: "One night", start: "2026-10-11T20:00:00-05:00" }),
    ] } });
    const buttons = [...container.querySelectorAll<HTMLButtonElement>("button.save")];
    // No pressed state until wired: venues.css keeps a button without one unseen.
    expect(buttons.map((b) => [b.dataset.save, b.dataset.last, b.getAttribute("aria-pressed")])).toEqual([["evt_a", "2026-10-10", null], ["evt_a", "2026-10-10", null], ["evt_b", "2026-10-11", null]]);
    const saves = createSaves(undefined);
    const stop = wireSaves(container, saves);
    expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "false", "false"]);
    buttons[0]!.click();
    expect(saves.list()).toEqual(["evt_a"]);
    // Both of its rows follow, name and icon.
    expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "true", "false"]);
    expect(buttons[1]!.textContent).toMatch(/^Saved Two nights/);
    expect(buttons[1]!.querySelector("use")).toHaveAttribute("href", "#ui-icon-bookmark-check");
    buttons[1]!.click();
    expect(saves.list()).toEqual([]);
    expect(buttons[0]!.textContent).toMatch(/^Save Two nights/);
    stop();
  });

  it("says so when the venue has nothing coming up", () => {
    render(VenueEvents, { props: { venue, events: [] } });
    expect(screen.getByText("Nothing listed right now.")).toBeTruthy();
  });

  it("says whether nothing was found or no one looked", () => {
    const said = (calendar: VenueCalendar) => {
      const { container } = render(VenueEvents, { props: { events: [], venue: { ...venue, calendar } } });
      return container.querySelector(".venue-none")!.textContent!.replace(/\s+/g, " ").trim();
    };
    expect(said({ state: "read", on: "2026-10-05" })).toBe("Nothing listed right now. The last weekly run, on Oct 5, read the calendar its listings come from and found nothing coming up here.");
    expect(said({ state: "failed", on: "2026-10-05" })).toBe("Nothing listed right now. The last weekly run, on Oct 5, could not read the calendar its listings come from, so something may be on. Check library.test.");
    expect(said({ state: "not-read" })).toBe("Nothing listed right now. The weekly run reads no calendar for this venue, so something may be on. Check library.test.");
  });
});

describe("ResultRow's venue (#137)", () => {
  it("links the venue's page, out of the Tab order", () => {
    const { container } = render(ResultRow, { event: event({ venue: "The Truman", room: "Back room" }), today: "2026-10-05" });
    const link = container.querySelector("a.venue")!;
    expect(link.getAttribute("href")).toBe("/v/truman");
    expect(link.getAttribute("tabindex")).toBe("-1");
    expect(link.textContent).toBe("The Truman · Back room");
  });
});
