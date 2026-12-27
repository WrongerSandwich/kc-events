import { z } from "zod";

const sourceFields = {
  name: z.string().min(1),
  urls: z.array(z.url()).min(1),
  kind: z.string().min(1),
  neighborhood: z.string().min(1),
  checkHints: z.string().optional(),
  notes: z.string().optional(),
  /** How its pages are fetched: plainly (the default), or loaded in a browser when script renders the listings or the site answers Node alone 406 (#58). */
  fetch: z.enum(["plain", "browser"]).optional(),
  /** A CSS selector the browser waits for instead of the network going quiet; browser fetch only. */
  waitFor: z.string().min(1).optional(),
  /** A CSS selector the browser waits for on an event's own page, which never renders the list's `waitFor` (#153); browser fetch only. */
  eventPageWaitFor: z.string().min(1).optional(),
  /** Whether its pages, list and own pages alike, render inside web components, whose shadow DOM the rendered HTML leaves out unless asked for; browser fetch only. */
  shadowDom: z.literal(true).optional(),
  /**
   * The calendar's own URL when its `urls` are the pages of the feed its script pages through (#226):
   * they are one listing at this URL, which every sighting from them cites and which is never fetched.
   */
  listedAt: z.url().optional(),
};

/** A source the job checks on every run, or one it knows about and deliberately does not fetch. */
export const sourceSchema = z.discriminatedUnion("status", [
  z.strictObject({ ...sourceFields, status: z.literal("active") }),
  z.strictObject({ ...sourceFields, status: z.literal("excluded"), reason: z.string().min(1) }),
]);

export const registrySchema = z
  .strictObject({ sources: z.array(sourceSchema).default([]) })
  .refine((r) => r.sources.every((s) => s.waitFor === undefined || s.fetch === "browser"), {
    message: "waitFor is for a source with fetch: browser",
  })
  .refine((r) => r.sources.every((s) => s.eventPageWaitFor === undefined || s.fetch === "browser"), {
    message: "eventPageWaitFor is for a source with fetch: browser",
  })
  .refine((r) => r.sources.every((s) => s.shadowDom === undefined || s.fetch === "browser"), {
    message: "shadowDom is for a source with fetch: browser",
  })
  .refine((r) => new Set(r.sources.map((s) => s.name)).size === r.sources.length, {
    message: "source names must be unique",
  });

export type Source = z.infer<typeof sourceSchema>;

/** The page a sighting from one of this source's URLs cites: the listing it is a page of (`listedAt`), else the URL itself. */
export function listingOf(source: Source, url: string): string {
  return source.listedAt ?? url;
}
/** A source the job knows about and deliberately does not fetch, with the reason. */
export type ExcludedSource = Extract<Source, { status: "excluded" }>;
export type Registry = z.infer<typeof registrySchema>;

export function parseRegistry(raw: unknown): Registry {
  // An empty YAML file parses to null; treat it as an empty registry.
  return registrySchema.parse(raw ?? {});
}
