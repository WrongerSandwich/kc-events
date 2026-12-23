/**
 * What an event's own page says about whether it is still on (#340): a cancellation or a postponement, under cite-or-drop
 * (ADR 0002). The model names the notice and quotes it; code decides whether the quote says that, of this event, on
 * its date. A false notice takes a good listing off the site, so anything short of that leaves the event as it was, with
 * a line for a person.
 */
import { namesMonthDay, statesMonthDay } from "./date-span.js";
import type { Event } from "./dataset.js";
import { comparable, MAX_QUOTE, quotedOn } from "./extraction.js";
import { calendarDate } from "./identity.js";
import { isOvernight } from "./time.js";

/** What a page says of an event, with the words on it that say so. */
export interface OwnPageNotice {
  says: "cancelled" | "postponed";
  quote: string;
}

/** The notice a reply gives, its quote with the link markers out, and the one date it is about when the page gives several. */
interface GivenNotice {
  says: "none" | OwnPageNotice["says"];
  quote: string;
  date?: string | undefined;
}

/** The words that say each notice, in text as quotes are compared (comparable). */
const SAYS = {
  cancelled:
    /\b(?:cancell?ed|cancellation of|called off|(?:not|no longer|won't|isn't) (?:be )?(?:tak(?:e|ing) place|happen(?:ing)?|go(?:ing)? (?:ahead|forward)))\b/g,
  postponed: /\b(?:postponed|postponing|postponement|rescheduled|rescheduling)\b/g,
};

