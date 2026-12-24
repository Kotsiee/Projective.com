# Layout and navigation components

The `layout` and `navigation` sub-paths of `@projective/ui` (§C.1).

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## `@projective/ui/layout`

Also here, with no contract beyond their types: `Box` · `Container` · `Row` · `Column` · `Stack` ·
`AspectRatio` · `Divider` · `Separator` · `Panel` · `Fieldset` · `Toolbar` · `ScrollPanel` ·
`MeterGroup`.

### `Grid`

auto-fit `minChildWidth` + column-capped `maxCols`; `fit="exact"` keeps every track at exactly
`minChildWidth` so a zoom-driven width scales cards continuously, Decision #223; `fill` swaps
`auto-fit` for `auto-fill` so a short row keeps full-row track widths, start-aligned, instead of
stretching — the profile Services row.

### `ScrollRail`

One row of items that scrolls along its inline axis once it outgrows its box: both arrow gutters are
reserved only while it overflows, an arrow renders only on a side that hides items and pages by the
whole items that fit less one, a vertical wheel scrolls it sideways until that end, items snap on a
coarse pointer, an arrow that vanishes while focused hands focus to the end item; Decision #401.

### `Splitter`

+SplitterPanel.

### `Stepper`

+StepperPanel.

## `@projective/ui/navigation`

Also here, with no contract beyond their types: `ShellFrame` · `ShellTopBar` · `ShellSidebar` ·
`Link` · `TreeNav` · `Menubar` · `MegaMenu` · `TieredMenu` · `PanelMenu` · `SlideMenu` ·
`Breadcrumb` · `Steps`.

### `BottomNav`

The phone's fixed bar, hidden from `--bp-md` up — §D.3. An item is one of two:

- `BottomNavLink` (`href`), a link, `aria-current="page"` while `active`;
- `BottomNavTrigger` (`onPress`, `expanded`), a button that opens a dialog over the page
  (`aria-haspopup="dialog"`), `aria-current="true"` while the page is one it leads to.

