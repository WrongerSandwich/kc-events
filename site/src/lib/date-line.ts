import { formatLong, formatTime, isDateOnly } from "./dates";
import { firstDay, isDated, isMultiDay, isUnderway, lastDay, LATER_TIMES, startOn } from "./events";
import type { PublishedEvent } from "./types";

/**
 * The event page's date line, in full (spec section 7): "Friday, October 9, 7:00 pm"; a run on now "Closes Saturday,
 * November 14", one not yet open "Opens Tuesday, October 20, closes Saturday, November 14" (its time after the opening day,
 * "Opens Tuesday, October 20 at 7:30 pm, closes …"), one gone "Closed Saturday,
 * October 31"; a multi-day one-off "Friday, October 9 through Sunday, October 11", its time after its first day when it
 * has one; a run that plays only some weekdays with them first, "Fri–Sun each week, through Sunday, November 1", or
 * not yet open "Fri–Sun each week, Wednesday, October 14 through Sunday, November 1", the opening day timed as above (#143, #184); a recurring event's
 * schedule phrase.
 */
export function longDateLine(e: PublishedEvent, today: string): string {
  if (!isDated(e)) return e.schedule ?? "";
  const first = firstDay(e);
  const last = lastDay(e)!;
  if (isMultiDay(e)) {
    if (e.recurrence === "limited-run") {
      // "Closes" for a run, pairing with the tile's "Opens"; "through" only ends its weekdays (#184).
      if (last < today) return `Closed ${formatLong(last)}`;
      const days = e.daysLine;
      // A timed start is the first night's, not every night's (the calendar file says the same), so the time goes with
      // the opening day and only until that is over.
      const opening = first === undefined ? undefined : isDateOnly(e.start!) ? formatLong(first) : `${formatLong(first)} at ${formatTime(e.start!)}`;
      const opens = opening !== undefined && (!isUnderway(e, today) || startOn(e, today) !== undefined);
      if (days !== undefined) {
        // A run that plays only some weekdays says which (#143), whether or not it plays today.
        const from = opens ? `${opening} ` : "";
        return `${days} each week, ${from}through ${formatLong(last)}`;
      }
      if (!opens) return `Closes ${formatLong(last)}`;
      return `Opens ${opening}, closes ${formatLong(last)}`;
    }
    if (first === undefined) return `Through ${formatLong(last)}`;
    // A one-off keeps its first day and time while underway (#90): it is three days at most, and the time matters.
    const time = isDateOnly(e.start!) ? "" : `, ${formatTime(e.start!)}`;
    return `${formatLong(first)}${time} through ${formatLong(last)}`;
  }
  const day = formatLong(first!);
  return isDateOnly(e.start!) ? day : `${day}, ${formatTime(e.start!)}`;
}

/** What goes under that line when it gives a span one time, the first day's (startOn); undefined when it does not. */
export function laterTimesNote(e: PublishedEvent): string | undefined {
  return isDated(e) && isMultiDay(e) && e.start !== undefined && !isDateOnly(e.start) ? `The time is the first day's. ${LATER_TIMES}` : undefined;
}
