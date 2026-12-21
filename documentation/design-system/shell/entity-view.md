# Entity-view archetypes

What each archetype of `/view/:id` must render.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## D.8 Entity-view archetypes — the render contract

One page, six bodies. The archetype is resolved server-side from the listing's own delivery model,
and each dictates what the main stage renders and what the lane's summary ledger says. All six —
the five commerce archetypes and a project (§D.8.6) — inherit §B.4, §B.9.7 and §B.11 without
exception — **none of these is built from cards.**

**D.8.0 The media showcase is common to all five.** A **bounded** 16:10 stage (`EntityCanvas`,
Decision #673): `inline-size: 100%`, at most `--evp-stage-max-w` (800px), `aspect-ratio: 16 / 10`
between `--evp-stage-min-h` (280px) and `--evp-stage-max-h` (480px), solid `--surface-2`, one
`--hairline`, `--card-radius`, `overflow: clip`. Bounded, it stands BESIDE the purchase card above
the fold rather than filling the column. The active thumbnail strip sits **directly beneath it**,
never floating over it, and an audio or video artefact embeds `AudioVisualizer` or the
`VideoPlayer` (`full`) **inside the same box** — the box is the layout contract, the artefact is
what fills it, so switching media type causes no reflow.

- **Each picture is framed by its own shape** (`core/media-fit.ts`, measured on load from
  `naturalWidth / naturalHeight`): a ratio within **1.35–1.95** (a standard landscape) is `cover`,
  edge to edge; anything else — a square mark, a portrait poster, a text-heavy banner — is
  `contain` inside a `--space-4` inset on the stage's `--surface-2`, so no headline or edge is cut
  off. A picture not yet measured is `contain`, the answer that cannot crop.
- **Ways through it — unified carousel parity.** The stage runs on the design system's ONE
  horizontal media carousel engine, `useSnapCarousel` + `CarouselPager` (§C.1), the same one the
  `/[handle]` hero showcase (`ProfileShowcase`) runs on, so the two behave identically. A drag or
  swipe scrubs the native scroll-snap track (one snap point per item); past 5px a press is a drag
  and its click is swallowed; a flick commits to the next item; ← / → step it while focus is in the
  stage; the pager centred on the bottom edge (`‹ • • • ›` on scrim glass, the active dot a pill,
  `aria-current` in a labelled group) jumps or steps, wrapping; a thumbnail jumps. The pager's polite
  status replaces the `n / m` count pill, and it replaces the hover-revealed `--surface-1` previous /
  next circles; a video preview's transport bar and a code excerpt's last line clear it. A click on a
  still opens the lightbox below, and closing it leaves the stage on the picture the reader ended on.
- **The thumbnails are fixed, and the strip scrolls.** Each is 88 × 66 (`--evp-thumb-w`, 4:3,
  `--card-radius`, `flex: none`), left-aligned with a `--space-2` gap and `--space-3` above — never
  `1fr` cells, which made a thumbnail's shape a function of the column (four of them were 234 × 68
  slivers on a laptop). Inactive ones sit at 0.72 opacity and lift to 1 on hover; the active one
  carries a 2px `--on-surface` ring (`aria-current`). When they outnumber the width the strip
  scrolls, and the active one is kept in view by scrolling the strip alone, never the page. A
  single-item gallery renders no strip.

