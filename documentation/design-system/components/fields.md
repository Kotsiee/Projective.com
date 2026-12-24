# Field components

The `fields` sub-path of `@projective/ui` (§C.1). The token layer under every control is §A.7, [`foundations/field-tokens.md`](../foundations/field-tokens.md).

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## `@projective/ui/fields`

Also here, with no contract beyond their types: `SplitButton` · `InputMask` · `Checkbox` ·
`TriStateCheckbox` · `RadioButton` · `ToggleButton` · `Rating` · `MultiSelect` · `Listbox` · `Chips`
· `CascadeSelect` · `Knob` · `SortControl`.

### `Button`

- 4 variants `filled`/`outlined`/`text`/`link` × the 7 shared severities × 3 sizes, plus two
  Button-only severities on `ButtonSeverity` = `Severity | "accent" | "neutral"`, each typed to one
  variant: `accent` (`ButtonAccentTone`, `filled` only) is the terminal-commit tier on the global
  `--accent`/`--on-accent` pair — the monochrome inversion since Decision #424 — taking the zero
  tonal step with a border-channel hover — tier 1 is `severity="accent" rounded`, the pill coming
  from `rounded` (§A.1.2, §B.8.1 tier 1, §B.12.4);
- `neutral` (`ButtonNeutralTone`, `outlined` only) is the tier-4 utility action and every add
  action, `--on-surface` ink on the opaque `--control-plate` with a `--control-plate-border` edge and
  the `outlined` tint-soft hover mixed into the plate (§B.8.1 tier 4, Decision #776).
- Neither is on the `Severity` union `Badge`/`Tag`/`Alert`/`Message`/`Toast` share (§B.8.3, Decision #157).
  Tier 2 is not a severity but the `structural` prop (`ButtonStructuralTone`, `filled` only — a type
  error with `outlined`/`text`/`link` or with `accent`/`neutral`): `.ui-button--structural` sets
  exactly the §D.7.7 inverted pair `--btn-accent: var(--on-surface); --btn-on: var(--surface)` over
  the carried ramp, with the zero tonal step and the border-channel hover (§B.8.1 tier 2, Decision #228
  (D)).
- A `secondary` `outlined`/`text`/`link` Button inks `--secondary-ink` (`--text-secondary`), not
  `--secondary`, and lifts it to `--on-surface` on hover and press — the tier-5 ghost's label, ≥
  4.5:1 in all four states (§A.2 `--secondary-ink`, Decision #647, PRD-L7).
- The tone contract lives CSS-free in `fields/types/button.ts` so `button.test.ts` can pin those
  type errors. Plus the `raised`/`rounded`/`iconOnly`/`fluid` modifiers — governed by §B.8 and its
  Button Interaction Matrix, which is what decides _which_ of those 90 typed combinations is
  correct;
- the anchor form — `<a class="ui-button" href>` — never carries a link underline, whatever link
  rule is in scope (`.ui-button:any-link:not(.ui-button--link)`, (0,3,0), over the prose's (0,2,1)),
  so no surface cancels one locally, Decision #279.
- `href` is the href mode: the same control rendered as an `<a href>` with the same classes, for a
  region's one commit that is a navigation (a finished wallet movement's _Back to checkout_,
  `WalletDialogs`), so no surface hand-dresses an anchor in the Button's classes;
- a disabled or loading link drops its `href` and is `aria-disabled` (Decision #584). `triggerRef`
  hands the native `<button>` to an overlay the Button opens (`ActionMenu` / `Popover`'s `api.ref`),
  because a `ref` on a function component stops at the component and never reaches the node the
  overlay anchors to and returns focus to — the `LaneIconButton.triggerRef` seam;
- the workspace header band's tier-5 kebab uses it, Teams L2. A `text` Button carrying
  `aria-pressed="true"` — a two-state toggle — draws its engaged state as the §B.4.2 solid step,
  `--surface-2` fill with `--on-surface` ink, held under the pointer
  (`.ui-button--text[aria-pressed="true"]`);
- the workspace footer rig's Org chart toggle and the team Payouts module's per-member hold toggles
  use it, so no feature paints a pressed Button itself, Teams L2 review.
- A label or icon that changes blurs across to the new one through `ButtonContentTransition` (below).
  `loading` swaps the icon for the spinner; with no icon and an unchanged label the spinner stands over
  the label in the label's own box, so the button keeps its width and its accessible name.
  `reserveLabels` holds the width of the longest label for a pair close in length ("Copy" · "Copied").

### `ActionButton` · `FilePickButton`

The one button that adds, attaches or uploads inside a form ("Add stage", "Add from your files",
"Upload"), Decision #793.

- `ActionButton` is `Button` at `neutral` `outlined` `rounded` with its shape fixed by
  `.ui-button--action`: 44px high, `--space-5` inline padding, `--text-sm` at `--fw-medium`, an `xs`
  glyph. It takes a `label` and an `icon` name, and no `size`, `severity` or `variant`. It keeps its
  own width in a column.
- `FilePickButton` is the same button over a hidden file input (`accept`, `multiple`, `onFiles`). It is
  a real button, so Enter and Space open the chooser.
- Not for a dialog's footer, a retry, a removal or a commit: those keep §B.8's tiers.
- `apps/web/utils/control-gates.test.ts` fails an add, attach or upload in the project and listing
  editors that is not one of these.

### `ButtonContentTransition`

The one swap for a button's changing label or icon (idle → saving → saved, copy → copied, play →
pause). `Button` and `ToggleButton` contain it; a hand-written `<button>` wraps its changing part in it,
with `glyph` for a lone icon and `reserve` for a fixed width. Never write a second blur for a button.

- The filter, fade and scale sit on inner layers, never on the button, so its fill, border and shadow
  stay sharp. At rest there is no box, filter, animation or `will-change`.
- It detects the swap itself (`fields/core/content-swap.ts`): a change of wording or glyph plays it, and
  a figure inside the same wording ("Resend in 42s") updates in place. The first render never plays.
- A swap that interrupts another drops the content already leaving, so there are never more than two
  layers. The leaving layer is `aria-hidden`; the wrapper adds no live region.
- Both reduced-motion channels make the swap instant. Timing: `--dur-swap` (§B.5).

### `SpeedDial`

Its list is a `role="menu"` whose `<li>`s are `role="none"`, so each action is a `menuitem` the menu
owns directly, and each hover label is `aria-hidden` — it repeats the action's `aria-label`, and a
`tooltip` is not a child a menu may own — Decision #279.

### `InputText`

A typed `enterKeyHint`, so a form that walks forward on Enter labels the virtual keyboard's key
`next`/`go` to match — Decision #153; it and Textarea hover and focus by one `--fld-hover-mix` step
over their own fill, and a red or amber status hovers as itself with a border deepened past 3:1 —
§A.7.3, Decision #334.

### `Textarea`

- `minLength` forwarded, so a plain pre-hydration post is length-checked by the browser while what
  was typed is still on the page — Decision #276; unless `autoResize`, its height is the reader's
  through the resize kit's bottom-edge `ResizeGrip` in place of the native grip — Decision #333;
- its `block-size: auto` and `align-items: stretch` over the one-line `.ui-field` box are written as
  `.ui-field.ui-textarea` and `.ui-field__input.ui-textarea__input`, because a production build
  appends the shared `field.css` chunk AFTER a control's own sheet, so an override of a `.ui-field`
  property that relies on source order holds in development and collapses the box in production —
  Decision #692.

### `ResizeFrame`

Wraps ONE caller-styled native `<textarea>` so it gets the same grip and the `--primary` frame cue
without changing its class, box or layout: the frame is full-width, copies the textarea's radius
into `--resize-radius`, and switches the native grip off only once its own has mounted, so a frame
that never hydrates still resizes — Decision #333.

### `InlineEdit`

- Text that becomes its own field in place, at identical metrics — the owner-editing affordance.
  `display` draws rich resting content beside a stretched button rather than inside one, which would
  hide it from assistive tech; a consumer whose text turns straight into its input may drop the
  pencil (a stage's amount and share, Decision #796);
- `renderField` swaps in the caller's own control for a value a text input would damage, on the same
  Escape and focus-return rules; the resting box reserves the input's border, so a swap moves
  nothing, Decision #388.

### `LineListEditor`

- An ordered list of short lines, written in place (Decision #798): a stage's Default task list, a
  one-off listing's What's included and a pipeline stage's Deliverables. Controlled by `lines` and
  `onChange`; `keyLines` gives ids to a list that is stored as plain strings.
- **One add field, at the end.** Enter appends and keeps the caret there, and leaving the field keeps
  what was typed. Enter on a line opens a blank one under it, Backspace on a blank one removes it, and a
  line left blank goes when focus leaves it. Whatever moves the list waits for the pointer to come up,
  so the button being pressed is still under it.
- At rest a line is a grip, a check mark and its text, with no box: the tint and the remove button
  arrive on hover or focus, and stay on a touch screen. Reordering is the grip, by pointer or arrow
  keys, through `@projective/ui/dnd`.
- `max` turns the add field off, and the count shows from three quarters of it.
- Its Enter belongs to it: a form that submits on Enter leaves `.ui-linelist` alone.

### `NumberInput`

- The product's one numeric field since Decision #522 retired `InputNumber`; every standalone field
  carries the whole rig, Decision #745: leading adornment that slides the value (`enableIconScrub`
  defaults on) · the value starting right beside it, never centred (`text-align: start`, so RTL
  keeps it against the mirrored lead) · ghost `+`/`−` steppers — `hideSteppers` and
  `enableIconScrub={false}` remain only for a composite whose own control is the drag, the
  `RangeSlider` boxes and a buyer number question with a slider;
- an empty field always shows a FIGURE (Decision #776): the default placeholder is zero in the
  field's own format (`0`, `0.00` in currency mode); a host may pass another figure (`100` for a
  range's upper bound, a budget floor), never a word ("Not stated", "Set a price" — the hint or label
  says that). `apps/web/utils/control-gates.test.ts` fails a placeholder literal with a letter in it
  on `NumberInput`, `MoneyInput` or `NumberStepper`;
- every numeric field on `/catalogue` and `/view` is this control, Decision #525, reachable four
  ways because the same control sets `3 seats` and `£250,000` and no one gesture is good at both.
  Type it;
- step it from a `-`/`+` pair sitting side by side in the trailing slot (`adjacent`, the default;
  `stacked` is the vertical column and `split` flanks the value), where a press fires once and a
  HOLD ramps after ~380ms and stops the moment the value stops moving, so a button held at its bound
  is not still running a timer;
- scrub it by dragging the leading adornment, logarithmically accelerated —
  `1 + gain · ln(1 + v/ref)^exponent`, capped — so a creep moves single steps while a flick covers
  orders of magnitude, through Pointer Lock for unbounded travel with a window-delta fallback that
  is honest about ending at the screen edge rather than continuing on the last known velocity;
- or spin the wheel over it, on a hand-attached non-passive listener because a wheel handler that
  cannot `preventDefault` scrolls the page out from under the field it is editing.
- The wheel has TWO gates, because the two gestures ask for different things: a plain wheel needs
  focus, since the event arrives merely because the pointer is over the field and a reader scrolling
  a long form past it did not ask to change anything;
- Ctrl+wheel needs only hover, since nobody holds a modifier and turns the wheel over one specific
  number field by accident. That second gate takes the browser's page zoom over any hovered field —
  a deliberate WCAG 1.4.4 trade, with zoom still reachable by keyboard and by the browser's own menu
  — and it fires on a whole-number field too, stepping by `step` rather than silently handing the
  zoom back while its neighbour steps.
- Left/Right jump to `min`/`max`, but ONLY on a fully bounded field — on a half-bounded one the
  caret keys keep the meaning every text field gives them. Typing is FILTERED live, on every `input`
  rather than on blur: digits, grouping commas, exactly one decimal point, and a leading sign only
  where the field's own `min` permits one — a field that accepts `abc` for as long as the reader is
  looking at it and then silently empties itself the moment they click away has taught them nothing
  about what went wrong.
- The filter is one left-to-right scan, which is what makes `sanitize(prefix)` a prefix of
  `sanitize(whole)` and so lets the caret be restored by counting survivors to its left;
- without that, correcting a typo in the middle of `1250.00` throws the reader to the far end of the
  figure on the very keystroke they used to fix it. Rejecting a character need not CHANGE the draft
  (`a` typed onto `12` filters back to `12`), so the element is corrected imperatively — a re-render
  that never happens cannot undo what the browser already painted.
- What survives the filter is then authoritative and is clamped but never snapped to the step grid:
  `step` is the size of a nudge, not a claim about which values are legal, and a currency field that
  steps by whole pounds must still accept `12.50`.
- Holding Ctrl (or Cmd) swaps the unit to `precisionStep` for EVERY gesture at once — arrows, wheel,
  steppers and drag — so "hold Ctrl to work in pennies" is one thing to learn rather than four;
- it is read live per pointer sample, so the modifier can be taken mid-drag to creep onto an exact
  figure, and swapping the unit IS the damping rather than a hardcoded divide-by-100 that only the
  drag would honour.
- It is ignored where `maxFractionDigits: 0` says the field holds whole numbers, since a fine step
  there produces a figure the next blur rounds away. A currency field puts its symbol in the leading
  adornment and NOWHERE else — the box holds the bare figure, because a symbol inside the string is
  something the reader has to type around, and `aria-valuetext` is formatted WITH the currency
  precisely because the visible text is not.
- The placeholder defaults to the field's OWN zero, formatted by the same formatter that renders the
  value (`0.00` at two fraction digits, `0` at none), so the hint shows the shape the box expects
  rather than a word describing the value's absence — a form of "Unpriced" / "Not set" / "No bonus"
  in boxes that only accept digits taught the reader nothing about what to type.
- The input is the `spinbutton` and carries the whole contract including `aria-valuetext`, so the
  steppers and the handle stay out of the tab order rather than adding three stops per field to a
  form that has nine of them.
- Every question of what a number BECOMES — clamp, snap, round, and the scrub curve — lives in the
  pure `fields/core/number-field.ts`, which `MoneyInput` also folds onto: two numeric controls that
  each rounded their own way would eventually disagree about one figure, and these fields carry
  prices.

### `Password`

The show/hide toggle is a real `type="button"` — inside a form, an untyped button is a submit, and
Enter in the secret input performs implicit submission by clicking the form's FIRST submit button;
`onKeyDown` is an explicit prop, as on InputText, for a form that moves focus on Enter rather than
submitting; the eye / eye-off glyphs are the registry's `Icon`s, never inline `<svg>`, Decision #664.

### `InputGroup`

+InputGroupAddon.

### `FloatLabel`

`over` · `on` · `in`; `in` grows the control to the shared `--fld-h-infield` two-line geometry so
the floated label and the value never overlap — the one variant whose label stays inside the box and
so composes with a `FormControl` hint row.

### `IftaLabel`

The same in-field geometry, pinned rather than animated.

### `IconField`

+InputIcon.

### `RadioGroup`

- An option's `description` draws as a second, meta-register line under its label, the ring aligned
  to the label's first line, and is the radio's accessible DESCRIPTION — the input is named by its
  label alone (`aria-labelledby`) and described by that line (`aria-describedby`), never named by
  the two run together;
- `aria-labelledby` on the group names it from visible text, e.g. a `FormControl`'s `labelId`, in
  place of a duplicate `aria-label` — Decision #276.

### `ToggleSwitch`

Alias InputSwitch; a disabled switch fades its checked fill by `--fld-disabled-mix` as it fades its
ink, so a disabled "on" never reads as live — Decision #320. The off track's edge is `--sw-bd`: in
light mode the field's rest border (`--fld-rest-bd`), darkening toward `--outline` only on hover, so
a page of switches is not a column of dark rings; in dark mode `--outline` (the soft tone already).
Focus is the field focus border plus `--fld-focus-glow`, the one focus indicator the app-wide ring
reset exempts — Decision #776.

### `SelectButton`

- An option's `description` switches the group to the **described layout** — two-line segments,
  label then a `--text-xs` `--text-secondary` line, on a wrapping grid that takes the `ChoiceCard` tray
  and raised selection (Decision #790) rather than a one-line pill, its column count the HOST's `--sb-described-columns`
  (unset, ≥ 9.5rem segments auto-fit);
- **`hrefFor(value)`** (single mode) renders the segments as links, so the choice works without
  JavaScript — server-rendered a plain `role="group"` of links with `aria-current` on the selected
  one and the selected treatment, hydrated the same radiogroup with each radio keeping its `href`: a
  plain press selects in place and is not followed, a modified or middle click still opens the link,
  Space and Enter select, and the host keeps the address bar in step with `history.replaceState` —
  Decision #276;
- an option disabled inside a live group steps its ink down `--fld-disabled-mix` toward the
  `--surface-1` track — never `opacity`, never stacked on a disabled group's own dim, never over a
  selected option's ink — so a withheld choice no longer wears the unselected option's
  `--text-secondary`;
- the team Payouts module's Pro-locked templates, Teams C4 visual; in dark the selected ink pales
  `--tint-heavy` toward `--on-surface`; the arrows, Home and End (wrapping, stepping over disabled
  segments, Tab leaving the group) are the pure, unit-tested `fields/core/segment-keys.ts`;
- a status paints the track's reserved `--fld-bw` border and its fill from the `--fld-*` status
  tokens, never a box-shadow, and stands down while focus is inside the group (U-26);
- an option's `ariaLabel` names a glyph segment, e.g. the channel dialog's `#` reads "No emoji" —
  WP4;
- **`layout="cards"`** (single mode) draws the same radiogroup as a grid of `ChoiceCard`s: the keys,
  the one tab stop, the hidden form value and the disabled rules are the group's own, only the drawing
  changes. An option (`SelectButtonOption`) may then carry its `icon` as a node, and its
  `description` is the card's one line — Decision #788.

### `ChoiceCard` (`ChoiceCardGrid`, `ChoiceCardBody`)

- Decisions #788, #790: a choice prominent enough to be a card. A large glyph, the name and one short
  line, on a quiet tray (`--choice-tray`, `--space-1` gaps) shared by the group. No heavy outline, no
  radio circle, no check. Unselected is transparent with `--text-secondary` ink. Selected is raised:
  `--choice-raised` (white in light, a deep brand tone in dark, Decision #807) under `--choice-lift`,
  whose soft `--choice-edge` cuts it out of the tray, `--on-surface` ink, `--primary-ink` glyph, the name at
  `--fw-semibold`. Lift, ink strength and weight carry the state, so it never rests on hue; high
  contrast adds an inner contour and forced colours an outline;
- press is `scale(var(--btn-press-scale))` in `--dur-press`, released on `--spring-standard`. Focus is
  `--fld-focus-glow` joined to the lift. A status paints the tray's reserved border;
- `ChoiceCardGrid` takes the `count` and splits it into even columns by container width, down to one
  column on a phone, where each card becomes a row with the glyph leading. Geometry comes from `--card-pad*` and `--card-radius`;
- the control around the body owns the role and the state. Use `SelectButton layout="cards"` for a
  choice; wrap the body in plain buttons only where a press moves on to the next screen, as the
  profile's stepped New project does.

### `ChoiceRow` (`ChoiceRows`)

- Decision #790: the `ChoiceCard` treatment for options that need a sentence. A native radio laid
  invisibly over its whole row, named by the label and described by the sentence; the browser owns the
  arrow keys. `checked` is written on every render, so a refused write that is reverted shows;
- `aside` holds a control of the row's own beside the label, never inside it; `pair` sets two short
  options side by side. `ChoiceRows` is a `radiogroup` when given `aria-label`, and plain inside a
  `<fieldset>`;
- used by the project Contract section, the file sharing dialog, the file inspector's access tiers, the
  Drive import modes and the calendar's "Create as". The illustrated `/join` cards and the checkout's
  payment routes keep their own markup on the same tokens. The `/join` artwork draws in `currentColor`:
  `--primary-ink` until something is picked, then only the picked card keeps it (Decision #807).

### `SwatchPicker`

- Decision #408: the twelve §A.1c swatches as a two-row radio group with one tab stop — arrows move
  and pick, rows wrap, Home/End jump, RTL mirrored; the picked cell's ring is a `::after` border
  outside it, so it reads on every hue and survives the global focus neutralisation;
- Default is a `--surface-2` tile with a cross; `sm` is the 24px `--fld-hit` target, `md` the folder
  menu's 26px; press is a scale, removed under both reduced-motion channels; the value is a token
  name from `SWATCHES` or `null`;
- Decision #701: the row fills its width, `repeat(auto-fill, minmax(1.75rem, 1fr))`, and claims that
  width itself (`inline-size: 100%`, stretched) so a host that sizes it to its content, such as the
  rule editor's `align-items: flex-start` field, cannot collapse it to one column;
- the arrows step by the rendered column count, while `--menu` keeps six fixed columns for a host
  with no definite width; `allowCustom` ends the row in a **Custom colour** cell that shows the
  `palette` icon, or the picked colour once there is one.
- It opens a Popover with an inline `ColorPicker`, an "Aa" sample in the ink a block of that colour
  takes (white, or a deep tone of its hue) and that ink's ratio, Cancel and **Use colour**; the
  value is then a lower-case `#rrggbb`.
- The Event modal, the inspector and the availability rule editor offer it; the right-click colour
  row does not.

### `WeekdayRail`

- Decision #379: the seven weekdays as `--fld-h-*` circular letter toggles — `M T W T F S S`, `Intl`
  narrow names in the caller's `locale`, each a native `<button aria-pressed>` named by its full
  weekday inside a caller-named `role="group"`;
- ordered from `weekStartsOn` while the value stays weekday NUMBERS (0 = Sunday, the
  `availability_rules.weekday` numbering), so a Sunday-first rail and a Monday-first one write the
  same thing; one roving tab stop, arrows (direction-aware), Home/End;
- resting a solid `--surface-2` disc under `--text-secondary`, selected solid `--primary` under
  `--on-primary`, borderless in both so a press never shifts the row; the brand fill has no
  luminance headroom, so its hover leaves it alone;
- press is `scale(var(--btn-press-scale-icon))`, removed under both reduced-motion channels;
  `min`/`max` refuse a toggle rather than correcting it; a press dragged across the rail sweeps a
  run of days from the first to the one under the pointer, selecting, or clearing when the first was
  selected, shrinking as it moves back and stopping at `min`/`max` (Decision #403,
  `core/weekday-rail.ts` `sweptSelection`), with a press that never leaves its day an ordinary
  toggle and the keyboard unchanged;
- `touch-action: pan-y`; `weekdayOrder(weekStartsOn)` exported.

### `Select`

- Alias Dropdown — with `optionTemplate`/`valueTemplate` for rows that carry an identity rather than
  a word: a person's face, a workspace mark, rendered in both the panel and the trigger while
  `Option.label` stays the name typeahead matches.
- Opens CENTRED on the current value and keeps the active row in view through
  Arrow/Home/End/typeahead, so a long list never asks the reader to hunt for the value they already
  chose;
- the centring runs before paint, because a deferred one visibly paints the wrong end of the list
  and snaps. The panel caps itself at `min(--fld-panel-maxh, --float-available-h)` and scrolls
  internally, so a list longer than the space below the trigger loses its scrollbar rather than its
  last rows.
- **`panelWidth`** (Decision #156) — `trigger` (default: the trigger's width, never under
  `--fld-panel-minw`) · `auto` (as wide as the widest row, never narrower than the trigger, capped
  at the viewport less the collision inset; the positioner measures the rendered box, so a wide
  panel slides back on screen) · any CSS length — and **`panelClass`**, the one hook for styling the
  portalled panel.
- An option may carry **`description`**, drawn as a second, meta-register line and searched by the
  filter (typeahead still matches the label), and an **`icon`** (an `IconName`), drawn before the
  label in the row and, for the chosen option, in the trigger (Decision #779): the option row that
  Visibility and Timeline share, never a hyphenated gloss in the label. In a row with an icon the
  description is a sentence, so it wraps under the title rather than being cut off. The trigger button paints no focus indicator of its
  own — not on focus and not while the arrows walk the open list, focus staying on it under
  `aria-activedescendant` — so the `.ui-field` wrapper's `--fld-focus-bd` border and
  `--fld-focus-glow` are the one indicator, inside a portal too (Decision #415);
- `MultiSelect`'s trigger follows the same rule.

### `TreeSelect`

- A field over a tree of options, for one choice, several, or a branch with everything in it
  (Decision #798). Its one use is a stage's Accepted deliverables, over more than 650 rows.
- **`checkbox` mode stores the shortest answer**: a branch whose children are all ticked is stored as
  the branch, a partly ticked one shows as mixed, and a key the tree does not know is kept. A node
  marked `group` is a heading and is never stored.
- Branches start closed each time the panel opens. The chevron opens one; the row itself ticks it.
- **`filter`** keeps focus in a search box at the top of the panel, over every label and `detail`.
  Results open the branches they sit in, and Enter picks the best match, never the branch around it.
- **`createOption`** offers the search as a new value, or says why it cannot be one.
- **Only the rows in view are drawn** (`useVirtualScroll`), so `aria-level`, `aria-setsize` and
  `aria-posinset` carry the shape of the tree. The panel takes its height from the whole tree, capped
  at `--fld-panel-maxh`, so it keeps its size as branches open.
- Arrows, Home, End and Page keys move, Right and Left open and close, Escape closes and returns focus,
  Tab closes and moves on.

### `CurrencySelect`

- Decision #156 — THE currency picker: a `Select` whose trigger and every option draw the same
  `CurrencyLabel`, fed any `CurrencyChoice[]` such as `DISPLAY_CURRENCIES`;
- `panelWidth` defaults to `auto`, the filter turns on past eight currencies and searches code, name
  and country; used by Settings → Language & region, the checkout band, the project budget, the
  paid-call fee, the console Finance tile.
- `showClear` (Decision #722) offers the `Select`'s clear, setting the value to `""` ("All
  currencies" there). `Select`/`CurrencySelect` have no `variant` prop: a borderless trigger is
  asked for with `class="ui-field--bare"` (as `MemberToolbar` does), and the checkout band does
  exactly that, with `panelClass="cko-cur__panel"` giving a solid `--surface-2` panel with
  `--on-surface` ink.

### `EntityCombobox`

- Decision #694 — a searchable directory field composed over AutoComplete, never a second listbox:
  an injected `search(q, signal)` that aborts the previous call, `freeText` so the field always
  keeps what was typed, 180 ms debounce with two skeleton rows.
- Each suggestion is a 24px `Avatar` square logo tile — the image, else a `fallbackIcon` (`building`
  · `graduation-cap` · `award`) — then the name and a `--text-xs` middot meta line (country ·
  industry · issuer), never a pill;
- `textOnly` drops the tile for word lists. While the typed text matches no option exactly, a last
  row offers `Use “…”` with a plus mark and the meta "Not listed — kept as you typed it".
- `onTextChange` reports typing (the consumer clears its match id), `onPick` the chosen
  `EntityOption`; `openOnFocus` lists a short directory before a keystroke. A long name and meta are
  cut to one line at rest;
- the active row (hovered or reached by keyboard) wraps them in full, and under `(hover: none)`
  every row wraps, so near-identical names ("App Development with Swift …") are told apart before
  the pick (Decision #695).
- Owns only the row layout, `entity-combobox.css`.

### `AutoComplete`

- The WAI-ARIA editable combobox: `sections` render labelled `role="group"` blocks that Up/Down
  cross as one list; `loading` draws skeleton rows (after any rows already shown) and sets
  `aria-busy`;
- a `removable` section — or a per-row predicate — lets Delete or the row's hover/active-only remove
  control forget a row, announced through `aria-describedby`; `onSelect` replaces the commit (return
  `true` to keep the panel open for an in-panel action such as Retry);
- `freeText` binds the value to the typed text and Escape on a closed panel clears it; `openOnFocus` +
  `onOpen`; `emptyMessage={null}` keeps an empty panel shut; Home/End stay with the caret,
  Alt+Down/Alt+Up open/close, Enter with no active row closes and lets the form submit;
- a polite status line announces loading and the row count. `bare` + `inputClass` + `anchorRef`
  render the wrapper and control as `display: contents`, so the input sits directly in a host's own
  search pill and the panel aligns to the whole pill — the app's `SearchSuggest` typeahead uses this
  in the shell `NavSearchBar`, the hero `SearchBar` and the results `ResultsHeader`;
- a section's `action` (`{ item, icon }`) draws a small circular ghost icon option on the label line
  — still an option, reached last in its section by the arrow keys and named by `item.label` — which
  `SearchSuggest` uses for "Clear recent searches";
- the panel is glass, the megamenu's veil on a `::before` underlay with the rows scrolling in
  `__scroll`, Decision #356.

### `Slider`

- `allowCross` lets a range's two handles pass THROUGH each other — each keeps its DOM identity
  across the crossing so pointer capture and focus stay on the handle the reader is holding, and
  only its spoken role, "minimum"/"maximum", follows the value;
- a focus-gated wheel steps the focused handle, focus being the gate because the event reaches the
  track merely by the pointer resting over it, while Ctrl/Cmd + wheel needs only hover — the
  `NumberInput` two-gate rule;
- pressing the bare track jumps the nearest handle there AND keeps dragging it until release, so
  click-then-drag is one gesture — Decision #159.

### `RangeSlider`

Alias `DualSlider` — the dual-thumb track over two adorned `NumberInput` boxes, one value set two
ways and re-sorted whichever way it was changed, so typing a minimum above the maximum swaps the
pair rather than refusing the entry; tab order is lower handle → upper handle → minimum box →
maximum box, and the boxes are always the ORDERED pair.

### `StarRatingInput`

- A half-precision star rating modelled as ONE `role="slider"` rather than a radiogroup — a value
  that steps by halves is a number on a scale, not one of five choices — with Arrow ±precision,
  PageUp/Down ±1, Home/End, pointer-position half previews in either writing direction, and
  click-again-to-clear;
- every star is the registry `star` glyph twice, an outline under a width-clipped filled copy, so
  the two cannot drift geometrically; the fill is `--ui-star-fill`, defaulting to the amber
  `--warning` ramp and re-tonable by the host, the rest state the neutral `--outline`;
- on a phone the stars sit on a 44px pitch, each drawn at 1.75rem; a read-only row does not change.

### `MilestoneSlider`

A discrete, NON-LINEAR track of named stops equally spaced whatever their values —
`Same day · 1–3 days · 1 week · 1 month` — composed over `Slider` so keyboard, wheel and capture are
inherited; ticks beneath, the selected stop's label riding the handle, and `aria-valuetext` speaking
the LABEL, never the index.

### `ZoomSlider`

- THE zoom control, Decision #223 — `zoom-out` / `zoom-in` lens buttons as ghost circles that step
  once on a press and repeat while held (`useHoldRepeat`, Ctrl/Cmd at press = a fine step), a muted
  rail with NO progress fill and a neutral handle, optional segment markers (`segments={0}` for
  none) and centre marker (`center={null}`), or several transition markers through `marks` for a
  track cut into more than two zones (Decision #326), Ctrl/Cmd + wheel steps on hover;
- `onStep` keeps a non-linear surface's own step maths and `onValueChange(v, source)` tells a
  `"drag"` from a `"step"` so a host can ease steps; used by every view rig, the timeline rig, the
  crop stage and the inspector's image zoom.

### `SplitBar`

- The proportional basis-point split — one rail of segments, solid ramp tones cycled from a supplied
  list of categorical tone TOKEN NAMES (default the six `--split-bar-tone-*` declared in
  `split-bar.css`), and a `role="slider"` handle between each pair of neighbours.
- Handle `i` trades integer basis points between segments `i` and `i + 1` ONLY, so the whole is
  exactly 10 000 bp by construction; a `held` segment locks both its handles and is never changed by
  a neighbour; each segment's `min` (default 0) is a floor.
- **Stacked handles** (Decision #796). Segments at 0% leave their handles on one point, where the one
  on top may be the one with nowhere to go. A press therefore takes the whole stack under the
  pointer, and the direction of the drag picks the handle: left the leftmost that can move that way,
  right the rightmost. Dragging back past the start hands over to the other end, and focus follows the
  handle that moves. The press starts from the nearest handle that can move at all, and those are
  drawn above the ones that cannot. The keyboard still drives one handle at a time.
- A drag keeps the distance between the pointer and the handle it took, so pressing the edge of the
  44px touch area moves nothing by itself.
- Pointer 1 bp; arrows 1% (Shift 0.1%); PageUp/PageDown 10%; Home/End to the handle's reachable
  ends; horizontal arrows invert under RTL. Each handle speaks the LEFT neighbour's share as
  `aria-valuemin/max/now` in percent with two decimals, `aria-valuetext` "<left> 42.50% · <right>
  17.50%" and an `aria-label` naming both neighbours.
- Controlled — `value` + `onValueChange(next, "drag" | "key")` per frame, `onCommit(next)` once on
  pointer release or key release, so a console marks itself dirty and never saves per frame; pointer
  capture, and Escape mid-drag restores the drag-start split.
- Widths ride `--split-bar-seg` through the `styleVars` seam as ProgressBar's does and are NEVER
  transitioned (a share must not be shown mid-animation); no segment gets a minimum visual width.
- Press is `scale(var(--btn-press-scale-icon))` on the handle (centred by margins so `transform` is
  the press alone), removed under both reduced-motion channels; below `--bp-md` or on a coarse
  pointer the hit area grows to 44px without changing the track's visual height.
- The legend is a `MetaLine` of tabular percentages — no chips; `legend={false}` leaves it to a
  consumer that draws its own (the team Payouts module's legend carries each member's hold toggle,
  Teams C4).
- Every number lives in the pure, exported `fields/core/split-bar-model.ts`, whose outputs assert
  the 10 000 invariant; an unbalanced input (server drift) locks every handle rather than
  compounding it.

### `DatePicker`

- `variant` — Decision #379 — sets the popup trigger's own `.ui-field` surface, so `variant="bare"`
  reaches the box it describes; a `class` lands on the wrapper and never could;
- a click anywhere on the field opens the calendar and puts focus in it — the first empty segment,
  else the first — while the icon toggles; the segments' separators follow `dateFormat` unless a
  `delimiter` of `/`, `.` or `-` overrides them;
- while open, Ctrl/Cmd + Left/Right steps a month, Ctrl/Cmd + Up/Down a year and Ctrl/Cmd + Shift +
  Up/Down five, from either the segments or the grid, the focused day travelling with the view so
  the grid keeps focus;
- over the panel a wheel notch steps one month and Ctrl/Cmd + wheel one year on a non-passive
  listener — scrolling DOWN steps forward and up steps back, the direction the `/calendar` Month
  view and any scrolled page travel (Decision #415; it was wheel-up-increments, as on `NumberInput`)
  — with a stream latched to ONE step until it pauses (50ms) or reverses, so a trackpad flick and
  its momentum are one step and a notch is exactly one;
- `wheelNavigation` defaults on in popup mode and off inline, and `DateTimePicker` opts its inline
  calendar in; a step that leaves no selectable day in view is refused as the chevrons are;
- Escape commits nothing, returns the view to the committed or typed date, and hands focus back to
  the field; the segments are spinbuttons and carry no popup state, since ARIA 1.2 allows neither
  `aria-haspopup` nor `aria-expanded` on one: the calendar button holds all three popup attributes,
  and the first segment names the panel by `aria-controls` only while it is open, since a closed
  panel is not in the DOM (WP4, `fields/core/date-segmented-aria.test.ts`);
- the rules live in the pure `fields/core/calendar-nav.ts`. Enter on the segmented field opens the
  calendar only while the date is INCOMPLETE — a complete date is a finished answer, so Enter is
  left to the surrounding form's implicit submission or a wizard's next-field rule, and Space opens
  the calendar at any time;
- Up/Down step the focused segment — the day and the month wrap (the day inside the month the others
  name; a month or year step clamps the 31st), the year stays inside `minDate`/`maxDate`'s years
  (its `aria-valuemin/max` too), an empty segment steps from the month in view, and a step that
  lands on the committed value fires no `onValueChange` (the pure `fields/core/date-segments.ts`,
  Decision #415);
- while the reader is in the field the active segment is drawn at `--on-surface` and `--fw-semibold`
  and its neighbours and the separators at `--text-secondary` — no box, tint, ring, caret or
  selection wash, and at rest the value reads in the field's ink — on boxes sized from a registered
  `--dp-seg-ch` (`@property`: one regular-weight digit, resolved on the row), so the semibold
  segment never widens, with day and month reserving 3.5 digits so a semibold `MM` placeholder fits;
- the month grid speaks the mini-month's visual language — one-letter weekday strip, seam-separated
  square 2.25rem cells (on a phone too), the week band on the ROW as one continuous pill (today's week at
  rest, any week on hover), today the single solid `--primary`/`--on-primary` mark with no ring, and
  the selected day and range opaque `--tint-heavy`/`--tint-strong` mixes against `--surface` so they
  never compound with the band or read as today — copied rather than imported, because
  `calendar.css` ships only through the Calendar island;
- its month/year controls are the package's own `Select`, the year one windowed over a `yearSpan`
  that defaults to ±100 years and opens scrolled to the current selection.

### `TimeTumbler`

- A drum-roll time picker — two reels, and under `hour12` an AM/PM switch beside them, drawn as a
  combination lock: pointer/touch drag with a release flick, wheel/trackpad, ▲/▼ controls that point
  at their target (the reel ascends downward, so ▲ brings the smaller neighbour above the centre
  into it and ▼ the larger one below, the way scrolling down turns it forward; each is named by what
  it does, "Decrease hours" ⁄ "Previous year" on ▲; owner direction, 2026-12-06), keyboard (Up/Down
  — Up still increases, the spinbutton convention — PageUp/PageDown a quarter turn, Home/End) and
  DIRECT numeric entry, because the centre cell IS the `role="spinbutton"` rather than a display
  with a hidden input beside it.
- One reel is `TumblerColumn` (`fields/components/`), shared with `MonthPicker`'s year: `wrap`
  (default on) lets a time reel turn past its ends while a year reel stops at them with that end's
  control disabled, and `width` (default 2) sets how many typed digits resolve a cell, so a year
  waits for all four.
- The selected cell is placed by LAYOUT and every gesture commits a whole number of cells
  synchronously — the reel’s transform carries only the sub-cell remainder — so the drum lands on
  the value the gesture asked for in a background tab, where rAF and every transition are frozen.
- `minMinutes`/`maxMinutes` narrow the REELS rather than rejecting a value afterwards, and a bound
  that misses the `minuteStep` grid is offered anyway, or a coarse step would make the earliest
  legal time unreachable;
- the faded neighbours are `aria-hidden` affordances, never content. The selected value sits in a
  solid `--primary` band under `--on-primary` ink, the mode-invariant filled pair (≥ 4.5:1 in all
  four mode/contrast states), inset `--space-1` so the viewport's `:focus-within` contour never
  fuses with it;
- a three-cell lens copy of the reel, clipped to the band and turned by the same `--tmb-drag`, keeps
  a glyph light exactly where it crosses the band mid-drag. Disabled steps the band to `--surface`
  under the disabled ink, read-only keeps it whole, forced colours take `Highlight`/`HighlightText`,
  and `MonthPicker`'s year reel shares it.
- Under `hour12` the hour reel is the whole day in 24-hour order (12, 01 … 11, 12, 01 … 11;
  `hourReel`), so stepping, scrolling, dragging or flicking across 11 ↔ 12 flips AM ↔ PM on the reel
  alone;
- PageUp/PageDown are six hours and Home/End the first and last offered hours. AM/PM is a two-option
  segmented switch stacked to the drum's height beside the minutes (`role="radiogroup"` of two
  `role="radio"` buttons, roving tab stop, every arrow moves to and selects the other half, Home/End
  to AM/PM, press feedback a `transform: scale()` removed under both reduced-motion channels);
- a half with no legal hour under `minMinutes`/`maxMinutes` is disabled, and a press keeps the
  clock-face hour and moves it into that half (`hourInHalf`). A typed hour resolves inside the half
  on the switch (`resolveTypedHour`: `3` at 5 PM is 3 PM, `12` is noon in the PM half; the other
  half only when the current one does not offer that number), and the hours spinbutton's
  `aria-valuetext` carries the half ("5 PM").
- `TumblerColumn` takes an optional `valueText` (`aria-valuetext` override) and `resolveEntry`
  (typed-entry resolver override); Decision #711.

### `DateTimePicker`

- ONE popover composing the inline `DatePicker` and the `TimeTumbler`, returning a single `Date`
  that carries both. `min`/`max` constrain the TIME on the boundary day and not merely the date, so
  a legal day can never be left holding an illegal hour;
- `defaultOpen` and `onClose` serve an in-place edit, where `onValueChange` fires on every tumbler
  cell and the close is the commit; the composed calendar keeps its grid and loses its card, since a
  bordered card inside a panel is a box in a box (§B.4).

### `MonthPicker`

- A month and a year, no day; Decision #692. The trigger is a typed `.ui-field` entry
  (`role="combobox"`) with a calendar glyph; it reads "Mar 2019", "March 2019", "2019 Mar",
  "03/2019", "2019-03" and a year alone, refuses a two-digit year rather than guessing its century,
  previews as it is typed and commits on Enter or blur.
- The popover sets the twelve months as a 3 × 4 grid (a roving tab stop: arrows by one and by a row,
  Home/End to January/December) beside a year reel that is the `TimeTumbler`'s own column, so a year
  turns the way a time does;
- picking a month commits and closes, and turning the year moves a held value's year and keeps its
  month. The value is `"YYYY-MM"`, or `"YYYY"` for a year whose month is not known;
- `min`/`max` take either form, a bare year widening to its first or last month, and they disable
  the months and stop the reel rather than rejecting a value afterwards; ArrowDown on the entry
  opens the panel on the value's year with the month focused;
- Escape closes the panel and nothing else. The rules live in the pure `fields/core/month-value.ts`.

### `ColorPicker`

`variant`: `square`, a saturation/brightness area over a hue rail, or `wheel`, a hue/saturation disc
over a brightness rail, Decision #395.

### `FileUpload`

`aria-describedby` reaches the drop zone, or the basic picker, so visible limits are heard as well
as seen — Decision #276.

### `FormControl`

- `--space-2` from the label row to the control; the reserved hint row keeps a `--space-1` margin,
  its line box making the visible gap ≈ `--space-2` — Decision #346;
- its render child also receives `labelId`, the visible label's id, for a control `<label for>`
  cannot name — a `role="radiogroup"`, a listbox — Decision #276; `hint` renders behind a
  **HintPopover** "?" beside the label by default — `hintMode="inline"` keeps it a visible line —
  and `note` is live text such as a counter that always shows in the reserved row;
- the wiring is the pure, unit-tested `formControlRows`, Decision #305; optional `labelAside` puts
  meta text — an "Optional" `MetaLine` — at the far end of the label row, outside the `<label>`,
  Decision #664;
- optional `help` is rich content for the "?" panel in place of the plain `hint` — paragraphs and a
  help-centre link. The `hint` stays the control's accessible description, Decision #788.

### `FieldLegend`

The one-line explanation an asterisk needs.

### status marks

AlertMark/CheckMark/GateMark/BusyMark + `FieldMark`/`statusMark` — the §A.5 icon channel rendered
into every `.ui-field__mark` slot.

### `SelectionCheck`

The circular selected-state mark — a hollow `--outline` ring, a solid `--primary` disc with an
`--on-primary` tick when `checked`; `md` 20px for a tile corner, `sm` 16px for a list row;
decorative, so the wrapping control owns `role="checkbox"` + `aria-checked` or `aria-pressed` — the
catalogue card select and lane facet rows, Decision #220.

### `MoneyInput`

- Decision #217 / catalogue §4.5 — `value` / `onValueChange` in integer MINOR units, `currency`,
  `min`, `max`, `locale`; `inputmode="decimal"`; what is typed is read with the locale's own group
  and decimal separators by string arithmetic, never `major × 100`, clamped and re-grouped on blur
  through `Intl.NumberFormat` by the locale's OWN grouping rule (the `Intl` default, never forced
  `useGrouping: true`), so the box prints exactly the digits a `MoneyView` of the same amount prints
  in that locale — pt-PT's "1000,00", not "1 000,00" (Teams C4 visual);
- the currency mark sits on its locale's side as an adornment the input names in `aria-describedby`,
  the figure against it (a trailing mark, "12,00 €", aligns the figure to the end);
- it carries `NumberInput`'s gesture rig through that control's own hooks and CSS (`ui-number-input`
  mixed into its root, the mark as `ui-number-input__lead`), Decision #745 — the mark slides the
  amount on the same accelerated curve at `MONEY_FIELD`'s 3px per step, the `−` `+` pair in the
  trailing slot steps and ramps on hold, ArrowUp/ArrowDown step, a focus-gated wheel steps (Ctrl/Cmd +
  wheel on hover), a step is one whole currency unit (`step`, in minor units) and Ctrl/Cmd one minor
  unit, and the input is a `spinbutton` whose `aria-valuetext` names the currency; empty, it shows
  zero in the currency's own digits ("0.00", "0") unless the host passes another figure — Decision
  #776;
- `core/money-input.ts` round-trips en-GB / de-DE / ja-JP; its consumers are a business's Spend
  module (`/businesses/:h/spend` — the approval threshold, and each member's spending limit and
  per-purchase cap, Decision #246), its Billing module (`/businesses/:h/billing` — the balance
  floor, Decision #247) and the team Payouts module's Preview amount (Teams C4), whose ledger passes
  the same `displayLocale` to the box and to every figure's `MoneyView` (the server's minor units
  through the `minor` + `currency` shorthand), so the amount typed and its total read in one number
  format;
- the app's other money fields, the catalogue editor included, are `NumberInput` in `currency` mode
  with the shared `MONEY_FIELD` preset and `moneyDigits(currency)` from
  `apps/web/utils/money-field.ts`.

### `NumberStepper`

− / + around a typed `role="spinbutton"` with `aria-valuenow/min/max/text`; ↑/↓ step,
PageUp/PageDown big-step, Home/End go to the bounds, every value snapped to the step grid from `min`
and clamped (`core/number-stepper.ts`); the buttons are pointer affordances outside the tab order.
`placeholder` defaults to `"0"` and takes only another figure — Decision #776.

### `DurationPicker`

- No surface uses it since Decision #525 put the catalogue's session length on a `Slider` beside a
  minutes `NumberInput`; it retires with `NumberStepper`'s last user, the calendar's recurrence
  interval;
- a `SelectButton` of 15/30/45/60/90-minute presets plus "Custom", which reveals a `NumberStepper`
  over 5–600 in fives; a non-preset value reads back on Custom; the root is a size container, and
  below 30rem the presets wrap into a three-across track instead of overflowing a phone column.

### `TagCombobox`

- ARIA 1.2 combobox — `aria-expanded` / `aria-controls` / `aria-activedescendant` over a
  body-portalled listbox of suggestions from an injected `suggest(q): Promise<string[]>`;
- Enter or comma commits, Backspace on an empty query removes the last tag, Escape closes then
  clears; case-insensitive de-duplication, `max` (default 10) and `maxLength` (40); the "7 of 10"
  count is inline `--text-secondary` meta, not a chip;
- keys are the pure `reduceTagCombo`; optional `labelFor(tag)` reads a stored key as words in its
  tokens, suggestions, remove labels and announcements — the reducer's `labelOf` — and optional
  `createLabel(q)` renders the suggestion equal to the typed query as the free-text row, "Add “q”"
  (Decision #663);
- `tokens={false}` leaves the field for typing only, for a caller that lists the chosen tags itself,
  and `onQueryChange(q)` reports every query change (Decision #664).

### `EmojiPicker`

- (a non-modal `role="dialog"` Popover named "Emoji picker" over a host-owned trigger —
  `aria-haspopup="dialog"` / `aria-expanded` / `aria-controls` — holding a search field, a
  `role="toolbar"` category bar of nine icon-only ghost buttons with a roving tabindex, an ARIA grid
  of native ghost emoji buttons with a 2D roving tabindex under sticky section titles, and a preview
  line; search is lexical + prefix + one-to-two-edit fuzzy + feeling-word synonyms over CLDR labels,
  tags, GitHub shortcodes and emoticons (`searchEmoji`, whole-query shortcode/label/emoticon hits
  outrank any per-word sum); a category press scrolls to its section while browsing (`aria-current`,
  scroll-spied) and toggles a results filter while searching (`aria-pressed`); keys: Enter/ArrowDown
  search → grid, arrows move (Up from the first row returns to search), Enter/Space insert, a
  printable key or Backspace returns to search and edits it, Backspace on an empty search or Escape
  closes via `onReturnFocus`; picking never closes; focus starts in the search on `(pointer: fine)`
  and on the panel itself on touch; the `emojibase-data` JSON is fetched on first open from
  `/vendor/emojibase-data/{version}/` (`emoji-vendor.ts`, served by `vendorAssets()`), never
  bundled, emoji newer than Unicode 15 dropped; off-screen sections skip layout via
  `content-visibility: auto` instead of windowing; the host owns the caret — the chat composer's
  `ComposerEmojiAction` adds ⌘E / Ctrl+E). Eight emoji a row, six on a phone so each is 44px
  (`EMOJI_COLUMNS_PHONE`); the nine categories share the row's width there and are 44px tall.
- All geometry and every state read the `--fld-*` contract (§A.7). Screen sharing mode (§B.14 A): a
  `NumberInput` that is `sensitive` (default: every `currency` field) keeps the fixed mask run in
  its box while the mode is on — each edit lands on the draft through `beforeinput`, so neither the
  digits nor their count reach the screen, never `type="password"` — drops `aria-valuenow` for
  "Amount hidden while screen sharing", submits its `name` through a hidden input, and carries a
  press-and-hold **Show** (`Button` text, icon `eye`) that reveals the value only while a pointer or
  Space/Enter holds it.
- **MoneyInput** (always money) and a `currency` **NumberInput** take the same treatment through the
  shared `useHoldToReveal`.

## Field validation statuses — two-tier creation gate

Beyond the generic `invalid`/`success`/ `warning` `FieldStatus`es, `fields` (and `editor`) expose
the platform's "quick to onboard, slow to set up" gate as two explicit severities: **`required`
(RED)** — needed _now_ to create the base record (e.g. a Project Name; drives the danger ramp +
`aria-invalid`), and **`gate` (AMBER)** — optional to draft but needed to _publish_ to Explore /
open for hiring (e.g. Description, Budget, Stage details; drives the warning ramp, soft-informative
so NOT `aria-invalid`). Both carry a faint tonal fill so an unmet gate reads at a glance in a dense
form.

## The field contract — one state language, one geometry

_§A.7 `--fld-*`._

Every control in `fields` resolves its size, surface and state from a single token layer on `:root`,
and every state declares the same four channels: **border · surface · ink · ring**, plus a **mark**.
Consequences a reviewer can check:

- **Geometry is shared, not coincidental.** A Select and an InputText at the same size are
  pixel-identical — 32/40/48px tall, 8/12/16px inline padding, 6/8/12px radius, 13/15/17px type.
  Controls that cannot compose `.ui-field` (Checkbox, Slider, Rating, ZoomSlider…) keep their own
  SHAPE but read the same state channels, so `disabled`/`readonly`/`invalid`/`gate`/`loading`
  reach all of them rather than only the input family.
- **One focus treatment.** `:focus-visible` (or `:has(:focus-visible)` on a composite), drawn with
  `--focus-ring-shadow` on every control including the custom ones — or left to the base rule, which
  draws the same ring as an `outline`. Never bare `:focus`, which fires on a mouse click.
  `--focus-ring-shadow-inset` is the only permitted variant, and only where an outset ring
  would be clipped by a segmented group's own overflow.
- **One disabled value.** `--fld-disabled-mix` fades INK and BORDER, never the box, and never with
  `pointer-events: none` — that silently cancels the `not-allowed` cursor it is paired with. It
  measures 4.5:1 or better; a state you cannot read is not a state.
- **Status never rides on hue.** Each validation state paints `--field-mark` and the control
  renders it into a `.ui-field__mark` slot that is zero-width at rest (§A.5).
- **A hit target floor.** `.ui-hit` grows any part smaller than `--fld-hit` (24px, WCAG 2.2 AA
  2.5.8; 44px on a phone, §A.7.3) via a transparent pseudo-element, so density survives the floor
  instead of trading against it. `.ui-hit-line` does the same for a line of text that wraps or ends in
  an ellipsis.
- **Panels are one object.** Every dropdown shares option-row height, padding, type, panel
  max-height, min-width, radius, border and surface — and renders through `BodyPortal` with a
  managed z-index, because a `position: fixed` layer that stays in the tree is re-based by the
  glass chrome (measured: 324px off).

## Which labelling model

`FormControl` is the default for every form field — it is the only one that wires `for` +
`aria-describedby` + required + error together, and it reserves the hint row's height so an
appearing error cannot shove the form down. **One scoped exception:** the checkout's Details step
(`/checkout/details`, its own `DetailsField` row) renders the note only when it has text, because
the reserved band under every control was the largest reason a one-sitting form scrolled at 900px —
owner direction, Decision #153; everywhere else the reservation stands. `IconField` adds an
affordance glyph inside an already-labelled control. `InputGroup` joins two controls that form ONE
value (amount+currency). `IftaLabel` suits dense data-entry tables where a stacked label costs a
row. `FloatLabel` suits marketing/auth surfaces only. Its `over` variant floats the label ABOVE the
control's box and so collides with the previous field's described-by text — never in a form carrying
hints or validation. Its `in` variant is the exception that makes the auth forms possible: the label
stays INSIDE the box (the control grows to the same two-line `--fld-*infield*` geometry `IftaLabel`
uses, so the value sits beneath the floated label), nothing leaves the control, and it composes with
`FormControl` — pass `FormControl` no `label`, wrap the control in `FloatLabel variant="in"` with
the threaded `id`, and the `for` association is the float label's while the hint/error wiring stays
`FormControl`'s. Do not mix models within one form. A form that marks any field `required` renders
`FieldLegend` once near its submit.

## Hints sit behind a "?"

_merge gate, owner directive, Decision #305._

On every form page and every form modal, a field's or section's explanation is a `HintPopover` "?"
beside its label or heading, never a paragraph under the control. The text stays in the DOM,
visually hidden, under the id the control's `aria-describedby` names, so it is still announced.
`FormControl` does this by default; a form with its own field markup uses the same pair (the
catalogue Edit's `FieldHead` / `ToggleHint`, the projects setup `Field`). **What stays a visible
line** (`hintMode="inline"`, `note`): a live counter; a warning (personal data in a field); a reason
a control is locked, disabled or empty ("part of Business Pro", "You have no other GBP wallet"); an
instruction the value must match (type CONFIRM); a computed figure ("Buyers see £50 – £200 a
ticket"); a status or a refusal (`role="status"`); and an empty state. Errors always replace the
row.

## Implementation status: fields

`fields` is now built to **PrimeNG feature-parity** (`packages/ui/fields/`): 31 controls plus the
adornment/label/group primitives and the `FormControl` wrapper, on the shared `.ui-field` token
geometry (`fields/styles/field.css`). Interactive controls live in `fields/islands/`, zero-JS
adornments + `Button` in `fields/components/`, the wrapper in `fields/wrappers/`; shared state /
positioning logic in `fields/hooks/` (`useControllable`, `useId`, `useDismiss`, `useFloating`,
`useListNavigation`) and shared vocabulary in `fields/types/`. Every bound control takes the
signal-first `Bindable<T>` value (raw value **or** `Signal<T>`) via `useControllable`. A read-only
binding — a `computed`, such as a `Dialog`'s `visible` derived from a page's open-panel signal — is
never assigned (`isWritableSignal`, `fields/core/signal-binding.ts`): the control reports the change
through its change callback and the owner moves the source (Decision #411; assigning it threw, so no
close path of the `/view` booking dialogs worked). All type-check, lint and format clean.

## A control overrides the field on two classes, never on load order

_Decision #692._

A production build ships `field.css` as a shared CSS chunk that loads AFTER a control's own sheet;
development serves them in import order, the other way round. So a one-class rule that changes a
property `.ui-field` or `.ui-field__input` also sets (the one-row `block-size`, `gap`,
`padding-inline`, `display`, `align-items`, the input's `flex`) wins in development and silently
loses in production. Every such override is written on the two-class element,
`.ui-field.ui-<control>` or `.ui-field__input.ui-<control>__input`, and only for the contested
properties, so a consumer's own two-class override of anything else still wins. Textarea,
MultiSelect, TagCombobox, Chips, AutoComplete, NumberStepper, LineListEditor's add field and
`InputText block` follow it.
Select, TreeSelect and CascadeSelect contest nothing, since their roots only repeat the field's own
values.

## Roster rename

_same-change, per §8 rule._

the original placeholder names were realigned to the PrimeNG vocabulary the product brief targets —
`TextInput → InputText`, `Switch → ToggleSwitch`, `Toggle → ToggleButton`,
`Autocomplete → AutoComplete`, and `RadioGroup` now ships alongside a single `RadioButton`.
PrimeNG-familiar aliases are exported where our canonical name differs (`Dropdown → Select`,
`InputSwitch → ToggleSwitch`). `Combobox` is covered by `Select`/`AutoComplete`; `FileUpload` now
ships. **`TimePicker` now ships too, as `TimeTumbler`** — the earlier note folded it into
`DatePicker`'s `showTime`, which was three native `<select>`s and therefore neither token-driven nor
touch-usable; `DatePicker.showTime` stays for callers that want a compact clock under a calendar,
and `DateTimePicker` is the composed control to reach for otherwise. `ButtonGroup`, `InputOTP`,
`Dropzone` (covered by `FileUpload`'s drag zone), and `Form` remain scaffolded for a later pass.
