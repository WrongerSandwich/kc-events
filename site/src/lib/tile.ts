import { dayOfMonth, formatDay, formatShort, formatTime, isDateOnly, localDate } from "./dates";
import { firstDay, hasBegun, isMultiDay, isUnderway, lastDay, playsOn, startOn } from "./events";
import { closingLine, throughLine } from "./horizon";
import type { PublishedEvent } from "./types";

/**
 * A card's calendar tile, read top to bottom: a small label, the day of the month large, the month; plus `detail`,
 * the one fact the tile cannot show (a time, a span), for the line under the title. `label` is the whole date in
 * words, for screen readers, since the tile itself is visual. `today` marks a one-off whose first day, or a
 * later day of whose span, is the visitor's today; `started`, a one-off today with nothing left to arrive for
 * (hasBegun).
 */
export type Tile = { top: string; day: string; month: string; detail?: string; label: string; today?: true; started?: true };

const parts = (date: string) => ({ day: String(dayOfMonth(date)), month: formatShort(date).split(" ")[0]! });

/**
 * `now` is the visitor's wall clock in the site's zone (nowIn's form), known only once the page runs in a browser.
 * Without it the tile shows no Today or Started state, so built HTML never claims a day or an hour it cannot see.
 */
export function dateTile(e: PublishedEvent, today: string, now?: string): Tile {
  const first = firstDay(e);
  const last = lastDay(e)!;
  if (e.recurrence === "limited-run") {
    // A run that plays only some weekdays shows them under the title (#143). A run's close is "Closes", pairing with
    // "Opens"; "through" is a one-off's span, or the end of a run's weekdays (#184). A run under way without days says
    // nothing there: the tile's "Closes" has it, and "On now" or "Running now" read at night as open at this hour,
    // which no page tells us. A run that plays only some weekdays, one of them today, says "Today" before them once the
    // visitor's clock is read: a day it is on, which its days say, never an hour.
    const days = e.daysLine;
    if (isUnderway(e, today) || first === undefined) {
      if (now !== undefined && days !== undefined && isUnderway(e, today) && playsOn(e, today)) {
        return { top: "Closes", ...parts(last), detail: `Today · ${days}`, label: `On today. ${closingLine(e, today)}` };
      }
      return { top: "Closes", ...parts(last), detail: days, label: closingLine(e, today) };
    }
    const close = days === undefined ? `Closes ${formatDay(last)}` : `${days}, through ${formatDay(last)}`;
    return { top: "Opens", ...parts(first), detail: close, label: closingLine(e, today) };
  }
  // A multi-day one-off underway shows today, the day the explorer lists it under (#90), not its first day gone by.
  const day = isUnderway(e, today) && first! < today ? today : first!;
  if (now !== undefined && day === localDate(now)) return todayTile(e, day, now);
  const weekday = formatDay(day).split(" ")[0]!;
  if (isMultiDay(e)) return { top: weekday, ...parts(day), detail: spanDetail(e, day), label: spanLabel(e, formatDay(day), day) };
  const time = isDateOnly(e.start!) ? undefined : formatTime(e.start!);
  return { top: weekday, ...parts(day), detail: time, label: time ? `${formatDay(day)}, ${time}` : formatDay(day) };
}

/**
 * A multi-day one-off's line under the title, on the tile's `day`. On its last day the tile already shows that day, so
 * "through" it would say the date twice ("Today 24", "Through Sat Oct 24"): it says "Last day" instead. No hour there:
 * the start's is the first day's (startOn), and a timed end can be the close or the last show's start, as pages differ.
 */
export function spanDetail(e: PublishedEvent, day: string): string {
  return lastDay(e) === day ? "Last day" : throughLine(e, day);
}

/**
 * A multi-day one-off in words, `said` being the tile's `day` in words: "Fri Oct 9, 8:30 pm, through Sat Oct 10",
 * "Today through Sun Oct 11", and on its last day "Today, the last day".
 */
function spanLabel(e: PublishedEvent, said: string, day: string): string {
  if (lastDay(e) === day) return `${said}, the last day`;
  const start = startOn(e, day);
  return `${said}${start === undefined ? "" : `, ${formatTime(start)},`} through ${formatDay(lastDay(e)!)}`;
}

/** A one-off on the visitor's today, `day`: its first day, or a later day of its span. */
function todayTile(e: PublishedEvent, day: string, now: string): Tile {
  const tile = { top: "Today", ...parts(day), today: true as const, ...(hasBegun(e, now) && { started: true as const }) };
  if (isMultiDay(e)) return { ...tile, detail: spanDetail(e, day), label: spanLabel(e, "Today", day) };
  if (isDateOnly(e.start!)) return { ...tile, detail: undefined, label: "Today" };
  const time = formatTime(e.start!);
  return tile.started ? { ...tile, detail: `Started ${time}`, label: `Today, started ${time}` } : { ...tile, detail: time, label: `Today, ${time}` };
}
