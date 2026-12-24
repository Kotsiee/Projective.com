# Team and business workspaces

The console, its four-zone lane, the header band, the footer rig, permission matrices and invitations.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## B.13 Permission matrices — capability × role grids

A grant table (which role may do what) is drawn with `PermissionMatrix` (`@projective/ui/display`),
never a hand-built table of checkboxes or a wall of toggle switches. Capabilities are rows, roles are
columns, and each cell is one of four states:

> **One role at a time (Decision #320).** A screen whose job is to EDIT roles — the workspace Roles
> module — is a master-detail instead of a grid: a roster of roles (presets, then custom roles, which
> grow downward rather than widening the screen) beside the selected role's capability canvas. The
> canvas groups the role's capabilities by domain (`core/capabilities.ts`) as UNBOXED rows — the name
> in the body register, its description behind a `HintPopover` "?", a warning glyph beside a
> consequential capability — with a `ToggleSwitch` on the inline-end edge, the member drawer's
> pattern. A whole-role lock (a preset, a role ranking above the viewer) is said ONCE, in a
> `HintPopover` beside the role's name, and every switch is disabled; a single row's lock is said
> beside that row. The roster is one line a role (name, a plain tabular count — no pill) and stays
> sticky while the canvas scrolls; the selected role's actions and the save line (`SaveStatus` with
> Auto-save) are the middle-nav footer band's, the catalogue workspace's rig (Decision #321). One role's list of
> switches is not "a wall of toggle switches"; a grid of them across roles still is, and a side-by-side
> comparison of roles stays this component's job. Below a 48rem region (a container query, never the
> viewport) the master-detail becomes a drill-down with a way back.

| State | Fill | Glyph (consumer `IconShell`) | `aria-*` |
| :-- | :-- | :-- | :-- |
| `allowed` | `--primary-tint` | check | `aria-pressed="true"` |
| `conditional` | `--warning-tint` | half | `aria-pressed="mixed"` |
| `locked` | `--surface-2` | lock | `aria-disabled`, `aria-describedby` |
| `off` | the row's own surface | none | `aria-pressed="false"` |

1. **Two channels per state.** Fill and glyph always move together, so the state survives every
   colour-blind overlay and greyscale. The tints are the opaque U1 tokens mixed against
   `--surface-1`, the matrix's own ground — never a mix with `transparent`, never a hatch gradient.
