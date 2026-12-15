# Drag and drop, Kanban and Gantt

The `dnd`, `kanban` and `gantt` sub-paths of `@projective/ui` (§C.1).

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## `@projective/ui/dnd`

Also here, with no contract beyond their types: `DndContext` · `Draggable` · `Droppable`.

### `SortableContext`

Alias SortableContainer.

### `DragOverlay`

The ghost, at `--z-draggable` so it clears an open modal — Decision #420.

### `DropIndicator`

- (the landing seam a sortable list draws at the insertion point — the ghost says _what_, this says
  _where_) (+ hooks `useDraggable`, `useDroppable`, `useSortable`, `useDndMonitor`, `useDnd`;
  detectors `pointerWithin`/`closestCenter`/`defaultCollision`/`nextInDirection`; the context's
  `resample()` re-runs the hit-test at a held pointer for a container that scrolled under it — the
  Kanban edge auto-scroll's hook; the Escape that cancels a pointer drag is spent on the drag, so a
  `Dialog` the drag sits in stays open — Decision #693).
- A fixed row of media slots draws no `DropIndicator`: it reorders through `MediaSlotGrid`
  (`/display`), whose landing is a dashed placeholder while the other cards shift live.

## `@projective/ui/kanban`

Also here, with no contract beyond their types: `KanbanBoard` · `KanbanColumn`.

### `KanbanCard`

The interactive root is the card's ONE tab stop; it points `aria-describedby` at the card body,
which carries a `useId` id, so the facts a consumer draws inside — `TicketCard`'s priority, lock,
due date, intensity and Frozen marks — are announced without each being its own focusable tooltip
trigger.

### `useBoardViewport`

- (the board's wheel · Ctrl/Meta-drag pan · settle-on-release gestures, the middle button left to
  the browser's autoscroll, pure rules in `core/viewport.ts` — Decision #409), and the
  `renderItemMenu` / `renderColumnMenu` slots that hand a consumer's `ActionMenu` the card or column
  root as its `surface`.
- A card or column held within 80px of the board's left or right edge scrolls it that way, faster
  nearer the edge, and a released board settles flush with the edge it was travelling toward
  (`edgeScrollVelocity` · `settleTarget`, see the board viewport below).
- While a card is in flight a column its `itemDropRefusal` refuses steps down to `--surface-2`, its
  header and body recede to half opacity, the reason sits under the header behind a lock glyph, and
  the pointer reads not-allowed over it (the one `!important` that out-ranks the dnd `grabbing`
  cursor).
- An empty column's `emptyColumn` content centres on the whole column, header included:
  `.ui-kanban__col-empty` is absolutely placed on the column and passes the pointer through to the
  drop target except on its own controls (Decision #421).

## `@projective/ui/gantt`

### `Gantt`

(island — the Timeline / Gantt engine: the HTML `GanttTaskList` beside the HTML tiered `GanttHeader`
over ONE immediate-mode `<canvas>` stage, driven by a `@preact/signals` store (`createGanttStore`:
`scrollX`/`scrollY`/`pxPerDay`/`rowScale`/hover/focus/fly, the computed
`tier`/`visibleRange`/`contentH`, cursor-anchored `setZoom`, `fitRange`, `centerOn`) so a pan, a
zoom or a hover moves the pixels with no VDOM render in the path. Generic, CONTROLLED, zod-free:
`GanttLane[]` + `GanttItem[]` (a `bar` is a span, a `milestone` is an instant drawn as a diamond — a
point in time has no width that could honestly encode a duration),
`onOpenItem`/`onCreateRange`/`onQuickCreate`/`onMoveItem`, `onDoubleClickItem` (a double-click on an
item, after the built-in popover its first click opened is closed — Decision #441), a host-owned
`zoom` signal (a host's direct write — its own slider — is adopted about the viewport centre,
`GanttStore.adoptZoom`, Decision #326), a one-shot `commands` channel (`today` · `fit` · `center`)
and `onTierChange`. The time axis is linear (`x = (ms − origin) / DAY × pxPerDay`,
`core/time-scale.ts`): seven zoom tiers from `year/quarter` down to `day/hour`, ticks generated
through the calendar's own zoned-time matrix (DST-correct — a 23h day is 23h wide), `snapTo` at the
live tier's grain, `fitZoom`, weekend bands, `AXIS_LIMIT_DAYS` two centuries each way. Rows are
virtualized by lane window (`core/layout.ts`: `laneTop`/`laneAtY`/`laneWindow`; the hovered lane
grows by `expandPx` and every lane beneath shifts by exactly that in the DOM list AND the canvas),
`hitTestItems` is pure arithmetic over the same `itemBox` the paint used (once a bar is pixels, only
arithmetic can tell a click from a miss), `dependencyPath` draws the elbowed link. GESTURES (§Part
B): wheel scrolls time, Shift+wheel lanes, Ctrl+wheel zooms the time scale anchored on the cursor
(the anchor is captured once and held for `ZOOM_ANCHOR_HOLD_MS` so a trackpad burst compounds around
one point), Ctrl+Shift+wheel scales the rows; Ctrl-drag or middle-drag pans in 2D with momentum; a
middle CLICK enters FLY MODE (a rAF velocity pan by pointer distance from the origin — the
calendar's `joystickVelocity` reused — exited by any press, Escape, wheel or blur); Left/Right
scroll time (Shift: a page), Ctrl+Up/Down scroll lanes, Up/Down move between items, Enter opens the
focused item's popover, Escape closes; a left-drag on empty lane space creates (snapped, dashed
draft, absent under `readOnly`); one finger pans, two fingers pinch-zoom the time scale
(`touch-action: none` on the viewport — this engine owns both gestures, see the flag in Decision #91)
and a tap opens. Hovering an item whose label or meta was TRUNCATED expands its lane (a spring on
`expandPx`; the paint report says which items truncated, so the lane grows only when growing reveals
something). THE THEME BRIDGE (`core/theme-bridge.ts`, SYSTEM_ARCHITECTURE §Charts): every colour,
width, radius and font the canvas draws is authored in `gantt.css` against `var(--*)` on a hidden
swatch subtree (`GanttProbe`) and read back RESOLVED through `getComputedStyle` — per-accent
swatches `[data-accent]` for every token the DATA names, so a `color-mix()`, the generated palette
and the a11y overlays reach the canvas; re-resolved on any root theme write and on any change to the
accent set; `resolveCssColor` evaluates an arbitrary expression, `cssColorToHex` returns the numeric
form a WebGL tier would take. A PARALLEL ACCESSIBLE LAYER is the viewport's sibling (the same items
as real focusable controls, a live region naming the visible range, Return-to-today), visually
hidden, with the canvas painting a two-tone focus ring for whichever has focus. The built-in popover
(`GanttPopover`) is `BodyPortal`'d over the canvas with the two-proxy anchoring the calendar's layer
uses (a portalled positioning proxy + an inline ownership tether); below `--bp-md` it becomes a
bottom-sheet `Drawer` — the brief's `MobilePopup`, realised with the primitive the package already
had. Portable + token-only; the consumer maps its own Zod projection into the shapes (the project
timeline, the ticket modal's stage run and the calendar's Timeline view all mount the ONE engine) (+
hooks `useGanttViewport` [gestures · momentum · fly · zoom spring · pinch], `useGanttCanvas` [sync
paint in a layout effect, ResizeObserver, palette invalidation]; the pure `paintGantt`,
`readGanttPalette`,
`ticksFor`/`tierFor`/`xOfMs`/`msAtX`/`zoomedScrollX`/`fitZoom`/`snapTo`/`weekendSpans`/`durationLabel`,
`itemBox`/`hitTestItems`/`laneWindow`/`dependencyPath` — unit-tested with no DOM, 43 tests incl. DST
days and zoom-anchor invariance across twenty notches). Screen sharing mode (§B.14 2): the stage
reads the `screenShareActive` store and repaints on a flip; money in item labels and meta, lane
meta, the popover's note and every item's accessible name passes through `maskFigures`.

## The dnd kit and the Kanban engine

Kanban additions (root CLAUDE.md §8 Decision #35): two NEW sub-paths. **`@projective/ui/dnd`** — a
dependency-free, **Pointer-Events** drag-and-drop kit (NO native HTML5 `draggable`, NO external
library — root CLAUDE.md §3 · PRODUCT_SPEC §Libraries · SYSTEM_ARCHITECTURE §KanbanBoard). One
`DndContext` island owns the sensor engine (a pointer sensor with a movement-threshold so a click is
never a drag + capture-phase click-suppression, and a keyboard sensor: Space/Enter pick up · Arrows
move · Enter drops · Escape cancels) over a signal-first store;
`Draggable`/`Droppable`/`SortableContext` (alias `SortableContainer`) + the
`useDraggable`/`useDroppable`/`useSortable` hooks mark nodes; `DragOverlay` renders the elevated
ghost through `BodyPortal` (escapes the glass-blur `position: fixed` trap) at `--z-draggable`, above
any modal it is dragged in (#420); `useDndMonitor` lets a
consumer react to the drag lifecycle. Collision detectors (`pointerWithin` → `closestCenter`
fallback, and `nextInDirection` for the keyboard sensor) are pure. Signal-first, `--z-`/
`--elevation-high`/`--spring-*` token-only, reduced-motion collapses the ghost tilt, and it ships an
`aria-live` keyboard-DnD announcer. **`@projective/ui/kanban`** — a generic, **controlled**
`KanbanBoard` (+ `KanbanColumn`/`KanbanCard`) built on `dnd`: columns hold items; a card drags
across columns (and reorders within a `sortable` column), `reorderable` columns re-sequence, with
live drop indicators, WIP counts, sleek inner scrollbars and elevation-on-drag. **The whole card is
the handle** (Decision #94): it is the pointer drag surface AND the single tab stop — Space picks it
up for a keyboard drag (Arrows move · Enter drops · Escape cancels), Enter or a click ACTIVATES it
through `onItemActivate`, and `data-draggable` lets the sheet promise `cursor: grab` only where a drag
exists. There is no separate grip, and a consumer's `renderItem` content must stay non-interactive
(no nested `role="button"` root) or every card becomes two tab stops that both open it. It NEVER
mutates the model — it emits `KanbanItemMove`/`KanbanColumnMove` on drop, so
a consumer can commit immediately OR intercept a move behind a confirmation modal (the projects
board's stage-reorder / claimed-ticket / revision warnings). §B.4: columns are non-interactive
containers (tonal tint + a single hairline, no box); cards are interactive (surface + radius +
resting elevation). A card that needs a REAL control (the projects board's **Claim**) gets it through
`renderItemActions(item)`: `KanbanColumn` draws it in `.ui-kanban__card-actions`, a sibling of the
card inside the same `listitem` and outside its `role="button"` root, so the control is its own tab
stop, a press on it neither starts a drag nor activates the card, and its press feedback stays
`Button`'s own `scale()` (§3 gates 11–12). Return `null` for an item with none; the drag ghost never
carries it. A column that must refuse ONE item rather than all of them (`column.disabled` refuses
everything) answers `itemDropRefusal(item, column) → reason | null` (Decision #210 — the projects
board's column lock): while that item is dragged the refusing column takes `data-locked` (it steps
down to `--surface-2` instead of the drop tint, its cards recede, `cursor: not-allowed`), states the
reason in `.ui-kanban__col-lock` under its header, shows no drop indicator, and the live region
announces "{column} is locked. {reason}" in place of a position. The item's own column never refuses
it, and the consumer still re-checks on `onItemMove` (a keyboard drop, a stale board).

## The board viewport

(`useBoardViewport`, Decision #409) follows the calendar and Gantt gesture
vocabulary. A vertical wheel turn or a horizontal swipe moves `.ui-kanban__board` sideways **1:1**,
with no CSS `scroll-snap-type` and no per-tick smooth scroll, so a burst glides instead of stepping;
a vertical turn over a column whose body can scroll stays in that column, and Ctrl/Meta + wheel is the
browser's. **Ctrl/Meta + left-drag pans** the board 1:1 sideways and the column under the press
vertically: the press is taken in the capture phase before a card sees it (no card drag starts), a
pan that travelled swallows the click that follows, and `data-panning` draws `cursor: grabbing` with
selection off. **The middle button is the browser's own** (owner ruling, Decision #409): its native
autoscroll runs untouched, never a grab-pan. The board
**settles only after the reader lets go** — the wheel idle for `SNAP_IDLE_MS` (140ms), a pan, a
scrollbar drag, a card drag or a touch fling released — on `SPRING_STANDARD` (over-damped; both
reduced-motion channels land at once through `prefersJumpToFinal`), never while a card is dragged
and never off an edge the reader scrolled to. **The settle reads the direction of travel** (the
sign of the last `scrollLeft` change, physical, so a right-to-left board reads the same):
after leftward travel the leftmost column in view lands flush on the left content edge, after
rightward travel the rightmost column in view lands flush on the right content edge (inline padding
counted), and with no travel to read the board takes the nearest column start (`settleTarget`,
Decision #426). **A drag held near an edge scrolls the board**: within `EDGE_ZONE_PX` (80px, shrunk
to a quarter of a narrow board) of its left or right edge, at a speed rising linearly with depth to
`EDGE_MAX_SPEED` (1200px/s) at the edge and held past it (`edgeScrollVelocity`), on a frame loop
with sub-pixel carry; each step calls the context's `resample`, so the drop target follows the
columns passing under the still pointer, and no settle runs until the drag is released;
any new input stops a settle in flight, and so does any scroll it did not write itself (an
autoscroll, a key). **Right-click menus:** `renderItemMenu(item, surface)` and
`renderColumnMenu(column, surface)` hand the consumer the card's or column's own root, which it
passes to `ActionMenu`'s `surface` (§C.1 navigation, Decision #222) — so the menus are portalled out
of the column scroller, the ContextMenu key and Shift+F10 open them on a focused card, and a card's
menu takes the event first, so the column's yields (`defaultPrevented`) without any
`stopPropagation`. An empty column's `.ui-kanban__col-empty` fills its body and centres its content
in a column (`emptyColumn`); the projects board puts its drop hint and a tier-5 ghost **Create
ticket** (`--text-secondary` ink, §B.8.1) there for a viewer who may create in that column.

## The Gantt engine

Timeline / Gantt additions (root CLAUDE.md §8 Decision #91): one NEW sub-path **`@projective/ui/gantt`** — the
high-performance Timeline / Gantt engine, and the reuse point for every surface that lays work on a time axis: the
project timeline (`/projects/[id]/timeline`, one lane per stage), a stage's timeline (`/projects/[id]/[channel]/timeline`,
one lane per ticket), the ticket modal's **Timeline** tab (one lane per required stage, steps from the execution bands,
links band to band), and the calendar's fourth view mode, **Timeline** (`CalendarViewMode` gains `timeline`;
`components/TimelineView.tsx` is a pure MAPPING from the calendar's events onto the engine's lanes — one per event KIND —
and from the engine's gestures back onto the calendar's own `onOpenEvent`/`onQuickCreate`/`onExpandCreate`/`onMoveEvent`/
`renderEventActions`, so a host that wired the calendar gets the view for free and there is no second vocabulary for
"an event was opened"). It follows the Week grid's architecture exactly — tiered rendering (HTML chrome, ONE immediate-mode
canvas stage, a parallel accessible layer), a signal store that bypasses the VDOM, a swatch-reading theme bridge, sync
paint in a layout effect with no frame ever REQUIRED (every rAF loop is decoration over geometry that is already correct)
— and reuses the calendar's pure modules rather than copying them: its zoned-time matrix (`core/time.ts`),
`toCanvasColor`/`fitText`, the lever physics (`joystickVelocity` drives fly mode), the momentum constants and the
`packages/ui/core/motion.ts` springs. Nothing on it is fabricated: the DATA layer is a projection over the board
(`@projective/types/projects/timeline.ts` — `buildProjectTimeline`/`buildTicketTimeline`, pure and total, pinned by 14
tests), a stage with no scheduled window is an empty lane, a ticket with no date is counted in its lane's caption and
drawn nowhere, and a claimed ticket with no due date is a milestone at its claim rather than a bar to an invented end.
Two positions are flagged rather than silently taken: the viewport declares `touch-action: none` because the brief
mandates native pinch-to-zoom of the time scale, which reverses the calendar's logged WCAG 1.4.4 position that two-finger
gestures belong to the browser (Decision #75(c)); and the brief's `MobilePopup` names no primitive in this package, so the
mobile popover is a bottom-sheet `Drawer`.
