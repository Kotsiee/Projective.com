# Calendar components

The `calendar` sub-path of `@projective/ui`, including the availability scheduler (§C.1).

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## `@projective/ui/calendar`

Also here, with no contract beyond their types: `AvailabilityPanel` · `NowIndicator` ·
`OverlayScrollbar`.

### `Calendar`

- Island — `loaded` names the span the host's events were read over, and while the period on screen
  is not wholly inside it the view lays a solid `--surface-1` "Not loaded" `role="status"` over
  itself instead of drawing unread time as free (`core/coverage.ts` `viewSpan` / `spanLoaded`,
  S-29), pointer-transparent so the grid still scrolls back into what is loaded;
- `CalendarEvent.fixed` marks an entry whose move the host cannot keep, so a drag on it stays a
  click in Week and on the Timeline, exactly as with no `onMoveEvent`;
- a `CalendarEvent.availabilityBehavior: "passive"` card is a hatched ghost on the masked card's
  quiet wash, in the canvas and the DOM alike, from `--hatch-color` and `--cal-passive-stripe` /
  `--cal-passive-pitch`, Decision #389;
- `CalendarEvent.ghost` draws an answer still owed the same way until hovering brings it up solid,
  and `leaving` fades a card out for its host to remove, Decision #390;
- `hideHeader`/`hideSidePanel` for a host that owns those regions itself, TRACKED `view`/`focus` +
  `onViewChange`/`onFocusChange` so an external switch and trail can drive it, a `headerActions`
  slot, a host-owned `spotlight` signal the Week grid centres and the timed grids ring (Decision #328),
  a host-owned `present` signal whose every new value centres the live now-line in the Day and Week
  grids — a "Go to now" outside the engine;
- a grid mounted after a request keeps its own opening position, which already centres now when
  today is in view (Decision #377); a composer the host RE-OPENS through `compose` (a minimised full
  surface, Decision #378) scrolls its dashed draft to the centre of the Day and Week grids once,
  smoothly, before anchoring to it, `directOpen` to send a single-card click straight to
  `onOpenEvent` instead of the summary popover, `snapZoom` (default on, Decision #361) for whether a
  released Ctrl+wheel settles on a mark, and a `renderSource` callback the consumer supplies its own
  provider marks through, and `onContextTarget` — what a right-click or the ContextMenu key on the
  Day, Week or Month grid landed on, a single entry or the empty slot snapped to the create step (a
  whole day in Month), reported before the event bubbles so the host's own `ActionMenu` `surface`
  builds its rows from it;
- the engine draws no menu and never cancels the event for it, and an `EventBlock` carries
  `data-event-id` for the DOM grids, Decision #380; `onEventDoubleClick` — a double-click on a
  single entry in Day, Week, Month or the Timeline, reported after the engine closes the popover its
  first click opened, while a folded cluster card names no one entry and does not report;
- and an open summary or stack popover follows its entries as `events` changes, re-pointed at the
  same id's new object so a recolour or a behaviour change shows in it at once, and closed when one
  leaves, Decision #441.

### `CalendarHeader`

Period trail · nav · search · filter toggle · the consumer's `actions` slot · the `CalendarZoom`
view control.

### `CalendarZoom`

- The calendar's ONE view control, Decisions #326 / #328 — a RULER read from Day at the inline start
  through Week · Month on the calendar axis and on through Quarter · Year on the timeline, one named
  zone per stop with a major tick at every boundary and `RULER_TICKS_PER_STOP` minor mini-stops
  inside;
- the engine tracks a held pointer exactly — nothing snaps under a moving hand — and on release the
  value settles on the nearest mini-stop inside the stop it was let go in (a release never switches
  the view), the grid springing there while the marker rides the engine's published frames (it has
  no transition of its own, which made it trail a live zoom);
- `snap={false}` (the reader's "Snap zoom to intervals" off, Decision #361) leaves a release where
  it is; the keys step tick to tick either way; a `role="slider"` with arrows · Page · Home · End
  and the active stop spoken as `aria-valuetext`;
- mirrored in RTL by logical insets alone; and a tier-5 ghost `aria-pressed` Calendar ⟷ Timeline
  toggle; the pure model `core/zoom.ts` — `calendarZoomFor`/`calendarStateAt`,
  `timelineZoomFor`/`timelinePxPerDayAt`, the timeline edges pinned to the Gantt header's own tier
  changes — so a drag across a mark is exactly the view change Ctrl+wheel makes there;
- the island takes host-owned `zoom`/`timelineZoom` signals for a host that mounts the control in
  its own band.

### `MiniMonth`

One `.cal-mini__week` row per week carrying a continuous band — the ACTIVE week at rest, the week
the main view shows in Week view and otherwise today's, and any week on `:hover`; today the single
solid `--primary` mark, the Day-view focus day an opaque `--tint-heavy` mix; the same lattice as the
fields DatePicker.

### `TimeGrid`

- Infinite Week; a press on a card is a CLICK until the pointer travels `DRAG_THRESHOLD` (4px) on
  either axis, and nothing a drag draws — the receding cards, the active card, the ghost, the
  grabbing cursor — appears before that (`pressAsDrag`), Decision #442;
- a card taller than the view keeps its title, time and identity rows riding one card-pad below the
  grid's top edge until they meet its bottom pad, the canvas's `position: sticky` (`stickyLadderTop`
  over `ladderHeight`), Decision #442.

### `DayTimeline`

Infinite Day; its cards' row stack is `position: sticky` one card-pad below the scroller's top, over
a card clip of `overflow: clip` because `hidden` would make each card its own scroller, Decision #442.

### `MonthGrid`

- One continuous column of weeks — vertical, snapping to a row boundary on the package spring, 6
  weeks by default and up to 10 zoomed out with rows sized by container units, the focal month (most
  days on screen) unmuted and reported as the focus, Ctrl+wheel anchored on the row under the cursor
  and handing the hovered day to the engine past six weeks;
- an empty cell click or a drag across days — a long press then a drag on touch — opens the
  composer, `C` on a focused day number; `core/month-window.ts`.

### `TimelineView`

- The fourth view mode, `CalendarViewMode` `timeline`: a pure MAPPING of the calendar's events onto
  the Gantt engine's lanes, one per event kind, and of its gestures back onto the same `onOpenEvent`
  / `onQuickCreate` / `onExpandCreate` / `onMoveEvent` / `renderEventActions`;
- read-only without `canCreate` or `onMoveEvent`, a masked or `fixed` bar never movable; its scale
  is the `timelineZoom` px-per-day signal a host may own, and its stops are
  `year · quarter · month · week · day` — Timeline section below.

### `EventBlock`

+ the stacked `sources` provenance marks.

### `GridCanvas`

- + **GridProbe** (the canvas layer, at two depths. `bandAccents` (swatch token names) probes a
  working-hours band for each rule colour: a `--tint` wash and a solid 2px leading edge of the
  swatch, picked by `GridRegion.accent`; the default band's edge is solid `--primary` (Decision #698).
  A filled chip's ink passes through `ensureReadable` (≥ 4.5:1). The Day `DayTimeline` stays HYBRID
  — the canvas paints its lattice, its events stay HTML cards. The Week `TimeGrid` is a PURE
  immediate-mode canvas: `.cal-tg__viewport` holds one `aria-hidden` `<canvas>` and NOTHING else,
  and the hour scale, day columns, working-hours bands, blackout hatch, every event card, the
  current-time rule, the drag preview, the period markers, the depth gauge and the return-to-present
  pill are all pixels from ONE ordered pass over one `GridScene`. There is no scroll container —
  `useCanvasViewport` owns the offset as a signal and re-implements what the native scroller was
  quietly providing (the three wheel `deltaMode` units, Arrow/Page/Home/End, clamping, and `reveal`
  in place of `scrollIntoView`) — and every gesture is resolved by mapping a pointer into scene
  coordinates and asking `hitTest` what is there. Because a canvas is opaque to assistive technology
  and to the keyboard, the viewport ships with a PARALLEL ACCESSIBLE LAYER as its SIBLING, which is
  the merge gate rather than a nicety: the same events as real focusable controls carrying the same
  names and firing the same handlers, a Return-to-now and a keyboard create ahead of the list (a
  control reached after twenty cards is a control lost), scroll-into-view when focus lands
  off-screen AND a hold on the focused card's block so paging cannot unmount the element under
  focus, and an `aria-live` region naming the visible range — quantised to the hour, so it speaks
  once per hour crossed rather than once per pixel. Its controls are visually hidden, so none of
  them can show a focus ring of its own: the canvas paints one for each — the focused card, the
  pill, and the whole viewport for the scroll region — TWO-TONE (halo inside, ink outside), because
  one tone cannot clear 3:1 against both an accent-tinted card fill and the grid, and a canvas ring
  cannot be fixed later by a cascade. There is no scroll container for a browser to pan, so the
  viewport declares `touch-action: pinch-zoom` and owns the one-finger drag: a finger SCROLLS, a tap
  activates, and pinch stays with the browser so page zoom survives. Where the host can create
  (`canCreate`), a finger RESTING on empty time for `LONG_PRESS_MS` (450ms) without moving cancels
  the pan (`CanvasViewport.cancelPan`) and starts the same drag-to-create the mouse starts on press
  (`beginCreate`) — the one way a touch says "draw" before it moves; drag-to-move stays
  pointer-only. A drag leaves the dashed draft and its composer only for a host with `onQuickCreate`
  or `onExpandCreate`; one with neither is only told the range through `onSelectRange` (Decision #376).
  The Week grid's keyboard "Create an event at the top of the visible range" and a touch tap on
  empty grid open that same half-hour draft and composer wherever the host composes, and only tell
  `onSelectRange` otherwise; with neither, the keyboard control is not drawn (S-28). On a canvas
  card the `sources` channel becomes a COUNT — one neutral dot each, "on N calendars" in the
  accessible name — since a consumer-supplied brand VNode cannot be painted; a masked card carries
  neither. A canvas cannot read a custom property, so every colour, width, radius, font and box is
  still authored in `calendar.css` against `var(--*)` on a hidden swatch subtree and read back
  RESOLVED — which is what makes `color-mix()`, the generated palette and the a11y overlays reach a
  canvas at all, `data-font` included now that the canvas draws type — re-resolved on any root theme
  write and on any change to the ACCENT SET, which is a property of the data rather than of the
  theme; the swatches opt out of the global crossfade so a read is always the final value and never
  the one a frozen animation clock is passing through. WHAT THE PIXELS COST: canvas text has no
  find-in-page, no selection and no native text cursor, which is why the hour LABELS stayed DOM
  while the backdrop was hybrid and why the accessible layer is not optional now that they are not)
  (+ hooks `useCalendarViewport`, `useCanvasViewport`, `useNowTick`, `useOverlayScrollbar`,
  `useGridCanvas`; the pure `paintGrid`/`paintScene`/`toCanvasColor` and the pure scene geometry
  `buildSceneEvents`/`hitTest`/`eventRect`/`gaugeGeometry`/`eventAccessibleName`, all unit-tested
  with no DOM — once a card is pixels, only arithmetic can tell a click from a miss; the PLACEMENT
  engine `packDayEvents`, which since 2026-08-22 answers a resting day and an EXPANDED cluster
  differently and deliberately. AT REST every overlap cluster collapses to ONE merged card carrying
  a `+N` chip, whatever the relationship between its members — the previous behaviour gave three
  different answers to "these two overlap" (a contained pair nested, a plain straddle folded, a
  demoted nest split), which is two too many for a reader to hold. PRESSING that card, or its chip,
  expands the cluster AND opens its list popover in one move: the expansion is DERIVED from the open
  popover rather than held beside it, so a click outside, an Escape and a committed pick all
  collapse it for free and the two facts cannot come apart. An expanded cluster is laid out FLAT —
  every member a root, in lanes — and each member is drawn `bare`: its fill and its shape, and no
  text at all. That is a measurement rather than a preference: `NEST_INSET_FRAC` leaves a container
  visible as two 6% strips, about 7px in a real column, which is not something a reader can identify
  or point at once the text is gone; and N titles clipped to three characters each is noise where
  the reader is trying to read a SHAPE. The names live in the list beside the grid, at a full line
  each, and hovering one there rings its block (`highlighted`) while every other card recedes
  (`recede`, resolved from `--cal-dim-drag`/`--cal-dim-focus` so the DOM Day card and the Week
  canvas step back by ONE number). `bare` is presentation only — the card keeps its rect, its hit
  target and its whole accessible name. The containment engine is preserved behind
  `PackOptions.merge: false`, which restores the pre-2026-08-22 resting layout wholesale; no app
  surface passes it today. A zero-duration event (`end === start`) is a DEADLINE and survives layout
  as an INSTANT — admitted rather than filtered out, given no synthetic duration, and drawn as a pin
  (rule + kind chip + timestamp pill) rather than as a box, because a deadline drawn as a plausible
  twelve-minute meeting is worse than one drawn as nothing; the total `dayWindow`; the lever physics
  `core/chrome.ts`
  (`leverTravel`/`leverDeflection`/`leverSpeed`/`leverScrollDelta`/`leverBall`/`handleLength`, plus
  the free-pointer `joystickVelocity` that the Gantt fly mode and `edgeHoldVelocity` keep) — the
  scroll handle is a RATE control, not a position mapping: pressing it morphs the pill into a
  circular joystick ball whose press point is the NEUTRAL origin; the ball then follows the pointer
  along the WHOLE track, clamped so its box never leaves it, and its deflection
  `d = (Y − Y₀) / (Y_end − Y₀)` ∈ [−1, 1] (each side normalised against its own reach,
  ±`LEVER_DEAD_ZONE_PX` 4px dead zone) scrolls LINEARLY at `d × LEVER_MAX_SCROLL_SPEED` periods per
  second (1 — a day per second in Day, a week in Week), integrated over real elapsed time in a rAF
  loop so 60/120/144 Hz travel alike; a ball held at either end keeps scrolling, which is what lets
  the gesture outlast a finite track on an axis that is effectively infinite, and release slides the
  ball home into the pill on the morph spring (Decision #365); and the handle's LENGTH encodes the
  share of one PERIOD visible at the live zoom rather than a proportional thumb of a nineteen-year
  axis (a hair nobody can grab). `EventPopoverLayer` is the HTML popover layer floating OVER the
  canvas — `BodyPortal`'d so it escapes the canvas viewport, the lane's `overflow: clip` and any
  glass ancestor's `backdrop-filter` re-base, positioned by `useFloating`'s collision model, with a
  single-event view, a two-step stack list → detail flow whose rows publish a `highlight` channel
  back to the grid (the panel is body-portalled, so travelling into it fires the viewport's own
  `pointerleave` — one hover channel would collapse the highlight on the very card the row stands
  for), and a quick-create composer that leaves a live DRAFT block on the grid: dashed, grabbable,
  draggable and resizable from either edge while the composer tracks its timestamps, with Enter
  committing on defaults, Escape cancelling and removing it, and `onExpandCreate`/`compose` carrying
  every entered field to a host's full surface and back again. The draft is painted pixels rather
  than an element, so overlay containment cannot see it — the grid raises a `pointerGuard` for the
  duration of a press that lands on it, from a document capture listener registered ahead of
  `useDismiss`'s, or the panel would close under the finger about to drag it. While ANY popover is
  open a press on empty grid only dismisses (§2 of the redesign): the create gesture is suppressed
  for that press, because "get this out of my way" must not produce another thing in the way; a
  canvas rect is not a DOM element, so the anchor is a zero-size portalled proxy and ownership is
  tethered by a second inline one (`overlay-registry` derives parentage from where a TRIGGER sits,
  not from where a panel renders). Zoom is CURSOR-ANCHORED — `zoomAnchor(viewportY)` pins the
  timestamp under the pointer and `zoomTo` interpolates through it, re-solving the offset in closed
  form on every frame so the fixed point holds for the whole journey. A Ctrl+wheel / trackpad pinch
  is LIVE while it fires and never snaps mid-gesture (Decision #361): each event's own delta is the
  scale (`wheelZoomFactor` — proportional, capped at one `ZOOM_STEP` notch); a pinch's sub-notch
  deltas are written straight through so the canvas re-solves on the same frame (never
  CSS-stretched), and a whole mouse notch eases there on `SPRING_SNAPPY`. The release is inferred
  conservatively — Ctrl / Cmd up, then 400ms with no wheel and no pointer movement past 4px, any of
  which restarts the wait — and only then springs to `snapPph`'s NEAREST quarter-stop mark, anchored
  on the pointer where it rests, unless `snapZoom` is off; timezone-explicit `calendarTime` matrix
  utils; `CALENDAR_KIND_LABEL`/`calendarKindLabel` — the ONE plain-language name per event kind,
  owned here because `packages/ui` may not read the Zod SSOT, so a map owned there could never reach
  the engine's own filter chips: every surface that names a kind reads this one, and a masked block
  still names none of it);
- **AvailabilityScheduler** (compound, plan §5.4 of `flows/catalogue.md` — `Root` ·
  `PresetBar` · `Toolbar` · `WeekCanvas` · `MonthPreview` · `RuleList` · `RuleEditor` · `Issues` ·
  `ShortcutSheet` · `Studio` (three resizable panes on `Splitter`, the right one only while a rule
  is open) · `Library` (templates with a muted who-follows-it line) · `Details` · `Calendar` (the
  scheduler on the shared Calendar engine, Week first, zoomable Day ↔ Month; `bar={false}` drops its
  built-in bar for a host that draws period, undo, redo and zoom in its own chrome and passes
  host-owned `focus` (`0` reads as the moment the view mounted) · `view` · `zoom` signals and
  `present`, Decision #377; its one layer paints SOLID accents declared on `.ui-avsched` — working
  hours `--cal-ev-hours` = `--surface-3` · `--on-surface`, or the `--swatch-*` its rules share
  (Decision #408) — never the open-slot `--info` wash, Decision #376; `slotMarks`, a host-owned
  `ReadonlySignal` of `CalendarSlotMark`s, draws "Preview bookable slots" over Day and Week,
  Decision #702); engine INJECTED as `SchedulerEngine`, block `ui-avsched`; `Root` takes an injected
  `store` (`createSchedulerStore`) so several Roots in separate islands edit one history, and
  `satellite` Roots render no shortcut sheet and no live region so the primary's speak once;
  availability is one layer (Decision #408), so there is no layer list or toggle, and a host passes
  `pricing` to draw the rule editor's call price; `rruleHelpHref` links the RRULE field's
  `HintPopover` to the help centre. A span is titled by the label its rules share (else "Working
  hours") and carries the one call price they agree on ("Free", "£8.00") as
  `CalendarEvent.timeNote`. The editor's head (title, live sentence, close) is sticky over the form,
  its fill taken from `--avsched-head-bg` (default `--surface-1`). A time range splits around a
  1-hour break, and a span drawn where no weekly rule covers the day mints a rule that opens in the
  editor (Decision #698); see "AvailabilityScheduler additions" below, Decision #329).
- A card's identity row is its faces (`attendeeFaces`; the app passes them only when someone else is
  on the entry, never the viewer). Its meeting mark (`CalendarEvent.meetingMark`
  `{ label, imageUrl? }`: the consumer's `data:` SVG artwork, else the engine's
  `CALENDAR_MEETING_PATH` video glyph) sits on a line of its own under the time, on a white disc the
  size of a face: `--cal-mark-ground`, the glyph in `--on-cal-mark-ground`, declared once in
  `calendar/styles/shell.css` for every mode because provider artwork is drawn for a white ground.
- It is the same on the canvas (a ladder rung after the time) and the DOM card
  (`.cal-event__meetingrow`), and "meeting on <label>" is in its accessible name. The canvas no
  longer draws a blank dot per synced calendar, which read as an empty face;
- "on N calendars" stays spoken. A `sync` entry names itself a Meeting only while it has a mark
  (`calendarKindName`) (Decision #700) Accessibility: the engine's JS motion (`prefersJumpToFinal`,
  `scrollBehaviorFor`) honours the in-app Reduce motion switch (`:root[data-motion="reduced"]`) as
  well as the OS query, and the canvas repaints on `prefers-contrast` and `forced-colors` changes,
  sampling CSS system colours under `forced-colors: active`.

## The calendar engine

Calendar additions (root CLAUDE.md §8 Decision #37): one NEW sub-path **`@projective/ui/calendar`**
— a high-performance, generic, **controlled** Calendar & Schedule engine (Google-Calendar /
Monday.com inspired), portable + **zod-free** (a consumer maps its own domain data into the
presentational `CalendarEvent`/`CalendarAvailability` shapes and reacts to the selection/open
callbacks, so the ONE engine serves the project/channel calendar, `@handle` availability, and
session schedules). The `Calendar` island lays out a two-panel shell: a narrow left panel
(`MiniMonth` mini-map — each week is one row whose continuous `--tint` band lights the active week
and the hovered one, today is the single solid `--primary` mark, clicking jumps the main view —
over an `AvailabilityPanel` of working hours · timezone live clock · blackout dates) and a main
viewport (`CalendarHeader` view-switch + nav + search + a consumer-owned `actions` slot, over the
`MonthGrid`, the Week `TimeGrid`, or the infinite Day `DayTimeline`). Both panels are optional —
`hideSidePanel` and `hideHeader` let a host that has already given those duties a home of its own (a
surface built on the shell's region contract, Part D) mount the grid alone and drive it through the
tracked `view`/`focus` props, hearing back through `onViewChange`/`onFocusChange`. The header
previously carried a fixed row of external-calendar STATUS CHIPS painted from a hardcoded
five-provider list; they are gone, and the slot replaced them, because the package had no business
holding a connector vocabulary and the chips could not be pressed. An event's PROVENANCE is now
`CalendarEvent.sources` — every calendar an occurrence is on — drawn as a stack of overlapped
circular marks the consumer renders through `renderSource`, so the engine still carries no brand
artwork (§B.7 quarantines a brand mark out of the icon registry: it cannot be re-weighted or
recoloured without ceasing to be the mark). `useCalendarViewport` owns the time-grid engine:
**virtualized** hour cells, an initial scroll centred on the time-scale (now when today is in view,
else noon — symmetric room across both midnights via a ±3h overscroll pad), **Ctrl+wheel zoom** that
scales `--cal`-px-per-hour in place AND transitions Day↔Week↔Month across thresholds, middle-mouse /
Ctrl-drag 2D **panning** (handlers `preventDefault` so no native autoscroll/page-zoom), and a
return-to-present pill, plus an immediate scroll-signal `sync` after any programmatic scroll (so a
hidden/deferred `scroll` event never leaves a day-timeline virtualizing the wrong window). Every
navigation jump goes through `scrollToFocus`/`scrollToNow` rather than a hand-rolled `scrollTo`, and
their behaviour comes from `scrollBehaviorFor()`: on this surface the scroll offset is not
decoration but WHICH PERIOD the grid renders, so a smooth scroll — a frame-driven animation CSS
cannot neutralise — degrades to an instant jump under `prefers-reduced-motion` (the §B.5
jump-to-final rule, which a JS `scrollTo` has to honour itself) and in a hidden/background document,
where the animation clock is paused and the header would otherwise advance to a period the grid
never travelled to. The timed views replace the global native-styled scrollbar with
`OverlayScrollbar`/`useOverlayScrollbar` (`.cal-tg__scroll` opts out at class specificity, which
also closes the header/column misalignment the reserved native gutter caused): a self-hiding overlay
DEPTH gauge whose handle is longest at the shallow end and shrinks toward a 24px floor as you go
deeper, touching the leading end at the top of the range and the trailing end at the bottom —
because a proportional thumb on an effectively infinite axis is a hair that means nothing. The
handle's length FREEZES on pointer-down and stays frozen until the pointer has both released and
left it, so it never resizes under a stationary cursor. Position and length are written directly
from measurements and only `opacity`/`background-color` transition, because a frozen animation clock
(a hidden or background tab) must never be able to strand a value the reader is meant to trust.
Wheel and the container's middle-click/Ctrl-drag pan pass through the overlay unchanged. The live
current-time line is its own leaf (`NowIndicator`) reading the clock signal directly, and
`useNowTick` runs at a 60s cadence with everything upstream consuming a day-granular `computed`
instead — so a tick moves the indicator and nothing else (measured: 3 DOM mutations across the whole
calendar subtree for one tick, none of them in the event tree). **Both** timed views are genuinely
INFINITE, virtualized continuous timelines: the **Day** `DayTimeline` stacks days on a ~4-year
elapsed-time axis, and the **Week** `TimeGrid` stacks WEEKS — seven days are columns, so one week is
exactly 24 hours of vertical axis and scrolling past 24:00 flows into the next week's 00:00,
endlessly (~19 years each way). Only the blocks/days intersecting the viewport render, DST-correct
via zoned day arithmetic; inline period markers label each seam and the centred period is tracked
back to the header + mini-map. Both fall back to the FOCUSED period whenever the container is not a
bounded scroll viewport (SSR, or a host that does not cap the calendar's height), which is also the
condition the centering latch uses — a decades-long axis in an unbounded box would otherwise put
every block "in view". The **Month** `MonthGrid` is one CONTINUOUS column of weeks with no first or
last row (`core/month-window.ts`), as built (Decision #343, ruling C7 (b)): it scrolls vertically and
shows six weeks at a time, up to ten zoomed out, and every wheel notch, fling or arrow key glides on
the package spring and settles with a whole week at the top. There is no scroll container: the
position is a spring in ROWS written to the track's `--cal-month-pos`, rows are sized by container
units (`100cqb / weeks`) so the server paints the framed month exactly as it hydrates, and only the
rows in view are controls, with `OVERSCAN` (2) rows either side rendered as inert previews kept out of
the tab order. The month with the most days on screen is the FOCAL month: its days read normally,
the rest are muted, and it is reported through `onFocusChange` so the header's period follows the
scroll; Page Up / Page Down and the header's Prev/Next jump a whole month. Ctrl/Cmd + wheel changes
how many weeks are on screen, and past the closest zoom it hands the day under the cursor to the
Week view. Its per-cell chip cap is MEASURED against the cell rather than fixed, so hidden chips are
always announced by "+N more" instead of silently clipped. `packDayEvents` resolves overlap into
fractional side-by-side columns; the `calendarTime` matrix utils are **timezone-explicit** (`Intl`)
so SSR == the hydrated island (no drift).

**The timed views are CANVAS, at two depths** (`GridCanvas` + `useGridCanvas` + the pure `paintGrid`
and `paintScene`). Hour rules, day boundaries, day-column separators, working-hours bands and the
blacked-out-day hatch are decoration — every fact they carry is already spoken by the gutter's hour
labels, the column headers and the availability panel — and they used to cost an element apiece, so
the layer's node count tracked how much axis was on screen (measured on `/@handle/availability` at
1440×900: **52 nodes in Week and 105 in Day → 7**, and 7 at every zoom, scroll depth and column
count).

The **Day** `DayTimeline` stops there and stays HYBRID: its event cards remain HTML over the
lattice, so its hour LABELS stay in the DOM gutter too — at that depth there is no parallel layer to
carry them, and canvas text has no find-in-page, no selection and no text cursor. The **Week**
`TimeGrid` goes the whole way: `.cal-tg__viewport` holds one `aria-hidden` `<canvas>` and nothing
else, and the hour scale, day columns, every event card, the current-time rule, the drag preview,
the period markers, the depth gauge and the return-to-present pill are all pixels from one ordered
pass. **That is only shippable because of what sits BESIDE the viewport**, which is the merge gate
rather than a nicety: a parallel accessible layer of real focusable controls carrying the same names
and the same handlers — one per card, plus Return-to-now, plus a keyboard create — a `role="region"`
that owns Arrow/Page/Home/End scrolling, a `reveal` that replaces `scrollIntoView` and holds a
focused card's block in the layout window so paging cannot unmount it, and an `aria-live` line
naming the visible range, quantised to the hour so it speaks once per hour crossed rather than once
per pixel. Those controls are visually hidden and so can show no focus ring of their own; the canvas
paints one for each — around the focused card, around the pill, and around the whole viewport for
the region — **two-tone**, halo inside and ink outside, because a single tone cannot clear 3:1
against both an accent-tinted card fill and the grid behind it, and a canvas ring cannot be
corrected later by a cascade.

Three consequences are designed for rather than discovered. A canvas cannot read a CSS custom
property, so every colour, width, radius, alpha, box and glyph weight is still AUTHORED in
`calendar.css` against `var(--*)` — on a hidden swatch subtree whose resolved `getComputedStyle`
values the hook reads back, which is what lets `color-mix()`, the generated Material palette and the
a11y token overlays reach a canvas at all. The palette is re-resolved whenever the theme attributes
or inline tokens move on the probe's ancestor CHAIN (not the root alone — a portable consumer may
theme a `.ds-scope` subtree), the swatches opting OUT of the global crossfade so a read is always
the final value rather than the one a frozen animation clock happens to be passing through; and
because canvas type is now real type, the open-dyslexic overlay travels in FULL — family, tracking,
word spacing and leading, since `styles/index.css` calls all four documented reading aids rather
than a preference. And the draw is synchronous in a layout effect with **no `requestAnimationFrame`
anywhere in the path** (verified with rAF stubbed dead in a hidden tab: a scroll still repainted to
the exact new offset), because a grid whose lines needed a frame would simply be blank in a
background tab. The canvas itself is `aria-hidden`, takes no pointer, scales its backing store by
`devicePixelRatio` (verified: 1568×1361 for a 784×680.5 box at 2×, hairlines landing on whole device
pixels), observes its box with a `ResizeObserver` rather than a window listener, and mirrors under
`dir="rtl"` by a single negated horizontal scale so the column order matches the CSS grid's own RTL
flow. Because the Week viewport has no scroll container for the browser to pan, it declares
`touch-action: pinch-zoom` and owns the one-finger drag itself — a finger SCROLLS and a tap
activates — while pinch stays with the browser so page zoom survives (WCAG 1.4.4).

§Part 1.4 privacy masking: external-integration +
general-availability blocks render ONLY Available / Busy / Tentative (never a real title); public
group sessions may show an attendee counter. §B.4: grid lines/cells/panels separate by spacing +
tonal surface + single hairlines; the interactive event blocks + day cells + controls carry the
surface/accent/border + focus ring.

## The availability scheduler

AvailabilityScheduler additions (Decision #217, work order C10): `@projective/ui/calendar` gains the rule-based
availability editor of `flows/catalogue.md` §5.4 as a compound component,
`AvailabilityScheduler = Object.assign(Root, { PresetBar, Toolbar, WeekCanvas, MonthPreview, RuleList, RuleEditor,
Issues, ShortcutSheet })` in `calendar/islands/availability-scheduler/`. `packages/ui` never imports
`@projective/types`, so the preset, rule, band, occurrence, explanation and issue shapes are structural mirrors and the
engine is injected (`SchedulerEngine { evaluate; explain; describe; validate; parseRRule; draftToRRule }`) — the Gantt
adapter precedent. State is one signal over a pure `reduce(state, action)` (undo depth 50); `createSchedulerStore`
projects the plan's signals and commits every draft change through `onChange`. `WeekCanvas` draws the active weekly
`add` rules as a `role="grid"` (7 days × 96 quarter hours, `aria-activedescendant` cursor, bands as named buttons
"Wednesday, 06:00 to 12:00, working hours, rule: …"); an edit to a band edits its RULE, so a band of a Mon–Fri rule
moves on all five days, and a cross-day move forks one band of a split shift into its own rule. Overnight drags are
stored as two bands joined by a continuation mark. The keyboard map is the pure `keyToAction(event, state, context)`;
a polite live region announces every create, move, resize and delete. `MonthPreview` shows evaluated band bars and
a summary per date and opens `explain()` in a `Popover` on click or Enter (not on hover: the popover traps focus).
The block sizes from its container (`.ui-avsched-scope` carries `container-type`; two columns from 64rem), so it
works unchanged inside a `Dialog` or on a page. Working bands are `--surface-3` with a `--outline` edge, call bands an
`--accent` tint with a 45° hatch, blackouts a crossed hatch; the drag ghost's `--avsched-ghost-opacity` reads
`--fld-loading-alpha` because the theme engine emits no state-layer alpha. The package has no component gallery, so
there is no demo entry; the two hosts (a full-height `Dialog` and the item workspace) land in work order C13.
Hosting rules, verified in a browser: render `Root` inside an app island (its `engine` holds functions, which cannot
cross an island boundary as props), and put the whole `Root` inside a `Dialog`, never only its parts — `BodyPortal`
mounts overlay content with a separate `render()`, so context does not reach a part portalled away from its `Root`.

## The availability modal

The availability modal (Decision #329) adds four parts and re-weights the existing ones. `Studio` lays the
scheduler out as three `Splitter` panes — a side pane (`--surface-1`) of templates, settings and rules, the
main pane, and a detail pane (`--surface-1`) that exists only while `editing` is set, so closing a rule hands
its width back — and stacks them below a 48rem container. `Library` lists the owner's templates as rows of
name plus one `--text-secondary` meta line (`Default · Profile · <service>`), a solid `--surface-3` fill on
the open one and a `--warning` dot for unsaved edits; its add button opens the starting points in a `Popover`.
`Details` holds the name, the Default switch (its reason behind a `HintPopover`, locked on the saved default),
the zone as meta, the binding line and an icon-only danger Archive behind a `ConfirmPopup`. `Calendar` is the
`/calendar` engine itself (`hideHeader`, `hideSidePanel`, `directOpen`, a host-owned `zoom` signal driven by a
`CalendarZoom` ruler in its own bar) fed by `engine.evaluate()` over 42 days before to 84 after the focus.
Availability is one layer (Decision #408): every span is working hours, drawn in the swatch its rules share,
else the solid `--cal-ev-hours` fill (none, or rules that disagree); a drag on empty time is `createBand`, a
span opens its rule, and a span of one weekly rule drags to move its band. `RuleList`, `Issues` and `RuleEditor` are icon-first —
add, pause/resume, delete, edit, add time, remove time and close are icon-only with `Tooltip`s — and `Issues`
renders nothing while clean. Inside `.ui-avsched-scope` ghost and link buttons and the selected `SelectButton`
segment take `--on-surface` ink rather than `--primary`. The reducer gains `setDetails` (name, default) as an
undoable draft edit.

## The rule editor on the token contract

The rule editor on the token contract (Decision #379). `RuleEditor` composes `@projective/ui/fields`
controls only, every one on the `bare` surface (no resting border or fill, a tint on hover, the field
halo on keyboard focus); no `InputMask` and no `SelectButton` remain in it. It reads top to bottom as
its sentence does: **Repeats** `Every [NumberInput] [Select]` over Day · Week · Month · Year ·
Doesn't repeat, the interval running as far as the recurrence contract does (days 1–30, weeks 1–8,
months 1–12, years 1–10, Decision #381) and the unit pluralised in the trigger's `valueTemplate`;
every single day stays a weekly rule on all seven days, read as Day while the editor was asked for
it, and only a wider gap is a `daily` rule, which draws no On row. **On** is the unit's own shape — a
`WeekdayRail` for a week, for a month a Select between Dates of the month (a seven-column grid of the
rail's discs, 1–31 then Last, keeping any stored value it does not draw) and A weekday of the month
(`The [First…Last] [weekday]`), `[day] [month]` for a year, a `DatePicker` for one date. **Skip when
it falls on** is a `WeekdayRail` with `min={0}`. **Times** are two time Selects per band on the
grid's snap (`0`…`1440`, `24:00` included, an off-grid value kept so the trigger names what is
stored); moving a start past its end carries the end. **Effect** stands alone (Decision #408 retired
Layer; choosing Remove clears a price and a colour), and Starts · Ends (`DatePicker`, Ends empty for
never, bounded by each other) are an auto-fit pair; the Label is a bare `InputText`, then **Colour**, a
`SwatchPicker` (`sm`) for any rule that adds hours. The rule's **Call price** — a bare `MoneyInput` in
the host's currency whose meta line names the inherited call price, empty to inherit — drawn only while
the host passes `pricing` (always, since paid calls are booked: SCH-WP6), the raw RRULE and the replace Priority sit in a
closed **Advanced** `<details>` above a single hairline. A colour shows in the rule list as a small dot
before the rule's sentence. Field labels are the meta register, under the editor's section header. The weekday order
everywhere — the rail, the weekday Select, the range calendar's first column — is the Root's
`weekStartsOn`, which hosts derive from the viewer's `org.user_preferences.locale`
(`firstWeekdayOf`, `@projective/types/org`: a CLDR region table, not `Intl.Locale#getWeekInfo`, so a
server render and every browser agree).

## Right-click on the scheduler

Right-click on the scheduler (Decision #380). `AvailabilityScheduler.Calendar` takes `onContextTarget`, the engine's
report in rule terms (`SchedulerContextTarget`: the rule a span came from, or an empty slot's weekday and minute, the
minute `null` for a whole Month day); each `RuleList` row carries `data-rule-id`. The reducer's `addRule` takes an
optional `day` and `minute` (an hour from that minute, clamped to end by midnight; else 09:00–17:00 on the cursor's
day) and gains `duplicateRule` (a copy after its source, opened in the editor) — both one undoable step. The menus
themselves are the app's: `/calendar?view=availability` binds `ActionMenu` surfaces to the grid, the panel and the
lane (`features/calendar/components/AvailabilityMenus.tsx`).

## Preview bookable slots

Preview bookable slots (Decision #702). `CalendarProps.slotMarks` (`CalendarSlotMark`: `start` · `end` · `open`) is a
canvas paint layer. `buildSceneSlots` places each mark in its day column (`GridScene.slots`) and `paintSlots` draws it
after the cards: an open slot is a solid `--info` capsule at the column's trailing edge, and a held one (taken, or a
group session that is full) is a hairline outline of the same capsule. Both sit on an `--on-info` halo, so they read
over a card. Every measure (colour, halo, stroke, width, inset, gap, radius) is read from the always-rendered
`.cal-grid__swatch--slot` probe, so the layer is token-only. The Week canvas draws the marks in its one pass. The Day
timeline adds a second `aria-hidden`, pointer-less `GridCanvas` (`.cal-grid--slots`) above its HTML cards. Nothing
animates, so neither reduced-motion channel has anything to remove. A mark has no name, so the host speaks the layer:
`AvailabilityScheduler.Calendar` takes `slotMarks` as a `ReadonlySignal`, and the availability studio pairs it with a
polite count and a visually hidden list of times per day. The switch ("Preview slots", a `ToggleSwitch`), a `Select`
of bookers where more than one books the template, and the meta count sit on the footer band's leading edge
(`AvailabilityFooter`). The engine's host-sync effects for `view` and `focus` compare with `peek()`. An effect flushed
at the start of a re-render runs inside the host's signal tracking, so a `.value` read there subscribes the host to
the engine's own signal, and the next write loops.
