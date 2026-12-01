# A venue that asks not to be listed is not

On 2026-12-01 the Midwest Trust Center at Johnson County Community College, answering the #58 ask to let the job past the college's bot protection, said it does not wish to be included on the site at all (#335). It also pointed out that three of its shows were on the site anyway, listed from the Arts Council of Johnson County's calendar, which it called a wrong attribution.

The site lists events from venues' own public pages and from community calendars that list them, so a venue's wish cannot be honoured by dropping its source alone. An excluded registry source stops its own page being read, and its stored events are held as through an outage; any other source that lists the venue (the Arts Council, discovery's leads, a promoter's calendar) still brings its shows in. So the config names the venue outright, in a key of its own, `optedOutVenues`, and the venue's wish holds whatever page lists it, in the same places ADR 0015 holds a place outside the geography:

- **Extraction.** A reading whose venue is an opted-out venue is dropped and counted ("Dropped: venue asked not to be listed").
- **Stored events.** Before this run's sightings merge, every stored event not yet expired at an opted-out venue is expired as `opted-out`, in the weekly run and the midweek pass alike; and again after the own-page pass, since an own page can give an event its venue (#267).
- **Sightings.** A sighting that matches an event expired as `opted-out` is passed over, counted the same way, and the record named in the report's skipped-as-expired list, so a wrong match can be undone by hand.
- **The site.** The loader drops every record at an opted-out venue, active or expired, from the dataset and the archive, before anything else reads them: no event page, no ended page, no redirect to a venue page, no venue page (a venue table row for one is ignored), no line in a feed, the payload or the sitemap. Its URLs 404. An active one, between the config change and the next run, is held back with a warning in the build log.

A venue is matched as event identity matches venues (`sameVenue`): its name in any case and punctuation, a longer name containing it at word boundaries ("Midwest Trust Center at Johnson County Community College"), and the names `venueAliases` files under it (Yardley Hall, Polsky Theatre). An event at the venue on another organisation's page, say a touring company's calendar naming Yardley Hall, is dropped too: the venue asked, and the line is drawn at the venue rather than at who printed the listing.

Amended 2026-12-01 (#335, after review): a record read from the opted-out venue's own listing pages (its registry source's `urls` and `listedAt`) is the venue's whatever venue the page gave it, since the center's calendar gave some shows "Johnson County Community College" and one a school's office. The run expires such a record as `opted-out`, even one already expired for another reason (a duplicate keeps its reason; the record it was folded into decides it), and the site's loader drops every record expired as `opted-out` along with every record at the venue, so a site that never reads the registry leaves them out too.

The source itself is `status: excluded` with the reason, so its page is not fetched and discovery follows no lead on its host.

The three events live on 2026-12-01 were expired as `opted-out` by hand in the commit that made the change, so the site dropped them at that deploy rather than at the next run; no run report counts them, and that commit is the record.

Alternatives considered. Excluding the source and un-picking or deleting the three records by hand would have held for a week: the Arts Council's calendar would have listed the next show. Dropping the Arts Council as a source would have lost the many other venues it lists and still left discovery. A per-event block list would need a person to add every new show. Keeping the venue's past records' ended pages and redirects, as ADR 0016 and 0017 do for every other venue, would keep a page about the venue up for a year after it asked to be off the site.

If the venue changes its mind, remove its line from `optedOutVenues` and set the source back to `active`. Records still expired as `opted-out` would turn their sightings away, so the same change would clear that reason from the ones still in the dataset.
