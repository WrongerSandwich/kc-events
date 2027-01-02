import { formatDay, formatLong, weekday } from "./dates";
import { type DayRow, dayName, type EditionDay, editionDays, editionEnd, editionPicks, lastChance } from "./edition";
import { lastDay, shortVenueLine } from "./events";
import type { PublishedEdition, PublishedEvent } from "./types";

// The edition's printed sheet: one side of letter paper, two columns, so a busy week is a selection. What fits is
// reckoned in the sheet's pixels (96 to the inch) from the length of the words, generously, since the build lays nothing
// out; styles/sheet.css sets the sizes these figures are of.

/** What the two columns hold together, less what a list loses at a column's foot. */
export const SHEET_ROOM = 1_600;
/** About how many characters of a title and of the line under it a column takes. */
const TITLE_CHARS = 36;
const PLACE_CHARS = 46;
const TITLE_LINE = 20;
const PLACE_LINE = 19;
const ROW_GAP = 6;
const HEADING = 48;
const MOST_PICKS = 3;
const MOST_CLOSING = 4;
/** The rows a day is given in its turn: a named day's (New Year's Eve) and a Friday's or Saturday's are most of what people plan. */
const NAMED_TURN = 3;
const WEEKEND_TURN = 2;

export type SheetDay = { date: string; heading: string; rows: DayRow[] };
export type Sheet = { picks: PublishedEvent[]; days: SheetDay[]; closing: PublishedEvent[]; listed: number };

const lines = (text: string, chars: number) => Math.ceil(text.length / chars);
const rowHeight = (title: string, place: string) => lines(title, TITLE_CHARS) * TITLE_LINE + lines(place, PLACE_CHARS) * PLACE_LINE + ROW_GAP;

export function sheetPlace(row: DayRow): string {
  return [row.time ?? "time not given", shortVenueLine(row.event)].join(", ");
}
export function closingPlace(e: PublishedEvent): string {
  return `Closes ${formatDay(lastDay(e)!)}, ${shortVenueLine(e)}`;
}

/**
 * The edition's picks, its last chances, and from each day in turn the next event in the day's order of showing
 * (daySpread), until the sheet is full. Every day with something on gets its first row before any gets a second.
 */
export function sheetOf(edition: PublishedEdition): Sheet {
  const { date, events } = edition;
  const all: EditionDay[] = editionDays(events, date, editionEnd(date));
  const picks = editionPicks(events, date).week.slice(0, MOST_PICKS);
  const closing = lastChance(events, date).filter((e) => !picks.includes(e)).slice(0, MOST_CLOSING);
  const shownAbove = new Set(picks.map((e) => e.id));

  let room = SHEET_ROOM;
  if (picks.length > 0) room -= HEADING;
  for (const e of picks) room -= 48 + lines(e.title, 26) * 27;
  if (closing.length > 0) room -= HEADING;
  for (const e of closing) room -= rowHeight(e.title, closingPlace(e));

  const waiting = all.map((day) => ({
    day,
    name: dayName(day.date),
    turn: dayName(day.date) !== undefined ? NAMED_TURN : weekday(day.date) >= 5 ? WEEKEND_TURN : 1,
    left: day.rows.filter((r) => !shownAbove.has(r.event.id)).sort((a, b) => a.rank - b.rank),
    taken: [] as DayRow[],
  })).filter((d) => d.left.length > 0);
  for (let full = false; !full && waiting.some((d) => d.left.length > 0); ) {
    for (const d of waiting) {
      for (let n = d.turn; n > 0 && d.left.length > 0 && !full; n--) {
        const row = d.left[0]!;
        const height = rowHeight(row.event.title, sheetPlace(row)) + (d.taken.length === 0 ? HEADING : 0);
        full = height > room;
        if (!full) {
          room -= height;
          d.taken.push(d.left.shift()!);
        }
      }
    }
  }
  const days = waiting.filter((d) => d.taken.length > 0).map(({ day, name, taken }) => ({
    date: day.date,
    heading: name === undefined ? formatLong(day.date) : `${name}, ${formatDay(day.date)}`,
    rows: day.rows.filter((r) => taken.includes(r)), // back in the day's order
  }));
  return { picks, days, closing, listed: new Set(all.flatMap((d) => d.rows.map((r) => r.event.id))).size };
}
