# The field token layer

The `--fld-*` tokens and the state contract every control obeys. The controls themselves are in [`components/fields.md`](../components/fields.md).

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## A.7 The field token layer (`--fld-*`) and the state contract (merge gate)

The `fields` sub-path ships 27 controls. An audit measured them rather than read them and found a
good spine reaching only one family: the 10 controls that compose `.ui-field` were already
pixel-identical, while the other 15 re-declared their own geometry and their own state vocabulary in
parallel — **five** disabled opacities (0.40–0.55, measuring 2.30–5.04:1), **four** option-row
heights across four sibling dropdowns (43.6 / 38.5 / 37.0 / 30.5px), **five** label typographies,
and a `MultiSelect` that stood 20px taller than every sibling when empty. This section is the single
token layer that ends that, and the state matrix every control must satisfy to ship.

**A.7.1 The layer lives on `:root`, not on `.ui-field`.** A control's label, hint, footer rig and —
since the panels now render through `BodyPortal` — its dropdown all paint **outside** the control's
subtree. A token scoped to `.ui-field` therefore falls back silently for four of five surfaces. This
is the same defect the wallet layer shipped and fixed (`--wlt-*` scoped to `.wlt` while the lane,
header band, footer rig and every portalled overlay rendered outside it); the fields layer is
`:root`-scoped from the start, and every name carries the `--fld-` prefix so a global scope costs
nothing in collisions.

**A.7.2 Geometry is shared, not coincidental.** A `Select` and an `InputText` at the same size are
pixel-identical: **32 / 40 / 48px** tall, **8 / 12 / 16px** inline padding, **6 / 8 / 12px** radius,
**13 / 15 / 17px** type. `--fld-fs-md`/`-lg` sit a half-step above their neighbours on the §A.4 ramp
**deliberately** — a value the user _typed_ is read under different conditions than a table cell
they scan. A **16px floor applies on coarse-pointer viewports** because iOS Safari zooms a sub-16px
field on focus and does not zoom back out. It raises `.ui-field` as well as the input, so a Select-family
trigger or a picker value, which inherits the field's font, reads at the same 16px as a typed value
beside it (Decision #247 (x), ruled by the owner 2026-10-18).

**A.7.3 The canonical state matrix.** Every state declares the same **four channels — border ·
surface · ink · ring — plus a mark.** A control that cannot compose `.ui-field` (Checkbox, Slider,
Rating, Knob, ZoomSlider, ToggleSwitch…) keeps its own **shape** but reads the same channels, so a
state reaches all 27 rather than only the input family.

| State | Border | Surface | Ink | Ring | Mark (`.ui-field__mark`) | `aria-` |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| `default` | `--fld-rest-bd` | `--fld-rest-bg` | `--fld-rest-fg` | — | none | — |
| `hover` | `--fld-hover-bd` | `--field-hover-bg` | `--fld-rest-fg` | — | none | — |
| `focus` | `--fld-focus-bd` | `--field-hover-bg` | `--fld-rest-fg` | `--focus-ring-shadow` | none | — |
| `invalid` | `--fld-invalid-bd` | `--fld-invalid-bg` | `--fld-rest-fg` | **cleared** by focus | `--fld-invalid-mark` · AlertMark | `aria-invalid="true"` |
| `required` | `--fld-required-bd` | `--fld-required-bg` | `--fld-rest-fg` | **cleared** by focus | `--fld-invalid-mark` · AlertMark | `aria-invalid` **on submit only** |
| `gate` | `--fld-gate-bd` | `--fld-gate-bg` | `--fld-rest-fg` | **cleared** by focus | `--fld-warning-mark` · GateMark | **not** `aria-invalid` |
| `success` | `--fld-valid-bd` | `--fld-rest-bg` | `--fld-rest-fg` | **cleared** by focus | `--fld-valid-mark` · CheckMark | — |
| `warning` | `--fld-warning-bd` | `--fld-warning-bg` | `--fld-rest-fg` | **cleared** by focus | `--fld-warning-mark` · AlertMark | — |
| `loading` | `--fld-rest-bd` | `--fld-rest-bg` | `--fld-loading-fg` | — | BusyMark (`--fld-loading-alpha`) | `aria-busy="true"` |
| `readonly` | `--fld-readonly-bd` | `--fld-readonly-bg` | `--fld-rest-fg` | `--focus-ring-shadow` | none | `readonly` (**still focusable**) |
| `disabled` | faded by `--fld-disabled-mix` | **unchanged** | faded by `--fld-disabled-mix` | none | none | `disabled` |

`required`/`gate` are the two-tier creation gate (see the §C.1 note): `required` is needed **now**
to create the base record and drives the danger ramp; `gate` is optional to draft but needed to
**publish**, drives the warning ramp, and is deliberately **not** `aria-invalid` — a
soft-informative state announced as an error is a lie to a screen reader.

**Hover and focus are one gentle step over the control's own fill (Decision #334).**
`--field-hover-bg` mixes `--on-surface` by `--fld-hover-mix` (`--tint-faint`, 4%, both modes) into
the variant's REST fill (`--field-rest-bg`: `--fld-rest-bg`, `--surface-2` for `filled`,
`transparent` for `transparent`/`bare`) — never over `transparent`, which composited onto the page
and read 1.18:1 against rest in light. The step measures 1.08:1 light / 1.07:1 dark. A red or amber
status (`invalid` · `required` · `warning` · `gate`) hovers as ITSELF: its own tint one ramp step up
(`--tint-soft`) and its border deepened `--tint-strong` toward `--on-surface`, which is what keeps
the outline over 3:1 on the deeper fill (4.01:1 amber / 4.04:1 red in light). Still gated on rest,
so focus owns the contour. `ui-rte` spends the same tokens, statuses and focus treatment.

