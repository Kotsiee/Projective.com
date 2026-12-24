# Geometry, typography and direction

Radii, elevation, density, the four type registers, RtL and the responsive contract.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## A.3 Geometry & elevation (from `PRODUCT_SPEC.md`, made adjustable)

- **Radius ramp:** `--radius-xs 4px` · `--radius-sm 6px` · `--radius-base 8px` ("Projective
  Rounding") · `--radius-lg 12px` · `--radius-xl 16px` · `--radius-2xl 24px` · `--radius-3xl 32px`,
  each multiplied by `--radius-scale`. The `2xl`/`3xl` steps are the **luxury container curvatures**
  reserved for large panel intersections (Part D shell frames).
  - **`--radius-md` is an alias of `--radius-base`**, not a seventh step. The ramp's third step is
    named `base`, but a ramp reading `xs / sm / … / lg / xl` reads as if position three were `md`,
    so authors reached for `var(--radius-md)` — which resolved to nothing and computed
    `border-radius` back to its initial `0`, rendering square. The alias is emitted so the trap
    cannot fire again; prefer `--radius-base` in new code, and never give `md` a distinct value.
  - **`--radius-full 999px`** is the terminal **pill** step and the only one **not** multiplied by
    `--radius-scale`. Every other step is a curvature _amount_ and the knob is right to scale it; a
    pill is a _shape_, and `--radius-scale: 0` would square every chip, switch and avatar frame
    while the `border-radius: 50%` circles beside them stayed round. **`50%` is a separate idiom** —
    the circle, tied to the element's own box — and is deliberately not tokenised into the radius
    ramp.
- **Fluid container radii (Part D):**
  `--radius-container-lg: clamp(--radius-lg, 0.6vw + 8px,
  --radius-2xl)` (nested-frame exposed
  corner) and `--radius-container-xl: clamp(--radius-xl,
  1.2vw + 10px, --radius-3xl)` (the main
  body panel / `PageCanvas`). They grow with the viewport so the corners where sidebar, middle nav,
  and body cross read soft and premium on wide screens without over-rounding compact ones; both
  still ride `--radius-scale`. A `ShellFrame` raises its corner via a local `--frame-radius`
  (default `--radius-container-lg`; `PageCanvas` sets `--radius-container-xl`).
- **Hairline separator:** `--hairline: 1px solid var(--hairline-color)`
  (`--hairline-color =
  color-mix(in srgb, var(--outline) 20%, transparent)`) — a razor-thin,
  low-contrast **single-edge** seam (§B.4). Applied on ONE edge only (header↔body, sidebar↔body
  region seams), never as a four-sided box on non-interactive content. **20%, not 40%** — this
  section documented 40% while the code shipped 20%, a 2× discrepancy on §B.4's most-used separation
  tier, and 19 consumers then re-derived the mix by hand at 16/18/20/22/24% so the seam had no
  single visual weight anywhere in the app. Reconciled to the code; every consumer now reads the
  token.
  - **`--hairline-strong` (`--outline` at 40%)** is the visible sibling, for a real border on an
    **interactive** element — the only place §B.4 permits a full box. It exists because two features
    had independently re-derived exactly that value (`--lp-hair-strong`, `--ex-hair-strong`). A raw
    `color-mix` against `--outline` in a PR is now a finding: one of these two tokens is meant.
- **Control plate — `--control-plate`, `--control-plate-hover`, `--control-plate-border`** (Decision
  #776). The opaque ground every `outlined` Button stands on and a `text` ghost's hover mixes into:
  `--surface` in light (a field's own white), `--surface-2` in dark (one step ABOVE the canvas, since
  a plate darker than its ground reads as a hole); the hover is `--tint-soft` of `--on-surface` mixed
  into the plate, never into `transparent`; the edge is `--border-subtle`, which the theme engine
  already widens under high contrast. A non-filled action that is `transparent` at rest, or washes
  against `transparent` on hover, is a finding: its colour is whatever lies beneath it, which on a
  dark surface read as mud.
- **Choice tray and raised choice — `--choice-tray`, `--choice-raised`, `--choice-edge`, `--choice-lift`,
  `--choice-ink-secondary`** (Decisions #790, #807). A card or row choice: options on one tray, the
  selected one raised. The tray is `--surface-3`, close to the page in both modes; `--track-recessed` is
  a meter's ground and is not used here. Light raises the option to `--surface`; dark mixes
  `--tint-heavy` of `--primary` into `--surface-2`, an opaque deep brand tone, because `--surface` is
  dark's darkest tone and would sink below the tray. The lift is a `--choice-edge` contour (the raised
  fill stepped `--tint-heavy` toward `--primary`) and Low elevation; high contrast swaps in a
  `--space-px` inner contour in `--primary-ink`. The raised option resets `--text-secondary` to
  `--choice-ink-secondary`. Measured: 8.8:1 or more for a label on the raised fill, 7.4:1 for its
  second line, 5.8:1 for text on the tray.
- **Elevation ramp:** Low `0 2px 4px /.05` · Medium `0 4px 12px /.1` · High `0 8px 24px /.15`, each
  scaled by `--shadow-intensity`. Reserved: Low = cards, Medium = hover/sidebar header, High =
  modals/popovers.
- **Card rhythm — `--card-pad` / `-media` / `-tight` / `-inset`, `--card-gap` / `-tight`,
  `--card-radius` / `-media`, `--card-media-ratio` / `-square`, `--card-ratio-id1`.** The padding,
  gap, corner and media proportion every card family reads. It lives in
  `packages/ui/styles/index.css` rather than in `display/card.css`
  because component CSS reaches a page **only through an island bundle**, while the token sheet is
  imported unconditionally by `apps/web/client.ts` — so a server-rendered card family can consume
  the contract even where it cannot consume the component. That gap is why every family had
  re-derived its own values and why no two agreed: five body paddings, seven radii and three media
  ratios across eight families. **Two densities, deliberately not one:** a CONSOLE card is text-led
  and scanned in bulk (roster rows, file tiles, listing cells); a MEDIA card is image-led and
  scanned one at a time (explore, marketing), and takes the larger corner because `--radius-lg` on a
  16:10 photograph reads as a clipped rectangle rather than a rounded one. `--card-radius-media`
  settles a drift with no defensible origin — explore shipped `calc(var(--radius-xl) * 1.4)`
  (22.4px) and marketing `calc(var(--radius-xl) * 1.5)` (24px), two hand-tuned multipliers of the
  same token 1.6px apart, neither reachable from the ramp; `--radius-2xl` is 24px, so marketing was
  already on it by accident. A card family declaring its own radius, media ratio or body padding is
  a finding. `--card-pad-inset` (`--space-2`) is the shell's inset around a card whose media or lead
  sits inside the shell (explore's tiles, a member card's banner, a chat link card), with the body
  beside or below it at `--card-pad-tight`. `--card-ratio-id1` (1.586) is the payment card's
  ISO-7810 ID-1 face (Decision #432), the one proportion that is a physical fact rather than a
  layout choice. `apps/web/utils/design-tokens.gate.test.ts` holds every family to these tokens
  (§B.9.6).
- **Sizing:** header `48px`, sidebar `64px` collapsed / `224px` expanded with `40px` links at both
  widths (`--ui-shell-sidebar-link`, Part D.1; `--shell-nav-block 48px` is the feature-lane rail
  square hit-target), input height `40px`. All spacing/type in **`rem`** for zoom &
  user font-scaling (per spec §Accessibility) — with the single documented exception of
  `--space-px`, below.
- **Spacing ramp:** `--space-0 0` · **`--space-px 2px`** · `--space-1 0.25rem` · `--space-2 0.5rem`
  · `--space-3 0.75rem` · `--space-4 1rem` · `--space-5 1.5rem` · `--space-6 2rem` ·
  `--space-7 3rem` · `--space-8 4rem`. Applied asymmetrically per §B.4 (more space above a heading
  than below it).
  - **`--space-px` is the sub-ramp step and the one value deliberately in `px`.** The ramp started
    at 4px, so dense chrome — segmented meters, chip rows, calendar cells, icon rails — had nowhere
    to go and reached for a literal, 134 times. It is a graphical **seam** between adjacent marks,
    not content rhythm: content spacing should grow when a reader scales their type, a seam should
    not, or at 200% zoom a 2px hairline becomes a 4px hole in a bar meant to read as one object.
    Both feature token layers had independently invented the identical token (`--wlt-seg-gap`,
    `--wsp-seg-gap`), which is what earned it a place in the global contract.
- **Surface structure (promoted from the feature layers).** `--track-recessed` · `--track-meter` ·
  `--hatch-color` · `--track-h 18px` / `--track-h-hi 24px` · `--pip-dot 7px` · `--band-gap` ·
  `--band-pad-block-end`(`-lg`) · `--row-h 3rem` / `--row-h-dense 2.25rem` · `--rig-row-h 1.75rem` ·
  `--chart-h 11rem` / `--chart-h-sm 9rem` · `--drawer-w min(30rem, 92vi)` · `--field-max 28rem` ·
  `--minor-size 0.55em` / `--minor-fade 0.62`. The **promotion rule** is the point: a value moves to
  this layer only when two feature layers written independently arrived at it **without knowing
  about each other**. That agreement is the evidence it is global; a value used once, however
  sensible, stays feature-local. `--hatch-color`, `--track-recessed` and `--minor-fade` carry their
  `data-contrast="high"` widening with them, and a toned `MoneyView` (`credit`, `fee`, `muted`)
  keeps its tail at full ink: the fade is AA on `--on-surface`, not on a tone (FBP UI4).
  Deliberately **not** promoted: the two sliver thresholds and the two overspend tints, which
  disagree for real reasons.

## A.4 Typography

Families via `--font-sans` (UI), `--font-mono` (code/`Kbd`), and the **accessibility-swappable**
`--font-reading` (see §A.5). Weight/size/tracking are the primary hierarchy tools — this is
load-bearing for the border-avoidance strategy in Part B.4, which means every one of those three
channels has to actually render.

- **Size — `--text-2xs … --text-3xl`**, all in `rem`. It is deliberately **two ramps end to end**,
  and the contract says so rather than claiming a single ratio: `2xs 0.6875` · `xs 0.75` ·
  `sm 0.8125` · `md 0.875` step by one pixel because the product is a dense console whose registers
  are separated by tracking, weight and case as much as by size; `base 1` · `lg 1.125` · `xl 1.375`
  · `2xl 1.75` · `3xl 2.25` then run on a ~1.25 modular ramp, where size does the work again. A
  single 1.2 ratio through the dense band would jump 11 → 13 → 16 and leave label-vs-body nowhere to
  sit. `--text-base` is `1rem` so the name keeps meaning what `rem` means; the product's dense body
  is `--text-md`, and a reading surface uses `--text-base`.
- **THE label register is `--text-xs` (0.75rem)**, uppercase, `--tracking-wide`, `--fw-semibold`.
  `--text-2xs` is micro (timestamps, counts, unit suffixes) and never a label — uppercase strips the
  ascender/descender cues a reader identifies a word by, so an all-caps label needs more size than
  lowercase at the same role, not less.
- **Leading — `--leading-tight/snug/normal/relaxed` (1.2 / 1.35 / 1.5 / 1.7)**, unitless so it
  inherits as a ratio and re-multiplies per descendant. `--leading-normal` is set on `<body>`
  alongside `--text-base`; a surface that declares neither inherits a real leading rather than the
  UA's `normal` (≈1.2), which is what wrapping empty-state copy used to get.
- **Tracking — `--tracking-tight/normal/wide` (-0.02 / 0 / 0.08em)**, floor -0.04em.
- **Weight — FIVE masters and no intermediates: `--fw-light 300` · `normal 400` · `medium 500` ·
  `semibold 600` · `bold 700`.** This is a decision. The repo ships **no webfonts at all** — no
  `@font-face`, no font asset — so `--font-sans` resolves to variable SF Pro on macOS but to static
  Segoe UI / Roboto on Windows and Android, where an intermediate snaps to the nearest installed
  master. A ramp once carrying 18 numeric weights (520/550/560/580/620/640/650/680/750…) therefore
  rendered its middle steps on one platform in three, while B.4 leaned on weight as the tier that
  replaces borders. Intermediates are not permitted; if a self-hosted variable face is ever adopted,
  these tokens are the single place a sixth step is added. `300` survives because it is a genuine
  master on all three platforms and marketing/editorial surfaces use it for display text.
- **Measure — `--measure 68ch` / `--measure-narrow 52ch`**, in `ch` so it tracks the reader's own
  font size instead of freezing at a pixel width. Every prose container reads one of these two.
- **Fluid type uses `rem + vw`, never bare `vw`.** `clamp(2.6rem, 11vw, 11rem)` ignores the reader's
  font size entirely between its bounds; `clamp(2.6rem, 1.9rem + 4vw, 6rem)` does not. A surface may
  keep genuinely local fluid display steps, but the fixed steps alias `--text-*` — that aliasing is
  what stops two feature ramps from independently reinventing the same scale and drifting.

### The four registers — hierarchy over raw weight (merge gate)

Weight is the channel most often reached for and the one that degrades worst. The five masters above
mean "slightly bolder" **does not exist**, so a surface that expresses every level of importance
through weight collapses two or three levels onto `600`/`700` and they compete. **Hierarchy is built
from four registers, each of which moves SIZE, CASE and TRACKING together — never weight alone.** A
surface that needs a fifth register has too many levels, not a missing token.

| Register | Size | Weight | Case / tracking | Leading | Carries |
| :-- | :-- | :-- | :-- | :-- | :-- |
| **Display / title** | `--text-3xl` (2.25rem) | `--fw-medium` (500) | sentence, `--tracking-tight` | `--leading-tight` (1.2) | the one thing the page is about — a listing, a profile, an article |
| **Section header** | `--text-xs` (0.75rem) | `--fw-semibold` (600) | UPPERCASE, `--tracking-wide` | `--leading-snug` | a section boundary that costs no ink (§B.4 tier 3) |
| **Body** | `--text-base` (1rem) | `--fw-normal` (400) | sentence, `--tracking-normal` | `--leading-relaxed` (1.7) | prose, descriptions, scope copy — capped at `--measure` (68ch) |
| **Meta** | `--text-sm` / `-2xs` | `--fw-normal` (400) | sentence, `--tracking-normal` | `--leading-normal` | non-actionable metadata, timestamps, counts, in `--text-secondary` |

**A title is never `--fw-bold` (700) or heavier.** At `--text-3xl` the size already carries the whole
claim, and weight on top of it produces the shouted tone this language rejects — but the structural
cost is worse than the tonal one: it spends the top of the ramp, so the next genuinely-more-important
thing on the page has no register left to occupy. Bold is reserved for a **word inside a paragraph**,
where size, case and tracking are all fixed and weight is the only channel available.

**Two adjacent elements at `600` or above are a hierarchy failure** regardless of their sizes: the
reader is being told that both are the most important thing, which is the same as being told neither
is. The fix is a register change, not a weight change — demote one to Body or Meta, or promote the
other to Display.

**Numeric columns and money read `font-variant-numeric: tabular-nums`.** A price, a balance, a seat
count or a duration that changes — on a currency switch, a re-fetch, a count-up — must not reflow the
glyphs around it; proportional digits make a figure appear to jitter while it is merely updating.

> **Merge gate.** A PR that sets a heading at `--fw-bold` or above, distinguishes two adjacent levels
> by weight alone while size / case / tracking match, or renders a changing figure in proportional
> digits, is not mergeable.
>
> **One scoped exception (product owner, 2026-09-10 — §8 Decision #96).** The public profile's hero
> name (`.pf-hero__name`, `/[handle]`) is set at `--text-3xl` / **`--fw-bold`**. It is the only
> element on that page above `--fw-medium`: the `@handle` line beside it is Meta register, every
> section title is the `--text-xs` uppercase register, and the surface carries no other display
> step, so the "next more important thing has no register left" cost does not arise — there is no
> next thing. It is recorded here so it is not generalised to a listing or an article title, where
> the rule stands.

## A.6 Layout direction (RtL / LtR) — the bidirectional contract

Projective renders in **both** reading directions. Direction is a **user preference**, resolved
independently of language, and the component layer is expected to mirror **for free**.

| Concern | Contract |
| :-- | :-- |
| **Source of truth** | `org.user_preferences.layout_direction` — `ltr` / `rtl` / `auto`. `auto` resolves to the natural direction of the user's `locale`. Chosen **independent of language** (an RtL reader may keep an LtR locale and vice-versa). |
| **Application** | The resolved value is written as the document root **`dir`** attribute (`dir="rtl"` / `"ltr"`). Nothing else is toggled — no direction-specific stylesheet, no JS layout swap. |
| **Mirroring** | Automatic, because components style with **CSS logical properties only**: `inline-size`/`block-size`, `inset-inline-*`/`inset-block-*`, `margin-inline`/`padding-inline`, `border-inline-*`, `text-align: start/end`. Under `dir="rtl"` the shell sidebar flips to the right, list chevrons/affordances mirror, and anchored overlays resolve against the writing mode. |
| **Prohibition** | **No hardcoded physical directions** in component CSS (`left`/`right`, `margin-left`, `text-align: left`, `::before` pinned to a physical edge). Each is a migration target — convert to its logical equivalent. **No app-side per-component direction overrides** (matching the responsive rule, §C.3). |
| **Icons/glyphs** | Direction-agnostic glyphs are untouched; **directional** glyphs (back/forward carets, progress arrows) mirror under RtL via `scale-x` on a `:dir(rtl)` / `[dir="rtl"]` scope, never a swapped asset. |
| **Motion** | Slide/enter transforms are expressed on the inline axis so they honour direction; reduced-motion (§A.5) still jumps to final. |
| **Figures** | A money figure, a card number or any other digit run is **isolated left-to-right** (`direction: ltr; unicode-bidi: isolate`) so its sign, symbol, major and minor parts keep their order in both directions — only its position in the line mirrors. Without it a split figure's flex parts reverse and the bidi algorithm reorders the digits (`£3,414.25` renders `25.3,414£`). `MoneyView` and `PaymentCard` carry this; a hand-built figure must too. |

> This is the **documentation-only contract** for the 2026-07-23 Wallet & Finance / i18n foundation
> — the DB column + preference exist; the CSS/UI mirroring pass is later work. Architecture side:
> `SYSTEM_ARCHITECTURE.md` §Internationalization, Currency & Localization. Currency/number/date
> **formatting** follows `locale`; money is stored in origin currency and displayed converted
> (presentational only).

---

## C.3 Responsive fluidity

Every component works on **Desktop / Tablet / Mobile out of the box** using **fluid** rules —
`clamp()`/`min()`/`max()` for type & spacing, container queries where a component must adapt to _its
own_ box rather than the viewport, and CSS Grid/Flex. Breakpoint tokens: `--bp-sm 480`,
`--bp-md 768` (the modal→bottom-sheet swap point), `--bp-lg 1024`, `--bp-xl 1280`. Each is the first
width of the larger layout, so a phone media query stops at `767px` and a tablet one at `1023px`; the
shell's three tiers are the table in §D.3.

**Viewport units (Decision #801).** A logical property takes a logical unit, and the prefix says which
viewport is meant:

| Use | Unit |
| :-- | :-- |
| Widths and side gutters of shells, drawers, sheets and overlays | `vi` |
| Height of something pinned to the viewport: rail, lane, overlay, sheet | `dvb`, which follows a phone's browser bars |
| Height of something in the document's flow, minimum or cap, and an offset that must hold still | `svb` |
| Media held inside both axes, such as the image preview | `dvmin` |
| A printed page, which has no browser bars | `vb` |
| The largest extent on purpose, such as a background | `lvb` |
| Font sizes | `rem` plus a `vw` slope, never `vi` |
| Hairlines, borders, radii, and the bar and rail sizes that scripts read | `px` |

Never `vh`: on a phone it is the viewport with the browser bars away, so a panel sized by it runs under
them (`apps/web/utils/viewport-units.gate.test.ts` holds this over every sheet and component). No fallback is written. The palette needs `color-mix()`, which arrived later than these units in
every browser. If one is ever needed, use `@supports`: a custom property accepts any text, so an unknown
unit in a token does not fall back to the line above it. Media queries stay `width`, which has no logical
form; a container query may use `inline-size`. None of these units reacts to the on-screen keyboard.
