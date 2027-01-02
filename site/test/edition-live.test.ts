import { beforeEach, describe, expect, it } from "vitest";
import { bringTo } from "../src/components/edition-live";
import { DAY_ROWS } from "../src/lib/edition";

const row = (day: string, time: string, rank: number) => `<li data-start="${day}T${time}:00-06:00" data-rank="${rank}">${day} ${time}</li>`;
const day = (date: string, rows: string) => `<section class="day" data-day="${date}"><p class="line">line</p><ul>${rows}</ul></section>`;
const FRI = "2027-01-08";
const SAT = "2027-01-09";

let root: HTMLElement;
beforeEach(() => {
  document.body.innerHTML = `<div id="e">
    <section class="lead"><h2 class="kicker">Today</h2>${day(FRI, row(FRI, "10:00", 1) + row(FRI, "19:00", 0))}</section>
    <section id="last" data-empties><ul><li data-last="${FRI}"><strong class="closes">Closes Fri Jan 8</strong></li></ul></section>
    <section id="rest" data-empties>${day(SAT, Array.from({ length: 9 }, (_, i) => row(SAT, `1${i}:00`, i)).join(""))}</section>
  </div>`;
  root = document.querySelector("#e")!;
});
const leads = () => root.querySelector<HTMLElement>(".lead [data-day]")!.dataset.day;
const shown = (date: string) => [...root.querySelectorAll<HTMLElement>(`[data-day="${date}"] li`)].filter((li) => !li.hidden);

describe("the front page's edition on the visitor's clock", () => {
  it("hides what has begun and keeps the day while something is still to come", () => {
    bringTo(root, `${FRI}T12:00:00`);
    expect(leads()).toBe(FRI);
    expect(shown(FRI).map((li) => li.textContent)).toEqual([`${FRI} 19:00`]);
    expect(root.querySelector(".closes")!.textContent).toBe("Closes today");
  });

  it("moves the next day to the front once the last of today has begun, and back with the clock", () => {
    bringTo(root, `${FRI}T19:00:00`);
    expect(leads()).toBe(SAT);
    expect(root.querySelector(".kicker")!.textContent).toBe("Tomorrow");
    expect(root.querySelector<HTMLElement>(`[data-day="${FRI}"]`)!.hidden).toBe(true);
    expect(root.querySelector<HTMLElement>("#rest")!.hidden).toBe(true); // nothing left in it
    bringTo(root, `${FRI}T09:00:00`);
    expect(leads()).toBe(FRI);
    expect(root.querySelector(".kicker")!.textContent).toBe("Today");
    expect(root.querySelector<HTMLElement>("#rest")!.hidden).toBe(false);
  });

  it("puts a closing out of sight the day after, its section with it", () => {
    bringTo(root, `${SAT}T09:00:00`);
    expect(root.querySelector<HTMLElement>("#last")!.hidden).toBe(true);
  });

  it("fills a day's few with what is still to come as others begin", () => {
    bringTo(root, `${SAT}T12:30:00`); // 10, 11 and 12 have begun
    const few = shown(SAT).filter((li) => !li.classList.contains("more"));
    expect(few).toHaveLength(DAY_ROWS);
    expect(few[0]!.textContent).toBe(`${SAT} 13:00`);
  });

  it("leaves the page as it stands when the whole edition is past", () => {
    bringTo(root, "2027-02-01T09:00:00");
    expect(leads()).toBe(FRI);
    expect(root.querySelector(".kicker")!.textContent).toBe("Today");
  });
});
