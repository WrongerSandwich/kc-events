/**
 * Keeps the front page's edition to the visitor's clock, as plain script (the page is built once a night, and a tab can
 * stay open for days): the day that leads is today, or the next with something still to begin; days gone, picks and
 * closings past, and today's events already begun are put out of sight. Nothing is fetched and nothing added: every
 * day the page could lead with is in it. Without script the page is the build's day's.
 */
import { DAY_ROWS, LEAD_ROWS } from "../lib/edition";
import { addDays, isDateOnly, localDate } from "../lib/dates";
import { onEachLook, visitorNow } from "./header";

/** Brings the edition under `root` to `now`, the visitor's wall clock in the site's zone (nowIn's form). Safe to call again. */
export function bringTo(root: HTMLElement, now: string): void {
  const today = localDate(now);
  const begun = (el: HTMLElement) => {
    const start = el.dataset.start;
    return start !== undefined && !isDateOnly(start) && start.slice(0, 16) <= now.slice(0, 16);
  };

  const days = [...root.querySelectorAll<HTMLElement>("[data-day]")].sort((a, b) => a.dataset.day!.localeCompare(b.dataset.day!));
  const rowsOf = (day: HTMLElement) => [...day.querySelectorAll<HTMLElement>("li")];
  const open = (day: HTMLElement) => day.dataset.day! >= today && rowsOf(day).some((row) => !begun(row));
  for (const day of days) day.hidden = !open(day);

  const slot = root.querySelector<HTMLElement>(".lead");
  const next = days.find(open);
  const leading = slot?.querySelector<HTMLElement>("[data-day]");
  if (slot && next && leading && next !== leading) {
    // The days trade places, so a clock put back (a test's, a traveller's) finds the one it left.
    const mark = document.createComment("");
    next.replaceWith(mark);
    leading.replaceWith(next);
    mark.replaceWith(leading);
  }
  for (const day of days) {
    const leads = day === next;
    let shown = 0;
    // The first of what is still to come, in the day's order of showing, however many have begun.
    for (const row of rowsOf(day).sort((a, b) => Number(a.dataset.rank) - Number(b.dataset.rank))) {
      row.hidden = begun(row);
      const place = row.hidden ? 0 : shown++;
      row.classList.toggle("more", place >= DAY_ROWS);
      row.classList.toggle("most", place >= LEAD_ROWS);
    }
    const line = day.querySelector<HTMLElement>(".line");
    // "The first at 10 am" is the whole day's; once some of it has begun, it is no help in choosing.
    if (line) line.hidden = leads && rowsOf(day).some((row) => row.hidden);
  }
  const kicker = slot?.querySelector(".kicker");
  if (kicker && next) kicker.textContent = next.dataset.day === today ? "Today" : next.dataset.day === addDays(today, 1) ? "Tomorrow" : "Next up";

  for (const el of root.querySelectorAll<HTMLElement>("[data-last]")) {
    el.hidden = el.dataset.last! < today || (el.dataset.last === today && begun(el));
    const closes = el.querySelector(".closes");
    if (closes && el.dataset.last === today) closes.textContent = "Closes today";
  }
  // A section whose every day or row has gone goes too, its heading with it.
  for (const section of root.querySelectorAll<HTMLElement>("[data-empties]")) {
    section.hidden = [...section.querySelectorAll<HTMLElement>("[data-day], [data-last]")].every((el) => el.hidden);
  }
}

/** Keeps it so: now, and whenever the tab comes back into view. Returns a stop. */
export function keepEdition(root: HTMLElement): () => void {
  return onEachLook(() => bringTo(root, visitorNow()));
}
