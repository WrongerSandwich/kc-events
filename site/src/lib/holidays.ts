import { addDays, formatDay, weekday } from "./dates";
import { firstDay, lastDay } from "./events";
import type { PublishedEvent } from "./types";

/** The third Monday of January, the federal holiday's date. */
function mlkDay(year: string): string {
  const first = `${year}-01-01`;
  return addDays(first, ((8 - weekday(first)) % 7) + 14);
}

/**
 * The days people go out for by name, whose own events seldom all say it ("The Yachties", 9 pm on December 31). Not
 * every holiday: Thanksgiving and Christmas are days most places close, and their season's events say so in words.
 */
export const HOLIDAYS: readonly { name: string; day: (year: string) => string }[] = [
  { name: "Martin Luther King Jr. Day", day: mlkDay },
  { name: "Valentine's Day", day: (y) => `${y}-02-14` },
  { name: "St. Patrick's Day", day: (y) => `${y}-03-17` },
  { name: "Juneteenth", day: (y) => `${y}-06-19` },
  { name: "The Fourth of July", day: (y) => `${y}-07-04` },
  { name: "Halloween", day: (y) => `${y}-10-31` },
  { name: "New Year's Eve", day: (y) => `${y}-12-31` },
];

/** How many days ahead the front page names a holiday: the week in which plans for it are made. */
export const HOLIDAY_AHEAD = 7;

/**
 * The front page's line for a holiday today or in the next week that has something on: its words and the explorer's
 * link to that one day. Said only when a one-off is on that day, since a run open every day is no holiday's event.
 */
export function holidayAhead(events: readonly PublishedEvent[], today: string): { text: string; href: string } | undefined {
  for (const { name, day } of HOLIDAYS) {
    const date = day(today.slice(0, 4));
    if (date < today || date > addDays(today, HOLIDAY_AHEAD)) continue;
    if (!events.some((e) => e.recurrence === "one-off" && firstDay(e)! <= date && lastDay(e)! >= date)) continue;
    return { text: `${name}, ${date === today ? "today" : formatDay(date)}: what's on`, href: `/explore?when=${date}..${date}` };
  }
  return undefined;
}