Four consequences a reviewer can check without opening a browser:

- **One focus treatment, and it is `:focus-visible` — never `:focus`.** The two differ exactly on
  pointer input, and a ring that answers a mouse click is the thing this rule exists to prevent. For a
  COMPOSITE control whose focusable element is a descendant, the equivalent is `:has(:focus-visible)`;
  `:focus-within` has no modality-aware form and fires on a click, so it may carry an "active" tint or
  lift but never the ring.
- **The ring is `--secondary`, 1px, offset 2px, over a soft glow.** Two delivery mechanisms, one
  appearance: `--focus-ring-shadow` for a control with its own sheet (a gap layer, the ring, then the
  glow), and a zero-specificity `:where(…):focus-visible` base rule in `styles/index.css` drawing the
  same thing as a native `outline` for everything else. The base rule weighs nothing on purpose — any
  component rule replaces it rather than doubling it. `--focus-ring-shadow-inset` remains the only
  permitted variant, and only where an outset ring would be clipped by a segmented group's own
  overflow; it carries no glow, having no outside to glow into.
- **The 2px offset is a correctness requirement, not breathing room.** `--secondary` measures 1.00:1
  on a `--secondary` fill and 1.19:1 on `--primary`, so a ring drawn ON the border box is invisible on
  exactly the controls that matter. Pushed clear it abuts the PAGE, where it measures 5.23:1 at worst
  in light and 9.61:1 in dark. Never set the offset to 0 to tighten the ring. The `box-shadow` form
  buys the same separation with its neutral gap layer, which is also the tone that rescues the
  indicator on an accent fill — the pair straddles mid-tone, so whatever sits behind it, one of the
  two contrasts. Both are pinned in `theme-engine.test.ts`, in all four mode/contrast states.
- **Whole pixels only.** A browser FLOORS `outline-width` to whole device pixels while it antialiases
  a `box-shadow` spread freely, so a 1.5px ring renders at 1px through one mechanism and 1.5px through
  the other. The thickness is stated in two languages — `--focus-ring-w` in CSS and the gap/edge pair
  in `focusShadow()` — and a contract test reads the stylesheet and fails if they drift.
- `--focus-ring` is a **colour**, not a shadow — `box-shadow: var(--focus-ring)` is invalid CSS and
  paints **nothing**, which is how 56 controls once shipped with no focus indicator at all.
- **One disabled value.** `--fld-disabled-mix` (55%, widening to 78% under `data-contrast="high"`)
  fades **ink and border, never the box**, measures **5.04:1**, and is **never** paired with
  `pointer-events: none` — which silently cancels the `not-allowed` cursor sitting beside it. It
  replaced five divergent opacities that measured 2.30–5.04:1. A state you cannot read is not a
  state.
- **Status never rides on hue** (§A.5). Each validation state paints its own
  `--fld-{invalid,valid,warning}-mark`, and the control renders it into the `.ui-field__mark` slot
  (`packages/ui/fields/styles/field.css:202`), which is **zero-width at rest** so an appearing mark
  cannot reflow the row.
