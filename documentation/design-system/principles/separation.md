# The separation hierarchy

Spacing, tonal tint, type weight, one hairline, in that order. Also the solid surface ladder and where transparency is allowed.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## B.4 The Separation Hierarchy (STRICT)

> **Prohibition:** Do **not** wrap every section in a full four-sided border. Bordered boxes stacked
> uniformly are the exact "over-designed SaaS" look we reject. Full border contours are **reserved
> for interactive elements** (buttons, inputs, selectable cards, menu items) where they signal "you
> can act on this."

Separate content using this **ordered toolkit** — reach for the earliest tool that reads clearly:

1. **Asymmetric spacing first.** Group by whitespace. Uneven, intentional gaps (a large space above
   a section, tight space within it) carry hierarchy with zero ink. Use the spacing ramp, not
   borders.
2. **Alternating surface tints.** Distinguish adjacent regions with `--surface` vs `--surface-1/-2`
   tonal steps (Material surface-container tones), not lines. Elevation/tint = "different layer."
3. **Typographic weight & size.** A heavier, larger label _is_ the section boundary. Let type do
   structural work.
4. **Single-line razor-thin indicators.** When a divider is truly needed, use **one** hairline
   (`1px`, `--border-subtle`) — a `Divider`/`Separator`, never a full enclosure.
5. **Full border contour — interactive only.** A complete outline means "interactive": buttons,
   inputs, combobox triggers, selectable/hoverable cards, focus rings.

Reviewers reject any PR that boxes non-interactive content in a four-sided border where a tint step
or spacing would read. This rule is a merge gate (root `CLAUDE.md`).

### B.4.1 Asymmetric spacing is the first tool, and asymmetry is the point

Tier 1 says "spacing" and gets read as "add a gap." A **symmetric** gap does not group — equal air
above and below a heading attaches it to both neighbours equally, which is exactly the ambiguity a
border was being used to resolve. The canonical ratio is **`--space-7` (3rem) above a section
heading and `--space-3` (0.75rem) below it**: the heading is pulled hard toward the content it
labels and pushed away from the section it is not part of, so ownership is unambiguous with zero
ink. Within a section, rows sit at `--space-3`/`--space-4`; between sections, `--space-7`. If those
two numbers are within 2× of each other the spacing is not doing tier-1 work and a reviewer will ask
why a hairline appeared.

