<script lang="ts">
  import { meta } from "../generated/meta";
  import { formatShort, localDate } from "../lib/dates";
  import { daysSaid, isPast, lastDay, neighborhoodShown, venueLine, verifiedLabel } from "../lib/events";
  import { rowDate } from "../lib/group";
  import { kindPath } from "../lib/landing";
  import { venuePath } from "../lib/venues";
  import type { PublishedEvent } from "../lib/types";
  import KindChip from "./KindChip.svelte";
  import PickTag from "./PickTag.svelte";
  import SaveButton from "./SaveButton.svelte";

  // withDay: the list has no day headings (the venue sort, or the saved view's passed group), so the date line carries
  // the day. day: the day the row is listed under, so a span's last says so. hide: what every row of the page would repeat, the kind on a kind's page, the venue on a venue's (#182).
  // save: "plain" in a list rendered at build whose page wires it (list-saves.ts); "none" where the page has none.
  let { event, today, withDay = false, day, hide, save = "island" }: { event: PublishedEvent; today: string; withDay?: boolean; day?: string; hide?: "kind" | "venue"; save?: "island" | "plain" | "none" } = $props();
  let date = $derived(rowDate(event, today, withDay, day));
  // Every event the last run reached was verified that day, which the header already says; a row speaks up only when
  // its own check is older than that, like a pick's card (#182).
  const runDay = localDate(meta.lastSuccessfulRun);
  let checked = $derived(localDate(event.lastVerified));
  let hood = $derived(neighborhoodShown(event));
  let verifiedLine = $derived(`${verifiedLabel(event)} ${formatShort(checked)}`);
  // Only a save is listed once it has passed (the saved view keeps it), and it says so.
  let passed = $derived(isPast(event, today));
</script>