- **A hit-target floor.** `.ui-hit` grows any part below `--fld-hit` (24px, WCAG 2.2 AA 2.5.8) via a
  transparent pseudo-element — the 6px slider track, 18px handle, 12px zoom handle, 20px
  checkbox/radio, 15px stepper. Density survives the floor instead of trading against it.
- **On a phone every control is 44px each way** (`max-width: 767px`). One rule at `:root` in
  `styles/index.css` raises `--fld-h-sm`, `--fld-h-md`, `--fld-hit` and `--overlay-action-size` to
  2.75rem, so a small field or button and a medium one share a height there and keep their own type and
  padding. No surface restates it. A control with a size of its own reads `max(<its size>,
  var(--fld-hit))`, which is its own size again from 768px up; one whose drawing must stay small wears
  `.ui-hit`, unless its parent clips, where it grows its own box.
- **A text link that stands alone is a control too** ("View all", a person's name, a project's title): it
  keeps its size as type and gets the same 44px on a phone. One that can wrap, or that ends in an
  ellipsis, wears `.ui-hit-line`, whose area is padding given back by an equal negative margin, so
  nothing moves and nothing changes from 768px up. One with a margin, padding or `display` of its own
  wears `.ui-hit`. Two areas never overlap: links in a list sit `row-gap: calc(var(--fld-hit) - 1lh)`
  apart, and a link with a button straight below it takes a full row (`min-block-size: var(--fld-hit)`).
  A link inside a sentence is text and keeps its line.
- **A row that then runs out of room gives something up, and never overlaps.** In this order: words that
  the glyph, the menu or the bar above already says (kept in the accessible name), then a wrap to a
  second row. A band of two rows re-points `--shell-midnav-header-h` on its frame, because the canvas
  seam and every pinned offset read that token and not the band's box (`/calendar`).
- **Two grids keep their columns and miss the width.** Seven days and nine emoji categories cannot each
  be 44px wide at 320px: the mini month's days and the categories are 44px tall and as wide as the row
  allows. The month view's day numbers stay at 24px, because the cell under each one belongs to its
  events. A popover's body is sized to `100vw` less the popover's gutter, padding and border.

**A.7.4 Panels are one object.** Every dropdown shares one option-row contract — `--fld-opt-h`
(2.25rem), `--fld-opt-px`, `--fld-opt-fs`, `--fld-opt-radius` — over one panel contract:
`--fld-panel-maxh` (18rem), `--fld-panel-minw` (**12rem**), `--fld-panel-radius`,
`--fld-panel-border`. Four sibling dropdowns previously shipped four row heights (43.6 / 38.5 / 37.0
/ 30.5px), three paddings and two type sizes. The min-width is load-bearing on its own: without it a
71px trigger produced a 71px menu with every label ellipsised away.

**On a phone (`max-width: 767px`) a dropdown row is 44px.** `.ui-menu-surface` and `.ui-menu-item`
re-point `--fld-opt-h` to 2.75rem, and a panel's search box and "Select all" follow it. The token keeps
2.25rem at `:root`, because `LineList` borrows it for lines that stand in the page. A windowed
`Select` or `MultiSelect` places its rows by the larger of `virtualItemSize` and the row's own floor
(`useOptionRowHeight`), so the rows never overlap. The date picker's day cells stay 2.25rem: seven
44px days are wider than a 320px screen. A row drawn by hand states its own 2.75rem in the same tier.

Every panel renders through `BodyPortal` with a `useOverlayStack` index — a `position: fixed` panel
that merely stays in the tree is re-based by the glass chrome (measured: **324px** off) and clipped by
the Dialog's own `overflow: hidden` (§B.10.4).

**A.7.5 A validation colour is a REST state (merge gate).** The matrix above says what each state
_paints_. This says _when_ a control is given one, which is a separate question and the one every
form used to answer privately.

One rule, in three parts:

- **Nothing paints before the reader has had a turn.** A field is given a validation status only
  once it has been _touched_ — finished with, i.e. blurred at least once. `invalid` and `required`
  also set `aria-invalid`, so an empty field painted at rest is announced as an error before anybody
  has typed into it. This is already the house precedent: `checkout`'s `AddressFields` and
  `EmailAssignment` never pass `status="required"` for exactly this reason, and the matrix's own
  `aria-invalid` **on submit only** note for `required` anticipates it.
