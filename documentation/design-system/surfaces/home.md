# Home

The `/home` command center, its tabs and its loading states.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## D.14 Home tabs — the band and the tabs stay, the body swaps (Decision #709)

Moving between Home's three tabs (Overview · Analytics · Activity) swaps only the body below the
tabs. The band stays mounted (greeting, status, account facts, its avatar and status islands), and
so do the docked tabs. A swap starts from a tab, or from Back and Forward between tab entries. The
parts are listed in §C.1.

- **At once.** The tab strip points at the destination as the swap starts.
- **After 180 ms.** A swap whose answer has not arrived takes the old body out of the flow and draws
  the destination tab's skeleton in its place. A quick answer shows no placeholder.
- **The end.** The arriving body takes over, the polite status names the tab, and focus moves to the
  body's first heading when the swap took it from the old body.
- **Full loads.** An Activity filter, "Older activity" (`?before=`), the chart's window
  (`?range=`), and every link off Home: none of them is a tab, so none is swapped.

## The full-width hero top bar and the five-status model

_`features/home` · `features/workspaces` · `features/shell`. Decision #718._

- **The full-width hero top bar and the five-status model.** `HomeBand` and `ConsoleHero` share one
  `.home-acts` grid (`minmax(0, 1fr) auto minmax(0, 1fr)`) spanning the page: the status pill at the
  far inline start (`HomeStatusControl`; empty on an entity), the acting-as pill or Act as
  true-centred, the `···` kebab flush to the inline end under a `Tooltip`.
- The islands draw their cells inside `.home-acts__pair` (`display: contents`).
  **ConsoleHeroActions** (island) is Act as plus the console kebab (`heroMenuRows`: View public page
  · Edit profile · Team ⁄ Business settings, each only where the viewer may open it).
- The identity (avatar, title, MetaLine) stays centred at `--home-band-max`, and the status never
  sits in the MetaLine. **HomeDockTabs** takes `settingsHref` and draws Settings in `DockTabs`' new
  `end` slot: icon-only, `Tooltip`, `aria-label="Settings"`, and a full load.
- **UserStatusPicker** opens with the **Sync with calendar & working hours** `ToggleSwitch` (its
  hint says what the sync reads now), then the five statuses as a radio group with the one showing
  now checked. Auto is gone.
- **UserStatusTrigger** and **HomeStatusControl** always name a status (`ownStatusReading`:
  Available when unread), never "Set a status". The working-hours link reads "Working hours".

## The `/home` command center

_feature components, Decisions #633, #676, #677, #680._

