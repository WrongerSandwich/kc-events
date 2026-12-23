/**
 * Expiry: how an event stops being publishable. It stays in the dataset as expired, with the
 * reason: past (its last date is behind us), two-strike (two consecutive strikes), cancelled
 * (its page says so, the primary page or its own page, #340), index-page (its primary page is an index page, which is never read),
 * duplicate (another record is the same event and was seen first; see foldDuplicates in run),
 * promotion or not-public (what extraction skips now, stored before it did; see skip), stale
 * (no reading ever verified it and no page has listed it for four runs; see ageUnsighted), or
 * outside-geography (it is stored in a place the config puts outside the geography, ADR 0015), or
 * opted-out (it is at a venue that asked not to be listed, ADR 0018). A
 * postponement is a date change, not this; one only the event's own page gives leaves it unverified (#340). An outage never expires an event; enough of them in a
 * row make it unverified.
 */
import type { RunConfig } from "./config.js";
import type { Event, ExpiryReason } from "./dataset.js";
import { isIndexPage } from "./discovery.js";
import { samePage } from "./hosts.js";
import { calendarDate } from "./identity.js";
import { skipReason } from "./skip.js";
import { optedOutVenue, outsidePlace } from "./taxonomy.js";
import { shiftDate } from "./time.js";

/** Consecutive strikes after which an event expires. */
export const STRIKES_TO_EXPIRE = 2;

/** Consecutive runs unsighted after which a record no reading ever verified expires as stale (#82). */
export const RUNS_TO_STALE = 4;

/** Consecutive outages after which an active event becomes unverified (ADR 0008). */
export const OUTAGES_TO_UNVERIFY = 3;

/**
 * Days at the end of the horizon in which an omission still says nothing (#78): the model is told the
 * weeks and the last date, and one that reads "the next N weeks" a day or two short leaves out an
 * event the job counts as asked for.
 */
export const HORIZON_SLACK_DAYS = 2;

/**
 * Expires an event with the reason, keeping everything else but its count of runs unsighted: an expired record stops
 * counting (#82), and every expiry goes through here, so it holds whatever expired it and in a midweek pass too, which
 * never ages records (#326).
 */
export function expire(event: Event, reason: ExpiryReason): Event {
  const { runsUnsighted: _uncounted, ...rest } = event;
  return { ...rest, status: "expired", expiryReason: reason };
}

/** Whether an event's last date (its end, else its start) is before today's local date. An undated event cannot be past. */
export function isPast(event: Event, today: string): boolean {
  const lastDate = (event.end ?? event.start)?.slice(0, 10);
  return lastDate !== undefined && lastDate < today;
}

/** Expires a past event; an event already expired keeps its reason. */
export function expirePast(event: Event, today: string): Event {
  return event.status !== "expired" && isPast(event, today) ? expire(event, "past") : event;
}

/**
 * Expires an event citing an index page as its primary page: the page is never read, so it can
 * never verify the event. That covers events read before the page counted as one, such as when a
 * host is added to the aggregator list. An event already expired keeps its reason.
 */
export function expireIndexCited(event: Event, config: RunConfig): Event {
  return event.status !== "expired" && isIndexPage(event.primaryUrl, config) ? expire(event, "index-page") : event;
}

/**
 * Expires an event stored in a place the config puts outside the geography (ADR 0015): extraction drops a reading
 * placed there now, but earlier runs stored some, and their sources are gone, so no page would strike them. It keeps
 * its neighborhood, which is why it went. An event already expired keeps its reason.
 */
export function expireOutside(event: Event, config: RunConfig): Event {
  return event.status !== "expired" && outsidePlace(event.neighborhood, config) ? expire(event, "outside-geography") : event;
}

/**
 * Expires an event at a venue that asked not to be listed (ADR 0018), or read from one of its listing pages (`pages`,
 * from optedOutPages), whatever source listed it and whatever its status: one already expired for another reason is
 * expired as opted-out instead, so the site, which never reads the registry, leaves it out as well. A duplicate keeps
 * its reason, since the record it was folded into decides where its URL goes. A held one is no longer held, since the
 * run also expires here after the last hold is placed.
 */
export function expireOptedOut(event: Event, config: RunConfig, pages: readonly string[] = []): Event {
  if (event.expiryReason === "opted-out" || event.expiryReason === "duplicate") return event;
  if (!optedOutVenue(event.venue, config) && !pages.some((page) => samePage(page, event.primaryUrl))) return event;
  const { heldForPromotion: _released, ...unheld } = event;
  return expire(unheld, "opted-out");
}

