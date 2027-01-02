import { addDays, weekday } from "./dates";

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
