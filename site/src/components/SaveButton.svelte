<script lang="ts">
  import { onMount } from "svelte";
  import { saves } from "../lib/saves";
  import UiIcon from "./UiIcon.svelte";

  // One Save everywhere (#181): base.css's .control, a bookmark and a word, on a card, a row and the event page; a
  // desktop row slims the box itself. `last` is the event's last day, stored with the save so the header's count can
  // leave it out once it has passed. `when` is the event's day, said in the name so the same title on two dates reads
  // as two saves.
  // `plain` is a list's rendered at build with no island (a venue's, a kind's): the markup goes out with the event in
  // data attributes, and list-saves.ts does what this component would.
  let { id, title, last, when, plain = false }: { id: string; title: string; last?: string; when?: string; plain?: boolean } = $props();
  // Saving needs the browser's storage, so the button renders only once mounted: without JavaScript there is no
  // button that does nothing. The store is read on mount so the server never touches storage.
  let mounted = $state(false);
  let saved = $state(false);
  onMount(() => {
    if (plain) return;
    mounted = true;
    // A save made before last days were stored (v1), or one whose date has moved, takes this page's last day.
    saves().refresh(new Map([[id, last]]));
    return saves().subscribe((ids) => { saved = ids.has(id); });
  });
</script>

{#snippet name()}<span class="visually-hidden">{title}{when ? `, ${when}` : ""}</span>{/snippet}

{#if plain}
  <button type="button" class="control save" data-save={id} data-last={last}><UiIcon name="bookmark" />Save {@render name()}</button>
{:else if mounted}
  <!-- The name is the visible word, then the title and day out of sight: "Save A show, Fri Oct 9", and "Saved …" once
       pressed, so what is said is what is shown (WCAG 2.5.3). -->
  <button type="button" class="control save" aria-pressed={saved} onclick={() => saves().toggle(id, last)}>
    <UiIcon name={saved ? "bookmark-check" : "bookmark"} />{saved ? "Saved " : "Save "}{@render name()}
  </button>
{/if}

<style>
  /* About as wide as "Saved" (89 px against 88 at 375 px wide), so pressing it moves what follows by a pixel at most.
     A wider box shifts the explorer's phone rows when it hydrates. */
  .save { min-width: 5.5rem; }
</style>
