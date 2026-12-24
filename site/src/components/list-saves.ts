/**
 * Save on the lists that are rendered at build and load no Svelte runtime, the venue, kind and region pages', as plain
 * script like the header's (header.ts). SaveButton renders each button there with its event in data attributes; this
 * brings it to the visitor's saves and keeps it there. Until then styles/venues.css holds the button's place unseen, so
 * nothing moves when it appears and no button that does nothing is ever shown.
 */
import type { Saves } from "../lib/saves";

/** Wires every Save under `root`; returns a stop. A listed event can have several, one under each of its days. */
export function wireSaves(root: ParentNode, saves: Saves): () => void {
  const buttons = [...root.querySelectorAll<HTMLButtonElement>("button[data-save]")];
  if (buttons.length === 0) return () => {};
  // As on every page with a Save: a save made before last days were stored, or whose date has moved, takes this page's.
  saves.refresh(new Map(buttons.map((b) => [b.dataset.save!, b.dataset.last])));
  for (const b of buttons) b.onclick = () => saves.toggle(b.dataset.save!, b.dataset.last);
  return saves.subscribe((saved) => {
    for (const b of buttons) {
      const on = saved.has(b.dataset.save!);
      b.setAttribute("aria-pressed", String(on));
      b.querySelector("use")!.setAttribute("href", `#ui-icon-${on ? "bookmark-check" : "bookmark"}`);
      [...b.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim() !== "")!.textContent = on ? "Saved " : "Save ";
    }
  });
}