- **A submit force-reveals.** The one moment an untouched field may legitimately paint, because a
  refusal with no visible cause is worse than an early warning. A form owns a single
  `Signal<boolean>` and hands it to every field.
- **Focus clears the paint, and only the paint.** The instant a control takes focus, its border,
  surface and accent stand down and the focus treatment owns the outline alone. A coloured outline
  that survives focus competes with the focus indicator for the same contour, so "where I am" and
  "what is wrong" arrive on one edge and the reader can separate neither; and a field that stays red
  for the whole time it is being corrected has stopped reporting anything. The **mark** and the
  **message** do not clear — withdrawing the explanation at the exact moment the reader acts on it is
  the failure the two channels below exist to avoid.

**This reverses the Ring column's earlier reading.** The matrix previously said a validation state
"composes with focus"; it now says **cleared by focus**, and the change is deliberate rather than a
transcription slip. Nothing else in the matrix moves — every state still paints the same four
channels plus a mark, and `required` is still the red creation gate and `gate` still the amber
publishing one.

**Two status channels, not one.** `resolveFieldVerdict` (`packages/ui/fields/core/field.ts`)
returns both, and the difference is load-bearing:

| Channel | Goes to | Cleared by focus | Because |
| :-- | :-- | :-- | :-- |
| `status` | the **control** | **yes** | it drives the outline _and_ `aria-invalid`, neither of which belongs on a field the reader is inside |
| `hintStatus` | the **message row** (`FormControl`) | no | the sentence explaining the problem has to still be there while it is being fixed |

**Where it is enforced.** Two halves, and both are needed because they cover different callers:

- `useFieldValidation` (`fields/hooks/`) owns the touched/focused/reveal lifecycle and simply
  withholds the status. It reaches **all 27** controls, including the ones that cannot compose
  `.ui-field`, because a status that is never passed cannot be painted by any sheet.
- `field.css` gates every colour channel on `:not(.ui-field--focused):not(:focus-within)` — both
  halves, because focus arrives either natively or as a signal-stamped modifier. This is the safety
  net for a caller that passes `status` directly (a server-side verdict, a form pre-dating the hook),
  and it reaches the ten controls that compose `.ui-field`.

**A status rule must never declare `box-shadow`.** The focus ring _is_ a `box-shadow`, so a status
that declares one **replaces** the ring instead of composing with it. That is precisely how `auth.css`
once shipped a focused invalid field carrying no focus indicator at all (Decision #62). Gating custom
properties composes by construction; a second `box-shadow` never can. `fields/core/field_test.ts`
asserts both sides of this section against the stylesheet, and each assertion was verified to fail
against the ungated form.

**Flagged, not resolved — the shipped focus treatment is not the canonical one.** Standing a status
paint down on focus is only worth anything while a focus indicator is there to take the outline over,
so this rule was written against what `.ui-field` actually declares today, read from the stylesheet
rather than assumed from the matrix: a single-tone 2px `--primary` underline, not the
`--focus-ring-shadow` composite that §A.7.3's "one focus treatment" bullet requires. That
divergence predates this section and was left alone on purpose — replacing it repaints every field
in the product, which is a visual ruling rather than a validation one — but it sits two rows below a
matrix that says otherwise, and it is the exact single-accent-colour shape §A.7.3 records as unable
to clear 3:1 against both a control fill and the page. It needs a human decision.

> **Merge gate.** A control given a validation status at rest, or one whose status paint survives
> focus, is not mergeable. Nor is a status rule that declares a `box-shadow`, or one that gates the
> `--field-mark` — a state that loses its icon channel is riding on hue alone (§A.5).

> **Merge gate.** A `fields` PR that declares a control-local height, radius, inline padding, label
> type, disabled opacity or focus treatment instead of reading `--fld-*` is not mergeable. Nor is a
> control that implements fewer than the matrix's states, or ships an interactive part under
> `--fld-hit` without `.ui-hit`.

> **Two engine traps this layer has already hit** — both fail **silently**, so they are review
> items, not runtime errors. This engine drops `min()` and nested `calc()` inside `min-inline-size`
> (use a plain `var()`), and drops a `color-mix()` whose percentage arrives as
> `calc(var(…) * 100%)`. Hence the deliberate pair: **`--fld-disabled-mix`** (a literal `%`, for
> mixes) and **`--fld-disabled-alpha`** (unitless, for `opacity`). They are not duplicates.
