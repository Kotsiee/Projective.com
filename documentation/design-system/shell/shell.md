# The navigation shell

The four-profile layout: top bar, rail, middle nav and page canvas, on desktop and mobile.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## Part D — Navigation Shell (Application Layout)

Preserve the functional shell architecture; modernize its execution.

**Four navigation profiles (form-factor × auth).** The shell resolves to one of four configurations,
selected by viewport and auth state (auth is resolved **site-wide** in the global middleware so
Home/Explore render the user shell when signed in). The landing pages `/` and `/features` take none
of the four: they render in `LandingShell` whatever the auth state (Part E, "Off-system surfaces";
`ROUTING.md`):

1. **Desktop Guest** (every guest-reachable route) — the unified floating `GuestShell`: the same
   scroll-adaptive glass `SiteHeader` (floating and inset at the top, docked full-width once
   scrolled, #348; How it works · Explore · Pricing · Features, the Explore item carrying the
   discovery megamenu — Helpers · Services · Projects · Products — and a pill search; the landing
   pages wear the same bar, #347) over a **full-bleed body**, plus, on
   routes that supply one, a **floating
   glass side nav** (the route lane — no splitter handle, a footer collapse toggle) and a **floating
   glass sub-header**. Guests never render the full-bleed `ui-shell-topbar` or the full-height
   `ui-app-shell__sidebar`.
2. **Desktop User** (site-wide incl. Explore) — the unified **L-shell** below: the header layers
   join the left sidebar; header (main + middle) carry a `--glass-blur` backdrop blur while the
   sidebar is **explicitly opaque** (no blur); regions are separated by single-edge `--hairline`
   seams. On a tablet (768–1023px) it is the same shell with its rail and lane held at their icon
   widths, and the lane opens over the page (§D.2, Decision #806).
3. **Mobile Guest** (`< --bp-md`) — compact glass header (icon mark · centered search ·
   veggie-burger → blurred side drawer of megamenu accordions); the `GuestShell`'s floating side nav
   and sub-header **drop** (header + full-bleed body only). _[Phase 2/3]_
4. **Mobile User** (`< --bp-md`) — a glass header in one of two modes, resolved per URL (§D.3: a
   top-level page's title or the brand, then Search · Create · Notifications · avatar; or the way back,
   the page's name and its own actions) + a persistent glass bottom nav.

The authenticated shells (2, 4) are one composition — `UserShell` (`apps/web/features/shell/`) —
shared verbatim by the `(dashboard)` layout and the authed branch of the `(public)` layout, so there
is zero layout duplication. The guest shells (1, 3) are **likewise one composition** — `GuestShell`
(`apps/web/features/shell/`) — shared verbatim by the `(public)` layout and the guest branch of the
`/[handle]` profile layout, replacing the prior split between the marketing header and
`AppShell persona="guest"` (see D.5).

**One route renders no shell at all — the file inspector (Decision #161(C), flagged).** At the
product owner's direction `/inspect/[fileSlug]` lives in its own route group, `routes/(standalone)/`,
which has **no `_layout.tsx`**: the page renders straight inside `_app.tsx` (tokens, accessibility
overlays, `DevMount`), so neither `UserShell` nor `GuestShell` is constructed for any of the four
profiles. That is a fifth shell mode ("none") the four-profile matrix above and the D.6 rule ("a page
is not a candidate because it is dense, important, or 'wants to feel focused'") do not provide for; it
is logged as a flagged deviation, not a new profile, and nothing else may join the group without its
own decision. The page brings its own minimal frame instead (`apps/web/features/inspector/`, BEM block
`ins-`): a solid `--surface-1` top bar (the Projective mark linking `/`, the file name, inline
`--text-secondary` metadata, Download, full screen, the panel toggle) separated by one hairline from a
viewport-filling body — the canvas and, at `--bp-md` and up, a horizontal `Splitter` with a solid
details panel; below `--bp-md` the panel becomes a floating bottom sheet (the one place its
`backdrop-filter` scrim is sanctioned, §B.4.3). Floating zoom readouts over imagery may use the
glass `::before` underlay as marks on photography; every region background stays solid. The canvas
alone takes `touch-action: none` for pinch and pan, on the #159 precedent.

**The outbound-link interstitial joined the group by its own decision (Decision #682).** `/exit`
is a security gate a reader meets between a message and another site, so it renders as one
focused card on the bare page rather than inside either shell: `min-block-size: 100svh` on `--bg`,
the Projective mark (28px, `--primary`, linking `/`) centred above a card of at most 30rem on
`--surface-1` (`--radius-xl`, padding `--space-6` stepping down fluidly). The card is separated by
the tonal step alone — it is not a control, so it takes no four-sided border (gate 1; the #681
ruling) — and so is the destination well inside it (`--surface-2`, `--radius-base`: the 20px
re-hosted favicon or a glyph, the host in `--fw-semibold`, the full URL in `--font-mono` and
`user-select: all`, an icon-only ghost **Copy URL** once hydrated). Top to bottom: a 40px glyph circle
(`external-link` on `--surface-2`; `warning` on `--warning-tint` / `--danger-tint` when flagged), the
heading (`--text-2xl`, `--fw-medium`), the status as a `MetaLine` ("Suspicious link · reason" — never
a pill, §B.11), one sentence of advice, the well, the canonical `Checkbox` ("I understand this link
may be unsafe, and I want to open it") when consent is needed, and a pair of `Button`s (each sized to its one-line label: when both do not fit, Continue wraps onto a full-width line of its own and a long host ellipsizes, never breaking across two lines) in
href mode. The pair follows the risk (§B.8.1): flagged — **Go back** takes the one fill (`primary`)
and **Continue to {host}** is the `danger` outlined alternative; unchecked, unverified or safe — Go
back is tier-4 neutral outlined and Continue the `primary` fill; blocked — Go back alone. Tier 1 is
never used: nothing here starts a money flow. Without JavaScript Continue is the consent form's live
submit (the required box is the gate); hydrated, it is disabled until the box is ticked, then
becomes the link. Go back walks the tab's history, else closes the one-entry tab a message link
opened, else goes to `/home` (`/` for a guest).

**The same canvases open in place, inside the file preview modal (Decision #162).** The modal
(`AttachmentPreviewModal`, BEM block `fx-modal`, `features/projects/components/preview/`) is a
hand-rolled `BodyPortal` workspace modal — not `Dialog` (#67(C)) — that mounts the inspector's own
viewer through `useInspectorHost(asset, { signedIn, embedded: true })` and the embed components in
`features/inspector/components/embed/` (`InspectorEmbedStage`, `InspectorChipBar`,
`InspectorEmbedControls`, `InspectorEmbedFacts`). An embedded shell runs with URL sync, printing
and document-level keys off (keys are scoped to the `data-ins-key-scope` panel), the stages hide
their own floating bars in favour of one on-canvas chip bar, and a 3D model hands off to `/inspect`
through a model card. On desktop the panel is a header (category glyph, the renameable name, inline
`--text-secondary` meta, Star · Download · Copy link · Open in new tab · the aside toggle · Close),
a horizontal `Splitter` of a solid `--bg` stage and a solid `--surface` aside (facts, the viewer's
controls, the source message, notes, shortcuts), and a thumbnail tray. **The mobile preview sheet:**
below `--bp-md` the panel goes fullscreen (`100dvh`, radius 0, no scrim drawn beneath an opaque
panel) and the aside becomes an in-panel `InspectorSheet` opened by a floating Info button — not a
portal, its own Escape layer (the first Escape closes the sheet, the second the modal),
swipe-down to dismiss with a grip, a half / full snap by drag or its Expand button, a solid
`--surface-1` panel over a solid tonal scrim with **no second blur** (`scrim="solid"`; `/inspect`
keeps its blurred `scrim="glass"`), focus moved in on open and back to the Info button on close,
and no animation under either reduced-motion channel. The chip bar carries zoom out · level · zoom in
· fit · rotate · reset for an image or SVG and page n/N + zoom for a PDF; pinch and twist stay on the
canvas only.

**The footer toolbar (Decision #401).** `InspectorChipBar` and the theater's `TheaterChrome` render
one component, `CanvasToolbar` (`.ins-footbar`, `features/inspector/components/`): the canvas's own
chips once it is ready, then a separate pill holding Fullscreen (Exit fullscreen in the theater), so
every canvas, chips or none, has the button beside the context-menu row. It fades out
`TOOLBAR_IDLE_MS` (1.8 s) after the last pointer, wheel or key activity over the stage box (the whole
frame in the theater) and is back on the next movement with no fade-in; hovering it, focus inside it
or a menu it opened (`aria-expanded`) holds it up, and a hidden pill takes no pointer events. Under
either reduced-motion channel the fade is removed. The theater also takes the whole document
fullscreen through the Fullscreen API (`useNativeFullscreen`): the document, never the canvas, so
body-portalled menus, tooltips and dialogs still show; it leaves only a fullscreen it entered, a
browser exit (Escape) closes the theater, and a refusal (iOS, a frame without `allowfullscreen`)
leaves the in-place theater on its own.

**The preview ladder (Decision #401).** A file is drawn by our own canvas first (stored bytes through
the inspector, or `FilePreview`'s own picture, player and text), then by an allowlisted provider's
viewer in a sandboxed frame (`ProviderFrame`, `.ins-frame`: a connected Google Drive file, or a link
to Google Docs, Sheets or Slides, YouTube, Vimeo, Loom or Figma, resolved by `embedFor`), then by
the standard fallback (the link card, or the file's name and Download). The frame shows a `Loader`
until `load`, an outlined "Open in {provider}" button under it, and gives way to the fallback, with a
sentence saying so, on `error` or after `EMBED_LOAD_TIMEOUT_MS` (10 s) without `load`.

**The bar's Share and theme switch (Decision #402).** `/inspect`'s `InspectorBar` ends Share ·
Download · Fullscreen · the light/dark switch · Details. Share and Download are outlined `sm` buttons
(icon-only `ToolButton`s below `--bp-md`), and the switch is the shared `ThemeToggle` drawn as a
`--fld-h-sm` ghost circle with `--secondary` ink, like the bar's other tools. Share and the canvas
menu's Share row hand out one address (`inspectShareTarget`): the share slug the visitor arrived
with, else the live share link of a link or public file, else the inspector page. Only the page's
own address is `with-access`; for it the share modal keeps Copy, drops the app rail, and says in one
`--text-secondary` line that only people who already have access can open it, ending in a **Manage
access** text button (the file's manager only) that closes the modal on the panel's Access tab.
Copying the link confirms with a toast where the page mounts a stack, and the bar's own status line
then stays quiet. Canvases follow a live theme flip: the 3D model's hidden swatch probes are exempt
from the global colour crossfade so a flip is read at its end, and a paused audio waveform repaints
on `dsConfig`.

**The Access tab (Decision #402).** `/inspect`'s panel has a third tab, Access (`INSPECT_PANEL_TABS`;
the preview modal keeps View · Details and shows View for a remembered Access). `AccessSection`
(`features/inspector/components/access/`, `.ins-access`) reads the file's access the first time the
tab shows and keeps one page-level draft per file (`core/access-store.ts`), so switching tabs or
closing the panel never loses it. In order:
`TierChoice` (four native radios with `accent-color: var(--primary)`, each a hover-tinted row with
its `VisibilityMark` glyph and a `--text-xs` consequence note phrased for the file's library; the
chosen row carries a `--tint-subtle` primary wash; anyone but the owner reads the tier as a fact),
`ScopeRules` (an entity library's `ToggleSwitch` "Everyone in {name} can view", a project's locked
line, and the message link shares, each with its explanation behind a `HintPopover`),
`ShareLinkRow` (a link or public file's address with Copy and **Link settings…**, or **Create link…**,
both opening the hub's `ShareDialog`, which keeps the link's terms), `PeoplePanel` and
`AccessFooter`. `PeoplePanel` is `GranteePicker` (one combobox, a `--surface-2` field with a
`--primary` border on focus, whose body-portalled `ui-menu-surface` listbox is multi-select and
grouped People · Your teams & businesses · Your projects; a row toggles Add / Added and the list stays
open), then one unboxed row per grantee (`UserAvatar` for a person, a square `Avatar` for an entity,
name and `--text-xs` detail, a `sm` level `Select` (Can view · Can edit) and an icon-only Remove).
Below a 20rem panel a container query moves the level and Remove under the name. While the tier
is Private the list stays in view, dimmed to `--fld-disabled-alpha` and `inert`, with the picker
disabled and a sentence saying they get access back on Specific people. `AccessFooter` is the
explicit-save footer (Decision #402 follows settings' `FormFooter`): a live status (polite;
assertive on a refusal, which keeps the draft), "Unsaved changes", Revert and Save changes, on
one wrapping row over one hairline, and `position: sticky` to the panel's bottom while
the draft is dirty or saving. Loading is a three-line `Skeleton`, a failed read says so with Retry,
and a signed-out visitor is sent to sign in. The dev Context Switcher's **Files › Access tab** axis
(`fileAccess`) draws the tab as an owner, editor, viewer or signed-out visitor.

**Scroll model — native window scroll (every profile).** The shell flows in the document's **own**
scroll on every form-factor × auth profile. The root grows past the viewport
(`min-block-size:
100svb`, **no** `overflow` cap) and the **browser window** owns the single main
scrollbar. The chrome stays put by **pinning to the viewport, not by locking the document**: the top
bar is `position:
sticky; top: 0`; the global sidebar and the middle-nav lane are `position: sticky`
just below the top bar (`inset-block-start: var(--shell-topbar-h)`, which is `0px` while a phone's bar
has scrolled away, §D.3), each capped to the remaining
viewport height with its **own** internal overflow (`.ui-shell-sidebar__items`,
`.ui-splitter__body`) so a tall rail scrolls inside itself rather than lengthening — or scrolling
away with — the page.

> **The two rails express that cap differently, and the difference is load-bearing.** The global
> sidebar sits in a single grid row, so a definite `block-size: calc(100dvb - topbar)` with
> `align-self: start` is safe. The **middle-nav lane spans all three frame rows**
> (`grid-row: 1 / -1`, so its own header/footer align into the header and footer bands), which makes
> a definite height on it an **input to sizing the tracks it crosses** — and a spanning item's
> contribution lands on the flexible `1fr` content row **without the auto-sized bands being deducted
> first**. So the lane must cap with **`max-block-size`** and **stretch** to its area, never
> `block-size` + `align-self: start`. With the definite height it sized the content row to the whole
> viewport remainder and the bands then stacked _on top_, making the frame taller than the viewport
> by **exactly (header band + footer band)** — a document scrollbar on every laned route meant to
> fit the screen (measured at 720px: 98px on `/projects/{id}/{channel}/tasks`, 50.4px on `/…/board`,
> 48px on `/…/calendar` and `/@handle/availability`). A long body is unaffected either way: the rows
> already exceed the cap, so the lane clamps to it.

**A surface that is meant to fit the screen fills its grid row; it does not re-derive one.** The
Kanban board (`.brd`) and the in-app calendar (`.cal-surface`) are `flex: 1 1 0` down the
`.ui-page-canvas__body` column rather than computing `100dvh` minus a guess at the chrome above and
below. Those guesses cannot be made correct: a band's height is whatever the route mounts into it,
and which bands exist changes per route. **The basis must be `0`, not `auto`** — the frame is
content-sized so the window can scroll a long body, so an `auto` basis lets the surface's natural
height bid the `1fr` row larger and the frame grows to honour it (measured: a 639.83px board demand
against a 621.61px region — 18px of scrollbar on a board already told to fit). A `0` basis
contributes nothing intrinsically, so the row is sized by what is **left** and the surface expands
into exactly that; its own columns / time grid keep the internal scroll, which is where that
overflow belongs. For the same reason such a surface carries **no `min-block-size` floor** — a floor
taller than the region is precisely how a fit-to-screen page grows a scrollbar on a short viewport.

The Green body (`.ui-page-canvas__body`, `overflow: visible`) flows naturally: its content lengthens
the document and the window scrolls it, while in-view chrome (the channel header **band** + the chat
composer **footer band**) sticks to the viewport within that same window scroll. The nested frames
use `overflow: clip` (for the rounded corners), which does **not** establish a scroll container, so
every sticky descendant resolves against the window — one scrollbar, no nested traps.

**The canvas ends at the footer band's measured top edge.** With a footer band, the Green surface's
viewport-fixed fill stops above it and rounds its bottom corners (both, with a docked panel). The
height it subtracts is the band's live height, `--shell-midnav-footer-cur-h`, published on
`.ui-middle-nav` by `publishFooterBandHeight` (`FooterBandBridge` island). `--shell-midnav-footer-h`
is only the band's floor and the pre-hydration fallback: a fill cut at the floor ran 42px under the
90px chat composer and buried both bottom corners and the bottom hairline. Never hand-tune a
per-surface offset for this; the band can change height at any moment (a multi-line draft, attachment
cards). A selector that gates on the band must not nest `:has()` inside `:has()`. That form is
invalid, and the browser drops the whole rule.

**One scrollbar, everywhere.** The root document and every inner scroll container share a single
always-visible **10px** bar (`styles/index.css`), declared once against `*` and the bare
`::-webkit-scrollbar-*` pseudo-elements so it reaches `html`/`body` as well as every descendant:
`scrollbar-width: thin` + `scrollbar-color` for Firefox and the standard, the richer pseudo-elements
for Chromium/WebKit, both fed from the SAME two tokens so the engines cannot drift. Buttons/arrows
are never drawn. `width` and `height` are both set — a horizontal bar's thickness is its `height`,
and setting only `width` leaves it at the UA default; physical rather than logical here because
`::-webkit-scrollbar` is a non-standard construct with no writing mode of its own, so this is not an
§A.6 exception.

**The thumb is a token; the track is a surface.** `--scrollbar-thumb` / `--scrollbar-thumb-hover`
are generated by the theme engine off the neutral-variant ramp through `fg()`, so they follow the
mode AND widen under the high-contrast overlay — a thumb is a graphical control, so it clears the
**3:1** of WCAG 2.2 SC 1.4.11 against **every** surface it can abut (measured: 3.17:1 at worst on
`--surface-3`, 3.89:1 on `--bg`, hover ≥4.83:1, high contrast ≥4.83:1 / ≥7.14:1, identical in both
modes). `--scrollbar-track` is NOT a palette entry — it is whatever surface the scroller sits on —
so it is declared once at `:root` as `var(--bg)` and RE-SCOPED on each container that establishes a
surface. Custom properties inherit, so only the surface ROOT carries a rule and every scroller
inside it follows: this is the whole mechanism, and it is why a body-portalled panel needs scoping
most of all (it hangs outside the shell and would otherwise take the page ground). A **translucent**
panel takes `transparent`, never a tone — its ground is a `color-mix` over whatever is behind it, so
an opaque track would draw the seam the veil exists to avoid. A surface nobody scoped still inherits
`--bg`, which is the correct answer for anything sitting directly on the page.

A component that renders its own overlay bar (`.ui-scroll-area__viewport`, `.ui-scrollpanel__viewport`,
`.cal-tg__scroll`) or a horizontal rail/tab strip that must show none opts out at class specificity
with `scrollbar-width: none` **and** `::-webkit-scrollbar { display: none }` — **both**, or one
engine hides the bar and the other does not.

> _History: this **reverses Decision #20's** locked-viewport model and returns to the
> native-window-scroll intent of Decision #15/#27. Decision #30 briefly re-pinned the middle-nav
> frame (internal content scroll) so its rounded corners wouldn't scroll away; **Decision #31
> reverses #30** — the middle-nav region is back on the native window scroll, and the chat composer
> moves from inside the scrolling body to a sticky **middle-nav footer band**
> (`.ui-middle-nav__footer`). The old `.ui-page-canvas__scroll` is renamed `.ui-page-canvas__body`
> (it no longer scrolls — the window does). See root CLAUDE.md §8 Decisions #27/#30/#31.
>
> The **self-hiding** scrollbar this section used to describe — transparent at rest, revealed on
> container hover or by a `[data-ui-scrolling]` stamp from a global `ScrollIdle` island, and scoped
> `:not(html):not(body)` so the window kept the raw native bar — is **retired**. It shipped two
> scrollbars with two behaviours and two colour vocabularies, and its thumb was registered at a tone
> that measured **1.00:1** against `--surface-3` in dark mode (the identical colour) and 1.23:1 at
> its best. `ScrollIdle` is deleted with it: with the bar always drawn it had nothing left to
> reveal._

### D.1 Desktop layout

- **Corner-curve framing.** The app frame keeps Projective's signature **rounded outer-corner
  framing** — the nested frames inset with the **fluid** `--radius-container-lg`/`-xl` curvature
  (§A.3; the body `PageCanvas` carries the largest, `--radius-container-xl`) — a recognizable,
  non-generic silhouette.
- **Visual segregation (Desktop User).** Header layers use
  `backdrop-filter: blur(var(--glass-blur))`; the left sidebar carries **no blur** (opaque
  `--surface-2`). Region seams are **organic flowing `--hairline` contours**: a single hairline on
  each nested frame's two exposed edges (top + inline-start) that **curves along the frame's large
  corner radius** rather than reading as mechanical straight lines. Because it hugs one continuous
  edge that follows the radius, it stays within §B.4 (a single hairline, not a four-sided box).
- **Dual-level navigation:**
  1. **Global website sidebar** (left, `64px` collapsed / `224px` expanded): top-level destinations
     (Home, Explore, Messages, Projects, Services & Products, Teams, Businesses, Dashboard, Wallet).
     Buttons lay out with **meticulous vertical alignment** and **consistent spatial padding** — a
     single icon column axis, equal row rhythm, labels appearing on expand without shifting the
     axis.
  2. **Page-level contextual middle nav column:** a second, context-specific column for the current
     section (e.g. within a Project: Board / Timeline / Finance / Team / Stages).
- **Right-click menus (Decisions #370, #372).** A right-click on the header bar's EMPTY space opens
  Create (the `+` button's own rows) · Notifications · Saved · Basket · Profile · Settings · Submit
  feedback · Refresh page — make something, what needs looking at, who you are, the page; its links,
  buttons and search keep the browser's own menu. Saved, Settings and the Create rows are plain links
  (click opens, middle-click a new tab) whose Open · new tab · new window · Copy link rows unfold only
  on a right-click on the row; Profile opens the person's own profile and, only when they hold
  another context, unfolds the context switcher on hover. On Messages · Projects · Catalogue · Teams ·
  Businesses the rail menu lists the viewer's top three there first — saved or starred first (newest
  pin first), then the destination's own ranking — read from `/api/nav/preview` only when that menu
  opens and reused for 45 s; then, on every rail link, its split Open row (hover: Open · new tab ·
  new window) and Copy link; on the empty rail, Expand / Collapse navigation. Every link row is an
  anchor, so a middle-click opens it in a new tab.
- **Collapse/expand + caching.** The rail defaults to the **slim collapsed** icon column and its
  expanded/collapsed state is cached in `localStorage` (`LocalKeys.SIDEBAR_COLLAPSED`, via
  `apps/web/utils/storage-keys.ts`). A pre-paint inline script in `_app.tsx` writes
  `:root[data-sidebar]` before first paint so the correct width renders with **no
  flash-of-wrong-state**; the `ShellSidebar` island re-syncs after hydration. The width is switched
  through one inherited custom property (`--shell-sidebar-cur-w`) rather than a rule-swap, so the
  transition animates reliably.
- **On a tablet (768–1023px) the rail is always the slim one**, 64px (Decision #806). Its toggle, the
  empty rail's Expand / Collapse menu row and `Ctrl+B` are withdrawn there, because a control that
  renders must do something; the chord is left to the browser. The remembered width is neither used nor
  changed, so it is back from 1024px up.
- **Keyboard toggle.** `Ctrl+B` / `Cmd+B` (no other modifier, not a held repeat, not a key a
  handler already took) toggles the rail from anywhere — EXCEPT while the viewer is typing: an
  input, textarea, select, any content-editable region and anywhere inside the rich-text editor
  (where the chord means bold) keep it (`features/shell/core/shortcuts.ts`, pinned by its test). The
  shortcut calls `preventDefault`, so the browser's own Ctrl+B (a bookmarks sidebar) never fires on
  top of it.
- **Toggle control.** A **labelless custom SVG** pinned **bottom-left** (sidebar footer): a rounded
  square framing a vertical dotted divider that **morphs** between the left edge (collapsed) and the
  right edge (expanded) via a CSS transform on `.shell-toggle__bar` — not a static icon swap.
- **One link height at both widths (Decision #330 (E)).** Every rail link is
  `--ui-shell-sidebar-link` (40px, declared on `.ui-shell-sidebar`) tall, collapsed and expanded.
  Its `--icon-md` glyph sits in a leading 40px cell, inset by `(--shell-sidebar-w − 40px) / 2` so the
  cell is centred in the 64px collapsed rail. Expanded, the link fills the rail's width at that
  height and reveals its label; collapsed, it narrows to the cell — a 1:1 square — and nothing else
  moves. Corners are `--radius-base` in both states.
- **Collapsed rail.** Items render as those 40px **square blocks** with one centred icon, the label
  `display: none` (no padding, no min-width left behind). Each carries a real `@projective/ui`
  **`Tooltip`** (`placement="right"`, `delay="none"` — the label is hidden, so it shows on arrival,
  opacity fade) —
  never a native `title`. The visible label is hidden but the anchor keeps an `aria-label`, so
  icon-only items are never nameless. Icons are bespoke line glyphs (`nav-icons.tsx`) — Explore is a
  **minimalist compass**, Projects an **architectural arch structure**. (Settings was removed from
  the rail — account access lives in the header profile menu.)
- **Sub-menus (YouTube-style, Decision #786).** In the expanded rail **Projects · Catalogue · Teams ·
  Businesses · Wallet** each carry a chevron at the end of their row. The icon and label go to the
  page; the chevron opens or closes the rows beneath. Home, Explore, Messages, Calendar and Files have
  none. The collapsed rail draws neither chevron nor rows.

  | Entry | Rows (at most 5) | Mark | Dot when | Show more | When empty |
  | :-- | :-- | :-- | :-- | :-- | :-- |
  | Projects | most recently active | owner's avatar, circle | unread | `/projects` | No recent projects |
  | Catalogue | listings that need attention | cover or kind glyph, square | always | `/catalogue` | No listings need updates |
  | Teams | the viewer's teams, updated first | avatar, circle | has an update | `/teams` | No teams yet |
  | Businesses | the viewer's businesses, updated first | logo, square | has an update | `/businesses` | No businesses yet |
  | Wallet | **Transactions** `/wallet/transactions` · **Analytics** `/wallet/analytics` | none | never | none | never |

  - **Nothing is read until a section is open.** Each section calls the destination's own read
    (`features/shell/core/nav-section-reads.ts`) and reuses the answer for 45 s. A failed read says so
    and offers a retry.
  - **Open sections are remembered** in `localStorage` (`LocalKeys.SIDEBAR_SECTIONS`, closed by
    default) with the number of lines last drawn. A pre-paint script in `_app.tsx` writes
    `:root[data-nav-open]` and that height, so a reload neither flashes nor moves the entries below.
  - **Active row.** On a page beneath an entry, the entry keeps its solid `--primary` fill and the row
    takes the lane's neutral `--tint` with `aria-current="page"`. It follows the address through an
    in-place page change.
  - **Right-click** on a project, listing, team or business row opens that entity's own menu, the one
    its card or lane row opens, loaded on first hover or focus.
  - **Folding** animates height and opacity (`--dur-medium`). A closed list is `visibility: hidden`, so
    it is out of the tab order. The list of entries scrolls; the toggle stays pinned.
- **Update indicators.** Micro-updates on destinations are shown as a **pulsing colored dot** (a
  visual color state), **never** a text/count badge (a `NavItem` `dot`; the visually-hidden state is
  folded into the `aria-label`). A sub-menu row's dot is still, 6px, in `--primary`. Elsewhere use
  `Badge dot` / `OverlayBadge`.
  **One source (Decision #800):** `apps/web/features/shell/core/nav-badges.ts` answers every dot on the
  chrome and the avatar's presence pip. A destination names its badge (`badge: "messages"` in
  `nav-model.ts`) and never says whether it is lit; the header tray, the rail, the phone's bottom bar
  and its Menu sheet read the same `navBadges` signal, so they cannot disagree. Each value is the phrase
  the control speaks, or `null` while the dot is off. Notifications: `/summary.unseen > 0`. Messages: an
  unread notification in the `messages` category; reading a chat reads the notices about it, so opening
  every chat with news puts the dot out (Decision #803). Basket: it holds a line. A control that opens a set of
  destinations wears a dot when any of them does and names which (`foldedBadge`: "Menu — Basket: 2
  items"), counting only what this reader is shown. The module only derives: `ShellHost` runs the page's
  one `/summary` poller and the basket read.
- **One list of destinations (Decision #802).** `NAV_DESTINATIONS` in
  `apps/web/features/shell/core/nav-model.ts` holds every place the signed-in chrome can take a reader:
  name, address, glyph, badge, access rule, active rule and the **slots** that draw it, each with its
  position there. The surfaces are projections and list nothing of their own:

  | Slot | Drawn by | Destinations, in order |
  | :-- | :-- | :-- |
  | `rail` | the global rail (`globalNav`) | Home · Explore · Messages · Projects · Calendar · Files · Catalogue · Teams · Businesses · Wallet |
  | `footer` | the phone's bottom bar (§D.3) | Home · Explore · Workspace (Projects) · Messages |
  | `menu:work` | the phone's Menu sheet (`menuNav`) | Calendar · Files · Catalogue |
  | `menu:entities` | the same | Teams · Businesses |
  | `menu:commerce` | the same | Wallet · Basket · Saved |

  To add a destination, add one entry. A rail destination also needs one phone slot, or a phone cannot
  reach it; `nav-model.test.ts` holds that, and that each reader is shown the same places on both.
  Basket and Saved have no rail entry: on a desktop they are the header's Basket control and the account
  panel's row.
- **Alignment discipline:** sidebar button icons share one vertical centerline at both widths;
  padding tokens are fixed so nothing jitters between collapsed and expanded states.
- **Header element layout (Desktop User):** a strict left→right flow over a three-track grid
  (`minmax(max-content, 1fr) minmax(0, max-content) minmax(max-content, 1fr)` on the user
  `ShellTopBar`): the outer tracks are equal, so the centre track sits on the bar's exact midline
  whatever either side holds, and each is floored at its own content, so nothing is drawn under the
  search. At ≥ `--bp-md` both sides also share one 11rem floor (just over the tray), so on a narrow
  bar the pill shrinks on the midline (448px → 368px at 768px) before anything moves; only a side
  that outgrows that floor makes the midline give, never overlap (Decision #369, amending #356's
  "centred in the room the mark leaves"). _Left block_
  — the Projective brand mark (1:1 icon). _Centre_ — the **integrated search** (`NavSearchBar`
  island, `AppShell`'s `search` slot): the guest header's pill search (Decisions #347, #348) set
  wider and lower (Decision #356) — `--radius-full`, one hairline and a `--tint-faint` fill at rest, a
  decorative glyph, "Search Projective…" in `--text-sm` and the shared ghost `ScopeSelect` (the
  results header's scope dropdown) fused at its end behind a hairline; no `Kbd` hint (Ctrl/⌘ + `/`
  still focuses it). 2rem tall; with the text field focused or holding a query it widens 28rem → 36rem
  (the scope selector alone leaves it at rest, and a scope pick hands focus to the field) and lifts onto
  solid `--surface` with `--hairline-strong` and `--elevation-low`. Under it sits the shared
  `SearchSuggest` typeahead over the picked scope (Enter goes to `/explore?q=`, plus `&category=`
  off "All"). Desktop-first: the mobile shell supplies its own search overlay. _Right
  block_ — the `HeaderTray` island, left→right: **Create · Notifications · Basket · User Profile**, led by screen sharing mode's
  eye-off mark while the mode is on (§B.14 item 4),
  every control vertically centered with **soft circular** hover highlights (`border-radius: 999px`,
  not rounded squares).
  - **The tray owns controls and nothing that must outlive them** (Decision #802). The inbox poller, the
    Notifications and Basket drawers, link-intent prefetch for menu rows and the shell's chrome
    stylesheet belong to the `ShellHost` island, which `UserShell` mounts once beside the frame at every
    width; the drawers open on two shared signals, `notificationDrawerOpen` and `basketDrawerOpen`. The
    avatar opens `AccountPanel`, one body for the desktop popover and the phone's side sheet. The bar's
    right-click menu (`HeaderContextMenu`, Decision #370) hangs off the `<header>` itself, never off a
    control in it.
  - **Create** opens a context-aware quick-create menu (Popover): Project · Team · Business ·
    Service · Product, gated on the hydrated `UserContext` exactly as the sidebar is
    (`createMenuOptions`) — the seller surfaces (Service/Product) appear only for `isFreelancer` (so
    a client/buyer-only profile never sees "Create Product"), Business follows the buyer-side
    allowance (Decision #230 (a)), Team is hidden inside an `enterprise` context, and a restricted
    (13–17) account keeps Project alone. **Every entry opens a create flow that exists** (§3 gate
    11, Decision #295): Project → `/projects?create=1` (the feed's Quick-Init), Team →
    `/teams/create`, Business → `/businesses/create`, Service / Product →
    `/catalogue?create=service|product` (the seller console's Quick-Init on that kind). A plain press
    opens the modal **over the current page** and goes nowhere: the entry stays a real link, which the
    global create host takes (§D.15, Decision #788). There is no
    Create Article until member posts have a create flow — `/articles/new` is the editorial reader's
    404; a test resolves every entry against the route tree. Project's href is ONE constant,
    `PROJECT_CREATE_HREF` (`actions-model.ts`), and the
    menu's, the nav model's and the bottom bar's tests ask one shared check (`core/route-tree.ts`
    `staticRouteServes`, every route group at any depth, never a `[param]` that 404s the address).
    The restricted filter reads each target through `isRestrictedHref` (`restricted-surfaces.ts`:
    `isRestrictedPath` over the link's `hrefPath`), the same predicate the sidebar filters by, so a
    hidden link and a guarded page cannot disagree.
  - **Notifications** and **Basket** each open a **right-side** sliding `Drawer` (the Drawer's solid
    `--surface` over the backdrop blur — the 92% glass veil was removed, §B.4.2; "View all" and the
    basket totals + checkout sit in the pinned `footer`). The basket drawer's **header is a switcher**
    (`BasketSwitcher`, grouped Personal / each team / each business, every basket and list with its
    count and selected subtotal, "New list" last — which opens `NewListPopover`, a `Popover`
    anchored `bottom-end` under the switcher, never a centred dialog with a second scrim over the
    drawer, §B.10; the same popover serves the checkout header band and the `/checkout` lane); its
    **body** keeps the server's groups, the saved-for-later shelf and the error / empty states, with
    `shimmer` `Skeleton` placeholders built on the real group-head and line boxes (so each is the
    height of what replaces it) while a read or a list switch is in flight; rows are hairline-separated
    with no nested cards (§B.9.7) — a `sm` `Checkbox` level with a 1:1 `AspectRatio`
    `ProgressiveImage` thumbnail (the line kind's glyph on the solid `--surface-2` ground when the
    picture is missing or fails), and Save for later · Move · Remove as icon-only text `Button`s behind
    a `Tooltip` with an `aria-label` (§B.8.5) — and a ticket or session line states what paying does in meta text
    ("Funds {freelancer} to start {ticket}. Held in escrow, released when you approve the work." / "Held in
    escrow until after the session."); its **footer** is Subtotal · Creator discounts · Service fee
    (when there is one) · **Total** in `tabular-nums`, the total being what the buyer pays before tax
    (Decision #764; a valid promo is a note below, never a third deduction — `total`
    excludes it), **View all baskets** (tier 4, `neutral` `outlined` on the standard radius, a link)
    and **Proceed to Checkout** (the tier-1 commit pill, `accent` `filled` `rounded`, §B.8.1 /
    §B.8.4; opens step 1), disabled with its reason stated when nothing is ticked. Both drawers are
    light hosts in the shell bundle: the basket's keeps its data half mounted (`useBasketDrawerScope`,
    so the dot's count is read on every page) and the notifications' nothing but a handle, while each
    drawer's UI is fetched in its own chunk (`lazyComponent`, `utils/lazy-component.ts`) on the
    trigger's hover or focus, or on first open — a chunk that cannot be fetched sends the press to the
    full page instead (`/checkout`, `/notifications`). Every figure renders through
    `Amount`/`MoneyView` and follows a currency switch (Decision #70(D)/(k)). Both read live data through thin services:
    the basket through `BasketService`, notifications through `NotificationService` over
    `/api/notifications/*` — the drawer's anatomy, filters, rows and live behaviour are §D.9.
    Unseen state shows as a **pulsing dot**, never a count (notifications: `/summary.unseen > 0`).
  - **User Profile** is the person's avatar inside a **profile-completion ring** (`ProfileProgressAvatar`
    — an `aria-hidden` two-circle SVG on `pathLength=100`, so `stroke-dashoffset` is the missing
    percentage; `--primary` arc on a neutral track, `--success` at 100%, offset transitions on
    `--ease-standard`, jump-to-final under both reduced-motion channels, `--outline` track under
    `data-contrast="high"`) with a **presence pip** at its foot, three shapes (hue AND fill, so it
    survives the CVD overlays; Decision #680): solid `--primary` teal while inside a PUBLISHED working
    band, half-filled `--warning` amber when they or their calendar say Busy, hollow `--text-secondary` outside it (Away); absent when no hours are
    published. With no status set and nothing on the calendar, presence comes from the hours and the clock
    (`presenceAt`); how much work somebody holds never changes it (Decision #769). No ring is drawn while completeness is unmeasured — never a ring at 0% for a
    profile nobody read. The trigger's `aria-label` speaks both ("Your account, profile 80% set up,
    away"). It opens the account Popover (`label="Account"` → a named `dialog`, portalled, first focus
    on the Acting-as row), top to bottom: the **identity block** (ringed avatar · name with its
    `VerificationStampBadge` crest · `@handle · Trusted standing` as inline meta text · the presence
    line, a link to the hours editor whose `Tooltip` is the weekly schedule); the **Acting as** row
    (the one tonal `--surface-1` fill — it is a control) opening the in-panel context switcher (the
    person, then Teams · Businesses · Enterprises); the **profile-setup nudge**
    (`AccountSetupNudge`, Decision #155 — the score is `org.fn_compute_profile_setup_progress`'s, a
    finished sign-up reading 40%): below 100% `Profile setup 60% · 2 steps left`, a slim
    `ProgressBar` and an inline checklist disclosure whose pending steps link to their editors; at
    100% the percentage gives way to the verification status (crest · "Payout verified"); beneath
    either, the ONE suggested next step as a filled `--primary` call to action (an `<a>` in the
    `ui-button` classes, so press feedback is the shared `transform: scale()`), with a one-line reason
    for a seller's earning gate — never for the freelancer unlock, which the destinations already
    offer. A milestone (a stamp landing, setup reaching 100%) is celebrated in place: a one-shot
    stamp on the ring and the crest and one transient toast, never a modal; directly beneath it, for anyone who
    sends proposals (a freelancer, or a team context), the **proposal allowance meter**
    (`AllowanceMeter`, `features/proposals/`, Decision #154) — one unboxed Meta-register row
    (`--text-xs` · `--fw-normal` · `--text-secondary`, figures `tabular-nums`): `Proposals: 38/50 weekly
    · 12/12 ready` as a link to the sent proposals on `/projects` whose portal `Tooltip` names the drip
    and the earned bonus, the refill line (`Next token in 2h 45m`, on the server's clock), and — at ≤ 5
    weekly or an empty buffer on a free plan — the text link `Accelerate volume with Pro →` to
    `/pricing?target=<the offered plan>` (`pricingHref`, the plan the allowance read names by code, SBP
    S5); never a chip. **Decision #520 re-cuts this popover:** the "Acting as" row is gone — the acting context is
    a `--text-xs` / `--fw-medium` / `--on-surface-variant` line under the name, and the whole identity
    block is one stretched button (`.shell-account__identity-hit`, the crest and presence link layered
    above it) that opens the switcher, a `ContextSwitcherView` whose Teams and Businesses are two
    `TabMenu` tabs with an icon-only ghost Manage (settings glyph) beside them; the meter moves
    directly under the identity as a compact `ProgressBar` (a `--space-1` track: the week's remaining
    share, `38 of 50 left · Resets Mon 09:00` beneath in `--text-secondary`), with a second **Pacing**
    bar only while the buffer blocks a spend (`showsPacing`: no tokens ready while the week has room —
    once the week is spent nothing can be sent until the reset, so no bar promises the buffer); the
    setup nudge moves to the bottom, above the theme / Log out foot, its reason a hover `Tooltip` on
    the call to action; the destinations (**View profile ·
    Become a Freelancer** (buyer context only) **· Availability & hours · Wallet & payouts ·
    Settings**); and a footer rig — an icon-only **theme** control cycling light → dark → system at
    the start, **Log out** (`Button` text/danger) at the end. Display currency is NOT in this
    popover; it is switched from the wallet hero tools and the checkout stepper (Decision #149).
  - **Collapse toggle placement:** the sidebar's dotted collapse/expand control is pinned so its
    centre stays on the shared 32px icon axis at **both** rail widths — centered within the
    collapsed rail and holding the identical absolute x when expanded (only the dotted divider
    inside it slides; the button never jumps).
  - **Collapsed-rail tooltips** float above the body panel on a lifted stacking context (the rail
    carries `position: relative; z-index: --z-sticky`) and are vertically centered on their link;
    expanded-rail labels use a **medium** weight with **bolder** glyph strokes for a readable,
    high-end tone.
- **Site footer (signed-in public pages) — after `<main>`, inside the canvas (Decision #295).** The
  marketing `PublicFooter` a signed-in visitor sees on `/`, `/explore`, `/view/[id]`, `/[handle]`,
  the help centre and the rest of `(public)` is resolved per URL (`publicFooterFor`) and passed as
  `UserShell`'s `pageFooter`, which mounts it in `PageCanvas`'s **`footer` slot**: a
  `.ui-page-canvas__footer` box that is a SIBLING after the canvas's `<main>`, inside its
  `ShellFrame`. The rule both shells share: **the site footer is never inside `<main>`**, so every
  page that shows it has exactly one `main` and one `contentinfo` landmark; a page that shows none
  (every `(dashboard)` surface) has one `main` and no `contentinfo`. Three facts fix the mount point:
  outside the canvas frame the shell's three viewport-fixed `z-index: 0` surface fills paint over an
  unpositioned box, so the slot is `position: relative` like the body; the body keeps
  `flex: 1 1 auto` and the slot is `flex: none`, so a short page still drops the footer to the
  canvas's foot; and below `--bp-md` the BottomNav clearance moves from the body to the slot
  (`.ui-page-canvas:has(> .ui-page-canvas__footer) > .ui-page-canvas__body`), so the reserved band
  sits under the footer as it did when the footer was the body's last child — nothing moves
  visually. `focus` and `bare` chrome withhold it with the BottomNav. A page inside the canvas never
  renders its own `<main>` (the `/invite/[token]` landing was the last that did).
- **One `main` and one `h1` on every page — including the ones no shell frames (Decision #295,
  landing review 2026-10-19).** A surface that renders outside both shells supplies its own single
  `<main>`: the `(auth)` routes (`/login`, `/join`, `/forgot-password`, `/verify`) take it from
  `AuthShell`, whose form column is `<main class="auth__main">` with the overview `aside` as its
  sibling, never inside it; `/join`, whose wizard draws its title as the aside's per-step `h2`,
  carries a visually hidden "Join Projective" `h1` inside that `main`. A surface whose title lives
  in a band or strip draws its `h1` there, in that element's own register (the UA heading margin,
  size and weight reset with tokens; never `--fw-bold`): `/calendar`'s header-band name
  (`.cal-band__name`, semibold) is the page's `h1`, and below 767px — where the period takes the
  band's width — it is hidden visually and kept for assistive technology, never `display: none`;
  the full-page `/:handle/availability` calendar's identity strip name (`ProfileCalendarHead`,
  `.pf-calhead__name`, meta register) is its `h1`.

### D.2 Middle-nav Flex Splitter

The divider between the middle nav column and the main content is an **active, drag-responsive
Splitter island** (`MiddleNavSplitter`), not a static rule. The lane has **four width states**, Decision
#782, stated once in `packages/ui/navigation/core/lane-width.ts`:

| State (`data-lane-state`) | Width | Header | Rows | Footer |
| :-- | :-- | :-- | :-- | :-- |
| **Closed** `rail` | 56px | tab icons in a column, then search, filter and sort icons; the search icon reopens the lane on its field | the leading icon or avatar alone | one centred column of 36px circles |
| **Compact** `compact` | 180–239px | short words or icons; the search is an icon that grows while it is used | one line of label | the pill with its short word, a circle under 200px |
| **Open** `open` (default, 280px) | 260–300px | text tabs (past three: icons, the active one with its word), the search and its tools inline | icon, label, subtitle, count | the full pill, then the circles |
| **Expanded** `expanded` | 320–420px | as open; the search stops at 17.5rem | a two-line preview and inline metadata | as open |

- **The lane is never drawn between two states.** A drag holds at the nearest band, so releasing it
  moves nothing: from the rail it goes to 180px once the pointer passes 118px, and 420px is a hard cap.
  A width stored before the states existed (up to 560px) is read as the nearest one.
- **It never scrolls sideways.** The splitter's body clips; a `MiddleLane` scrolls its own body only.
- **The state is an attribute, not a signal**, because the splitter and the lane's content are separate
  islands, and because CSS keyed on it is right in the server's first byte. `data-mode` carries the older
  names (`collapsed` · `compact` · `full`) for the lanes that have not moved to `MiddleLane`.
- **`mode="fixed-rail"`** holds a route's lane at the rail, with no handle and no toggle.
- **The handle** is a keyboard-accessible window splitter (`role="separator"`): the arrows step, Home and
  End go to the ends, Enter or a double-click shuts and reopens. It persists the width per device
  (local storage and its cookie mirror, `SYSTEM_ARCHITECTURE.md`).
- **`collapseEventName`**: a window `CustomEvent` that shuts the lane, or reopens it at the last width of
  260px or more. The lane's own toggle dispatches it.

**On a tablet the lane is a drawer** (768–1023px, Decision #806). The page keeps the width beside the 56px
rail, and the lane opens over it when asked:

- **Opened** by whatever opens a closed lane on a desktop: its toggle, its search icon, the canvas's
  context menu. A control on the page may open it too, as Explore's filter button does; focus then goes
  into the drawer, and back to that control when it is closed from inside. It opens at the reader's own
  width, or at 280px when that is the rail or a compact width. The page does not move or change width
  under it.
- **Closed** by Escape (after any menu open inside it), a press outside it, following a link, tabbing out
  of it, its toggle, and leaving the tier. Focus returns to the toggle when the control in use went with
  the drawer.
- **Not a modal.** The page can still be scrolled to and tabbed to, so there is no focus trap and no scroll
  lock. The shared `Backdrop` dims the page alone: the top bar and the rail stay lit and stay in use.
- **Nothing is remembered.** There is no resize handle, and the stored width is neither used up nor written.
- **First paint.** The column is 56px from the stylesheet, and an inline script after the lane sets the
  rail's attributes (`apps/web/utils/shell-tier-prepaint.ts`), so nothing shifts when the island revives.

A lane's content is a **`MiddleLane`** (§C.1): header with the tabs first, one scrolling body, and a
footer that reads close toggle, ghost settings, then at the far end a monochrome secondary and the teal
primary. Projects, Files, Catalogue and
Calendar stand on it (Decision #785), and Teams, Businesses, their consoles, Messages, Wallet and
Explore's filters (Decision #789); a lane that has not moved keeps its #775 form, with its create in
the head and a footer of utilities. The lane is gone below 768px, so whatever only it holds needs a second
place there: those four draw their tabs in the header band, hidden from 768px up.

**The right panel (`MiddleNavPanel`, Decision #129)** is the lane's mirror on the inline-end side of
the frame. `useSplitter({ edge: "start" })` puts the handle on the panel's LEADING edge and inverts
the drag (toward inline-start widens); the same hook's `onKeyDown` gives the separator Arrow-key
resize (`step`, default 16px) and Home/End to `min`/`max`. It clamps to `min`/`max` (the app uses
280–520px, default 320px = the `--shell-panel-w` token), persists its width under its own storage key,
and hoists the live width onto `.ui-middle-nav` as `--shell-panel-w` so the canvas's viewport-fixed
surface can stop at its edge. It has no density bands — it is open at a readable width or closed
(`open` → `data-open`). Its body (`.ui-midnav-panel__body`) is its own `overscroll-behavior: contain`
scroll container, independent of the window scroll the canvas flows in; mid-drag the body takes no
pointer events. **Drag-to-close:** given `onCollapse`, a drag that would take the panel more than
`collapseDistance` (default 80px) below `min` arms a close — `data-collapse-pending`, the body recedes
to `--minor-fade` — and releasing there calls `onCollapse` instead of resizing, restoring the width the
drag started from (so it reopens at that width). The app closes the shared docked state, so the header's
Details toggle returns to inactive. Below the threshold the drag simply clamps at `min`. Built on
`useSplitter`'s opt-in `releaseCollapseAt` / `onReleaseCollapse` (+ `collapsePending`,
`onPointerCancel`, which never collapses).

**Edge cue.** Neither handle draws a line or knob of its own; both are transparent `ew-resize` hit
strips on the canvas seam, the same contract as `DraggablePopover`'s grips. Hovering, keyboard-focusing
or dragging one lights the Green canvas's **own border** on that edge — `.ui-page-canvas::after`
shares the fill's fixed geometry, sides and corner radii, is masked to a `2px` ring over the
hairline, and paints the grabbed edge solid `--primary` fading out around its rounded corners
(`max(--frame-radius, --space-3)`), exactly the popover's `.ui-resize-cue`. Each edge's ink is a
registered `<color>` property, so it fades in and out over `--dur-fast` (0ms under both
reduced-motion channels); `:dir(rtl)` swaps the gradient sides. A surface that re-sizes the canvas
`::before` must re-size its `::after` in the same rule (`chat-composer.css` does).

### D.3 Mobile adaptive navigation

**Three tiers, by width** (Decision #806; a screen that folds is §D.16). Script reads the same bounds the stylesheets use from
`packages/ui/navigation/core/shell-tier.ts`:

| Tier | Width | Global rail | Side lane | Foot |
| :-- | :-- | :-- | :-- | :-- |
| **Phone** | below 768px | none | none | the `BottomNav` |
| **Tablet**, unfolded phone | 768–1023px | 64px, fixed | 56px rail that opens as a drawer over the page (§D.2) | none |
| **Desktop** | 1024px and up | 64px or 224px, remembered | one of its four width states, remembered | none |

A guest has neither the global rail nor the lane, but two pages give them a side panel, and it follows the same
tiers. Explore's filters are a column from 1024px and open over the page below that. An article's contents
start open from 1024px and at their rail on a tablet, where they open as a drawer.

A tablet rule is written `@media (min-width: 768px) and (max-width: 1023px)`. What a hinge or a fold adds
lives only inside a `viewport-segments` query, so a flat screen is laid out as if it were not there;
`apps/web/utils/shell-tier.gate.test.ts` holds it.

Below `--bp-md` (768px) the frame adapts:

- **Strict viewport isolation.** The desktop shell mechanics are **completely stripped** on mobile —
  no global sidebar, no middle-nav lane, no nested `ShellFrame` chrome. Every `ShellFrame`
  **flattens** (`--frame-radius: 0`, all `--hairline` seams removed), the `PageCanvas` with it (its own
  sheet zeroes `--frame-radius` and `--canvas-seam` and drops the resize cue), and the AppShell/MiddleNav
  content **gutters collapse to 0**, so the body is a single **full-width, un-nested,
  native-scrolling** column. The shell zeroes the rail's width variable (`--shell-sidebar-cur-w`)
  here, because every fixed frame fill and seam offsets itself by it — left at the desktop value they
  started 64px in on a phone and drew a hairline "L" down the page (Decisions #108(e) / #123), and the
  top bar's outer frame "L" is hidden like the nested frames' own seams. Only three things render: the glass mobile header, the flat main body,
  and the fixed `BottomNav`. This is pure CSS `@media` (no JS breakpoint / conditional render), so
  switching viewports never shifts layout or overlaps containers.
- **768px is not a phone.** `--bp-md` is the first width that gets the desktop frame, so a phone rule
  is written `@media (max-width: 767px)` (`767.98px` where fractional widths matter), never `768px`:
  at exactly 768px, an iPad held upright, that would put phone content inside the desktop frame. A
  tablet rule stops at `1023px` for the same reason.
  `apps/web/utils/breakpoints.gate.test.ts` holds both. Container queries are not covered: they measure
  a box, not a device.
- **Safe areas.** The viewport is `viewport-fit=cover`, so the page is drawn under the notch and the
  home indicator, and `env(safe-area-inset-*)` reports them. Whatever ends flush with a viewport edge
  clears that edge itself:
  - *Sides* (a phone held sideways, which is wide enough for the desktop frame): `body` pads by
    `--safe-inline-start` / `--safe-inline-end`, which covers everything in flow. A `position: fixed`
    surface does not see that padding and adds the token itself, as the frame fills, the top bar's
    seam, the `BottomNav`, the guest header and subheader, and `/login` do. The `AppShell` reaches back
    out over the padding, so its ground runs under the notch while its chrome stays clear.
  - *Foot:* the `BottomNav` owns it on a phone; from `--bp-md` up the rail, the lane, the panel and the
    footer band do. A full-height modal pads its own footer:
    `padding-block-end: max(var(--space-3), env(safe-area-inset-bottom, 0px))`.
- **One length clears the foot of the screen** (Decision #806): `--shell-bottom-clearance`, the bottom
  bar, the home indicator and an open Ribbon added up. It is right at every width, because the bar's
  height is 0 from 768px up and on a page drawn without it. The frame spends it **once**: the canvas at
  the end of its scroll, the footer band as its offset, the Ribbon to stand on the bar. So a page never
  adds it to its own padding, where it would be counted twice, and a surface sized against the viewport
  subtracts it. Only the bar and its shell read `--shell-bottomnav-h` (`shell-tier.gate.test.ts`).
- **Glass is the chrome's alone** (Decision #804): the top bar, the bottom bar and the phone's sheets.
  Feeds, cards and frame bands stay solid. The layers are tokens in `packages/ui/styles/index.css`,
  each surface drawing them on a `::before` underlay (§B.4.3):

  | Token | Light | Dark | What it is |
  | :-- | :-- | :-- | :-- |
  | `--glass-chrome-bg` | `--surface-2` at 82% | at 84% | A bar's tint |
  | `--glass-sheet-bg` | `--surface` at 88% | at 86% | A sheet's tint |
  | `--glass-filter` | `--glass-blur`, `--glass-saturate` | the same | The blur |
  | `--glass-edge` | `--on-surface` at 10% | at 16% | The 1px edge |
  | `--glass-focus-ring` | 2px `--on-surface` | the same | The focus ring on a bar |

  The veils are the least that hold **4.5:1 for words and 3:1 for glyphs, the current item's bar and the
  focus ring with pure white or pure black behind the glass**, in both themes;
  `packages/ui/styles/glass-contrast.test.ts` measures it. A lighter veil fails that test. One block
  ("Glass off") turns every layer solid at once: no `backdrop-filter` support, the OS "reduce
  transparency" setting, a slow-updating display, high contrast from the OS or `data-contrast="high"`,
  and the in-app switch, Settings → Appearance → **Reduce transparency**
  (`data-transparency="reduced"`, §A.5). A browser tells a page nothing about battery saver, so a phone
  saving power has that switch.
- **The phone header has two modes** (Decision #804). `resolvePhoneHeader` (`phone-header-ssr.tsx`)
  decides one from the URL on the server, so the right bar is in the first byte; the models are pure
  (`phone-header.ts`, `project-phone-header.ts`, `checkout-phone-header.ts`). CSS draws the phone's parts
  below `--bp-md` only, with no JS breakpoint. Every control is at least 44×44px.
  - **`top`** — a place the bottom bar or its Menu sheet leads to. The brand mark on Home, else the
    section's title in the words of the control that leads there ("Workspace"), then **Search · Create ·
    Notifications · avatar**.
  - **`drill`** — a page inside one: `/projects/[id]/**`, `/messages/[id]/**`, a team's or business's
    console, and the checkout. A **back arrow** to the page one level up (never the browser's history),
    the page's name over what it belongs to, and the page's own actions in place of the global ones. The
    page projects them into the bar's slot (`PHONE_ACTIONS_ID`, `BodyPortal`'s `slotId`): they move from
    the channel band, never appear twice, and a room's star moves into its `···` menu.
  - In a project the title is a button, the **project switcher** (`ProjectSwitcher`): a sheet of the
    lane's own views and rooms (`projectViewLinks`, `conditionalChannelGroups`), with the current one
    marked and a dot on what waits.
- **The phone's search** is the desktop's form, not a second one: the header's Search button uncovers it
  over the whole bar and focuses it inside the press, so the keyboard rises. The arrow at its start, or
  Escape once the list and the text are gone, puts the bar back and focus on the button.
- **Create on a phone** opens a sheet of the same options as the desktop's menu (`createMenuOptions`:
  project, team, business, service, product, each only for a reader who may create it). A press is
  answered by `CreateHost` over the page in view, once the sheet has closed.
- **The account sheet.** The avatar (the same ringed one) opens a right-side sheet (`Drawer`) instead of
  the desktop Popover, and the one `AccountPanel` fills both, in three views: **main** — identity (which
  opens the switcher) · Wallet & payouts with the acting account's spendable balance · proposal allowance ·
  status · View profile, Become a Freelancer, Availability & hours, Saved, Settings, Feedback · Discovery
  Score or setup nudge · screen sharing mode · theme and Log out; **context** — the switcher; **status** —
  the availability picker. Status and balance are the two facts `/home`'s band carries, so they are one
  press away on every other page. The balance is a `MoneyView`, so screen sharing mode masks it. Basket
  moves to the Menu sheet.
- **The header scrolls away on a phone** (Decision #805). Reading down 24px takes it off the screen; the
  first 4px back up returns it, wherever the reader is. The rule is pure (`core/scroll-away.ts`,
  `nextScrollAway`), `ShellHost` binds it once, and it writes one attribute per turn
  (`data-topbar-away` on `.ui-app-shell`), never a position per frame.
  - *Only where the bottom bar stays* (`ShellPhoneBar.scrollAway` = `bottomBar`). A chat, the checkout's
    basket, Details and Payment, and focus chrome keep the header pinned, so a way out is always on the
    screen. The bottom bar never scrolls away.
  - *Nothing stacks and nothing gaps.* Every pinned part is placed by `--shell-topbar-h`, how much of
    the bar is pinned, which goes to `0px` while it is away. The bar's own row keeps
    `--shell-topbar-row-h`, so the page never changes height. The parts move together on
    `--transition-pinned`; a page's own pinned bar takes that token too.
  - *It does not flicker.* The bounce past either end, a resting thumb, and content that lands above the
    reader are not turns. A jump longer than the screen, and the top of the page, show the bar.
  - *It waits* while a control in it has the keyboard or something it opened is still open, and does
    nothing while the page is pinched larger.
  - *The keyboard.* A Tab that could land in the bar puts it in place first, in one step, because a
    browser scrolls to a control before it reports the focus. `core/focus-clear.ts` then moves the page
    when a focused control is under a pinned bar (WCAG 2.4.11). A desktop zoomed to 400% draws this shell.
  - *Anchors.* A `scroll-margin` that clears the pinned bar adds `--shell-topbar-away-h`, so a jump lands
    in the same place whether or not the bar is there; `pinned-offsets.gate.test.ts` holds it. The page
    never takes `scroll-padding`: a pinned bar's own controls would count as hidden by it.
- **Tabs change by tap, never by swipe** (Decision #805). A sideways drag belongs to the browser's back
  gesture, to a carousel or to a sheet, so the two bars and `UserShell` listen for none
  (`phone-header-wiring.test.tsx`). A control inside a page that already steps by swipe (`TabStrip`, a
  gallery, a wallet card) keeps it to itself.
- **Motion can be turned round.** A press is `scale(var(--btn-press-scale-icon))` on the header's buttons
  and the bar's icons, down on `--dur-press` and back on `--dur-fast`. A sheet told to close gives focus,
  scrolling and presses back to the page at once, so the control that opened it can be pressed again and
  the panel returns from where it is. Under either reduced-motion channel the header, the sheets and the
  presses change state with no travel.
- **Focus rings.** The phone's header and bottom bar draw `--glass-focus-ring` on keyboard focus, a scoped
  exception to the app-wide removal of focus rings (`global.css`, beside the overlays' own, §B.10.6).
- **Ergonomic bottom utility nav bar** — the `BottomNav` component (`@projective/ui/navigation`), drawn
  by the `MobileNav` island: a
  `position: fixed`, glass (blurred), single-top-hairline bar of **exactly five** thumb-reachable
  items — **Home · Explore · Workspace** (Projects) **· Messages · Menu** — the same five for every
  reader, each an **icon alone** (owner, Decision #805) with a pulsing update-dot (never a count). Its
  name is still in the item as visually hidden text, so a screen reader and voice control use it. The bar
  is 48px tall and each item at least 44px wide. **The current item is said three ways besides colour**: a
  filled glyph (`activeIcon`), a 3px bar on the item's top edge (redrawn in `Highlight` under forced
  colours) and `aria-current`. It holds
  places and no action, so there is no Create in it: that is the header's. The first four are links
  to routes that exist (gate 11), from the nav model's `footer` slot; **Menu** is a button that opens the
  Menu sheet (`aria-haspopup="dialog"`, `aria-expanded`). Menu lights (`aria-current="true"`) on any
  page its sheet lists and wears a dot when anything inside does, so the bar always says where the reader
  is. The destinations are the pure `bottom-nav-destinations.ts`. It is
  **mobile-only** (`display: none` ≥ `--bp-md`), and it is **absent where the page's own controls need the
  foot of the screen** (`bottomBar: false`): a chat with a composer (a project room's, a thread's and a
  console channel's Chat tab) and the checkout's basket, Details and Payment. The bar then takes
  `data-bottom-bar="none"` on `.ui-app-shell`, which zeroes `--shell-bottomnav-h`, so
  `--shell-bottom-clearance` follows. It returns on those rooms' other tabs, the order confirmation and
  the order history. The page canvas reserves `--shell-bottom-clearance` of trailing space so content
  never hides behind it. Its plate (veil, blur, hairline, shadow) rides a `::before` underlay, so the
  bar is never the containing block of a `position: fixed` sheet opened from it (§B.4.3). The dot's pulse
  stops under both reduced-motion channels. Icons are supplied by the app (`bottom-nav-model.tsx`) — the package stays
  icon-agnostic. Modals/side-panels auto-replace with the **bottom sheet** at this breakpoint. The
  file preview modal is the one workspace modal that instead goes fullscreen and moves its side panel
  into an in-panel bottom sheet (the mobile preview sheet, Part D intro; Decision #162(F)).
- **The Menu sheet** (`MenuSheet`, Decision #802) — a `ShellSheet`, the one bottom sheet the Create list
  and the project switcher are drawn by too (a `Drawer` with `sheet`, its rows in `shell-sheet.css`), titled "Menu" and holding what the bar
  has no room for, under **Work**, **Entities** and **Commerce** section headers (§A.4) with space
  between the groups and nothing boxed. A group this reader is shown nothing of is left out, heading and
  all: a restricted account sees Calendar, Files and Saved. Each row is a real link at least 2.75rem
  tall, and following one closes the sheet. The current one takes the neutral `--tint` and
  `--fw-semibold`, with `aria-current="page"`, or `"true"` on a page beneath it; its update dot is
  still, 6px, `--primary`. The sheet is as tall as its rows up to `85dvb`, then its body scrolls, and it
  clears the home indicator and the notch itself.

Nested `<DesignSystemProvider>` (§C.6) lets the mobile shell (e.g. a blurred overlay) carry its own
scoped tokens without affecting the page beneath.

## D.11 The navigation progress line (Decision #672)

One 2px `--primary` line pinned to the viewport's top edge says "your click landed; the page is on its
way". It is shell chrome rather than page content. One instance, mounted once in `routes/_app.tsx` by
the `NavigationProgressBridge` island, serves the guest Explore shell, the `SiteHeader` mega-menu, the
authenticated `AppShell` and focus chrome alike. No surface mounts its own.

**The primitive.** `TopNavigationProgress` (`@projective/ui/feedback`) renders the shared `topLoader`
controller and owns no timers or listeners:

| Moment | Behaviour |
| :-- | :-- |
| A job opens | Nothing for **120ms**. A cached or fast load never flashes a line. |
| Still open at 120ms | Fades in on `--dur-fast` at **12%**, then eases on `--dur-ambient` toward 45% (+200ms), 72% (+1s), 88% (+2.4s), 93% and 96%: decelerating, never stalled, never 100% on its own. |
| The last job ends | After one task (so `await track(save); location.assign(next)` reads as one line), it snaps to **100%** over `calc(var(--dur-fast) * 1.2)` (180ms) on `--ease-standard`, then fades on `--dur-fast` and rests out of sight. |
| A job opens during the fade | The same line comes back at 96%. It does not run back to 12%. |
| 12s after the cycle began | It completes itself, so an aborted or cancelled load cannot leave it hanging. |

The fill is a full-width bar translated along the inline axis (mirrored under `:dir(rtl)`), so the
`0 0 0.5rem` 45% `--primary` glow at its leading edge is never scaled into a sliver. It sits at
`--z-progress` (900): above `--z-nav`, so it shows over the site header and the shell top bar, and
below `--z-backdrop`, so every scrim, modal and toast covers it (§B.10.3). It is `pointer-events: none`
and never takes a click from the bar beneath. Accessibility: `role="progressbar"`,
`aria-label="Page loading"`, `aria-busy` while loading and `aria-hidden` while idle. It has no
`aria-valuenow`, because the trickle is a reassurance and not a measurement, and a screen reader would
otherwise report invented numbers on every route change.

**Theme states.** Light and dark read `--primary` (mode-invariant, §B.12). High contrast (the
`data-contrast="high"` switch or `prefers-contrast: more`) draws it at 3px with no glow. Forced colours
paint it `Highlight`. Under either reduced-motion channel it is a static full-width bar that cuts in and
out, with no trickle, no fade and no arrival sweep: the global gate zeroes every transition, and the
stepped trickle would otherwise jump.

**Driving it.** Page loads drive it automatically. Projective is a multi-page app, so the bridge
listens to the browser's Navigation API `navigate` event rather than a router. That event covers links,
GET and POST form submissions and `location.assign/replace/reload`. It never fires for a prevented
click, a `target="_blank"` or modifier-key click, or `<a download>`. Only same-origin, cross-document
loads count, and never an `/api/` URL or a push onto the address already showing. Where the API is
missing, a delegated anchor-click listener applies the same rules. Same-document changes (an island's
own `pushState`, a fragment jump) have no document to wait for. The island that then fetches drives the
same line itself with `topLoader.track(promise)`, or with `start()` and the `end` it returns, through
`useTopLoader()` in a component. Explore's results dashboard does this for every refinement (a search,
a facet, a sort, Back/Forward between search entries, Retry) and for the `?item=` drawer's lookup of
an item the page does not hold. Its infinite feed's page appends do not, because an append is not a
navigation and its spinner sits at the feed's tail. `popstate` ends the navigation job, and a
back/forward-cache restore resets the line.

**The arrival sweep.** The page that started a load is unloaded before the load finishes, so it never
sees the snap. While the line shows, its last step is written to session storage
(`SessionKeys.NAV_PROGRESS_HANDOFF`). The arriving page's pre-paint `<head>` script consumes it once.
If it is under 12s old, the script marks `<html data-top-progress="handoff">` with
`--top-progress-from`, and `top-progress.css` sweeps the idle bar from that step to 100% and fades it
with keyframes, before hydration. The bridge takes the mark down once the sweep is over, or as soon as a
new cycle starts.

## D.15 The global create host (Decisions #788, #792)

`CreateHost` (`features/shell/islands/`), mounted once in `UserShell`, owns every create modal: New
project, New listing, New team and New business. No page mounts one of its own. Three things open it:

- **A plain press on any link to a create address**, wherever the link is: the header's Create menu,
  the BottomNav, the site footer, an empty state. A modified or middle click still follows the link.
- **`openCreateModal(request, onClosed?)`** (`core/create-bridge.ts`), for a button that knows more
  than an address can say: the ticket a project comes from, the freelancer it is for, the business it is
  billed to, the team whose catalogue a listing joins. With no host on the page it goes to the address.
- **Arriving at a create address.** The modal opens over that page and the address becomes the page's
  own (`pageUnderCreate`: `?create=` goes, `/teams/create` reads `/teams`), so a reload or Back never
  reopens it. Every other parameter stays.

`core/create-request.ts` is the one mapping between a request and its address. Each modal is loaded on
first use. Escape and Close return focus to the control that opened it, or to the menu's own trigger
when the menu has gone. A new entity's create belongs here, not on its page.

**The reader stays where they are.** Opening, dismissing and creating leave the path, the query, the
scroll and the history alone. After a create the modal closes and:

- one toast names what was made, with a link to it ("Open project"). Following it is the reader's choice;
- `onCreated()` (`core/create-bridge.ts`) tells every list on the page, and each one it belongs in reads
  again: the lanes, the site rail's sections, the rosters, the catalogue, the board, the account switcher;
- a list the server drew sits in a named `<Partial>` listed in `core/created-partials.ts`, and
  `refreshPartials` swaps it: `/home`, the `/projects` index, a console's Overview and Projects;
- `learnAccountFacts` (`core/effective-context.ts`) brings the chrome up to date with a first team or
  business, ahead of the new session token's claims.

A list added to a page that shows projects, listings, teams or businesses joins one of the first two.

**A page may preset who it is for** (`core/create-defaults.ts`): a team's console starts a listing in that
team's catalogue, a business's console bills a project to that business. The modal draws the preset as a
`Select` ("Catalogue", "Billed to"), so it can be changed; with one possible catalogue it is a line of
text. A page publishes only what the viewer may do there.

**A create the account is not offered says why** (`core/create-refusal.ts`), in a small dialog over the
page, with the one step that would change the answer when there is one: Become a freelancer, or See
plans. It covers what the shell knows (age, account type, acting context, the business allowance);
everything else is the server's to refuse, inside the modal.

## D.16 A screen that folds (Decision #808)

A fold or a hinge divides the window in two, and the shell gives each half a job: **one pane is the page,
the other is what leads to it.** Nothing a reader presses, reads as one line or looks at as one picture
lies across the crease.

| Held | `data-posture` | The page | The other pane |
| :-- | :-- | :-- | :-- |
| Not folded, or the window is on one side of the fold | `flat` | the tier for its width (§D.3) | none |
| Like a book, crease down the screen | `book-split` | trailing pane | leading pane: rail and lane |
| Like a laptop, crease across the screen | `laptop-stack` | upper pane | lower pane: rail and lane |
| The same, stood on its edges | `tent-stack` | as `laptop-stack` | as `laptop-stack` |

The other pane is the open lane where the page has a `resizable` one, beside the slim rail. Everywhere else,
and on every phone, it is the rail with its words. The page keeps its own bands, scroll and container
queries inside its pane, so a page needs no rule for a fold.

### It only ever adds

**Chromium alone reports a fold.** Everything here is written so that a browser which says nothing is laid
out by §D.1 to §D.3 as if this section did not exist.

| | Chrome, Edge | Safari | Firefox |
| :-- | :-- | :-- | :-- |
| Viewport Segments (`horizontal-` and `vertical-viewport-segments`, `env(viewport-segment-*)`, `window.viewport.segments`) | 138 | no | no |
| Device Posture (`device-posture`, `navigator.devicePosture`) | 132 | no | no |

Sources: [Viewport Segments](https://developer.chrome.com/blog/viewport-segments-api-shipped),
[its support](https://caniuse.com/mdn-api_viewport_segments),
[Device Posture](https://developer.mozilla.org/docs/Web/API/DevicePosture),
[its support](https://caniuse.com/mdn-api_deviceposture).

- **CSS divides the shell; script never does.** The panes are right in the first paint, and stay right if
  no script runs.
- **Every rule sits inside a query for two segments.** Never write `not (horizontal-viewport-segments: 2)`:
  a browser that does not know a feature reads its negation as no match too. A comma list is safe, because
  each part is judged alone.
- **The segments decide, not the posture.** They are the only signal that says where the crease is. A
  device reported as folded with one segment is `flat`. Three segments or more are `flat` too.
- **`navigator.devicePosture` needs a secure origin.** The media feature does not, so script falls back to it.
- `apps/web/utils/viewport-segments.gate.test.ts` holds these rules over every stylesheet.

### The geometry

`packages/ui/styles/fold.css` is the one place that reads `env(viewport-segment-*)`. It offers four lengths,
along the axis the fold divides. They exist only inside a query for two segments.

| Token | What it is |
| :-- | :-- |
| `--fold-lead` | the leading pane, from the edge of the screen to the crease |
| `--fold-trail` | the other pane |
| `--fold-far` | where the other pane starts, past whatever a hinge hides |
| `--fold-clearance` | the air a control keeps from the crease, wider when the screen is bent |

The segments are counted from the left whichever way the page reads; the tokens are counted from where
reading starts. So use logical properties, and right to left needs nothing more.

- **The shell's panes** are `packages/ui/navigation/styles/foldable.css`.
- **A modal, the command palette and a drawer** open inside the page's pane, with the scrim over both. A
  bottom sheet is the exception when stacked: it takes the lower pane.
- **A toast** is wholly in one pane. On a phone, where every anchor is the top of the screen (Decision #809),
  that is the page's.
- **An anchored panel** stays in the pane of what it belongs to: `useFloating` does so itself, and
  `keepOffFold` (`packages/ui/core/viewport-segments.ts`) does it for a panel placed by hand.
- **A page in half a tablet is as narrow as a phone's.** Where a band folds itself away on a phone by the
  width of the window, use `NARROW_PAGE_QUERY` (`navigation/core/shell-tier.ts`) in place of `PHONE_QUERY`.
- **Sign-in and sign-up** put the overview in one pane and the form in the other. The form is the upper one
  when stacked, because the on-screen keyboard comes up over the lower.

### What script adds

`FoldableBridge` (`features/shell/islands/`) is mounted by both shells and draws nothing. It follows
`core/foldable-state.ts`, which reads the posture, the segments and the turn of the screen, each optional,
and writes `data-posture`, `data-segments` and `data-fold-axis` on the shell root. Read `foldState` from
script. **Do not lay anything out by the attributes**: they are there a frame late, and only with script.

**No browser reports a tent.** It is inferred: folded, crease across the screen, screen upside down. That is
why it is laid out exactly as a laptop, so a wrong guess costs nothing.

**A fold rebuilds nothing.** The route, a draft, the caret and `ShellHost`'s inbox poller are not touched,
because no island is mounted or unmounted and nothing navigates. What a fold does move is the page under the
reader, so `core/fold-scroll-anchor.ts` puts the line they were reading back where it was. A page at its end
stays at its end; a feed whose newest entry is last says so with `data-reads-from="end"`.

**Nothing animates and nothing is glass.** The panes take their places at once and are the solid tones of
the frame, so reduced motion and reduced transparency have nothing to take away.

There is no Dev Context Switcher control: posture is the device's, not the app's. Emulate it in Chrome
DevTools (Device toolbar, a foldable device, then its posture), or with `displayFeature` and
`devicePosture` on `Emulation.setDeviceMetricsOverride`. Playwright's own screenshot drops the emulation;
`Page.captureScreenshot` keeps it.

### Where it stops

- **A signed-out page is not divided.** `GuestShell` has no navigation to put in a second pane, and its pages
  are laid out by the width of the window. The attributes, the overlays and the reader's place work there,
  but a card or a button can lie across the crease.
- **Stacked, the page has only the upper pane.** On a phone-sized foldable that is about 350px.
- **A step of a checkout** has no navigation, so its other pane is left empty.
- **A modal with two columns** has one pane for both.
- **A page panel sized by the height of the window** (`100dvb` less its chrome) can run on under the lower
  pane when stacked.
