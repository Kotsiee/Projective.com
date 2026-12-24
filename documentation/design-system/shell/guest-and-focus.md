# Guest shell and focus chrome

The floating guest header and the distraction-free mode.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## D.5 Guest floating shell

For **guests** the shell is not the nested L-frame — it is one floating composition, `GuestShell`
(`apps/web/features/shell/`), used verbatim on every guest-reachable route (the `(public)` surfaces
and `/[handle]`). It layers floating, glassmorphic panels over a **full-bleed body**, reusing the
marketing `.site` / `.site__main` base (the fixed, floating → docked-on-scroll `SiteHeader`, the reserved header
band, and `overflow-x: clip`), so lane-less routes (both Explore states, `/about`, `/help`) are
structurally unchanged. `/` and `/features` are the exception: they render in `LandingShell`, the
landing's off-system chrome, for guests and signed-in visitors alike (Part E, "Off-system surfaces";
`ROUTING.md`, `(public)/_layout.tsx`).

- **Floating → docked header (Decisions #347, #348).** `SiteHeader` is the ONE guest header: every
  guest route and the landing pages (`LandingShell`, for every visitor) render it. At the top of the
  page it **floats**: inset to 92% of the viewport (never wider than `--container-xl`),
  `--site-header-gap` below the top edge, `--radius-2xl`, 4.5rem tall (4rem below 1024px), glass
  with no border and no shadow. Past 20px of scroll it **docks**: it widens to the viewport's edges,
  shortens to 3.5rem (`--site-header-pinned-h`), holds its row to the container with
  `--site-gutter`, and takes a bottom hairline and `--elevation-low`; the geometry rides one
  `--spring-standard` clock. The glass is an 85% `--surface` veil on a `::before` underlay (§B.4.3)
  in both states, solid under no-`backdrop-filter`, either high-contrast channel, reduced
  transparency and forced colours. The leading edge holds the brand (the 7:2 lockup, Decision #668:
  `Logo` and the outlined `Wordmark` at one height, both stepping 22 → 20px as the bar docks; below
  `--bp-md` the word drops and the mark stands alone) and the "Main" links (How it works · Explore
  · Pricing · Features, `landing/core/header.ts`): `--on-surface-variant` at rest, a colour shift on
  hover with no fill behind it, and the current page's link (`aria-current="page"`) in full ink and
  semibold (its width reserved, so its neighbours never move) over a 4px `--primary` dot. The
  trailing edge holds the **pill search**: `--radius-full`, one hairline and a `--tint-faint` fill at
  rest, with no shortcut badge (Decision #667). Focused or holding a query, it widens 15rem → 22rem and lifts
  onto solid `--surface` with `--hairline-strong` and `--elevation-low` (below 1280px it rests as a
  circle around its glyph). Ctrl/⌘ + `/` focuses it (⌘K stays the command palette's) and Enter goes
  to `/explore?q=`. **On the Explore gateway it hands off to the hero (Decision #667):** on `/` and
  the guest `/explore` Home the pill starts away (faded and lifted 4px, `inert`, its slot held so the
  row never moves) and returns once the hero's command pill passes under the bar's bottom edge, so
  the first fold never stacks two search fields. The server paints the first state from the address
  (`pageOwnsFoldSearch`); the client measures on mount, scroll and resize. Ctrl/⌘ + `/` reaches
  whichever pill is on screen. Then come
  `ThemeToggle` (a circular ghost whose sun and moon turn through each other), "Sign in" (a ghost
  pill, muted ink and a tonal wash on hover) and "Get started" (the tier-2 structural pill:
  `--on-surface` fill, `--surface` ink, a shadow lift on hover), or "Open app" for a signed-in
  landing visitor. Controls are 2.25rem (2.5rem below 1024px). Below 1024px the bar is mark ·
  search · burger (the same circular ghost), and the drawer holds the pillars as accordions, the
  "Main" links and the theme toggle.
- **Keyboard path (Decision #176).** The shell's first Tab stop is a "Skip to content" link
  (`.guest-shell__skip`, off-screen until focused) to the `<main>` landmark, which carries
  `PAGE_CANVAS_MAIN_ID` and `tabIndex={-1}` (the signed-in `AppShell` has no skip link since Decision
  #776). Explore is a
  real link plus a disclosure button (the WAI top-level-link menu pattern); the megamenu opens on
  hover or that button, is `inert` while closed, and lays the pillars down a leading column with the
  hovered or focused pillar's groups beside them — each pillar's link and pane are one DOM group,
  so Tab walks a pillar, then its own links. Escape closes it and returns focus to the button, and
  focus leaving the item closes it. The `PublicFooter` link
  stacks (`FooterLinkGroups`) are open columns from `--bp-md` up (`::details-content` on first paint,
  then `open` with the summary out of the tab order) and `<details>` accordions below it; their
  Feedback entry is a real `/feedback` link that opens the board's drawer on a plain click.
- **Side nav (route-driven).** When a route supplies a lane (today only an article's table of
  contents, `viewLaneFor`; every other Entity View renders its conversion rail as a page column
  — §D.7 — the profile mounts NONE since Decision #96, and the Explore Search filters mount none
  since Decision #115) it mounts in a glass `.ui-guest-aside` (rounded, glass) —
  the guest counterpart of the middle-nav lane, but with **no drag-resize splitter handle**. It is
  an **in-flow `position: sticky`** flex item of `.guest-shell__region` (Decision #40 changed it
  from `position: fixed`): it pins below the header while the page scrolls, but is bounded by the
  region so it **terminates cleanly above the full-width footer** instead of overlapping it.
  Collapse/expand is the lane's own footer toggle, driving the same `MIDDLE_LANE_TOGGLE_EVENT`; the
  state is cached (`LocalKeys.GUEST_NAV_COLLAPSED`) and expressed on the **pre-painted**
  `:root[data-guest-nav]` (mirroring the authed rail's `:root[data-sidebar]`), so the width paints
  correctly on the first byte (no flash-of-wrong-width). On a tablet (768–1023px, Decision #806) it is a
  drawer, by the signed-in lane's own hook (`useLaneDrawer`, §D.2): it starts at its rail on every page and
  the same toggle opens it over the body, which never moves. The state is neither read nor written there. Open,
  the panel is solid, and the whole page is dimmed, header included, because the header floats over the body.
- **A lane whose placement is a function of the page's own layout is the page's to render.** The
  shell can place a lane beside the whole body and nowhere else, so a panel that must align with
  something INSIDE the body is not a shell lane. The Explore Search Results are the worked case
  (Decision #115): a guest's filter column is the results body's inline-start column
  (`.ex-dash__aside`, rendered by the dashboard island), so its top is the results bar's top and the
  results head above it spans the page; the shell's floating aside would have sat beside the head as
  well and forced it to two-thirds width. The column takes the aside's geometry — the same
  `position: sticky` pin under the docked bar (`--site-header-pinned-h`), the same gap and
  viewport-based height — but its surface is a SOLID `--surface-1` step, no shadow and no glass:
  §B.4.3's grandfathering covers the shell's aside only, and the `/view` conversion rail took the same
  position for the same reason. The signed-in frame is untouched — its middle-nav lane is a full-height
  column beside the whole content pane by design, and the Explore filters still mount there — but
  only once a scope is picked (`?category=` off "All"; a search across every scope renders no lane,
  Decision #359), and the results bar's round toggle then takes the lane out of the frame and back,
  off the guest column's pre-painted `:root[data-explore-filters]` preference. The guest column keeps
  the same rule since Decision #696: on "All" there is no column and no toggle, because no facet
  applies across every scope. The column is a desktop's, from 1024px (Decision #806): on a tablet the
  results take the whole width, and the toggle opens the filters in a `Drawer` from the inline start. The
  hidden/shown preference is neither read nor written there.
- **The Explore results bar and facet panel (Decision #696).** The bar (`ResultsBar`) reads from the
  inline start: the filter toggle, a 40px circular icon-only outlined neutral `Button` (its contour
  `--hairline-strong`, the glyph `filter` / `filter-off`, named "Hide filters" / "Show filters" with
  the applied count, a portal `Tooltip`; below 1024px it opens the filters over the page instead, always
  named "Show filters"), carrying
  `OverlayBadge`'s `--primary` dot, never a figure, while any facet is set; the count beside it in
  the Meta register (`--text-sm`, `--fw-normal`, `--text-secondary`, tabular, no bold figure); and
  at the inline end the sort pair, the criterion `Select` and a 40px icon-only direction `Button`
  (`arrow-up` / `arrow-down`, its tooltip the action) drawn flush as one silhouette. On a ranked
  order (Best match, Recommended) the direction stays in place, `aria-disabled`, its tooltip saying
  why it cannot reverse. The panel's header ("Filters", the applied count as meta, a tier-5 text
  "Clear all" once anything is set) is sticky in whichever box scrolls the panel and paints that
  host's solid surface with one hairline beneath. Each facet is a Section Header-register disclosure
  with a text "Reset" once it is off its default. A vocabulary (Skills, Category, Roles, Topic) is a
  filterable, portaled `MultiSelect`; a small fixed set (Delivery model, Stage) is a `Checkbox` list;
  no facet is a pill cluster. Money ranges are drawn in the viewer's display currency with its mark,
  never a hard-coded `$`. A scope's facets keep one fixed order whatever the result count:
  vocabulary, then money, then other measures, then Rating, then Trust.
- **Full-width footer + flex-column region (Decision #40).** On lane routes GuestShell is a flex
  column: the aside + body share a growing `.guest-shell__region` (`flex: 1 0 auto`) above a
  **full-width `PublicFooter`** that is a sibling of the region — so the footer spans the whole
  window (never inheriting the aside's inline gutter) and pins to the viewport bottom on short
  pages. Lane-less routes keep the plain `.site` block flow with the footer AFTER `<main>` (already
  full-width). On every guest route the footer is a sibling of `<main>`, never inside it, so it is
  the page's `contentinfo` landmark (Decision #279). The signed-in shell keeps the same rule through
  `PageCanvas`'s `footer` slot (§D.1 "Site footer", Decision #295), so a public page has one `main`
  and one `contentinfo` whoever reads it.
- **Floating sub-header (route-driven).** A route sticky header (the Entity View's
  `EntityStickyHeader`; the profile's `ProfileStickyHeader`, back since Decision #111) mounts in a
  floating `.guest-shell__subheader` beneath the site header, adjacent to the side nav, revealed on
  scroll. It overlays the body (`position: fixed`, no reserved band, so revealing it shifts
  nothing). **One pin line:** the sub-header, the side nav and the Entity View's conversion lane all
  pin at `--guest-pin-top` — `--site-header-pinned-h` + `--space-4`, one rem under the DOCKED bar,
  because pinned chrome only shows once the page has scrolled and the bar has docked (measuring from
  the reserved floating band left a 2.5rem dead strip). `--guest-band-end` is the bottom edge an
  in-page sticky element clears: the pin line, plus `--shell-midnav-header-h` while the band is
  revealed (never below `--bp-md`, where it is not rendered). The reviews aggregate pins one
  `--space-4` under it and its list toolbar one `--space-3`. The profile's section tab bar pins a
  small gap beneath the band (`--guest-pin-top` + `--shell-midnav-header-h` + `--space-2`) and,
  below the phone cusp where this sub-header is not rendered, under the docked bar
  (`--site-header-pinned-h`). On lane routes the region's top padding puts content one `--space-4`
  under the FLOATING bar at rest (`--site-header-h` − `--site-header-gap` + `--space-4`).
- **Glass on a `::before` underlay.** Both floating panels carry their `backdrop-filter` on a
  `::before` (not the element), so neither becomes a containing block for the `position: fixed`
  overlays the lane renders (the view lane's kebab Popover) — the same fixed-overlay-trap fix as
  `.ui-shell-topbar--glass::before` (root CLAUDE.md §8 #8/#9).
- **Mobile (`< --bp-md`).** The floating side nav + sub-header `display: none`; the body gutters
  collapse — header + full-bleed native-scrolling body only (Part D.3).

Content chrome written for the authed frame (the profile tab-bar sticky offset, which assumes
`--shell-topbar-h`) is re-based under `.guest-shell` to the guest pin line `--guest-pin-top`.

## D.6 Focus chrome (the distraction-free mode)

**Focus chrome is a chrome _density_, not a fifth navigation profile.** The four profiles above are
resolved by form factor × auth and describe _which shell composes the page_; focus chrome is a
property of the **route** that says how much of that shell is constructed. It applies to the
authenticated profiles (2 and 4) and is expressed as one prop — `AppShell`/`UserShell`
`chrome?: ShellChrome` (`"full" | "focus" | "bare"`, default `"full"`,
`packages/ui/navigation/components/AppShell.tsx`) — which stamps `data-chrome="focus"` (or `"bare"`)
on `.ui-app-shell` as the single CSS hook. In `focus` the shell renders **no global sidebar, no lane,
no header search, no utility bar and no `BottomNav`**; the top bar keeps the brand mark and, in its
centre slot, the route's **focus trail** (`UserShell` `focusTrail`, Decision #431) — on the checkout
that is the step trail, so the flow's progress costs no band of its own. On a phone a back arrow to the
step before stands in the brand's place (§D.3, Decision #804).

**`bare` is for a page another surface frames.** Today that is only the catalogue's buyer
simulation, `/catalogue/[id]/simulate`, which the item workspace's Preview tab renders in an
`<iframe>` (Decision #217 (j)). `bare` withholds everything `focus` does, and the top bar and both
middle-nav bands as well: only the canvas renders. The dashboard layout resolves no slots for it,
and mounts none of its floating hosts. A same-origin frame shares the tab's sessionStorage, so the
pop-out chat would otherwise re-seed inside the preview. `app-shell.css` zeroes `--shell-topbar-h`
and the frame insets on the bare root, so every sticky offset re-bases onto the frame's own top
edge. It is a density for a FRAMED page, never a way to make an ordinary page feel focused.

**When to use it.** A **linear, committing flow** — one the person entered on purpose, that has a
defined end, and where a stray navigational exit costs them the work in progress. Today that is the
checkout's **Details** and **Payment** steps. The two steps either side of them deliberately keep
the full shell, and the contrast is the rule rather than an inconsistency:

- The **basket** is a place a buyer legitimately leaves — to add one more thing, to re-read a
  listing — so removing its exits would trap them in a flow they have not committed to yet.
- The **confirmation** is _after_ the commitment, and its entire job is to send the buyer somewhere
  (a download, a project board, a calendar). Removing the exits there would defeat the page.

Anything that is not a committing flow keeps `full`. A page is not a candidate because it is dense,
important, or "wants to feel focused"; it is a candidate because leaving it mid-way loses something.
The shell-free file inspector is NOT focus chrome and does not relax this rule: it constructs no
shell at all, is an owner-directed exception, and is flagged as such (Part D intro; Decision #161(C)).

**The mode removes chrome by NOT CONSTRUCTING it.** Nothing is hidden with `display: none`, and the
distinction is load-bearing rather than stylistic: hidden chrome is still in the layout, so it still
holds its grid track and still contributes to the frame geometry. `AppShell` computes
`showSidebar = persona === "user" && !!sidebar`, so a caller that passes no sidebar gets no
`"sidebar"` track at all — keying on the persona alone left a 64px empty column _and_ left
`--shell-frame-inset-inline` accounting for a rail that was not on screen, so the nested frame's
fixed corner seam sat 64px inboard of the frame it traces. A "hidden" 280px lane leaves a 280px hole
for exactly the same reason. `UserShell` therefore sets `activeLane = undefined` in focus and drops
the lane even when one is passed, rather than styling it away.

**The step trail rides the top bar, not a band (Decision #431).** The checkout's two focus steps
register no header band (`basketHeaderFor` returns `null` for them) and no footer band, so no
middle-nav frame is constructed at all: the canvas nests directly in the shell — the bare-canvas
focus route below — and the 48px band and its seam are given back to the step. The trail is
`checkoutTrailFor(url, context)` (`features/checkout/core/checkout-trail-slot.tsx`): the same
server-rendered `CheckoutStepper` anchors, built from the URL alone (the step, `?basket=`,
`?owner=`), so the trail costs the request no read and ships no island. It sits in
`.ui-shell-topbar__center`, whose `minmax(0, max-content)` track centres it on the bar's midline and
lets it shrink; its density steps are **viewport** queries (`--text-sm` below 768px, `--text-xs`
below 400px, tighter chevrons), because the focus top bar spans the viewport and a size container on
the centre cell would zero that `max-content` track and collapse the trail. Past those steps the
list scrolls horizontally rather than wrapping. The layout also skips the lane and panel reads for a
focus request, since `UserShell` constructs neither.

**The middle-nav frame still renders when a focus route registers a band — with no lane.** The
frame is registered whenever _any_ band is (`framed = activeLane || middleNavHeader ||
middleNavFooter`). `.ui-middle-nav` is `grid-template-columns: auto minmax(0, 1fr)` and the band
placements are **explicit** (`grid-column: 2`), so with no grid item in column 1 the `auto` track
resolves to `0px` and the bands simply start at the frame's inline edge (measured `0px 1265px`; the
header flush at `x = 0`, zero overflow). Nothing collapses and nothing reflows — the lane and the
bands were never coupled.

**Two geometry facts survive removal, and both are custom properties rather than layout.**

1. **The seam accumulator.** `.ui-middle-nav` adds the lane's width to `--shell-frame-inset-inline`
   **unconditionally**. With no lane, the fixed corner seam drawn by
   `.ui-app-shell__content::before` would sit `--shell-lane-w` (280px) inboard of the frame it
   traces — a stray hairline and tint running down the middle of the page. The focus block resets it
   to `0px` on `.ui-app-shell__content`, `.ui-middle-nav` and `.ui-page-canvas` (specificity
   `(0,3,0)` against the frame rule's `(0,1,0)`, so the override wins).
2. **The nested-frame curve.** The top-left radius is the _mark of nesting_. In focus there is no
   rail and no lane beside the content, so the curve describes a relationship that is not on screen;
   it flattens against the top edge.

> ⚠ **`--frame-radius` must be set on `.ui-app-shell__content`, not on a descendant.** The
> pseudo-element that reads it (`.ui-app-shell__content::before`) belongs to **that element**, and a
> custom property set on a descendant cannot reach its ancestor's pseudo. Setting it on
> `.ui-middle-nav` looks correct and leaves the seam at a measured **15.68px**. The bare-canvas
> focus route additionally needs the **direct** `border-start-start-radius: 0` rule, because
> `shell-frame.css`'s `:not(:has(.ui-middle-nav))` override sets the corner directly rather than
> through the variable. `.ui-shell-topbar` needs its own reset too — the outer hairline L
> (`.ui-shell-topbar__border`) reads `--frame-radius` off the top bar itself, which is a **sibling**
> of `__content`, not a descendant.

**Mobile: `BottomNav` is withheld, and two paired rules must move with it.** On a phone the bottom
bar _is_ the side navigation, so leaving it would reinstate on mobile every exit the mode removes on
desktop. But withholding it does **not** by itself free the bottom edge: at `≤767px` `middle-nav.css`
lifts the footer band by `--shell-bottom-clearance` (it would otherwise share the bar's exact rect), and
`page-canvas.css` reserves the same length on `.ui-page-canvas__body`. With nothing occupying that space
the clearance becomes a **dead gap under the step's commit action**, and the buyer's thumb lands on empty
canvas. A page without the bar therefore zeroes `--shell-bottomnav-h` **at `:root`**
(`data-bottom-bar="none"`), which leaves the home indicator and an open Ribbon. One length moves both, so
the pinned band and the scrolling body cannot disagree about where the viewport bottom is
(Decision #806).

The focus rules are **not** scoped inside a `@media (min-width: 768px)`: they must hold at every
width so the seam accumulator is right on a tablet mid-range, and they are idempotent with the
mobile rules (which already collapse to one column and already flatten the radius).

**Resolution is a per-URL slot resolver, exactly like the lane and the bands.**
`checkoutChromeFor(url)` (`apps/web/features/checkout/core/checkout-chrome.ts`) is the fourth member
of the `laneFor` / `middleNavHeaderFor` / `middleNavFooterFor` family, composed in the `(dashboard)`
layout and returning `null` for a URL it does not own so the `??` chain still works. It is pure and
synchronous and takes **no `UserContext`** — chrome is a property of the route, not of the actor. It
must never be an island: a client-resolved chrome cannot paint on the first SSR byte and would flash
the full shell on every step change.

> ⚠ **The CSS-carrier trap this mode creates.** `apps/web/features/shell/styles/user-shell.css`
> would reach the page **only** through the client bundles of `ShellSidebar` and
> `ShellHost` — a sheet imported by a server component alone never ships (§C.1). Focus mode
> suppresses both islands, so the brand-only top bar rendered unstyled on every focus route. The
> import lives in `apps/web/client.ts` alongside the other global sheets; the island-level imports
> stay (the bundler dedupes, and removing them risks the reverse regression). Verify by reading the
> **CSSOM** on a focus route, never the source.

**The two checkout focus steps keep a keyboard ring (Decision #153 — a flagged exception).** The
product-wide "no visible focus indicator" directive (`apps/web/styles/global.css`, commit `152a27a`)
neutralises every `--focus-ring-*` token. Details and Payment are committing forms a buyer walks with
Enter and Tab, and their brief asks for the ring, so `checkout-shared.css` draws one inside `.ckod` and
`.cko-pstep` only: private `--cko-ring*` tokens derived as the engine derives `--focus-ring`
(`--secondary`; 1px, 2px under `data-contrast="high"`; held 2px clear), one `outline` for controls and
for composite fields (`.ui-field:has(:focus-visible)`). The contradiction with the global directive is
logged for a human; deleting that one region restores the directive here too.
