# Display components, tables and charts

The `display` sub-path of `@projective/ui` (§C.1) and the performance rules for tables and charts (§C.5).

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## C.5 Performance-first Tables & Charts

- **Virtualization primitives.** Infinite-scrolling panes virtualize rows (1D) and masonry (2D):
  gap-detection data manager + `ResizeObserver` variable heights + `@preact/signals` `batch()` (the
  existing Data package architecture, re-homed under `display`).
- **Intelligent SVG ↔ Canvas switch.** Complex charting grids (**Gantt**, **Pipeline flows**) switch
  between **SVG** (few entities: crisp, stylable, accessible) and **high-density HTML5 Canvas**
  (large datasets: no DOM bloat) based on a **performance metric** (entity count threshold +
  measured frame budget). A `theme-bridge` resolves `var()`/`calc()` colors to numeric values for
  the canvas/WebGL engine so charts recolor instantly when the theme shifts (§B.5). **Engine
  (resolved):** tiered **D3 (SVG/math) → Canvas2D → PIXI/WebGL**, escalating by density — see §B.5.
- **Shipped tiers (Decision #217(m), 2026-10-14).** The SVG and Canvas2D tiers are built in
  `@projective/ui/display/charts` (`AreaChart`, `FunnelChart`, `HeatmapGrid`, `Sparkline`, with
  `StatTile`). A chart renders SVG while its entity count is under `DEFAULT_TIER_POLICY.threshold`
  (2,000) and switches to native Canvas2D past it, or after two consecutive SVG updates measured
  over `budgetMs` (8 ms; the first mount is never measured, because its commit carries the whole
  page's hydration). Both tiers draw the same `d3-shape` geometry and meet the same figure, caption,
  hidden-table and keyboard contract; canvas colours resolve through the theme-bridge and re-resolve
  on any theme attribute change. PIXI/WebGL stays reserved for the densest engines and is not used
  by these charts.

- **The DataTable virtualizer (Decision #224).** `useTableViewport` windows rows against the page or
  a scroller (a dialog's list passes `virtualize={false}`, Decision #67). Fixed heights are
  arithmetic; measured heights live in a Fenwick tree (`core/table-metrics.ts`), so one
  measurement and one offset lookup are O(log n), and a row above the fold that grows scrolls the
  page by the same amount, so nothing in view moves. A fixed height may be a signal: a zoom step
  rescales the scroll so the same row stays under the top edge, and rows are placed by
  `translateY(var(--dt-i) × var(--dt-row-h))`, so each spring frame writes one variable and
  re-renders no cell. Rows are class components that skip re-rendering unless what they show changed;
  the visible range is written only when it changes; the next page shows skeleton rows at the real
  column widths, so nothing shifts when it lands.

## `@projective/ui/display`

Also here, with no contract beyond their types: `TreeTable` · `Tree` · `DataView` ·
`VirtualScroller` · `Scroller` · `VirtualGrid` · `OrgChart` · `Timeline` · `GMap` ·
`AudioVisualizer` · `AvatarGroup` · `RatingStars` · `Chip` · `List` · `ListItem` · `Carousel` ·
`Galleria` · `Image`.

### `DataTable`

- Decision #224 — the ONE table for every tabular surface, replacing the old `Table`, `FileTable`'s
  and `ListingsTable`'s markup: typed columns whose `type` picks the formatter — text (with a `lead`
  mark and a secondary line) · number · date (absolute or relative, the app may pass `formatDate`) ·
  file (kind glyph, or a thumbnail at `thumbnailMinRowHeight`) · fileSize · image · status (one
  toned `Tag`, a lifecycle status, §B.11) · tags (middot text, never chips) · money (`MoneyView`
  micro; `income` = credit tone and `+`, `outgoing` = `−` in the deliberately neutral debit tone) ·
  person (avatar + name) · people (`AvatarStack` + `+N`, names only in the label) · rating ·
  duration · boolean · custom;
- selection none / single / multiple on the circular `SelectionCheck` in a
  `<button role="checkbox">` — Ctrl/Cmd toggles, Shift replaces with the range, Ctrl+Shift adds it,
  Shift on a check applies its new state to the range, Shift+Arrow extends, Space toggles,
  Ctrl/Cmd+A and Escape, the anchor an id (shareable as `selectionAnchor`);
- 3-state single or Shift multi-column sort (once a sort exists, the header's compact portal
  `Tooltip` says so with a `Shift+Click` key chip; `sortCycle`, `firstSortDir`, `sortKey` speaks the
  server's vocabulary);
- per-column filter popovers (text with in-cell match highlight · range in display units · date
  range · set); pointer / keyboard / double-click auto-fit resize previewed through CSS variables;
  drag or keyboard reorder through `@projective/ui/dnd`;
- a column chooser; `columnState` persistence (versioned, unknown ids dropped); `priority` hiding
  from the declared widths as the container narrows, then horizontal scroll with `pinned` columns;
- row link (`rowHref`, a stretched anchor), `onRowActivate` (with
  `activateOn?: "click" | "dblclick"`, default `click`; `dblclick` is the file-explorer model — a
  plain click selects the row and a double click activates it, while a touch tap, Enter and a
  `detail === 0` click still activate; Decision #399), a clickable row and a sortable header each
  compressing on press (§B.12 — the row by `scale(var(--btn-press-scale))` composed after its
  virtual position through the registered `--dt-press`, never on a press of a control inside it; the
  header like a text Button; both removed under both reduced-motion channels — Teams R1 visual), and
  `rowActions` on a kebab or meatball AND right-click through `ActionMenu.surface` (#222);
- `role="grid"` with a roving row tabindex; `client` or `server` data mode; sort, filters and
  selection each a signal, a controlled value or owned; the virtualizer in §C.5.

### `PermissionMatrix`

- §B.13 — capabilities × roles, each cell `allowed` · `conditional` · `locked` · `off` carried by an
  opaque tint (`--primary-tint` · `--warning-tint` · `--surface-2` · the row's surface) AND a
  consumer-supplied `IconShell` glyph;
- `<table role="grid">` with a required `caption`, `th[scope=col]` roles (optional `meta` — one
  line, or one line per entry, the first level across the row — `locked` column with its own
  `lockedHint` reason, and an optional consumer header control — `columnActions`, e.g. a role's
  kebab `ActionMenu` — on the label's line, outside the roving focus, the role columns widening to
  seat it and every column's label then sitting on a `--fld-h-sm` line so names and counts stay
  level, Teams C3 visual), `th[scope=row]` capabilities (`hint`, `sensitive`) and
  `th[scope=rowgroup]` group rows in the section-header register;
- each `td` holds one toggle `<button>` named "<capability> for <role>: <state>" with `aria-pressed`
  true / false / mixed, or `aria-disabled` + `aria-describedby` when locked;
- `cellLock(row, column)` fixes one cell with its reason (a grant the editor may not make) — the
  cell keeps the state it draws, refuses activation and is described by that reason, one hidden
  sentence per distinct reason, and drops its interactive edge — kept edgeless under high contrast,
  where the other cells' edges harden (Teams C3, C3 review);
- one tab stop with arrow / Home / End / Ctrl+Home / Ctrl+End roving focus and no wrap; without
  `onToggle` it is `aria-readonly` and renders no buttons; fixed columns at least `--fld-h-md`,
  header row and capability column pinned on solid `--surface-1` inside a non-focusable
  `ScrollArea`, the capability column narrowing when the matrix itself is narrower than `--bp-sm` (a
  container query on the root);
- press `scale(var(--btn-press-scale-icon))`, none under both reduced-motion channels; pure model
  `core/permission-matrix-nav.ts`, stylesheet-free markup `components/PermissionMatrixGrid.tsx` so
  roles and names are unit-tested.

### `VideoPlayer`

- The ONE video surface, in two sizes — `compact`: Play ⁄ Pause + Mute as two ghost buttons in a
  corner; `full`: a glass transport bar with play · mute + an expanding volume slider · the clock ·
  a seekable scrubber · a speed cycle, plus a centred paused-state mark.
- The `<video>` element is the single source of truth: every control writes to it and every piece of
  UI mirrors its events, so a host driving the element through `videoRef` — a carousel that lets
  only its active slide play — sees the controls agree with no second channel.
- Controls are hidden at rest and revealed by hover, keyboard focus or a tap (a second tap hides; a
  reveal on a playing video withdraws after a beat); the `full` bar also stands while the video is
  not playing.
- Every control stops propagation, so a press never follows a host's stretched link nor starts its
  swipe; a `children` slot layers a host's link and caption between the picture and the controls.
  Autoplay is always muted;
- an unplayable source (`#`, absent) renders the poster and NO controls; every colour is the scrim
  pair, on `::before` glass (§B.4.3), never a theme role; the fills are geometry that encodes a fact
  and are never transitioned.
- Reached through the narrow `./display/video` sub-path as well as the barrel.

### `MoneyView`

- The single way a money figure reaches the screen, in the viewer's currency that `CurrencyContext`
  carries from the document root: an inline, baseline-aligned, `tabular-nums` amount in the VIEWER's
  display currency plus, when the figure is an estimate, an always-visible `≈` opening the amount's
  own run, and when it was priced in another currency its origin — `≈£78.50 (€90.00 EUR)`;
- never a hover, since the hover is unavailable on touch and this is the fact that says whether the
  number is exact. An estimate states its rate (Decision #337, ruling M5 (f); FBP UI5): a figure
  converted on the server or in the browser, or a `MoneyAggregate` summed over several currencies
  (its `estimated` · `asOf` · `stale` · `excluded`, which the `minor` + `currency` shorthand carries
  through `marks`), adds a `MetaLine` note in the meta register and `tabular-nums`.
- At `hero` · `figure` · `key` the note takes a line of its own (the figure becomes a block of lines
  as wide as the wider one, each following the surrounding `text-align`):
  `At rates from 1 Aug 2026`, `At stale rates from 1 Aug 2026` once the rate is past the freshness
  window, then `Excludes JPY · KRW` as text, never a chip.
- At `body` · `micro` it is inline and says only what changes the reading: `stale rate`,
  `excludes JPY · KRW`. The spoken label says the same
  (`approximately £78.50, converted from €90.00 EUR at a rate of 0.872222 from 1 Aug 2026, now stale`),
  and says a `sign` as a word, because the visible run is hidden from assistive tech and a debit
  must never be heard as a credit (`minus £2,059.06`, `plus £5.00, exactly`);
- the currency sweep speaks a swept figure's sign the same way. `hideNote` drops the note where the
  surface states it once for a group with **MoneyNote**; the figure keeps its `≈`.
- `hideOrigin` drops the indicator only where the surface itself names the other currency in visible
  text: the checkout's payment step and Buy now print every figure single-currency, say
  `Charged in USD` under the Order Total and open the exact figure and the locked rate from a
  tap-accessible ⓘ (`FxBreakdown`, Decision #433).
- Resolves its currency through props → the request context → the host's ambient resolver → the
  shared `@preact/signals` store, so the SAME component is correct in a zero-JS server component and
  reactive inside a hydrated island.
- Its text has ONE source (Decision #338 P5 (e)): `formatMoney` and `currencyExponent` are
  `@projective/types/finance/format`'s own functions, which the store re-exports, and the spoken
  estimate is `spokenMoneyLabel` with its rate through `fxRateLabel` (up to 6 dp), both exported
  from `./display/money`, so the app's currency sweep speaks a swept figure exactly as `MoneyView`
  speaks a rendered one.
- The minor units (pence, cents) sit on the SAME baseline as the major run — never raised — sized by
  `--minor-size` and faded by `--minor-fade` (§A.3, both widening under high contrast) through the
  per-step `--money-minor-size` / `--money-minor-fade` hooks: `hero` caps its tail at 0.42em, and
  `body`/`micro` keep it at full size and full ink because a split there is noise.
- Motion touches `opacity` only — never a property that carries the value. `exact` (Decision #435)
  prints a CHARGE as given: never converted, never marked `≈`, no `data-money` (so the currency
  sweep leaves it alone) and spoken as `£78.07, exactly`;
- its `reference` (`MoneyReference` — the listed figure and the server's rate label) follows as a
  secondary `ui-money__reference` statement, `Listed at €90.00 EUR at 1 GBP = 1.17 EUR` — inline at
  `body`/`micro`, on its own line under the amount at `hero`/`figure`.

### `MoneyNote`

- `./display/money`, FBP UI5: a group's estimate stated once beneath the figures it qualifies, which
  render with `MoneyView hideNote` — the oldest rate's date, `stale` if any rate is, every currency
  left out, then `extra` facts such as each rate's statement, `1 USD = 0.7874 GBP`, printed only
  beside an estimate and left out while screen sharing because a rate is a figure;
- `values` are projected as `MoneyView` projects them (`useMoneyEstimate`), `estimate` adds one the
  surface holds, such as a checkout settlement's; renders nothing when nothing is an estimate or
  left out.

### `Card`

`elevated`/`filled`/`flat`, default **`filled`**; a **non-interactive** container — `raised` is a
transient hover/drag/focus response, never a resting state; all geometry from the §A.3 card rhythm
tokens, governed by §B.9.

### `StatusDot`

- Decision #701: an availability status as a dot that reads by hue AND shape, so the statuses stay
  apart under the colour-blindness overlays and in high contrast. Solid `--success` is available; a
  `--danger` disc crossed by a bar is busy;
- a half-filled `--warning` disc is tentative; a `--swatch-purple` ring around a dot is focus; a
  hollow `--text-secondary` ring is not working and away. `sm` (8px) sits beside text and `md`
  (12px) on a larger avatar.
- `cutout` rings it in `--sdot-cut` (default `transparent`), which a host laying it over a picture
  sets to its own region tone. With a `label` it is `role="img"`; without one it is `aria-hidden`,
  and the text beside it must say the status.

### `Avatar`

- Fallback chain `image` → `fallbackImage` → initials of `label` → `icon`; `fallbackImage` is a
  host's stand-in picture, painted as a CSS background layer OVER the initials — fetched only when
  shown, and a stand-in that fails to load leaves the initials visible;
- it covers both "no photo" and "photo failed to load". The app draws every PERSON through
  `UserAvatar` / `UserAvatarStack` (`apps/web/components/UserAvatar.tsx`, which fixes the stand-in
  to `DEFAULT_AVATAR_URL` and requires `label`) and passes `kindFallbackImage(kind)` where one
  surface draws people and entities alike, so a team paints `/avatars/team.png` and a business or
  enterprise `/avatars/business.png` (the person default is `/avatars/profile.png`);
- group chats keep their own stand-in — Decisions #127, #714; `decoding` and `intrinsicSize` pass
  through to the photo's `<img>` as `decoding` and `width`/`height` (a numeric `size` by default),
  and the shell header's avatar is `loading="eager"` `decoding="sync"` at its painted size, Decision #697.

### `AvatarStack`

The data-driven cascading roster with a `+N` overflow chip and one composed a11y label;
`fallbackImage` is forwarded to every face, never the `+N` chip; `total` names the group's real size
when `people` is only a sample — a server's first five faces of twelve — so the `+N` counts everyone
not drawn.

### `Badge`

+OverlayBadge.

### `Tag`

- A permitted container under §B.11.3, filled with a SOLID tonal step, never a translucent
  `--primary` wash, §B.11.6: `filled` is the role's own fill and `--on-<role>` ink; `subtle` is
  solid `--surface-2`;
- `outlined` keeps a role-coloured border on a transparent ground. `outlined` and `subtle` share the
  label ink `--tag-ink` = `color-mix(in srgb, var(--tag-accent) 60%, var(--on-surface))` — raw role
  ink measured 2.57:1 for the light semantic roles and 4.38:1 for `primary`, while the mix measures
  5.00:1 at worst across all 7 severities × 4 mode/contrast states — light `info` on
  `--surface-2`/`--surface-3`.

### `MetaLine`

- THE non-actionable metadata line, §B.11.2 — `items` as strings or
  `{ text, tabular?, title?, node? }` — `node` renders in place of `text` when a fact is phrasing
  content such as a pinned `MoneyView`, `text` staying its plain form — falsy entries dropped,
  joined by an `aria-hidden` middot `.ui-meta-line__sep`;
- Meta register in `--text-secondary`, `size` `sm` · `xs`, `as` `p` · `span` · `div`; no container,
  no border, no fill; renders nothing when every entry is falsy; the markup is the stylesheet-free
  `core/meta-line.tsx` so it is unit-tested.

### `PaymentCard`

- (+ **PaymentCardOption**, + `paymentCardArt`) — the CR80/ISO-7810 saved-card instrument, its
  1.586:1 face read from `--card-ratio-id1` (§A.3), with a real `preserve-3d` flip: three
  `aria-hidden` mask groups plus the REAL `last4`, and a back whose CVV box is `•••` **ornament**
  (never a value, never an `<input>`, no reveal affordance);
- art arrives as token expressions through `--pc-*` and geometry steps by `@container`.

### `Accordion`

- +AccordionTab; `variant="flush"` drops the tonal fill and inset for a disclosure inside a dialog
  or panel, Decision #388. Its header is a full-width ghost row: `--fld-h-sm` tall, `--radius-md`, a
  `--surface-2` hover, the chevron at the end, and a `scale()` press removed under both
  reduced-motion channels, so opening it never shifts the layout (Decision #701);
- `headingLevel` (default 3) sets each header's heading level and a tab's `headerId` names its
  header button, so a disclosure that is a page section keeps the page's outline and the id the page
  focuses, Decision #525.

### `SectionFold`

- One form section's header, shared by project setup and the listing workspace (Decision #779). A
  **required** section is always open: its title is an `<hN>` (`level` 2–4, default 2) in the
  section-header register, focusable (`tabindex="-1"`) for a section rail, with `intro` behind a "?".
  A **secondary** section (`collapsible`) folds behind the same title inside a full-width disclosure
  button with one chevron at the end (APG accordion: `aria-expanded`, `aria-controls`, the body a
  labelled `region`); its `intro` opens the body in the meta register. The two kinds differ by the
  chevron alone.
- `open` is bindable, so a page that jumps to a folded section opens it first, and a fold whose `id`
  the address names (`#id`, on load or `hashchange`) opens itself; on arrival, except a back or
  forward traversal, it also scrolls itself to the top of the view, straight away and again after
  `load`, because a client navigation that falls back to a full load reloads the address and a
  reload restores the old scroll position instead of following the `#id`. The body stays
  mounted and `inert` while folded and opens on a grid-rows transition, an instant jump under both
  reduced-motion channels. `status` draws a live line under the header (`gate` amber, or `note`).
  No box: sections separate by spacing (§3.6). `data-*` attributes pass to the section element.

### `useSnapCarousel`

+ **CarouselPager** (the ONE horizontal media carousel engine — the `/[handle]` hero showcase and
the `/view` listing stage both run on it, so drag, snap, keys and pager are identical on both
(§D.8.0). `useSnapCarousel({ count, track, root?, loop?, onChange? })` →
`{ active, index, moving, go, next, prev }` over a native `.ui-carousel-snap` scroll track —
`scroll-snap-type: x mandatory`, one `__slide` snap point each with `scroll-snap-stop: always`,
never a hand-rolled transform: touch and trackpad scroll natively; a mouse press that travels > 5px
pans it 1:1 with snapping off (`data-carousel-state="dragging"`), the click after it swallowed in
capture so letting go never opens a lightbox or toggles a video, and the release glides
(over-damped, elapsed-time, watchdog-landed) to the NEXT slide on a flick or the nearest otherwise
(`restSlide`), snapping back on only once it rests; a press on a slider, a form field or
`[data-carousel-nodrag]` is never a drag. ← / → step it while focus is anywhere in `root`,
reading-direction aware, skipping a key a control already handled or focus in a field / slider /
arrow-key widget, and moving focus on to the new slide when the key came from inside one. The active
index is a signal read from where the track comes to REST (`scrollend`, else 120ms still); `go()`
sets it at once and scrolls smoothly unless either reduced-motion channel or a hidden tab asks for a
jump; `moving` lets a host's autoplay hold under a finger. `CarouselPager` is the `‹ • • • ›` rail:
a labelled `role="group"` of buttons (not a tablist), `aria-current` on the active dot, which swells
into a pill; ≥ `--fld-hit` (24px) targets with the mark drawn by `::after`; chevrons with
`aria-label` + portal `Tooltip`, glyphs flipped under `dir="rtl"`, disabled through `atStart` /
`atEnd` only for a non-looping carousel; a polite visually hidden status (`live`, off for a host's
own autoplay); `placement="overlay"` centres it on the stage's bottom edge on scrim glass on a
`::before` underlay (§B.4.3 case 3) with Decision #101's measured inks (58% scrim, 72% dot); press
`scale()` only, every transition and transform dropped under both reduced-motion channels; renders
nothing under two slides. Pure rules `core/snap-carousel.ts` (unit-tested), sheet
`snap-carousel.css`).

### `ProgressiveImage`

- Every card thumbnail's and every `Avatar` photo's `<img>`: the picture, else its BlurHash preview,
  else a neutral fallback slot — a zero-JS server frame whose ground colour is read from the hash's
  DC term on the server and whose full decode is painted client-side by ONE per-page watcher
  (`watchProgressiveImages`, document-level `load`/`error` capture + a `MutationObserver`, never a
  `src` rewrite), with optional `srcset` / `sizes` handed straight to the `<img>` so a processed
  image's WebP tiers are chosen by the browser (`sizes` is dropped when there is no `srcset` to
  size), reached through the narrow `./display/image` sub-path;
- `Avatar` renders its photo through it so a broken photo degrades to the same
  `fallbackImage`-then-initials a photo-less avatar shows; the pure decoder is `./display/blurhash`.

### `Flag`

- Decision #156 — a circular national flag from an ISO 3166-1 code or `EU`, drawn inline from
  `flag-art.tsx` so it renders identically on every platform (regional-indicator emoji draw as two
  letters on Windows); `xs`–`xl` on the icon ramp;
- a hairline ring keeps a white field readable; a code without artwork falls back to its letters on
  a neutral disc; decorative unless given a `label`. The artwork carries the flags' own colours as
  CONTENT, like a brand mark, never through the token layer.

### `CurrencyLabel`

Decision #156 — the one way a currency is drawn: flag, then `[symbol] [code]` over the issuing
country in the meta register; `currencyHeadline` drops the symbol when it IS the code.

### `VerificationStampBadge`

- Decision #155 — the verification crest beside a name: `stamp` ∈ `id_verified` · `vault_verified` ·
  `corporate_verified` renders the `seal-check` · `shield-check` · `keystone-check` glyph filled,
  its check knocked out to the call site's `--icon-knockout`, inked `--primary` · `--tertiary` ·
  `--on-surface-variant` so SHAPE, not hue, tells the authorities apart;
- `none` renders nothing; `explained` (default) is a focusable crest with a portal `Tooltip` naming
  the claim and who checked it, `decorative` is `aria-hidden` for a crest repeated elsewhere on the
  surface;
- `celebrate` plays a one-shot `transform: scale()` stamp on `--spring-snappy`, none under either
  reduced-motion channel; call sites never re-ink it, and the app's owner-attribution wrapper is
  `VerifiedBadge` (`apps/web/features/explore/components/`), which takes the OWNER and resolves its
  crest through `ownerVerificationStamp` (Decision #227) — never a pill, §B.11.4.

### `TrustAdornments`

Decision #155 — earned trust signals as ONE Meta-register list: `--text-sm` · `--fw-normal` ·
`--text-secondary`, each an inline registry glyph + its claim, middot-separated by `aria-hidden`
siblings, every claim explained by a portal `Tooltip`; no fill, no badge row; the caller passes them
already ranked and capped — §B.11.2 / §B.11.4.

### `MediaSlotGrid`

- Island, Decision #693 — a fixed row of media slots for any host: `cells` holds an item or `null`
  per slot and slot 1 is the primary one; every cell is labelled under its card by a `MetaLine`
  bound to its index (`1 · {coverTitle}` · `2 · Video`), so the cover label stays on slot 1 while
  cards move under it;
- `layout="grid"` is three up (two below `--bp-md`, and one on a phone too narrow to seat the grip and
  three actions on a card), `layout="centered"` rows of three with the
  short last row centred, every card a third of the row; `ratio` 16:10 or 4:3.
- An empty slot is a `--surface-1` button with a 1px dashed `--hairline-strong-color` outline and a
  plus, calling `onAdd(index)`. Reorder is the Kanban drag on `@projective/ui/dnd`: the board's
  ghost (`DragOverlay`, `--elevation-high`, 1.02), the other cards shifting live into insert order
  (`moveCells`; gaps stay gaps) with a FLIP glide over `--dur-medium` on `--spring-standard`
  (`useFlipReorder`), and the slot it would land in drawn as a 1.5px dashed `--primary` placeholder
  on `--surface-2`;
- one droppable per slot, measured from offsets, so a shifting card never moves a target. The grip
  lifts on Space ⁄ Enter or a click; the arrows (RTL-mirrored), Home and End step in reading order;
  Space ⁄ Enter, or a click on another card, drops;
- Escape and Tab cancel; a lifted card is drawn at `--elevation-high` with a 2px `--primary` ring,
  focus returns to the moved grip and a live region announces each step. `canMove(from, to)` may
  refuse with a reason (a dashed `--danger` outline, announced).
- Desktop files dropped on a slot or on the grid reach `onFiles(files, index | null)`. The grip and
  the host's `renderActions` (`MediaSlotAction`: a 2rem `--surface` circle with a `Tooltip`) sit in
  the top corners on hover ⁄ focus, always on `(hover: none)`, and hide while a pointer drag shifts
  the cards;
- nothing glides or scales under either reduced-motion channel; pure model `core/media-slots.ts`.

### `ShowcaseGrid`

- Island, Decision #217(e) / catalogue §4.4, on `MediaSlotGrid` since Decision #693 — six 16:10
  slots, slot 1 the cover (`coverTitle`: `Thumbnail` on the profile, `Cover` on listings);
- filled slots carry Replace / Alt text / Remove as `MediaSlotAction`s, a video a play mark
  bottom-start and a rendition still being cut a status line, both over a `--scrim` `::before`
  underlay (no `backdrop-filter`);
- reorder MOVES one filled slot onto another (gaps stay gaps) by the shared Kanban drag; `onReorder`
  fires only for a `legalMove`, so a video onto slot 1 is refused with its reason; `onFiles` takes
  desktop drops;
- `.ui-showgrid--hero` spans the cover 2×2 from `--bp-lg`; pure model `core/showcase.ts` incl.
  `reorderedPositions` = the catalogue reorder payload; the app wires it to the File Picker through
  `features/files/components/showcase/ShowcaseSlots.tsx`.

### `Charts`

- `display/charts/`, Decision #217(m) — `AreaChart` (series as washed areas / lines on one shared
  y-axis, `invert` for a diverging series below zero, HTML ticks / gridlines / crosshair placed by
  the same ratios; since Decision #438 each area washes from its line to the baseline through a
  vertical `<linearGradient>` — stop opacity `--ui-chart-wash-1…4`, default the unitless
  `--chart-wash` token, the canvas tier painting the same wash — under a 2px
  `vector-effect: non-scaling-stroke` line drawn along the values only and only where the series
  moves (`edge`; a quiet run is left to the zero gridline), the focused bucket draws a
  `--hairline-strong` guide and a 10px `--surface` node ringed 2px in each series' ink, the x-axis
  prints up to five evenly spaced buckets with both ends kept (`xTickIndices`; the two minor ones
  drop in a frame under 26rem), `empty` draws a centred overlay over the still-drawn gridlines, zero
  baseline and date ticks when every value is zero (`seriesEmpty`; only the `0` y-label prints),
  `readout` places the live readout at the `foot` (default), the `head`, a floating `tooltip` at the
  crosshair (its content a `tooltip` render prop, else the bucket and every series) or nowhere,
  `legend={false}` drops the legend when the host's own toggles name the series, `yTicks` sets how
  many gridlines (the cash-flow chart draws at most three), each series takes a palette `tone` 1–4
  and an optional `dash` (a non-colour channel between two lines), and `onActiveChange` hands the
  focused bucket to a consumer printing its own), `CashFlowChart` (Decision #680 — the ONE money-in
  / money-out chart `/home` Analytics and `/wallet` draw: In is the washed teal area (18% → 0%), Out
  a solid coral line, Net a quiet dashed line, each a toggle button carrying its window total
  (`totals`, already-rendered `MoneyView`s so screen sharing masks them) with no separate legend;
  Net is off by default (`defaultSeries`); the period switch (`periods`, e.g. 7D · 1M · 3M · 1Y ·
  All) is links when each window is an address and in-place with `onPeriodChange`; a crosshair
  tooltip per bucket (`bucketName`), at most three hairline gridlines, `headerAction` and `filter`
  slots, `loading` dims the marks, `error` replaces the plot, and an all-zero window shows
  `emptyText` over the still-drawn baseline; minor units in, `MoneyView` out), `FunnelChart` (steps
  against the widest, each with share-of-first and drop-off as meta), `HeatmapGrid` (rows × columns
  on a five-step `color-mix(in oklch, var(--primary) var(--tint-*), var(--surface-1))` ramp, plus a
  `data-pattern` hatch of rising density under any `data-cvd` overlay), `Sparkline` (decorative
  inside a tile, the full contract standalone);
- `d3-scale` / `d3-shape` math only (`charts/geometry.ts`, moved from the wallet and generalised:
  `areaGeometry`, `funnelGeometry`, `heatSteps`, `sparkGeometry`, `timeAxis`, `chartTier`), no chart
  library;
- SVG at low density, escalating to native Canvas2D past an entity threshold or two measured
  over-budget updates (`useChartTier`), the canvas painting the same path strings through `Path2D`
  with colours resolved by the theme-bridge on a probe inside the figure, so a theme change
  recolours it;
- every chart is a `<figure role="group">` with a `<figcaption>`, a visually hidden data `<table>`
  (in a hidden wrapper, never on the table) and one focusable plot whose ←/→ move an `aria-live`
  readout; nothing tweens;
- colours via `--ui-chart-1…4` / `--ui-chart-accent` set on the chart or any ancestor.

### `StatTile`

/ **StatTileRow** (`ui-stat` / `ui-stats` — unboxed: tracked micro-label, the value at the display
register in `tabular-nums` — a count, a server-formatted string, or a `MoneyView` element, which
converts to the viewer's currency and takes the tile's weight and line box
(`.ui-stat__value .ui-money__amount`), its origin disclosure at the tile's meta size, so a money
tile reads at its neighbours' register (Teams C1's vault tile) — a signed delta as meta text with an
arrow glyph so direction never rides on hue, an optional decorative `Sparkline`, and an optional
`control` — one small control after the value on its row, such as the console Finance tile's bare
`CurrencySelect` (Decision #722), at the meta size and weight; one hairline per boundary, turning to
the block axis below `--bp-sm`; the single implementation the workspace console re-tunes through
`--ui-stat-*`).

### The editorial reading family

- (PUBLIC_ROUTES P0, Decision #273 — the shared reader under `/legal`, `/help`, `/changelog` and
  `/articles`; its AST, document core, anchors and TOC tree are `@projective/types/content`).
- Two doors: `./display/editorial` is the server-rendered half and imports no stylesheet and no
  `Icon`, so a unit test renders a whole document to a string; `./display/editorial-islands` holds
  the two islands and `EDITORIAL_ICONS`; the barrel re-exports both.
- All of it is styled by ONE aggregate, `display/styles/editorial.css` (imported by
  `apps/web/client.ts` and by both islands, because the server half's own CSS import would reach no
  page).
- Geometry follows the FRAME, not the viewport: `.ui-doc` is a named inline-size container
  (`ui-doc`) and every step is a container query on the breakpoint tokens' values.
- **DocumentLayout** (an `<article>` named by its title, reading column `minmax(0, var(--measure))`;
  one column below `--bp-lg` with the TOC as a disclosure (`--bp-md`–`--bp-lg`) or a bottom-sheet
  trigger (below `--bp-md`); TOC rail `--doc-rail-w` | column from `--bp-lg`; the meta `<aside>`
  rail on the far side from `--bp-xl`, after the body below it; each rail reserved by the grid the
  moment its slot is passed, so hydration shifts nothing; `--doc-chrome-h` feeds every sticky offset
  and heading scroll margin: outside the L-shell it is the package hook `--chrome-pinned-h`
  (`styles/index.css`, 0px; a host shell sets it — `.guest-shell` to its scrolled pill's
  `--site-header-pinned-h` — so the package names no app token), and inside `.ui-page-canvas__body`
  it is the frame's own block inset `--shell-frame-inset-block` (the top bar, plus a middle-nav
  header band when one is mounted, 0 under bare chrome); the container makes `.ui-doc` the
  containing block of `position: fixed` descendants and a stacking context, so anything inside a
  document that must pin to the viewport or float above the page portals out (`Portal` /
  `BodyPortal`); a surface varies the look only through a modifier on the frame (`class`) or the
  prose (`bodyClass`) declared in the shared sheet — `ui-doc--clauses` (one `--hairline` above each
  section after the first) and `ui-doc--article` (body at `--text-lg` from `--bp-lg` of frame, and a
  quotation set as a pull quote in the display register — sans, `--text-xl`, `--fw-light` so it
  never reads as a same-size section heading, `--tracking-tight`, balanced, still on the prose's one
  inline-start `--hairline`, its attribution in the meta register); a numbered document widens the
  TOC-side gap to `--space-8` so its hung clause numbers clear the rail; it renders NO `<main>` —
  the shell owns the one main landmark and its skip link).

### `DocumentHeader`

Eyebrow in the section-header register · `<h1>` at `--text-3xl` / `--fw-medium` /
`--tracking-tight`, fluid on `1rem + 3cqi` · the lead in `--font-reading` · one Meta-register facts
line, `tabular-nums`, `aria-hidden` middots between list items (each hung in the column gap before
its fact and clipped by the list where a fact starts a line, so a wrapped line never leads with one)
— each fact text or phrasing content, the list the flex row and each fact in-flow inline text
(`.ui-doc-header__meta-item { display: inline-block; position: relative }`, the containing block of
its hung separator; a flex fact dropped the space between a prefix and its `<time>`), a date as
**DocumentDate** (`Updated <time datetime="2026-10-17">17 October 2026</time>`, formatted in UTC),
empty facts skipped · a slot for a required disclosure.

### `DocumentBody`

Sections as un-named `<section>`s — no landmark per clause — each an `h2` AnchorHeading, an optional
summary line (label `tldrLabel`, default "In short") on one solid `--surface-1` step with no border,
then the ContentRenderer; `sectionSlots(section, i)` adds a class, content after the heading and
content after the body to any section; a numbered document's prose carries `ui-doc-body--numbered`.

### `Prose`

- `--font-reading` at `--text-base` / `--leading-relaxed`, capped at `--measure`; §B.4.1 asymmetric
  heading spacing; prose `h2`/`h3` at `--text-xl`/`--text-lg` `--fw-medium`, split by size;
- links keep the reading ink and spend `--primary` on the underline, readable in every mode; code
  blocks, inline code and keys on `--surface-2`, a quote on one inline-start `--hairline`, a
  callout's 2px rule in its tone hue, and under `data-contrast="high"` the callout's tone word takes
  the full `--on-surface` ink.

### `ContentRenderer`

- + **InlineContent** — the closed AST to semantic HTML: `p`, `h3`, nested `ul`/`ol` (an ordered
  list's `marker` — decimal · lower-alpha · lower-roman — is its `<ol type>`), a `blockquote`
  (attributed: a `<figure>` whose `<figcaption>` names the person outside the quoted words),
  `pre > code` keyboard-scrollable, `figure` + `img` with intrinsic `width`/`height` and lazy
  decoding, `callout` as `role="note"` that always prints its tone WORD beside the hue, `table` with
  `scope`d headers in a keyboard-scrollable wrapper that is a named `region` only when captioned,
  `dl` of `dt`/`dd` pairs;
- runs `<strong>` · `<em>` · `<code>` · `<kbd>` · `<a>`; a bare list's `h3` ids come from an
  optional shared `registry`, so a feed of bodies never repeats one; every string a text child — no
  `dangerouslySetInnerHTML`, no markdown parser.

### `AnchorHeading`

The heading's text is a real `<a href="#id">` to itself; the decorative link glyph appears on hover
/ `:focus-visible` and at rest on `(hover: none)`; optional clause number in `--font-mono` /
`--text-secondary` / `tabular-nums`, hung in the gutter from `--bp-md` of frame in a numbered
document.

### `TocNav`

/ **TocList** (one `<nav aria-label="On this page">` holding the rail list, a native `<details>`
disclosure — the no-JS fallback at every width — and the sheet trigger, the last two at one row
geometry; nested `<ol role="list">`, the current entry `aria-current="location"`, marked by
`--fw-medium` + a 2px `--primary` inline-start bar the hairline track reserves `transparent`, each
label stacked in one grid cell with an `aria-hidden` copy at `--fw-medium` so the heavier weight
never re-wraps it; a `TocEntry` with `href` is a cross-page link (a rail of documents), never spied,
`aria-current="page"` when `current`; clause numbers in `--font-mono`; Decision #273 flag (d)).

### `TableOfContents`

Island — scroll-spy by `IntersectionObserver` re-reading every heading's position on each callback,
so a long jump is still right; the current entry is kept scrolled into the rail, which is its own
scroll container from `--bp-lg`; the sheet is a bottom `Drawer`, choosing an entry closes it,
scrolls, writes the hash and hands focus to the heading's link through the Drawer's
`returnFocusRef`.

### `ReadingProgress`

Island — a zero-height sticky anchor at `--doc-chrome-h` with a 2px bar filled by
`transform: scaleX(var(--doc-progress))`, starting past the page canvas's `--frame-radius` corner
inside the L-shell, `role="progressbar"` + `aria-valuenow` / `aria-valuetext`, hidden and withdrawn
from the accessibility tree until measured and on a document that scrolls under half a viewport.

### `PrintStylesheet`

- (`editorial-print.css`, `@media print`: every element that neither contains, is, nor sits inside
  the `.ui-doc` is not printed — chrome removed structurally, no app class named — the TOC, progress
  and buttons hidden, body in `--font-reading` at the `--doc-print-body` token (11pt), external
  links print their URL, headings / tables / figures avoid page breaks, `Canvas`/`CanvasText` under
  a forced light scheme) and the glyph seam `EditorialGlyphContext` (the server half reads its
  decorative glyphs from context; `EDITORIAL_ICONS` supplies the registry set).
- Screen sharing mode (§B.14): **MoneyView** masks itself (tier A) — sign and symbol stay, the
  figure becomes the fixed `ui-obscure__mask` run, `data-money-minor` / origin / reference / `title`
  are omitted and the root carries `data-money-masked`, which both DOM sweeps skip;
- its body lives CSS-free in `core/money-view.tsx` so the masked SSR is unit-tested.
  **ProgressiveImage** takes `obscure`: `blur` (tier C on the `<img>` inside the clipping frame) or
  `ground` (dense surfaces — the BlurHash ground only, the image never requested).
- The **charts** take `sensitive` (default `true`): axis ticks, readouts, `aria-label`s and the
  hidden table paint the mask run (`useValuesHidden`).

## Implementation status: display

The remaining four taxonomies — **`display`, `feedback`, `overlay`, `utils`** — are now built to
PrimeNG feature-parity, all type-check / lint / format clean:

- **`display`** — the performance-first collections (**DataTable** with typed cell formatters,
  single / multiple selection with Shift ranges and Ctrl/Cmd toggles, 3-state single or multi-column
  sort, per-column filters, resize / reorder / show-hide columns persisted per surface (a resize
  handle moves only its own edge: behind a `fill` column the columns after the handle pay for the
  change, nearest first, so nothing before it shifts), priority
  hiding on a narrow container, row actions on a kebab and right-click, and fixed or measured row
  virtualization with infinite scroll (Decision #224); TreeTable; Tree with checkboxes/drag-drop/filter/context-menu; DataView
  list⇄grid; VirtualScroller; Scroller; **VirtualGrid** — a windowed, infinite-scroll GRID of
  stretch-to-fill or `fit="exact"` cells (Decision #223: an exact cell is the zoom width itself, so
  cards scale continuously; cells are keyed by item and placed by `transform`, so a column-count
  change glides each card FLIP-style on `--dur-medium`/`--ease-standard`, skipped under reduced
  motion, while the item at the top of the view stays anchored) built as a "1D-by-row window" over `useVirtualScroll` (measures its own
  inline width → derives columns → virtualizes ROWS; `rowHeight` may be a function of the computed
  cell width for a square/aspect grid; the File Explorer's card grid) all window rows through the
  package-level `hooks/useVirtualScroll` (fixed **or** measured sizes; **own-container OR window
  scroll**; infinite `onReachEnd`; and — additively, for bottom-up feeds like the channel chat —
  `startAtEnd`/`scrollToEnd` to open at the bottom, `onReachStart` to load older at the head, and
  stable `getItemKey` measurement keys so a head-prepend never corrupts the offset table). Plus
  OrgChart, Timeline, GMap (dumb embed wrapper — no keys), Carousel, Galleria, Image
  (zoom/rotate/fullscreen), **AudioVisualizer** — a token-driven voice/audio player (play/pause ·
  seekable rounded-bar waveform · elapsed clock · optional speed cycle) with a dual
  real-`<audio>`/simulated transport and a two-tone `--wave-played`/`--wave-rest` waveform a
  consumer can re-tint (the projects chat memo + attachment/review previews consume it),
  **VideoPlayer** — the one video surface: a `compact` corner pair (Play ⁄ Pause · Mute ⁄ Unmute)
  for a tile, or the `full` transport (play · mute + expanding volume · clock · seekable scrubber ·
  speed) for a hero or a canvas, revealed on hover ⁄ keyboard focus ⁄ tap over the picture and
  mirroring the `<video>` element's own events so a host may drive playback through `videoRef`
  (the profile hero's carousel, the Selected-work tile and the entity canvas's video preview consume
  it; its pure rules — reveal, slider arithmetic, the clock — are `core/video.ts` and unit-pinned),
  **ProgressiveImage** — the frame every card thumbnail and avatar photo renders through: the
  picture on top, its BlurHash beneath (average colour from the hash's DC term at SSR, so the first
  byte is already the right tone; the full 32px decode painted once by the page's watcher into a
  `--pimg-hash` custom property), and a fallback slot — a muted `image` glyph, or an avatar's own
  initials — shown only on an `error` frame with no hash. State is an attribute the watcher writes
  from `complete`/`naturalWidth` and the document-level `load`/`error` CAPTURE (those events do not
  bubble), so no image carries a listener, a re-sourced image reports again for free, and nothing
  ever rewrites a `src` — the one way a reload loop could start. Motion is `opacity` only, and a
  frame that was already complete when observed never fades. Its placeholder shape is the metadata
  SSOT's `ImagePlaceholder` (`{blurhash, color?}`), which the package mirrors structurally — and the
  content atoms (Card, Avatar/AvatarGroup, Badge/OverlayBadge, RatingStars — a zero-JS read-only
  star meter (a `compact` prop renders a single primary star + score for dense card bylines, in
  place of the full five-star meter), the display counterpart to the interactive `fields` Rating —
  Chip, Tag, List/ListItem, Accordion). **`Card` defaults to `filled`, not `elevated`** — the
  default was the most RESTRICTED variant, so every future consumer would have inherited a resting
  shadow it never asked for. Elevation means the surface is genuinely above its neighbours (it
  overlaps content, drags, or is lifted out of flow); `raised` is a hover/drag/focus response and
  never a resting state. All four card variants and every feature card family read the §A.3 card
  rhythm tokens; none declares its own padding, radius or media ratio.

  **`PaymentCard` — the saved-card instrument, and where its honesty line falls.** A CR80 / ISO-7810
  ID-1 face (a real **1.586:1**, not a rounded 1.6) with a genuine 3D flip (`preserve-3d` +
  `rotateY(180deg)` + `backface-visibility: hidden`), a drawn EMV chip and contactless mark, a
  magnetic stripe and a hatched signature panel. It does **not** supersede the app's wallet
  `PaymentCard`, which renders a `PaymentMethodView` that genuinely has no expiry and no holder name
  and is right to print neither; this one renders a **saved card**, where Stripe returns `brand`,
  `last4`, `exp_month`, `exp_year` and a billing name, and printing what is stored is reporting
  rather than fabrication. The line falls in exactly one place and is structural, not stylistic: the
  PAN zone is three (two on Amex, which prints 4-6-5) **`aria-hidden` mask groups** plus the REAL
  `last4`, and the reverse's security-code box is a `•••` **ornament** — `aria-hidden`, never an
  `<input>`, never a value, with no reveal affordance in the markup or the BEM inventory, and the
  back face's accessible name states outright that no code is held. Every field **degrades to
  absence**: a null `expMonth`/`expYear` renders no expiry block rather than `--/--`, a null
  `cardholderName` renders nothing, a null `last4` renders no PAN.

  Three mechanics are worth knowing before touching it. **The flip control lives OUTSIDE the
  flipper**, because a face goes `aria-hidden` + `inert` the moment it turns away and a control on
  one would leave the accessibility tree exactly when it is needed (it is also what stops a Tab
  landing on an off-screen face). **The picker cell is a sibling component, not a prop** —
  `PaymentCardOption` renders `role="radio"` + `aria-checked` around a `decorative` (fully
  `aria-hidden`) face, because a nested `<button>` inside a `role="radio"` button is invalid HTML
  and the separation makes that combination unreachable rather than merely discouraged; the consumer
  owns the `role="radiogroup"` wrapper and the roving `tabIndex`, and passes a refusal reason as
  `describedBy`. **Geometry is fluid in `cqi`, never viewport-driven**: the root is its own
  `inline-size` container, and padding, radius (`clamp(--radius-lg, 3.8cqi, --radius-xl)`, the real
  3.18 mm-on-85.6 mm corner), chip, contactless mark and every type size scale with the card from a
  240px picker to a 420px hero; one step below 190px turns it into a thumbnail (holder, expiry,
  scope, hint and wave drop; one mask group stays). A consumer sets only `--pc-max` — never the
  ratio or the radius (Decision #432). Art is passed in as token expressions (`resolveCardArt()`
  from `@projective/types/finance`) and applied through
  `--pc-gradient`/`--pc-chip`/`--pc-sheen`/`--pc-fg`; `paymentCardArt()` in `display/core` is a
  byte-identical mirror pinned by a parity test, so the package stays importable with no SSOT.
  There is no network logo artwork anywhere in it — a network is named by its wordmark (`VISA`,
  `MASTERCARD`, `AMEX`), because there is no asset origin under the CSP and reproducing a trademark
  is a licensing claim a design system must not make for its consumers. Both non-colour states
  carry a glyph and a word as well as a tone (default: tick + "Default"; expired: warning mark +
  "Expired" + a grayscale face + a darkening veil + a hatch), and the holographic foil holds full
  opacity under reduced motion because its PRESENCE encodes "spends an entity's money" — only its
  drift stops.

  **The tactile face (Decision #432).** Every face is a deep three-stop ramp in its network's accent
  (`--primary` · `--secondary` · `--tertiary`, or a graphite `--scrim`/`--on-scrim` plate for an
  unknown network), built with relative colour — `oklch(from var(--accent) L min(c, 0.13) h)` — so
  the token keeps its hue and chroma while OKLCH lightness is pinned at ≤ 0.46. That makes the
  instrument identical in light and dark mode (as a physical card is), and lets every face print in
  `--on-scrim` ink at ≥ 4.5:1 in both; the `--on-primary`/`--primary` pair (3.57:1 in dark) is never
  ink. Over the ramp sit a 4–6% arch guilloché (`--pc-pattern`, two families of concentric arcs
  rising from below the bottom edge), a resting diagonal sheen that drifts on fine-pointer hover, and
  a specular bevel (`--pc-bevel`: a top highlight and a 12% inner edge) over `--elevation-medium`. The
  EMV chip is a brushed metal plate at **1.32:1** with 1px non-scaling contact traces, on one axis
  with the contactless arcs. A browser without relative colour falls back to a solid
  `--primary`/`--scrim` mix that clears the same floor. **High contrast** drops the pattern, sheen,
  foil and glare, darkens the face under a `--scrim` layer and prints every label at full ink;
  **both** motion channels (`prefers-reduced-motion` and `data-motion="reduced"`) remove the 3D
  rotation outright — the faces swap by `visibility` — and stop the sheen and foil drift. Selection
  in `PaymentCardOption` is a 2px `--primary` outline on the face itself (so it follows the fluid
  radius) plus the drawn tick; a disabled option grays the face rather than fading its opacity, which
  would wash white ink out over a light page.

  **`variant="wallet"` — the platform's balance plate.** The same object, printing no number at all:
  the `PROJECTIVE` wordmark (`art.networkLabel`) and the account's scope (`scopeLabel`, the
  `walletScopeNoun()` vocabulary `/wallet` already uses — "Personal wallet", "Team vault", "Business
  vault", "Enterprise vault") on the top row, the chip, then the holder and the ISO currency on the
  bottom row. An entity's wallet carries the foil. It has no reverse and is never flippable: a back
  face with a stripe and a security box would claim a physical card the wallet is not. `PROJECTIVE`
  is never printed on a saved card — the platform did not issue it. Every figure (the PAN, `last4`,
  the expiry, the currency) is `direction: ltr; unicode-bidi: isolate` in tabular digits; the holder
  name is `unicode-bidi: plaintext`, so an Arabic or Hebrew name keeps its own direction and its
  ellipsis lands at the right end.

## `overlay/MoneyFlowPopover` — an app-specific debugger inside a portable package

The money-flow
debugger is a floating, glassmorphic developer window that shows the active scope, each bound
wallet's Available / Escrow-held / Pending / Projected-payout meter, controls to override a balance
and to drive a purchase → lock escrow → fast-track release → disburse simulation, a before/after
preview of the inspected seller wallet, and the ordered flow trace that simulation produced. It
**composes** `DraggablePopover` rather than forking it, so drag, resize, keyboard move/resize, the
`BodyPortal` mount, the bounded z-stack and `role="dialog"` + `aria-modal="false"` are inherited
unchanged and the page beneath stays fully interactive — which is the point of the tool.

Three decisions in it are contract, not preference:

1. **Portability is resolved by control, not by exception.** `packages/ui` may not reach for app
   code, `@projective/types` or an API route. So the component is **fully controlled and
   data-driven**: it declares its own structural shapes (`FlowWallet`, `FlowLeg`, `FlowScope`,
   `FlowBalances`, `FlowSimulateRequest`, `FlowSetBalanceRequest`), performs **no fetch and no money
   arithmetic**, and emits intent through `onSimulate` / `onSetBalance` / `onSelectWallet` /
   `onScopeChange` / `onResetTrace`. The app wires those to `/api/…` and the fat service does every
   calculation. Money arrives as a `FlowMoney` — the SERVER's pre-formatted `display` string plus
   the minor units, which are used **only** for rail geometry and to state a before/after
   _direction_, never to produce a figure.
2. **The meter never lies under a frozen clock.** Segment widths are set from the value
   (`flex-basis: var(--mf-seg)`, written by the island) and **no property that encodes a datum
   carries a transition** — the failure this rule exists to prevent has already shipped once, a
   meter that animated `flex-grow` with a `backwards` fill and drew every share at zero width in a
   backgrounded tab, on a surface about money. Motion is confined to `opacity`/`transform`. There is
   also **no minimum segment width**: a sliver renders as a sliver with an overhanging achromatic
   pip, because a floor draws a share that does not exist. The rail is `aria-hidden` and decorative;
   the legend carries every fact in four redundant channels — shape mark, label, server-rendered
   figure and printed proportion. **Projected payout is a marker, not a fourth slice**: it is a
   forecast, and summing a forecast into a 100% capital bar would state something untrue.
3. **Glass rides a `::before` underlay**, never the panel, so the window does not become the
   containing block for its own `position: fixed` descendants (§B.10 / the glass-blur fixed-overlay
   trap). Its body text uses `--on-surface` and `--on-surface-variant` only — the veil scale carries
   the variant tone at 4.5:1 by construction, and **secondary text does not go on glass**.
