# Messaging

Channel and chat chrome, message states, editing and quotes in a thread.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## D.4 Channel / chat view chrome

Inside an open engagement, the `/projects/[project-id]/[channel-id]` view mounts its header into the
**middle-nav frame's configurable header band** rather than rendering an independent header inside
the scroll flow. The `MiddleNav` frame is a two-row grid: the **lane spans both rows** on the left,
while the right (content) column splits into an optional **`header` band**
(`.ui-middle-nav__header`, row 1) above the content canvas (row 2). The **shell layout fills the
band per route** — a pure resolver keyed on the URL (`channelHeaderFor`, the sibling of the lane's
`laneFor`), not a client context (which could not paint it on the first SSR byte). On a specific
channel engagement it holds the app-level `ChannelHeader`; on every other route the band is
**omitted entirely**, so the row collapses and the canvas fills the top of the frame with **no
reserved space / no empty bar**. Crucially the band sits **flush against the lane on the shared Blue
`--surface-1` frame + top curve**, so it and the lane's own Back/kebab header (sized to the same
`--shell-midnav-header-h`) read as **ONE connected strip across the whole middle-nav frame** — the
header is attached to the same surface/curve as the sidebar, not floating inside the content pane.
A band whose slot resolved to content that holds nothing is hidden too (Decision #308): `MiddleNav`'s
CSS hides a band that is `:empty` (an island that rendered `null` leaves only comment markers) or
whose content root carries `data-band-empty="always"`, and, beside the lane (the frame's `768px`
query), one marked `data-band-empty="beside-lane"` — content that exists only while the lane is
off-canvas, as a console footer rig's Invite member and Settings (`rigBandEmpty`). On a phone it hides
one marked `data-band-empty="on-phone"` — a band that holds only the page's name, which the phone header
already says (§D.3, Decision #804). An idle
policy editor's rig counts as empty too: it announces its save status from a `role="status"` region
portalled to `<body>`, and a Save or Discard whose band hides lands focus on `<main>`. The header
offset, the docked panel's top and the canvas's footer corner revert with it.
The routed tab body + `ChatComposer` flow in the canvas beneath it:

- **Configurable header band (top).** A single row pinned `position: sticky` at the top-bar offset,
  spanning the content column of the frame — the active channel's identity (kind glyph / DM avatar +
  title + presence/activity sub-line) on the left, the contextual **view tabs** (Chat · Files ·
  Members [· Submissions | Calendar] [· Tasks], format-gated) in the centre, and icon-only actions
  (primary create · details drawer · star · kebab) on the right. It is **not** a boxed toolbar — a
  single `--hairline` `border-block-end` continues the seam across from the lane header (§B.4). The
  band (`.ui-middle-nav__header`) owns the sticky positioning and the surface — a **solid**
  `--surface-1`, like the footer band, never glass (§B.4.3), so content scrolling beneath never tints
  it away from the lane's solid head and footer beside it; `ChannelHeader` itself is a plain,
  transparent in-flow strip that fills it, and no band content paints a plate of its own.
  `PageCanvas` no longer carries a header slot of its own.
- **Underlined tabs.** Tabs are **plain text items**, no pill/box background. The active tab's
  label and glyph are `--primary` teal in light mode and `--on-surface` white in dark mode
  (`--ui-tabstrip-active-ink`, switched on `:root[data-theme="dark"]`), and its 2px underline is
  `--primary` in both modes (Decision #324); a hovered or keyboard-focused tab lifts to
  `--on-surface` ink with a 32% `--on-surface` underline, the underline's colour easing with its
  scale so a tab that loses the active state shrinks from teal. Both tones share every one of these
  rules and one type register (`--text-sm` · `--fw-semibold`, Decision #366). The underline
  (`::after`, `scaleX` transform, jump-to-final under reduced-motion) is pinned to the header's
  bottom edge (`inset-block-end: -1px`) so it sits **precisely on top of the divider hairline** — a
  seamless tab-to-body seam. Tabs are real anchors
  into the nested routes (`.../[channel-id]/{chat,files,members,submissions,calendar,tasks}`), so
  the active tab is URL-driven and deep-links land correctly. On mobile the labels collapse to their
  leading glyph.
- **Compact tab strip (overflow collapse).** Every middle-nav header's tabs are ONE package component,
  `TabStrip` `tone="header"` (`@projective/ui/navigation`, Decision #324) — project `ChannelHeader`,
  messaging `ConversationHeader`, the `/messages` root `InboxHeader` (its folder tabs, in-place
  `onSelect` tabs), the workspace `WorkspaceHeaderBand` / `WorkspaceChannelHeader` (`/teams`,
  `/businesses`), the catalogue `CatalogueHeader` (Listings · Analytics · Clients · Promotions, from 768px up only where
  the catalogue has no lane of its own — Decision #785) /
  `ListingHeader` (Edit · Preview · Analytics · Clients, Clients dotted while buyers wait) on
  `/catalogue`, `/catalogue/[id]` and `/teams/:h/catalogue*`, and the owner's `ProjectSetupHeader`
  (Details · Preview on `/projects/[slug]/details|preview`; Preview always opens, and on a draft
  with required setup steps left it carries their count as its `hint` — Decisions #144, #366,
  #777). The strip sits
  centred between two equal flex tracks. When it would meet the trailing tray it collapses to ONE
  ghost dropdown — the active tab's glyph, label and a caret, a tier-5 `Button` (`text` · `secondary`
  · `sm` · `rounded`, the active ink over `--btn-accent: var(--on-surface)`, so its `--tint` hover
  stays neutral) — between two
  ghost icon-only chevrons (`--btn-accent: var(--text-secondary)`) that step **circularly** and are
  never disabled (`aria-label` and portal `Tooltip` "Previous: X" / "Next: X"; on a link strip they
  are anchors wearing the same `ui-button` classes). Pressing the dropdown opens a `Popover` picker
  listing every tab, the current one marked (`aria-current`, the active ink, check glyph) and focused
  on open; Escape and an outside press dismiss it and focus returns to the trigger. A horizontal swipe
  on the dropdown (≥ 44px, more horizontal than vertical; `touch-action: pan-y`) steps like the
  chevrons — left → next, right → previous — and a shorter drag stays a tap. The trigger is
  **measured, not a media query**: a hidden zero-size copy of the full strip (same
  `.ui-tabstrip__tab` rules, same `--ui-tabstrip-gap`) gives its natural width in either layout, and
  a `ResizeObserver` (strip · copy · host row · the trailing sibling and each of its controls)
  collapses once `(inner − tabs) / 2 − gap < actions + gap` (`core/tab-strip.ts`, pure and
  unit-tested); a trailing sibling on another row (a stacked mobile header) counts as no tray. The
  rule reads only the NATURAL width, so the compact layout cannot feed back and flip it. SSR renders
  the full strip; a narrow header switches on hydration. With only ONE visible tab the strip shows
  nothing (`.ui-tabstrip--single`, `aria-hidden`) and stays as the empty centre spacer. The lane's
  `LaneTabs` is the same component in its `lane` tone (§C.1).
- **Composer footer band (bottom, Chat-only).** The blurred message input (`ChatComposer` —
  auto-growing field, attachment/paste chips, voice recorder, dynamic Mic→Send→Stop control) is the
  content of the **middle-nav frame's configurable `footer` band** (`.ui-middle-nav__footer`), a
  sibling of the header band that is `position: sticky; inset-block-end: 0` at `--z-sticky` under
  the native window scroll — so it locks to the viewport bottom while the message stream scrolls in
  the window beneath it (Decision #31). It is resolved per route by `channelFooterFor` and threaded
  through `UserShell.middleNavFooter` → `MiddleNav.footer` **only for the Chat tab** (nothing to
  compose on Files/Members/…), mirroring the header slot exactly. `.chat-composer` itself is only
  `position: relative` (the containing block for its scrim/drop overlays); its `--glass-blur` scrim
  stays on a separate underlay element (the fixed-overlay trap, root CLAUDE.md §8/§9).
  **A refusal never changes the band's height (Decision #685).** Nothing is written under the
  field. A refused send or a met limit shakes the pill once (`data-shake` alternating `a`/`b`, so a
  second press replays it; `--dur-slow`, `--ease-standard`; `animation: none` under either
  reduced-motion channel). It colours the pill's border in the refusal's tone (`data-rejected`:
  `--danger` for a refused or failed send, `--warning` for the attachment cap) until the first edit,
  keeps the whole draft and hands focus back to the field. The reason goes to the shared toast
  stack, one toast per composer, renewed in place when Send is pressed again. The band publishes
  `--toast-inset-block-end`, so a bottom toast clears it; on a phone the toast is at the top of the
  screen instead (Decision #809). Microphone and capture failures are the
  exception and stay inline (#66).
- **Native window scroll for the middle-nav region (Decision #31, reverses #30).** The middle-nav
  frame is NOT pinned — it flows in the native window scroll like the rest of the shell. The frame
  is a three-row grid (header band · content · footer band; the lane spans all three); the header
  band (`sticky` at `--shell-topbar-h`) and footer band (`sticky; bottom: 0`) pin to the viewport
  while the content flows and lengthens the document. `.ui-page-canvas__body` (renamed from
  `__scroll` — no longer a scroll container) is a flex column so the channel view + chat feed can
  `flex: 1` to fill the content row and bottom-anchor a short conversation just above the composer.
  **Mobile** keeps the native window scroll and drops the frame chrome (Part D.3).
- **Bottom-up, window-virtualized message feed (Chat tab).** The Chat body is the `ChatFeed` island:
  it virtualizes the stream against the **window** (`useVirtualScroll` `useWindow`), opens at the
  newest message, and loads OLDER history as the viewer scrolls up (a top IntersectionObserver
  sentinel → thin `MessagesService` page → prepend, re-anchored by the exact document-growth delta
  so the view stays put). Rows are keyed by message id so a head-prepend never corrupts the offset
  table (variable message heights are measured at runtime). Grouping (same author within 15 min,
  `GROUP_WINDOW_MS`): rows in a run sit `--space-1` (4px) apart while a new author or time cluster
  opens `--space-3` (12px) above, one avatar + name on the group's first row, and corner masking
  (others sharpen the group-toward LEFT corners; own the RIGHT). Own messages align right, others
  left; bubbles cap at `max-width: 60%`. Each bubble sits on a **line** with a **side rail**
  literally beside it (on the bubble's inner side — right of another person's, left of the viewer's
  own): a **ghost** Reply·React·Copy toolbar and a `…` menu (Pin·Favourite; Pin gated by
  server-derived `canPin` — anyone in a DM, owner-granted in a project/team channel; Report is
  absent until a report flow exists, Decision #140(c), §3 gate 11) — no fill, border or shadow, only
  the buttons tint on hover — with the viewer's own sent time directly beneath it (Decision #131).
  The rail is always laid out and only fades on hover, so revealing it never shifts the feed; on
  touch (`hover: none`) it is not drawn at all — the long press and the swipe replace it. A
  favourited message carries a custom **"wonky star"** mark on its bubble's outer top corner; a
  pinned one a muted 12px pin (`--text-secondary`, `--icon-2xs`) in a canvas-toned notch on the
  INNER top corner, outside the content box so padding and text never move. Media lays out as an
  aspect-ratio row (≤3 visual media) or a rounded-square grid (mixed/overflow, **max 4 tiles**, the
  4th a `+N` overlay); audio memos reuse the composer's waveform visualizer; system-activity notices
  render inline and route to their target on click. Up to **3 pinned** messages sit in a sticky
  banner flush under the header band, on the chat measure: solid `--surface-1` with one bottom
  hairline (no tint, box or elevation), a `--text-xs` semibold `--primary-ink` title ("Pinned
  message · 2 of 3", the count `tabular-nums` meta) over a one-line `--text-sm` preview, one pin at
  a time. The preview and **Go to message** smooth-scroll to the pin and advance to the next; the
  controls are `Button` text icon-only `sm` with tooltips — `‹`/`›` (several pins), Go to message,
  **Unpin** (`canPin`), **Close** (hidden until the set of pins changes).
- **The conversation context panel (DM Chat tab, Decision #128).** A one-to-one conversation's
  Chat tab carries a panel at the thread's right edge: the counterpart (photo · name · `@handle` ·
  Standing as middot meta), the request between the two as unboxed hairline rows (a section header
  register, a lifecycle `Tag` — the one container, a status — then scope, questionnaire answers and
  milestones with `tabular-nums` prices) and an action rig whose controls the SERVER derived. From
  **1280px** it stands IN the flow beside the feed, `position: sticky` under the header band and
  sized to the viewport between the bands (the footer band's live height is measured, because the
  composer grows); it collapses from a **Details** toggle in the header actions, remembered per
  viewer. **Below 1280px** the same content is a right-docked `Drawer` (portal, modal, Escape and
  backdrop dismissal) that only ever opens when asked. Region background is the solid
  `--surface-1` with one inline-start hairline — no card, no shadow.
- **Composer autofocus.** Arriving on a conversation's or a stage channel's Chat tab focuses the
  composer field ONCE — for a precise pointer only (`(pointer: fine)`): on touch it would raise the
  keyboard over the thread being read — and never over focus the viewer has already placed.
- **Formatting and replies (Decision #131).** The composer field is a Quill editor (the shared
  `@projective/ui/editor` loader, no toolbar) that accepts exactly four marks. Highlighting text
  raises the **formatting bubble** — Bold · Italic · Strikethrough · Underline as `aria-pressed`
  toggles, glass on a `::before` underlay (the §B.4.3 extension below), portalled and fixed directly
  above the selection; the marks are also on Ctrl+B/I/U and Ctrl+Shift+X. A send stores the body
  twice — plain text and the normalised Quill Delta — and a bubble renders the Delta's runs as fixed
  elements around linkified text. **Reply** (toolbar, context menu, ←/→, swipe) puts a strip above
  the bar quoting who and what is being answered (× or Escape cancels); the sent reply's bubble opens
  with a tonal **quote** that jumps to the original, paging earlier history in first when needed.
- **Highlight mode, selection and the unfocused keyboard (Decision #131).** A right-click on a
  message (the browser's own menu stays over text the reader has selected, or with Shift held,
  Decision #787), Up/Down with the composer unfocused, or a Ctrl/Shift
  click enters **highlight mode**: every message neither selected nor under the keyboard cursor is
  blurred and stepped back (`filter: blur` + opacity — not `backdrop-filter`), the chosen ones lift
  with a ring and `--elevation-high`, and the cursor's message shows its actions as a **context
  menu** beside the bubble (portalled; the hover toolbar steps aside — one message menu on the page
  at a time, across islands). Holding **Shift** un-blurs the hovered message without selecting it. A
  plain click never highlights; it marks where the next arrow press starts. Ctrl-click toggles,
  Shift-click and Shift-arrow extend; a **count pill** ("3 selected" · Copy · Clear) hangs from a
  zero-height sticky anchor at the column's top. ←/→ reply to exactly one message (several is
  refused out loud), Ctrl+C copies the selection (several copy as a who/when transcript), Ctrl+↑/↓
  scroll, Escape leaves. A right-click that lands on a link or a link card (`data-message-link`)
  leads the menu with a link section above a `.ui-menu-separator` — **Open link** (the road a click
  takes: straight out only when known safe, else `/exit`), **Copy link**, **Copy domain** (each
  confirmed by a toast) and **Safety details**, which turns the same portalled surface into a small
  `role="dialog"` (a Back row, the host and selectable URL, the status with its tone on the glyph,
  the reason, how it opens, whether the connection is encrypted); Back or Escape returns to the
  actions. One message only; a right-click on plain text, or a menu the keyboard opened, shows the
  menu unchanged (Decision #682). Highlight mode also ends on a press anywhere but a message or the menu (the
  empty feed, the pinned banner, the composer, a sidebar, a modal; a plain press on a control inside
  a message too), on Ctrl+C (after copying) and Ctrl+V — from inside the menu as well — and when
  focus moves into a field. A wheel or touch drag dismisses the menu: a lone message leaves
  highlight mode with it; a selection of several stays, the menu returning when the cursor next
  moves. (Decision #368.) With the composer unfocused, ordinary typing focuses it and appends at the
  end of the draft, except a bare `/`, which goes to the page's search (Decision #418). A key is
  never taken from a field, a menu, a dialog, a Space meant for a focused button, or the other chat
  surface (the pop-out window owns the keyboard while focus is inside it).
- **Message finder (Decision #418).** Ctrl+F (⌘F on Apple platforms) on a conversation or channel
  chat, or the header's Find (the `search` glyph, Chat tab only), opens one band under the channel
  header in the pinned banner's anatomy: solid `--surface-1`, one bottom hairline, the chat measure,
  hung from a zero-height sticky anchor so the stream never shifts. It holds the query, a
  `tabular-nums` count (`3 of 12`, with `+` while earlier history is unsearched) and Older (Enter) ·
  Newer (Shift+Enter) · Close (Esc) as text icon buttons. It replaces the browser's find, which
  cannot see rows the virtualizer has not drawn: it searches the loaded messages newest first, pages
  earlier history in when a step passes the oldest loaded match (up to eight pages a step), scrolls
  to and flashes each match, and paints the matches with the CSS Custom Highlight API. Every match
  is underlined in `currentColor` and the current one sits on the filled `--accent` / `--on-accent`
  pair, so both read on either bubble tone. Escape closes it and returns focus to where it was taken
  from. Everywhere else Ctrl/Cmd+F stays the browser's, except the `/files` explorer (#398).
- **Long messages (Decision #132).** Over 750 characters or 10 author-written lines (whichever comes
  first) a body is clamped to **four lines** (CSS `line-clamp` — the full text stays in the DOM)
  with a **Show more / Show less** text toggle beneath it in the bubble's own ink (`aria-expanded`,
  `aria-controls`). Over **4,000 characters** it is never expanded inline: the body becomes a card
  in the attachment idiom (type glyph · "Long message" · words · characters, `tabular-nums` · a
  two-line opening), a tint of the bubble's ink like the reply quote, that opens the full formatted
  text in a modal `Dialog` capped at `--measure`, portalled to `document.body` (the row carries a
  transform and, in highlight mode, a filter). Thresholds are read from the text, not the wrapped
  layout, so SSR and the island agree. The window-virtualized feed observes its rows with one
  `ResizeObserver` and re-measures a row whose height changes (an expansion, a late image).
  Attachment tiles are now new-tab links to the private-object route (the original for an image)
  and inert `<span>`s when an asset has no address — never a button that does nothing.
- **Touch (Decision #131).** Dragging a message sideways (either way) follows the finger with
  resistance and replies on release past the threshold — the reply cue appears at the edge it left;
  `touch-action: pan-y` keeps vertical scrolling. A **long press** selects the message, raises the
  glass **reaction bubble** above it, and enters tap-to-toggle selection; below `--bp-md` an action
  bar (close · count · Reply for one · Copy · Pin · Favourite) **replaces the site header**
  at its own height and tone, fixed over its slot.
- **Links in a bubble (Decision #128, redesigned by #682).** A written link is a plain underlined
  anchor in the bubble's own ink, flagged or not — no wavy underline; the card says what is wrong.
  Beneath the text each link (three at most) unfurls into ONE inset card of fixed shape in every
  state (checking · ready · flagged · plain), so a verdict arriving never moves the feed: a 32px slot
  (`--icon-xl`, `--radius-base`, on `--surface-2`) holding the re-hosted favicon at 20px, a cover or
  an avatar (round for a profile), falling back on `onError` to a glyph (`globe`; `warning` when
  flagged); a `--fw-semibold` `--text-sm` title (the page title, else the host); one ellipsised
  `MetaLine` `xs` status line; and a trailing `arrow-up-right` (`chevron-right` for a Projective
  page) in `--text-secondary` that shifts by half a `--space-1` on hover. The card is the
  `.file-linkcard` chassis (`.msg-linkcard`): the whole card is the anchor, so it takes the full
  hairline, `--radius-lg`, `--space-2` / `--space-3` padding, a `--surface-3` hover with the strong
  hairline, `scale()` press feedback and both reduced-motion channels; its solid `--surface-1` fill and
  `--on-surface` ink are its own, so it reads the same inside the teal own bubble and the neutral
  incoming one. **No pill.** A flagged link's card titles the host and states "Suspicious link ·
  reason" (or "Blocked link · reason") — the status word in `--on-surface`, the reason in
  `--text-secondary` — while the slot takes `--warning-tint` / `--danger-tint` with the glyph in
  `--warning` / `--danger`. The colour is on the glyph because `--warning` is not contrast-measured
  as text (the old badge's filled pair measured 3.2:1), and the words carry the state, so it is never
  told by colour alone. An unverified link's line is the scanner's own sentence ("We couldn't check
  this site's reputation.") in `--text-secondary`. The favicon is only ever the scanner's re-hosted
  copy, sent with a `safe` verdict, or for an unverified link Google's copy alone (Decision #682 (a)), never with a flagged one: a reader's browser never asks a third-party icon service
  about a host in their private messages. Every anchor and card carries `data-message-link` (the URL
  as written) for the menu's link section. One reading of a link (`features/links/core/link-safety.ts`)
  feeds the card, the menu's Safety details and `/exit`.
- **Inbox rows — the action slot (Decision #128).** A lane conversation row ends in a fixed
  **48px slot** (`place-items: center`) holding the compact time (`now` · `5m` · `3h` · `2d` · `4w` ·
  `1y`, `tabular-nums`; the full label is spoken inside the row's link) above the unread dot. On
  hover, `:focus-within` or while its menu is open the time and dot fade out and a horizontal `…`
  (24px, `.ui-hit`) fades in — opacity only, `--dur-fast` `--ease-standard`, so the row never
  shifts; both reduced-motion channels drop the fade and the press scale. On a **coarse pointer**
  there is no hover, so the menu sits permanently beneath the time. The row's link stretches over
  the whole row (`::after`), so a press anywhere but the menu opens the conversation. The lane's
  folder tabs — Primary · Requests · Archived — are `LaneTabs` above the search, with the unread
  dot on Requests; on mobile, where the lane is off screen, the root `InboxHeader` carries the same
  folders as its centred `TabStrip` (Decision #324).
- **Channel-tree icons (§B.6).** Stage channels render as ordinary **`#` hash channels** (matching
  Team rows), not a coloured lifecycle dot; their state surfaces through the trailing icon-only
  status signal + unread dot. DM/team rows keep their **circular avatar** thumbnail.
- **The Project Details lane — four zones (Decision #133).** Top to bottom:
  1. **Project header** — the sticky Back · Star · kebab row over the card-less identity header.
  2. **Top tier** (`ProjectNavSection`) — the engagement's primary views as package `NavItem` rows.
     **Overview** leads every set (Decision #144): the engagement's root, its command center — left
     out only on the owner's draft, whose root forwards to Details, so the link would point back at
     the page it was pressed on. Then, archetype-specific: a **Task** gets Discussion · Files ·
     Submissions · Members (its Details view link was removed — Decision #163; the configuration is
     the footer's Edit project on every type); a
     **one-off** Timeline · Files · Submissions · Members; a **pipeline**
     Board · Files · Submissions · Members; a **session** Discussion · Calendar · Files · Members
     (`projectViewLinks`, Decision #134). **Discussion** always links
     `/projects/[slug]/discussion`; it is absent — never a dead link — when the engagement has no
     room for it. On a **staged** engagement (a one-off or a pipeline, `isStagedArchetype`) it
     leaves the top tier for the body's Discussion group, as that group's **General** row
     (Decision #409); a Task and a session keep the single top-tier link (Decision #163).
     A view's status is a trailing dot (the room's unread · a new ticket on Board · a
     revision on Submissions), spoken in the link's name. The list pulls out by the item's own
     inline margin so each row lines up with the content column. The active row is the package's
     filled `--primary` / `--on-primary` pair; its dot takes `currentColor`. That solid fill is not
     the translucent wash §B.4.2 prohibits, and it is held as shipped as a tier-3 navigation active
     state (§B.8.1) — but this is a middle-nav list, for which the directive also names
     `--surface-2` / `--on-surface`, so the row's final treatment waits on Decision #157 flag (k).
  3. **Contextual body** — a staged engagement's collapsible **DISCUSSION** group (a `LaneSection`,
     expanded by default, its open state persisted with the others) — **General** first, the
     project-wide room at `/projects/[slug]/discussion` carrying the Discussion view's activity mark
     (a dot, or the plain figure, `.proj-chan__count`), then every stage's `#` channel with its
     status glyph and unread dot, the owner's inline ＋ on the header opening the Create stage
     popover on itself (Decisions #409, #416; the separate STAGES section is gone) — plus Teams / Private Messages when the viewer has
     something in them, under the quick filters, where General answers only the Unread facet. A
     room's unread dot is the viewer's own read mark (PROJECTS CH3): set when somebody else wrote
     since they read it, cleared by the chat island's after-paint read (the tab layers its own marks
     over the server's tree, `chat-read-marks.ts`); a dot, never a count. A Private Messages row is
     a pair DM (the counterpart's avatar and name) or a group (its first other member's avatar and
     `dmChannelLabel`: its name, else its members' first names), and the room header's kebab on a
     pair DM adds **Take out of this project**, behind a `ConfirmDialog` (Decision #560). On a stage
     still waiting for its predecessor (PM-D7b, Decision #608) the header's sub-line adds the opening
     as MetaLine text from the DTO ("Starts when … completes", then "Opens 3 Dec" in `tabular-nums`),
     and review authority's kebab adds **Open this stage now**, behind a `ConfirmDialog`; a
     Task's Overview (Status · Due · Owner · Assigned) and Tasks checklist; a session's panel. The
     room is one destination: the top tier draws no Discussion link beside the General row.
  4. **Utility footer** (`LaneFooter`) — the docked `LaneCollapseButton` and, for REVIEW AUTHORITY
     (the owner or an active client-business member, `viewerCanConfigure`), an icon-only **Edit
     project** link to `/details` (`LaneIconButton` with `href` and `fillWhenActive`, so it is a
     solid `--primary` / `--on-primary` fill while `/details` is open — Decisions #144 / #163) — not
     drawn for anybody else, whose way in is the top tier's Overview. It is the one way into the
     configuration on every type: a Task's top tier no longer carries Details (Decision #163).
     Nothing else.

  The identity header's engagement name is a paragraph, not an `<h1>` (the page owns the one title),
  at `--text-base` / `--fw-semibold`, under the engagement type in the section-header register
  (`--text-xs` uppercase `--fw-semibold`, `--text-secondary`): the archetype read from the stored
  axes (`engagementArchetype` · `engagementTypeLabel`, Decision #409), then who architected it —
  "Pipeline service", "One-off project", "Session service", "Task project"; a pipeline instantiated
  from a service is never a "Calendar service". The type's glyph is a small
  filled badge on the lead avatar's bottom-right corner (`.proj-ctx__type`, `aria-hidden` — the line
  already names it), one filled role pair per archetype (`data-type`: Pipeline `--primary` · One-off
  `--secondary` · Session `--tertiary` · Task `--accent`), ringed in `--surface-2` to cut it from the avatar; it
  replaces the old top-right glyph whose type read only in a hover tooltip. Every edit affordance on
  `/projects` (Edit project in the footer and rail, the Details links, a file rename) is the registry's
  `square-pen`; its description is clamped to three lines with an in-place
  **Show details** disclosure (`aria-expanded`), drawn only while the text is actually clamped.

  Collapsed (`.ui-splitter[data-mode="collapsed"]`), `ProjectRail` mirrors the same view set as
  `--shell-nav-block` (48px) squares, each in a portal `Tooltip` with its status folded into the
  name, with Add stage · review authority's Edit project (`.proj-railbtn--edit`, the same solid
  `--primary` fill while `/details` is open) · the docked expand toggle at the foot. The
  expanded and collapsed toggles are one `LaneCollapseButton` hitbox.

**The frame panel (Decision #129).** `MiddleNav` takes an optional **`panel`** — a third grid column
(`.ui-middle-nav__panel`, `grid-template-columns: auto minmax(0, 1fr) auto`) that spans **all three
rows** on the inline-end side, as the lane does on the inline-start side — except under a header
band. The **header band spans the panel column too** (`grid-column: 2 / -1`), so its trailing
actions keep one position whether the panel is open, closed or being dragged; the panel then starts
below the band (`grid-row: 2 / -1`, pinned at `--shell-topbar-h + --shell-midnav-header-h`). The
**footer band runs only between the lane and the panel**, and the panel runs to the viewport bottom,
cutting through the footer band's row. It takes the lane's
geometry for the lane's reasons: `sticky` at `--shell-topbar-h`, `max-block-size` as a cap (never a
definite height, so it never bids the `1fr` row up), `align-self: stretch`. With a panel docked, the
Green canvas becomes a **card rounded on all four exposed corners**: `.ui-page-canvas::before`
subtracts `--shell-panel-cur-w` from its width, adds the `--hairline` end seam (coincident with the
panel's resize track) and rounds its end corners to mirror its start corners (top always; bottom
when a footer band sits beneath). `--shell-panel-cur-w` is `0px` unless a panel stands open — keyed
on the panel's own `data-open` and the docking breakpoint, so width, seam and corners cannot
disagree. The panel **docks only from 1280px**; below that the wrapper is `display: none` and the
registering surface presents the same content as a right `Drawer`. The slot is filled per route by
`middleNavPanelFor` in the dashboard layout (`UserShell`'s `middleNavPanel`, wrapped in the
`MiddleNavPanel` island): a one-to-one conversation's context panel on `/messages/[id]`
(`conversationPanelFor`) and a project channel's Task · Stage · Channel details on its Chat view
(`channelPanelFor`). Other tabs register none — the board, files and timeline views keep the canvas's
full width, and their Details control opens the drawer. Docked open/closed is ONE shell preference
(`features/shell/core/context-panel-state.ts`), toggled from the header band's Details control.

A panel can instead dock by **selection** (Decision #322): `middleNavPanelDock={{ dock: "selection",
open }}` makes the `MiddleNavPanel` island an inspector — open exactly while its owner holds a
selection (`selectionPanelOpen`), never written to the remembered Details choice, painted open in the
first byte when the address names one (`open`), and closed by dragging it shut like any close. No
scrim in either case: a docked panel shares the frame. The workspace Members module's member
inspector uses it (`workspacePanelDockFor`), and so does every file drive's `FilesInspector`, whose
owner opens it from the header band's Details toggle rather than on a pick: `selectionPanelOpen`
follows the files-only remembered choice in `features/files/core/details-panel.ts` (closed by
default), kept apart from the shell's Details preference because that one defaults open (Decision #399).

## The inbox lane

_`MessagesSidebar`, `features/messaging`. Decision #789._

The conversation list beside `/messages` and an open conversation is a `MiddleLane` (§C.1):

- **Header.** Tabs Primary · Requests · Archived, then the search and the filter popover. When open, the
  Starred and Unread quick filters stand under the search; compact and closed they move into the
  popover, and the button counts them there with the rest. Unread is a filter, not a tab, so it can
  narrow any of the three.
- **Rows** (`ConversationRow` over `LaneRow`). Open: the avatar, the name and one line of time and last
  message. Expanded: a longer last message, with the time at the row's end. Compact: the avatar, the
  name and an unread dot. Closed: the avatars, with their dots. The row's kebab and its right-click open
  one menu (`conversationMenu`, Decision #787).
- **Footer.** The teal New message, the black Message requests circle with its unread count (pressed
  while Requests is shown), Message settings and the close toggle, in the shared lane's order.
- **States.** A failed read with nothing to show says "Conversations didn't load" with Try again, never
  "no matches". A failed read over rows already on screen keeps them, under one line.
- **Below 768px** there is no lane: `/messages` is the inbox list itself (#339 (e)).

The two empty canvases, no conversation open and conversation not found, are the shared `EmptyState`.

## `QuoteThreadCard`

_`features/quotes`. Decision #522._

- **QuoteThreadCard** — one quote move inside its message bubble: the move from the viewer's side,
  the listing, the terms as they stood (price, turnaround, revisions, up to four deliverables), the
  **Terms ref** (the first eight characters of the terms' SHA-256, the full hash in a `Tooltip`),
  where the offer stands now as a lifecycle `Tag`, and the act the viewer may take on the request's
  live offer (Accept · Decline · Continue to checkout · Withdraw).
- Unboxed inside the bubble; read through one batched `quote-cards-state` request per thread.
  **QuoteCard** gains the buyer's answers, the terms reference and a `<details>` history of every
  move;
- **QuoteOfferDialog** composes a seller's own quote with a service picker; **QuotePanel** offers
  **Send a quote** in the conversation drawer and the catalogue client drawer.

## Editing and deleting a message

**Editing and deleting a message (PROJECTS CH1, Decision #562): `MessageEditor`,
`DeleteMessageDialog`, and the bubble's edit states (`features/projects/components/`).** The bubble's
`…` menu (`MessageActions`) and its highlight-mode menu (`MessageContextMenu`) gain **Edit message**
(a pencil, `EditIcon`) and **Delete for everyone** (`TrashIcon`, `ui-menu-item--danger`), rendered
only while the surface passes `onEdit` / `onDelete`: the author's own message, inside the room's edit
window for Edit, in a room nothing freezes (`messageEditOffer`, the doors' rule, against the page's
`permissions.edits`). `MessageEditor` is the bubble's body in place: the composer's four-mark Quill
field (`useComposerEditor`, now with `initialOps`) opened on the message's own words and formatting,
the `FormatBubble` over a selection, a Meta hint ("Enter to save · Esc to cancel", or "To take it
back, delete the message instead." when blank) and two `Button`s at `sm`: Cancel (`secondary`
`text`) and Save (the one filled control, `loading` while it saves, disabled while blank). A bubble
being edited (`data-editing`) leaves `--primary` for `--surface-1` with the `--hairline-strong`
border an interactive field takes, up to 36rem. `DeleteMessageDialog` is the one confirmation
(`ConfirmDialog`, `acceptSeverity="danger"`): "Delete this message for everyone?" · Delete for
everyone · Keep it. An edited message carries an **Edited** `MetaLine` (`xs`, `span`) under the
bubble, visible to everyone; a deleted one (`data-deleted`) is a tombstone, "Message deleted" in the
Meta register, italic, on `--surface-1` whoever sent it, with no menus, reactions, files or link
previews. Styles: `features/projects/styles/message-edit.css`. Dev Context Switcher: **Message
edits** (`chatEdits`: Auto · Open · Archived · Dispute).

## Message delivery states

**Message delivery states (Decision #684): `MessageDelivery` and the page's outbox
(`features/projects/components/MessageDelivery.tsx`, `features/projects/core/chat-outbox.ts`).**
Send clears the composer at once and hands the draft to the outbox, a module signal the composer and
every feed share (they are separate hydration roots). `ChatFeed` and `PopoutChat` draw its local
copies below their stored rows as the viewer (`ownSenderOf`, so a copy groups exactly as its stored
row will) and pin to them, again when one fails or is blocked while the reader is at the end
(`pendingStateKey`); the stored row replaces its copy once, whichever arrives first, the send's
answer or a poll's echo (`claimEchoes`). `MessageBubble` takes `delivery` (`deliveryOf`): the row
carries `data-delivery`, and one `MessageDelivery` line sits under the bubble, never in the side rail
(a phone hides the rail, and a failure must be seen there). **sending**: the bubble at
`opacity: 0.78`, the time with a 12 px `clock` (`Icon` `2xs`) and, while files upload, an
indeterminate 2 px track (`--surface-2`, a `--primary` sweep over `--dur-ambient`) with "Uploading 1
of 3", then "Checking". **sent**: the stored row mounts with a `--dur-fast` `--ease-standard` fade
from 0.78 to 1 (an animation, because the stored row is a new node) and a `check` that holds, then
folds away over `--dur-ambient` (the outbox's `SENT_LINGER_MS`). **failed**: a `--danger`
`alert-circle`, "Failed to send" (or "Not sent · {reason}") in `--danger`, and `link` `Button`s at
`sm`: Retry, or Edit when only a change to the draft can fix it (`danger`), and Remove (`secondary`);
Edit says why when the composer already holds a new draft. **flagged**: the same mark, "Blocked:
explicit content detected · Not delivered" (or "suggestive content detected", "unsafe file"), its
`title` the server's own sentence (which names nobody and no age), and Remove only, never Retry. A
failure is a `role="alert"`. A copy that is not stored has nothing to act on: no `MessageActions`, no
`MessageContextMenu`, no selection, no file preview, and the line replaces the side rail's own time.
The line is `--text-xs`, `tabular-nums`, in `--text-secondary`. Reduced motion (both channels): no
fades, the track is a still half-opacity bar, and the check stays until the entry leaves. Styles:
`features/projects/styles/message-delivery.css`.