/**
 * Expires a promotion or a non-public event (#81): extraction skips them now, but earlier runs stored
 * some, and no page will strike what the skip keeps it from listing. An event already expired keeps
 * its reason.
 */
export function expireSkipped(event: Event): Event {
  const reason = event.status !== "expired" ? skipReason(event) : undefined;
  return reason !== undefined ? expire(event, reason) : event;
}

/**
 * Counts one run that could have sighted a record no reading ever verified, and did not (#82):
 * re-verification never reads such a record (see hiddenSinceVerified), so only a lane's sighting
 * says it is still listed, and the fourth run in a row without one expires it as stale. A sighting,
 * citable or not, starts the count again, and so does a verified reading. A run whose lanes could not
 * have sighted it, discovery being off for a discovery-led record, counts for nothing. An expired
 * event stops counting (expire drops the count, so an expired record comes here without one,
 * #326); a held one expired as stale is no longer held, since there is nothing to release.
 */
export function ageUnsighted(event: Event, { sighted, laneRan }: { sighted: boolean; laneRan: boolean }): Event {
  const { runsUnsighted, ...uncounted } = event;
  if (event.status === "expired" || event.lastVerified !== undefined || sighted) return runsUnsighted === undefined ? event : uncounted;
  if (!laneRan) return event;
  const runs = (runsUnsighted ?? 0) + 1;
  if (runs < RUNS_TO_STALE) return { ...event, runsUnsighted: runs };
  const { heldForPromotion: _released, ...unheld } = uncounted;
  return expire(unheld, "stale");
}

/**
 * Records one strike: the primary page loaded and no longer lists the event, is gone, or may no
 * longer be read. The page loaded, so the run of outages ends. The second consecutive strike
 * expires the event; outages between two strikes do not break the run.
 */
export function strike(event: Event): Event {
  const struck = { ...event, verificationFailures: event.verificationFailures + 1, consecutiveOutages: 0 };
  return struck.verificationFailures >= STRIKES_TO_EXPIRE ? expire(struck, "two-strike") : struck;
}

/**
 * Whether a page that loaded and does not list an event says nothing about it: the event starts
 * after the last day of the horizon, less two days of slack, and extraction is asked only for events
 * within it. A recurring event and an undated one are always asked for, and so is a limited run that
 * opens inside the horizon, however long after it closes.
 */
export function startsAfterHorizon(event: Event, lastDay: string): boolean {
  return startsAfter(event, shiftDate(lastDay, -HORIZON_SLACK_DAYS));
}

/**
 * Whether a page that loaded and does not list an event says nothing about it because its listing
 * stops short (#78): the event starts after the latest start the page listed this run, so a window
 * that moved ("the next 20 shows", a month view) rather than the venue dropped it. A page that listed
 * nothing dated has no such window. A recurring event and an undated one are listed under no date.
 */
export function startsAfterListing(event: Event, latestStart: string | undefined): boolean {
  return latestStart !== undefined && startsAfter(event, latestStart);
}

/** Whether a dated, non-recurring event starts on a calendar date after the given one. */
function startsAfter(event: Event, date: string): boolean {
  const start = event.recurrence === "recurring" ? undefined : calendarDate(event.start);
  return start !== undefined && start > date;
}

/**
 * Records one outage: the primary page could not be loaded, which says nothing about the event, so
 * its strikes are left as they are. An active event is held as it was until its third consecutive
 * outage, which makes it unverified with its reading and curation kept.
 */
export function outage(event: Event): Event {
  const out = { ...event, consecutiveOutages: event.consecutiveOutages + 1 };
  return out.status === "active" && out.consecutiveOutages >= OUTAGES_TO_UNVERIFY ? { ...out, status: "unverified" } : out;
}

/**
 * Whether an event was verified once and has been hidden since: the outage limit (ADR 0008) or an
 * uncitable re-reading of a page that still lists it, or its own page calling it postponed (#340), made it unverified, not a
 * reading that never met cite-or-drop. Those are the only paths from active to unverified, so it is the unverified
 * event with a last-verified date; a strike since, which zeroes the outage count, does not change it.
 * Re-verification re-checks these each run, so the event can come back.
 */
export function hiddenSinceVerified(event: Event): boolean {
  return event.status === "unverified" && event.lastVerified !== undefined;
}
