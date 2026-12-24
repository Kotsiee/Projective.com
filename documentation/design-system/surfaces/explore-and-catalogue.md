# Explore, saved and the catalogue

Shelves, promos, card intent, the saved system and a listing's in-place navigation.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## A catalogue listing's in-place navigation

_feature components, Decision #707._

These live in `apps/web/features/catalogue/` and are not roster entries; §D.10 describes the
behaviour.

- **`ListingBody`** (component) is the page body's frame on the workspace and on each Edit
  sub-page (`/plan`, `/questions`). It holds the persistent `ListingSwap` island and the
  `catalogue-listing-body` Partial. It keys the body's islands by a per-request stamp
  (`listingStamp`), so a swap always remounts them (#51). The header band, footer rig, lane and
  panel sit outside it and stay mounted.
- **`ListingSwap`** (island, outside the partial) owns the swap on the shared engine
  (`startPartialSwap`). Its owner rule is `listingSwapOwns` (`core/listing-nav.ts`): the same
  listing, in the same catalogue, with the live card in the panel on both sides. It adds a polite
  "Loading …" line and the page's skeleton, which is shown from the top of the page. It gives the
  arriving page's `h2` as the focus target. Its events go through
  `partialNavChannel("catalogue-listing")`.
- **`ListingNavSync`** (island, inside the partial) is a hidden marker. On mount it announces the
  page that arrived on `pj:catalogue-listing-nav`.
- **`ListingSkeleton`** (`ListingEditSkeleton` · `ListingQuestionsSkeleton` ·
  `ListingPlanSkeleton`) is a `SkeletonRegion` shaped like the body, drawn the #697 way: `1em`
  lines inside the real type elements, sized from the store's live draft. The Edit skeleton draws
  the section rail and the first three sections, with their real titles. The questions skeleton
  draws the real head, a card for each question, up to three (or the empty state), and the rail of
  question types. The plan skeleton draws the summary, the switch row and a card for each session, up to
  three. An ongoing booking with no plan gets one hint line instead.
- **`SubPageLink`** carries `f-client-nav`, because every one points at another of the same
  listing's Edit pages.

## The questions builder

_`apps/web/features/catalogue/components/questions/`, Decisions #525, #780; feature components, not
roster entries. The rules are `flows/service-creation.md` §1.1._

- **`QuestionsBuilder`** is a canvas and a right rail (`.cat-qb`: `minmax(0, 1fr)` beside a
  16–20rem rail, one column under the `cat-edit` container's 52rem, the rail after the canvas). The
  canvas holds only the questions. The rail is one solid `--surface-1` region, sticky under the top
  bar, holding the question types and the selected question's inspector, separated by a hairline;
  nothing inside it is boxed. On this page the frame's listing card folds away and the header drops
  its Card toggle (`bodyPageShown`). The page head (`SubPageHead`'s `actions`, `.cat-sub--builder`)
  runs the intro full width and puts the status line, Preview, Discard and Save level with the title;
  Save is the one filled button. A quiet `InlineNotice` says how many answer sets exist once people
  have answered; it never blocks. The empty canvas is one dashed drop zone with a glyph, a section
  title, one guidance line and the single call to action, Add your first question.
- **`QuestionRow`** is a card, because it is dragged and selected (a full border; selection draws
  `--primary` and tints to `--surface-1`). Its head wraps on a narrow card: the grip, then
  `.cat-qb__kind`, the glyph, number and answer type as one control on the control plate with a caret,
  opening the type menu; folded, the wording in the body register; at the end a `size="sm"` Required
  switch with a meta-register label, fold and Remove. Follow-ups are a branch on a 2px hairline guide,
  never a nested card.
- **`QuestionInspector`** sections are space plus a meta-register uppercase head: Required, Guide
  price (a buyer's questions only), When it is asked (`FollowUpRules`: Ask or Skip, All or Any, one
  line per rule), Follow-ups, and the moves.
- **`QuestionsPreview`** is a `Dialog` holding the real answering form (`IntakeFields`).
- Every button in the builder is opaque: filled, or `outlined` on `--control-plate` (Decision #776),
  dark and light alike. Press feedback is `transform: scale()` on the tiles and the type control,
  removed under both reduced-motion channels.

## `PromoSlot`

_`features/explore/components/promos/`, Decision #175._

The Explore Home's one promo
surface; it replaces `SponsoredFrame`, `CtaBanner` (both "Become a Freelancer" and "Launch a Team")
and `HelpArticlesStrip`, which are deleted. One prop, `slot` (the `PromoSlot` union from
`@projective/types/explore`, discriminated by `variant`): **`sponsored`** — a promoted placement
chosen by the placement engine (Decision #770: at most one a services / products rail), rendered as a
two-cell featured `RailCell` (`featured`
prop, `.ex-rail__cell--featured`: `min(2 × --ex-cell-w + gap, 100%)`) at the head of the rail of the
listing it promotes — on a grouped results rail (`explore_results`, `ResultsGroupRow`'s `promoted`
prop) and, once `promo_personal_enabled` is on, on the Home (`explore_home`) — or in `.ex-uni__promoted` (an `expromo` container, 48rem at
most) before an isolated services / products results feed. It sits BESIDE the rail's own cells,
which stay exactly as ranked: the promoted listing keeps its organic cell, unlabelled
(`promotedInRail`, `core/promo-model.ts`, replaced `featureInRail`, which removed it and so moved
every later card). The slot is an `<article>` whose link is stretched over it, so the whole face opens the
listing, with one control above that link: **Hide**, a quiet button that removes the slot, says so through
the live region and keeps the listing away for 90 days. Beside the label a meta-register reason says why it is
there: "Matches your search", "Matches your filters", "Related to your search" or "Based on what you've
viewed" (`promotionReason`). `PromotionTracker` (an island that draws nothing) reports what was seen, opened and
hidden from the slot's `data-promo-token`. The face is a ghost like the cards around it, transparent at
rest, a solid `--surface-1` step on hover and the card's inset ring under high contrast — and its
media is `ProgressiveImage` in the card family's 16:10 `.ex-media` with nothing floating on it: side
by side (the `expromo` container from 28rem) the tile fills the row's height, held inside the product
frame's 4:5–16:9 showcase band (`files/aspect.ts`), rather than leave the cell's lower half empty.
Its only disclosure is **`PromotedLabel`** (`promos/PromotedLabel.tsx`, `.ex-promoted`): the word
"Promoted" in a solid `--surface-2` tonal step with `--on-surface` ink at the meta register, opening
the slot's body — a required disclosure, the container §B.11 allows, deliberately unlike the coloured
trust chips so a placement never borrows an earned signal's look; the link's name is "Promoted: …".
Decision #454 RETIRES the cards' `PromotedBadge` "AD" token (and `.ex-ad`): an organic card is never
marked, so the disclosure appears only on the slot (AMENDS #349, which moved this slot's disclosure
off the media but left the cards their badge).
**`cta`** — a conversion banner in one of three formats (Decision #669: `CtaPromo` is discriminated on
`format`, its copy is `services/explore/conversion-banners.ts`), drawn by **`ConversionBanner`**
(`promos/ConversionBanner.tsx`; sheet `explore-banners.css`, carried by `PromoGate`). **`proof`**
(after Services) is a contained `.ex-banner--ink` panel: a radial charcoal-to-teal ground of opaque
`color-mix` stops (`--on-surface` into `--primary` in light, `--surface-3` in dark), `--on-scrim`
ink, and a **`KhatamField`** (`components/KhatamField.tsx`: the hero's khatam tile as a static SVG
`<pattern>` in `currentColor`, its id unique per field) at ~7% over its right half. Eyebrow ·
headline · `MetaLine` anchors · the accent pill and an arrow text link sit beside an escrow
vignette (`figure.ex-proof`: an ordered list of stages, the held one with a lock node and a teal
note). The vignette is a picture of the product, one raised tonal step with no border or shadow,
never a card in a card. **`photo`** (after Freelancers) is a `--surface-1` split whose right 45% is a
photograph masked into the ground (`media` / `mediaAlt`; the lattice in `--primary` stands in until
one is supplied); below 44rem the media is a band above the copy. **`split`** (after Articles) is
two tracks side by side from 48rem at `--space-5`: a `--surface-2` tonal track with an `AvatarStack`
sample roster and a `MetaLine` of roles, and an ink track with a teal corner glow. Each track is a
`role="group"` with an h3 and its own accent pill. Every commit is `Button` `severity="accent"
rounded`; on ink it is re-pointed through `--btn-accent` / `--btn-on`, so the pill still inverts
against its ground. A member's commit takes `memberHref`, never `/join`. The banners draw no hairline:
§B.4 keeps full borders for interactive elements, and the ground is the one separation device
(§B.9.3). High contrast adds an inset `--hairline-strong-color` contour and lifts muted ink to full;
forced colours drop the grounds, lattice and photo for `Canvas` / `CanvasText`. `audience` (`everyone` ·
`non_freelancers`) and `dismissible` are enforced by the **`PromoGate`** island
(`features/explore/islands/`; its `format` prop names the banner it frames), which owns the slot's `.ex-home__section`, withholds a
`non_freelancers` slot from a viewer who can sell (`userContext.isFreelancer`, or the simulated
persona) or who is a restricted (13–17) account and so cannot become a seller (`viewerRestricted`, or
the switcher's Age axis — Decision #192), and renders an icon-only ghost dismiss `Button` over the banner's top-right corner (`close`, named "Dismiss banner: {title}"; `--on-scrim` ink on an ink ground) that stores the slot id in
`LocalKeys.EXPLORE_DISMISSED_PROMOS` (applied after hydration; the Dev Context Switcher's
`promoDismissal` axis forces every dismissible slot shown or dismissed). **`editorial`** — the shared
`RailHeading` (lead · tail) with a "view all" link over a list of help reads — the help hub's opening
topic in reading order ("New here? Start with these" → `/help/getting-started/…`, "All help articles"
→ `/help`), built by the pure `helpStripFrom` from `HelpBackendService`'s cached library and absent
when the help centre cannot be read; never member posts, which keep their own rail (Decision #295,
closing #279 (h)). `editorial` draws no region (Decision #349; the conversion banners are the one
exception, Decision #669): it is typography on the page canvas, set apart by asymmetric space
(`--space-7` above, `--space-3` below), and its links step to solid `--surface-1` on hover (no
translucent `--primary` wash, §3 gate 6), on the rails' measure inside `.ex-home__section` (no
`--container-xl` cap); its title takes `--ex-rail-title-size`, the rail-heading register and its
ceiling (§3 gate 8), and a banner headline sits one step above it (`--text-xl` → `--text-2xl`,
`--fw-medium`, 24ch); the stacked ⇄ two-column reflow is a container query on the `expromo`
container (the featured cell, `.ex-home__section--promo` or the banner's gate), never the viewport;
press feedback is `scale(var(--ex-press-scale))` on the link surfaces and the house `Button` press
on the banners' pills, with no hover `translateY`, and `transform: none` under both reduced-motion
channels (§3 gate 12).
The same change moves the glass of `.ex-ad` and `.ex-actions__btn` onto a `::before` underlay (§3
gate 9); `.ex-actions__btn`'s fill is `--ex-actions-fill`, so hosts override the variable, not
`background`.

## Promotions: the seller's panel, the viewer's choice and the operator's report

_Decision #770. The rules are `PRODUCT_SPEC.md` §Reputation & Discovery 2; the numbers `finance-model.md`
§16.10._

- **`PromotionPanel`** (`features/catalogue/components/inspector/`, `.cat-ws-promo`): unboxed rows under the
  readiness line. One line of `--text-secondary` says what is true now (unpublished, not included, a wait
  and its date, in use on another listing, waiting for room, running), with figures in `tabular-nums`; a
  **Promote** button only when one can start, an outlined neutral **Stop promotion** or **Cancel
  promotion** while one is open. A `SelectButton` appears only where there is more than one way to pay or
  place to show it; "Clicks to buy" is a `NumberInput`, and the sentence above the button states the price,
  the total and what comes back unused. The last one's figures stay after it ends. The panel renders
  nothing, not even a heading, until its read answers, and nothing at all when no route to a
  promotion is open (`canEverPromote`: no live one, no plan entitlement, no earned allowance, no paid
  clicks, no sale share), so a seller never meets a section they cannot use (Decision #777). Dev axis
  `promotionState`. The live card above it sits in a `--surface-2` well (`.cat-ws-card__frame`), which
  gains a `--hairline-strong` outline under high contrast.
- **`ReadinessLine`** (`features/catalogue/components/inspector/`, `.cat-ws-ready`, Decision #781): one line
  under the live card, a `check` and "Ready to publish", or an empty `circle` and an underlined text button
  "2 things left to publish" that goes to the first section missing something (from the drawer, once it has
  closed). A published listing with nothing missing shows no line. The items by name stay with the header's
  progress ring and the Publish button, so the panel never repeats them.
- **`PromotionsBlock`** (Settings → Privacy, anchor `promotions`): a `SettingsBlock` that says what promoted
  listings are. The **Use my activity** switch renders only while activity is used; otherwise a sentence says
  it is not, since a switch that did nothing would be a control that lies (§3 gate 11).
- **`/admin/promotions`** (`PromotionReport` island): titled sections of `DataTable`s on the ledger-health
  styles, a 7 / 28 / 90 day control that is a link each (the window is URL state), counts only.

## Explore Home shelves and card intent

_`features/explore/`, Decisions #174, #347._

The Home is a
stack of shelves inside `.ex-shelves`: the hero fold, then `.ex-home` at one `--ex-section-gap`:
rails, the projects grid, the chip-filtered Products rail and the editorial promos (the sticky
category chip bar is retired, #347; the Recommended panel and its 2×2 tile board are retired,
Decision #349 — the discovery rails already lead with the ranked work). It is also the guest's
front page, `/` (Decision #349). **The hero is the discovery gateway (Decisions #350, #351):** no
band and no card — it paints nothing, so the page canvas runs from it into the rails with no seam; the hero's
bottom `--space-7` is the space above the first heading, and `--ex-section-gap` is `--space-7`
above every heading, the rail's `--space-3` below. It stacks three layers: the guest's underlay
light (below), the stencil, then the content. The stencil (`.ex-hero__stencil`) is interlaced
eight-point star strapwork, a khatam lattice (`core/hero-weave.ts`, Decision #353: polygons in contact
on the 4.8.8 tiling at a 67.5° contact angle, one 128px tile — eight-point stars in the octagons, the
linking crosses in the squares; each line a strap of two edges 9px apart, laced over and under
alternately at every crossing with a 1.5px gap, every turn filleted 3px; no circles) on a canvas
(the `HeroWeave` island, Decision #384: static, so it paints on mount and again only when its box, the
device pixel ratio or the theme changes; it needs hydration to appear), stroked 1.5px in
`--on-surface` at 5% in light and 8% in dark (Decision #667: a light line on near-black reads fainter
than the same share of a dark one on white), read from `.ex-weave`'s computed `stroke` — lighter than `--bg` in dark
mode, darker in light, and translucent so the light beneath shows through (a stroke; §B.4.2 governs
region fills) — under a static two-pool radial mask (`ellipse 75% 60% at 75% 30%` and `ellipse 55% 45%
at 20% 68%`, the second gone before the hero's bottom edge) that shows it at the upper right and the
lower left and fades it into the space between. The h1 is the display register at `--fw-medium` /
`--tracking-tight` (`clamp(2.5rem, 5vw, 4.25rem)`, leading `--leading-tight` − 0.05), its closing
words an italic `--text-secondary` accent. The shared `SearchBar` is a command pill there: 60px,
solid `--surface` (the ramp's top step, so it lifts clear of `--bg` in light mode, Decision #667),
one `--hairline-strong` contour, `--elevation-low`, a soft `--primary` glow on
the pill at `:focus-within` (a solid-mix `box-shadow`, nothing moves), and a circular `--primary`
submit — the hero's one fill — compressing to `--btn-press-scale`; under it, "Try" discovery prompts
(`--text-xs` `--fw-medium` `--text-secondary` on solid `--surface-1`, `--surface-2` on hover, the
same press) write their words into the field and search. **The prompts are the catalogue's own and
they cycle (Decision #667):** four at a time from `HomeFeed.prompts` (skills and listing categories
with two or more listings, at most 20 characters, the most-listed first, topped up from
`DISCOVERY_PROMPTS_FALLBACK` to eight; other surfaces use that fallback pool). Every 5.5s the next
non-repeating batch replaces them: the four float up and out (`−8px`, `--ease-standard`), then the
next four float up and in (`+8px → 0`, `--spring-standard`), each pill `--dur-stagger` after the one
before over `--dur-medium`, in a row whose `min-block-size` is held at the tallest batch shown, so the
hero never moves. The row holds still while the pointer or focus is in it, off screen or in a hidden
tab, and never rotates under either reduced-motion channel; each prompt stays a `<button>`
(§B.11.3). Its scope is the shared `ScopeSelect`: a
full-height left segment with one `--hairline` divider on its right and the pill's start radii, so
its hover tints the whole segment. Without JavaScript the bar is still a search (`flows/LANDING.md`,
the search bar): the form is `action="/explore" method="get"`, the field is `q`, and until the
island mounts `ScopeSelect` (given `name="category"`) paints a native select of the same scopes,
"Search in", dressed as its trigger. The same bar (`hero-search--hero`, `hero-search.css`) is the
search on `/explore?q=` (`ResultsHeader`, which adds a clear control) and in `/features`' final call
to action (Decision #358). For a guest `ex-hero--gateway` makes it the
fold: the full width, `68svb` (Decision #667: the first rail's heading and the top of its cards show
above the fold on a desktop viewport), one `--text-secondary` sentence under the h1, the pill as the
header search's hand-off anchor (§D.5), and the
**`HeroPatternGlow`** island (`features/explore/islands/`): an `aria-hidden`, pointer-inert pair of
canvases BENEATH the stencil. Each fine-pointer move adds a `--primary-mid` particle that lives 2200ms,
contracting from 90px to 14px on `(1 − t/τ)^1.6` while it fades, dimmed only gently by
`1 / (1 + 0.000005·d²)` of its distance from the cursor (half at ~447px), so a sweep leaves a long
tapering trail, not a spotlight (`core/pattern-glow.ts`). The same light is drawn on both canvases and
cut to a tile baked once per device ratio (`core/weave-canvas.ts`, Decision #384): the top canvas to the
weave's ribbons (the stencil's path, 2.5px at 0.8 opacity), lighting them where the stencil's mask hides
them too; the one beneath, at CSS resolution because a halo is soft, to their bloom — blurred 1.5px at
0.9 (a bright halo over the first 2–4px) and 3.5px at 0.3 (a band falling off over the next 3–8px) — so
light reaches the empty canvas only close to a lit strap. The compositor stacks the two: nothing is
blurred or copied between canvases per frame, each particle is a scaled stamp rather than a new
gradient, and each cut is clipped to the lit box. The light is `--primary-mid`, the same teal in both
modes. Particles saturate at the `.ex-hero__glow` wrapper's own `opacity: 0.28` (I_peak); it fades out over
the hero's last fifth. Only a move that moved lights anything: a zero-movement `pointermove` (the
browser re-targeting a still cursor when the page shifts under it) is ignored, so nothing is lit
before the reader moves (Decision #667). Never started on touch; under either reduced-motion channel (read every
frame) or out of view (`IntersectionObserver`) it drops its particles, clears and stops; no frame
runs while nothing is alive. The signed-in frame (`/explore`) keeps the hero at its content height, with no
sentence, but the same stencil and the same `HeroPatternGlow` light (Decision #354). The Search Results header
(`ResultsHeader`, `/explore?q=…`) is the hero's quieter sibling (Decision #357): it keeps its large
thin query title and its search, sits on the page canvas with no bottom rule, and carries the same
stencil (`HeroWeave`, the shared `.ex-weave` block, under the same two-pool mask) without the light;
its "Related" searches are the house `text` `Button` (`sm`, rounded) in muted ink with no hover fill,
the ink stepping up to `--on-surface` (white) on hover in dark mode and to `--primary` in light. `RailFrame`
takes
`facets` / `facetLabel` for in-rail filter chips matched on `RailCell`'s `facet` (`data-facet`; a
featured promo cell has none and shows only under "All"). Rail arrows (`.ex-rail__nav`) are
revealed on rail hover or focus for fine pointers and always shown on touch. A rail header reads
title · progress · `search` (when the rail has one: Articles) · action · arrows (Decision #669). The
search is a ghost field: no ground and a transparent 1px edge at rest, `--surface-2` on hover (its
resting ground on touch), then `--hairline-strong-color`, `--surface` and `--fld-focus-glow` while
focused or holding a query. It widens from 13rem to 17rem on `--spring-standard` (a snap under reduced
motion), and its border never changes width, so the row and the progress track never move. Below
768px it keeps its own full-width row. The conversion banners follow Services, Freelancers and
Articles, one of each format. A profile card with no cover, or a cover that fails, fills the frame's
fallback slot with `coverArt` (`core/cover-art.ts`): a `KhatamField` over a tonal wash of the card's
`--ex-accent` into `--surface-2`, with angle, strength, scale, rotation and offset hashed from the
handle, so a seller keeps one cover everywhere and neighbours never repeat in step. It replaces the
image glyph on grey. An article card's summary drops a leading repeat of its title
(`distinctExcerpt`, `core/excerpt.ts`) and is omitted when nothing is left. Media cards (service,
product, profile) end with `CardReveal` — one `--on-surface-variant` line of the summary that opens
on a **rail** card after `--ex-reveal-delay` (350ms) of hover, or at once on `:focus-within`, into
the track's reserved `--ex-reveal-reserve` (held only by a track that has a shelf); a profile card
omits it when the summary would repeat its headline; grids never reveal and card media never scales
(#77(H) stands). "New" (created < 14 days, `isNew`) is inline middot meta (`NewFact`), and "0 delivered" is omitted. **Late for the client's date
(Decision #769):** with a "Needed within" date set, a service or profile card whose seller would likely miss
it gains one line, `.ex-card__late`, in the Meta register: "Likely 20 Dec, 3 days after your date". A seller who
would be on time, and every card when no date is set, says nothing; the detail drawer states "Likely
delivery" as a fact either way. The filter is the seven-stop slider in `filter-config.ts` (1, 2 and 3 days, 1 and
2 weeks, 1 month, Any time), and it re-orders, never hides. A service card's classification row (the
delivery model · the turnaround), a project card's skills and the results drawer's skills
(`SkillPills`, each still a search link) are one inline `--text-secondary` line joined by
`aria-hidden` middots — never tag boxes, uppercase labels or category glyphs (§B.11.2, Decision
#349). Edge-fade masks take
`--ex-fade-ink`, never a raw hex. A card link into `/view` names the card's media
`ex-hero-media` on click (`core/hero-morph.ts`), matching `.evp-canvas__stage`, for a
cross-document View Transition; any un-armed navigation from Explore skips its transition, consuming
the skipped transition's `ready` rejection first (`PageSwapLike.ready`), so leaving Explore by a
help read or a footer link raises no unhandled `AbortError`.

## The filter lane

_`ExploreFilterLane`, `features/explore`. Decision #789._

A results page's filters stand in a `MiddleLane` (§C.1) from 180px up. Closed, the lane is one Filters
icon with the number applied, and pressing it opens the lane: a facet has no icon-only form. The footer
is Settings (Language & currency, which decide the prices shown) and the close toggle, with no create
and no saved searches, since nothing stores one.

Where the filters are, by width (`core/filter-surface.ts`, Decision #806), which is also what the results
bar's round button opens:

| Width | A guest | Signed in |
| :-- | :-- | :-- |
| below 768px | the bottom sheet | the bottom sheet |
| 768–1023px | a drawer from the inline start | the lane, closed to its rail; it opens over the page |
| 1024px and up | the page's own column, shown or hidden | the lane, shown or hidden |

Hiding them is a desktop's choice: `pj.local.explore.filtersHidden` is read and written from 1024px only. On
a folded tablet a signed-in reader's lane stands open in its own pane (§D.16), so the button is not drawn.

In the bottom sheet every control is 44px each way, from the one phone rule (§A.7.3): the sheet states only
its layout.

## Saved

_`features/saved/`, Decisions #180 / #181._

The one saved system's client half. `SavedService` (thin client over `/api/saved/*`, substituted by
`saved-sim` while the Dev Context Switcher's `saved` axis is set — Auto · Nothing saved · Every
type), `optimistic` (THE star / save write discipline: apply at once → persist → roll back on
refusal → hand back the sentence to announce; one press in flight per key) and `saved-state`
(`toggleSaved`; `savedFlag` — one shared signal per listing / profile / project, answered for a
whole Explore grid by ONE batched `/api/saved/state` read; `savedTypeOf` maps an Explore entity to
its kind). Every star control (`CardActions`, the view lanes, `ProjectCard` / `SidebarHeader`, the
conversation header / row menu / inbox row, `ChatFeed` / `PopoutChat` favourite, the file
`PreviewHeader`, `ChannelHeader`) keeps `aria-pressed` and announces its outcome in a polite region
or toast. Components: `CollectionPicker` (a `Dialog`: a `RadioGroup` of No collection + the viewer's
collections, nothing preselected when the current one is unknown, an inline **New collection**
field, Cancel / Save; saving through it saves the thing too) and `SavedRow` (lead picture — a
person's `UserAvatar`, a thumbnail, else the kind's glyph on `--surface-2` — · the title as the
row's link · ONE inline `--text-secondary` meta line, kind · owner or place · when saved; Add to
collection and Remove are sibling icon-only text `Button`s named with the row's title, never inside
the link). The island `SavedPage` (`/saved`): display title; a `TabMenu` tablist (All · Services &
products · People · Projects · Messages · Files) deep-linked with `?tab=`; a collection `Select` (+
Delete collection) only on a tab with a collectable kind and only once a collection exists; hairline
rows, **never cards or chips**; **People you follow** as its own labelled section after the saves;
loading placeholders, an error `InlineNotice` with Try again, an `EmptyState` (`star`) whose
sentence names the tab; removal in place, rolled back and explained on refusal; Load more.

## The save glyph and /saved today (Decision #520)

> **Superseded in part by Decision #520 (2026-11-19).** The save glyph is the **bookmark**
> everywhere a card, lane, drawer, project header or `/saved` row saves something (the star stays
> for ratings, Promoted and the files / messages favourites). A saved card's bookmark is
> `color-mix(in srgb, var(--warning) 72%, var(--on-surface))` amber, stays visible at rest in the
> far-end slot, and on hover / focus slides back to its own slot while More takes the end
> (`.ex-actions[data-saved]`, `.proj-card__actions[data-saved]`; a `transform` on `--dur-medium` /
> `--spring-standard`, none under both reduced-motion channels, no swap under `hover: none`). Card
> action buttons are ghosts that stay neutral on hover (no `--primary` tint). Since Decision #524
> Share, Save and More are real tier-5 ghost Buttons (`severity="secondary" variant="text"`,
> `iconOnly`, 32px) in `--text-secondary` ink on their glass underlay, full `--on-surface` ink and
> a neutral underlay tint on hover or while More's menu is open; they were `primary` `filled`
> Buttons whose own hover out-ranked `.ex-actions__btn` and painted them teal. The card's outcome
> line (`.ex-actions__status`: "Saved.", "Link copied") clears itself after 2.4s. A collectable card's
> Save menu row is split: a press toggles, its submenu (`saveListRows`) saves straight into a list
> or opens `CollectionPicker` for a new one. `/saved` is laid out as `/notifications`: `SavedLane`
> (Categories only filter; Lists with New list in the section action; the collapsed icon rail), a
> full-width body (`.svd-page` and `.ntf-page` lose their `--measure-wide` cap), `SavedPageHeader`
> (title · scope meta · Buy list · Rename · Delete list · New list), `SavedFilterBar` below
> `--bp-md`, `ListBoards` (a cover mosaic, name and count per list, links into the list; a New list
> tile), `ListNameDialog` and `BuyListDialog` (an existing or new basket; products land, each
> service is named with its page and the step it needs). The UI word is **list**.

Elsewhere in the same
change: Explore's `CardActions` is **Share · Save** — the kebab and its Report / Add to project stubs
are gone (§3 gate 11, as Decision #140; a **More** (⋯) returned under #422's DS3 amendment once
the card menu's rows were real); the file preview's star renders only for a file the viewer
may star (its owner); `projects/core/channel-stars` carries a room star from the channel header to
the sidebar tree's **Starred** filter without a reload; the profile hero's meta line gains the
follower / following counts (`tabular-nums` text controls) that open `ConnectionsDialog`
(`features/profile/components/`, hairline rows of avatar · name · `@handle · kind`, Load more); the
account menu gains **Saved** (`NavIcon` `saved`, a bookmark glyph).
