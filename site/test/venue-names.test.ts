import { describe, expect, it } from "vitest";
import { shortVenueLine } from "../src/lib/events";
import { shortVenue } from "../src/lib/venue-names";
import { event } from "./fixtures/event";

describe("short venue names", () => {
  it("shortens the long names that have a short form in use, and leaves the rest", () => {
    expect(shortVenue("Kauffman Center for the Performing Arts")).toBe("Kauffman Center");
    expect(shortVenue("recordBar")).toBe("recordBar");
  });

  it("drops a library's system only where the name still says library", () => {
    expect(shortVenue("Central Resource Library (Johnson County Library)")).toBe("Central Resource Library");
    expect(shortVenue("Plaza Branch (Kansas City Public Library)")).toBe("Plaza Branch (Kansas City Public Library)");
  });

  it("keeps the room", () => {
    expect(shortVenueLine(event({ venue: "Kauffman Center for the Performing Arts", room: "Helzberg Hall" }))).toBe("Kauffman Center · Helzberg Hall");
  });
});
