import type { APIRoute } from "astro";
import { shareCardPng } from "../../build/share-card";
import { events } from "../../generated/events";
import { meta } from "../../generated/meta";
import { venues } from "../../generated/venues";
import { longDateLine } from "../../lib/date-line";
import { isDated, venueLine } from "../../lib/events";
import { dateTile } from "../../lib/tile";
import type { PublishedEvent } from "../../lib/types";
import { venueNamed } from "../../lib/venues";

// The preview image of an event page's link. An ended event's page keeps the site's card: it is a way on, not a listing.
export function getStaticPaths() {
  return events.map((event) => ({ params: { id: event.id }, props: { event } }));
}

export const GET: APIRoute = async ({ props }) => {
  const event = props.event as PublishedEvent;
  const venue = venueNamed(venues, event.venue);
  const png = await shareCardPng({
    title: event.title, kind: event.kind, kinds: meta.kinds, where: venueLine(event), line: longDateLine(event, meta.buildToday),
    ...(isDated(event) && { tile: dateTile(event, meta.buildToday) }), ...(venue !== undefined && { venue }),
  });
  return new Response(new Uint8Array(png), { headers: { "Content-Type": "image/png" } });
};