Both draw their `icon` alone. `label` is the item's name, kept as visually hidden text (Decision #805).
Both take `dot` with `dotLabel`, the phrase it is announced with (default "has updates"), and
`activeIcon`, the filled glyph drawn in place of `icon` while `active`, so the state never rests on
colour (Decision #804). A bar with a trigger or live dots is drawn from an app island.

### `ShellTopBar`

`phone` (`ShellPhoneBar`, Decision #804) is what the bar shows below `--bp-md`: `mode: "top"` keeps the
bar's actions, `mode: "drill"` swaps them for an empty slot with the id `PHONE_ACTIONS_ID`, which the page
fills through `BodyPortal`'s `slotId`. `lead` stands at the start in place of `brand`. `scrollAway` lets the
bar leave as the reader goes down the page and return on the first move up; the app binds it once with
`bindScrollAwayBar` (`core/scroll-away.ts`), and `bindFocusClear` (`core/focus-clear.ts`) keeps keyboard
focus out from under the pinned bars (Decision #805). Without `phone` the bar is the desktop's at every
width — §D.3.

### `AppShell`

No skip link since Decision #776 (the guest shell keeps its own, `GuestShell`); `chrome`
`"full" | "focus" | "bare"` — `bare` renders no top bar or rail for a page another surface frames,
the catalogue buyer simulation, §D.6 / Decision #217 (j). `phone` is passed to the `ShellTopBar`;
`bottomBar={false}` renders no `BottomNav` and releases the space kept for it — §D.3, Decision #804.

### `MiddleNav`

Optional `panel` column — §D.4. `laneEntrance` (default `false`) marks the lane
`data-entrance="route"`, so its content plays the route entrance (`ui-route-in`, §B.5) — set by the
dashboard layout only when the request arrives from another of the six split surfaces (Decision
#775).

### `PageCanvas`

- Its body is the page's one `<main>` landmark, `id="main-content"` = `PAGE_CANVAS_MAIN_ID` unless
  `mainId` says otherwise, `tabIndex={-1}` so the skip link moves focus into it; a page inside it
  never renders a second `<main>`;
- `entrance` (default `false`) marks that `<main>` `data-entrance="route"`: the route entrance
  (`ui-route-in`, §B.5) on every request to Catalogue, Messages, Projects, Files, Teams and
  Businesses (`routeEntranceFor`, Decision #775), never in focus mode;
- optional `footer` slot — a positioned `.ui-page-canvas__footer` sibling AFTER `</main>` inside the
  frame, so the site footer it holds is the page's `contentinfo`, and below `--bp-md` it takes over
  the body's clearance — §D.1 / Decision #295;
- it ends `--shell-bottom-clearance` above the foot of a phone's screen, so the page inside it adds only
  its own spacing — §D.3, Decision #806.

### `NavItem`

- `aria-label` for a name that says more than the label, as a trailing count must, and `onClick` for
  a row a client state can answer without a page load, Decision #390;
- the `.proj-chan` row anatomy — `0.4rem 0.5rem`, `0.8rem` type, `0.9rem` glyph, `--radius-sm` —
  muted rest ink, a `--tint-soft` `--on-surface` hover, and an active `--tint` step inked
  `--on-surface` black in light and `--on-scrim` white in dark through `--ui-nav-item-active-ink` —
  except inside `.ui-app-shell__sidebar`, where the global rail's active keeps the solid `--primary`
  / `--on-primary` fill — no leading bar — §B.4.2, Decision #330;
- optional decorative `trailing` status slot — a lane's activity mark: a dot, or on the Project
  Details lane's top tier a plain figure (Decision #146) — removed with the label in a collapsed
  rail, its meaning carried by `dot`/`dotLabel` in the accessible name;
- `active` takes `"true"` for a SECTION link so a page beneath it announces `aria-current="true"`
  rather than `"page"` — Decision #133.

### `ProgressStrip`

- A one-line progress summary that opens its full breakdown, Decision #677. It holds a 28px
  `ProgressRing`, the measure with its `tabular-nums` figure, a `MetaLine` of facts, and at the
  inline end the single next step as a link raised above the row (`Next: <step> · +N pts →`).
- It is an interactive surface like `ChecklistRow`: `--card-radius`, `--surface-1` and one
  `--hairline` border, lifting to `--surface-2` and `--hairline-strong-color` on hover and keyboard
  focus, with no ring.
- The measure is a `<button>` (`aria-haspopup="dialog"`, `aria-expanded`) whose `::after` covers the
  row. Pressing anywhere but the next step therefore opens what `onOpen` opens (a buyer's setup
  `Drawer`, the Discovery Score `Dialog`), and only the next step's text and arrow take the pointer.
- The next step takes whatever the line leaves (a zero flex basis) and truncates its label, never
  its points. The strip is its own inline-size container: below 34rem the measure stays beside the
  ring and the step wraps under it.
- Without `onOpen` it is the static, unboxed variant with an `end` sentence. `openIcon` adds a
  decorative 32px `--surface-2` circle with that glyph at the inline end (lifting to `--surface-3`
  with the row), a visible cue that the row opens something.
- `density="compact"` (Decision #687) is the one-row utility variant: tighter padding, no facts
  line, and the box sized to its content (`inline-size: fit-content`, capped at 100%) rather than
  stretched, so a toolbar can set it beside other controls.
- A compact strip is therefore not a size container, because inline-size containment would collapse
  a fit-content box to zero. `layout="split"` (Decision #690) makes the strip two controls behind
  one hairline instead of one row with a raised link.
- Segment A (`.ui-progress-strip__segment--open`) is a `<button>` (`aria-haspopup="dialog"`,
  `aria-expanded`, its element handed out through `openRef` so an anchored `Popover` can wire itself
  to it) that holds the ring and the measure (title · figure · facts), and opens whatever `onOpen`
  opens.
- Segment B (`--next`) is the next step as a plain `<a>`, with `onNext` heard before the browser
  follows it, or the `end` sentence as `--end`. The frame keeps the contour (`--surface-1`,
  `--hairline`, `--card-radius`) and clips, and never lifts as a whole.
- Each segment lifts to `--surface-2` on its own hover or focus, and A stays lifted while
  `aria-expanded`. The divider is each segment's own start and top hairline pulled 1px outward and
  clipped by the frame: on one line B's start edge shows, and once the line wraps its top edge shows
  instead.
- That is one rule for both arrangements, with no width query. A split compact strip never wraps:
  the measure keeps its words, and the next step gives way first and ends in an ellipsis. The row
  layout's next link takes `onNext` too.
- The press is `transform: scale()` only, on the strip or on each split segment, removed under both
  reduced-motion channels.

### `ChecklistRow`

- One step of an action checklist as a full-surface link, Decision #675: a `<li>` placed in an
  `<ol class="ui-checklist">` — a spaced, never boxed list that is also the rows' size container, so
  their narrow layout follows the width they are given (a drawer, a lane, a phone);
- an interactive surface, so it carries the full border an interactive surface may (§B.4):
  `--card-radius`, `--surface-1`, a `--hairline` border, lifting to `--surface-2` and a
  `--hairline-strong-color` edge on hover and on keyboard focus of its link — the lift is the focus
  cue, no ring is drawn;
- the title's anchor stretches over the row with `::after`, so one link per row and no nested
  interactive content; a 20px ring at the inline start, a hollow 1.5px `--hairline-strong-color`
  circle while open (`--hairline-strong` is a whole 1px border, so it cannot take another width) and
  a solid `--primary` disc with an `--on-primary` `check` once `done`, when the title steps back to
  `--fw-normal` `--text-secondary` and "(done)" is spoken;
- an optional subtitle in the meta register; at the inline end a `meta` slot (a `MetaLine`,
  `tabular-nums`), an optional `action` stacked above the link overlay so it keeps its own
  behaviour, and a `chevron-right` that shifts 2px on hover and focus;
- the press is a §B.12 `scale(var(--btn-press-scale))`, removed with the chevron shift under both
  reduced-motion channels; under a 30rem list the meta and action wrap beneath the text while the
  ring, title and chevron keep the first line (the text bases at 0 so a long title cannot push the
  chevron onto a line of its own);
- without `href` the row is static content — `.ui-checklist-row--static`, no border, no fill, no
  lift, no chevron — for a step the viewer cannot act on; with `icon` (an `IconName`, Decision #716,
  `.ui-checklist-row--icon`) the ring gives way to a 28px circular `--surface-2` icon well holding
  the step's glyph at `sm` (`--surface-3` on a lifted row, so it never melts into the hover), and
  once `done` the well's glyph steps back to `--text-secondary` while a 16px `--primary` badge with
  an `--on-primary` `check` sits on its bottom-end edge, cut out of the row by a 2px border in the
  row's own ground (`--checklist-ground`; a static row reads `--checklist-host-ground`, else
  `--surface`) — the narrow layout's indent follows the mark (`--checklist-mark-w`, 20px or 28px);
- the Discovery Score's rows, the business Readiness Score's and a buyer's Get set up.

### `ChecklistMark`

The row's leading mark on its own, Decision #716: the ring, or with `icon` the well and its done
badge, for a row that wears the checklist surface without being a `ChecklistRow` — the Discovery
Score's accordion step header and each of its parts; `aria-hidden`, the row speaks "(done)".

### `MiddleNavSplitter`

- The lane's frame and its four width states, Decision #782 (§D.2 has the bands): `data-lane-state`
  `rail` · `compact` · `open` · `expanded` on `.ui-splitter`, in the server's first byte, so every
  lane part lays itself out in CSS alone. `data-mode` (`collapsed` · `compact` · `full`) is the same
  state under the names the lanes not yet on `MiddleLane` read. The bands are `core/lane-width.ts`,
  the one statement of them;
- `mode`: `resizable` (default) or `fixed-rail`, a lane that is only ever the 56px rail — no handle, no
  toggle, and the reader's stored width neither read nor written (`data-lane-mode`). A route sets it
  through `UserShell`'s `laneOptions`;
- on a tablet (768–1023px, Decision #806) a `resizable` lane is a drawer: the 56px rail at rest, and
  `data-lane-drawer="open"` over the page at the reader's own width (`laneDrawerWidth`), above the shared
  `Backdrop`, with no handle and nothing stored. `useLaneDrawer` opens it on `collapseEventName` and closes
  it; a lane with a toggle of its own marks it `data-lane-toggle`, so focus can return there. The frame's
  half is `--shell-lane-rail-w` in `middle-nav.css` — §D.2, "On a tablet";
- on a folded screen (`useFoldPane`) a `resizable` lane stands open and fills one pane, with no handle, no
  toggle and nothing stored — §D.16;
- the trailing-edge `role="separator"` handle: Arrow keys step and always cross a gap, Home/End go to
  the ends, Enter or a double-click shuts and reopens the lane, `aria-valuetext` speaks the state; each
  is persisted like a drag — Teams Z2;
- an invisible hit strip whose hover, keyboard focus or drag lights the canvas's own inline-start
  border as the §D.2 edge cue; first paint, Decision #697: `inheritWidthOnServer` leaves the server
  render's `--shell-lane-w` to `:root`, where the app's `pj.lane_w` cookie and pre-paint restorer
  have already put the stored width, `initial` takes that width, `onCommit` hears every committed
  width (the app mirrors it to the cookie), and the width transition is off until
  `data-hydrated="true"`, so a revive never animates the lane.

### `MiddleNavPanel`

The frame's drag-resizable right panel: leading-edge `role="separator"` handle with Arrow/Home/End
resize and the inline-end edge cue, `min`/`max` clamp, persisted width hoisted to `.ui-middle-nav`
as `--shell-panel-w`, `data-open` docking, own scroll body — §D.2.

### `MobileMenu`

Overlay body-portalled at its `modal` stack slot.

### `TabScroller`

- The one overflow behaviour of every tab row, Decision #791. It wraps a row the caller keeps (its
  `role`, its keys, its underline) and adds two chevrons beside it, outside the `tablist`. Used by
  `DockTabs`, `TabMenu`, `TabView`, the ticket and event modals, the wallet strip, the add-payment
  picker, the landing demo stage and the `/features` chapter navigation. A new row of tabs uses it too;
  `TabStrip` does not, since it collapses to a dropdown and never overflows;
- **both chevrons show whenever the tabs do not fit**, and neither shows when they do. The side that has
  reached its end is dimmed and `aria-disabled`, not removed, so the row never shifts under the pointer.
  A press moves 75% of the visible width. They are 2rem wide, 44px on a coarse pointer, and out of the
  tab order: the tabs themselves are the keyboard's way through;
- **the row never scrolls vertically** (`overflow-y: hidden`, `touch-action: pan-x pan-y`). `seam`
  absorbs the pixel an underline hangs over its hairline, which was what made a row scrollable;
- a vertical wheel moves the row sideways only while it overflows and has somewhere to go, then the
  page scrolls again; a sideways trackpad gesture is left to the browser;
- `activeKey` brings a clipped active tab into view. Overflow is measured again on resize, on a font
  load that changes a tab's width, and when the tabs change.

### `DockTabs`

- Decision #680 — the docking page-tab bar the `/[handle]` profile and `/home` share: link tabs with
  an optional leading glyph, `aria-current="page"` on the active key, an underlined strip on one
  hairline in flow that becomes a floating content-width glass pill (`.ui-docktabs__pill`, chrome
  glass on a `::before` underlay plus `--elevation-medium`) once it reaches its pinned line;
- the line is the host stylesheet's `--ui-docktabs-top`, `--ui-docktabs-bleed` runs the hairline
  gutter to gutter, a zero-height sentinel and the bar's computed `top` decide the stuck state (CSS
  has no `:stuck`), `resettleOn` re-measures after a band reveal that moves the page with no scroll
  event, an optional `end` slot (Decision #718) holds a page utility flush to the strip's inline end
  on the tabs' line — absolutely placed so the tabs stay centred, the strip reserving its width on
  both sides (`--ui-docktabs-end-size`; below 40rem on the end side only, the tabs start-aligned
  with a tighter inset and gap so three fit), faded out while stuck and instant under both
  reduced-motion channels — `onNavigate` hears a tab before the browser follows it;
- the transition moves only `border-color`, `opacity` and `box-shadow`, so CLS is 0;
- **`rail`** (Decision #776) is the one section nav of a form page — the project setup form
  (`SetupSectionNav`) and the listing editor (`EditSectionNav`): above 52rem of its nearest size
  container (the host gives an ancestor `container-type: inline-size`) a sticky vertical rail beside
  the form, ink plus a leading 2px mark, no glass; at or below it the strip above, pinned under the
  middle-nav header band (`--shell-midnav-header-h`), docking into the same glass pill `/home` uses.
  No sentinel (the rail is a grid item beside the content), the stuck state read from the bar itself,
  the active row `aria-current="location"`; `dockedStripBottom(bar)` gives a host's in-page jump the
  docked strip's lower edge so a section lands below it, `0` while the rail is the column;
- **`pending`** (Decision #781) on an item marks a section that still needs something: a
  `--warning` dot on the corner of its glyph, or after its label when it has none, plus the given words
  for a screen reader ("Basics, not finished"). It is placed absolutely, so it appears and goes with no
  shift;
- a strip that does not fit scrolls between chevrons (`TabScroller`); the wide `rail` has none;
- `DockTabsPlaceholder` draws the same bar in a loading skeleton — same geometry, `aria-hidden`, no
  links, nothing active — and carries the stylesheet with the island that draws it.

### `TabStrip`

- The one tab strip of every middle-nav surface, Decision #324: `tone="header"` — the header band's
  centred strip, link tabs with `href` (`aria-current="page"`) or in-place `onSelect` tabs — and
  `tone="lane"` — the start-aligned strip that fills a lane row, in the header tone's type, hover
  and focus states (`--text-sm` · `--fw-semibold`, Decision #366);
- the active label and glyph are `--primary` in light and `--on-surface` (white) in dark — one
  `--ui-tabstrip-active-ink` token, declared on the strip and its portalled picker — and the 2px
  active underline is `--primary` in both;
- when it no longer fits — `header`: the centred strip would reach the trailing tray, `lane`: it
  overflows its own track, both MEASURED on a hidden copy by a `ResizeObserver` and decided in pure
  `core/tab-strip.ts` — it collapses to the active tab as a tier-5 ghost dropdown (`Button` `text` ·
  `secondary` · `sm` · `rounded`, the active ink on a neutral `--btn-accent: var(--on-surface)`
  hover, a caret, a `Popover` picker of every tab) between two ghost icon-only chevrons that step
  circularly, links on a link strip, each with a portal `Tooltip`;
- for a `MiddleLane`, Decision #782: an item's `shortLabel` is the word its compact state shows, `tips`
  names a tab in a portal `Tooltip` while its words are folded away, and a strip the stylesheet stacks
  into a column never collapses, takes the up and down arrows and sets `aria-orientation`;
- on a phone a tab is at least 44px wide, and a lane tab answers a 44px-tall area round its word; a
  crowded band may drop the chevrons there, as the project setup and workspace bands do, because the
  dropdown and its swipe reach every tab;
- a horizontal swipe on the dropdown steps too; a lane strip under 8rem drops the chevrons; one tab
  shows nothing; an item's `lockedReason` keeps a tab visible but locked — an `aria-disabled` button
  in the `--fld-disabled-mix` ink, no underline, its glyph shown at every width, its reason in a
  portal `Tooltip`, a disabled picker option, skipped by the chevrons, which hide when no other tab
  is open — §D.4.

### `MiddleLane`

The one anatomy of a middle-nav lane, Decision #782. New and migrated lanes use it; the parts under
Lane chrome that it replaces (LaneHead, LaneFooter, LaneFooterSlots, LaneList, LaneCreateButton) stay
for the lanes that have not moved.

- **Header, body, footer.** The header is `tabs` first, then `context` (a `LaneBackLink`, an entity's
  name), then `search` with its `tools` (icon-only filter and sort). The body is the only scroller,
  never sideways. The footer is `footnote` (one block that is not a control, the Files storage meter),
  then the actions: `collapse` and `settings` at the start, `secondary` and `primary` at the end (Decision
  #785). The rail stands that row on its end, the primary on top. A zone with nothing in it is not drawn.
  In a window at most 640px tall the rail scrolls as one column with its footer held in view, because the
  toggle there is the one way to open the lane (Decision #806).
- **Tabs** are links (`href`) or in-place (`onSelect`); with a `panelId` the body becomes the
  `role="tabpanel"`, and with `controls` they switch the region of that id beside the lane instead
  (Decision #785). Every tab needs an `icon`, which is all the rail shows of it. Past three tabs the open
  state shows icons too, and only the active tab keeps its word.
- **`filters`** is a row of quick filters under the search. It wraps, and folds away in the compact and
  rail states, so the filter popover's `active` must count what it holds.
- **`search`** is an icon in the rail that reopens the lane on its field, given a `collapse`.
- **`primary`** is the solid teal pill (`Button` primary, `rounded`): full label when open, `shortLabel`
  when compact, a circle under 200px and in the rail. **`secondary`** is the `structural` circle, black
  in light and near-white in dark, with an optional corner `count` and a `pressed` state that fills it
  teal. **`settings`** is a ghost circle after the close toggle. **`collapse`** is that toggle,
  first in the row and at the same spot on the screen in every state that shows it; a compact lane with all
  three actions has no room for it, and the handle shuts the lane there.
- **An action** runs `onClick`, follows an `href`, opens a `menu` of `LaneCreateMenuItem`s, or opens the
  consumer's own overlay through `popup.triggerRef`. Every one is a `--shell-lane-action` (36px) square
  target, and one element in all four states, so closing the lane never drops focus or an open menu.
  One that cannot run here takes a `lockedReason`: it stays, disabled, and its tooltip says why.
- **`rail`** replaces the body in the rail, for content with no icon-only form. `LaneRow` and `LaneEmpty`
  have one. Words a state folds away stay in the accessible name and show in a `Tooltip`.
- Outside a splitter (a phone's drawer) it draws its open state without the close toggle.
- `useLaneState(ref)` gives the state to script, for which side an overlay opens on. Layout never reads
  it: it is right only after mount, the attribute from the first byte.

### `LaneRow`

A row of a `MiddleLane` body, Decision #782: a link (`current`) or a button (`pressed`) with its `actions`
beside it, never inside. Rail: `leading` alone. Compact: one line of `label`, with the `leading` kept by
`compactLeading` where rows are told apart by a face or a logo. Open: `leading`, `label`,
`subtitle`, `count`. Expanded: a two-line `preview` in place of the subtitle, and inline `meta`. In the rail and
compact states a `count` is a dot (§D.1), and `hint` puts it into words.

### Lane chrome

LaneHead, LaneFooter (+LaneFooterActions), LaneFooterSlots (the one footer contract of a lane,
Decision #775: `[collapse] [context utilities] [optional secondary action]` — the collapse toggle
leads, the icon-only utilities (settings, incoming requests) and at most one secondary action (an
acting switch, a tier-4 button) share the trailing cluster, and it never holds a create; a lane may
keep one designated block of its own above it, never a control — the Files storage meter), LaneList, LaneBar, LaneTabs (the `TabStrip` `lane` tone
in its `role="tablist"` form; a tab may carry an unseen-activity `dot` with its count spoken through
a visually hidden `hint` — §D.1, a dot never a count; Arrow keys · Home · End move a roving tab
stop, RTL-aware; an optional `panelId` gives each tab the id `{panelId}-tab-{value}` and
`aria-controls`, so a section panel can name itself with `aria-labelledby` — the Members tab's
Members · Requests · Invitations, Decision #136), LaneBackLink (the lane head's one way back to its
parent surface — the `/projects/[id]` sidebar, the `/catalogue/[id]` outline and the team/business
console all render it, never a local `__back` pill: `.ui-lane-back`, a quiet `--radius-full` link of
the registry `chevron-left` at `--icon-sm` + the word "Back" at `--text-sm`/`--fw-medium` in
`--text-secondary`, hover and keyboard focus both tint `--surface-2` with `--on-surface` ink, a
§B.12 scale-only press removed under both reduced-motion channels; the destination is spoken in
`label` ("Back to all projects", which must contain the visible word — WCAG 2.5.3) and shown in a
portal Tooltip; the chevron mirrors under `:dir(rtl)`, and in the compact and collapsed density
bands the word folds away to a 32px chevron), LaneCreateButton (a lane's ONE primary action, in
one of two presentations. `presentation="icon"` (Decision #775) draws it as the head's accent
`LaneIconButton` (`.ui-lane-create-icon`, `--primary-ink`, named by `aria-label` and a portal
Tooltip, `tooltipPlacement` default `bottom`) at the END of the lane's search row, after its filter
and toggles — and, in a collapsed rail, at the top of the rail, where the expanded head has it. It is
for a lane not on `MiddleLane` whose footer holds no create (`LaneFooterSlots`); no app lane draws it
since Decision #789. The default
`presentation="pill"` is the tier-2 monochrome pill — `.ui-lane-create`, the §B.8.1 tier-2 / §D.7.7 inverted pair `--on-surface`
fill · `--surface` ink, the same tone as `<Button structural>`, so it swaps with the theme by
construction; its pill stands as the lane surface's own shape (§B.8.4); the §B.12 zero tonal step
with the border-ring hover in `--surface` and a scale-only press, removed under both reduced-motion
channels; the label folds away in a collapsed splitter; `href` renders the same pill as a link — a
create action that lands on another page is an `<a>`, never a button that assigns `location`, as
`LaneIconButton`'s `href`. Projects, Files, Catalogue, Calendar, Messages, Teams and Businesses
have moved to `MiddleLane` and draw neither presentation, Decisions #785, #789), LaneCreateMenu (the
popover a `LaneCreateButton` opens when a lane creates more than one kind of thing; it takes
the button's `presentation`, and in the head (`icon`) it opens `bottom-end`, from the footer
`top-end`; `.ui-lane-createmenu`, a
section-header "Create" caption over glyph-led rows that carry the label only, never a description;
a row runs `onSelect` after closing the popover, or with `href` is an `<a>` to the page whose create
flow mounts the modal; its panel is `LaneMenuPopover`, which a `MiddleLane` action's `menu` opens too), LaneSearch (the `sm` field shell — `--fld-h-sm` tall, `--fld-r-sm` corners,
`--fld-fs-sm` type, glyph inset `--fld-px-sm`; unfilled at rest and in focus, a solid `--surface-2`
step on hover, the glyph and placeholder naming it and a `--primary` edge marking focus — Decisions #330, #346;
an `inputRef` for a host that focuses it, and an optional `hint` drawn as a trailing `aria-hidden`
`Kbd` `sm` chip, hidden while the field is focused or holds text and under `hover: none` — Decision #418,
where the app renders every lane's search through `LaneSearchField` so Ctrl/Cmd+Shift+/ reaches it),
LaneIconButton (square on `--fld-h-sm`, so every action beside a `LaneSearch` in a `LaneBar` shares
its block size — Decision #346; `href` renders the same control as a link — a destination is an
`<a>`, never a button that assigns `location`; hover and the engaged state `data-on` are a solid
`--surface-2` fill with `--on-surface` ink, the engaged glyph taking a 16% `currentColor` fill; the
`--accent` modifier keeps a `--primary` glyph and hovers to `--surface-2` — §B.4.2, no translucent
wash; `fillWhenActive` draws the engaged state as a solid `--primary` / `--on-primary` fill instead,
glyph unfilled (`.ui-lane-iconbtn--fill-active`) — for a link whose destination is a distinct mode,
the lane footer's Edit project, Decision #163), LaneToggleRow, LaneSection(+LaneSections) (its
header is the §A.4 section-header register — `--text-xs`, uppercase, `--fw-semibold`,
`--tracking-wide` — Decision #220; an optional `href` makes the title a link to the section's own
page (`.ui-lane-section__link`, `--on-surface` ink on hover and while `current` sets
`aria-current="page"`, no underline) and the chevron a separate `aria-expanded` toggle named by
`toggleLabel`, so following the title never folds the section and folding it never navigates — the
team lane's Catalogue, Decision #316), LaneCollapseButton (stationary: docks to the `.ui-splitter`
block-end/inline-start corner, centred on `--shell-lane-rail-w`, so render it in BOTH the expanded
footer and the collapsed rail and the two share one hitbox), LaneEmpty (`EmptyState` at its `xs` size,
centred in the lane's body, with optional `actions`; the rail keeps its glyph alone — Decision #782) —
the shared middle-nav lane control set every lane surface composes.

### Lane filter

- Decision #323: LaneFilterPopover — the ghost Filter trigger beside a lane's search, a `--primary`
  dot and "Filters (N active)" while anything narrows, the dot a drawn number only in a compact or closed
  lane, which has folded away the filters it counts (Decision #785), opening a solid
  `--surface` panel of a heading with Reset, an optional `LaneFilterSortSpec` row on `SortControl`,
  and the consumer's facets, each a LaneFilterFacet — a section-header caption above its control;
- LaneFilterIcons — icon-only multi-select ghost toggles named by tooltip + `aria-label`;
  LaneFilterChoices — worded multi-select, or `single` as a radiogroup; LaneFilterCombo — the team /
  workspace tag selector;
- every change applies live and no facet carries a count — the one filter popover `/catalogue`,
  `/projects` and `/messages` open;
- on a phone (`max-width: 767px`) every control in it is 44px each way (§A.7.3), and the panel ends at the foot of
  the screen and scrolls inside, where from 768px up it may run past the foot (`allowOverflow`). The
  calendar's own filter and "Show on the calendar" panels wear `.ui-lane-filter`, so they follow.

### `Menu`

Popup panel body-portalled at a stack slot.

### `ContextMenu`

body-portalled at a stack slot, so a right-click over a Dialog/Drawer is neither clipped nor
re-based and Escape closes only it; a right-click inside its panel never reaches the browser, and
its `global` binding yields to a card surface that took the event — Decision #222.

### `ActionMenu`

- The kebab/action-menu primitive, whose `MenuItem.content` puts custom content in the keyboard
  ring, Decision #395; a `locked` row stays live and in the arrow ring, so its command can open the
  host's explanation, and wears a trailing lock glyph in `--on-surface-variant` ink with its
  `disabledReason` in a Tooltip and a hidden reason line, while a `disabled` row is inert
  (`rowAccess` in `navigation/core/menu-tree.ts` decides which);
- `glyph` puts a domain glyph VNode in the icon slot and `ariaLabel` overrides a row's name, so a
  locked wallet row reads its label then ", unavailable" (§B.6.5, WP4) — and, given a `surface` (the
  card or list item, a ref or getter), that entity's right-click menu too: `contextmenu`, the
  ContextMenu key and Shift+F10 on the surface open the SAME model at the pointer or under the
  focused element, with focus returned to its prior holder;
- editable text, any live text selection on the page (Decision #521), Shift+right-click and an inner
  surface keep the browser's menu; a right-click inside any open panel is swallowed; `trigger` is
  optional for a context-only surface such as an Explore card.
- `linkActionItems` builds the browser utility rows Open · Open in new tab · Copy link · Share ·
  Save, only those that work (`save.lists` makes Save a split row whose submenu saves into a named
  list, Decision #520), and `composeMenu` stacks row groups — every card or list item with actions
  adopts this, never a per-component `contextmenu` handler, Decision #222;
- a card or list item's link rows are ONE split `linkOpenItem` row with `copy: false` and a
  top-level Copy link row right below it, then the caller's Share · Save, never flat Open / Open in
  new tab rows;
- where a plain row already opened that page (a listing's Edit, a member's View profile) that row
  becomes the split row, so no menu offers two ways to the same page — project, Explore,
  conversation, listing, workspace and member cards and the workspace header kebab, Decision #373;
- `linkOpenItem` builds one SPLIT link row — pressing it (click, Enter, Space) opens the page,
  hovering it or ArrowRight unfolds Open · Open in new tab · Open in new window (`openInNewWindow`,
  a popup-style window — the web has no full-window, tab-group or private-window API) · Copy link
  (`copy: false` leaves Copy link to the host, which lists it beside the row), and a touch tap
  unfolds it;
- any row with both `items` and its own `url`/`command` is split;
  `MenuItem.submenuOn: "contextmenu"` makes a submenu open only on a right-click on its row (or
  ArrowRight / the ContextMenu key) — no caret, hover does nothing, a press or tap runs the row
  (Decision #372);
- `surfaceExclude` (a selector, or a test given the target and the pointer) leaves chosen descendants of a `surface` — the header bar's links,
  buttons and fields — to the browser's own menu; every `url` row, split parents included, is an
  anchor so a middle-click opens a new tab;
- `MenuItem.image` draws an `Avatar` (initials for `null`) in place of the icon; rows may change
  while open (a list read on demand) and focus returns to the first row if they replace the one
  holding it;
- a getter `surface` is read only while open, so it may touch `document` — the shell's header and
  rail right-click menus, Decision #370; a `Popover`-contract trigger render-prop opening a
  portalled `role="menu"` whose parent rows cascade into flyout submenus — every flyout its own
  `BodyPortal`, `right-start` flipping and clamping into the viewport, owned by its parent row so
  presses inside never dismiss;
- roving focus over readable rows (disabled ones included, their `disabledReason` in a Tooltip +
  `aria-describedby`), typeahead, Right/Enter/Space open onto the first child, Left/Escape close one
  level through the shared escape stack, Tab closes all;
- mouse hover-intent with a safe-triangle aim test, touch taps toggle; `danger`/`hint`/`emptyLabel`
  rows; pure logic in `navigation/core/menu-tree.ts`;
- a `choice` row is a `menuitemradio` or `menuitemcheckbox` with `aria-checked` and a trailing tick
  whose place is held while it is unticked, and a `keepOpen` row runs with the menu left open, so
  several filters are set in one visit (Decision #784);
- an open menu closes when the scroller that holds what it opened from moves (a carousel elsewhere
  leaves it), when the window loses focus, and when the pathname changes; a sort or filter written to
  the query leaves it open (`useDismissOnLeave`). A right-click a menu takes stops there, so nothing
  around it opens a second one;
- `model` may be a function, read as the menu opens and on each redraw while it is open;
- `useActionMenu` is the same menu without the render-prop: `surfaceRef` for the item, `triggerProps`
  to spread on its kebab, `menu` to render once. The caller re-renders as the menu opens, so a long
  list keeps the component;
- `menuActions` builds the standard verbs, `open` · `openInNewTab` · `openInNewWindow` · `copyLink` ·
  `edit` · `duplicate` · `archive` · `delete`, so a label, an icon and the danger role are written once;
  `composeMenu` puts the dividers between the groups.

### `CanvasContextMenu`

- What a right-click on a page's empty space offers (Decision #784): an ActionMenu with no kebab, on a
  `surface` that is `"canvas"` (the page's `<main>`), `"lane"` (the middle-nav lane) or an element of
  the page's own;
- background only (`isBackground`, `navigation/core/context-surface.ts`): links, buttons, fields,
  media, draggable things, text under the pointer and anything inside an item with a menu of its own
  are left alone, and `data-no-canvas-menu` opts an area out. Blank space beside a paragraph counts as
  background; the words do not;
- `canvasMenu({ create, sort, filter, view })` orders and divides the rows, and `canvasActions` builds
  them from the surface's own state: `sortBy` (a lane's `LaneFilterSortSpec` fits as it is), `filter`,
  `choice`, `layout`, `toggleLane`, `refresh`. An empty model leaves the browser's menu;
- it wraps nothing, since a wrapper would miss the region's padding and break its flex column: render
  it once in the page's own island;
- every row must also be reachable from a visible control. A right-click is a shortcut that touch
  never finds.

### `TabMenu`

- Tablist mode takes an optional `panelId`: every tab names that one `role="tabpanel"` in
  `aria-controls`, completing the WAI-ARIA tabs pattern — §D.9; an optional `id` fixes the root id
  so tab `i` is `{id}-tab-{i}`, letting a panel in another hydration root name its tab in
  `aria-labelledby` — the catalogue workspace's header band and canvas;
- every tab compresses on press, `scale(var(--btn-press-scale))` on `--dur-press`, removed under
  both reduced-motion channels — §B.12, Teams L2 review; a tab's count `badge` is set in
  `tabular-nums` at `--text-2xs` / `--fw-semibold`, so a count that changes never reflows the strip
  — §A.4, Teams R1 visual.

### `TabView`

+TabPanel. A bar that does not fit scrolls between chevrons (`TabScroller`), as `TabMenu`'s does; the
`scrollable` prop is gone.

### `Paginator`

Alias Pagination.

## Menu surface + row

_Decision #364, §B.4.3._

`.ui-menu-surface`, `.ui-menu-item` (+ `__icon`, `--danger`) and `.ui-menu-separator` live in
`@projective/ui/styles` beside `.ui-anchored`, with the `--menu-radius` · `--menu-inset` ·
`--menu-item-radius` · `--menu-item-fs` · `--menu-item-tint` tokens. Every anchored panel on this
roster wears the surface — Popover, HoverCard, ConfirmPopup, ActionMenu, Menu, TieredMenu, Menubar
(panel + mobile), ContextMenu, MegaMenu, Select, MultiSelect, AutoComplete, TagCombobox, TreeSelect,
CascadeSelect, DatePicker, DateTimePicker, MonthPicker, ColorPicker (floating), SortControl,
SplitButton, LaneFilterCombo, the calendar and Gantt popovers — and the action rows of ActionMenu,
Menu, TieredMenu, Menubar, ContextMenu, MegaMenu, SplitButton, TabStrip's picker and LaneCreateMenu
are `.ui-menu-item`s. A new dropdown takes both classes and declares no surface or row of its own; a
row is 44px on a phone from the same two classes (§A.7.4).

## Implementation status: layout

**Implementation status:** `layout` is built and consumed by the app — Box, Container, Grid, Row,
Column, Stack, AspectRatio, Divider, Separator (`packages/ui/layout/`, zero-JS server components;
token-only BEM; `--space-*`/`--container-*`/`--font-*` tokens added to `styles/index.css`).

## Implementation status: navigation

`navigation` ships the **nested shell layout engine** (Part D): AppShell (Red) → MiddleNav (Blue) →
PageCanvas (Green) with the ShellFrame exposed-corner curvature (top-left always; bottom-left when a
parent track remains), persona/device gates (guest/mobile hide the sidebar and switch the top bar to
a `--glass-blur` glass header). `MiddleNav` is a three-row frame carrying optional route-filled
**`header`** (`.ui-middle-nav__header`, sticky at `--shell-topbar-h`, token
`--shell-midnav-header-h`) and **`footer`** (`.ui-middle-nav__footer`, sticky at `bottom: 0`) bands
flush against the lane; each collapses to zero when unset (see §D.4, Decisions #29/#31). Plus
ShellTopBar, ShellSidebar, NavItem, Link, the `MiddleNavSplitter` and `MobileMenu` islands, and the
`useSplitter`/`useFlushBottom`/`useMediaQuery`/`useTabletShell`/`useFoldPane` hooks (`packages/ui/navigation/`, wired
into the app's group layouts). Shell tokens (`--radius-container-lg`, `--glass-blur`, `--shell-*`) added to
`styles/index.css`. The **wayfinding atoms** now ship alongside the shell (`navigation/islands/` +
`components/`): Menu, Menubar, MegaMenu, TieredMenu, PanelMenu, SlideMenu, ContextMenu (cascading
submenus over the shared `MenuItem` model + `navigation/core/menu.ts` helpers), ActionMenu (the
portalled kebab menu app surfaces adopt instead of a hand-built `Popover` + `role="menu"`; its
open-path, key-resolution and hover-aim logic is the pure, unit-tested `navigation/core/menu-tree.ts`),
CanvasContextMenu (the same menu on a region's empty space),
Breadcrumb, Steps,
TabMenu, TabView (+TabPanel), and Paginator (alias Pagination) — full WAI-ARIA menu/tab/menubar
keyboard models, `useFloating`/`useDismiss` anchoring, and reduced-motion ink-bar transitions.

## Shell overhaul

_Part D four-profile matrix._

`NavItem` drops the native `title` (the collapsed rail wraps items in the real `Tooltip`,
`placement="right"`) and gains a `dot` update-indicator (pulsing dot, no count; state folded into
`aria-label`). The interactive rail is an **app island**
(`apps/web/features/shell/islands/ShellSidebar.island.tsx`) composing the package `ShellSidebar`
frame

- `NavItem` + `Tooltip` + sub-menus — it owns the cached collapse preference (via the app's
  `storage-keys.ts`, pre-painted through `:root[data-sidebar]`; a tablet always draws the slim rail,
  with no toggle, Decision #806) and the Projects, Catalogue, Teams,
  Businesses and Wallet sub-menus (Decision #786, `shell/shell.md`). The package draws them from
  `.ui-sidebar-group` (`__row` · `__caret` · `__panel`) and `.ui-sidebar-sublink` (`__mark` · `__dot`,
  `--active`, `--quiet`); the `--ui-sidebar-group-*` properties open one. New shell tokens: `--radius-2xl/-3xl`, fluid `--radius-container-lg/-xl`,
  `--hairline`, `--shell-nav-block`. `MiddleNavSplitter` no longer hardcodes its persistence key —
  the app wrapper passes `LocalKeys.MIDDLE_LANE_WIDTH` so the package stays portable.