`HomePage`
(`features/home/components/`) is one page over three addressable tabs, `/home`, `/home/analytics`
and `/home/activity`, all read by the one `loadHomeData` view-model, so no island reads anything.
It is a single-rail surface: the `(dashboard)` layout's `laneFor` returns no section lane for
`/home*`, so the canvas sits beside the global rail. Since Decision #680 the body is an
**asymmetric two-column bento** that `/wallet` shares. Since Decision #718 `.home` spans the whole
canvas, so the top bar's cells and the tab row reach its very ends, and the cap moved to each tab's
body root (`.home-overview`, `.home-analytics`, `.home-activity`): `--home-max` (72.5rem, the
brief's 1160px) less the two gutters, with `margin-inline: auto`, one column until the page's own container is 56rem
wide, then `minmax(0, 1.65fr) minmax(0, 1fr)` with a `--space-5` / `--space-6` gap. Its gutter is
`--space-4`, becoming `--space-5` from 40rem, a viewport query because `.home` is its own
container.

**The header (`HomeBand`).** A full-width top bar over a centred identity held to
`--home-band-max` (45rem, the brief's 720px). The top bar spans the canvas end to end, inside
the page's gutter (Decision #718): one `.home-acts` grid, `minmax(0, 1fr) auto minmax(0, 1fr)`, centred on the block
axis, so the pill centres on the page whatever its neighbours' widths. Below 30rem of container the
status and the kebab keep the first row's two ends and the pill takes its own row. The
`HomeHeaderActions` island draws the centre and end cells inside `.home-acts__pair`
(`display: contents`), so they are the grid's own items beside the server's first cell:

- **Far left, the status pill** (`HomeStatusControl`, `.home-status`, size `sm`): the person's
  status now (dot · word · "until …" · the note clipped at 12rem) opening the status picker, whose
  first row is the **Sync with calendar & working hours** switch. It always names one of the five
  statuses, Available when nothing says otherwise, never "Set a status". Where nobody here may change
  it (a 13–17 account) the cell is a dot and its word in `--text-secondary`, not a pill; an entity's
  home and console leave the cell empty, as an entity has no status.
- **Top centre, the acting-as pill** `[avatar] Personal · £0.00 ▾`: a neutral outlined, rounded
  `Button` (the primitive owns the contour, press scale and focus) opening an `ActionMenu` of the
  principals grouped Personal · Teams · Businesses, then "New team" / "New business" and "Open
  wallet" (`switcherModel`). The balance is the context wallet's available figure in `MoneyView`
  pinned to its currency, so screen sharing masks it; a 13–17 account's pill carries no balance.
- **Far right, the `···` kebab**, flush to the inline end: a neutral outlined, rounded, icon-only
  `Button` at `--fld-h-md` (40px) under a `Tooltip` ("More actions", closed while the menu is
  open; no native `title`). Settings left the band for the tab row (below). The kebab's `ActionMenu` (`homeActionModel`) lists New project ·
  New service · New proposal (a seller; it starts at the open briefs) · Set availability · Settings
  ("Workspace settings" on a team or business). The band itself is that menu's `surface`, with
  links, buttons, menus and the tab list excluded: a right-click, the ContextMenu key or Shift+F10
  on the band's empty space opens the same rows at the pointer, and the kebab is its visible,
  keyboard-reachable twin. **+ Create left the band** (it is the menu's first rows), and so did
  "At a glance": the balance is in the pill, the rest in Analytics.

Under the corners the identity is centred. `ProfileProgressAvatar` (the setup ring, its pip the
derived availability) links to the profile. The greeting, in the display register, links to the
profile too: "Good morning / afternoon / evening, <first name>" on the viewer's own clock
(`greetingAt`, `greetingName`); "Welcome back" covers the small hours and an unreadable zone, and
an entity's home shows the entity's name instead. Its `VerificationStampBadge` follows the name.
Then ONE centred `MetaLine` of facts: `@handle` · standing · client trust. The status is never in the line (§B.11, Decision #718): it is the top bar's first cell,
its dot the avatar pip's shape, so hue is never the only channel. The avatar link is
`tabIndex=-1` and `aria-hidden`, so the name is the one profile stop.

**The Reliability Index ring** (Decision #767, `HomeReliabilityRing`, `.home-reliability`) sits under the
facts line, on a seller's home only: the person's or the team's, never a buyer's, a business's or a 13–17
account's. One quiet, borderless button at `--fld-h-md` holds a 28px `ProgressRing`, the percentage
(tabular) and "Reliability". The percentage rounds down, so a score short of a rung never reads as having
reached it; it reads "New" with an empty ring until the first completed stage. Pressing it opens a
`Popover` (`.home-reliability-pop`, 22rem): the figure in the display register, a MetaLine with the rung
and what the next one needs, then one `ProgressBar` per part that weighs anything, each with its score,
how much it counts and "Starting figure until you have 5 deliveries" where that applies (a part with
nothing to score yet reads "None yet" and when it starts adding points, never 0%), then
**How the Reliability Index works** to `/help/reliability-index` in a new tab. Neither the arc nor the
bars are transitioned. The words are the pure `home-reliability.ts`; every figure comes with the header's
own wallet read, so it costs no extra query.

**The tabs dock.** Overview · Analytics · Activity are the `HomeDockTabs` island: the `/[handle]`
profile's docking bar, `DockTabs` (§C.1), with a leading `Icon` per tab. It is a direct child of
`.home`, never of the band, because a sticky bar pins only inside its parent; in flow it is an
underlined strip on one hairline that spans the gutter (`--ui-docktabs-bleed`), stuck it is the
floating glass pill. **Settings sits on the tab row's inline end** (Decision #718): `DockTabs`'
`end` slot holds a bare icon-only `secondary` `text` `Button` (`settings`, no circle) under a `Tooltip`
with `aria-label="Settings"`, linking to `/settings`, or the console's settings on a team or
business (only for a viewer who may open them). It is a full load, never the in-place swap
(`f-client-nav=false`), and it steps aside while the bar is stuck. Below 40rem it is not drawn at all (Settings stays in the
kebab and the account menu), and the tabs centre as they did before the slot. A 13–17 account has no Analytics tab, and its `/home/analytics` answers 303
to `/home`. The tabs swap only the body below them, in place (Decision #709): §D.14 has the
behaviour, and the parts are listed under "Home's in-place navigation" below.

**Tiles and empties.** Each region is a `HomeSection`: an overline title (label register), at most
one tier-5 link, then the body. Every region is a **tile** (`tile`): one solid `--surface-1`
step with the console card tokens (`--card-pad`, `--card-radius`), no border — Active work
included, its projects hairline rows inside the tile rather than cards (Decision #715, so the tile
never holds a card, §B.9.7). An empty region is **icon-led** (`HomeEmpty`): a 36px circular badge
on the next tonal step (`--surface-2` in a tile, `--surface-1` on the canvas) holding the region's
glyph, a one-line title, at most one short line (`text` is optional, and most regions omit it) and
at most one tier-5 action link. What a region is for is its heading's **`?` hint** (`HomeSection`
`hint`, Decision #715): `HomeHint` (island) wraps `HintPopover` beside the overline title in a
`.home-sec__heading` row, the panel portalled and anchored, never a side panel; the same text stays
in the DOM, visually hidden, as the section's `aria-describedby`. The body holds no fill.

**The Overview bento.** The readiness strip spans both columns (`HomeReadinessSlot`): a seller's
`DiscoveryScoreStrip` (Decision #675, demoted to a strip by #677; since #687 it opens the shared
Discovery Score modal rather than a drawer, and the card's gate step is that modal's one fill), a buyer's `HomeSetupStrip` (its drawer holds
`HomeSetupChecklist`, whose highest-priority step carries the one fill through `setupCtaTone`). A
finished checklist shows no strip. Then:

- **Main column.** **Needs you**, one queue: the unread notifications first ("3 unread
  notifications", a `bell` glyph, a tier-5 **Open**), then the urgency-ranked rows (overdue · due
  within 24 h · open), each an `Icon`, a title, a `MetaLine` of project · stage · time remaining
  with any amount in `MoneyView`, and one tier-5 action. Truly empty, it is the `check` empty
  "All caught up" with the way onward: "Explore open projects" for a seller, "Post a brief" for a
  buyer. **Active work**: a tile of up to four `HomeProjectRow`s (Decision #715) — `home-list`
  hairline rows, each a `projects` glyph, the title, role · scope · counterparty (a client's name
  `Obscure tier="omit"` for a seller), the stage rollup and its bar, and Board · Timeline ·
  Discussion on the row's end (under the text below a 34rem container). **Proposals
  and matched briefs** (a seller): In flight ("N awaiting a reply", up to three rows) and Matched
  open briefs (up to three funded projects from `ExploreBackendService.matchedBriefs`, budgets in
  `MoneyView`).
- **Aside.** **Next 48 hours** (rows by day, the room `Obscure tier="omit"`, a tier-5 **Join** once
  the window opens; empty, "Nothing booked"), **Pick up where you left off** (up to three drafts;
  absent when there are none), **In your basket** (a `ScrollRail`, "Proceed to checkout" as the
  link; absent when empty and on a restricted home), and **Your teams** (a personal seller: the
  first few teams linked to their consoles; with none, "No team yet" and "Start a team").

Every Overview figure is a `MoneyView` with no pinned `displayCurrency`, so it reads in the
viewer's display currency, and a converted figure is marked "~" with its origin (Decision #677).
Analytics and Activity keep the account's own currency, because they total ledger amounts.

**The Analytics bento (`HomeAnalyticsView`).** Real reads only; anything not measured says so in
an icon-led empty, never a placeholder number (Decision #680 ruling (C)). A seller's rows:

1. **Figures**, an unboxed `StatTileRow` across both columns: Net earnings (30 days) · In escrow ·
   Profile & listing views (distinct viewers, "Under 3" below the floor of three) · Inquiry
   conversion ("1 of 4 became paid work") · for a person, never a team, **Work in hand**: the day it
   should be finished at their usual pace ("20 Dec", "None"), its meaning behind "?" (Decision #769).
2. **Money in** (`HomeMoneyChart` → the shared `CashFlowChart`, §C.1) over 7D · 30D · 90D · 1Y,
   each window its own address (`?range=`) | **Revenue mix, 30 days** (Staged projects · Services ·
   Digital products, each a `ProgressBar` with its share and `MoneyView`; a line that earned
   nothing is not drawn), **What you pay** (the stage commission's brackets, 12% · 10% · 8%, as a
   ladder, and the product rate as a `MetaLine`; finance-model.md §1.1–§1.2) and **What your Standing
   earns**: the current rung's clearing days in the figure register, the five-rung ladder of clearing
   days and earned placements with the current rung `aria-current="step"`, and what the next rung needs
   (finance-model.md §16.3, Decision #764). The rules that frame both live in each section's `?` hint.
3. **Profile & discovery reach** (distinct signed-in viewers · returning ones over 30 days in a
   MetaLine, plus the listings' impressions · clicks · views; below three viewers, the "Fewer than
   three viewers so far" empty. `org.recent_views` keeps one row per viewer, so no per-day series
   is read: `HomeReachChart` (All · Returning, an `AreaChart` of viewers per day with the returning
   ones as a line) draws only when the read carries a series, and until then the tile says views by
   day are not measured. "Hiring now" is not measured either, so it is a sentence, not a dead
   toggle — gate 11) and **On its way** (escrow due
   and clearing releases by date) | **Top performing** (up to five listings, orders then views) and
   **Standing** (each pillar a ten-segment gauge, `role="meter"`; an unmeasured pillar "Not
   measured yet" over an unlit gauge).
4. **How people find you**, across both columns: Sources (not tracked yet, so its empty says so) |
   Search keywords (the phrases that showed the seller's listings in Explore search).

A buyer sees Active escrow · Available pool · Awaiting approval · Engagements, **Spend** on the same
`CashFlowChart` (Out shown by default), and the bench with its rehire ratio as a `ProgressBar`.

**Activity** is two columns: the stream's tile — the filter strip (All · Escrow & payouts · Stages
& submissions · Team & membership; no money filter on a restricted home), the events by day, each
an `Icon`, a title, a `MetaLine` and a signed `MoneyView`, and **Older activity** (a tier-4
`neutral` outlined link carrying the opaque cursor) — beside a "Full records" aside naming where
each record is kept in full. An empty filter is an icon-led `HomeEmpty` ("No money has moved yet").

Every figure is a `MoneyView`, so Screen Sharing Mode masks the pill's balance, the tiles, the
chart totals, the basket, the brief budgets, the attention amounts and the activity amounts. The
zero-UI `HomeStyleAnchor` island and `HomeHeaderActions` carry `styles/home.css` and the
primitives' sheets (classes `home-*`, token-only, container queries in `rem`). Two tests hold the
gates.

- `styles/home.gate.test.ts` runs the common sheet gates, forbids a four-sided border (every
  contour on Home is a primitive's control), and allows only `--hairline` as a line. In the markup
  it forbids a pill around metadata, raw `<svg>`, a symbol glyph, an inline style, a hand-joined
  middot, a hand-placed fill, a pinned `displayCurrency` on the Overview and an island importing
  server code. It also holds `setupCtaTone` in `HomeSetupChecklist`.
- `components/home-ui.test.tsx` renders the page: no fill in the band and none in the body, one in
  each drawer (read through `loadDrawerContent`); masking and omission under screen sharing; the
  restricted home; the greeting and the two profile links; the top bar's three cells in order, the
  kebab's rows and Settings on the tab row; the status as the bar's first cell, never in the facts
  and never "Set a status"; the bento's
  two columns in order; Needs you against "All caught up"; both readiness strips; the teams empty;
  the analytics bento (the cash-flow chart's window links, the floored reach, the gaps in words);
  the gauges and the ladder; and the Activity empty state. `core/home-header-menus.test.ts` holds
  both menus' rows.

Feature components, not `@projective/ui` roster entries, until a second surface needs them. The
strip itself is the `ProgressStrip` roster entry, the tabs `DockTabs`, the chart `CashFlowChart`.

## Home's in-place navigation

_feature components, Decision #709._

These live in `apps/web/features/home/` and are not roster entries; §D.14 describes the behaviour.

- **`HomeBody`** (component) is the frame all three tabs render in: `.home-frame` (no box:
  `display: contents`) with the persistent `HomeSwap` island and the `home-body` Partial,
  which holds the tab's view. It keys every island in the body by a per-request stamp
  (`homeStamp`), passed down through `HomeStampContext` so the views' deep islands (charts,
  `MoneyView`, `ScrollRail`, the readiness strips) take it too and a swap always remounts them
  (#51). The band and `HomeDockTabs` sit outside it and stay mounted.
- **`HomeSwap`** (island, outside the partial) owns the swap on the shared engine
  (`startPartialSwap`). Its owner rule is `homeTabOf` (`core/home-nav.ts`): one of the three tab
  addresses. It adds a polite "Loading …" line and the tab's skeleton, gives the arriving body's
  first `h2` as the focus target, and sends its events through `partialNavChannel("home")`.
- **`HomeNavSync`** (island, inside the partial) is a hidden marker. On mount it announces the tab
  that arrived and its label on `pj:home-nav`.
- **`HomeDockTabs`** (island, outside the partial) wraps its `DockTabs` in `.home-tabnav` (no box,
  so the bar stays sticky to `.home`), which carries `f-client-nav` because every tab is Home. The
  active tab moves to the destination on `pj:home-nav-start` and settles on `pj:home-nav`.
- **`HomeTabSkeleton`** is a `SkeletonRegion` shaped like the tab, drawn the #697 way: `1em` lines
  inside the real type elements, a tile, card or strip lifting the shimmer pair one step. A region's
  title is drawn as text where every viewer of that side gets the region; a region a read may leave
  out (the basket, a buyer's setup strip) is not drawn. Overview: a seller's readiness strip, Needs
  you, Active work's two rows, a seller's pipeline, the next 48 hours. Activity: the stream tile
  (filters, a day, its events) and Full records. Analytics: the stat row (captions for a seller), the
  cash-flow chart's head, legend and plot, and a seller's reach and aside tiles.

## Skeletons for three client reads

_feature components, Decision #704 (D)._

Each replaces a loading text that showed after first paint. Each is a `SkeletonRegion` of `shimmer`
`Skeleton`s built from the real region's own elements and classes, with `1em` lines inside the real
type elements (#697 (E)). Each shows only after 180 ms of an unanswered read, with no content on
screen. Each host keeps a visually hidden `role="status"` mounted from its first render, which
speaks only while the placeholder is up. Each failure sentence is unchanged.

- **`TimelineSkeleton`** (`apps/web/features/projects/components/`, rules in `timeline.css`) is
  the Gantt's own frame: a `.gantt` region with the rail's `.gantt__lanehead` (its real
  "Stages" ⁄ "Tickets" heading), four `.gantt-lane` rows (dot, label, sub-line, count), the
  `.gantt-head` strip's two rows of cells, and one bar per lattice row in `.gantt__viewport`.
  `ProjectTimeline` draws it while its client read runs, which happens only after a failed
  server read. It uses the board's gate, `useSkeletonGate` (Decision #710).
- **`ConversationContextSkeleton`** (`apps/web/features/messaging/components/`, rules in
  `conversation-context.css`) is the drawer's own column: the counterpart (a 48px disc, name and
  handle lines), the request section (heading beside the real `.ui-tag` box, filled with the
  shimmer, plus the project, terms and sent lines), and a scope section of three body lines.
  Docked on the panel's `--surface-1`, the shimmer pair lifts one step (#697 (F)).
  `ConversationContextPanel` draws it while "Try again" re-reads after a failed server read.
- **`ContactListSkeleton`** (`apps/web/features/messaging/components/`, rules in
  `contact-picker.css`) is five `.msg-picker__row`s (a 34px disc, name and handle, the reason
  line, recency on alternate rows). The suggestions view adds a tier heading line; a search
  result is flat. The rows are inert `disabled` `<button>`s like the live ones, so they keep the
  button's own line box. `ContactList` draws it in place of "Finding people…".

Both messaging hosts gate through `useSkeletonGate`'s `pending` form (Decision #710).
- **`SettingsListSkeleton`** (component, Decision #704 (D)) stands in for a list a section reads
  after first paint: Billing's saved cards (`stg-cards`) and Workspaces' teams, businesses and
  enterprises (`stg-ws`). It is the real list's `ul` and two of its rows, as the swap placeholder
  draws two per card: a `1em` line inside the name and the meta, and a `--fld-h-sm` slot for the
  row's action. It sits in a `SkeletonRegion` named for the list, and inside a page card it lifts
  the shimmer pair one step. The section holds it back with the shared gate
  (`useSkeletonGate`, 180 ms): until the gate opens, the rows keep their space unseen and the
  status is empty, so a quick answer never flashes. A section that first renders while another
  Settings placeholder is still on screen (the swap's page placeholder, the modal's blocks) opens
  the gate at once (`settingsPlaceholderShowing`), so the shimmer carries on through the hand-off
  (Decision #705). Each failure sentence stays as it was.

**The project configuration's live preview, stage structures and contract (feature components,
Decisions #671, #777, #781, #793, #794).** The parts of `/projects/[slug]/details` (`apps/web/features/projects/`).
**`SetupLivePanel`** (island, `styles/setup-live-panel.css`) is the middle-nav frame's right panel
on that one address (`projectPanelFor`, a #129 consumer), docked from 1280px and a right `Drawer`
below it, both opened and closed by the header band's `psu-panel-toggle` (`aria-controls`,
`aria-expanded`). It holds a preview and no field (Decision #781): a `--text-xs` caption
(dropped in the drawer, whose own header names it) over **`ProjectPreviewCard`** and
**`InvoicesSection`**. The card reads like a
page in three parts. The identity is the title (`--text-lg`, clamped to three lines) over two
`MetaLine`s, type · currency and state · visibility: the type is a fact, so it is text and never a pill
(§B.11). The timeline is one line between two hairlines, a glyph and a phrase that truncates. The work
sits under a `--text-sm` heading whose "?" (`HintPopover`) holds the escrow rules, in the shape of the
type. **Task** and **One-off** stand in a `--surface-2` well (`psu-flow__block`), the tonal step the
listing's live card uses: name and price on one baseline, then a Task's `StatusDot` (which differs by
shape as well as hue) with its words, or a One-off's milestones once there are two. **Pipeline** is an
ordered rail of numbered markers joined by one hairline connector on the panel itself, each row a name
(two lines at most), a price and at most one `--text-secondary` cue line. A Task draws a rail for its
checklist only. An unset name or price is a phrase in the secondary ink ("Untitled project", "Not priced
yet"), never a zero or a gap, and figures are `tabular-nums`. A price is the one typed in the form
(Decision #793); Invoices, beneath, adds the service fee and the total. High contrast flattens the ramp, so there
the well keeps its edge as a `--hairline-strong` outline (`CanvasText` under forced colours).
**`InvoicesSection`** (`SetupInvoicesSection.tsx`, `styles/setup-invoices.css`, Decision #794) follows
the work under one hairline: a `--text-sm` heading and a `MetaLine` (what one bill covers · "Nothing due
yet" on a draft) over a `dl` of unboxed label-and-value rows (`bill-rows.tsx`), the total split off by a
hairline, then "See breakdown". A row's rule sits in its "?" (`HelpTip`, a `HintPopover` with a "Read
more" to the help article), never in a helper line. Card processing is a lock glyph and "Covered by
Projective", stated, not chosen. "See breakdown" opens **`FeeBreakdownDialog`** (`Dialog`, `30rem`, a
bottom sheet on a phone, no footer), mounted once for the docked panel and the drawer. It opens with a
`ToggleSwitch`, "Cover seller commission", over a `--text-xs` line that says what the prices now mean:
both of its wordings share one grid cell, so flipping it moves nothing. Under a hairline come the same
rows in three headed parts, Stages (the quoted price muted, an arrow, the raised one, while the switch is
on; a lock and "Locked" on a seated stage), They receive (seller) and Client fee details. That part
scrolls; the client's totals stay under it on `--surface-1` behind a top hairline, "Total you pay" at
`--text-lg` and "First payment · " with the stage it is for, in a `role="status"` so a flip announces
them. The switch writes the form at once. Esc closes an open "?" first, then the dialog, and focus returns
to "See breakdown". **`PublishDialog`**
(`styles/publish-dialog.css`) is what Publish always opens, so the button is never locked or dimmed for a
missing step. While one is open it is the checklist: a check or an empty circle each, "Optional" as
middot meta, an open row a text button (press `scale`), and **Finish setup** as the primary. Either one
closes the dialog and moves focus to the field (`afterOverlay`, which waits for the dialog's focus trap
to let go of the page). With nothing required open it is the confirmation: one sentence on who will see
the project, **`SetupProtections`** (the agreement line with an underlined "View terms" text button and
the protection sentences, the same component the Contract section draws) and what freezes when the first
freelancer joins. The form's section nav marks a section with an open required step on its `DockTabs`
glyph (`pending`). `ContractPreviewDialog` carries **What you pay**, the itemised `Breakdown` (Pay now,
Pay later, Base price, Service fees, total), for the client side only. **`SetupStageSplit`** (Decision #779, replacing `SetupStagePresets`) sits atop
the Stages section once there are two or more paid stages: a `Field` holding a money `NumberInput` for
the Total per ticket (bound to the live sum, committed on Enter or blur), the shared `SplitBar` (no
legend; read-only at a zero total) and one polite status line. It lists no stage (Decision #796): a
stage appears once, in the list below, and its own header (`SetupStageHeader.tsx`) carries what the
split needs. From the left: the grip, the number in its segment's tone (`--psu-tone-1` to `-6`, one
list for the bar and the numbers), the name, and under it one line of meta: what is still missing
("Needs scope"), or, closed, how the scope begins. From the right: remove, the chevron, an icon-only
Hold (32px, outlined when free and `primary` filled when held, "Hold stage price" / "Release hold" in
its tooltip), the amount · share, each an `InlineEdit` that turns into a small `NumberInput` where it
stands, and a small "Personal" switch. A staffed stage's figures are plain text and its Hold gives the
reason it is locked. A refused figure says why under its own row (`role="alert"`). A personal stage is
never a segment, so its number keeps the plain ring and it has no figures. Below 37rem of list the
header is two lines: the name, chevron and remove, then the stage's own controls. After a split is applied, `stageReshapeEpoch` remounts the stage name and price fields, whose
`useControllable` seeds once. The project's currency is a `Note` in Advanced settings ("Priced in GBP. Every
figure on this page is in it."), never a picker. **`ContractSection`**
(`components/setup/SetupContractSection.tsx`, the setup rail's "Contract" entry) is a full-width
lede (the radiogroup's description), then the agreements as one list of full-width rows drawn from
`CONTRACT_OPTIONS` (Decision #778), each a package `ChoiceRow` (Decision #790): one native arrow-key
group, the whole row the hit area, a glyph and a title over a `--text-secondary` line, the chosen row
raised out of the tray with no tick. The standard row's preview is an icon-only `eye` button
(`aria-label` "Preview the Standard Projective Agreement") in the row's `aside`, never inside the label.
Choosing the custom row opens a "Contract PDF" `Field`: the attachments `DropZone`, a file row (name,
size, an `eye` link opening the PDF, a trash `Remove`; it wraps its controls under the name in a
narrow column), "Choose a PDF" (the `AssetPicker` on documents, a non-PDF refused on pick) and
Upload, then the unattached `Note` or, for a file held without a confirmed statement, a `Note` and a
`ActionButton` "Review the statement", or once confirmed a tick and "You confirmed the custom-terms
statement on 12 Dec 2026." as meta, and the escrow `Note`. **`CustomTermsDialog`**
(`styles/contract-terms.css`, `34rem`, a bottom sheet on a phone) comes before any upload, pick or
drop: the file's name in bold in a lede, what a custom contract cannot override as a plain list
(`CUSTOM_TERMS_LIMITS`), the disclaimer as meta, and Cancel · **I understand, attach it**; nothing
is uploaded or attached until it is confirmed. Additional
terms open from an `ActionButton` into a `Textarea` (4,000) with a "Remove additional terms" text
button. **`ContractPreviewDialog`** (`styles/contract-terms.css`) is a `Dialog` at `40rem` titled
with the agreement's label: unboxed parts, each an overline heading over body text or a `dl` of
pairs (one column below 480px), the stages as a plain ordered list with `MoneyView` prices and their
funding line as meta, and the governing documents as links with version and scope as middot meta.
Every figure masks under screen sharing through `MoneyView`. Feature components, not `@projective/ui`
roster entries: all four are this surface's own (the statement dialog is the Contract section's).
