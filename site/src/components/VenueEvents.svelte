<script lang="ts">
  import { meta } from "../generated/meta";
  import { groupDay, groupResults } from "../lib/group";
  import { DEFAULT_FILTERS, EVERY_DATE } from "../lib/query";
  import { formatShort } from "../lib/dates";
  import { hostOf } from "../lib/events";
  import type { PublishedEvent, PublishedVenue } from "../lib/types";
  import ResultRow from "./ResultRow.svelte";

  // A venue page's events (#137): the explorer's groups and rows, recurring events included and "On now" open, since
  // one venue's list is short. Rendered at build only, as of the build's day, like the changes page's lists
  // (ChangeRows.svelte), so the page loads no Svelte runtime; list-saves.ts, a few plain lines, works the rows' Save. Styled by
  // styles/venues.css, not a style block of its own (that file says why).
  let { events, venue }: { events: PublishedEvent[]; venue: PublishedVenue } = $props();
  let calendar = $derived(venue.calendar);
  let groups = $derived(groupResults(events, { ...DEFAULT_FILTERS, when: EVERY_DATE, recurring: true }, meta.buildToday, new Set()));
</script>

{#if groups.length === 0}
  <!-- What nothing means here: that the calendar was read and gave nothing, or that there was none to look in. -->
  <p class="venue-none">
    Nothing listed right now.
    {#if calendar?.state === "read"}The last weekly run, on {formatShort(calendar.on)}, read the calendar its listings come from and found nothing coming up here.
    {:else if calendar?.state === "failed"}The last weekly run, on {formatShort(calendar.on)}, could not read the calendar its listings come from, so something may be on.
    {:else if calendar?.state === "not-read"}The weekly run reads no calendar for this venue, so something may be on.{/if}
    {#if calendar !== undefined && calendar.state !== "read" && venue.url !== undefined}<a href={venue.url}>Check {hostOf(venue.url)}</a>.{/if}
  </p>
{:else}
  {#each groups as g (g.key)}
    <h2 class="section-heading group">{g.heading}</h2>
    {#each g.events as event (event.id)}
      <ResultRow {event} today={meta.buildToday} day={groupDay(g, meta.buildToday)} hide="venue" save="plain" />
    {/each}
  {/each}
{/if}
