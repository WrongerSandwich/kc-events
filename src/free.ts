/**
 * Whether a price says an event is free to anyone who comes (#101). "Free" on a venue's page is often free on a
 * condition: the zoo's Penguin March is "FREE with zoo admission!", and the Truman Library's calendar is "free unless
 * noted" beside an exhibition that comes with a $12 museum ticket. A wrong "free" costs a reader a trip, so anything short of a
 * plain statement is no: the event is then not said to be free, nor to be paid.
 */

/** The word itself, or a quote saying there is nothing to pay to get in; never a service fee or an extra charge. */
const FREE = /\bfree\b/i;
export const NO_FEE = /\bno\s+(?:(?:entry|admission|entrance|cover|registration)\s+)?(?:fee|charge)s?\b/i;

/** "free", then at most the word for what is free, so the condition after it is seen: "Free admission with…". */
const FREE_TO = String.raw`\bfree\s+(?:(?:admission|entry|entrance|event|tickets?)\s+)?`;

const NOT_PLAINLY_FREE: readonly RegExp[] = [
  // An amount beside it: "Adults $15, Youth 16 & under are free".
  /\$\s?\d/,
  // A line about a whole calendar, or about part of it: "All events … are free unless noted".
  /\b(?:unless|except|excluding|excludes|most|some|select)\b/i,
  // Free with anything but a place kept: "free with museum admission", "Free With Membership".
  new RegExp(`${FREE_TO}(?:with\\b|w/)(?!\\s*(?:an?\\s+)?(?:advance\\s+)?(?:rsvp|registration|reservation))`, "i"),
  // Free to some, or for part of the time: "free for members", "free to submit", "free before 9".
  new RegExp(`${FREE_TO}(?:for|to)\\b(?!\\s+(?:all|every|any|the (?:public|community)|attend|visit|enter|this)\\w*\\b)`, "i"),
  new RegExp(`${FREE_TO}(?:before|until|till|after|on)\\b`, "i"),
  /\b(?:under|members|children|kids|youth|students|seniors|veterans|scouts?|uniform)\s+(?:\S+\s+){0,3}(?:are|is|get in|enter|attend)\s+free\b/i,
  // Free, but not the way in: "Free parking".
  /\bfree\s+(?:\S+\s+)?(?:parking|shuttles?|shipping|drinks?|food|snacks?|popcorn|refreshments|gifts?|samples?|wi-?fi|photos?|skate rentals?)\b/i,
];

/** Whether words from a page (a price, or the quote it was read from) say free with no condition in them. */
export function plainlyFree(words: string): boolean {
  return (FREE.test(words) || NO_FEE.test(words)) && !NOT_PLAINLY_FREE.some((not) => not.test(words));
}

/**
 * The words on a page that make its "free" conditional on another ticket, or undefined: "FREE with zoo admission",
 * "included with museum admission". A quote of "FREE" alone, from a table's price column, cannot show them, so the
 * job looks at the page the quote came from.
 */
export function freeWithTicket(text: string): string | undefined {
  return /\b(?:free|included)\s+(?:admission\s+)?with\s+(?:(?!rsvp|registration|reservation)[\w'’-]+\s+){0,4}?(?:admission|membership|entry|tickets?)\b/i.exec(text)?.[0].replace(/\s+/g, " ");
}