<article class="row" class:flagged={event.dontMiss} class:always={event.recurrence === "recurring"} class:with-day={withDay} class:passed class:no-chip={hide === "kind"}>
  <!-- The pick tag is in the markup twice, and CSS shows one: on the date line below 1024 px, where that line is its
       own and a wrapped title would throw a tag beside it to the row's edge, and beside the title from 1024 px, where
       the date is a narrow column (#184). The hidden one is display: none, so nothing reads it twice. -->
  <span class="when-line"><span class="when">{#if date.datetime}<time datetime={date.datetime}>{date.line}</time>{:else}{date.line}{/if}</span>{#if event.dontMiss && !passed}<PickTag reason={event.pickReason} class="on-date" />{/if}</span>
  <div class="title">
    <h3><a href={`/e/${event.id}`} title={event.title}>{event.title}</a></h3>{#if passed}<span class="passed-tag">Passed</span>{:else if event.dontMiss}<PickTag reason={event.pickReason} class="on-title" />{/if}
  </div>
  <!-- The venue's page (#137), out of the Tab order, so a row stays two stops (title, Save); the event page links it
       too, and the source, which the row leaves to it (#182). The link's name says whose venue it is, so a list of
       links does not read "recordBar" forty times (#181). On the venue's own page only the room is left. -->
  {#if hide !== "venue"}
    <span class="where" title={[venueLine(event), hood].filter(Boolean).join(" · ")}><a class="venue" href={venuePath(event.venue)} tabindex="-1" aria-label={`${venueLine(event)}, venue of ${event.title}`}>{venueLine(event)}</a>{#if hood}<span class="hood">{` · ${hood}`}</span>{/if}</span>
  {:else if event.room}
    <span class="where">{event.room}</span>
  {/if}
  <!-- The chip is the link it looks like, to the kind's page, out of the Tab order like the venue (#181). -->
  {#if hide !== "kind"}<KindChip kind={event.kind} href={kindPath(event.kind)} tabindex={-1} />{/if}
  {#if checked < runDay}<span class="verified" title={verifiedLine}><span aria-hidden="true">✓ {formatShort(checked)}</span><span class="visually-hidden">{verifiedLine}</span></span>{/if}
  {#if save !== "none"}<SaveButton id={event.id} title={event.title} last={lastDay(event)} when={daysSaid(event)} plain={save === "plain"} />{/if}
  {#if event.whyLine}<p class="why">{event.whyLine}</p>{/if}
</article>

<style>
  /* Phones and tablets: every row has one shape. The date line, then the title, then the kind chip leading the venue
     and neighborhood, so the chip sits at the same place on every row; Save spans those lines at the row's end, at its
     44 px card size; the why-line runs full width under them. */
  .row {
    display: grid; align-items: center; gap: 2px var(--space-2); padding: var(--space-1) 0;
    grid-template-columns: auto minmax(0, 1fr) auto;
    grid-template-areas: "when when save" "title title save" "chip where save" "why why why";
    border-bottom: 1px solid var(--rule); font-size: var(--text-sm); line-height: var(--leading-tight);
    /* A row off screen is not styled or laid out until it nears the viewport, so a list of hundreds costs what a
       screenful does (#195; audit 2026-10-21, A9). Until a row has been drawn it holds the place of an unflagged one at
       this width (measured on the 10-19 run: 78 px here, 26 from 1280 px; 66 from 1024 px on the 10-23 run, with its 24 px targets (57 without)); after, its own height. */
    content-visibility: auto; contain-intrinsic-size: auto 78px;
  }
  .when-line { grid-area: when; min-width: 0; display: flex; align-items: baseline; gap: var(--space-2); }
  .when { min-width: 0; color: var(--fg-muted); font-size: var(--text-xs); }
  /* The title, then a pick tag that never gives way to it. */
  .title { grid-area: title; min-width: 0; display: flex; align-items: baseline; gap: var(--space-2); }
  .title h3 { min-width: 0; font-size: var(--text-md); font-weight: var(--weight-medium); margin: 0; }
  /* The link is the h3's block, so it is as tall as the title's lines; below 1024 px, where a finger taps it, the
     padding makes even a one-line title 24 px, WCAG 2.5.8's size (#182). */
  .title a { display: block; padding-block: 2px; color: inherit; text-decoration: none; }
  .title a:hover { text-decoration: underline; }
  /* The pick tag is base.css's, in PickTag's markup, so its classes are global here; in a row it never gives way to the
     title. Below 1024 px it rides the date line. */
  .title :global(.dont-miss) { flex: none; }
  .row :global(.on-title) { display: none; }
  @media (min-width: 1024px) {
    .row :global(.on-date) { display: none; }
    .title :global(.on-title) { display: inline-block; }
  }
  /* A passed save: muted, with base.css's quiet outlined tag where a pick has its own. */
  .passed h3, .passed .when { color: var(--fg-muted); }
  .where, .verified { font-size: var(--text-xs); color: var(--fg-faint); }
  /* The chip is KindChip's element, so the row reaches it with :global. Below 1024 px it and the venue are 24 px tall,
     so a finger's target never crowds the title's (#182). */
  .row :global(.chip) { grid-area: chip; min-height: 24px; }
  .row :global(button.save) { grid-area: save; }
  /* Below 1024 px Save is the bookmark alone, quiet as on a pick's card, so five boxes a screen do not outweigh the
     titles and the venue keeps the room (the 2026-10-25 critique). The 44 px target stays; the word is sized out of
     sight (font-size 0) but stays the button's name, with the title and day after it. Saved, the bookmark is ink. */
  @media (max-width: 1023px) {
    .row :global(button.save) { min-width: var(--tap); padding: 0; font-size: 0; color: var(--fg-muted); background: none; border-color: transparent; }
    .row :global(button.save .ui-icon) { width: 1.25rem; height: 1.25rem; }
    .row :global(button.save:hover) { color: var(--fg); border-color: var(--control-border); }
    .row :global(button.save[aria-pressed="true"]) { color: var(--fg); background: none; border-color: transparent; }
  }
  /* A sentence that wraps, so it has the page's leading, not the row's, and a reading line's length on a wide row. */
  .why { grid-area: why; max-width: 70ch; margin: 0; font-size: var(--text-sm); line-height: var(--leading); color: var(--fg); }
  /* Venue and neighborhood give way, the neighborhood first below 1024 px; from 1024 px only the venue does. */
  .where { grid-area: where; display: flex; align-items: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  /* A 12 px line at the row's 1.25 leading is 15 px, so 4.5 px above and below make 24. */
  .venue { min-width: 0; overflow: hidden; text-overflow: ellipsis; padding-block: 4.5px; }
  /* The venue link reads as the detail it is, in the line's colour; base.css underlines it on hover. */
  a.venue { color: inherit; }
  .hood { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: pre; }
  /* A kind's page has no chip, so its venue line starts where the chip would (#182). */
  @media (max-width: 1023px) {
    .row.no-chip .where { grid-column-start: 1; }
    /* Short of room, the neighbourhood gives way well before the venue does, which is what a reader looks for. */
    .hood { flex-shrink: 20; }
  }
  /* Below 800 px the verified stamp leaves the row; the event page keeps it. */
  .verified { grid-area: verified; display: none; }
  @media (min-width: 800px) {
    .verified { display: revert; }
    .row {
      grid-template-columns: auto minmax(0, 1fr) auto auto;
      grid-template-areas: "when when when save" "title title title save" "chip where verified save" "why why why why";
    }
  }

  /* 1024-1279 px: two lines, the date and the title on the first, the details under the title. */
  /* The date column holds the widest dated line on one line: "10:00 am · through Mon May 20", 204 px at this size; with the
     day first (the venue sort), "Mon May 20–Mon May 20, 10:00 am", 236 px. Every row of a list has the same flag, so
     the column stays aligned. */
  @media (min-width: 1024px) {
    .row {
      --when-width: 13rem;
      gap: 0 var(--space-2);
      grid-template-columns: var(--when-width) minmax(0, 1fr) auto auto auto;
      grid-template-areas: "when title title title title" ". where chip verified save" ". why why why why";
      contain-intrinsic-size: auto 66px;
    }
    .row.with-day { --when-width: 15.5rem; }
    .when { font-size: var(--text-sm); }
    /* The save button is the card's, slimmer in a row: button.save outranks base.css's .control and SaveButton's .save.
       Here it sits right under the title, so it keeps WCAG 2.5.8's 24 px, as the chip, the venue and the title do (the
       2026-10-24 audit); from 1280 px a row is one line and they shed it (below). */
    .row :global(button.save) { min-height: 24px; min-width: auto; padding: 0 var(--space-2); font-size: var(--text-xs); }
    .why { padding-bottom: 2px; }
    /* An always-there schedule phrase may run longer than any dated line, so it wraps, and those rows are exempt from
       the one-line rule. */
    .row:not(.always) .when { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .hood { flex: none; overflow: visible; }
    /* A title past two lines is cut there, its whole in the link's title (#182). The clamp is on the link, so its
       focus ring, drawn outside its box, is not clipped with the text. A wrapped title fills its first line rather
       than base.css's balance, which leaves a gap between a short line and a pick tag beside it. */
    .title h3 { text-wrap: pretty; }
    /* The title's 24 px is a min-height here, not the padding below 1024 px: the clamp cuts at the padding box, so
       padding would let the top of a third line show under it. */
    .title a { padding-block: 0; min-height: 24px; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
  }

  /* 1280 px and up: an unflagged row with a short title is a single line, 25 px tall (20 px title + 4 px padding + 1 px
     rule), and a long title takes a second line rather than an ellipsis (#182). The date is set small, like the other
     details, so the title (--title-max where the room allows, never under 14rem) and the venue and neighborhood (at
     least 12rem, then the rest) share the room. The title's column is the same width on every row, whatever its
     words, so the venues start on one line down the list (the 2026-10-24 critique), not where each title ends. The widest dated lines at this size are 175 px ("10:00 am · through Mon May 20"), and 202 px with the day first. The trailing
     columns have fixed widths, so the kind chips, stamps and Save buttons each make a column down the list, whatever a
     row's title or venue: the widest chip ("Outdoors/community", sentence case since the 2026-10-24 critique) is 141 px, the widest stamp ("✓ Sep 30") about 50 px,
     and Save, its bookmark and "Saved", within its 80 px column. The changes page's list has no Save, and its
     stylesheet sets --row-save-width to 0, so all that is left where Save would be is one column gap (#181); a kind's page has no chip, so its column is 0 px, likewise one gap. */
  @media (min-width: 1280px) {
    /* One line, so rows sit about 26 px apart and a slim target's 24 px circle overlaps no other row's: 2.5.8's
       spacing exception holds. */
    .when { font-size: var(--text-xs); }
    .venue { padding-block: 0; }
    .title a { min-height: auto; }
    .row :global(.chip) { min-height: auto; justify-self: start; }
    .row :global(button.save) { min-height: auto; justify-self: stretch; }
    .row {
      --when-width: 11.25rem;
      --chip-width: 9rem; --verified-width: 3.5rem; --save-width: var(--row-save-width, 5rem);
      padding: 2px 0;
      --title-max: 19rem;
      /* Each detail sits on the title's first line when it wraps. */
      align-items: first baseline;
      grid-template-columns: var(--when-width) minmax(14rem, var(--title-max)) minmax(12rem, 1fr) var(--chip-width) var(--verified-width) var(--save-width);
      grid-template-areas: "when title where chip verified save" ". why why why why why";
      contain-intrinsic-size: auto 26px;
    }
    .row.no-chip { --chip-width: 0px; }
    .row.with-day { --when-width: 13.5rem; }
  }
  /* 1440 px and up the container is wider (base.css), so the title can take more. */
  @media (min-width: 1440px) {
    .row { --title-max: 22rem; }
  }
</style>