/** Before the word in its sentence: a condition ("if the event is", "in the event of the"), which is a policy, not news. */
const CONDITION = /\b(?:if|in the event|in case|unless|should|whether|whenever|when (?:an?|any|the|events?|shows?)|refunds? (?:for|on|of))\b/;
/** Right before the word: a possibility or a denial ("may be", "cannot be", "has not been", "previously"). */
const NOT_SO = /(?:\b(?:may|might|can|could|would|cannot|must|not|never|no longer|any|previously|formerly|non)|n't)[\s-]+(?:(?:not|be|been|being|get|gets)\s+)*$/;
/** Right before the word: a customer's order rather than the event ("tickets may not be", "reservations"). */
const AN_ORDER = /\b(?:(?:reservation|registration|booking|order|purchase|subscription|membership)s?|tickets? (?:that |which )?(?:is|are|was|were|be|been|have|has|once|already))\s+(?:(?:that|which|is|are|was|were|be|been|have|has|once|already)\s+)*$/;
/** Right after the word: events or orders in general ("cancelled events are refunded"). */
const IN_GENERAL = /^\s+(?:events|shows|performances|concerts|programs|classes|tickets?|orders?|reservations?|registrations?|bookings?)\b/;

/** A day named short of a month and day: a weekday, a date in figures, a day by how near it is, a performance by its hour. */
const NAMES_A_DAY = /\b(?:(?:mon|tues|wednes|thurs|fri|satur|sun)days?|\d{1,2}\/\d{1,2}|tonight|today|tomorrow|this (?:week|weekend|evening|afternoon|morning)|matin[eé]e)\b/;

/**
 * The notice a reply gives, when it holds, or a line saying why a given one is not taken. It holds when its quote is on
 * the page, says the event is cancelled or postponed in so many words, outside the event's own title, and is no policy,
 * condition or denial where it stands on the page; and when it is about the event as stored: not about one date of a
 * run or of an event of several days (the notice's date, or a day its quote names, short of naming both its first and
 * last), nor another date than a single day's. A postponement onto the stored date has already been taken up by the
 * list, so it is none.
 */
export function statedNotice({ says, quote, date }: GivenNotice, event: Event, quotable: string): { notice?: OwnPageNotice; problem?: string } {
  if (says === "none") return {};
  const not = (why: string) => ({ problem: `${why}; not taken as ${says}` });
  if (!quote) return not(`called ${says} with no quote`);
  if (quote.length > MAX_QUOTE) return not(`its notice quote ran past the ${MAX_QUOTE}-character cap`);
  if (!quotedOn(quote, quotable)) return not(`quoted "${quote}" for its notice, which is not on the page`);
  const words = comparable(quote);
  const besideTitle = words.replaceAll(comparable(event.title), " ");
  if (besideTitle.search(SAYS[says]) === -1) return not(`quoted "${quote}" for its notice, which does not say it is ${says}`);
  if (!saidOutright(words, SAYS[says], quotable)) return not(`quoted "${quote}" for its notice, which is a policy, a condition or a denial there`);

  const start = calendarDate(event.start);
  if (says === "postponed" && start !== undefined && movedOnto(besideTitle, start)) {
    return { problem: `says "${quote}", which gives the list's date as the new one; the event stands` };
  }
  // What the notice is about: a postponement's new date is not.
  const about = says === "postponed" ? splitAtNewDate(besideTitle).off : besideTitle;
  const oneDate = (which: string) => ({ problem: `says "${quote}" of ${which}, not of the whole event; the event stands` });
  if (severalDays(event)) {
    if (date !== undefined) return oneDate(date);
    const wholeSpan = start !== undefined && event.end !== undefined && statesMonthDay(about, start) && statesMonthDay(about, calendarDate(event.end)!);
    if (!wholeSpan && (namesMonthDay(about) || NAMES_A_DAY.test(about))) return oneDate("one date");
  } else if (start !== undefined) {
    if (date !== undefined && date !== start) return oneDate(date);
    if (namesMonthDay(about) && !statesMonthDay(about, start)) return oneDate("another date");
  }
  return { notice: { says, quote } };
}

/** Whether an event is on over more than one day; one night that runs past midnight is one day. */
function severalDays({ start, end }: Event): boolean {
  if (start === undefined) return true;
  return end !== undefined && calendarDate(end) !== calendarDate(start) && !isOvernight(start, end);
}

/**
 * Whether the quote says its notice outright somewhere it stands on the page: the sentence around it is read there, since
 * a quote cut to "cancelled" says nothing of the refund policy it was cut from.
 */
function saidOutright(quote: string, notice: RegExp, quotable: string): boolean {
  for (let at = quotable.indexOf(quote); at !== -1; at = quotable.indexOf(quote, at + 1)) {
    for (const word of quote.matchAll(notice)) {
      const from = at + word.index;
      const sentence = quotable.slice(Math.max(0, from - 160), from).split(/[.!?;|•]\s/).at(-1)!;
      const after = quotable.slice(from + word[0].length, from + word[0].length + 40);
      if (!CONDITION.test(sentence) && !NOT_SO.test(sentence) && !AN_ORDER.test(sentence) && !IN_GENERAL.test(after)) return true;
    }
  }
  return false;
}

/** Where a postponement's words after the notice give its new date: after "to", "until", "for", "now" or "new date". */
const NEW_DATE = /(?:(?<!due )\bto|\buntil|^\s*for|\bnew date|\bnow)\b/;

/** A postponement's quote cut in two where it turns to the new date, which only the words after the notice can give. */
function splitAtNewDate(quote: string): { off: string; onto?: string } {
  const [word] = quote.matchAll(SAYS.postponed);
  const after = word === undefined ? 0 : word.index + word[0].length;
  const turn = NEW_DATE.exec(quote.slice(after));
  if (turn === null) return { off: quote };
  return { off: quote.slice(0, after + turn.index), onto: quote.slice(after + turn.index) };
}

/**
 * Whether a postponement's quote gives this date as the one moved to: named after the turn to the new date, or, with
 * none, left out of a quote that names the day moved from ("rescheduled from October 12").
 */
function movedOnto(quote: string, date: string): boolean {
  const { onto } = splitAtNewDate(quote);
  if (onto !== undefined && namesMonthDay(onto)) return statesMonthDay(onto, date);
  const from = /\b(?:from|originally)\b(.*)$/.exec(quote)?.[1];
  return from !== undefined && namesMonthDay(from) && !statesMonthDay(from, date);
}
