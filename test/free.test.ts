import { describe, expect, it } from "vitest";
import { freeWithTicket, plainlyFree } from "../src/free.js";

describe("plainlyFree (#101)", () => {
  // Every one is a price or a quote the job stored from a real page, 2026-11 to 2026-12.
  it.each([
    "Free", "FREE", "Free.", "Cost\nFREE", "Admission\nFree", "Free Admission", "Free with RSVP", "Free with RSVP | Auditorium", "Free The price you'll pay.",
    "Exhibitions are always free thanks to the generosity of members and other donors.",
    "This program is free and open to all.", "FREE AND OPEN TO THE PUBLIC", "FREE to the Public.", "Free to attend.", "always free to visit",
    "Tickets FREE! Registration Required", "Tickets Free for all", "Free but registration is required", "Get Free Tickets>>", "screen a FREE movie!",
    "Saturday, 9 am-10:30 am | Free event", "Free Admission for this event. No registration required.", "Free Admission, donations welcome.",
    "The meetings are free and open to the public", "There is no fee.", "has no entry fee", "no cover charge",
  ])("takes %j", (words) => expect(plainlyFree(words)).toBe(true));

  it.each([
    "Penguin Marches are FREE with zoo admission!", "Free with Admission", "This event is free with Zoo admission or membership.", "Free With Membership",
    "Free admission with a museum ticket",
    "All events listed in the calendar are free unless noted.",
    "Show admission/dates/times: Adults $15, Youth 16 & under are free!",
    "Cost: Cub Scouts and Scouts BSA in uniform are free; one parent/guardian will receive a $3 discount on regular-priced general admission.",
    "Free for members", "This is a FREE event for families", "Free admission for members", "Members get in free", "Children under 5 are free", "It is free to submit (and to attend).", "Free before 9 pm",
    "Free parking", "Free street parking", "Free popcorn",
    "$25", "Pay what you can", "$10 Suggested Donation", "no service fee waived", "carefree", "",
  ])("refuses %j", (words) => expect(plainlyFree(words)).toBe(false));
});

describe("freeWithTicket (#101)", () => {
  it("finds the words that make a page's free conditional on another ticket", () => {
    expect(freeWithTicket("Price FREE FREE … Penguin Marches are FREE with\nzoo admission!")).toBe("FREE with zoo admission");
    expect(freeWithTicket("The exhibition is included with museum admission.")).toBe("included with museum admission");
  });

  it("leaves a page alone that only asks for a place to be kept, or sells something else", () => {
    for (const text of ["Free with RSVP. Admission to the museum is separate.", "Free with registration", "Free. Buy tickets for our next show.", "Members get free admission"]) {
      expect(freeWithTicket(text), text).toBeUndefined();
    }
  });
});