Opening a still mounts the app's one media lightbox (`MediaLightbox`, `vw-lightbox`, its own
`lightbox.css`; Decision #184), shared with the `/[handle]` showcase and chat messages of two or more
images. It keeps only the embed container of the file modal (`.ins-embed`'s box: full viewport,
`overflow: clip`, solid `--bg`), with no header and one floating Close. The picture fits, zooms
and pans against the **viewport**, never inside a frame, through the inspector's `core/viewport.ts`.
A bitmap is never upscaled to fit and never zoomed out past the fit. A click toggles fit ↔
enlarged at the click point; wheel and pinch zoom at the pointer; a drag pans an enlarged picture and
swipes the gallery while it is fitted. A bottom carousel (Previous · thumbnail strip with an
`aria-current` ring · Next · `n / m`) is drawn only for two or more items. An item may carry a
`caption` (the changelog's release pictures do, Decision #278): it renders as a `--surface-1` band
between the stage and the tray, in `--text-sm` `--on-surface`, and is the dialog's
`aria-describedby`; an item without one renders nothing there.

**D.8.1 Pipelines and multi-stage services.** The stage ledger is a **continuous vertical timeline
track**: one hairline running the full height of the run, with each stage's step number in a small
circular **outline** on it (a `--primary` ring with the numeral on the surface pair). The ring was
originally chosen to route around `--on-primary` on `--primary` measuring 3.57:1 in dark; §B.12.2 has
since fixed that pair at the token layer, so the ring is now a composition choice rather than a
workaround — an outline reads as a waypoint on a track where a filled disc reads as a button. A
stage's title
is Section-header register, its brief is Body, its turnaround and stage budget are inline Meta.
Expanding a stage reveals its deliverable checklist (§B.9.8) **inline, without interrupting the
track** — the line runs behind the expansion, because a track that breaks at every open stage stops
reading as a sequence, which is the only thing it was drawn to communicate. It is not an `Accordion`:
that component brings a bordered panel per tab, which is the boxed accordion this rule exists to
prevent. The expansion stays native `<details>` (server-rendered, keyboard-operable, working without
script) and is **animated in CSS alone**: `::details-content` is a one-row grid whose row springs
`0fr` ⇄ `1fr` on `--spring-standard` / `--dur-medium` (the caret's own timing), with
`content-visibility` transitioned `allow-discrete` so content is not removed before the row closes
over it, and a padding-free `.evp-track__reveal` clip inside it (a box cannot shrink below its own
padding). The single track rule is on the list, so it grows and shrinks with the expansion frame by
frame and never breaks. Both reduced-motion channels jump to final; an engine without
`::details-content` opens instantly. The same ledger serves `?type=services` and `?type=projects`
(Decision #142). Lane ledger: `Stage 2 of 5 · Discovery`, plus per-stage quick-jumps.

**D.8.2 One-off deliverables.** No timeline — a single unboxed **scope checklist** (`Icon` `check` +
Body text, one row per item) under a Section header, followed by a key–value specification ledger
(turnaround, revisions, source files, commercial licence) as a two-column definition list separated
by single hairlines, never as a bordered table. Lane ledger: the delivery window and revisions.

**D.8.3 Session-based services (1-on-1).** A Session wears the Pipeline / One-Off frame exactly
(Decision #411): the media column, the hero, the lane, and a body whose primary block is the §D.8.1
timeline track with **one node per sitting** instead of per stage (`SessionPlanTrack`, the same
`evp-track` block) — the seller's title for the sitting, its length, and its description as the
`<details>` disclosure, numbered by position. A single sitting the seller did not describe renders no
track. One lead sentence above it states what a booking commits the buyer to: one sitting; a block,
whose session 1 needs a time and whose other sessions can be scheduled then or after checkout; or an
**ongoing** listing, booked one session at a time with no fixed number and no plan. The rows carry
no price (§D.7.3).

**The page carries no calendar.** The full-bleed availability stage, its Availability ⇄ Showcase
switcher and the lane's **Full schedule** secondary are retired, and `/view/[id]/schedule` 308s to the
listing. Times are chosen only in the slot picker the lane's primary opens, which names the zone it
draws them in, and the provider's too when the two differ. A time that is right for one party and
unlabelled for the other is the single most expensive error this surface can make.

**A block's picker lists every session.** The modal shows the block as the hairline `sbk__stages`
ledger — numbered rows named by the session plan — and fills a row as its time is picked: picks are
kept in time order, so the earliest is session 1, each with a remove control. Session 1 is the only
required row; the confirm control waits for it alone, and every row still without a time reads **Book
later**. Lane ledger: format and session length; primary CTA **Book session** or **Book _n_ sessions**.
The profile's Hire popover opens this SAME dialog (`SessionBookingDialog`) for a Session or Group
Session listing, in its loading state from the pick, rather than a picker of its own (Decision #453).

**D.8.4 Group sessions (cohorts).** Capacity is a **segmented track meter** on `--track-meter`
(§A.3) — filled segments for taken seats, recessed for remaining, `--space-px` seams — with the fact
stated in words beside it (`4 of 10 seats remaining`). The meter is decorative and `aria-hidden`; the
sentence is the accessible fact, because a bar cannot be read aloud and a nearly-full cohort is
precisely when the number matters. Geometry is set directly and never animated — a frozen animation
clock in a background tab must not be able to draw an empty cohort as full (§8 Decision #60). The
body is the D.8.3 frame and track: one row per sitting — the seller's plan where written, extended to
every scheduled sitting so none is dropped — each carrying its day and time (`SittingTime`: UTC in
the first byte and labelled so, the viewer's own zone once hydrated). Lane ledger: remaining seats,
then the terms the cohort was opened on (Decision #498) as key-terms rows — **Starts** (the first
sitting, with the cadence as its note: "Weekly · 3 sessions"), **Enrolment** ("Closes Mon 30 Nov,
18:00") and, when the seller set one, **Minimum** (the seat count, with what happens below it as its
note); below the lane they move, unduplicated, into one Meta-register sentence in `EntityBuyBar`
(`.evp-buybar__terms`). Primary CTA **Reserve seat**, which opens the seat panel: the cohort's fixed
sittings, the minimum restated under them, a seat stepper, the note and the seller's intake questions,
whose answers ride the seat to its order line (Decision #453). The seller opens and cancels cohorts in
the listing's Availability section (`CohortsBlock`): one hairline-separated row per cohort, its
lifecycle status as the row's one container, its start, cadence, seats against its minimum and close in
Meta text, and both dialogs addressed by `?cohort=` (ROUTING.md).

**D.8.5 Digital products** (templates · 3D assets · audio stems · video presets · code kits). The
16:10 canvas carries the **live** artefact, not a screenshot of it: `AudioVisualizer` for stems, a
the `VideoPlayer` transport for video (never the browser's own `controls` — the one default-styled control set the page would otherwise carry), an interactive viewport for 3D, a syntax-highlighted excerpt for a code kit.
Beneath it, a key–value **file specification ledger** — formats (`.blend`, `.wav`, `.psd`),
uncompressed payload size, dimensions or sample rate, the compatibility matrix (host application and
version), and the licence permissions in full — as hairline-separated rows in Meta register. Licence
is never abbreviated into a chip: it is the term of the sale, and a reader who cannot see whether
commercial use is included has not been told the price of anything.

**D.8.6 Projects — a brief being staffed.** A project renders through the SAME frame as the five
commerce bodies, never a template of its own. It has no media column, so its hero spans the frame's
two content tracks and its title is the page's
primary optical area — top-left, directly after the back link. **There is no banner** (Decision #142,
retiring the slim strip of Decision #96(B)): the client's identity is the seller line — face, name and
role headline. Then title · one inline meta line (live stage · classification · leading skills) ·
summary · the seller line, whose score jumps to the client reviews below.
The body is a two-column details ledger (type · current stage · stage count · open seats · posted
by), the roles being hired as ONE inline meta line, and the stage run on the §D.8.1 timeline track
with its seat facts and open roles shown. Each stage's disclosure opens on its scope, its
deliverables (the stage's default checklist) and its skills, and its facts line adds the stage's own
terms as middot text, never tags: "NDA required", "Funded as the stage before is approved" (a stage
outside the first paid band, which the owner's rail holds before work starts), and where it sits in
the run: "Runs alongside X" (it starts with the project, X the first stage of its band), "After X"
(the stage it waits for, Decision #593) or "Start date 4 Jan 2027" (a stage set to start on a day,
which waits for no stage; the day is UTC, and the words stay true once it has passed), read from
`start_trigger_type` as the setup writes it, never the unread `parallel` column (Decision #777).
A stage's word beside its name ("Completed", "In progress", "Upcoming", printed only when the run
holds more than one) turns to "In progress" as the first ticket on it enters work (`started_at`),
never as it is staffed or funded, which is all the stored status records (Decision #777). The live
stage in the meta line, the "Current stage" row and the lane's "2 of 3" are one stage by one rule
(`currentStageOf`): the first under way, else the next to come, never a settled or cancelled one.
Seats are read from the capacity the client set (`stageSeatsOf`, Decision #777): an unlimited stage
reads "Open to any number of people", a limited one "1 of 3 seats open" (its `seat_count` less the
people on it), and a stage taking no applications states none. "Open seats" reads "Any number" while
one unlimited stage has room, else the limited stages' total, else "None"; the lane notes how many
stages that covers. A role never offers more places than its stage has left.
A stage with no price yet reads "Price not set" in the price slot rather than a zero, since the owner's preview opens any draft (Decision #777). A
personal stage (Decision #779) reads "Worked by the client" there and in the lane's stage list, with
no seats, roles or terms, since nobody is hired onto it. The preview's notice
names the required setup steps still open and links back to Details. The conversion rail is `ProjectLane` in the END column,
the SAME `.evp-card` as `EntityLane` (D.7.1–D.7.2, Decision #523), built from the same lane parts
(`lane-parts.tsx`) and carrying no identity band — the client is named once, in the seller line: the
per-ticket price (the floor, "From", for a pipeline; the fixed amount for a one-off) with the kebab
(Share project · Save project) · stage quick-jumps, capped at `CARD_STAGE_LIMIT` with an "N more
stages" jump · summary ledger · a footer carrying ONE inverted primary **Apply to project** and ONE
ghost **Message client** (a team's or a business's brief reaches its owner, and the ghost is withheld
when the read names none — Decision #422 (b)) — no secondary, since a brief is applied to and never
basketed. It pins to the listing card's line and steps below the band as it reveals; the owner's
preview (`.evp[data-mode="preview"]`), whose Details ⁄ Preview band never collapses, reserves the
band's height for the whole visit (`--evp-band-offset`), so its card pins one gutter below the band.
In the authenticated shell the card sits at `--z-raised` — BELOW the in-flow header band — so a card
carried up by the frame's foot passes under the band instead of covering it.

The project hero and body keep every archetype's order (Decision #520): the Meta line, the title, the
owner's seller line with the client-review anchor, the description; then **Project details** (its
"Roles needed" a ledger row, no longer a section of its own) and the stages.

Below the body, at the product owner's direction (Decision #142, reversing #44/#96): **"More by
[client]"** — the client's other public briefs as project cards (stage pipeline shown), first —
then **"Similar & recommended"** — other clients' briefs ranked by shared skills, then classification;
a brief sharing no skill is dropped, not padded in. Since Decision #520 both are carousels in a
full-width row beneath the frame (`.evp-railsrow`, so the sticky lane comes to rest at the body's
foot), each project card about half the rail (`.ex-rail--projects`: one card under a 36rem rail, two
up to 96rem, three to 128rem, four past it) and held to two rows of metadata (the stage run and the
skills one line each, the description two) — and then the **client's reviews**:
the reviews freelancers left on the owner AS A CLIENT (the client track only — a client's helper
reviews are a different reputation), read through `org.get_profile_reviews`, which releases an
engagement's title only when that project is `public`; an unlisted or private engagement prints
nothing rather than a placeholder. A client nobody has reviewed reads "No freelancer has reviewed …
yet", never a 0.0 score. Payment-timeliness and spec-clarity sub-scores are NOT rendered: no column
stores them (flagged in Decision #142).

**The owner's preview (`/projects/[slug]/preview`, View Mode 2 of 2)** is the same `EntityViewPage` in
`mode="preview"`, composed by the same service from the owner's own rows (drafts included): the back
link's row carries a one-line Meta notice — _This is how freelancers and applicants evaluate your
project brief._ · **Edit details** — with no fill, border or dismiss; there are no rails and no
reviews; the lane has no kebab; and the lane footer and apply bar NAME the applicant's two actions
(_Applicants act here_ · Apply to project · Message client) instead of rendering them — a disabled
Apply would be a control that does nothing (§3 gate 11). Below the frame breakpoint `ProjectApplyBar` re-homes the
price and the rig into the body (§D.7.4), and the header band is the same `EntityStickyHeader` a
listing shows, labelled _Project_. Read as a Gutenberg diagram: primary optical area (top-left) =
title + identifiers; strong follow (top-right) = the lane's identity and price; weak follow (body) =
the ledgers and the stage run; terminal (bottom-right) = the pinned Apply.

**Apply and its cost (Decision #154).** Beneath **Apply to project**, in the shared `ProjectCtaRig`
(so the lane and the apply bar quote one cost, §D.7.4), sits the required disclosure of what the
primary spends — `1 proposal token · 12 ready` (`AllowanceDisclosure`) — as centred inline Meta text,
never a chip. Apply opens `ProjectApplyModal`, mounted ONCE per listing (not in the lane or the bar,
which hide each other by `display`): stage · role (only roles that take proposals) · **apply as**
(yourself, or a team you may bind) · an optional cover note, with the cost in the footer's Meta
register beside the one primary, **Send proposal**. Its pre-flight statement is an `InlineNotice`
used inside a dialog (the `prop-notice` modifier keeps the glyph beside a two-line sentence and drops
the notice's own edge padding): the pacing limit with a live `04h 12m 30s` countdown — the ticking
figure is `aria-hidden` and a still phrase ("about 4 hours 13 minutes, at 11:52") is spoken instead,
because a figure changing every second inside a live region would be announced every second — the
spent week with its reset and the upgrade, a one-member team, or a missing `bind_seat`. When the
status refuses, Send proposal is disabled; while the allowance runs as a meter only, the notice says
the application will still go through and the primary stays live. "Applied" is derived from the
viewer's real pending proposals, and pressing it opens the same dialog, which lists them first with
the quiet text action **Withdraw proposal (refunds 1 proposal)** (two presses — the action, then
Confirm — because a withdrawal cannot be taken back). `/projects` carries the same list under the
portfolio ("Your proposals": hairline rows, the lifecycle status the one contained thing).

> **Merge gate.** An archetype PR is not mergeable if it boxes the stage ledger, scope list or spec
> table; breaks the timeline track at an expansion or builds it from `Accordion`; renders session
> times without naming the zone the grid is drawn in, or claims a zone the engine is not using;
> confines the booking calendar to a hero column, or ships a second/one-way availability switcher;
> encodes seat capacity in an animated property or omits the spoken count; reduces licence terms
> to a chip; or renders a project through a frame of its own — a boxed stage card, a pill for its
> classification or roles, a banner of any scale, an Apply control anywhere but the lane footer
> and the below-breakpoint apply bar, or a live Apply/Message control on the owner's preview; or
> names an engagement in a review whose project is not `public`.
