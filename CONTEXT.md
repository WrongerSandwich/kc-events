# KC This Week

A weekly-researched, ad-free picture of what is worth doing in Kansas City, built around one structural idea: which events are picks, each for a named reason (it won't come around again, a name everyone knows, an occasion the city turns out for, a once-a-year tradition, a form unlike anything else, a run worth planning around), versus which are always there.

## Language

### Dataset

**Event**:
A single public, in-person thing happening at a venue over a date range, recorded once in the dataset regardless of how many sources mention it. Its identity is its primary page plus its title, so a date can move without making a new event. What the public cannot simply attend (a gala, a graduation, an annual meeting, a members-only business) and what is held only online are not events; extraction skips them. The record keeps the title its page gives; the site alone puts "Listening session: " in front of one whose description says a recording is what is played.
_Avoid_: item, listing, entry

**Published dataset**:
The `/events.json` the site publishes alongside its HTML: the active, not yet past events with the fields the site shows, each with its description, plus `schemaVersion`, `generatedAt` and `lastSuccessfulRun`. It is the interface between the site and any downstream reader. The job's own `data/events.json` (evidence, leads, counters, held-back and expired records) stays in the repository and is not published.
_Avoid_: database, feed, API

**Archive**:
`data/archive/<year>.json`: the expired records a run moved out of `data/events.json` once both their last day and their last change were more than eight weeks back (#82), as they were when it did, filed by the later of the two. Nothing reads it to run: folding and matching see the live file alone (the site's build reads it, for the venue page lifetime and a redirected event's URL alone), so a page that lists an archived event again starts a new record. Kept so the record is not lost, and so the live file each run loads holds only what may still matter.
_Avoid_: history, backup

**Primary page**:
The page on the event's own web presence (venue calendar, promoter page, organizer site) from which its date and venue were read. Verification and identity hang on it. It is the same page whichever way its URL is written (with or without `www.`, http or https, a trailing slash or a fragment); a query string makes another page.
_Avoid_: official page, canonical URL, source page

**Site**:
The web presence a page belongs to: its registrable domain, approximately the public suffix plus one label ("knuckleheadskc.com" for "tickets.knuckleheadskc.com"). An event's site is its primary page's. The job has no public suffix list, so a hosted platform's tenants count as one site, except that a ticketing platform the config lists is no one's site.
_Avoid_: domain (when meaning this), host (which is the full hostname)

**Own page**:
The event's own page (`eventUrl`), when the primary page links one: its details or its tickets, on the primary page's site or a ticketing platform the config lists; a link anywhere else is no own page (ADR 0009). Where the site's "Details and tickets" sends the reader. Named by the extractor as a link number, resolved by the job against the page's own anchors, and no part of verifying, save one case: an event its list dated and gave no venue may take its venue from an own page on the list's site (#267). Fetched by the own-page pass alone: every upcoming event's own page is read once per date and own page (a run already on, with no start or one opened before today, once per last day and own page, asked for no time, #323, #336), save a read that took nothing, made again at the next run up to three in a row, and a read made more than three weeks ahead, made once more two weeks out (#339), before curation, for the time, the price, the age limit, and a fuller description, for such an event the venue, and whether the page says the event is cancelled or postponed (ADR 0009, amended #123, #133, #254, #267, #323, #336, #339, #340); when the pass gives any record a venue, the run folds duplicates again before curation, so a record it places at another's venue is one record with it that run (#289). Two records with one own page on one date are one event (ADR 0007, amended #66). An event whose primary page links none sends the reader to the primary page instead.
_Avoid_: event page (the site's page for the event), ticket link, link-out

**Free**:
Said of an event only when its own page says, with no condition, that anyone who comes gets in for nothing (`plainlyFree` in `src/free.ts`, #101): "Free", "Free with RSVP". Free with another ticket or a membership, free for some, free parking, and a calendar's "free unless noted" are not. The site's `free` flag, "Free only" and `?free=1` rest on the price and its quote, and on every other price quote stored from the same page. An event without the flag is not said to cost anything: most have no stated price.
_Avoid_: "paid" for an event that is only not known to be free

**Recurrence class**:
Which of three shapes an event's occurrence takes: one-off, limited run, or recurring. Derived from page evidence, not judgment.

**One-off**:
An event that happens once, including a short consecutive span such as a festival weekend or a band playing two nights.

**Limited run**:
An event that happens over a bounded span with a known end date, such as an exhibition or a theatre run. It is named by when it closes: two records with the same title at the same venue ending on one calendar date are one event, whatever their starts (ADR 0007, amended #68). A sighting matched that way keeps the stored start (#120). Once its stored start has passed, it has opened, and keeps its opening: a reading giving a later start with the same end, as a box office's list dating the run from its next performance does, leaves the start as stored, whatever page or rule (#336). It is open every day of its span unless a page names the weekdays it plays (its days, #143): its own page or the page of performances it links, or the list's own date line ("Wednesdays, Oct. 7-28", #196), quoted as its date; then it is on, in the site's sense of "On now", only on those. The own page's days stand over the list's; the list's come and go with its date line.

**Recurring**:
An event that repeats indefinitely on a schedule, such as a monthly market, First Fridays, or a museum's weekly tour.

**Promotion**:
A business's own standing night, or a bar's watch party, listed as if it were an event: a happy hour, a food or drink special, a themed or DJ night, trivia, karaoke, a game-day party. Never an event, whatever it offers; extraction skips it. A recurring event is bigger than one business's night. A DJ date with a named headliner, ticketed on its own, is a show, not the venue's standing night. A class or workshop is never a promotion, wherever it is held. A collection drive (blood, food, coats, toys, books, an e-waste or recycling drop-off) is no event either and is skipped under the same reason (#262), unless an event billed in its own right hosts it. Extraction skips it, and the job skips by title what extraction lets through (#81).

**Not public**:
What the public cannot simply attend, though a calendar lists it: a graduation, a benefit gala, an annual meeting or dinner, a class reunion, a memorial, a board meeting, professional development, anything held only online. Never an event; extraction skips it, and the job skips by title or venue what extraction lets through (#81). A record stored before that is expired `not-public`, as a stored promotion is expired `promotion`.

**Away game**:
A team's game in another city, which its own schedule lists as "<Team> at <place>", often with no venue. Outside the geography, so dropped and counted, never held unverified (#81).
_Avoid_: special, deal

**Schedule phrase**:
How a recurring event repeats, in a few words from its page ("Every Tuesday, 7pm"). A recurring event carries it instead of a start and end date. A sports team's home game is a one-off, one per game; a season as a whole is not an event (#159).

**Don't-miss flag**:
The editorial call that a one-off or limited run belongs among the front page's picks, made under one named **reason** (ADR 0014). Never applied to recurring events. The curation prompt names a density, on the order of 25 to 35 picks across an eight-week horizon of about 400 eligible events, and about twice as many close calls: a calibration for the threshold, never a quota for a batch, corrected on 2026-11-20 to what the first two runs under it gave (it had said 50 to 80 of 450, and as many close calls). The domain's and the code's term (`dontMiss`, with `pickReason`); a reader sees a flagged event called a **pick**, tagged "Don't miss" (#185).
_Avoid_: featured, top pick, interest score, rating

**Pick**:
The reader's word for an event carrying the don't-miss flag, in every sentence the site writes (the About page's "What a pick is", the explorer's "Picks only", the "Picks" calendar feed, `?picks=1`). "Don't miss" is only the text of the tag that marks one. Code and the dataset keep `dontMiss`.
_Avoid_: don't-miss as a noun or adjective in reader-facing copy

**Reason**:
Why a pick is one, from a closed vocabulary of six (ADR 0014), each with a test in the curation prompt: `rare` (a chance that seldom comes to Kansas City), `big-name` (a name most people would recognise), `occasion` (a large communal event much of the city turns out for), `tradition` (once a year, with a season to it), `unusual` (the form or setting is the draw), `major-run` (a notable limited run worth planning around). One per pick, the primary; stored as `pickReason`, published to the site. `rare` and `big-name` are split on purpose: the scene's pick and everyone's.
_Avoid_: category, tag, score

**Close call**:
The model's middle answer (ADR 0014): it would understand a friend bringing the event up, but no reason's test is clearly met. Stored (`closeCall`, with a one-sentence `closeNote` naming the reason it nearly met and what was missing) so it is stable between runs, listed in the run report's "Close calls", never published. The list a person reads to pull a pick in by hand.
_Avoid_: maybe, runner-up, honourable mention

**Hand pick**:
A pick or un-pick a person makes in `data/picks.yaml`, by event id (ADR 0014): applied after curation on every run, standing until the entry is removed, whatever the model says later. The event carries `pickedBy: "hand"` and keeps the model's own judgment in `modelJudgment`, restored when the entry goes. The file is also the record of where a person disagreed with the model. A stale entry (no such active event, a folded or recurring one, a title that no longer matches) is reported under "Hand picks" and not applied.
_Avoid_: override (in reader-facing copy), manual flag

**Why-line**:
The one sentence stating why an event is a pick, in its reason's own terms: a claim a reader could disagree with.
_Avoid_: blurb, description, summary

**Description**:
One or two sentences, in our own words, on what an event is, written by extraction from what its page says; absent when the page says nothing beyond the listing line. Not a judgment: that is the why-line. Never copied from the page (ADR 0001).
_Avoid_: blurb, summary, synopsis

**Kind**:
The category of an event, from a fixed taxonomy.
_Avoid_: type, category, genre

**Status**:
Whether an event is publishable: `active` (verified and current), `unverified` (not yet, or no longer, meeting cite-or-drop), or `expired`. An expired event carries a reason: `past`, `two-strike`, `cancelled`, `index-page` (its primary page was an index page), or `duplicate` (another record turned out to be the same event and was seen first, or is the recurring event this one is one month of), `promotion` or `not-public` (stored before the skip in code matched it, #81), `stale` (no reading ever verified it, and no lane has sighted it in four runs that could have, #82: re-verification never reads such a record, so nothing else would end it), or `outside-geography` (it is stored in an outside place, below; a page listing it again does not bring it back, ADR 0015). A duplicate names the record it was folded into (`duplicateOf`) and stands for it: a sighting that matches the duplicate is a sighting of that record. A postponement with a new date is a date change, not an expiry. An event whose own page calls it off while its list still shows it (#340) is `cancelled`, or `unverified` when the page says postponed, and stays so until the list gives another date or another own page (`ownPageRead.notice`); a notice about one date of a run leaves the run active.

**Last-verified**:
The date of the most recent run that read the event's date and venue from its primary page. Shown on every published event.

**Last-changed**:
The run that first saw an event or last changed its title, date, venue, or status. A name that changes only in case or punctuation, or a date read with a time where it had none (or none where it had one), is no change. Curation re-judges an event when it has changed since it was last judged, or was judged under another curation prompt (judged-with).

**Last-judged**:
The run that last judged an event (pick, close or no). Absent until curation has seen the event; a run the spend cap cuts short leaves it absent, so the event comes up again.

**Judged-with**:
The curation prompt a judgment was made under, as the first 12 hex digits of the sha256 of its text. An event judged under another prompt, or before judgments carried one, is judged again, so a prompt fix reaches every event once (#256); any edit to the prompt, whitespace included, re-judges every eligible event.

**Lead**:
How an event was first found: which registry source or which discovery search.

**Venue**:
The place an event happens. A venue is not the same as a source, even when the venue's website is a source. One venue can go by several names: the building, a room inside it ("Helzberg Hall" at the Kauffman Center), or a program that runs there ("Tivoli Cinema" at the Nelson-Atkins). These are its **venue aliases**, kept by hand; event identity treats them as one venue, and the site shows the event at the venue's display name with the page's room after it ("Kauffman Center for the Performing Arts · Helzberg Hall"). An alias made only of generic words ("Pavilion", "Main Auditorium") names that room alone, never a longer name that contains it.
_Avoid_: location, room (when meaning the venue as a whole)

**Neighborhood**:
The part of the metro a venue is in, from a controlled list, shown on the site in place of a street address: the most specific place name people use, a district in the core ("Crossroads") or a city in the suburbs ("Olathe"). The list is the config's, grouped by region, plus the catch-all "elsewhere in the metro", which is in no region. A region may list its own name ("Northland") beside its cities, for an address in none of them; an address that maps to nothing lands there, keeping the place the extractor proposed instead, and is flagged as unmappable in the run report: every record that ends the run there is counted, and listed only when it is new there or its proposal changed since the run began. A stored neighborhood the list no longer holds (a region name from before regions, a renamed neighborhood) is placed again in any run in which no page re-reads the event: the list's spelling, the event's registry source's neighborhood for the name of the region that lists it, or else the catch-all; the run report names each such value. A registry source's neighborhood must be on the list. A venue whose venue table row gives a neighborhood (ADR 0013, #258) overrides the page: every event at it not expired is placed there each run, read or not, and the run report names each venue that moved one.

**Outside place**:
A place the config names as outside the geography (`outsidePlaces`: Lawrence, since 2026-11-20, ADR 0015), in each form the extractor may give as a reading's neighborhood: the match is on the whole value, whatever its case and punctuation, so "Lawrence, KS" is one form and "North Lawrence" another. It is on no region's list, is no region's name and is not the catch-all. A reading the extractor places in one is dropped and counted as outside the geography, whatever its flag said; an event stored in one is expired as `outside-geography` in the next run of either kind, before that run's sightings merge, never placed again in the catch-all as a renamed neighborhood would be; a sighting that matches a record expired so is passed over, and the report names the record. The site holds back an active event in one, should the dataset still carry it. A place nobody has listed (Topeka), or a form nobody has listed, is outside by the extractor's flag alone.

### Research

**Run**:
One execution of the research job: check sources, discover, extract, verify, curate, publish.

**Midweek re-verification**:
A run that only re-verifies (#253, `pnpm research --reverify-only`, Thursdays): no registry list is read and no search made; each active event, and each hidden since verified, whose span covers a day from today through the next ten (a run already on with no start included, #323) has its primary page fetched the source's way and read once, and what the reading says applies as re-verification's always does (refresh, cancellation, date move, strike, outage). Nothing is created and no own page is read but one saved since the last run (`scripts/save-pages.sh`), so "New this week" stays weekly; the sources' state and the four runs of staleness are the weekly run's alone. Its report says `mode: "reverify-only"` and is headed "Midweek re-verification <date>"; its changes compare with the run before, weekly or midweek.
_Avoid_: midweek run (when meaning the weekly run on another day)

**Run report**:
The committed record of one run: counts, spend against the cap, per-source results, sources failing repeatedly, sources gone quiet, unmappable neighborhoods, and promotion suggestions. Since #135 its JSON twin also records the run's changes against the run its dataset came from: new picks, moves, and events gone, which the changes page shows. Since ADR 0014 its Curation section lists every pick and close call in the horizon (reason or note, new and hand marks), what moved this run with its cause, picks by kind and by reason, and the hand picks applied and stale: the part a person reads each week before writing an entry in `data/picks.yaml`.

**Promotion**:
Moving a source that the discovery lane has found events on in two runs into the registry. The run tracks discovery sources by host (a ticketing platform is no one source and is never suggested). Always a suggestion in the run report, acted on by hand; never automatic. `pnpm promote <host>` drafts the registry stanza from the host's held events, and `--write` appends it for a person to finish and commit (#255). Promoting a host releases the events held for promotion from it on the next run (ADR 0012); each suggestion says how many it would release.

**Source**:
A venue, institution, or organizer whose page or feed the research job checks. A source produces leads; it is not an event.
_Avoid_: site, feed (when meaning the thing we check)

**Registry**:
The committed list of sources checked on every run. Hand-editable.
_Avoid_: whitelist, seed list

**Registry lane**:
The part of a run that checks every registry source directly.

**Candidate**:
One event as the extraction model reports it from a single page, before cite-or-drop decides whether it becomes an active or unverified event. A candidate is not yet in the dataset; one with a field past its length cap (a runaway title or evidence quote) never gets there, and is counted in the run report.
_Avoid_: result, hit, extraction

**Sighting**:
A candidate after cite-or-drop has made it an active or unverified event, together with whether its page says it is cancelled. A run matches each sighting against the dataset by event identity; what it may then do to the event depends on whether its page speaks for it.
_Avoid_: match, hit

**Speaks for**:
A page speaks for a known event when it is the registry lane's (a source a person admitted) or on the event's own site (ADR 0008, amended #75). Only such a page's sighting can cancel the event, refresh its reading, or clear its strikes; only the event's own primary page can hide it on an uncitable re-reading. A sighting from any other page says nothing about the event (amended #78): it is left as it was and re-verified against its own page, which decides. A cancellation from any other page is also a line in the run report. When one page lists a show on two nights within the fuzzy window, the night nearest the stored start is the event's reading, whichever the page gives first.
_Avoid_: trusted, authoritative, confirms (a page with no standing confirms nothing)

**Strike**:
One run in which an active event's primary page loaded and no longer listed it, or told the job it is gone (not found) or may not be read (its `robots.txt` now disallows it). A reading that says nothing about the event is not a strike (ADR 0008, amended #39 and #78): a page that loaded without an event starting after the weeks the run researches (`horizonWeeks` in the config, not the site's horizon buckets), less two days of slack at the end, since extraction is asked only for events within those weeks; or without an event starting after the latest start the page listed this run, since the page's window stops short of it. A page read as listing nothing where three or more active events would be struck is an outage, not a strike each; a page whose every event starts after those weeks is not read as listing nothing, since its reading says it lists them (#264), and the latest start it gives for them counts as the latest start the page listed. Any run in which a page that speaks for the event lists it clears its strikes; the second consecutive strike is two-strike expiry.

**Outage**:
One run in which an event's primary page could not be loaded: the connection failed, the site refused the job or answered with a bot challenge in place of the page (#344), it errored, or the job's fetch policy refused the page (a host on a private network, a body over budget, a content type it cannot read). Three readings count as one too (amended #78, #111): a page that loaded but read as listing nothing where three or more active events cite it; an excluded source's page, which is not fetched at all; and a page whose redirects ended on an index page, which is never read as a primary page. An outage says nothing about the event, so it is not a strike. An event is held as it was through a few consecutive outages, then becomes `unverified` until its page loads and lists it again.
_Avoid_: failed check, strike (when the page never loaded)

**Extraction rules**:
The editable document (`prompts/extraction-rules.md`) sent to the extraction model with every page. The first of the two editorial surfaces; a wrong date in the dataset is a bug here first.
_Avoid_: prompt (when meaning this document specifically), system prompt

**Curation prompt**:
The editable document (`prompts/curation-prompt.md`) sent to the curation model with every curation call, which judges active one-offs and limited runs in batches. The second of the two editorial surfaces; a flag that reads as arbitrary is a bug here first.
_Avoid_: prompt (when meaning this document specifically), system prompt, curation rules

**Reading**:
One value an event carries, its date or its venue, together with the evidence snippet it was read from. The grading audit checks each reading against its primary page.
_Avoid_: extraction, value

**Evidence snippet**:
The exact text, quoted verbatim from the primary page, that a date or venue was read from (a venue the list left out, from the event's own page, which the snippet then names, #267). The page is quoted as the job reads it: its visible text, then the schema.org event data in its code, one line per event with times in local time (#98). Stored beside the value so it can be audited without re-fetching. The run checks that it is there: see cite-or-drop. A run a calendar lists one row per performance, too far apart for one span, has a two-part date snippet: its first row and its last, joined by " … " (#337).
_Avoid_: citation, quote, proof

**Discovery lane**:
The part of a run that uses web search to find events outside the registry. It finds; it does not admit: a new event from a host that is neither a registry source nor a ticketing platform is **held for promotion** until a person promotes the host (ADR 0012), and a host the registry excludes is never followed. A page it finds speaks for a known event only when it is on the event's own site; otherwise it can confirm the event and nothing more. Since #255 it runs on a cadence (`discovery.cadence`: monthly in the config, only in a calendar month's first run, the dataset's `discoveryLastRan` saying when it last did), and it does not follow a lead on a host already suggested for promotion, whose held events then do not age toward stale; the report counts those leads.

**Held for promotion**:
The state of an event the discovery lane found on a host nobody has looked at (no active registry source is on it, and it is no ticketing platform): stored unverified with its reading, marked (`heldForPromotion`), never rendered on the site, and not re-verified (its page is neither fetched for it nor sent to the model while it is held) until the host is promoted into the registry, which releases it to re-verification against its own page. The first run under the rule held every discovery-led event already on such a host, verified or not. Discovery finding the page again keeps the reading current and the hold in place; the event expires `past`, or `stale` if no reading of it was ever verified, like any other. Only a discovery-led event is ever held: a registry-led event whose page has moved to another host, or whose source was since excluded, was admitted by a person. Released by promotion, not by time; the run report counts what it held and released, by host.
_Avoid_: quarantined, pending, draft

**Aggregator**:
A third-party events listing site. Read only as an index of leads, never as a source of published text or facts.

**Index page**:
A page read only for its links to events, never as a primary page: every page on an aggregator, and a ticketing platform's listing pages (search, browse, and category listings), whose individual event pages are primary pages. An event whose primary page turns out to be an index page is expired, not struck.
_Avoid_: listing page, directory page (when meaning this)

**Cite-or-drop**:
The rule that an event publishes only if its date and venue were read from its fetched primary page. Anything less is held as `unverified` and never rendered. A date or time that does not exist (February 30th, 24:00), or an end before the start, is a misreading, not a read date: the candidate is held uncitable and counted. Both evidence snippets must occur in the page's text as the model was given it, with the job's own link numbers (`[12]`) stripped and runs of whitespace, case, curly quotes, dashes and an ellipsis not counting as differences; a candidate whose quote is not on the page is held `unverified` and counted, and a re-reading like that from the event's own primary page makes an active event unverified, unless the event's stored date and venue quotes are both still on that page and the reading gives the same calendar date (or is recurring too, whatever its schedule's words) and the same venue: then the event stays active on its stored citation and is listed as kept (ADR 0008, amended #124 and #220). One exception to "from its primary page" (#267): when the primary page cites a dated event's date and names no venue, the event's own page on the same site (not a ticketing platform) may supply the venue, quoted from that page and containing its name; the quote is stored with that page (`evidence.venue` as `{ page, quote }`), the list stays the primary page, and the venue stands while the list gives the same date, no venue and the same own page (ADR 0002 and 0009, amended #267). A two-part date snippet (#337) is on the page when each part is, the first before the last; it cites a reading with a start and an end on another day when both parts name the title and the first states the start's month and day and the last the end's, and anything else holds the reading `unverified` as a quote not on the page does. The 500-character cap holds each part (ADR 0002, amended #337).

**Two-strike expiry**:
The rule that an active event which takes a strike on two consecutive runs becomes `expired` on the site while staying in the dataset, until it is archived. Outages do not count toward it.

**Spend cap**:
The per-run cost ceiling, enforced by the loop from the cost returned on every model call and backstopped by a monthly limit on the API key itself. When hit, the run publishes what it verified and logs the shortfall.

**Excluded source**:
A source the job knows about but does not fetch, with the reason recorded: its `robots.txt` disallows it, its pages cannot be read (listings that even a browser fetch does not show, or a site that refuses the job, which a refusal of Node's connection alone is not: ADR 0011 as amended), or its information is not worth checking. Its pages are not fetched for re-verification either (#78): the events it led to, and any event whose primary page is one of its pages, are held as through an outage until it is active again, and the run report names it. Discovery never follows a lead on its host, whether a search result or a link off an index page (ADR 0012); the run report counts those leads by source. A discovery-led event on its host is held for promotion, not as through an outage: a person said no to the host.

### Site

**Don't-miss list**:
The top section of the site: one-offs and limited runs carrying the don't-miss flag, grouped by horizon. Readers know its events as picks.
_Avoid_: highlights, featured

**Region**:
A group of neighborhoods at the scale of a trip decision (Central KC, Johnson County, the Northland). Fixed by the config, which lists each neighborhood under one region, not read from any page: an event's region is its neighborhood's. What the site lets a reader browse by; the neighborhood is what each event shows.
_Avoid_: area, zone

**Horizon**:
The time bucket a don't-miss event falls into: through Sunday (headed "This weekend" Thursday to Sunday, "This week" Monday to Wednesday, its dates starting tomorrow from 9 pm once today's picks have all begun and the rest are on later days, and "Tomorrow, Sun <date>" on such a Saturday night), next two weeks, further out (headed "Later, after <date>" and listed one line each). A one-off is bucketed by its start, a limited run by when it can first be seen: its opening, or today once it is open. Its closing date stays in its date line.

**Always there**:
The section below the don't-miss list: a short, hand-kept list of recurring events (`site/src/always-there.ts`). Every recurring event is in the explorer.

**Methods page**:
The page explaining how the site is made and where to report a wrong listing.

**Staleness banner**:
The notice shown on every page when the last successful run is more than nine days old. The site cannot see a failed run (a failed run commits nothing), so age is the proxy: a weekly cadence plus two days of slack.

**Explorer**:
The page that lets a reader slice every active event by date, kind, region, picks, recurrence, and search, with the filters in the URL so a view can be shared. It opens on today through Sunday, or on every date when the link carries a search; every date is `?when=all`, and "Keep going" extends a date filter a week at a time.
_Avoid_: browse page, search page, list view

**Shortlist**:
A handful of events named in an explorer link (`/explore?ids=evt_a,evt_b`), shown in the order the link gives them, under "Shortlist · N events". The saved view's Share saved builds one from the visitor's saves still to come; ids of events no longer to come drop silently.
_Avoid_: list, collection, playlist

**Event page**:
The page for one active event, at `/e/<id>` (and, marked ended, for an ended event): its date, venue, why-line when flagged, description when there is one, primary link, calendar file, last-verified stamp, and corrections link. The calendar file (`/e/<id>.ics`, and the Google Calendar link beside it) puts a limited run in as one day to go, the first it is open (and plays) from the build's day, with its span in the notes; a feed and the explorer's export keep a run's whole span.
_Avoid_: detail page, listing page

**Ended event**:
A past event whose URL still serves its event page, marked ended (#303, ADR 0017): one once published (active, or expired as past having once been verified), not outside the geography, whose last day is 1 to 28 days before the build's day. The page says "This event has ended" in its HTML, is `noindex`, keeps its Event JSON-LD with its real dates, and has no ticket link, calendar file, Save, Share or report form: in their place, "More at <venue>" (the kind's page when the venue has none) and the venue's and kind's events still to come. It is listed nowhere else: not in the explorer, a hub, a feed, `/events.json`, `llms.txt` or the sitemap. Cancelled, duplicate and every other expiry reason get none.
_Avoid_: past page, archived page

**Redirected event**:
A past event whose URL redirects (#303, ADR 0017): one once published whose last day is 29 to 365 days before the build's day and whose venue has a page in the build, from the dataset or the archive. Its `/e/<id>` is a static page that refreshes at once to the venue's page, names it canonical and is `noindex`; with no venue page there is none, and the URL 404s. A record expired as a duplicate, once verified, goes, through its chain of `duplicateOf`, where the record it was folded into does: that record's page, live or ended, else wherever it redirects.
_Avoid_: forwarded event, moved page

**Venue page**:
The page for one venue, at `/v/<slug>` (#137): its address, a map link and its own site when the venue table has them, a line of facts from the data (the kinds it hosts, how many events this week and through the horizon, #300), then its events in the explorer's rows grouped by day, each with the room it is in. A museum whose row gives its hours has them there, with its closures of the next eight weeks. Its title is "<Venue> events, <city>", the city from its table row's address, else Kansas City. Every venue a published event is at has one, and so does every venue table row, with "Nothing listed right now" when nothing is coming up. So does a venue for 365 days after the last day of its last published event (active, or expired as past having once been verified), read from the dataset and the archive, unless it is outside the geography or names no one place (ADR 0016): the **venue page lifetime**, which keeps a page that earned a place in search results through a quiet season rather than turning it into a 404. The slug comes from the venue's display name, so two spellings of one name are one page, and a renamed venue's old page stays up, quiet, for its year, with no redirect. Every venue page is listed at `/venues`, the **venue directory**, by region with its count of events, those with nothing coming up last, grouped by whether the last weekly run read their calendars, could not, or reads none; each venue page links it.
_Avoid_: location page, place page

**Venue table**:
`data/venues.yaml`, hand-kept: one row per venue, keyed on its display name, with its street address and, when looked up, its position and its own site; a district with no one address has its position alone, and a row may give the venue's neighborhood (ADR 0013, amended #258). Read by the site's build for the page and by the job for the neighborhood alone; a row keyed on an alias, two rows for one venue, or a neighborhood no region lists fails both, and the site's build fails on a row for no venue it knows.
_Avoid_: venue list, venue database

**Calendar feed**:
A calendar file the build rewrites for a reader's calendar app to subscribe to (#136): `/calendar/picks.ics`, the picks from today through the horizon; `/calendar.ics`, every dated event; and `/calendar/<kind>.ics` by the explorer's slug. Each asks to be refreshed daily and links every event's event page; an event keeps its UID, so a moved date moves in the calendar and an expired one drops out. Offered two ways from the front page and the methods page (#188): the webcal link, which opens Apple Calendar's subscribe dialog, and the https address for an app that asks for a URL (Google Calendar, Outlook); the front page has a copy button beside its Subscribe link and the picks' address behind a "Which to use" disclosure, and the methods page says each feed's https address is its webcal one with `https://` in place of `webcal://`. Not the explorer's Export, a one-time file of a view.
_Avoid_: feed alone (the published dataset is not one), subscription (the reader's, not the file)

**Edition**:
The front page as a weekly paper (ADR 0019): dated the Thursday on or before today, running through the next Wednesday, numbered from No. 1 on 2026-12-31. It holds the week by day, the week's picks, **last chance** (runs already open that close in it), **new to the list** (first seen in the seven days through its date, and on after its week) and the picks further ahead. Worked out from the records at each build, never stored: on the front page it shows what is left of its week, on the visitor's clock; a **past edition**, at `/week/<Thursday>` for a year and listed at `/week`, shows the whole of its week as the records have it now. A day that holds more than it shows is a selection by rule (the picks, one a venue, the evening first), not a judgment.
_Avoid_: issue (a GitHub issue), newsletter, digest

**Printed sheet**:
An edition on one side of letter paper, at `/week/<Thursday>/sheet`: its picks, its last chances and, from each day in turn, as many events as fit.
_Avoid_: poster, flyer

**Changes page**:
The page at `/changes` listing what the last run changed against the run before it: new picks (active and flagged, not flagged before), moved events (active before and now, the start on another day or time, from a start not yet passed), events gone (active before, expired as cancelled or two-strike), and events new this week (first seen in the seven days through the run).
_Avoid_: changelog, what's new, digest