**Forms take the dense step of the same ratio** (Decision #346), above all inside a
`.ui-dialog__body` / `.ui-drawer__body`: `--space-2` from a label to its control (`FormControl`),
`--space-3` between related controls, and a section break `--space-6` above its header and
`--space-2` below it. Short related siblings — first / last name, city / postcode, start / end —
sit side by side on a two-column grid with a `--space-3` gap, never stacked full width. A chart
dashboard is the same rule at the loose end: regions `--space-7` apart, `--space-3` under each
header, and no rule between two charts. A board of tiles (`/wallet`, `/wallet/analytics`, Decision
#681) is the one variation: each region is a solid `--surface-1` tile on the sheet's `--surface`,
tiles `--space-5` apart, and the tonal step is the boundary's one device (§B.9.3) — still no rule.

### B.4.2 The surface ladder is SOLID — tier 2 has no alpha

A tonal step means an **opaque tone from the generated ramp** (§A.2), never a translucent wash over
whatever happens to be behind it. The canvas is `--bg`; an elevated region steps to `--surface-1`
and, if a third layer is genuinely warranted, `--surface-2`. Each is a real hex the theme engine
computed against its own background, which is what makes the step measurable and stable.

A semi-transparent fill — `rgba(255,255,255,0.04)`, `color-mix(… 6%, transparent)` used as a region
background — fails in three ways at once, and all three were found in the dark-theme audit that
motivated this rule. **It is unmeasurable**: its rendered value depends on the stack beneath it, so
the same declaration reads as two different tones in two places and neither can be checked against a
contrast floor. **It compounds**: two translucent layers nested produce a third tone nobody chose,
which is how "muddy" happens — the dark theme's mid-greys converge until three nested regions are
within ~1.1:1 of each other and the hierarchy the alpha was expressing disappears. **And it invites
an outline to rescue it**: once the fill stops reading, a border gets added to restore the boundary,
and the boundary is now spending two devices (§B.9.3) to do what one opaque step did for free.

`color-mix()` remains correct for **ink, marks and states** — a chip label mixed toward
`--on-surface`, a hover tint over a known parent, a disabled ink — because those composite against a
surface the rule itself named — except the selected / active state of a navigation rail, a
middle-nav row or a tag, which is a solid tonal step (below). It is wrong as the definition of a
**region's own background**.

**The active row is a tonal step too (owner directive, 2026-10-09, Decision #157).** A selected
item on a navigation rail, a row in a middle-nav list and a tag are region backgrounds in miniature,
and they are where the translucent brand wash keeps coming back — `rgba(primary, .15)`,
`color-mix(in srgb, var(--primary) 15%, transparent)`. On those three surfaces it is **prohibited**:
a teal wash over an unknown ground is unmeasurable for the same reasons as above, and it spends the
brand hue on a state the brand is not making a claim about. The active rail is solid:

```css
background: var(--surface-2);
color: var(--on-surface);
```

**No leading indicator (owner directive, 2026-10-26, Decision #330).** An active, current or
selected state on a button, a link or a navigation row — a rail square, a middle-nav row, a tree
node, a menu leaf, a table-of-contents entry, a section-nav link — draws **no left-side mark**: no
`border-left` / `border-inline-start`, no inset `box-shadow` edge, no `::before` / `::after` or child
element painted as a vertical bar, and no transparent `border-inline` reserved for one. The state is
carried by **fill and ink only**: the tonal step plus an ink change, and the active weight step where
the row has one. The 2px `border-inline-start` indicator this section used to permit is retired. An
underline under a HORIZONTAL tab strip is not a leading bar and stays (`TabStrip`). **The one
exception is the section nav of a form page or a modal** — `DockTabs` in its `rail` mode (the
`/projects/[projectId]` setup rail and the catalogue editor's, one component since Decision #776):
its scroll-spy keeps a 2px mark, a leading vertical rule revealed with `scaleY` while the nav is a
column and the strip's underline once it folds, with no fill (owner ruling, 2026-10-27, #330 (D)). Outside the rule, because none is the active state of a
control: a status or kind accent on a block (`Alert`, prose callouts, the money-flow legs, board card
tones, the legal diff marks), the workspace *acting* rule (an identity, not a destination — #330
flag (b)), and `DataTable`'s high-contrast selected-row edge (flag (c)). A rail square may hover and
activate at the same `--surface-2`; the active ink and weight carry the difference.

**Shipped on the solid step.** Every surface that carried the wash now renders `--surface-2` /
`--on-surface`, and since #330 none of them draws a leading indicator:

- **Package:** `TreeNav`'s active row (`.ui-treenav__row--active`) and
  `LaneIconButton`'s engaged state (`.ui-lane-iconbtn[data-on]`, a round icon control, so no
  indicator — its glyph takes a 16% `currentColor` fill instead), and a toggled-on `text` `Button`
  (`.ui-button--text[aria-pressed="true"]`, Teams L2 review). The `--accent` modifier
  (`.ui-lane-iconbtn--accent`) keeps its `--primary` glyph and moves only its hover to a
  `--surface-2` fill: the wash was banned, not the hue.
- **Rails and middle-nav rows:** the asset picker's sources and drives
  (`.apk-nav__source` / `__drive[aria-current]`), the settings rail (`.stg-rail__item`, formerly an
  opaque teal mix with `--surface`), inbox rows (`.inbox-row[data-active]`), the files hub rail
  (`.fh-rail__item`), the shared lane rows Catalogue and Files draw (`.ui-lane-row`, Decision #785), the
  project rail (`.proj-railbtn`), the file explorer tree (`.fx-tree__node`), the `/view` lane items and rail buttons (`.pf-laneitem` /
  `.pf-railbtn`) and the basket lane's rows and rail (`.bsk-lane__row` / `__railbtn`). The project
  lane's channel rows (`.proj-chan`) left this set for the `NavItem` row family below (#330).
- **The calendar rail** (`.cal-rail__item[data-active]`) keeps its solid `--surface-3` active and
  changes only its ink, from `--primary` to `--on-surface`.

**The `NavItem` row family (owner directive, 2026-10-26, Decision #330; settles the `NavItem` half of
#157 flag (k)).** The package `NavItem` (`.ui-nav-item` — the global `ShellSidebar` rail, the
Project Details lane's top tier (`ProjectNavSection`, §D.4), the workspace lane's hubs, the wallet's
page nav, the mobile menu) and the project lane's channel rows (`.proj-chan` — also the team lane's
Channels and Catalogue rows) are ONE row anatomy, sized from the channel row: `0.4rem 0.5rem`
padding, `0.8rem` type, a `0.9rem` glyph, a `--space-2` gap, `--radius-sm`. Label and glyph rest at
`--text-secondary`; hover is `--on-surface` at `--tint-soft`; active steps that tint up one tier to
`--tint`, sets the label at 600, and inks label and glyph **black in light and pure white in dark** —
`--on-surface` (the theme's own near-black ink, tone 10, deepening under high contrast) and
`--on-scrim` (the engine's tone 100), so neither is a literal. The brand teal is not spent on it:
an earlier draft of the same brief inked the light active `--primary` and was reversed. The ink is
one per-row token (`--ui-nav-item-active-ink` / `--proj-chan-active-ink`) declared on the row and
swapped under `:root[data-theme="dark"]`, the way `TabStrip` swaps `--ui-tabstrip-active-ink`. The
active fill is a translucent NEUTRAL over the lane's known solid surface — the "hover tint over a
known parent" this section allows, not the brand wash it bans — but it is still an exception to the
solid active-row rule above, logged as #330 flag (a). **The global site rail is the exception to
the ink and fill:** a `NavItem` inside `.ui-app-shell__sidebar` keeps the tier-3 solid `--primary`
fill with `--on-primary` label and glyph (§B.8.1 "major navigation active states"), in both modes, on
its own 40px rail geometry (Part D.1, #330 (E)). The workspace's collapsed rail
squares (`.wsp-rail__item`) take the family's tint pair, so a module reads the same folded and
unfolded. `BottomNav` keeps its solid tier-3 `--primary` fill, held as shipped.

**Still open from #157 flag (k):** an order between hover and active on the solid-step rails. On
`LaneIconButton` and the rails above the hover fill equals the active fill, and on `TreeNav` and the
asset picker the hover tint (`--on-surface` at `--tint-subtle`) is about as heavy as the active step,
so with the indicator retired only the active ink and weight (or the glyph fill) tell them apart. The
options are an active at `--surface-3` (as `.msg-conv` does) or a lighter hover; an active at
`--surface-3` would revise this section's `--surface-2` rule.

> **Merge gate.** A non-interactive region whose `background` is a translucent colour is not
> mergeable. Use `--bg` / `--surface-1` / `--surface-2`. Nor is an active navigation-rail item,
> middle-nav list row or tag whose fill is a translucent `--primary` wash — use `--surface-2` with
> `--on-surface` ink (the `NavItem` row family's `--tint` neutral step is the one logged exception).
> Nor is an active, current or selected state on a button, link or navigation row drawn with a
> left-side bar of any construction — fill and ink only (Decision #330) — save the section nav of a
> form page or a modal (`DockTabs` `rail`), which keeps its scroll-spy mark.

> **Retired — the `/wallet` sheet rim (Decision #123, retired by #327).** The dashboard sheet that
> slides over the wallet hero is one solid `--surface` from its rounded edge; it no longer carries a
> translucent veil band.

**Opaque status tints.** A region that takes a status hue as a quiet fill — a success banner's wash,
a warning row, a danger callout, a brand-tinted band — reads one of four tokens: `--success-tint`,
`--warning-tint`, `--danger-tint`, `--primary-tint`, each
`color-mix(in oklab, var(--<ramp>) var(--status-tint-mix), var(--surface-1))`. Mixed against the
solid `--surface-1`, **never `transparent`**, so the result is a measurable solid tone that does not
compound when nested; mixed in OKLab so the step is perceptually even across hues. The strength is
one knob per mode/contrast state (`packages/ui/styles/index.css`): light `--tint` (12%), dark
`--tint-strong` (20%, since a 12% wash on a near-black surface does not read as tinted), and both
high-contrast states one ramp step lower (`--tint-soft` light, `--tint` dark), which pulls the fill
toward the surface and widens the ink on it. `--on-surface` on every tint clears 4.5:1 in all four
states and never narrows under the high-contrast overlay — pinned in
`packages/ui/system/core/theme-engine.test.ts`, which reads the knob from the stylesheet.

### B.4.3 Functional transparency only — where `--glass-blur` is allowed

Glass is part of the identity (§D.1, §D.5) and it is expensive: `backdrop-filter` is the costliest
thing this app composites, it re-bases every `position: fixed` descendant (§B.10, the fixed-overlay
trap), and it is the tier-2 alpha problem with a filter attached. It is therefore **not a surface
treatment** — it is a signal that *content is passing underneath this element right now*, and it is
allowed only where that is literally true:

1. **Persistent viewport-pinned bars** — `.ui-shell-topbar`, the phone's `BottomNav`, the guest
   `SiteHeader` bar, the floating guest sub-header. Content scrolls beneath them.
2. **Floating mobile sheets and the scrim** — a sheet or modal layer that overlays a page still
   visible behind it.
3. **A chip or badge sitting directly on photography** — where the ground is an arbitrary image and
   no token can be checked against it (§B.7.7's mark exemption; media chips).

Everywhere else — panels, lanes, bands, cards, sections, list rows, tables, empty states — glass is
banned outright, and a lane or band that "wants" it wants a tonal step (§B.4.2). Where glass is used
the blur goes on a **`::before` underlay**, never on the element, so the element does not become a
containing block for the overlays it renders.

The signed-in shell's bars and phone sheets take their glass from tokens (`--glass-chrome-bg`,
`--glass-sheet-bg`, `--glass-filter`, `--glass-edge`, §D.3; Decision #804), so one block turns them all
solid wherever glass is unavailable or unwanted. A new piece of shell chrome reads the tokens; it never
writes its own mix or its own fallback.

> **Merge gate.** `backdrop-filter` outside those three cases is not mergeable. Inside them, it must
> sit on a pseudo-element underlay.

> **Scoped exception — the `/wallet` action pills (Decision #122).** The hero's glass pills
> (`.wlt-pill`) blur the painted gradient beneath them, which is none of the three cases. They ship
> at the product owner's direction, on a `::before` underlay, scoped to `.wlt-hero`; the exception
> does not extend to any other control or surface.
>
> **Extended by Decision #123 — retired by #327, the popovers glass again under #364:** the sheet's translucent rim and the wallet's three
> anchored popovers (scope switcher, More menu, currency list) are solid again: the package popover's
> opaque surface, rows hovering on `--surface-2`.
>
> **Extended by Decision #124, at the owner's direction and on the same terms:** the hero's corner
> tool (`.wlt-tool`), which takes the pills' glass exactly. Since Decision #681 it is the Settings
> button alone: the display currency moved into the scope selector's menu. #681 also retires #124's
> pinned range ruler (`.wlt-ruler`) and #331's `PeriodRuler` in the middle-nav footer band. Each card
> now reads its own window in its own header ("Hero variants and the board", below).
>
> **The currency tabs (Decision #435).** Under the overview's balance, an account that holds more than
> one currency wallet lists them as links (`.wlt-currencies`, `nav` "Currency wallets"): _All
> currencies_, then each code with its balance stated in its own currency (`MoneyView exact`), to the
> page's `?currency=` address. `aria-current` marks the one shown, and they press `scale()` only.
> Since #438 they take the one hero glass below, blur included.
>
> **One hero glass (Decision #438, at the owner's direction and on the same terms).** EVERY control
> on the hero shares ONE underlay rule: the action pills (`.wlt-pill`), the corner Settings button
> and the scope carousel's `‹` / `›` chevrons (`.wlt-tool`), the scope pill (`.wlt-scope`) and the
> currency tabs (`.wlt-currencies__item`). The control is `position: relative;
> isolation: isolate` and carries the edge and the ink; its `::before` (`inset: 0`, `z-index: -1`,
> `border-radius: inherit`) carries the fill and
> `backdrop-filter: blur(var(--glass-blur)) saturate(var(--glass-saturate))`. Never on the control
> itself, so no control becomes a containing block for the `BodyPortal` panels it opens. The fill is
> one custom property, `--wlt-glass-surface` (default `--wlt-glass-fill`; hover, open and current set
> it to `--wlt-glass-fill-hover`), so a state never restates the recipe. No hero control floats over
> the sheet any more: Decision #681 retired the pinned ruler, the one that did. The wallet still
> registers no header band (`.ui-middle-nav__header` is never mounted on `/wallet*`), so every hero
> control sits inside `.wlt-hero`. Since #681 the hero starts below the glass top bar and clips its
> gradient, canvas and weave to its own box (`overflow: clip`), reversing #123 (A) and #438's pull-up:
> a dark gradient seen through the bar's light-mode glass read as a stain behind the search field.
>
> **The static ground keeps the inks (FA D2, build-prompts/finance.md UI1).** The resting gradient is a
> complete picture in its own right, and the hero's text sits on it whenever the canvas is not
> running. Its three glows are laid over the charcoal base at token shares (`--wlt-hero-glow-mix` 55%,
> `--wlt-hero-bridge-mix` 40%, `--wlt-hero-shade-mix` 50%; Decision #680), and the glass inks are `--wlt-hero-ink-soft` 90% white, `--wlt-glass-fill` 12% and
> `--wlt-glass-fill-hover` 16%. Together they keep every hero ink — solid and soft, bare, on resting
> glass and on hovered glass — at ≥ 4.5:1 anywhere in the box the top row, the pills and the balance
> can take, on the full and the compact hero alike. `core/wallet-contrast.test.ts`
> models the gradient layer for layer, samples that box across the shipped hero sizes in light and
> dark, and fails if the `.wlt-hero` declaration drifts from the model.
>
> **High contrast (FA D1).** Under `data-contrast="high"`, and under `prefers-contrast: more` unless
> the reader chose `data-contrast="normal"` (the product's selector shape, `styles/index.css`), the
> hero drops every translucency: the soft ink is the solid white ink, every glass control an opaque
> tile of the hero's deep charcoal (`--wlt-hero-deep`; hover `--wlt-glass-solid`), its rim a
> near-white 72% mix toward that charcoal, at least 3:1 against the tile and the ground, and the glows
> are dimmed (35% · 40% · 45%) until white text keeps 7:1 on the ground (`core/wallet-contrast.test.ts`). The live
> aurora does not run (reason `high-contrast`, which outranks the `walletAurora` dev axis as reduced
> motion does; `forced-colors: active` counts too), so the ground is the static gradient. Under
> forced colours the browser drops the gradient itself, and the canvas and the glass underlays are
> removed with it.
>
> **No blur (FA D4).** Where `backdrop-filter` is unsupported, and under
> `prefers-reduced-transparency: reduce`, every hero glass control takes `--wlt-glass-solid` — the
> same 12% (hover 16%) of white laid over the deep charcoal instead of over the live backdrop, opaque.
> The controls read their fill through `--wlt-glass-surface`, so no state restates the swap.
>
> **Marks dim, words never (FA D9).** While figures reload, or while one meter segment is pointed at,
> only marks quiet, to `--wlt-mark-dim`: a ledger line's category disc, the meter's segments, the
> analytics bars and release pips. Every word and figure keeps its full ink, and `aria-busy` says the
> rest. The only other opacity on `/wallet` is the hero's own drawing: the live canvas's fade-in, the
> weave, and the swipe's slide while a finger carries it off. `core/wallet-contrast.test.ts` fails on
> any other opacity, on a `transparent` mix outside the licensed glass, glow, shadow and veil tokens,
> and on a reduced-motion rule without its identical `data-motion` twin.
>
> **Reserved funds: the one aurora hue off the hero (Decision #337, ruling E3 FA (l)).** At the
> owner's direction `--wlt-fund-reserved` keeps the old aurora's violet (`--wlt-fund-reserved-hue`,
> #8b5cf6) rather than a ramp role — the one violet Decision #680 left in place, because it is a mark
> on the sheet, never the hero's ground: it marks money set aside while a case is open, on the allocation meter
> (in a board tile, `--surface-1`) and its detail popover (`--surface`). Light and dark draw the
> violet itself (4.04:1 and 4.05:1 on the tile, 4.23:1 and 4.22:1 on the popover); high contrast steps
> it 85% toward `--on-surface` in OKLab, which widens it in either mode (5.84:1 light, 5.25:1 dark on
> the tile). It is a mark, never ink — the legend's words stay in text
> tokens — and it keeps ≥ 3:1 against `--surface` and `--surface-1` in all four states
> (`core/wallet-contrast.test.ts`). No other aurora colour, and no gradient, leaves the hero.
>
> **Hero variants and the board (Decision #681).** The hero has two sizes, each a least block size
> that already includes the sheet's `--wlt-sheet-overlap`. Both are fixed lengths, not shares of the
> viewport, so a tall window never pushes the charts out of view.
>
> - **Full hero** — `--wlt-hero-h`, overview only: the selector row, the balance, the currency tabs
>   and metrics, then the action pills.
> - **Compact hero** — `.wlt-hero--compact`, `--wlt-hero-h-compact`, on Transactions · Analytics ·
>   Invoices. The selector row, then one bar: the page title (the `h1`, in a compact register); an
>   inline `MetaLine` "Total balance £x" (`MoneyView`, so `ui-obscure` blurs it), plus "Held in …" when
>   the display currency differs from the vault's; and slim action pills (`.wlt-pill--slim`) at the
>   bar's end. The title side still swipes between wallets; a press on the pills never starts a swipe.
>
> **The selector.** `ScopeSwitcher` is the ONE selector for both axes:
> `[Avatar] Personal · 🇬🇧 GBP ▾`. Its `Popover` (portalled, on the overlay stack) lists "Wallets"
> (each a `?w=` link) and then "Display currency" (`CurrencyChoices`, the same store Settings →
> Language & region writes). The hero's top inline-end corner holds the Settings button alone.
>
> **The chart.** Every wallet cash-flow chart is the shared `CashFlowChart` (`@projective/ui/display`,
> Decision #680; its §C.1 entry), through the wallet's `WalletCashFlow` wrapper (`components/CashFlow.tsx`). Its own
> header carries:
>
> - the title, in the section-header register inside a tile;
> - In · Out · Net totals as `MoneyView` buttons that double as `aria-pressed` series toggles;
> - the one `7D · 1M · 3M · 1Y · All` `SelectButton`, each segment a link to its own address before
>   hydration;
> - a `headerAction` slot: "Analytics ›" on the overview, Download CSV and a tier-5 "Expand" on
>   Analytics (one `Dialog`, a bottom sheet on a phone; Decision #337, ruling E3 FA (h));
> - on Analytics, a `filter` slot — `All flows · Escrow only · Direct sales`, the `?source=` address
>   (ROUTING.md).
>
> The window lives on the card that reads it. No ruler, no footer band and no second legend.
>
> **The board.** Overview and Analytics lay their regions on one asymmetric board (`.wlt-board`,
> `wallet-board.css`), at most 72.5rem wide. A wide row (`1.65fr · 1fr`) leads with the chart, then
> an even row (`1fr · 1fr`) follows. Columns follow the board's own width (`@container`, two columns
> from 60rem), and a row's only tile spans both.
>
> Each region is a `.wlt-tile`: solid `--surface-1` on the sheet's `--surface`, at `--card-pad`,
> `--card-radius` and `--card-gap`, with no border (§B.9.3; under high contrast, where the ramp does
> not widen, the tile adds `--hairline-strong`). Inside a tile, the round marks, the `SelectButton`
> track and row hover step to `--surface-2`.
>
> - **Overview:** while a bank payout has failed and no later one has re-paid it, one
>   `InlineNotice` first (a required disclosure: the fact and a tier-5 **Payout details** link, for
>   whoever may withdraw; FBP SV8); the allocation meter on top; Cash flow + Upcoming & pending;
>   Recent transactions (View all →) + Payout & payment methods (Add method).
> - **Analytics:** a five-figure strip (In · Out · Net · Locked in escrow · Projected clearances);
>   Cash flow + By category; Release schedule + Top projects by allocation. The flows filter narrows
>   only what moved: the series, the totals, the categories and the project moves. Standing figures
>   (locked, projected, releases, allocations) stay whole.
> - **Transactions:** the ledger is a long list, so it is never tiled. Its own head carries the range
>   switch and Download.
> - **Invoices**, off a business vault: one centred empty state — a 36px `--surface-2` `receipt`
>   mark, one sentence, and one action. That action is "Switch to {business}", a menu of business
>   vaults when there are several, or "Create a business →" when there are none.
>
> **Live background under the glass (Decision #152).** The wallet hero may paint a procedural
> aurora (`HeroAurora`, `apps/web/features/wallet/core/aurora-*`) — the ONE live background in the
> product, and the rule for any future one: it is an `aria-hidden`, pointer-inert `<canvas>` at
> `z-index: -1` in a host that already has a complete static CSS background (the resting state and
> the no-JS picture); its colours are tokens resolved at runtime, never literals; it fades in on its
> first drawn frame through `opacity` only; it never mounts under either reduced-motion channel, high
> contrast or forced colours (above), Save-Data, `deviceMemory < 4` or `hardwareConcurrency ≤ 4`, and
> pauses while hidden or off-screen; every pixel's luminance is clamped (hue kept) to a ceiling solved
> from the host's own inks so text above it keeps ≥ 4.5:1 — every ink, solid and soft, bare and on
> resting and hovered glass, the same six pairs the static ground keeps (Decision #592: the cap is
> 0.0772 relative luminance with the default inks); and a watchdog (the p95 of the first 90 frames after
> the page settles > 22 ms, or rAF silent > 1 s) restores the static background for the rest of the
> page view. State is reflected on `data-aurora` / `data-aurora-reason`; the Dev Context Switcher's
> `walletAurora` axis forces either path.
>
> **Extended by Decision #131, at the owner's direction and on the same terms:** the chat's two
> floating bubbles — the composer's formatting bubble (`.msg-format`) and the touch reaction bubble
> (`.msg-reactbubble`), both `.msg-glass` — which float over the conversation so the words being
> acted on stay legible through them. A `--glass-veil-panel` veil of `--surface` on a `::before`
> underlay, an opaque `--surface` fallback, `--on-surface` ink. The highlight-mode context menu, the
> count pill and the mobile header bar are solid; the blur on the stepped-back messages is a
> `filter`, not glass.
>
> **Extended by Decision #356, at the owner's direction:** the `AutoComplete` suggestion panel
> (`.ui-autocomplete__panel`, so every search typeahead) and the search-scope menu that opens beside
> it (`ScopeSelect`'s `.ex-scope__menu`, with the panel's option-row metrics) take the guest megamenu's glass — a
> `--glass-veil-panel` veil of `--surface` on a `::before` underlay, `--glass-blur` +
> `--glass-saturate`, a `--hairline-color` rim, the megamenu's `--radius-xl` × 1.25 corners and
> `--elevation-high`, with the megamenu's solid
> fallbacks (no `backdrop-filter` support, reduced transparency, more / high contrast, forced
> colours). Both lists sit in a `--space-2` inset and their rows' corners are concentric with the
> panel's (`--radius-xl` × 1.25 less the inset and the rim), so no row's tint meets the curve.
> The rows scroll in an inner `__scroll` so the underlay never scrolls away, and every ink
> on the panel is `--on-surface` or `--on-surface-variant` — no `--text-secondary` on glass.
>
> **Extended by Decision #364, at the owner's direction ("Glass everywhere"): every dropdown, menu
> and anchored popover.** One surface, `.ui-menu-surface` in `@projective/ui/styles`, replaces the
> per-component ones: the megamenu's glass as above, except that the `--glass-veil-panel` veil is the
> panel's own background and only the blur rides the `::before` underlay (a panel that is its own
> scroller would carry a veil underlay away with its content; the blur thins past the first screen
> of such a scroll, the veil never does). It brings a 1px `--hairline-color` rim, `--menu-radius`
> (`--radius-xl` × 1.25), `--elevation-high`, a `--dur-medium` fade + `--space-2` rise
> (`--menu-enter-y` flips it for a panel opening upward; presence-driven panels — `Popover`,
> `HoverCard`, `ConfirmPopup`, the calendar and Gantt popovers — keep their own transitions at the
> same values), and the solid fallbacks. Inside it `--text-secondary` resolves to
> `--on-surface-variant` and field option rows take `--menu-item-radius` and `--menu-item-fs`. Rows
> are `.ui-menu-item` (with `__icon`, `--danger` / `[data-danger]`) and dividers
> `.ui-menu-separator`; every list sits `--menu-inset` in from the rim. Dialogs, drawers, sheets,
> toasts, tooltips, `DraggablePopover` and `CommandPalette` are not menus and stay solid. This
> retires #327's solid wallet popovers.
