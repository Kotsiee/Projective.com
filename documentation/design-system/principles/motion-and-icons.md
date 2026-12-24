# Motion, density and icons

Springs, durations, press and hover intent, icon-first density and the iconography gate.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## B.5 Fluid Motion Primitives

Motion is **purposeful, fluid, and never bouncy** (reconciling the product spec's "avoid Cascading
or Bounce effects" with spring physics: we use **critically/over-damped** springs — no overshoot).

### Duration ramp (from spec)

`--dur-fast 150ms` (hover) · `--dur-medium 250ms` (sidebar/modal) · `--dur-slow 350ms` (theme &
layout shifts) · `--dur-highlight 1800ms` (a one-shot arrival highlight on content that changed since
the reader's last visit — the Overview's `.pjd-arrival`, Decision #146; `0ms` and no animation under
either reduced-motion channel).

Two rhythm tokens sit beside the ramp, so a list entrance or a live loop never carries its own literal:

| Token | Value | Use |
| :-- | :-- | :-- |
| `--dur-stagger` | `40ms` | per-item entrance offset — item `i` waits `calc(i * var(--dur-stagger))` |
| `--dur-ambient` | `2400ms` | one period of an ambient loop — a live dot's pulse, a pending mark's breathe |
| `--dur-route` | `200ms` | the route entrance — a split surface's canvas, and its lane when it arrives from another surface |

`--transition-pinned` is the whole transition of a part pinned under the top bar: its offset on
`--dur-fast`, so it follows a phone's bar away and back (§D.3), and its colours on `--dur-slow`, so the
theme change keeps its own clock.

`--dur-swap` (`180ms`) is a button's label or icon arriving in place of another, from `--swap-blur`
(`4px`) and `--swap-scale` (`0.94`), while the old one leaves over `--dur-fast`
(`ButtonContentTransition`).

All of them collapse to `0ms` with the rest of the ramp under **both** reduced-motion channels
(`prefers-reduced-motion: reduce` and `:root[data-motion="reduced"]`), where `animation: none` also
stops the loop itself. An ambient loop is still bounded where it signals something live (WCAG 2.2.2,
below).

### Unitless spring constants

Springs are defined by **unitless** `mass / stiffness / damping` (consumed by JS-driven animations
in islands, e.g. splitter drag, sheet drag, kanban reorder):

| Spring token | mass | stiffness | damping | Character |
| :-- | :-- | :-- | :-- | :-- |
| `--spring-snappy` | 1 | 480 | 44 | Fast, no overshoot (menus, toggles, the milestone stamp) |
| `--spring-standard` | 1 | 320 | 38 | Default (drawers, sheets, splitter) |
| `--spring-gentle` | 1 | 180 | 32 | Large surfaces (layout reflow) |

Damping is chosen so the damping ratio ζ ≥ 1 (critically/over-damped) — **motion settles, never
bounces.**

CSS transitions and keyframes take each spring as an easing curve with both y control points at 1, so
no CSS spring can overshoot either: `--spring-snappy: cubic-bezier(0.16, 1, 0.3, 1)` (added for the
milestone stamp, Decision #155), `--spring-standard: cubic-bezier(0.22, 1, 0.36, 1)`,
`--spring-gentle: cubic-bezier(0.33, 1, 0.68, 1)` (`packages/ui/styles/index.css`).

The rule is enforced mechanically rather than by review: `packages/ui/core/motion.ts` is the one
spring integrator in the product, and `assertOverDamped(cfg, name)` throws on any constant below ζ 1.
`createSpring` refuses such a config at construction unless the caller passes
`requireOverDamped: false`, which is deliberately the single greppable place a bounce can enter.

**The one sanctioned exception** is `SPRING_EXPRESSIVE_EXIT` (`{ mass: 1, stiffness: 300,
damping: 18 }`, ζ 0.520), declared beside the three that obey the rule so that "where can a bounce
enter this product" has exactly one answer. It exists at the product owner's explicit request and is
logged as root CLAUDE.md §8 Decision #75. Its scope is fixed and narrow: an **exit**, on
**decoration** — a calendar card's hover expansion collapsing as the pointer leaves — never on a
value a reader must trust, because an overshoot on a number that encodes a FACT is a frame in which
the interface is stating something false. Like every other spring it is skipped entirely under
`prefers-reduced-motion` or in a hidden tab.

**A refusal shake is not a spring, and it is flagged, not sanctioned (Decision #685 (a)).** The
chat composer's pill shakes once when a send is refused: a CSS keyframe (`translateX` 0 → −6 → 5 →
−4 → 3 → 0px over `--dur-slow`), a damped oscillation the user brief asked for. It is scoped to that
one cue, and it carries no value a reader must trust: the toast and the border say what happened.
It is removed under both reduced-motion channels. Whether §B.5 names a refusal shake as a class of
its own, or keeps it a one-off beside `SPRING_EXPRESSIVE_EXIT`, waits on the owner.

**Every spring also needs a frame WATCHDOG.** `prefersJumpToFinal()` degrades on a hidden document
and `createSpring` degrades on an absent `requestAnimationFrame` — but a third state exists and was
reachable in production: rAF is present, `document.hidden` is `false`, `visibilityState` is
`"visible"`, and frames never arrive. Measured at zero callbacks in 16.7 seconds in this repo's own
preview pane, and reachable outside it on a fully occluded window and on some remote and virtualised
displays. In that state a spring started a loop and its value never moved again, so a zoom the reader
asked for simply did not happen, with no error to see. `setTimeout` still fires where rAF does not,
which is why the watchdog is a timer — the same reason §B.10.5 requires one behind every rAF flip.

### Hover intent, press and shelf transitions (Decision #174)

- **Hover intent** is a CSS `transition-delay`, never a timer: a reveal waits `--ex-reveal-delay`
  (`--dur-slow`, 350ms) on the way in and `0s` on the way out, so a pointer sweeping across a rail
  fires nothing. It runs only under `(hover: hover) and (pointer: fine)`, on `--spring-standard`,
  through `grid-template-rows: 0fr → 1fr` into space the container already reserved, so nothing
  reflows. Keyboard focus reveals the same content with no delay. The card and its shelf paint as
  **one shape**: the wash and high-contrast ring sit on the card's `::before`, whose bottom edge
  moves with the shelf on the same clock, so no radius is ever changed or squared and the corners
  stay round at every frame.
- **Press** is `transform: scale(var(--ex-press-scale))` (0.98) on `--dur-press`, released at
  `--dur-fast`; a toggle's confirmation (the Star) is a one-shot `scale(0.6 → 1)` on
  `--spring-snappy`, which cannot overshoot.
- **A live signal loops a bounded number of times** (the Available-now dot: three
  `--dur-highlight` cycles, then rest), never indefinitely (WCAG 2.2.2).
- **View Transitions** — same-document for in-place filtering (`withViewTransition`), cross-document
  (`@view-transition { navigation: auto }` inside `prefers-reduced-motion: no-preference`) for the
  card → `/view` hero morph — are feature-detected and skipped under either reduced-motion channel
  (`motionReduced()`; `:root[data-motion="reduced"]::view-transition-*` animate nothing).
- **Removal, not a jump.** The duration collapse in `styles/index.css` would still snap a transform
  to its end state, so every transform above is `transform: none` and hover reveals stay at rest
  (a focus reveal still opens, instantly) under BOTH `prefers-reduced-motion: reduce` and `:root[data-motion="reduced"]`.

### Custom cubic-bezier set (CSS transitions)

```css
:root {
	--ease-standard: cubic-bezier(0.2, 0, 0, 1); /* Fluent-like decelerate; default */
	--ease-emphasized: cubic-bezier(0.3, 0, 0, 1); /* entrances */
	--ease-exit: cubic-bezier(0.4, 0, 1, 1); /* exits/dismiss */
}
```

### The route entrance (Decision #775)

The six split surfaces — Catalogue, Messages, Projects, Files, Teams and Businesses — enter one way.
`@keyframes ui-route-in` (`packages/ui/styles/index.css`) fades the canvas in from `opacity: 0`
while it slides `--space-2` (8px) along the inline axis to rest, over `--dur-route` on
`--spring-standard` (the brief's `cubic-bezier(0.22, 1, 0.36, 1)`, no overshoot); under `:dir(rtl)`
it slides from the other side. It is the `translate` property, never `transform`, so it never fights
a press's `scale()`.

- **The canvas** — `PageCanvas entrance` marks `<main>` `data-entrance="route"` on every request to
  one of the six (`routeEntranceFor`, `apps/web/features/shell/core/surface-entrance.ts`).
- **The lane** — `MiddleNav laneEntrance` animates the lane's content only when the request's
  `Referer` is another surface (or none), so moving within a surface — one conversation to the
  next, one folder to the next — never re-plays the lane the reader is using.
- It is server-decided from the URL and the `Referer`, so the first paint carries it: no script,
  no flash of the settled state.
- `animation-fill-mode: backwards` only, so nothing is held after the entrance; focus mode draws
  none.
- **One entrance per page.** A surface's own regions draw no entrance on top of it: the workspaces'
  staggered band rise (`wsp-band-in`, `data-i`) is retired, and `styles.gate.test.ts` keeps it out.
- Both reduced-motion channels set `--dur-route: 0ms` and `animation: none` on both targets.

### Simultaneous theme transition (no staggered redraw)

**Requirement:** when the theme context shifts (light↔dark, seed change, contrast toggle), **all
color transitions occur across the entire DOM tree at once** — no cascade, no per-component stagger,
no jarring repaint.

Mechanism: colors live in inherited CSS custom properties on `:root`. Changing them once triggers a
**single** synchronized transition because every element transitions the _same_ properties on the
_same_ clock:

```css
/* Applied globally; one clock, one duration → simultaneous crossfade */
*,
*::before,
*::after {
	transition:
		color var(--dur-slow) var(--ease-standard),
		background-color var(--dur-slow) var(--ease-standard),
		border-color var(--dur-slow) var(--ease-standard),
		fill var(--dur-slow) var(--ease-standard);
}
```

For seed-driven re-theming we optionally wrap the swap in a **`View Transitions` root crossfade** so
the whole tree fades between palettes as one frame-coherent step (feature-detected; falls back to
the synchronized `transition` above). Reduced-motion (§A.5) collapses all of this to an instant
swap.

> **Resolved (2026-07-12):** the charting stack is **tiered** — **D3.js** for scales/geometry +
> low-density **SVG**, **Canvas2D** for mid-density, **PIXI.js (WebGL)** for the high-density stage
> (Gantt/pipeline, 10k+ entities). The renderer is selected on a performance metric. This reconciles
> `PRODUCT_SPEC.md` §Libraries and `SYSTEM_ARCHITECTURE.md` §Charts; see root `CLAUDE.md` "Resolved
> Decisions."

## B.6 Icon-First Density (sidebars & dense list surfaces)

Navigation columns, channel/project lists, and panel action clusters are **high-density, icon-led**
surfaces. Vertical space is the scarce resource; spend it on content, not prose. This governs every
sidebar (global rail, middle-nav lane, Project Details channel tree) and any dense list row.

1. **Icons over words.** Prefer icon-based affordances, compact text, and hover tooltips to verbose
   textual descriptions. A row's identity is its glyph + a short name — not a sentence.
2. **Status is iconographic, never textual (in-row).** Layout states, warnings, and system states on
   a list item (channel, project card, stage row) render as **small contextual icons or a colored
   dot** (a visual state — cf. the §D.1 pulsing-dot rule; **never** a count/label). The words that
   explain a state live **only in the on-hover tooltip**, never inline. **One exception** (Decision
   #146): the Project Details lane's top tier prints a figure where the number is what the reader
   acts on — Discussion's unread messages, Submissions awaiting the viewer, Members changes — as
   plain `tabular-nums` `--fw-semibold` text capped at `9+`, never inside a pill, chip or fill; every
   other view keeps a toned dot (brand `--primary` · neutral `--text-secondary` · `--warning`), the
   collapsed rail keeps the dot, and the figure's meaning is always in the link's accessible name. **A second exception** (Decision #220): a lane FILTER FACET row — the catalogue console's status, highlight, delivery-model and CREATE-category rows — prints how many listings it holds, because that number is what the reader filters by; it is the same plain `tabular-nums` meta text at `--text-xs` in `--text-secondary`, right-aligned, never in a pill, with "N listings" in the row's accessible name. Those rows are multi-select on the file explorer's model (Decision #221): a press selects only that row, Ctrl/Cmd toggles one, Shift selects a run, and one visually hidden hint (`aria-describedby`) says so. A status ON a list item stays a dot.
3. **Icon-only action rows in sticky footers.** Panel-scoped actions and utilities are grouped into
   **horizontal, icon-only button rows**, typically pinned to a **sticky footer**, so the scrollable
   content region keeps its full height (mirrors the §D.2 collapsed splitter's vertical icon-only
   rows and the §D.1 bottom-pinned collapse toggle). **A lane's PRIMARY views are not footer
   utilities** (Decision #133): the destinations a reader moves between most are named `NavItem`
   rows (icon + label) at the TOP of the lane, beneath its header — never icons folded into a
   footer kebab as the lane narrows. The footer keeps only utilities (the collapse toggle, a
   details/settings trigger).
4. **Tooltips everywhere (mandatory).** Every icon-only button, action, or status indicator carries
   a lightweight, **portal-based `@projective/ui` `Tooltip`** — never a native `title`. The visible
   label may be hidden, but the anchor keeps an `aria-label` (icon-only ≠ nameless), so
   accessibility holds without cluttering the canvas. This is the same discipline the collapsed rail
   already enforces (§D.1). **On a phone nothing hovers** (Decision #809): the label is a small sheet that
   pressing and holding the button opens, so anything a reader must know to act is written on the page.
5. **A lane's actions are rows, not tiles** (Decision #152). Actions a lane offers (not its
   destinations) take the SAME icon + label row as its page links, rendered as `<button>`; a locked
   action keeps its lock glyph, the accessible name "…, unavailable" and a `Tooltip` carrying the
   reason. A standing condition on the lane (the wallet's verification gate) is a presence pip — a
   solid attention tone when the next step is the reader's, a hollow `--text-secondary` ring while it
   is in review — plus ONE line and an optional text link, never an `Alert` box.

> Merge gate: a dense-list or sidebar PR that spells a status out in inline text (rather than an
> icon
>
> - tooltip), or ships an icon-only control without a `Tooltip` + `aria-label`, is not mergeable.

---

## B.7 Iconography (merge gate)

§B.6 made the product icon-first. This section is what makes those icons **one set** rather than
twenty-three lookalikes, and it exists because an audit found exactly that: 134 hand-authored
`<svg>` roots across 75 files, **ten** declared `stroke-width` values, **seven** viewBoxes,
**three** sizing models, **47** distinct rendered sizes, and a second complete icon family made of
Unicode characters (`▾ ▸ ▲ ▼ ‹ › × ✓ ☰ ★ 👤 🗗`) living inside `packages/ui` itself. Measured end to
end, the same set rendered its lightest glyph at **0.93px** and its heaviest at **1.80px** — a 1.93×
spread, which is precisely what "assembled from different families" looks like.

**B.7.1 One registry, one primitive.** Shared vocabulary lives in `@projective/ui/icons` and is
imported by canonical name through `<Icon name="…" />`. A feature that owns genuine domain
vocabulary (file kinds, fund states, session archetypes) keeps those glyphs in the feature, but
renders them through `<IconShell>` so it inherits the contract rather than re-declaring one. No
feature may hand-author a bare `<svg>` icon root.

Two entries added with the ticket-view rebuild are worth naming because both exist to stop a
near-synonym from being reused: **`history`** is a clock with the counter-clockwise arrow, which is
what separates an ARCHIVE from `clock` (a time) and `refresh` (a repeat); **`panel-right`** is a
frame with its trailing column divided, so the glyph says WHERE the companion panel appears rather
than merely that something toggles — which a chevron cannot.

Three more arrived with the wallet rebuild (Decision #122) for the same reason. **`arrow-up-right`**
and **`arrow-down-left`** are value leaving and value arriving — diagonal movement with no box,
because `external-link` (an arrow leaving a box) means navigation, not money. **`repeat`** is two
arrows round one loop — something that happens again on a schedule — where `refresh` is a single
arc: do it again, now.

The score modals' step wells (Decision #716) added one: **`pie-chart`**, a disc with one slice
pulled out — a whole divided into shares, the team's payout split — which `analytics` (bars over
time) cannot say. Every other step glyph reuses a registry name for the concept it already carries:
`image` for a photo or logo (`camera-scene` is a 3D viewpoint), `font-type` for a headline,
`document` for a story, `tag` for skills (`stages` and `service` already draw stacked layers),
`clock` for working hours, `shield-check` for identity and KYB, `wallet` for payouts and funding,
`user-plus` for an invite. Decision #719's profile steps reuse four more: `members` for a team's
profile, `building` for a business's, `page-thumbnails` for showcase pieces and `pin-location` for a
business's location; a step that publishes (a team's or a business's) keeps `globe`.

The file inspector (Decision #161) added an **Inspector & canvas tools** group, each drawn so it
cannot be mistaken for the neighbour it would otherwise be reused as: `zoom-in` · `zoom-out` (the
`search` lens with a plus / minus) · `zoom-fit` (a frame held inside four corners — fit to view, not
`expand`, which fills the screen) · `rotate-cw` · `rotate-ccw` (an arrow bending over a tile — a
quarter turn, not `refresh`, a retry) · `flip-horizontal` · `flip-vertical` · `print` · `move`
(arrows out along both axes — pan, not `grip`, a drag handle) · `cube-3d` (an oblique cube — a 3D
object, not `box`, a product) · `light-bulb` · `camera-scene` (a viewpoint camera, not
`video-camera`, a call) · `grid-floor` (a ground grid in perspective, not `grid`, a density choice) ·
`axes-3d` · `wireframe` · `globe-environment` (a sphere with a horizon and a light source, not
`globe`, a language) · `text-wrap` · `code-brackets` · `list-numbers` · `page-single` ·
`page-thumbnails` · `font-type` · `table-grid` · `orbit-rotate`.

The catalogue workspace's publish checklist added **`circle`**: an open ring, a step not yet done,
beside `check` — not `minus`, which reads as "none", nor `success`, which is a check already inside
a ring.

The catalogue facet redesign (Decision #220) added a **CREATE framework** group, one glyph per
category of the platform taxonomy, each prefixed `category-` so the category never borrows the verb
it is named after: `category-create` (a pen nib — not `plus` or `edit`) · `category-run` (a loop
round a play mark — not `refresh`) · `category-educate` (a mortarboard) · `category-advise` (a
two-way signpost) · `category-test` (a flask with a fill line) · `category-empower` (a key — a
handover, not `lock`/`unlock`).

The emoji picker (`fields/EmojiPicker`) added its category marks: `smile` (a smiling face — an
emoji or expression, not `user`) · `leaf` (nature) · `coffee` (a cup — food and drink, not `box`) ·
`ball` (activities) · `car` (travel, not `send`) · `heart` (symbols and feelings, not `star`, a
favourite). People, Objects and Flags reuse `user`, `light-bulb` and `flag`.

Settings → Keyboard shortcuts added **`keyboard`** (a keyboard with a row of keys and a space bar —
shortcuts and typing, not an action; Decision #371).

The project header pass added **`square-pen`**: a pen over a rounded square — editing a whole
entity (a project's configuration, a file's name) — beside `edit`, the bare pen, for an inline
field.

The design-gate sweep (redundancy audit QW-10) added **`sun`** and **`moon`**: the colour-mode
marks `ThemeToggle` draws — a ringed disc for light, a crescent for dark — so the toggle no longer
hand-authors a bare `<svg>` at a literal 18px.

The Discovery Score celebration (Decision #687) added **`sparkle`**: a four-pointed star with a
smaller companion. It marks points just earned (the gain toast), not `star`, which is a rating or a
favourite.

**Brand marks are not icons, and live in one module.** A third party's mark cannot be re-weighted or
recoloured without ceasing to be the mark, so it never enters this registry. Every brand mark the
product draws — the Google "G" and the other sign-in providers, the social and share marks, the
calendar providers — is drawn ONCE in `apps/web/features/shell/components/brand-marks.tsx`; the
feature modules (`auth/components/icons.tsx`, `settings/…/provider-glyphs.tsx`,
`calendar/components/provider-marks.tsx`, `share/components/share-brand-icons.tsx`,
`marketing/components/footer-icons.tsx`) import or re-export from it.
The file tile's applications are the one exception to the module (§A.1b): the same quarantine in the
sibling `software-marks.tsx`, because `brand-marks.tsx` ships as a shared chunk the sign-in pages
load, and that artwork would nearly double it for a guest who will never open a file.

**B.7.2 One grid, one weight.** `viewBox="0 0 24 24"`, artwork inset ≥2 units per side,
`fill="none"`, `stroke="currentColor"`, round cap and join. `stroke-width` is **not** authored on
the glyph: `icon.css` sets it from `--icon-stroke` (1.5) against `.ui-icon` and pairs it with
`vector-effect: non-scaling-stroke`, so ONE number renders identically from 12px to 32px. A CSS
declaration outranks an SVG presentation attribute, which is what lets one stylesheet normalise the
whole set — and what makes a per-glyph override impossible by construction. Because the stroke is
decoupled from the grid, a legacy 20/16/14-unit glyph can join the set before it is redrawn; 24
remains the target for proportion.

**B.7.3 Size is inherited, not chosen.** An icon beside text takes `1em` and inherits the line's
font-size. On the 24-unit grid that puts ~0.83em of live artwork against a system-sans cap height of
~0.72em — the icon reads a touch larger than the caps, which is the optical overshoot a glyph needs
so it does not look starved. **That is the relationship, and it stays correct at every type step for
free.** Only an icon with NO adjacent text takes an explicit size, and only from the ramp:

| Token | px | Pairs with | Use |
| :-- | :-- | :-- | :-- |
| `--icon-2xs` | 12 | `--text-2xs/xs` | inline status pips, dense table marks |
| `--icon-xs` | 14 | `--text-sm` | lane rows, chips, table cells |
| `--icon-sm` | 16 | `--text-md/base` | **the default** — buttons, menu items, toolbars |
| `--icon-md` | 20 | `--text-lg` | icon-only controls, tabs, header rigs |
| `--icon-lg` | 24 | `--text-xl` | nav rail, bottom nav, file-kind glyphs |
| `--icon-xl` | 32 | `--text-2xl` | section and empty-state marks |

Every step is an integer pixel at a 16px root. **A fractional icon box is a defect**, not a rounding
detail: it half-pixels the stroke, and a half-pixel stroke on a 14px glyph is the mush. A control's
hit-target is NOT an icon size — it is governed by touch-target rules and keeps its own value.

**B.7.4 Optical alignment.** Icon rows are `inline-flex; align-items: center` with `flex: none` on
the icon, so a long label wraps or truncates and the glyph holds its box. The icon-to-label gap is
`var(--space-2)` at `--icon-sm` and below, `var(--space-3)` above. A glyph whose visual mass sits
off the artboard centre (arrows, carets, play marks) corrects once in `icon.css` via `data-optical`,
never by nudging the box at a call site. Icon-only squares centre on the `--shell-nav-block` box,
not on padding, so they stay centred at every rail width.

**B.7.5 Functional vs decorative — and what it costs when it slips.** Every `<svg>` is
`aria-hidden="true"`. A functional icon's accessible name lives on the **control** (`aria-label`),
plus a portal `Tooltip` when icon-only (§B.6). An icon is never the sole carrier of a status — pair
it with text, a tooltip, or a labelled container. `<Icon title="…">` promotes a glyph to
`role="img"` and exists only for the rare icon that IS the whole control and has no labelled
ancestor.

**The consequence is not theoretical.** `packages/ui/feedback/core/icons.tsx` was the one glyph
module shipping **without** `aria-hidden`, so every `Alert` announced its decorative severity mark
_before_ its own text — a screen-reader user heard the ornament first and the message second, on the
component whose entire job is to deliver a message. The rule is stated as "every `<svg>`", with no
per-module discretion, precisely because a single module opting out is invisible to sighted review.
The mirror-image defect is a **decorative** icon given a name: an `aria-label` on a glyph that sits
beside its own visible label makes the control announce twice, and an `aria-label` on the _control_
that differs from the visible text breaks WCAG 2.5.3 (Label in Name) — three fields in
`apps/web/features/catalogue/islands/CatalogueCreateModal.island.tsx` carried `aria-label`s that
overrode the visible label they sat under, and two of the three were not associated with their
control at all.

**B.7.6 currentColor only.** No `fill`/`stroke` literal and no token reference inside a glyph;
colour comes from the inherited `color`. Two exceptions, both narrow: a third-party **brand** mark
(social logos), quarantined in its own module and never reused as UI iconography; and the knockout
part of §B.7.8, which still names no colour of its own — it declares only that it IS the knockout, and
the call site supplies the ground.

**B.7.7 Banned.**

- **Emoji and Unicode characters as iconography.** They render in the user's system font at the
  wrong weight and metrics, and become full-colour glyphs on some platforms. Every one is a registry
  glyph.
- **Two glyphs for one concept**, including across form factors — desktop and mobile navigation to
  the same destination use the same mark.
- **One name for two concepts.** Disambiguate at the name (`pin-location` vs `pin-fixed`), never by
  import path.
- **Icon inflation** — a decorative icon beside every label. An icon earns its place by aiding
  scanning; a full column of them aids nothing.
- **Icons that duplicate their label.** An icon replaces a word or reinforces a scan target; it does
  not restate the text beside it.

**B.7.8 The knockout part — the one two-tone channel.** `data-filled` floods the whole `<svg>`
(`fill: currentColor; stroke: none`), which is right for a star or a bookmark and wrong for the one
shape a BADGE is: a solid mark with a symbol cut out of it. Filling a verification crest that way turns
its checkmark into a blob, because the check is an open polyline and filling an open path closes it.

So a glyph may nominate **exactly one** part `data-knockout`. Filled, that part keeps its stroke and
takes `--icon-knockout`, defaulting to `--surface` — the ground a mark on a page surface is cut out of.
Unfilled, the rule does not apply at all and the glyph is the ordinary outline, so the two states still
cannot drift apart geometrically, which is the whole reason `data-filled` is an attribute rather than a
second component.

§B.7.6 survives **by the direction of the dependency**: the glyph declares only which part is the
knockout, and the CALL SITE says what colour the ground is. A crest sitting on a `--primary` fill sets
`--icon-knockout: var(--on-primary)` on its own wrapper; the architect tier chip, which inverts the
pair, sets `--icon-knockout: var(--primary)` — and gets it right precisely because the decision lives
where the ground is known.

One part, and one only. A glyph that needs two knockouts is two glyphs, or it is artwork.

Three glyphs use it, and they are the verification crests (Decision #155): `seal-check` (a check by
Projective — identity, or a credential), `shield-check` (identity AND a verified payout account) and
`keystone-check` (a business's corporate KYB). They replaced the single `verified` crest, which drew
three different claims identically. They are three glyphs because they are three claims, told apart
by silhouette so the distinction survives every colour-vision overlay; `VerificationStampBadge`
(§C.1) is their one renderer, and the ground under the check is the surface the crest sits on. The
INK is the renderer's alone: a call site sets the knockout ground and the size, never `color`, so the
same owner's crest reads identically on the profile hero, its sticky band, a reused card on the
profile and an `/explore` card. The crest an owner attribution draws resolves through ONE function,
`ownerVerificationStamp` (`@projective/types/org` — the owner's projected `verificationStamp`, else
the identity ⁄ corporate fallback), which the app's `VerifiedBadge` and every direct
`VerificationStampBadge` call site use (Decision #227).

> Merge gate: a PR that hand-authors an `<svg>` icon root outside `@projective/ui/icons`, authors a
> `stroke-width` on a glyph, names a colour inside a glyph (including a second `data-knockout` part, or
> a knockout whose ground is set anywhere but the call site), introduces a second glyph for an existing
> concept, reuses a registry name for a new meaning, or reaches for a Unicode character in place of a
> glyph, is not mergeable.