2. **One tab stop.** A roving `tabindex` holds a single cell at `0`. Arrows move without wrapping,
   Home/End go to the ends of the row, Ctrl/Cmd + Home/End to the ends of the grid; Space/Enter
   fall through to the native button. Locked cells (a `locked` state, a `locked` column, or a cell
   the consumer fixed through `cellLock`) are skipped for activation but stay focusable, because a
   reader must be able to hear why a grant is fixed — each is described by ITS reason: the cell's
   own, else its column's `lockedHint`, else the matrix's `lockedHint`. A fixed cell keeps the state
   it draws (a grant the viewer may not make is still "Not allowed", not "Locked"). Sighted, a fixed
   cell is told by its MISSING EDGE — it drops the interactive border — which it keeps under
   `data-contrast="high"`, where every other cell's edge hardens to `--outline`; a consumer that
   fixes cells for a reason the reader must know (a grant they do not hold) says what the missing
   edge means in its legend (Teams C3's Roles matrix carried a "No box: …" line). A header control
   from `columnActions` is its own tab stop, outside the grid. The rules are the pure
   `display/core/permission-matrix-nav.ts`.
3. **Semantics.** `<table role="grid">` with a required `<caption>`, `th[scope=col]` role headers,
   `th[scope=row]` capability headers and `th[scope=rowgroup]` group rows in the section-header
   register. Each `td` is the gridcell and holds ONE toggle `<button>` named "<capability> for
   <role>: <state>" (the APG single-widget cell) — not a `button[role=gridcell]`, which would nest a
   gridcell inside the `td`'s own and could not carry `aria-pressed`. Without `onToggle` the grid is
   `aria-readonly` and renders no buttons at all (§3 gate 11): the `td`s take the roving focus.
4. **Geometry.** Fixed table layout — every role column the same width, every cell at least
   `--fld-h-md` — so a state change never reflows. The header row and capability column are pinned
   on solid `--surface-1` inside a `ScrollArea` (`focusable={false}`, so the scroller adds no second
   tab stop); give the root a definite block size for the header to pin vertically. Role columns
   widen (`--fld-h-md` × 3.5) when `columnActions` seats a header control beside the label, and the
   capability column narrows (× 4) when the matrix's own width is under `--bp-sm` — a container
   query on the root (`ui-pm`), never the viewport, so a docked lane's leftover narrows it too.
   Once any column seats a control, EVERY column's label sits on a line that tall
   (`--pm-action-size`, `--fld-h-sm` — the small icon-only Button the slot is for), seated or not,
   so the role names and the meta lines under them keep one top across the header row. A column's
   `meta` is one line or a list of lines: the first leads with the fact every column carries (a
   count), and a longer fact takes a line of its own instead of breaking mid-phrase in a role-width
   column (Teams C3 visual).
5. **Press and focus.** `:active` is `scale(var(--btn-press-scale-icon))`, `transform: none` under
   both reduced-motion channels. `:focus-visible` draws `--focus-ring-shadow` AND the hover tonal
   step; the app's no-focus-ring directive neutralises the ring (Decision #217 flag (n)), so the
   tonal step is what a keyboard reader actually sees.

## D.10 Workspace console — the four-zone lane, the header band and the footer rig

`/teams`, `/businesses` and every console beneath them (Decision #61) fill the middle-nav frame
(§D.2, §D.4) with three chrome islands. Each one's rules are a pure, unit-tested model in
`apps/web/features/workspaces/core/`. Those models and the decision rows are the source of truth,
and this entry only points at them:

- **The lane, in four zones** (Decision #255, Teams L1; the console zones are Decision #306's, their
  order Decision #307's). Top to bottom: the header strip, the context controls, the views and the
  docked footer, the `/projects` lane's order. `laneZones` (`lane-model.ts`) composes them, and one
  `MiddleLane` (§C.1, Decision #789) draws them in all four width states: `RosterLane` on the index,
  `ConsoleLane` in a console (`components/lane/`). The header closes on one hairline above the views.
  On the roster index the header is the tabs, then the search:
  - **Tabs.** Teams: My teams · Invites. Businesses: All · Owned · Member · Invites. The partition is
    one value shared with the canvas (`rosterTab`); one the lane has no tab for (Archived, and on Teams
    Owned and Member) reads as the whole list (`lanePartition`). A dot marks waiting invitations.
  - **Rows.** The crest, the name and the count line, with the viewer's role as plain text, never a
    tag (§B.4.2). Compact keeps the crest and the name; the rail stacks the crests, each named in a
    `Tooltip`.
  - **Footer.** The teal New team / New business, the black Invitations circle with its count, and
    Settings. The create stands in every state, first run included. Where the plan admits no new
    entity it goes, and the plan's reason takes the footnote (`rosterCreateNote`).
  - **The canvas** draws no title band while the roster is empty (a visually hidden `h1` keeps the
    outline) and no search · filter · sort toolbar either (`rosterToolsShown`, Decision #775); its
    empty state is centred in what is left.

  A roster row has the card's own menu on its hover kebab (`LaneRowMenu`) and on right-click
  (`core/workspace-menu.ts`, Decision #787); the canvas runs what it picks.
  Inside a console:
  - **Head.** Back, the `EntityMark`, the name with its `VerificationStampBadge`, `@handle` and the
    lifecycle `Tag`, and the entity's one kebab (`EntityMenu`: View public profile · Open in new tab ·
    Copy profile link · Transfer ownership… / Leave… · Archive workspace…, the last a danger row).
    Below that, the verification words while the entity is not yet verified. The mark and the name
    lead to the entity's profile (`consoleIdentityLink`, Decision #721): the name is the link, the
    mark its pointer-only twin, the crest outside it; the collapsed rail's mark leads there too.
  - **Context.** The debounced console search over views, channels, projects and people — alone: a
    view's readings are switched in its footer rig (Decision #319 moved Members' People · Org chart
    there).
  - **Views.** `LaneSection`s: Core operations (Governance folded into it, Decision #332), a team's
    Catalogue (Decision #316), then Channels LAST. Core operations is hub rows (`NAV_HUBS`, each
    a `NavItem` whose mark folds its modules' marks). Channels is drawn exactly as the Project Details
    lane draws its channels: the `.proj-chan` rows (hash glyph · name · unread dot) and the
    `.proj-chan-group__plus` "+" that opens the New channel dialog, from
    `projects/styles/project-sidebar.css`. Catalogue (the `catalogue` hub, its own lane zone, for a
    `publish_listings` holder only) is a linked `LaneSection`: the title links to
    `/teams/:h/catalogue` (`aria-current="page"` on the console) and only the chevron folds it. Its
    rows are the same `.proj-chan` rows (cover, else the kind glyph · title · "Draft" / "Paused" as
    `.proj-chan__sub` · a dot while it needs attention), each linking to the listing in the team's
    item workspace, the first 20 of the console's resting statuses, then "View all N listings". The
    "+" opens the create modal over whichever page it is pressed on (Decision #788); away from the
    console it is a link to `?create=1`, so it still opens in a new tab.
    It opens with its listings in the first byte on a catalogue route. Elsewhere it starts folded and
    reads `/api/catalogue/list?team=` on first open, drawing `Skeleton` rows while that read is in
    flight. An empty catalogue offers New listing, and a failed read says so with Try again. The
    collapsed rail draws its glyph beside Channels.
  - **Footer.** The collapse toggle, the acting switch as a compact outlined pill, then the circular
    icon-only Invite member and Settings: tier 5, each with an `aria-label`, a portal `Tooltip` and
    `.ui-hit`.
- **The header band** (Decision #258, Teams L2) is #220's three-region band. It holds the title over
  a `MetaLine`, the views, and at most one filled commit, which a module publishes through
  `useModuleCommit`. A multi-module hub (`hub-tabs.ts`, Decisions #306, #319) is the channel header's
  link tabs (`TabStrip`, one per module, folding to its compact stepper when the band runs
  short; the band also carries `.chan-header` / `.chan-header__actions` for that measurement) — the
  Members hub is Members · Roles. Without a hub, a module that leaves its in-place sub-views to the
  band (`bandSubViewsFor`) gets the view toolbar (Decision #307): the shared `.fx-toolbar` with one
  bare `Select`, fitted to the band's height and not pinned again, and the body is the one region it
  controls (`aria-controls`, named by the current view). Members leaves the band none: its sections
  are the body's and its readings the rig's (below). Spend's Requests switch Pending · Decided the
  same way, with no count in the bar. Projects is the exception (Decision #724, amending #307 (E)):
  its views are in-place `TabStrip tone="header"` tabs (`onSelect`, `panelId`), and the body is
  their `tabpanel`. On a channel the band is the channel's own
  header (`WorkspaceChannelHeader`, below). The entity kebab is the lane head's: the band draws the same `EntityMenu` only
  while the lane is collapsed or hidden below `--bp-md`, through `.wsp-headerband__menu`, which sits on
  the frame's lane mirror. The tier-4 Share profile is retired in favour of the kebab's Copy profile
  link. Sub-views are data (`sub-views.ts`). One `moduleView` signal keeps the band, the body and the
  rig in step with `?view=` ([`ROUTING.md`](../../architecture/ROUTING.md)).
- **Members** (Decision #319) wears the project roster's anatomy: the project's `MemberSectionBar`
  (Members · Requests · Invitations, the seats line and the faces at its end) over its
  `MemberToolbar` (search and a role filter over the roles somebody holds; the table sorts by its own
  header, #224), then the People `DataTable` ⇄ cards on the footer zoom, a queue, or the org chart.
  The cards ARE the project roster's `MemberCard` shell (the workspace `MemberCard` only fills its
  slots: role headline, title · stake or envelope, overrides, tickets in hand · joined foot, Message and
  kebab; the owner's crown and a team member's availability dot named for the workspace through
  `authorityLabel` / `presenceLabel`). The org chart turns the whole body into an SVG canvas (`OrgChart`, geometry in
  `org-chart-layout.ts`): an endless dotted ground, `OrgChartNode` cards on elbow connectors, drag to
  pan, wheel and pinch to zoom about the pointer, the bar floating over its top edge. An
  `OrgChartNode` (Decision #322) is a fixed 220px card — an SVG rect (`--surface-1`, a
  `--hairline-color` non-scaling stroke, `--radius-base`) under an HTML body in a `foreignObject`: the
  36px `Avatar` and the role in the section-header register (uppercase `--text-2xs`, `--text-secondary`
  — text, not a pill, §B.11), the name (`--text-sm` · `--fw-medium`) over `@handle` · title (Meta
  `xs`), and a tabular foot (Tickets · Stake, else Joined). A manager's fold toggle (chevron + the
  count below) sits on the card's lower edge, a pointer shortcut for the tree's Left / Right.
  **Picking a member** in the table, the cards or the chart opens the **member inspector**
  (`MemberInspector`, Decision #322): docked in the middle-nav panel from 1280px with no scrim, a right
  `Drawer` with its backdrop below; `?member=<handle>` is its address. Its dossier
  (`MemberDetailPanel`) is a head (48px avatar · name · handle · role · title, then joined · tickets in hand ·
  stake), tier-4 Message and Edit member (each only where the rank rule allows), the reporting line
  (manager and direct reports, each opening that person in place) and the capabilities by domain as a
  §B.9.8 check-glyph list of what they hold, a sensitive one carrying its consequence as inline warning
  text — sections on spacing and a section header, nothing boxed inside the panel (§B.9.2). Edit member
  swaps in `MemberEditForm` (Role · Title · Reports to, the override switches, BU7's reserved-grant
  CONFIRM; a pinned tier-5 Cancel and tier-3 Save). The toolbar's search and filter mark matches with a `--primary` stroke and tint and
  recede the rest by a colour step, never opacity. It is a flat `role="tree"` with a roving
  `tabindex`, and a focused card is eased on screen. No focus stroke is painted (the owner's
  no-ring directive; #319 flag (a)).
- **The footer rig** (Decision #258) is built by `rigModel` (`rig-model.ts`). It holds the shared
  zoom and, on Members, the Org chart toggle beside it — one icon-only ghost `Button` (tier 5,
  `aria-pressed`). On the org chart the density zoom gives way to the chart's own: the shared
  `ZoomSlider` (25–200%, a 100% marker) and Fit, which ask the canvas and read its zoom back
  (`view-state.ts`, Decision #319). Then it holds the tier-4 utilities (`Button`, or a ui `Link` when the utility navigates) and, only while a
  policy editor is dirty, its status line, a tier-5 Discard and a tier-3 Save, which is a console
  editor's one fill (§B.8.2). In a console, Invite member and Settings sit in the rig only in its
  phone layout. Beside the lane or its rail, the lane footer carries them (Decision #306). It folds by its own width (container queries), except below `--bp-md`,
  where the viewport applies every fold (the phone rig folds its utilities and links to glyphs;
  Discard and Save keep their words). On the roster index the rig is the zoom
  alone beside the lane, open or closed, whose footer carries the create (Decision #789), so the
  band draws the slider on the same pixels as Catalogue's and Files'. With the lane off-canvas it adds
  New as the page's tier-3 create, or the lane's plan reason where the plan admits none, and beside
  the rail the rig says that reason too (Decision #245 (k), §B.8.2). That swap follows the frame's own `px` lane
  query rather than the workspace sheets' `rem` breakpoint, so it never splits from the lane. On
  Projects (Decision #724) the rig holds the Projects zoom (table ⇄ cards; not on a team's
  Proposals), then a team's Browse projects as a ui `Link` (a navigation is a link, so not a
  button-styled tier-4 anchor) or a business's tier-2 structural Create project for a
  `manage_projects` holder of a published business. While the view is empty the rig drops its zoom
  and its create, and the body's empty state carries the one CTA.
- **Projects** (Decision #724, amending #259) is one screen for both kinds over one definer read,
  `org.get_workspace_projects` (`resolveEntityProjects`, memoised per request so the body, the rig
  and the peek share it). The views are a team's Active · Proposals and a business's Commissioned ·
  Drafts (Drafts only for a `manage_projects` holder). A team's gates (unpublished, under two
  members, a viewer who cannot bind the team) are one `InlineNotice` row above the toolbar, each
  with its fix; the allowance meter is the band's trailing meta, and who holds each stage's tickets moves into the
  peek. The toolbar is the shared `.fx-toolbar` (search · status · sort), its state the address
  (`?q=` · `?status=` · `?sort=` · `?dir=`). The body is the `DataTable` (the default) or the cards
  on the Projects zoom, `Ctrl`+wheel included; escrow appears only for a Finance holder (a team's
  `manage_finances`; a business's `contribute_funds` · `spend_funds` · `manage_finances`, #233). An
  empty view is the page's `EmptyState` with one CTA: a team's Browse open projects (outlined while
  the gate's Invite member holds the fill), or a business's Create a project for whoever may; a
  search that keeps nothing says so in one Meta line. A row or card opens `ProjectPeek` in the
  frame's `selection` panel (a right `Drawer` below 1280px), which hands focus back to the row when
  it closes. A team's Proposals keeps #154's Withdraw. The rules are `entity-projects-model.ts`
  and `projects-model.ts`, unit-tested; the sheet is `workspace-projects.css`.
- **The Overview** (Decision #306; rebuilt by Decision #713) is `/home`'s command center over the
  entity, read as the entity from the console's own membership-checked detail
  (`loadEntityHomeData`), with no header band (Decision #715): the hero (Decision #718: the
  full-width `.home-acts` top bar — an empty first cell, tier-4 Act as centred, the `···` kebab of
  `heroMenuRows` flush right — over the centred mark, the name and its stamp, and one MetaLine —
  handle · lifecycle · Standing rung for every member · the wallet's available balance for whoever may
  see money), the Overview · Analytics · Activity `HomeDockTabs` with Settings in its `end` slot, the readiness slot (a team's canonical Discovery
  strip, draft or live; a business's `ReadinessScoreStrip` until it scores 100), then Home's grid inside
  `--home-max` (`1.65fr` beside `1fr`): Needs you, Active work, and Proposals (team) or Recent
  escrow & spend (business) in the main column; Next 48 hours from the entity's calendar, then Roster
  & split (team) or Wallet (business) in the rail. A metric with no source is absent, never faked.
  The rules are `console-overview-model.ts`, `readiness-model.ts` and `home-model.ts`, unit-tested;
  the hero and the score pill add no fill.
- **Calendar** (Decisions #308, #403, #725) is `/calendar` in the console's frame: the engine
  with `hideHeader` and `hideSidePanel` in the canvas (`EntityCalendarScreen`), and `/calendar`'s
  own header band, footer rig and panel in the console's slots (`surface="entity"`), all reading the
  one page the body publishes. The band keeps the #377 layout: the period trail, then the zone, the
  Filter (at every width here, since the console has no calendar lane; Type · Project · Owner ·
  Calendars · Dates over the entity's union), Timeline view, Go to now and the panel toggle. The rig
  keeps Display options · the zoom ruler · Export, and adds a filled **New event** at every width for
  a holder of `manage_calendar`. The panel is Month · Events (`LaneTabs`): Month is the `MiniMonth`
  and, below one `--hairline`, the picked day's entries (`PanelDay`); Events is search and the
  filter over two folding `LaneSection`s, **Milestones & deadlines** headed project by project (the
  entity's own first) with one lifecycle `Tag` (Overdue · Tentative · Cancelled) and **Sessions &
  meetings** with an `AvatarStack` of who is in them. Every row, and the grid's right-click, opens
  `EntityEntryMenu` (`ActionMenu`; a row's trailing kebab surfaces on hover, always on touch): View
  details · Edit · Open project · Copy link · Delete, each only where the entry can honour it. A pick
  opens `EventSummary` in the panel, headed by Back ("Back to Events"). The entity's own private
  events and reminders are created by a double-click, a drag, a slot's right-click or New event,
  only for a `manage_calendar` holder (`EventModal` with Event · Reminder, written to the entity's
  calendar through the event door); a project's entry is answered there and created on its project.
  An empty calendar says so in an unboxed `InlineNotice` (`info`) above the grid, never a boxed
  `Message`. The rules are `calendar-module-model.ts` and `entity-agenda.ts`, unit-tested.
- **A team's Catalogue** (Decision #312, superseding #308 (D)'s read-only module) IS the catalogue
  console, its item workspace and its buyer simulation, read and written as the team at
  `/teams/:teamHandle/catalogue*`: the catalogue's header band (`CatalogueHeader`, titled with the
  team's name; `ListingHeader` on a listing), canvas, footer rig and panels, beside the team's own
  rail in place of the catalogue lane, so the band keeps the view tabs `/catalogue` has in its lane
  (Decision #785). The toolbar keeps the search and the shared Filter popover
  (`CatalogueFilterPopover`, the lane's own control: sort, Status · Highlights · Delivery model
  (services only) · CREATE category as `LaneFilterIcons`, applied live, no counts) at every width
  (Decision #323, replacing #312 (D)'s Filter dialog). The rules are `lane-model.ts`, unit-tested.
- **Files** (Decisions #315, #317, #723) is the `/files` drive's chrome over the entity's library:
  `FilesHeaderBand` (`routing="query"`) and `FilesFooterRig` (the zoom and the entity's
  `QuotaRing`) in the console's header and footer slots, the drive's actions closing the body's crumb
  bar (`FilesActions`, no Connect drive — Decision #775), the body in `FilesFrame` with
  `FolderTreePanel` in its sticky 15rem aside behind one `--hairline` (never a second middle-nav
  lane), and `FilesInspector` in the frame's `selection` panel, docked from 1280px and a `Drawer`
  below, the band's `panel-right` toggle carrying `aria-expanded`. Under the library's root row the
  tree mounts two read-only roots: **Project files** (`projects` glyph), one node per project the
  team delivers or the business commissions, read in place from the project's own storage with no
  copy and no charge to the entity's allowance, and **Shared with {entity}** (`share` glyph), the
  files people granted the entity from their Access panel. A mount is addressed
  `?path=mnt-projects[/mnt-prj-…]` or `?path=mnt-shared`; the body lists it read-only, so no
  rename, New folder, Move or Delete appears there. The inspector is folder · one · many (§C.1
  above). The rules are `files/core/folder-inspector.ts`, `entityMountOf` and the server's
  `entity-mounts.ts`, unit-tested.
- **A listing's Edit pages swap in place** (Decision #707, refining #704). Moving between the
  workspace and its sub-pages (`/plan`, `/questions`), in a personal or a team catalogue, swaps only
  the page body. The lane, the header band (the listing's live title, status and tabs), the footer
  rig and the live card stay mounted. It works through a section's sub-page link, the sub-page's
  link back, the Edit tab, the readiness ring, the locked Publish, Back and Forward. A swap that
  takes longer than 180 ms shows the body's own skeleton, and the swap ends with focus on the
  arriving page's heading. The workspace store is the page's, so the draft, a save still waiting
  and a conflict all carry across the swap: no edit is dropped and nothing is asked. Any other tab,
  the buyer simulation, another listing or another catalogue is a full load.
- **A channel** (Decision #308) is the project channel's room, not a lookalike: on a channel route the
  header band is `WorkspaceChannelHeader` in the shared `.chan-header` chrome — the mark (image →
  emoji → `#`, `channelMarkOf`) and the display name over the topic, Chat · Files as
  `TabStrip` link tabs, then Favourite · Details · Pop out chat as `.chan-action`s (Pop out chat
  from `--bp-md` up only, in all three chat headers: `ChatPopoutHost` floats no window on a phone,
  so the control would do nothing, §3.11, Decision #627) and a
  `.chan-menu` kebab of Mute · Edit channel · Copy link · Archive channel (Edit and Archive only for
  the creator or a `manage_settings` holder; Archive never on the default; no Leave, every member is
  in every channel). Details docks `ChannelDetails` in the frame's right panel on Chat from 1280px
  and opens the same body in a `Drawer` elsewhere — name, address, topic, owner, then the members
  with their roles as inline meta, in the `.chan-details` / `.chan-members` chrome. Files is the
  shared `FilesView` with the `ViewControlRig` in the footer. `ChannelEditDialog` sets the image
  (the `MediaCropPicker`, applied at once), the emoji (a 16-swatch radiogroup plus a free field;
  each swatch a bordered control) and the name and description; Save is its one tier-2 fill, and the
  hint says the address stays. Its sheet is `workspace-channel.css`; the rules are
  `channel-model.ts`, unit-tested.
- **The wallet hub** (Decision #722) is Finance · Payouts (team) · Spend · Billing (business).
  **Finance** is the entity's wallet at `/wallet` parity without the wallet's hero (`.wlt-hero` never
  renders in a console). The route reads the same `WalletHomeData` server-side (`consoleFinance` →
  `resolveWalletHome` with `w=<kind>:<id>`, the console's own `?flow=` window and `?currency=`
  wallet), and `FinanceScreen` draws an unboxed `StatTileRow` — Total balance, Available (a bare
  `CurrencySelect` in the tile's `control` while the account holds more than one currency wallet),
  Clearing, In escrow, and Reserved only while something is reserved — each with the wallet's own
  state mark (`--wlt-fund-*`; on this strip In escrow is violet and Reserved amber, Decision #722 (a),
  where `/wallet` keeps #337's pairing), a caption saying what the
  state means here, and `MoneyView` figures in `tabular-nums`. Then the action row: the overview's own
  movements (`financeActions`) with the first unlocked one tier-1 amber (a business's Add money, a
  team's Split & disburse or Withdraw), the rest tier 4, then a tier-4 Open full wallet; a movement
  opens `WalletDialogs` in place, and a locked one says why. Then `WalletCashFlow` (7D · 1M · 3M ·
  1Y · All) and a `DataTable` of the ten latest ledger lines (Date · Description · Project / Stage ·
  Amount · Status) under a tier-5 View all in Wallet; a row opens that line's dialog. **Spend**
  decides through a review: Approve opens a `CommitReview` (approving is when the money may leave
  the wallet) and Decline a `ConfirmDialog`, two frames of one `createModalStack`. **Billing**'s Pay
  is its `CommitReview`. Their sections share one rhythm (one hairline, `--space-7` to the section
  header, `--space-3` below it), and their fields are one `--field-max` wide: Billing's settings
  tracks never stretch. A Business Pro lock is the notice plus its way forward — the owner's tier-4
  See plans onto `pricingHref("business_pro")`, anyone else whom to ask — never a closed control on
  its own. **Payouts** keeps its `SplitBar` at 100% by construction, says any drift live with
  Rebalance to 100%, and blocks the save until it balances. Saving stays the footer rig's (above).
  The rules are `finance-model.ts`, `spend-model.ts` and `billing-model.ts`, unit-tested; the sheet
  is `workspace-finance.css`.

The workspace sheets are token-only and policed by `styles.gate.test.ts` (Decision #251).

## The console Overview (`ConsoleOverview`)

_`features/workspaces` · `features/home` · `features/profile`. Decision #713._

- The team and business console on `/home`'s command center. **ConsoleOverview** (server) — the
  Overview: a centred identity hero in `home-band` classes (`EntityMark` `lg`, the name with its
  `VerificationStampBadge`, one `MetaLine` — handle · lifecycle · Standing rung · the wallet's
  available `MoneyView` · acting), then `HomeOverviewView` with its new **`slots`** (`readiness`
  replaces Home's own strip, `main` follows Proposals, `aside` follows Teams): the readiness slot is
  the Discovery strip for a published team, else **ConsoleSetupStrip** (island — Home's
  `HomeSetupStrip` and a text Hide, dismissed per member before paint by `heroDismissGuard`);
- `main` is a business's Recent escrow & spend and `aside` a team's Roster & split or a business's
  Wallet (`HomeSection` panels, `home-list` rows, money only as `MoneyView`).
- **ConsoleHeroActions** (island; the `workspace.css` carrier) — the hero's Act as
  (`ContextSwitchControl`, block) and a text Public page link. **ConsoleHomeTab** — Analytics and
  Activity are Home's own views over the entity, under **`HomeTabPathContext`** (`home-nav.ts`),
  which moves their range, category and paging links onto the console's address.
- **ConsoleSettings** (server) and **ConsoleSettingsNav** (island; carries `settings-home.css`) —
  Settings as an in-canvas `.wsp-settings` grid (`15rem` beside `1fr` from `--bp-md`, the rail
  sticky with its one hairline on `border-inline-end`; stacked below): `LaneSearch` over a `TreeNav`
  of the sections, then one section at `--measure` — the hub reuses `/settings`' `stg-attention`
  list and `stg-hub-card` directory, and General & identity and Lifecycle are
  **TeamSettingsScreen**'s new `section` prop on both kinds (`null` draws no fields, so the header
  band's Publish is the same on every section).
- **ConsoleProfileHost** (server) — the Profile tab: `ProfileHero` with its new **`host="console"`**
  (no visitor controls, trust marks, metrics or followers; the name an `<h2>`), `OwnerContextBar`
  narrowed to the console's blocks, `ClientProofStrip`, and one hand-off line to `/@handle`.
- Retired with it: `WorkspaceOverview`, `SetupHero`, `IdentityBand`, `OverviewNotices`,
  `TelemetryDeck`, `NeedsAttention`, `CashFlowPanel`, `OverviewRegion`, `ProjectList`,
  `ActivityFeed`

## The console meets `/home` and `/@handle`

_`features/workspaces` · `features/home` · `features/profile`. Decision #715, amending #713._

- The console meets `/home` and `/@handle` in full. **No header band** on Overview · Analytics ·
  Activity · Profile · Settings (`BANDLESS_MODULES` in `workspace-header-slot.tsx`; row 1 of the
  frame collapses).
- **ConsoleHomeTab** draws `ConsoleHero` and **`HomeDockTabs`** (new `label` and `clientNav` props —
  the console opts out of client navigation, having no `home-body` partial) in the canvas over
  Overview · Analytics · Activity.
- **ReadinessScoreStrip** (island; carries `readiness-score.css`) — a business's Readiness Score as
  `ProgressStrip` `layout="split"`: the left segment (`onOpen`, `aria-haspopup="dialog"`; amended by #719:
  a `Popover` target first, as `/home`'s pill) opens **ReadinessScoreModal**
  (`features/workspaces/components/`, Decision #716; it replaced #715's `Popover` of the steps by
  phase) — the Discovery Score modal's own layout and sheet over `readinessCard()`
  (`core/readiness-card.ts`, unit-tested), see the Discovery Score card entry — the right segment
  links the next step in place, or is muted `MetaLine` text when the viewer may not take it
  (`readiness-model.ts`, unit-tested).
- **HomeSection `hint`** + **HomeHint** (island, `HintPopover`) — a region's explanation as a `?`
  beside its overline title, kept in the DOM as `aria-describedby`; **HomeEmpty `text`** is now
  optional.
- **HomeProjectRow** replaces `HomeProjectCard`: Active work is a tile of hairline rows.
  **ConsoleProfileHost** (server, rewritten) — Profile is its own lane row hosting `/@handle`'s
  owner layout: `pf-ownerbar` with a text Back to Overview, the score pill centred and `OwnerBar`'s
  icon buttons, then `ProfileHero`, `OwnerContextBar`, services, products and **ProfileTabs** with
  its new **`hostPath`** (tabs as `?tab=` on the console address).
- **OwnerBar** icon buttons take `Tooltip` instead of a native `title` (on `/@handle` too).
  **ConsoleSettings** loses its hub (`stg-hub-card` directory and the rail's Overview row): a
  `.wsp-settings__pagehead` (title + **ConsoleCommit**, island, reading `moduleCommit`), Needs your
  attention only while something does, Members & access as a `.wsp-settings__links` hairline list,
  each section's lead a `?` hint.
- **ModuleCommitButton** — the module commit at its filled tier, shared by the header band and
  `ConsoleCommit`. Retired: `ConsoleSetupStrip`, `HomeProjectCard`.

## Publish finishes the profile, then asks (`usePublishFlow`)

_`features/workspaces`. Decision #720, amending #719 (E)._

- **Publish finishes the profile, then asks.** **usePublishFlow** (`hooks/usePublishFlow.ts`) is
  what pressing a draft's Publish does in all three places (the lane header, the hero, Settings'
  page-head commit): it reads the detail fresh, and `publishStep()` (`core/publish-model.ts`,
  unit-tested) sends it on: a profile part left (`WorkspaceDetail.publishBlocker`) navigates to that
  part's editor on the console Profile with the target flash armed (the button shows its spinner
  while it reads, and never opens a dialog it would then abandon);
- nothing left opens a **ConfirmDialog** (`publishConfirm()`: "Publish {name}?", what the page does
  under its visibility, what being live lets it do, that it never returns to draft; accept
  `Publish team` ⁄ `Publish business` at the primary severity, reject "Not yet");
- only the accept writes `active`. **PublishWorkspaceButton** draws the dialog itself; Settings
  draws its own beside Archive's and adopts the published detail instead of reloading. A refusal the
  server names as `publish_incomplete` opens the part it names;
- any other is said where the button says it.

## The console identity opens the profile

_`features/workspaces` · `features/profile`. Decision #721, refining #715 and #689._

- **The console identity opens the profile; the console Profile links its public page.**
  **consoleIdentityLink** (`core/lane-model.ts`, unit-tested; carried as
  `ConsoleHeaderZone.identity`) — the console Profile for an `edit_profile` holder
  (`aria-current="page"` on it), else `/@handle` while `active`, else none.
- The **WorkspaceLane** head and **ConsoleHero** draw `HomeBand`'s pattern over it: the name is the
  link (`.wsp-lane__name-link` · `.home-band__name-link`, the register and ink kept, an underline on
  hover only) with a visually hidden ". Open its profile";
- the mark is its twin (`.wsp-lane__mark` · `.home-band__avatar`), `tabIndex={-1}` and
  `aria-hidden`, so the destination is one tab stop; the `VerificationStampBadge` stays outside the
  link.
- The lane's rail state draws the mark alone, to the same destination (the Overview when there is none).
  **OwnerBar** gains `publicHref`: on a console Profile (**ConsoleProfileHost** `publicHref`) a
  third circle, **View public profile** (`globe`, `neutral` `outlined` icon-only `Button` with
  `href`, `aria-label`, portal `Tooltip`), between Preview and Settings;
- `/@handle` never draws it.

## The console's Projects screen (`EntityProjectsScreen`)

_`features/workspaces` · `features/projects`. Decision #724, amending #259 and #307 (E)._

- **The console's Projects, one screen for both kinds.** **EntityProjectsScreen** (island) is the
  module body of `/teams/:teamHandle/projects` and `/businesses/:businessHandle/projects` (it
  replaces `TeamProjectsScreen` and `EngagementRow`, both deleted, and a business's hand-off to
  `/projects`): a team's gate row (one `InlineNotice` per gate with its fix — Settings, or the
  structural Invite member), then **ProjectsToolbar** (the shared `.fx-toolbar`: bare `InputText`
  search with the `search` glyph, a bare status `Select` only when the view holds two statuses or
  more, `SortControl` Last activity · Due date · Value — Value for a Finance holder only), then
  **ProjectsTable** (`DataTable`: Project — title over counterparty · updated, an `AvatarStack` at
  its end — · Stage progress `n/m` over the due date · Tickets in hand · Escrow held `MoneyView`, a
  Finance holder only · Status `Tag`; headers do not sort; the row kebab is Open board (pipelines
  only) · Open overview · Copy link) ⇄ **ProjectCard** (a `--surface-1` · `--card-radius` ·
  `--elevation-low` card on the canvas, the title its stretched press target, a ui `ProgressBar` for
  the stage burn, the same kebab through `MemberActionsMenu`) on the Projects zoom.
- An empty view is the page's `EmptyState` (`projects` glyph — the registry has no `briefcase`) with
  one CTA. **ProjectPeek** (island) is the selection peek in the middle-nav panel
  (`dock="selection"` from 1280px, a right `Drawer` below; `?project=prj-…`): the stage burn and
  each stage (a check or ring marker, its status, due, its held escrow), the
  people on it, whoever holds the most tickets first, with how many they hold here and overall, the escrow held (a Finance holder only), and a filled
  Open workspace.
- The header band draws the Projects views as in-place `TabStrip tone="header"` tabs and a team's
  allowance as trailing `MetaLine` meta (`38/50 weekly · 12/12 ready`).
- **ProjectCreateModal** gains `billedTo`, which bills the project to a business and hides the
  Personal toggle.

## The Universal Invite modal

_app composite, Decisions #318, #405._

`UniversalInviteModal` (`apps/web/features/invites/components/`) is the ONE invite surface for a
project, a team and a business, laid out as an access list — props `targetType`
(`project · team · business`) · `targetId` · `targetName` · `availableRoles` (`{ id, name }`, custom
roles included, rendered as plain labels) · `defaultRoleId` · `onClose` · `onSend`, plus each
surface's `seats` · `refuse` · `queueProblem` · `blocked` · `scope` · `link` (`InviteLinkControl`) ·
`people` (`AccessPerson[]`) · `onRoleChange` · `onRemove`. A `Dialog` at `--overlay-w-md`: the
header "Invite to {name}" with the seat picture as meta ("3 of 4 seats available", `tabular-nums`);
then **`InviteBar`** — one row of the address field (a combobox for `@handles` and emails, the text
deciding the kind through `parseInviteInput`, ranked contacts suggested as one types; it wears
`InputText`'s own `ui-field` classes, so §A.7 drives its states and its invalid contour paints only
after blur), the role `Select` and **Invite** (tier 3, the region's one fill), over a message slot
that holds `--fld-hint-min-h` so an answer or a lock reason never moves the rows below; Invite sends
the field as one batch at that role, and what was refused goes back into the field with the first
reason. Then **`InviteLinkRow`** under one hairline — "Link access" and one sentence ("Anyone with
the link can ask to join [as role]" / "Only people you invite can join"), Reset (tier 5) and a
`ToggleSwitch` that turns the link on or off; and **`InviteAccessList`**, "People with access":
`UserAvatar` at `--space-6`, name and `@handle` in the meta register, the role as a `Select` only
where the surface's own rule lets the viewer change it (else read as text), and a tier-5 icon-only
remove where it allows a removal — handed to the surface's own confirmation, which replaces the
modal (§B.10.9). The footer is **Copy link** (tier 4, while the link is on) and **Done** (tier 5).
No note, no footnote, nothing boxed. Opening, inviting and closing never navigate.
`JoinRequestQueue` (`features/workspaces/components/`) renders Members › Requests.

**The share surface (Decisions #145, #401, #405, #406).** `ShareHost` opens `ShareModalBody` as a
`Popover` anchored to the Share button that asked (`ShareRequest.anchor`, `--overlay-w-sm`, no
scrim) from `--bp-md` up, and as the `Dialog` from a menu row or on a phone. Signed in, it is
headed **Send to…** and is Instagram's direct share, its one scroller the people: an
`InputText size="sm"` search ("Search by name or @handle…", focused on open) over
**`ShareContactGrid`** — four-column avatar cards in the server's relationship order
(`useContactSearch`), each a `role="checkbox"` that a press toggles and never sends, one Tab stop
with the arrows walking the cards; a chosen card is a solid `--surface-2` with a `--primary` check
badge and never changes size, and a chosen person a new search leaves out is pinned ahead of the
results. The grid is as tall as its rows, up to `min(15rem, 40dvb)`, then scrolls. An anchored
surface opens on the side of its button with more room and keeps it (`sideOf`, read once per
request), because the positioner re-picks a side whenever a panel outgrows its room; that room
(`--share-room`) caps the surface, and the grid gives way inside it — to the send footer too —
rather than the panel crossing its button. Below them `ShareLinkBar`: the URL read-only with Copy inline (an icon-only tier-4 neutral
circle whose glyph turns into a check for 1.6 s; "Link copied" in a status line that holds its
height and clears after 2.2 s), then the destinations as a `ScrollRail` of 2.75rem circular,
icon-only brand buttons. While anyone is chosen, **`ShareSendBar`** slides in at the foot under
one hairline (`--ease-standard`, none under reduced motion): **Send a link** · **Send a copy** for
a stored file (`SelectButton size="sm"`, its explanation behind a "?"), an optional note
(`InputText size="sm"`, "Add a note…") and **Send to {n}** — tier 3, the surface's one fill — one
direct message per person (`useShareSend`, at most `SHARE_SEND_MAX` = 10). Everyone reached closes
the surface with a toast from the host; a refusal keeps who is left chosen, with the reason. A
guest's surface, "Share this {noun}", is the link bar alone.

**File link cards (Decision #401).** `FileLinkCard` (`features/links/components/`, `.file-linkcard`)
is a file shared as a link, drawn the way a messenger unfurls one: a 3.5rem picture (an image's `sm`
rendition, else the `FileTypeIcon` tile, and the tile again if the picture fails), the name, a meta
line ("PDF · 2.4 MB") and the address in the footer, all `--text-sm`/`--text-xs`, ellipsised. The
whole card is one anchor to the inspector (a full border is allowed: it is interactive), on solid
`--surface-1`, hovering to `--surface-3` with the strong hairline (a step past the `--surface-2`
bubble it sits in), pressing by `scale()` only. A
chat bubble draws its link shares as these cards above its copies' tiles (`.msg-media--links`), and
a pasted `/inspect/…` or `/share/…` link earns the same card in the link-preview row. The composer
tray's cards a sender may link carry a 1.1rem round switch in the start corner (`link` glyph,
`aria-pressed`, a `--primary` fill and a 2px `--primary` outline on the card while it is a link).
Its name is `--fw-semibold` since Decision #682, matching its sibling for every other link, the
message link card (`.msg-linkcard`, same chassis, a 32px slot; §D.4 "Links in a bubble"), and
`LinkSafetyDetails` (`.link-safety`), the message menu's Safety details view.
