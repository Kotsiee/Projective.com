# Design System — Projective (`@projective/ui`)

> **Status:** Master design specification and the authoritative contract for the `@projective/ui`
> component layer. **Authority:** extends — never contradicts — the "Visual Identity" section of
> [`../business/PRODUCT_SPEC.md`](../business/PRODUCT_SPEC.md) and the UI/styling directives of
> [`../architecture/SYSTEM_ARCHITECTURE.md`](../architecture/SYSTEM_ARCHITECTURE.md) §3. Where this
> file adds a token, engine, or component, it is additive; where it appears to restate a base value
> (e.g. `#288690`), the product spec remains the origin of that value. Governance:
> [`../../packages/ui/CLAUDE.md`](../../packages/ui/CLAUDE.md) and root
> [`CLAUDE.md`](../../CLAUDE.md).

## Design language: "Visually Interesting Professional Minimalist"

Projective should feel **human, approachable, and high-retention** — the warmth of Patreon's creator
surfaces — while borrowing structural rigor from **Apple HIG** (clarity, deference, depth),
**Material** (a real elevation/tonal model), and **Fluent** (light, materials, motion coherence). It
must look **unmistakably itself** and deliberately avoid the interchangeable "SaaS-AI-startup" look:
no wall-to-wall gradient-on-glass cards, no purple-blue hero blur, no equal-weight bordered boxes
stacked forever. The identity comes from **teal-anchored calm tech**, **asymmetric breathing
space**, **tonal surface layering instead of borders**, and **fluid, spring-based motion that never
bounces.**

> **Scoped exception — the `/wallet` hero (Decisions #122 / #123).** At the product owner's direction
> the wallet's balance hero is a luminous gradient — since Decision #680 a deep-charcoal ground lit
> from one corner by the brand teal, with a khatam weave masked into the lit corner. Its five stops
> (`--wlt-aurora-*`, `wallet-tokens.css`) are mixed from mode-invariant tokens (`--scrim`,
> `--on-scrim`, `--primary`, the decorative `--primary-mid`), so the hero is identical in both themes
> and carries no purple or indigo; #680 retired the owner's 2026-09-29 literal cyan · cobalt · violet
> hexes. Decision #123 ran
> it up behind the glass top bar; Decision #681 returns it below the bar and clips it to its own box,
> so no gradient bleeds into the chrome. Since Decision #124 the wallet registers no header band and
> the hero heads every `/wallet*` page — the full balance hero on the overview, a compact banner on
> the other three (§B.4.3 "Hero variants and the board"). It is the only gradient hero in the product and it licenses no other surface,
> save one hue that outlives the old aurora: the violet `--wlt-fund-reserved-hue` marks reserved funds
> off the hero (Decision #337, ruling E3 FA (l); §B.4.3 below), a mark on the sheet and never part of
> the hero's ground. How strongly each glow is laid over the base is a token (`--wlt-hero-*-mix`), set so the hero's
> inks keep 4.5:1 on the resting gradient, and 7:1 under high contrast (§B.4.3). Since Decision #327 a
> team's or a business's hero takes its five stops from the vault's picture (`hero-tint.ts`): the dominant
> colour's hue only, as the corner's light (since Decision #680 no analogous spread walks a blue into
> violet, and the deep and base stops stay near-neutral charcoal), each stop's lightness the palette's own, every stop clamped in linear light to the
> ceiling the hero's white inks need (≥ 4.5:1 solid and soft, bare and on resting and hovered glass —
> Decision #592; pinned in `hero-tint.test.ts` and, over the whole tinted ground, `wallet-contrast.test.ts`),
> written on the hero element and eased in through registered colour properties; the hero's DOM is
> unchanged and a picture that cannot be read leaves the default aurora. Since Decision #438 the hero
> is the ONE home of the scope and of every money action on every `/wallet*` page: a glass scope
> carousel (`‹` · the scope pill · `›` over position dots; drag the balance sideways, ←/→, or the
> pill's dropdown — each a navigation to `?w=`) replaces the overview's ACCOUNTS cards, the action
> pills appear on the compact hero too, and the middle-nav lane carries none — only the wallet's four
> pages, its pots and its schedules at a glance, and the verification gate. Since Decision #681 the
> pill is the ONE selector for both axes — `[avatar] Personal · 🇬🇧 GBP ▾` — and its menu switches
> the wallet and the display currency; the hero's corner keeps only the Settings button.

[toc]

---

## Part A — Foundations (Tokens)

### A.1 The Core Palette

The brand anchor is **Brand Teal `#288690`** (from `PRODUCT_SPEC.md` §Visual Identity). Teal seeds
the tonal system (Part 2), and its own neutral pair, inverted, is the one accent role (§A.1.2). All base semantic
targets below are the product spec's values, expressed here as the token contract components
consume.

#### Brand & semantic seeds

| Token                   | Light       | Dark                                            | Role                                                   |
| :---------------------- | :---------- | :---------------------------------------------- | :----------------------------------------------------- |
| `--brand` / `--primary` | `#288690`   | `#288690` (tonal-lifted for contrast, see §A.2) | Brand primary — tier 3 (§B.8.1)                        |
| `--success`             | `#268C66`   | tonal                                           | "Complete" / approved                                  |
| `--warning`             | `#D98216`   | tonal                                           | "In Progress" / time-sensitive                         |
| `--danger`              | `#D94141`   | tonal                                           | "Incomplete" / error / no-show                         |
| `--info`                | `#3D7BD9`   | tonal                                           | Neutral-informational state (Ready / To do / advisory) |
| `--accent`              | `#191c1d`   | `#e0e3e3` (= `--on-surface`, monochrome — §A.1.2) | Terminal financial / conversion commit (§B.8.1)        |
| `--on-accent`           | `#ffffff`   | `#151819` (= `--surface`)                         | Ink on `--accent` — the page itself (§A.1.2)           |
| `--bg`                  | `#FAFAFA`   | `#1A1A1A`                                       | Primary canvas                                         |
| `--surface`             | `#FFFFFF`   | `#212121`                                       | Elevated cards/headers/sidebar                         |
| `--text-main`           | `#1A1A1A`   | `#FFFFFF`                                       | Body & headings                                        |
| `--text-secondary`      | `#666666`   | `#B3B3B3`                                       | Labels, muted info                                     |
| `--text-disabled`       | `#B3B3B3`   | tonal                                           | Non-interactive                                        |
| `--border-subtle`       | `#E6E6E6`   | tonal                                           | Razor-thin indicators only (§B.4)                      |
| `--focus-ring`          | `#4a6366`   | `#b1cbcf`                                       | Focus ring — generated, tracks `--secondary` (§A.7.3)  |

> **Three names in this table are not what the code reads (Decision #157 flags (c), (d); #70).** The
> engine's `--warning` seed is `#F19C13` (light tone 60 = `#ca8100`), not the `#D98216` above — a
> pre-existing drift, left as written pending a ruling; `#D98216` seeded the accent until Decision #424
> retired the seed (§A.1.2).
> And `--text-main` is a spec name, not a token: ink is `--on-surface` everywhere in code. So is
> `--text-disabled` (Decision #70): nothing declares it, so a read of it resolved to nothing. Disabled
> ink is `--text-secondary` (or a field's `--fld-disabled-*` step), an archived mark is `--outline`,
> and the design-token gate's rule (a) fails any read of an undeclared token (Part E). The
> `--accent` / `--on-accent` cells are the engine's resolved tokens (`--on-surface` / `--surface`,
> Decision #424); the `--bg` / `--surface` dark cells are spec targets — the engine resolves dark
> `--surface` to `#0b0f0f`.

#### Contrast engineering (light **and** dark)

Teal `#288690` is chosen because it clears **4.5:1 against `#FAFAFA`** for text and holds up on
`#1A1A1A`. The rule (from `PRODUCT_SPEC.md` §Accessibility): the primary teal is verified ≥ 4.5:1
against whatever canvas it sits on. In dark mode the raw seed is **tonally lifted** (a higher tone
from the generated ramp, §A.2) rather than used flat, so contrast is preserved without hand-picking
a second hex. Every semantic color ships as a **tonal ramp** (0–100), and light/dark simply select
different tones from the _same_ ramp — one source, two selections.

#### A.1a File-type families (Decision #396)

The type a person recognises a file by. Eleven fills, one per family, decided by
`fileFamily()` (`@projective/types/files`) and drawn by `FileTypeIcon` as a filled tile on cards,
list rows and the inspector. They are a fixed identity palette, mode-invariant like a brand mark, so
they are static tokens in `packages/ui/styles/index.css` and not engine-derived: a spreadsheet is the
same green in both themes and under every seed.

| Family         | Token / ink                                             | Fill      | Extensions (the extended lists live in `families.ts`) |
| :------------- | :------------------------------------------------------ | :-------- | :---------------------------------------------------- |
| Spreadsheet    | `--file-spreadsheet` · white                            | `#0F9D58` | `.xlsx` `.xls` `.csv`                                 |
| Document       | `--file-document` · white                               | `#4285F4` | `.docx` `.doc` `.txt` `.rtf` `.md`                    |
| Presentation   | `--file-presentation` · `#202124`                       | `#F4B400` | `.pptx` `.ppt` `.key`                                 |
| PDF            | `--file-pdf` · white                                    | `#DB4437` | `.pdf`                                                |
| Image, texture | `--file-image` · white                                  | `#EA4335` | `.png` `.jpg` `.webp` `.svg` `.hdr` `.exr`            |
| Video          | `--file-video` · white                                  | `#A142F4` | `.mp4` `.webm` `.mov`                                 |
| Audio          | `--file-audio` · `#202124`                              | `#FA7B17` | `.mp3` `.wav` `.ogg`                                  |
| Code           | `--file-code` · white (Decision #400)                   | `#00838F` | `.js` `.ts` `.py` `.json` `.html` `.css`, …         |
| 3D model       | `--file-model` · white                                  | `#C2185B` | `.obj` `.stl` `.gltf` `.glb`                          |
| Archive        | `--file-archive` · white                                | `#5F6368` | `.zip` `.tar` `.gz`                                   |
| Web link       | `--file-link` · `#202124`                               | `#03A9F4` | a stored link                                         |

Each fill names its ink as `--on-file-*`: white where it clears the 3:1 graphics floor (WCAG 1.4.11),
`#202124` on the four fills it does not. This is a graphics floor, not §B.8's 4.5:1 text floor, because
a tile holds a glyph and never a label. The type is never carried by colour alone: each family has its
own silhouette and the name and extension are always beside it. A tile is an icon, so it is not a
"tag" under §B.11; it says nothing that clicking it would change.

#### A.1b Software tiles (Decision #397)

A file an application owns shows that application. `fileSoftware()` (`@projective/types/files`)
decides from the extension alone, because these formats arrive as `application/octet-stream`, and
`FileTypeIcon` draws the application's fill and mark over the family's. The family does not change:
a `.psd` is still an `image` to thumbnails and viewers. A link stays a link, whatever its address
ends in.

| Software        | Fill · ink            | Extensions                  | Mark                        |
| :-------------- | :-------------------- | :-------------------------- | :-------------------------- |
| Photoshop       | `#31A8FF` · `#202124` | `.psd` `.psb`               | `Ps`                        |
| Illustrator     | `#FF9A00` · `#202124` | `.ai` `.ait`                | `Ai`                        |
| Premiere Pro    | `#9999FF` · `#202124` | `.prproj`                   | `Pr`                        |
| After Effects   | `#9999FF` · `#202124` | `.aep` `.aet`               | `Ae`                        |
| InDesign        | `#FF3366` · `#202124` | `.indd` `.indt`             | `Id`                        |
| Lightroom       | `#31A8FF` · `#202124` | `.lrcat`                    | `Lr`                        |
| Figma           | `#2C2C2C` · white     | `.fig` `.jam`               | Five-part mark, full colour |
| Sketch          | `#F7B500` · `#202124` | `.sketch`                   | Diamond                     |
| Blender         | `#2C2C2C` · white     | `.blend` `.blend1`          | Emblem, full colour         |
| Maya            | `#0696D7` · `#202124` | `.mb` `.ma`                 | The icon's M                |
| 3ds Max         | `#0696D7` · `#202124` | `.max`                      | `Mx`                        |
| AutoCAD         | `#E51937` · white     | `.dwg` `.dxf`               | The icon's A                |
| Cinema 4D       | `#002D62` · white     | `.c4d`                      | Roundel                     |
| ZBrush          | `#000000` · white     | `.zpr` `.ztl`               | `Zb`                        |
| Unity           | `#222C37` · white     | `.unity` `.prefab` `.asset` | Cube                        |
| Unreal Engine   | `#0E1128` · white     | `.uproject` `.uasset`       | U badge                     |
| DaVinci Resolve | `#383838` · white     | `.drp`                      | Three petals, full colour   |
| Ableton Live    | `#000000` · white     | `.als`                      | Four bars, drawn here       |
| Pro Tools       | `#702A8C` · white     | `.ptx`                      | Wave roundel                |

- **Tokens.** Each row is a `--file-<software>` / `--on-file-<software>` pair in
  `packages/ui/styles/index.css`, static for the reason the families are. `FileTypeIcon` maps the
  pair in through `styleVars`.
- **Contrast.** §A.1a's 3:1 rests on a tile never holding a label, and these tiles hold letters, so
  every pair clears §B.8's 4.5:1 text floor. The tightest is InDesign at 4.54:1.
- **Full-colour marks sit on a neutral.** Figma's, Blender's and Resolve's colours are the mark, and
  would vanish on a fill of their own hue. Everything else is one colour, in the ink.
- **Banner.** From 44px, or on the card's and inspector's fluid tile, the extension prints in bold
  monospace on a band that inverts the tile's own pair. A tonal band moved the fill toward the ink
  and left four brands under 4.5:1. A card's extension chip steps aside while the banner is showing.
- **Dark rim.** Under the dark theme a software tile takes a `--hairline-strong-color` inset rim,
  because the near-black fills would otherwise melt into the surface.
- **Artwork.** The marks are drawn in `software-marks.tsx` (§B.7), and nothing is hotlinked. Letters
  stand in where no drawing may ship: Adobe's trademark terms refuse its marks without permission,
  and 3ds Max and ZBrush publish no path.

#### A.1c Swatches (Decision #408)

The colour a calendar entry or an availability rule is drawn in: Default and the eleven hues the
`/files` folder menu offers, in its order, as two rows of six. Mode-invariant like the families, so
an entry reads the same colour to everyone it is shown to. Ten fills are the folder hue deepened in
OKLCH just far enough for white text (Decision #701 (G)); Amber keeps the folder's own fill.

| Swatch  | Fill      | Swatch  | Fill      | Swatch | Fill      |
| :------ | :-------- | :------ | :-------- | :----- | :-------- |
| Blue    | `#2B71E4` | Purple  | `#8957EA` | Cyan   | `#007BBD` |
| Emerald | `#008754` | Rose    | `#CD3C8A` | Bronze | `#A16938` |
| Coral   | `#D73A42` | Teal    | `#008575` | Slate  | `#6D7689` |
| Amber   | `#F5A524` | Orange  | `#D14700` |        |           |

- **Tokens.** Each is a `--swatch-<slug>` / `--on-swatch-<slug>` pair in
  `packages/ui/styles/index.css`. The inks follow one rule (`getTonalForeground`, Decision #701
  (G)): a STRONG fill, one white clears 4.5:1 on, carries white (`var(--swatch-ink-light)`), and a
  PALE fill carries a deep tone of its own hue at 7:1, written `var(--tone-ink-dark, #…)` (Amber's
  `#3B2603`), never one black for every hue. Under high contrast (`prefers-contrast: more`, or
  `data-contrast="high"`) `--tone-ink-dark` is `--swatch-ink` (black). A swatch is STORED as
  its token NAME (`events.accent`, `recurrence_rules.color_token`, `availability_rules.color_token`);
  Default stores none and keeps the kind's colour or the hours fill. The calendar paints a swatch
  through its probe like any accent, which is why each fill has an `--on-` twin.
- **Picked colours** (Decision #701, amending #408). Past the twelve, a host may pick a colour of
  their own. The same columns store it as a lower-case `#rrggbb`. It is DATA, not styling, so the
  token-only CSS rule still holds: no stylesheet names a hex. It reaches the page as a custom
  property (`accentPaint`). Its ink comes from the same rule (`pickedInkPaint`, which
  `onAccentPaint` and the picker's sample read), behind the same `--tone-ink-dark` /
  `--tone-ink-light` high-contrast hook, never an `--on-` twin. A picked colour is never deepened,
  so one white fails on and black only just clears (the folder menu's own `#3B82F6`, white 3.68:1)
  takes a deep tone a hair under black's ratio, which keeps a trace of its hue. No theme or
  colour-blindness overlay adjusts it.
- **Contrast.** A card carries its title, so every pair clears §B.8's 4.5:1 text floor. White sits
  at 4.55–4.60:1 on the ten deepened fills, each deepened no further than that needs, and Amber's
  tone at 7.03:1. `swatch-palette.test.ts` pins each hue to the folder menu's (within 4°, never
  lighter), each ink to the one the rule picks, white's margin, and Amber's 7:1.
- **Control.** `SwatchPicker` (§C.1), with `allowCustom` for a picked colour. `/files` keeps its
  own folder grid, which stores a hex and offers a custom colour (Decision #395).

### A.2 Dynamic Material You integration

> **Approved library exception.** `@material/material-color-utilities` is the **only** third-party
> package permitted in the UI layer, and **only** inside `packages/ui/system/` (the theming engine).
> It never enters a component. Recorded in `SYSTEM_ARCHITECTURE.md` §3.

**Goal:** from a **brand seed** (default `#288690`, or a user's chosen brand colour) generate a
full, accessible, contextual set of tonal palettes, and write them into the same `--*` CSS custom
properties the components already read. Components stay 100% library-agnostic; only the engine knows
Material exists.

#### The mathematical path

1. **Seed → HCT.** Convert the seed hex to **HCT** (Hue, Chroma, Tone) — Material's perceptual space
   where _Tone_ is a CIELAB-L\*-based lightness that maps monotonically to WCAG contrast.
   `argbFromHex(seed)` → `Hct.fromInt(argb)`.
2. **HCT → `CorePalette`.** `CorePalette.of(argb)` derives five tonal palettes from the seed: `a1`
   **primary**, `a2` **secondary**, `a3` **tertiary**, `n1` **neutral**, `n2` **neutral-variant** —
   each a continuous function `tone(0..100) → color`. (The implementation uses `CorePalette` for
   version-robustness; the newer `DynamicScheme`/`SchemeTonalSpot` "flavor" API is an available
   upgrade path when a scheme flavor becomes user-selectable.) The accent reads no palette of its
   own: it is the brand seed's neutral pair (`N`) inverted (§A.1.2, Decision #424).
3. **Tone selection = the light/dark switch — except for the brand pair, which does not switch.**
   A **tone** is picked per role per mode. Because tone correlates with contrast, the pairs are
   engineered, not eyeballed:
   - Light: `secondary = P2.tone(40)`, `on-secondary = P2.tone(98)`, `surface = N.tone(100)`,
     `on-surface = N.tone(10)`, `outline = NV.tone(50)`.
   - Dark: `secondary = P2.tone(80)`, `on-secondary = P2.tone(20)`, `surface = N.tone(4)`,
     `on-surface = N.tone(90)`, `outline = NV.tone(60)`.
   - **Both, identically:** `primary = P.tone(45)`, `on-primary = P.tone(98)` — see §A.1.1.
   - **The inverted page pair, in every state:** `accent = on-surface`, `on-accent = surface` —
     see §A.1.2.

   **The invariant is straddling mid-tone, not the size of the gap.** A mode-adaptive pair must sit
   on opposite sides of tone 50 with a gap of ~60 tones. This is stated precisely because the looser
   reading — "any wide delta guarantees ≥4.5:1" — is false and the engine once shipped against it:
   dark `primary = P.tone(60)` with `on-primary = P.tone(98)` is a 38-tone gap that is still
   light-on-light, and computes to **3.02:1**, below AA, on every filled button, badge and chip in
   dark mode. A straddled pair such as dark `secondary` computes to **7.72:1** (AAA). Any change to a
   tone selection is verified by reproducing `buildScheme()` against the real seed and printing WCAG
   ratios for every `on-`/base pair in all four modes — never by eye.

**A.1.1 The brand pair is mode-invariant (product owner, 2026-09-07).** `--primary` and
`--on-primary` are the core brand identity and are **the same colour in every state the product can
be in** — light, dark, and both high-contrast variants: `#007680` on `#ebfdff`, always. They resolve
from two module constants (`theme-engine.ts` `BRAND_TONE` / `BRAND_ON_TONE`) that deliberately
bypass the `fg()` / `on()` helpers every other role uses.

**`--primary-mid` (Decision #354)** is the seed palette's tone 55 — for the default seed `#288690`,
its lighter middle ground — emitted with the same value in light and dark. It is decorative light
only (the Explore hero's glow), never a fill, an ink or a border, so it carries no contrast pair.

**`--primary-ink`** is the brand drawn as INK on a surface — the label and icon of a
transparent-ground control: `outlined` · `text` · `link` Buttons (via `--btn-ink`), ToggleButton
(`--tb-ink`), SelectButton's selected segment, text links (`.ui-link` and every feature `__link`),
current/active menu items and tabs, and toggled/`[data-on]` icon buttons. It is `--primary` in light
and `--on-primary` (white) under `:root[data-theme="dark"]` (`styles/index.css`). The brand pair
itself stays invariant: fills, borders and tints keep `--primary`, and so does every NON-interactive
brand mark — the logo, status tones (`[data-tone="progress"]`), today markers, rating stars, eyebrows.
A rule that re-points `--btn-accent` on a Button sets `--btn-ink` alongside it, because
`ui-button--primary` (the default severity) sets the ink to `--primary-ink`.

**`--secondary-ink` (Decision #647, PRD-L7)** is the muted ink of a `secondary` transparent-ground
Button — `outlined` · `text` · `link`, above all the tier-5 ghost (B.8.1, Decision #524: muted ink
that never takes the brand). It is `--text-secondary`, declared once on `:root`
(`styles/index.css`) and re-pointed to `--on-surface-variant` inside `.ui-menu-surface`, because
secondary text does not go on glass. `--secondary` is a fill tone built for `--on-secondary`: inked
straight on the page it measured **3.17:1** on `--surface` in light and **4.39:1** on `--surface-3`
under high contrast. `--text-secondary` already follows the mode and widens under high contrast, so
the token needs no dark override; it clears **5.85:1** in light, **7.14:1** in dark and **9.09:1** /
**10.21:1** under high contrast against every surface from `--bg` to `--surface-3`. Fills, borders
and tints keep `--secondary`. Under the pointer and the press the label lifts to `--on-surface`
(`.ui-button--secondary:where(:hover, :active)`), because the hover's `--secondary` wash would
otherwise narrow a muted label (6.46:1 → 5.75:1 on `--surface` in light); full ink over that wash is
15.27:1. The rule is held at the severity's own weight with `:where()`, so a consumer that re-inks a
secondary Button (the explore card's actions, the `/view` band's Contact) keeps its own ink.
`theme-engine.test.ts` pins both ratios in all four states and the two declarations.

That bypass is not stylistic. `fgTone` widens a fill UP in dark and DOWN in light while `onTone` does
the opposite, so writing `fg(45)` / `on(98)` in both branches — one expression, apparently
symmetric — resolves to tone 45 on tone 98 **only while high contrast is off**. Switch
`data-contrast="high"` on and the dark branch lands on tone 57 over tone 86: `#0097a4` on `#63e9f9`,
measured **2.44:1**, under even the 3:1 non-text floor, while light widens correctly to 8.42:1. The
brand would differ between themes in the one state a struggling reader opts into. Raw tones remove
the mode input entirely, so there is nothing left for the value to vary with.

**What this costs, stated rather than hidden.** `--primary` is the one role that does not widen under
the high-contrast overlay: it holds **5.13:1** in all four states — AA for normal text, above the 3:1
non-text floor, but not the ~7–8:1 a mode-adaptive pair reaches. It is also the one role whose
_polarity_ does not flip with the theme (dark fill, light ink, in both modes — `--accent` was the
other until Decision #424 made it the inverted page pair, §A.1.2), which is why
`button.css` cannot blend every severity in one direction (§B.12.4), and why its fill sits at
**3.05:1** against `--surface-3` in dark — enough to see, with 0.05 of a ratio point to spare and
therefore nothing to spend. Every one of these figures is pinned by test in
`packages/ui/system/core/theme-engine.test.ts`, including the byte-for-byte equality of the pair
across all four states.

> **Engine drift (Decision #157 flag (m)).** The code does not currently match this section's dark
> branch: `theme-engine.ts` emits dark `--primary` as `core.a1.tone(55)` (`#00929e`), not
> `tone(45)` (`#007680`), while its own comments, the light branch and the text above say 45. The
> "byte-for-byte" claim is therefore the contract, not the shipped value; it is logged, not changed
> here, and nothing that cites the brand pair as a fixed-polarity precedent (§A.1.2) should be
> pinned against it until the drift is ruled.

**A.1.2 The accent pair is the monochrome inversion (product owner, 2026-11-12, Decision #424;
supersedes the amber of Decision #157).** `--accent` / `--on-accent` is the one role that means
_you are committing now_ — the terminal financial and conversion commit (§B.8.1 tier 1). It has no
seed of its own: the engine emits `--accent = --on-surface` and `--on-accent = --surface`, the
page's own ink as the fill and the page as the ink — the inverted-surface idiom `Tooltip` and the
tier-2 structural tone already use.

| State                | `--accent`                  | `--on-accent`              | Ratio       | Fill on every surface |
| :------------------- | :-------------------------- | :------------------------- | :---------- | :-------------------- |
| Light                | `N.tone(10)` = `#191c1d`    | `N.tone(100)` = `#ffffff`  | **17.14:1** | ≥ 15.53:1             |
| Dark                 | `N.tone(90)` = `#e0e3e3`    | `N.tone(8)` = `#151819`    | **13.83:1** | ≥ 12.70:1             |
| Light, high contrast | `N.tone(0)` = `#000000`     | `N.tone(100)`              | **21.00:1** | ≥ 19.02:1             |
| Dark, high contrast  | `N.tone(100)` = `#ffffff`   | `N.tone(8)`                | **17.85:1** | ≥ 16.40:1             |

**Why it left amber.** The amber seed (`#D98216`) failed three ways, each measured: it was one hue
with `--warning` in both modes (1.06:1 light / 1.14:1 dark — Decision #157 flag (a)); its light fill
sat under the 3:1 fill floor on every light ground (2.36–2.61:1 at the light tone the engine last
carried — flag (b)); and on the near-black dark surfaces it read as muddy ochre. The chromatic
alternative put forward with the change, Coral-Vermilion `#E05A47`, was measured and refused: its HCT
hue is 28°, its light tone 52 measures **4.18:1** against white (under AA, not the 4.8:1 claimed for
it), and its dark tone 74 sits **1.13:1** from dark `--danger` — it would have traded a "needs
attention" collision for a "delete" collision.

**What the inversion guarantees.** It is achromatic (sRGB channel spread ≤ 8), so no status ramp can
collide with it in either mode or under any colour-vision overlay; its polarity follows the theme
again, so the overlay's widening of `--on-surface` widens the pair with no special case; and the
fill clears 3:1 against every surface, closing flag (b). Every figure in the table is pinned on the
resolved hex in `packages/ui/system/core/theme-engine.test.ts`, in all four states, along with
`--accent === --on-surface` and `--on-accent === --surface`.

**Pressure takes the zero step.** The fill IS the `--btn-shade` pole, so a tonal blend either does
nothing or walks the fill toward its ink. `.ui-button--accent` therefore takes `--btn-mix-*: 100%`
and spends the border channel on hover (a 60% `--on-accent` ring) — the brand's and the structural
tone's mechanism (§B.12.4); the press is the shared scale compression.

**What this costs, stated rather than hidden.** Tier 1 and tier 2 (the structural tone) now share one
fill. What separates them is the decision region and the shape — tier 1 is always a pill (§B.8.4) —
never a hue, so §B.8.2's hue-ranked two-fill exception is retired: a decision region holds ONE fill.
The money moment no longer carries a colour of its own; teal stays the brand and navigation colour
(tier 3). There is no accent seed any more — the Colors knob is the brand seed alone (§A.2) — and the
landing page's private `--lp-amber` demo palette is not this token and still renders amber (Decision
#424 flag).

> **Reading older text.** Notes in this document that pre-date Decision #424 and speak of an "amber"
> tier 1 mean the tier-1 accent; read them as the monochrome inversion. The normative sections
> (§A.1.2, §B.8, §B.12.4, §D.7) are written to it.

4. **Emit CSS variables.** The engine serializes selected tones to `--primary`, `--on-primary`,
   `--surface-1…5`, `--outline`, etc., and sets them on `:root` (and on any nested
   `<DesignSystemProvider>` scope, §D.3).

```ts
// packages/ui/system/theme-engine.ts  (engine only — never imported by a component)
import { argbFromHex, CorePalette, hexFromArgb } from "@material/material-color-utilities";

/** Generate the token map for the brand seed and one mode, ready for CSS custom properties. */
export function buildScheme(
	{ seed, dark, highContrast = false }: ThemeInput,
): Record<string, string> {
	const core = CorePalette.of(argbFromHex(seed)); // a1 P · a2 · a3 · n1 N · n2 NV
	const hx = (argb: number) => hexFromArgb(argb);
	return dark
		? {
			"--primary": hx(core.a1.tone(80)), // straddles mid against on-primary tone(20)
			"--on-primary": hx(core.a1.tone(20)),
			"--surface": hx(core.n1.tone(4)),
			"--surface-1": hx(core.n1.tone(10)),
			"--on-surface": hx(core.n1.tone(90)),
			"--outline": hx(core.n2.tone(60)),
			"--accent": hx(core.n1.tone(90)), // = --on-surface: the inverted page pair (§A.1.2)
			"--on-accent": hx(core.n1.tone(4)), // = --surface
			// …secondary/tertiary + fixed-hue success/warning/danger/info from their own seeds.
		}
		: {
			"--primary": hx(core.a1.tone(45)),
			"--on-primary": hx(core.a1.tone(98)),
			"--surface": hx(core.n1.tone(100)),
			"--surface-1": hx(core.n1.tone(96)),
			"--on-surface": hx(core.n1.tone(10)),
			"--outline": hx(core.n2.tone(50)),
			"--accent": hx(core.n1.tone(10)),
			"--on-accent": hx(core.n1.tone(100)),
		};
}
```

**High-contrast (§A.5)** widens the tonal separation on **both sides of every pair**, re-deriving
them at a wider gap with **zero component changes**. Two rules make it work:

- **Direction comes from the mode, not from the tone's own position.** A foreground widens toward
  the end opposite its background — up in dark, down in light. Keying off the tone instead
  (`t < 50 ? t - 8 : t + 8`) is mode-blind, and light-mode `--outline` sits at exactly tone 50: it
  took the "lighter" branch and dropped from 4.27:1 to **3.24:1**, so the accessibility overlay
  degraded the token it was meant to rescue. An `on-` role's background is the filled role it sits
  on, so it widens the other way.
- **The widening reaches every foreground role**, including the semantic ramps — `--success` /
  `--warning` / `--danger` / `--info` were previously byte-identical in high contrast, so a third of
  the palette opted out of the overlay. `--border-subtle` is promoted to the `--outline` tone here,
  as this section's table promises. **Surfaces are deliberately left alone:** widening a light ramp
  of 100/96/94/92 clamps its top steps to the same white and destroys the elevation ramp, which is
  itself a §B.4 separation tier.

The step is **12 tones** — the smallest value that lifts every text pair in both modes to the ≥7:1
this section promises (at 8, the light primary link lands at 6.88:1 and 6.19:1 on tinted surfaces).
The full implementation (semantic ramps, focus-ring alpha, the
`applyConfig`/`bindRootTheme`/`schemeToCss` surface, and the `<DesignSystemProvider>` mount) lives
in `packages/ui/system/`.

**Mode vs preference.** `dsConfig.mode` is what is PAINTED (`light` | `dark`); `themePreference` is
what the viewer CHOSE (`ThemePreference` = `light` | `dark` | `system`). `setThemePreference` /
`cycleThemePreference` (light → dark → system) store a fixed mode under the `"theme"` key exactly as
`setMode` does, while `system` REMOVES the key — the same absence the inline pre-paint script reads
as "follow the OS" — and `bindRootTheme` then repaints live on a `prefers-color-scheme` change for as
long as the preference stays `system`. A theme control shows the preference, never the painted mode,
or "system" is unrepresentable (Decision #149).

**A.1.3 The entity kind hues (Decision #230 (j), BU1).** `/teams` and `/businesses` are one
implementation, and the two kinds are told apart by one hue each, read as `--wsp-kind` under
`[data-kind]` (`apps/web/features/workspaces/styles/workspace-tokens.css`): a **team** takes the
brand `--primary`; a **business** takes `--tertiary` — in every mode, under `data-contrast="high"`
and under every colour-vision overlay (no overlay re-anchors it any more). Not `--secondary`: that is
the focus ring's ink (`ringInk` in `theme-engine.ts`, §F.1), and a business mark painted in it
measured ΔE_OK 0.00 against the ring. Not `--accent`: that is the commit-now role (§A.1.2).

The business family is derived from `--wsp-business` itself, so one declaration re-anchors all of
it, and every mix is opaque — against `--surface-1` (the card) or `--on-surface` (the ink pole):
`-on` = `--on-tertiary`; `-tint` 10% / `-tint-hi` 18% (srgb into `--surface-1`); `-edge` 40% (oklab
into `--surface-1`); `-ink` 80% (srgb into `--on-surface`). High contrast widens all four: tint 20%,
tint-hi 26%, edge 70%, ink 65%.

| State (brand seed)   | Ink on tint-hi (`.wsp-mark`) | Ink on tint | Ink on `--surface-1` | `--on-tertiary` on the hue | Edge vs `--surface-1` |
| :------------------- | :--------------------------- | :---------- | :------------------- | :------------------------- | :-------------------- |
| Light                | 5.62:1                       | 6.30:1      | 7.21:1               | 6.18:1                     | 1.86:1                |
| Dark                 | 7.41:1                       | 9.05:1      | 11.09:1              | 7.72:1                     | 2.45:1                |
| Light, high contrast | 8.24:1                       | 9.19:1      | 12.85:1              | 10.05:1                    | 4.29:1                |
| Dark, high contrast  | 7.34:1                       | 8.94:1      | 15.69:1              | 14.60:1                    | 7.05:1                |

**What this costs, stated rather than hidden.** `--tertiary` and `--secondary` share a tone, so a
ring would still measure **1.00–1.01:1** in luminance against a business mark: the hue moves
(ΔE_OK 0.05 light, dark and light-HC, 0.03 dark-HC — it was 0.00) but its lightness does not, and
the ring's neutral halo is what would carry the indicator. Rings are off app-wide by the product
owner's directive (`apps/web/styles/global.css`), so BU1's "focus ring visible on every
business-tinted mark" could not be met as written — Decision #245 flag (a), ruled by the owner
2026-10-19: the directive stands, that acceptance line is superseded and nothing is restored.
`--tertiary` is low-chroma: in light the business slate sits close to the old secondary, in dark it
reads as a distinct periwinkle (flag (g)).
The team's own high-contrast ink stays under 7:1 on its widened tint (5.14:1 light, 4.90:1 dark —
flag (f), a Teams follow-up). `apps/web/features/workspaces/styles/business-hue.gate.test.ts`
re-computes the pairs from the sheet's own percentages: it holds each to its floor for three seeds,
and pins every brand-seed figure in the table above — with the high-contrast tint-hi step and the
ring residual — to its two printed decimals.

#### Framework-level user adjustments (not per-component hacks)

The engine exposes three **global** knobs, each a small set of root variables that cascade
everywhere. Adjusting them re-themes the whole app; **components never special-case them.**

| Knob                 | Mechanism                                                  | Root variables                                         |
| :------------------- | :--------------------------------------------------------- | :----------------------------------------------------- |
| **Colors**           | brand seed + scheme flavor → §A.2 pipeline                 | all `--primary/-accent/-surface/-outline/…`            |
| **Border radius**    | one global scale multiplier                                | `--radius-scale` × the `--radius-*` ramp (§A.3)        |
| **Shadow intensity** | one global opacity/spread multiplier                       | `--shadow-intensity` × the `--elevation-*` ramp (§A.3) |

The Colors knob has **one seed**, live-adjustable through the store mutator `setSeed`:
`dsConfig.seed` → `applyConfig` → `:root` `style.setProperty`, so retuning the brand re-derives every
role — `--accent` / `--on-accent` included, being the inverted neutral pair — in all four
mode/contrast states without a reload and without touching a component. The seed is not persisted by
the design system: the SSR first paint (`_app.tsx`) builds from the default. The accent seed
(`dsConfig.accentSeed`, `setAccentSeed`, `ACCENT_SEED`) was retired by Decision #424.

**All three knobs have a development control.** The Dev Context Switcher's **Theme** group
(`apps/web/features/devtools/core/dev-theme.ts`, `components/DevThemeControls.tsx`) drives
`dsConfig.seed`, `radiusScale` and `shadowIntensity` live through
`updateConfig`; `applyConfig` writes the scheme and `--radius-scale` / `--shadow-intensity` on
`:root` via `style.setProperty`, readable in the element inspector. The seeds are native colour
inputs (the `@projective/ui` `ColorPicker` popover renders beneath the dev window's near-maximum
`z-index`); radius and shadow are the `@projective/ui` `Slider`, bounded by `DEV_THEME_RANGES`. The
group ignores the simulation master switch, keeps a session-only copy (`sessionStorage`
`pj.session.dev.themeOverrides`) only while a value differs from `DEFAULT_CONFIG`, and its Reset
restores `DEFAULT_CONFIG`. It is a recorded exception to the root `CLAUDE.md` §5 Dev Context
Switcher contract: it has `DevThemeKnobs` and `DEV_THEME_DEFAULTS` (derived from `DEFAULT_CONFIG`,
so Reset cannot drift from the shipping values) but no `DevOption` list and no `data-dev-*`
`reflect()`, because the theme engine reads `dsConfig` directly — there is no seam to mirror.

```css
:root {
	--radius-scale: 1; /* user: 0 (sharp) … 1.6 (very round) */
	--shadow-intensity: 1; /* user: 0 (flat) … 1.5 (deep) */
	--radius-base: calc(8px * var(--radius-scale));
	--elevation-low: 0 2px 4px rgba(0, 0, 0, calc(0.05 * var(--shadow-intensity)));
}
```

### A.3 Geometry & elevation (from `PRODUCT_SPEC.md`, made adjustable)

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
  `--chart-h 11rem` / `--chart-h-sm 9rem` · `--drawer-w min(30rem, 92vw)` · `--field-max 28rem` ·
  `--minor-size 0.55em` / `--minor-fade 0.62`. The **promotion rule** is the point: a value moves to
  this layer only when two feature layers written independently arrived at it **without knowing
  about each other**. That agreement is the evidence it is global; a value used once, however
  sensible, stays feature-local. `--hatch-color`, `--track-recessed` and `--minor-fade` carry their
  `data-contrast="high"` widening with them, and a toned `MoneyView` (`credit`, `fee`, `muted`)
  keeps its tail at full ink: the fade is AA on `--on-surface`, not on a tone (FBP UI4).
  Deliberately **not** promoted: the two sliver thresholds and the two overspend tints, which
  disagree for real reasons.

### A.4 Typography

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


#### The four registers — hierarchy over raw weight (merge gate)

Weight is the channel most often reached for and the one that degrades worst. The five masters above
mean "slightly bolder" **does not exist**, so a surface that expresses every level of importance
through weight collapses two or three levels onto `600`/`700` and they compete. **Hierarchy is built
from four registers, each of which moves SIZE, CASE and TRACKING together — never weight alone.** A
surface that needs a fifth register has too many levels, not a missing token.

| Register            | Size                   | Weight                | Case / tracking              | Leading                   | Carries                                                            |
| :------------------ | :--------------------- | :-------------------- | :--------------------------- | :------------------------ | :----------------------------------------------------------------- |
| **Display / title** | `--text-3xl` (2.25rem) | `--fw-medium` (500)   | sentence, `--tracking-tight` | `--leading-tight` (1.2)   | the one thing the page is about — a listing, a profile, an article |
| **Section header**  | `--text-xs` (0.75rem)  | `--fw-semibold` (600) | UPPERCASE, `--tracking-wide` | `--leading-snug`          | a section boundary that costs no ink (§B.4 tier 3)                 |
| **Body**            | `--text-base` (1rem)   | `--fw-normal` (400)   | sentence, `--tracking-normal` | `--leading-relaxed` (1.7) | prose, descriptions, scope copy — capped at `--measure` (68ch)     |
| **Meta**            | `--text-sm` / `-2xs`   | `--fw-normal` (400)   | sentence, `--tracking-normal` | `--leading-normal`        | non-actionable metadata, timestamps, counts, in `--text-secondary` |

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
### A.5 Accessibility themes (design tokens)

Accessibility is a set of **token overlays** toggled at the framework level (a `data-a11y-*`
attribute on `:root` or a `<DesignSystemProvider>` scope), never per-component patches.

| Theme                        | Trigger                                                         | Token effect                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| :--------------------------- | :-------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Open-dyslexic typography** | `data-font="dyslexic"`                                          | Remaps `--font-sans`/`--font-reading`/`--font-mono` → OpenDyslexic (`local()` first, so an already-installed copy costs zero bytes); widens all three `--tracking-*`, raises all four `--leading-*`, shortens `--measure` to 55ch, collapses `--fw-*` to the face's only two masters, turns ligatures off, and replaces synthesised italics with a weight step. **The woff2 is the one asset the repo cannot ship** — see the `@font-face` snippet in `packages/ui/styles/index.css`; every other effect works without it. |
| **Color-blindness shifts**   | `data-cvd="protan\|deutan\|tritan"`                             | Swaps status hues for a CVD-safe set and **adds a non-color channel** (icon/shape/label) to every status token so meaning never rides on hue alone — success gets a check glyph token, danger a cross, etc.                                                                                                                                                                                                                                                                                                                |
| **High contrast**            | `data-contrast="high"`                                          | Drives the Material `contrast` param (§A.2) to a wider tone separation; promotes `--border-subtle` to a visible `--outline`; forces `≥ 7:1` (AAA) text.                                                                                                                                                                                                                                                                                                                                                                    |
| **Reduced motion**           | `prefers-reduced-motion: reduce` **or** `data-motion="reduced"` | Every transition/spring collapses to `0ms` **jump-to-final** (per spec §Motion Reduction); ripples and theme-crossfades disabled; only opacity/position _end states_ apply. See §B.5.                                                                                                                                                                                                                                                                                                                                      |

```css
@media (prefers-reduced-motion: reduce) {
	:root {
		--dur-fast: 0ms;
		--dur-medium: 0ms;
		--dur-slow: 0ms;
		--dur-highlight: 0ms;
		--dur-stagger: 0ms;
		--dur-ambient: 0ms;
		--spring: none;
	}
	*,
	*::before,
	*::after {
		animation: none !important;
		transition-duration: 0ms !important;
	}
}
```

**The in-app channel (Decision #151).** Settings → Appearance sets the four overlays per person. The
server renders them onto `<html>` from the `pj.a11y` cookie before first paint — only overlays that
are ON become attributes, so `standard` leaves the OS media queries in charge — and
`hydrateConfigFromDom` reads them back into the `dsConfig` store, so hydration never repaints the
defaults. `:root[data-motion="reduced"]` now carries the same global duration collapse as the media
query above (`styles/index.css`), so the switch is honoured everywhere, not only by the components
that read the attribute themselves. **Known gap:** `data-cvd` still reaches only the workspace tokens
and the calendar / gantt canvases — the global status-hue swap this table promises is not built, and
the setting's description says exactly what it adjusts.

---

### A.6 Layout direction (RtL / LtR) — the bidirectional contract

Projective renders in **both** reading directions. Direction is a **user preference**, resolved
independently of language, and the component layer is expected to mirror **for free**.

| Concern             | Contract                                                                                                                                                                                                                                                                                                                                                                |
| :------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Source of truth** | `org.user_preferences.layout_direction` — `ltr` / `rtl` / `auto`. `auto` resolves to the natural direction of the user's `locale`. Chosen **independent of language** (an RtL reader may keep an LtR locale and vice-versa).                                                                                                                                            |
| **Application**     | The resolved value is written as the document root **`dir`** attribute (`dir="rtl"` / `"ltr"`). Nothing else is toggled — no direction-specific stylesheet, no JS layout swap.                                                                                                                                                                                          |
| **Mirroring**       | Automatic, because components style with **CSS logical properties only**: `inline-size`/`block-size`, `inset-inline-*`/`inset-block-*`, `margin-inline`/`padding-inline`, `border-inline-*`, `text-align: start/end`. Under `dir="rtl"` the shell sidebar flips to the right, list chevrons/affordances mirror, and anchored overlays resolve against the writing mode. |
| **Prohibition**     | **No hardcoded physical directions** in component CSS (`left`/`right`, `margin-left`, `text-align: left`, `::before` pinned to a physical edge). Each is a migration target — convert to its logical equivalent. **No app-side per-component direction overrides** (matching the responsive rule, §C.3).                                                                |
| **Icons/glyphs**    | Direction-agnostic glyphs are untouched; **directional** glyphs (back/forward carets, progress arrows) mirror under RtL via `scale-x` on a `:dir(rtl)` / `[dir="rtl"]` scope, never a swapped asset.                                                                                                                                                                    |
| **Motion**          | Slide/enter transforms are expressed on the inline axis so they honour direction; reduced-motion (§A.5) still jumps to final.                                                                                                                                                                                                                                           |
| **Figures**         | A money figure, a card number or any other digit run is **isolated left-to-right** (`direction: ltr; unicode-bidi: isolate`) so its sign, symbol, major and minor parts keep their order in both directions — only its position in the line mirrors. Without it a split figure's flex parts reverse and the bidi algorithm reorders the digits (`£3,414.25` renders `25.3,414£`). `MoneyView` and `PaymentCard` carry this; a hand-built figure must too. |

> This is the **documentation-only contract** for the 2026-07-23 Wallet & Finance / i18n foundation
> — the DB column + preference exist; the CSS/UI mirroring pass is later work. Architecture side:
> `SYSTEM_ARCHITECTURE.md` §Internationalization, Currency & Localization. Currency/number/date
> **formatting** follows `locale`; money is stored in origin currency and displayed converted
> (presentational only).

---

### A.7 The field token layer (`--fld-*`) and the state contract (merge gate)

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

| State      | Border                        | Surface             | Ink                           | Ring                  | Mark (`.ui-field__mark`)         | `aria-`                           |
| :--------- | :---------------------------- | :------------------ | :---------------------------- | :-------------------- | :------------------------------- | :-------------------------------- |
| `default`  | `--fld-rest-bd`               | `--fld-rest-bg`     | `--fld-rest-fg`               | —                     | none                             | —                                 |
| `hover`    | `--fld-hover-bd`              | `--field-hover-bg`  | `--fld-rest-fg`               | —                     | none                             | —                                 |
| `focus`    | `--fld-focus-bd`              | `--field-hover-bg`  | `--fld-rest-fg`               | `--focus-ring-shadow` | none                             | —                                 |
| `invalid`  | `--fld-invalid-bd`            | `--fld-invalid-bg`  | `--fld-rest-fg`               | **cleared** by focus  | `--fld-invalid-mark` · AlertMark | `aria-invalid="true"`             |
| `required` | `--fld-required-bd`           | `--fld-required-bg` | `--fld-rest-fg`               | **cleared** by focus  | `--fld-invalid-mark` · AlertMark | `aria-invalid` **on submit only** |
| `gate`     | `--fld-gate-bd`               | `--fld-gate-bg`     | `--fld-rest-fg`               | **cleared** by focus  | `--fld-warning-mark` · GateMark  | **not** `aria-invalid`            |
| `success`  | `--fld-valid-bd`              | `--fld-rest-bg`     | `--fld-rest-fg`               | **cleared** by focus  | `--fld-valid-mark` · CheckMark   | —                                 |
| `warning`  | `--fld-warning-bd`            | `--fld-warning-bg`  | `--fld-rest-fg`               | **cleared** by focus  | `--fld-warning-mark` · AlertMark | —                                 |
| `loading`  | `--fld-rest-bd`               | `--fld-rest-bg`     | `--fld-loading-fg`            | —                     | BusyMark (`--fld-loading-alpha`) | `aria-busy="true"`                |
| `readonly` | `--fld-readonly-bd`           | `--fld-readonly-bg` | `--fld-rest-fg`               | `--focus-ring-shadow` | none                             | `readonly` (**still focusable**)  |
| `disabled` | faded by `--fld-disabled-mix` | **unchanged**       | faded by `--fld-disabled-mix` | none                  | none                             | `disabled`                        |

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

**A.7.4 Panels are one object.** Every dropdown shares one option-row contract — `--fld-opt-h`
(2.25rem), `--fld-opt-px`, `--fld-opt-fs`, `--fld-opt-radius` — over one panel contract:
`--fld-panel-maxh` (18rem), `--fld-panel-minw` (**12rem**), `--fld-panel-radius`,
`--fld-panel-border`. Four sibling dropdowns previously shipped four row heights (43.6 / 38.5 / 37.0
/ 30.5px), three paddings and two type sizes. The min-width is load-bearing on its own: without it a
71px trigger produced a 71px menu with every label ellipsised away. Every panel renders through
`BodyPortal` with a `useOverlayStack` index — a `position: fixed` panel that merely stays in the
tree is re-based by the glass chrome (measured: **324px** off) and clipped by the Dialog's own
`overflow: hidden` (§B.10.4).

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

| Channel      | Goes to                             | Cleared by focus | Because                                                                                              |
| :----------- | :---------------------------------- | :--------------- | :--------------------------------------------------------------------------------------------------- |
| `status`     | the **control**                     | **yes**          | it drives the outline _and_ `aria-invalid`, neither of which belongs on a field the reader is inside  |
| `hintStatus` | the **message row** (`FormControl`) | no               | the sentence explaining the problem has to still be there while it is being fixed                    |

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

---

## Part B — Design Principles (the "unique, not over-designed" rules)

### B.4 The Separation Hierarchy (STRICT)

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


#### B.4.1 Asymmetric spacing is the first tool, and asymmetry is the point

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

#### B.4.2 The surface ladder is SOLID — tier 2 has no alpha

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
exception is the section nav of a form page or a modal** — the `.psu-nav__list` pattern (the
`/projects/[projectId]` setup rail, `.psu-nav`, and its catalogue-edit twin, `.cat-secnav`): its
scroll-spy keeps the 2px `--primary` mark, a leading vertical rule revealed with `scaleY` while the
nav is a column and an underline once it folds to a strip, with no fill (owner ruling, 2026-10-27,
#330 (D)). Outside the rule, because none is the active state of a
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
  (`.fh-rail__item`), the catalogue rail and lane rows (`.cat-rail__item` / `.cat-lrow`), the
  project rail (`.proj-railbtn`), the file explorer tree (`.fx-tree__node`), the wallet rail
  (`.wlt-rail__item[aria-current]`), the `/view` lane items and rail buttons (`.pf-laneitem` /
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
> form page or a modal (`.psu-nav__list` and its twins), which keeps its scroll-spy mark.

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

#### B.4.3 Functional transparency only — where `--glass-blur` is allowed

Glass is part of the identity (§D.1, §D.5) and it is expensive: `backdrop-filter` is the costliest
thing this app composites, it re-bases every `position: fixed` descendant (§B.10, the fixed-overlay
trap), and it is the tier-2 alpha problem with a filter attached. It is therefore **not a surface
treatment** — it is a signal that *content is passing underneath this element right now*, and it is
allowed only where that is literally true:

1. **Persistent viewport-pinned top bars** — `.ui-shell-topbar`, the guest `SiteHeader` bar, the
   floating guest sub-header. Content scrolls beneath them.
2. **Floating mobile sheets and the scrim** — a sheet or modal layer that overlays a page still
   visible behind it.
3. **A chip or badge sitting directly on photography** — where the ground is an arbitrary image and
   no token can be checked against it (§B.7.7's mark exemption; media chips).

Everywhere else — panels, lanes, bands, cards, sections, list rows, tables, empty states — glass is
banned outright, and a lane or band that "wants" it wants a tonal step (§B.4.2). Where glass is used
the blur goes on a **`::before` underlay**, never on the element, so the element does not become a
containing block for the overlays it renders.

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
> **The static ground keeps the inks (FA D2, FINANCE_BUILD_PROMPTS UI1).** The resting gradient is a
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
### B.5 Fluid Motion Primitives

Motion is **purposeful, fluid, and never bouncy** (reconciling the product spec's "avoid Cascading
or Bounce effects" with spring physics: we use **critically/over-damped** springs — no overshoot).

#### Duration ramp (from spec)

`--dur-fast 150ms` (hover) · `--dur-medium 250ms` (sidebar/modal) · `--dur-slow 350ms` (theme &
layout shifts) · `--dur-highlight 1800ms` (a one-shot arrival highlight on content that changed since
the reader's last visit — the Overview's `.pjd-arrival`, Decision #146; `0ms` and no animation under
either reduced-motion channel).

Two rhythm tokens sit beside the ramp, so a list entrance or a live loop never carries its own literal:

| Token            | Value    | Use                                                                                          |
| :--------------- | :------- | :------------------------------------------------------------------------------------------- |
| `--dur-stagger`  | `40ms`   | per-item entrance offset — item `i` waits `calc(i * var(--dur-stagger))`                      |
| `--dur-ambient`  | `2400ms` | one period of an ambient loop — a live dot's pulse, a pending mark's breathe                 |

Both collapse to `0ms` with the rest of the ramp under **both** reduced-motion channels
(`prefers-reduced-motion: reduce` and `:root[data-motion="reduced"]`), where `animation: none` also
stops the loop itself. An ambient loop is still bounded where it signals something live (WCAG 2.2.2,
below).

#### Unitless spring constants

Springs are defined by **unitless** `mass / stiffness / damping` (consumed by JS-driven animations
in islands, e.g. splitter drag, sheet drag, kanban reorder):

| Spring token        | mass | stiffness | damping | Character                           |
| :------------------ | :--- | :-------- | :------ | :---------------------------------- |
| `--spring-snappy`   | 1    | 480       | 44      | Fast, no overshoot (menus, toggles, the milestone stamp) |
| `--spring-standard` | 1    | 320       | 38      | Default (drawers, sheets, splitter) |
| `--spring-gentle`   | 1    | 180       | 32      | Large surfaces (layout reflow)      |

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

#### Hover intent, press and shelf transitions (Decision #174)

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

#### Custom cubic-bezier set (CSS transitions)

```css
:root {
	--ease-standard: cubic-bezier(0.2, 0, 0, 1); /* Fluent-like decelerate; default */
	--ease-emphasized: cubic-bezier(0.3, 0, 0, 1); /* entrances */
	--ease-exit: cubic-bezier(0.4, 0, 1, 1); /* exits/dismiss */
}
```

#### Simultaneous theme transition (no staggered redraw)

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

### B.6 Icon-First Density (sidebars & dense list surfaces)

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
   already enforces (§D.1).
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

### B.7 Iconography (merge gate)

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

| Token        | px | Pairs with       | Use                                             |
| :----------- | :- | :--------------- | :---------------------------------------------- |
| `--icon-2xs` | 12 | `--text-2xs/xs`  | inline status pips, dense table marks           |
| `--icon-xs`  | 14 | `--text-sm`      | lane rows, chips, table cells                   |
| `--icon-sm`  | 16 | `--text-md/base` | **the default** — buttons, menu items, toolbars |
| `--icon-md`  | 20 | `--text-lg`      | icon-only controls, tabs, header rigs           |
| `--icon-lg`  | 24 | `--text-xl`      | nav rail, bottom nav, file-kind glyphs          |
| `--icon-xl`  | 32 | `--text-2xl`     | section and empty-state marks                   |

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

---

### B.8 Button Usage Policy (merge gate)

`Button` ships **four variants** (`filled` · `outlined` · `text` · `link`) × **seven shared
severities** (`primary` · `secondary` · `success` · `info` · `warning` · `help` · `danger`) × three
sizes, plus two Button-only severities that each allow one variant — `accent` (`filled` only) and
`neutral` (`outlined` only), B.8.1 / B.8.3 — the filled-only `structural` tone (tier 2, B.8.1), and
`raised` / `rounded` / `iconOnly` / `fluid`. That is a large surface, and a large surface without a
policy is how a screen ends up with four equally-loud buttons and no answer to "what do I do here."
The policy is that **the variant is not a taste choice — it is a declaration of interaction
weight**, and weight is a property of the action, not of the designer's mood.

**B.8.1 Variant by interaction weight.**

| Variant    | Weight                | Use for                                                                                    |
| :--------- | :-------------------- | :----------------------------------------------------------------------------------------- |
| `filled`   | The commitment        | The **one** action the view exists to complete — Publish, Sign in, Send                    |
| `outlined` | A real alternative    | A second path a user genuinely picks between (Cancel-with-consequence, a secondary create) |
| `text`     | Repeated / in-context | Row actions, list affordances, toolbar verbs, the escape hatch (Cancel)                    |
| `link`     | Navigation            | Goes somewhere; never mutates                                                              |

**The Button Interaction Matrix (owner directive, 2026-10-09, Decision #157).** Weight says how
loud an action is; the matrix says **which fill** a loud action gets, by what the action commits
the person to. A `filled` button takes exactly one of the first three tiers; the last two are the
non-fill weights above, named for the jobs the matrix reserves them for.

| Tier                                   | Fill · ink                                                                                                  | Shape                                              | Use for                                                                   | Examples                                                                                                         |
| :------------------------------------- | :---------------------------------------------------------------------------------------------------------- | :------------------------------------------------- | :------------------------------------------------------------------------ | :--------------------------------------------------------------------------------------------------------------- |
| **1. Terminal financial / conversion** | `severity="accent"` (Button-only, `filled` only): solid `--accent` · `--on-accent` — the monochrome inversion (§A.1.2, Decision #424) | pill — `rounded` (`--radius-full`)                 | A commit inside a financial / conversion flow, or the act that starts one | Checkout Pay / Place Order and every checkout commit · the entity-view card's money verb (Buy now · Book session · Reserve seat · Fund Stage 1) · every `/view` conversion dialog's commit (Continue to checkout) · Fund Escrow |
| **2. Primary structural commitment**   | `structural` (`filled` only): monochrome inverted, solid `--on-surface` · `--surface` ink (§D.7.7) — the same pair as tier 1 | per surface (§D.7.7: pill)                         | Commits to structure, not money                                           | Add to project · primary creation triggers (Create project, `LaneCreateButton`) |
| **3. Brand primary**                   | `severity="primary"`: solid `--primary` · mode-invariant `--on-primary`                                     | the radius ramp (B.8.4)                            | Major navigation active states (§B.4.2), core workflow commits            | Save photo · Attach Selected · profile hero Hire (Decision #183) · a business profile's Message (Decision #244)   |
| **4. Neutral outlined**                | `severity="neutral" variant="outlined"` (Button-only): border `var(--hairline-strong)` · `--on-surface` ink | the radius ramp; icon-only may be a circle (B.8.4) | Utility actions — **mandatory** for them; a structural alternative beside a tier-1 commit | Asset-picker Upload · Show more · Try again · profile media upload · profile Message · Follow · Settings · Share · the entity-view card's Add to basket and cohort waitlist (Decision #424) |
| **5. Ghost / bare**                    | `text`: transparent · a subtle tonal hover lift; the house ghost is `severity="secondary"`, its label the muted `--secondary-ink` (≥ 4.5:1 on every surface in all four states, PRD-L7), lifting to `--on-surface` on hover and press | the radius ramp                                    | Secondary toolbar tools, escape hatches                                   | Toolbar verbs · Cancel · the basket footer's Checkout pill (B.8.4) · a drawer header's icon-only Save / Share beside Close (Decision #182)                                               |

Tier 2 has no severity of its own: it is the §D.7.7 override `--btn-accent: var(--on-surface);
--btn-on: var(--surface)` on a `filled` Button, which swaps sides with the theme by construction.
The override is spelled `structural`: `<Button structural>` sets `.ui-button--structural`, whose CSS
is exactly that pair, declared after every severity so it wins whatever ramp the Button carries.
`ButtonStructuralTone` types it `filled` only — `structural` with `outlined`, `text` or `link`, or
with the `accent` or `neutral` severity, does not compile. Its hover is the §B.12 zero tonal step
on the border channel: the base ramp blends toward `--on-surface`, which is this fill, so a tonal
step would be a no-op. The press is the shared scale compression. The pair measures **17.14:1**
light / **14.93:1** dark, widening under `data-contrast="high"` (21.00:1 / 19.28:1), and
`theme-engine.test.ts` pins it with the mode-adaptive pairs (≥ 4.5:1 in all four states, ≥ 7:1 in
dark). `LaneCreateButton` wears the same pair (§C.1, Decision #228 (D)).
Since Decision #424 tiers 1 and 2 share one fill — the monochrome inversion — so the tiers are no
longer ranked by hue: tier 1 is the ONE fill of a conversion region and is always a pill (B.8.4),
tier 2 is the one fill of a structural region, and the two never meet in one region (B.8.2). Teal
stays the brand's own navigation and workflow voice (tier 3).

**The tier-1 test, stated once.** Tier 1 is **a commit inside a financial or conversion flow, or
the act that starts one**: every commit of the checkout — Continue, Save details, the Add-card
actions, Pay / Place Order (B.8.4) — the entity-view lane's money verb, which starts a purchase, and
Fund Escrow. The profile's Hire also starts a flow but is held at tier 3 by owner direction
(Decision #183 flag (b)). It is
never borrowed for a commit outside such a flow: a tier-1 "Save" on a settings form teaches the
reader that the commit pill means nothing. Every other statement of tier 1's scope in this document, in
`PRODUCT_SPEC.md` §Visual Identity and in the B.8 gate reads from this sentence. The narrower
reading — tier 1 for the money-moving commit alone (Pay / Place Order, Fund Escrow), with the flow's
other commits in tier 2 — was Decision #157 flag (j), and the owner ruled it the broad way (Decision
#337, ruling E3 D-13): tier 1 marks every act that starts or commits a money flow, everywhere.

**Where tier 1 renders today.** Beyond the checkout (B.8.4) and the entity-view lane's money verb
(§D.7.7):

- the basket summary's **Proceed to Checkout** link (`bsk-summary__cta`) — the act that starts the
  checkout flow;
- the wallet movement dialog (`WalletDialogs.tsx` `MoveDialog`): its **Continue** and its review
  commit — _Fund escrow €X_, _Withdraw €X_, _Transfer €X_, _Split €X_, _Convert £X_ (FBP DB18: the
  margin, rate and rate date are stated in the review before it, every figure a `MoneyView`),
  _Continue to payment_; its review body is `CommitReviewBody` (§C.1, Decision #247). The `/wallet` hero's Top up · Transfer ·
  Withdraw · More pills that open it stay glass under the scoped Wallet exception (#122; ruling E3
  D-13): since Decision #438 they are the one home of every wallet money action and the lane carries
  none, so the dialog's commit is each flow's one tier-1 control (Decision #584);
- a business's Billing module (`/businesses/:h/billing`, Decision #247): ONE **Pay €X** for the
  oldest payable invoice, in the band above the invoice table; every other payable row carries a
  tier-5 **Pay** that opens the same `CommitReview`, whose commit (_Pay €X_, or _Top up the wallet_
  when the wallet does not cover it) is the tier-1 control inside it. The balance band's **Top up**
  (below the floor; it starts the business wallet's top-up and returns to Billing) is tier 1 only
  while no Pay renders, tier 4 beside one — so the page never holds two amber controls;
- the shared `StripeElementPanel`'s **Pay £X** confirm in payment mode — the wallet top-up's card
  step and the `/checkout/payment` card step;
- `FundStageDialog`'s commit — _Fund €X_ from the wallet or _Continue to payment_ (Decision #197);
- `CommitAcceptanceDialog`'s **Accept and fund** (Decision #534); its **Accept and claim** is a
  core-workflow commit, so it stays teal `--primary`;
- `CancelProjectDialog`'s **Settle and cancel** — only when the cancel moves money (a refund or a
  Fair Exit settlement, Decision #467); one that moves nothing is a plain `danger` confirm;
- `PaidRevisionPayDialog`'s **Pay from wallet**, or **Pay by card** when the quote's `walletCovers`
  withholds the wallet (O·WP6; the card path's own commit is the `StripeElementPanel` Pay), and
  `BuyNowModal`'s **Buy now · €X** (Decisions #404, #430);
- the DM context drawer's **Fund escrow & confirm seat** — both the `fund_escrow` link and the
  `confirm_seat` Button;
- the project board footer's **Checkout N** pill (`.brd-rig__action--accent`, a feature-local
  control that takes the accent's zero tonal step and an inset `--on-accent` ring on hover and
  press, B.12.4, Decision #424);
- a business checkout's short-pool **Add money** (`.cko-gate__add`, an anchor in the accent pill's
  classes) — it starts the business wallet's top-up and returns to the checkout (Decision #243). The
  same gate's **Request approval** and its dialog's **Send request** are tier 3: they file a request
  and move no money (Decision #243 (h), ruled by the owner 2026-10-17: the one stated exception to
  "every commit of the checkout" above). Either
  fill is the payment step's commit while it renders: the rail's Buy Now is then not rendered at all
  (`gateTakesCommit`), as for a pending card step (B.8.2), and the rail keeps its pay notice
  (`PayGateNotice`, Decision #431);
- a business's setup step **Add money**, on Home acting as the business (`HomeSetupChecklist`, its
  tone from `setupCtaTone`) — it opens the business wallet's top-up (Decision #248). The console
  Overview no longer draws that checklist: its Readiness Score pill's next step is a text link, never
  a fill (Decision #715). It is tier 1 only
  as the list's ONE fill, the viewer's next step; any other open step's row carries no control, so
  the list never holds two fills or two ambers (`entityChecklist`, unit-tested);
- Settings → Verification & payouts' **Set up payouts** / **Continue setup** — the start of the
  personal Connect account money is transferred to, and only while it is the page's one next step
  (`nextVerificationStep`); otherwise, and as **Update payout details** on a verified account, it
  is tier 4. This widens the tier-1 test above by owner ruling (Decision #225): the identity check
  and a business's KYB on the same page stay tier 3;
- `/admin/ledger`'s `CardRefundDialog` **Refund to card** (FBP MR3, Decision #464) — the operator's
  commit of money going back to a card. The table row's **Refund to card** and the lookup's **Find
  payment** only open the dialog, so they are tier 4;
- `/pricing`'s **Choose {plan}** on the emphasised plan (`PlanCommit`, and a guest's sign-in Choose in
  `PlanColumn`): it starts Stripe Billing Checkout (SBP S4; owner ruling, Decision #619 (a)). Every
  other plan's Choose, **Change plan** and **Manage plan** are tier 4, neutral outlined.

**Commits that stay tier 3 — the "never borrowed" sentence, worked.** Wallet configuration commits
(the payout schedule, recurring-deposit setup, spend request, income smoother, Save card), the
spend-approval **Approve**, **Accept Submission** and **Publish** commit a setting or a workflow
step, not a payment in flight, and keep `severity="primary"`. A business console's Verification
module's one action (_Verify {business}_, _Continue verification_ or _Verify again_) is tier 3 for
the same reason (Decision #242, #225 (A)). A team's or business's **Publish**
(Decision #248) keeps it and never drops to a utility: it is the one filled commit in Settings' page
head (`ConsoleCommit`, since Settings has no header band — Decision #715) on every section while the
entity is a draft (Decision #713 moved a business's off the Overview, whose Readiness Score's Go live
step now links to Settings), and its Lifecycle section says the one-way
consequence beside it. One money-releasing commit, and its
opener, are held non-amber by a component, not by the rule: `ConfirmDialog` / `ConfirmPopup` type `acceptSeverity`
as the shared `Severity`, so _Approve and release_ (`ApproveStageDialog`) cannot take `accent`, and
its opener _Approve Stage_ (`SubmissionActionBar`) stays beside it for consistency (Decision #157
flag (o)). _Book this slot_ (`EventModal`) is no longer a listing's purchase: the schedule leaf it sat
on beside the lane's _Book session_ is retired and `/view/[id]/schedule` 308s to the listing, whose lane
books (Decision #411, superseding flag (q) and S-40). It lives only on `/[handle]/availability`, where
it asks for a discovery call through the call request (`ConsultationModal`) and sells nothing.

**Tier 1 is `<Button severity="accent" rounded>`.** The severity sets the colour only; the pill comes
from `rounded`. `accent` is `filled`-only by type — `ButtonAccentTone` admits only `variant?:
"filled"` — because tier 1 is a FILL: an outlined, text or link accent would be indistinguishable
from `--on-surface` ink and would read as a neutral control, not a commit (Decision #424). A native `<button>` or `<a>` that must carry a ref or an `href` (the profile's Hire,
the basket's Proceed to Checkout, the drawer's fund link) wears the same class set,
`ui-button--accent ui-button--filled ui-button--rounded`, with no local colour overrides.

**Tier 4 is `<Button severity="neutral" variant="outlined">`.** `neutral` is the second Button-only
severity, typed through `ButtonNeutralTone`, which requires `variant: "outlined"` — a neutral
`filled`, `text` or `link` does not compile, because a neutral fill would read as tier 2.
`button.css` sets `.ui-button--neutral { --btn-accent: var(--on-surface); --btn-on: var(--surface) }`
and `.ui-button--neutral.ui-button--outlined { border: var(--hairline-strong) }`; hover is the
`outlined` variant's own `--tint-soft` lift in `--on-surface`. A native element wears
`ui-button--neutral ui-button--outlined` (the profile owner rig's Settings `<a>`). Whether every
`outlined` turns neutral, or only utility actions do while a severity-tinted `outlined` keeps the
weight table's "real alternative" row, is open as flag (l); until it is ruled, utility actions take
the neutral severity and the weight table's `outlined` row is unchanged. `--hairline-strong` is the
existing border shorthand (`1px solid var(--hairline-strong-color)`, §A.3), used as-is, never
re-mixed.

**B.8.2 One filled action per view — and per overlay.** A view's primary action is singular by
definition; the moment there are two, neither is primary and the user reads a fork. The cap counts
**per rendered region a user is deciding within** — a page body, a modal, a drawer, a footer rig
each get one. It does **not** count a `filled` button that is mutually exclusive with another by
render condition (a Publish that swaps to a Pause is one button in two states, not two buttons).

**Right** — `apps/web/features/catalogue/islands/ListingActionRig.island.tsx`: the listing
workspace's footer rig (Decision #304), where exactly one action is `filled` — Publish, icon and
text. Until `publishReadiness` clears it shows a lock, stays focusable but `aria-disabled`, and its
portal `Tooltip` lists what is missing; a press takes the seller to the section that fixes the first
line. Every secondary — Duplicate, Delete (present only while no buyer has engaged, Decision #221),
Archive, and Pause on a live listing — is a tier-4 neutral `outlined` circle with an `aria-label`, a
portal `Tooltip` and `.ui-hit` (§B.8.5). On a published listing the rig holds no fill at all. The save
status — a pip and meta text, with Save now · Retry · Resolve as an underlined text action — sits
at the start, so saving and publishing read together.

**Right** — `apps/web/features/workspaces/components/InviteQueue.tsx:147-236`: four repeated row
actions all `text` (severity distinguishing accept from the rest), and the one utility action
`outlined`. A repeated action is **never** `filled` — a column of filled buttons is a column of
noise, and it makes the row's _content_ the least prominent thing in the row. Two queues fill their
first row's commit and no other; that is logged as a conflict awaiting a ruling (Part F.9).

**Right** — the workspace roster's one create (`/teams`, `/businesses`; Decision #245 (k)). Beside
the lane, the tier-2 create is the lane's `LaneCreateButton` and the footer rig's New is a tier-4
utility. Below `--bp-md` the frame takes the lane off-canvas, so the rig's New becomes the tier-2
`<Button structural rounded>`, or, where the plan admits none, the rig shows the lane's reason as
meta text. Beside the collapsed rail, which keeps the create but has no room for the reason, the rig
shows the reason too (`rigLayouts`, `rig-model.ts`). Every layout is in the markup, and the
stylesheet paints one with the frame's own lane query, `@media (max-width: 767px)` copied as
`middle-nav.css` writes it: a `rem` copy would split from the frame's `px` at any browser default
font size but 16px. It is one create in two places, exclusive by render condition: at any width and
any default font size the reader never sees two tier-2 creates, and never sees none while the plan
admits one.

> **One fill per region, with no hue-ranked exception (Decision #424, retiring #157 (E)).** Decision
> #157 let a terminal commit and a structural commitment both fill one region because amber and
> monochrome ranked them by hue. With tier 1 now the monochrome inversion the two are the SAME fill,
> so the exception is gone: where a region holds a terminal commit and a structural alternative, the
> commit is `<Button severity="accent" variant="filled" rounded>` and the alternative steps down to
> tier 4, `<Button severity="neutral" variant="outlined" rounded>`. The canonical case is the entity
> view's purchase card: the money verb filled, **Add to basket** outlined (§D.7.7). The profile
> action rig's teal **Hire** beside monochrome **Add to project** remains the one owner-directed
> exception scoped to `ProfileRig` (Decision #183 flag (a)), not a precedent; two fills of any other
> pair are the case the cap was written for, and remain a finding.

**Right** — `/checkout/payment` while a card step is pending (`cardStepPending`,
`apps/web/features/checkout/core/card-step.ts`: a `requires_action` result carrying a payment
handoff). The card panel's **Pay £X** is then the only tier-1 commit: the rail's Buy Now block is not
rendered at all, rather than rendered beside it, which also stops a second charge attempt
mid-handoff. Two tier-1 Pay buttons for one payment are the same-colour case, so one of them leaves
the DOM.

**B.8.3 Severity is meaning, never decoration.** Severity encodes what the action _is_ — it is not a
palette. Two rules follow:

- **An irreversible or destructive action takes `severity="danger"`, always.**
  `apps/web/features/workspaces/components/OwnershipTransfer.tsx:120` shipped "Transfer ownership" —
  an irreversible transfer of an entity — styled **identically to a safe primary**. The user's last
  chance to notice was the word "Transfer"; the interface said "this is the normal thing to do
  here." Now `variant="filled" severity="danger"`, a vocabulary the codebase already had and had
  simply not reached for. Read that as the general failure mode: the wrong severity is almost never
  a _misuse_ of the API, it is a _non-use_ of it. This rule and tier 1 of B.8.1 overlap on an
  irreversible but intended money movement — _Approve and release_, _Withdraw_, _Transfer_ — which
  the matrix makes amber; the wallet's movement commits ship as tier 1. Which rule wins is open as
  Decision #157 flag (p); the reading proposed there is that `danger` is for destructive or loss
  actions, and an irreversible financial commit the person intends is tier 1.
- **The destructive fill is the commit; everything that leads to it is `text` (Decision #342).**
  `variant="filled" severity="danger"` is the confirm's accept (`ConfirmDialog` / `ConfirmPopup`
  `acceptSeverity="danger"`, a removal dialog's footer) or a destructive action that commits with no
  confirm and is its region's one fill (B.8.2). The control that OPENS that confirm, and every
  repeated or secondary destructive action, is `variant="text" severity="danger"`: `--danger` ink at
  rest, the `text` variant's danger tint on hover, no border. The ink stays red at rest because a
  hover-only warning does not exist on touch. `outlined` danger is retired: Delete account…, Switch
  to client only, a team's Archive, Report no-show, a member's Remove, the catalogue batch Delete,
  the spend request's Decline and the booking rig's Archive confirm all moved to `text`. A loud
  opener makes the riskiest path on a settings page the most prominent one. The fill belongs to the
  step where the person has already read the consequence. The fill is legal because `--danger` /
  `--on-danger` is the one status ramp held to the filled-control floor: light fill tone 42
  (6.00:1 under white), dark ink tone 10 (7.46:1), and `--danger` ink clears 4.5:1 on every surface
  in all four states. `theme-engine.test.ts` pins all three. `success` / `warning` / `info` keep the
  shared tones (3.17:1 in light), open as Decision #342 flag (a).
- **Do not invent a severity by re-tinting.** The severity pair block (`--x-accent` / `--x-on`) is
  hand-copied across `Button` · `Badge` · `Tag` · `Alert` · `Message` · `Toast`, so a wrong pair
  appears **six times, not once**. `secondary` once paired with `--on-surface` and measured **2.67:1
  light / 1.32:1 dark**; `info` was aliased to `--secondary`, so the generated blue ramp rendered
  nowhere and two severities were visual duplicates. When a severity or ramp changes, all six
  components are in scope for that PR. The rule covers the seven shared severities only: the two
  Button-only rows below exist in `button.css` alone and are not hand-copied anywhere.
- **`accent` and `neutral` are Button-only severities (Decision #157).** Each names a tier of the
  Interaction Matrix (B.8.1) — `accent` the terminal commit (tier 1), `neutral` the utility action
  (tier 4) — not a state, so neither has a meaning on `Badge` · `Tag` · `Alert` · `Message` ·
  `Toast`: an amber tag or alert would borrow tier 1 outside a financial flow and put a fill where
  §B.11.6 forbids one. Neither is in the shared `Severity` union
  (`packages/ui/fields/types/mod.ts`) those five components read; `Button` takes the wider
  `ButtonSeverity` (`Severity | "accent" | "neutral"`), each Button-only member narrowed to its one
  legal variant (`ButtonAccentTone` → `filled`, `ButtonNeutralTone` → `outlined`), and the other five
  severity pair blocks have no row for either. Components that forward a severity to an inner
  `Button` keep the shared type: `ConfirmDialog` / `ConfirmPopup` `acceptSeverity` is `Severity`, so
  a financial commit hosted in one cannot be amber — widening it to `ButtonSeverity` with an
  accept-`rounded` hook is open as Decision #157 flag (o).

**B.8.4 Shape.** `rounded` is the **pill** (`--radius-full`) and is a _shape_, reserved for
chip-like and floating controls; it is deliberately not multiplied by `--radius-scale` (§A.3). Every
other button reads the radius ramp **at its own size** — a `sm` button is not a `lg` button's corner
on a smaller box. `Button` and `ToggleButton` shipped a fixed `--radius-base` at all three sizes,
which is why an `sm` control read visibly rounder than its neighbours. `raised` is a **response**
(hover / drag / active), never a resting state — the same rule §B.9 applies to `Card`. Tier 1 of the
Button Interaction Matrix (B.8.1) is the one place the pill is part of an action's identity rather
than a surface's choice: a tier-1 terminal commit is a pill wherever it renders (Decision #157) —
and since Decision #424, when tier 1 and tier 2 share one fill, the pill is what tells them apart.
Tier 1 does not by itself license `rounded` for any other tier; a pill elsewhere stands on its own
justification — a surface's recorded choice (the §D.7.7 rigs, the §C.1 `LaneCreateButton`) or the
chip-like / floating rule above, under which an icon-only control (a tier-4 Message or Follow
circle) may be round.

> **Scoped exception — the checkout surface (owner-approved, 2026-08-10).** Every CTA and quiet
> action across `/checkout`, `/checkout/details`, `/checkout/payment` and `/checkout/confirmation`
> takes the pill, because the flow's design draws them that way consistently and a single rounded
> rectangle among them reads as a mistake rather than as a distinction. This is a **surface**
> decision, not a relaxation of the rule: the pill still means nothing semantically, it is still not
> multiplied by `--radius-scale`, and it does **not** extend to any other surface (tier 1 of B.8.1
> excepted). A control outside the checkout that wants `rounded` still has to earn it by being
> chip-like or floating. The flow's three dialogs — confirm-and-pay, Save details and Add payment
> method — are inside the exception: their footers pill both the commit and the Back / Cancel escape
> hatch (they took the size-based radius before). Logged in
> root `CLAUDE.md` §8 Decision #70.
>
> **The checkout's commit colour (Decision #153, amended by Decision #157).** Every COMMIT on the
> flow — Continue, Buy Now / Pay, the confirm-and-pay dialog's Pay, Save details and both Add-card
> actions — is `<Button severity="accent" variant="filled" rounded>`: the **global accent pair**
> `--accent` / `--on-accent` (§A.1.2), tier 1 of the Button Interaction Matrix (B.8.1) by the tier-1
> test there — each is a commit inside a financial flow, whether or not that one press moves money
> (flag (j), ruled this broad way by Decision #337, ruling E3 D-13). The basket summary's **Proceed to Checkout** link (`bsk-summary__cta`),
> the act that starts the flow, wears the same class set (`ui-button--accent ui-button--filled
> ui-button--rounded`); it was `ui-button--warning`. The surface's private `--checkout-commit-bg` /
> `-fg` / `-pole` tokens and the `.cko-commit` class are **deleted**; what they proved — a
> commit pair whose label contrast never falls with pressure (§B.12) — moved into the token layer,
> where `theme-engine.test.ts` pins it (the pair itself became the monochrome inversion in Decision
> #424).
> `checkout-commit-tokens.test.ts` is gone with the tokens; `checkout-commit-tier.test.ts`
> (`apps/web/features/checkout/core/`) now covers the markup contract — no private commit token or
> class, no warning-ramp commit, every commit an accent filled pill, and the card-step rule of B.8.2.
> The colour is no longer a checkout exception; the **pill** above still is (Decision #70),
> unchanged.
>
> **The basket footer band defers to the summary card.** On the basket step the band's **Checkout**
> pill is tier 5 ghost — `ui-button--text`, ink `--btn-accent: var(--on-surface)`, no underline —
> not a filled link: it duplicates the summary card's tier-1 commit, and the region holds one fill.
> The band's other ghost actions take the same `--on-surface` ink and hover tint, not `--primary`;
> `danger` toolbar actions keep their hue. The footer rig types its commitment as
> `CtaTier = "accent" | "ghost"`, defaulting to `accent`, so `warning` is no longer a rig commit ramp.
> The band's **Total** yields too (Decision #434): wherever the summary card is a sticky column (the
> rig's `cko-rig` container ≥ 58rem, the same content box `.bsk` measures) the band prints no figure,
> and below that, where the card falls beneath the lines, the band's Total and Checkout keep a
> figure and a route on screen while the reader is in the lines, and each yields while the card's own
> copy is wholly on screen (Decision #747): the Total by `visibility`, keeping the band's height,
> the Checkout by leaving the row. An engagement prints no Subtotal of its own; its rows are one line each
> (checkbox · title and stage · icon-only Save for later / Remove ghost buttons behind portal
> Tooltips, revealed on row hover or focus under `(hover: hover)` · price), and every basket
> thumbnail is a `ProgressiveImage` on the `--radius-base` corner with the kind glyph as its fallback.
> A set-session block's row is titled by how much of it is timed (**2 of 6 sittings scheduled**) and
> lists each chosen time beneath as plain Meta-register text (`Session 1` in `--text-secondary`, the
> time in `--on-surface`, `tabular-nums`), with "4 booked later" among its facts; the checkout rail and
> Buy now (`OrderLines`) state the same count and times. A block is never labelled by its first sitting
> alone (Decision #453).

**B.8.5 Icon-only buttons.** An icon-only button is a control with its label removed, not a control
without one. It must carry **all three**: an `aria-label`, a portal `Tooltip` (§B.6 — never a native
`title`), and a hit target of at least `--fld-hit` (24px, WCAG 2.2 AA 2.5.8) via `.ui-hit` where the
glyph box is smaller. The overlay family shipped close buttons in **four sizes and two shapes** (24
/ 28 / 32 / 36px; `--radius-sm` vs `--radius-full`), the 24px one failing 2.5.8 outright — which is
why the single `--overlay-action-size` now exists (§B.10). The glyph is **not** the hit target
(§B.7.3).

**B.8.6 Action order is fixed.** Secondary and destructive actions lead; the primary is **last in
the inline direction** (rightmost under LtR, and it mirrors for free under `dir="rtl"` because the
row uses logical properties, §A.6). Order is set with `justify-content`, **not** with a spacer —
three modal footers achieved `flex-end` only via an unconditional `flex: 1 1 auto` spacer
(`apps/web/features/projects/styles/ticket-modal.css:331`, `project-create-modal.css:442`,
`submission-review.css:523`), so they were one conditional render away from silently left-aligning
their actions. The ticket modal's is gone: `TicketFooter` orders a leading and a trailing group by
`justify-content` (Decision #414).

> **Merge gate.** A PR is not mergeable if it renders more than one `filled` button in a single
> decision region (other than `ProfileRig`'s owner-directed Hire + Add to project, B.8.2), fills a
> button from outside its Interaction Matrix tier (a tier-1 commit outside a financial / conversion
> flow, B.8.1's tier-1
> test — wallet configuration commits, spend-approval Approve, Accept Submission and Publish stay
> tier 3; a utility action that is not `severity="neutral" variant="outlined"`), puts
> `severity="accent"` or `severity="neutral"` on any component other than `Button`, styles an irreversible action without `severity="danger"`, ships an
> icon-only button lacking `aria-label` + `Tooltip` + a ≥24px target, uses `raised` as a resting
> state, or orders a footer's actions with a spacer instead of `justify-content`.

---

### B.9 Card Usage Policy (merge gate)

§B.4 says do not box non-interactive content. The card is the component most likely to break that
rule, because reaching for a card _feels_ like structure while actually being the absence of it — it
is the tool you use when you have not decided what the hierarchy is. This section is §B.4 applied to
the one component that most tempts you out of it.

**B.9.1 A card is warranted only when the content is a discrete, addressable object.** The test is
whether the content would still make sense **lifted out of the page** — a listing, a file, a member,
a message, a workspace. If it would not, it is a _section of this page_, and a section gets **§B.4
tier 1 + 3: spacing and a heading**, not a box.

**Wrong** — grouped, non-interactive content in a four-sided border, because the group needed a
name. **Right** — give the group a `--text-xs` uppercase label (§A.4's label register), a
`--space-6` gap above it and `--space-3` below, and let the type do the structural work. If that
still does not read, escalate to a **tonal step** (`--surface-1`/`-2`), and only then to a **single
hairline**. Reaching straight for the box skips three tiers that cost no ink.

**B.9.2 Cards do not nest.** A card inside a card means one of the two is not an object. The nesting
that actually shipped is subtler and just as banned — **a card inside an already-elevated surface**:
the file preview modal's sheet (`apps/web/features/projects/styles/attachment-modal.css`, before
Decision #162 rewrote it) gave `.fx-audio`, `.fx-code` and `.fx-doc` each
`background: var(--surface)` + `box-shadow: var(--elevation-low)`, inside `.fx-modal__media`
(tinted), inside `.fx-modal__panel` (`--surface`). **Three nested surface layers, two of them the
same colour, separated by shadow alone** — which is exactly the "wall of equal-weight bordered
boxes" §B.4 was written against, just built from shadows instead of borders. A panel is already a
surface; content inside it separates by spacing and tint, and the innermost thing is not a card. The
rebuilt modal is the worked fix: the stage is a solid `--bg` region, the aside a solid `--surface`
region, and the legacy fallback's audio, code and document views sit on the stage unboxed.

**B.9.3 One separation device per boundary — the budget.** A boundary gets **one** of: a tonal step,
a hairline, a shadow, or a radius+border. Not two, and never all four. The audit's clearest symptom
of an exhausted budget is a boundary carrying a tint _and_ a hairline _and_ an elevation, which
reads as three competing claims about how far apart the two things are.

**B.9.4 The variants, and why `filled` is the default.** `Card` ships `elevated` · `filled` · `flat`
and **defaults to `filled`** (`packages/ui/display/components/Card.tsx:63`). The default was once
`elevated` — the _most_ restricted variant — so every future consumer would have inherited a resting
shadow it never asked for. **Elevation means the surface is genuinely above its neighbours**: it
overlaps content, it drags, or it is lifted out of flow. `raised` is a hover/drag/focus **response**
and never a resting state. A tonal step is measured against the card's actual **parent**, not
against the page — `filled` on a tinted region needs a different step than `filled` on `--bg`.

**B.9.5 Interactivity is what licenses the border.** Per §B.4 tier 5, a full contour declares "you
can act on this." The `kanban` sub-path is the reference implementation of the pair: **columns are
non-interactive containers** (tonal tint + a single hairline, no box) while **cards are
interactive** (surface + radius + resting elevation). If a card family carries a full border, a
reviewer is entitled to ask what happens when it is clicked; "nothing" is a finding.

**B.9.6 A card family declares no geometry.** Padding, gap, corner and media proportion come from
the §A.3 card rhythm tokens (`--card-pad`/`-media`/`-tight`, `--card-gap`/`-tight`,
`--card-radius`/`-media`, `--card-media-ratio`/`-square`). This is stated as law because the
alternative is measured: **`ui-card` currently has zero consumers in `apps/web` source** — all eight
feature card families hand-rolled their own container, and no two agreed (five body paddings, seven
radii, three media ratios). The token layer lives in `packages/ui/styles/index.css`, not in
`display/card.css`, specifically so a **server-rendered** card family can consume the contract even
where it cannot consume the component (component CSS reaches a page only through an island bundle).
A family that declares its own padding, radius or media ratio is a finding regardless of whether it
imports `Card`. **`apps/web/utils/design-tokens.gate.test.ts` enforces this contract (Decision #341,
ruling E3 Q6):** a block whose name contains `card` reads its padding, corner and media proportion
only from the `--card-*` tokens, at a zero baseline, so `Card` stays the reference implementation
and no family has to migrate to it.

**B.9.7 Zero cards for static content — the anti-card rule.** §B.9.1 gives the test; this states the
consequence for the surfaces that fail it most. **Plain prose, a stage breakdown, a scope checklist,
a specification ledger, a set of key–value facts and a reviews summary are never wrapped in a card.**
They are sections of the page they are on: none of them would mean anything lifted out of it, none
of them is addressable, and none of them can be acted on. They get a §B.4 tier-1 + tier-3 treatment —
asymmetric spacing and a section header — and nothing else.

The failure this bans is compound, not cosmetic. A card around a scope list inside a card around a
stage inside an elevated panel produces **three surfaces, two shadows and up to twelve borders on
one screen**, and the reader's eye has no way to tell which enclosure is the meaningful one because
they all look equally deliberate. That is the "boxed-in" weight §B.4 was written against, arriving
by a different route: not one bad decision, but the absence of a decision repeated at every level.

**A list of objects is one card each, never a card around the list.** A grid of listings is N cards
on the canvas; it does not also get a container card. The grid is expressed by the grid, and the
section by its heading.

**B.9.8 A checklist is glyph + text, not a row of boxes.** Deliverables, inclusions and scope items
render as an unboxed list: an `Icon` (`check`) in the brand (`--primary`), the item in Body
register, one row per item at `--space-3`. No per-row surface, no per-row border, no per-row chip. The check glyph is the
only ink the row spends, and it is doing the work a box would have done worse.

> **Merge gate.** A PR is not mergeable if it boxes non-interactive grouped content where spacing +
> a heading would read, nests a card inside a card or inside an elevated panel, wraps prose / a stage
> breakdown / a scope checklist / a spec ledger in a card at all (§B.9.7), puts a container card
> around a list of cards, renders a checklist row as a box or a chip (§B.9.8), spends more than one
> separation device on a boundary, uses `elevated`/`raised` as a resting state without genuine
> overlap, or declares card padding / radius / media ratio locally instead of reading §A.3.

---

### B.10 Overlay Family Contract (merge gate)

A consistency audit of the twelve overlay siblings scored the family **21/40** and found it was not
a family: **five radii**, **two separator token families**, **six scrim recipes**, **seven ad-hoc
dialog widths**, **six right-drawer widths**, **five header-density systems** (bar heights running
~40→64px within one behavioural class), and **zero adoption of the type ramp** — `grep` for
`--text-*`/`--fw-*`/`--leading-*` across all fourteen sheets returned nothing. Border presence was
_inverted by layer_: every package panel had a full four-sided border, every app modal panel had
none, so the same role read bordered or borderless depending on who built it. This section makes the
family one object.

**B.10.1 Two tiers, two geometries.** Every overlay resolves to one of two tiers, and the tier fixes
the geometry:

| Tier                  | Members                                                          | Radius                | Seam         |
| :-------------------- | :--------------------------------------------------------------- | :-------------------- | :----------- |
| **Anchored / system** | Popover, Tooltip, ConfirmPopup, Toast, Message, Alert, HoverCard | `--overlay-radius-sm` | `--hairline` |
| **Workspace**         | Dialog, Drawer sheet, DraggablePopover, the app modals           | `--overlay-radius-lg` | `--hairline` |

Size comes from `--overlay-w-sm/md/lg/xl/full` and `--overlay-h-md/lg`, **each carrying a viewport
term** so a panel can never exceed the window — the old `attachment-modal.css` shipped
`block-size: min(860px, 100%)` with no viewport term and stood taller than an 800px laptop window
(the rebuilt preview modal is `--overlay-w-full` × `--overlay-h-lg`, Decision #162; below `--bp-md`
it goes fullscreen at `100dvh` with radius 0, a scoped and flagged exception to this token set on
the #161(C) inspector precedent — Decision #162 flag (e)).
`--drawer-w`/`--drawer-h` are the drawer's, and the Drawer now actually consumes them (it hardcoded
`min(22rem, 92vw)` while orphaning the defined token). **Seams are `--hairline` everywhere** — the
package layer drew them with opaque `--border-subtle` and the app layer with `--hairline` (20%
alpha) for the same job; `draggable-popover.css` used **both, in one component**. `.ui-dialog__body`
reads `--measure` (§A.4); without it a 48rem dialog rendered body prose at ~76ch.

**The app modals share one assembly, `useAppModal`** (Decision #341, ruling E3 Q17). An app modal
is a workspace-tier panel with a layout of its own rather than a `Dialog`: the ticket,
submission-review, event, asset-picker, drive, share, pre-submit, project-create, preview and
lightbox modals. Each keeps its markup and its stylesheet.
`useAppModal({ open, onClose, label | labelledBy, initialFocus?, returnFocus? })`
supplies the plumbing they used to assemble by hand: `usePresence`, `BodyPortal` (§B.10.4), the
`Backdrop` props (the press is `useBackdropPress`, §B.10.2), `useFocusTrap`, `useDismiss` and a
`useOverlayStack` claim. It returns the mount flag, the presence state, the stack claim (its
`zIndex` and `isTop`), the portal, the backdrop props and the panel's `ref`, `role="dialog"`,
`aria-modal` and label. Two rules are fixed, so no modal can get them wrong: the claim is in the
modal band (§B.10.3), so Escape closes the innermost layer first; and a pointer outside the panel
never dismisses, only a whole press on the scrim does. `dismissOnBackdrop: false` turns the scrim
press off for a modal holding unsaved work (an event being created, a picker with a selection),
and `presence: false` mounts a modal that has no transition (the ticket, whose host mounts it
only while it is open). The lightbox draws no scrim, so it spreads no backdrop props.

**B.10.2 The scrim is one recipe, and it is not the caller's choice.** `--scrim` (the darkest
neutral in **both** themes) at a per-theme `--scrim-tint`, `--on-scrim` for anything drawn on top,
blurred by the single `--scrim-blur`. `Backdrop` **no longer takes a `blur` prop** — how hard the
page dims is a property of "a modal is open", not of which component opened it, and while it was a
prop the package modals shipped 4px and all four app modals shipped 18px. The shared recipe was also
simply **wrong**: `backdrop.css:12` mixed `--surface` (≈ white in light mode) where the comment two
lines above prescribed `--on-surface`, so every modal dimmed the page with **white at 40%** — the
same hue as the panel above it, leaving separation to a shadow and a 4px blur. A scrim built from a
literal `#000` (`mobile-menu.css:36`, `site-shell.css:564`) is a finding for the same reason: it
does not exist in either theme's ramp.

**The one exception is a TIER, not a knob.** `Backdrop intensity="heavy"` (and `Dialog
backdropIntensity`) reads its own pair, `--scrim-tint-heavy` (per theme, dark heavier) and
`--scrim-blur-heavy` (the glass-chrome strength), and exists for exactly one meaning: *the page
beneath cannot be used right now*. The offline interstitial — a navigation refused because nothing is
stored for the destination — is that case, and the scrim says so before the copy is read. It is
chosen by what the modal means, never by which surface opened it or how important its author feels
it is; a second modal reaching for `heavy` because it "wants more focus" is the drift this rule
exists to stop, and is a finding.

**B.10.3 The z-class scale is a hierarchy, not a suggestion.** Page content `--z-base` < nav lane
`--z-raised` < sticky bands `--z-sticky` < site header `--z-nav` < the navigation progress line `--z-progress` (900, static: it never nests an overlay, takes a pointer or owns Escape — §D.11) < popovers `--z-popover`/
`--z-overlay` (1100) < modals/drawers `--z-modal` (1300) < draggable windows `--z-draggable` (1500)
< toasts < tooltips. `useOverlayStack(layer)` allocates from the class base, stepping above anything
already open, so an independent modal always outranks an independent popover **and** a dropdown
opened _inside_ a modal still stacks above it. Two rules keep it true:

- **No static `z-index` on an overlay.** `tooltip.css:14`, `toast.css:10` and `hover-card.css:14`
  (at **1100 — behind any Dialog**) opted out of the manager, and eight `fields/styles/*.css` sheets
  carried a literal `z-index: 1000` **with no portal at all**.
- **The counter must be bounded.** `useOverlayStack` releases only when the top claim is its own, so
  out-of-order teardown leaked 10 permanently and nothing reset when the last overlay unmounted;
  `DraggablePopover` incremented a module-global on every `pointerdown` and never released. In a
  shell that never full-page-navigates, both climb monotonically until **the documented hierarchy
  inverts** — a plain Popover outranking `--z-draggable`, then `--z-toast`, then `--z-tooltip`. The
  ceiling is derived from live claims, not accumulated.
- **A persistent window claims passively.** `DraggablePopover` (and `MoneyFlowPopover`, the chat
  pop-out and the dev windows built on it) takes a `passive` claim in the draggable band: it raises the
  ceiling, so a dropdown or message menu opened inside it steps above it, and touching it re-claims
  the top through `raise()`. It never takes `isTop`, so a modal open beside it keeps Escape (Decision
  #171). The old module-global counter, and the `calc(var(--z-draggable) + 1)` the message menus used
  to clear it, are gone.
- **The toast and tooltip bands are static by design.** `--z-toast` and `--z-tooltip` sit above every
  class the stack allocates, never nest another overlay and never own Escape, so `toast.css`,
  `tooltip.css` and the board/timeline notice strips keep a literal band, each with a comment saying
  so. A claim would only steal `isTop` from the dialog a tooltip is shown inside.

**B.10.4 Every panel must render through `BodyPortal`.** A `position: fixed` panel that merely stays
in the tree is not safe: the sticky middle-nav lane is a **stacking context** that caps its
subtree's paint order, it is `overflow: clip`, and any glass ancestor's `backdrop-filter` **re-bases
`fixed` onto that ancestor's box**. All three at once. The Dialog is the trap in its purest form —
`dialog.css:71-72,80` settles its enter transform to `scale(1)` and never to `none`, and **a
transform at rest is still a containing block for `fixed` descendants and a stacking context**,
alongside `overflow: hidden` — so every field dropdown opened inside a Dialog was simultaneously
re-based and clipped. The last hand-rolled holdout — a `position: absolute; z-index: 2` kebab menu
inside the preview modal's `overflow: hidden` panel (`attachment-modal.css`) — went with
Decision #162: its one item, Report, had no backend (§3 gate 11), so the menu was removed rather
than re-portalled.

**B.10.5 Motion may decorate, never encode.** Every panel transitions off `[data-state]`, animates
only `transform`/`opacity`, and settles with the enter transform cleared — which is why reduced
motion snaps to a **real static rule** in all twelve rather than freezing a half-drawn frame. That
architecture is the family's best decision and is not up for renegotiation. Its one failure mode is
the rule: **presence must never depend on a frame.** Resting CSS is `opacity: 0`, corrected only by
`[data-state="open"]`, while scroll-lock and focus-trap key off `mounted` — so a hidden or throttled
tab, which never services `requestAnimationFrame`, left a mounted, scroll-locked, focus-trapped,
**invisible** modal that never repaired itself. Every rAF flip therefore carries a **timer
watchdog**, and reduced motion opens in the same commit and skips the frame entirely. The same rule
governs CSS: the Toast countdown animates `transform: scaleX()` on a statically full-width bar,
never `inline-size` — a frozen clock previously parked the bar at 100%, claiming an infinite timer
while the toast expired on schedule.

**B.10.6 Focus-management checklist.** Every modal-behaving overlay satisfies **all seven**:

1. **Focus enters the panel** — and lands on the first meaningful control, not the close ×. Where
   the safe choice is a specific control, `initialFocusRef` names it (`ConfirmDialog` opens on
   **reject**).
2. **Focus is trapped on `document`, not the container.** A container-scoped `keydown` listener
   stops firing the moment focus escapes — which silently un-traps the overlay, and with
   `closeOnOutside: false` and no background `inert`, one background click was enough.
3. **The background is `inert` + `aria-hidden`.** Scroll-lock is not containment.
4. **Escape and the backdrop each dismiss exactly one layer.** Escape is owned by ONE `document`
   capture listener (`hooks/escape-stack.ts`) that hands each press to the most recently opened
   overlay only and `stopImmediatePropagation`s it — per-instance listeners ran in registration
   order, so a caller that forgot `enabled: isTop` let the LOWEST modal take the key. A modal with a
   scrim dismisses on outside clicks through its `Backdrop` ONLY (`closeOnOutside: false`): the top
   scrim covers every layer beneath, and `useBackdropPress` fires only for a press that starts and
   ends on the scrim itself, so a text selection or drag released over it, or the release of a press
   whose layer closed mid-gesture, never closes anything.
5. **Focus returns** to the trigger on close.
6. **The overlay is named.** `role="dialog"` without an accessible name announces _worse_ than no
   role; `Popover` and `ConfirmPopup` shipped unnamed. A confirmation is `role="alertdialog"`.
   A `headerTemplate` that carries controls passes `labelledBy` at its own title — otherwise the
   name is the whole header region, every action button's label included (Decision #151).
7. **Dismissal resolves to the safe outcome.** Escape and backdrop **reject**, never accept — the
   one thing the family already got right, and the one thing it can never regress.

**Focus is visible inside every overlay.** The product removes the focus ring by owner directive
(152a27a; `apps/web/styles/global.css`), but an overlay is exempt (Decision #171): a keyboard user in
a trapped panel has no page context to orient by. Every portalled overlay mounts under a
`[data-ui-portal]` host, and one rule there draws `--overlay-focus-ring` at `--overlay-focus-offset`
— a 2px `--fld-focus-fg` outline (6.25:1 dark / 6.93:1 light on `--surface`), widened to 3px
`--on-surface` under `data-contrast="high"`. An outline, not a shadow, so it never fights a control's
elevation and the panel's scroller does not clip it. The package's own close/action buttons
(`.ui-drawer__close`, `.ui-dialog__action`) spend the same pair, so the indicator travels with the
package into a project that never neutralised focus. A field's own inner focus target is skipped
(Decision #415): the `Select` and `MultiSelect` trigger buttons and the `DatePicker`'s date segments
sit inside a `.ui-field` wrapper that already draws the field's indicator (`--fld-focus-bd` plus
`--fld-focus-glow`), so the overlay outline on them was a second ring inside the first.

The same pair is the second scoped exception (Decision #176): the discovery controls a keyboard
reader pages through — the Explore rail arrows (`.ex-railbtn`), the card stretched links
(`.ex-card__link`), the sponsored promo slot (`.ex-promo--sponsored`) and the carousel arrows and
indicators (`.ui-carousel__nav`, `.ui-carousel__indicator`). A card link sits inside a rail scroller
that clips vertically, so its ring is drawn inside the card edge (`--overlay-focus-offset × −2`).

**B.10.7 Non-modal overlays are held to the parts that apply.** A `Tooltip` takes no focus
(correct); a `HoverCard` still needs **Escape** (WCAG 1.4.13) and must not point `aria-describedby`
at a node it also marks `aria-hidden="true"`. A `Toast` that carries an action needs a keyboard path
to it before auto-dismissal — see the deferred list, Part F.

**B.10.8 Density and the irreversible-action rule.** A panel already supplies its own padding and
its own scroll region; content inside it supplies neither again. The wallet's old drawer sheet
(`wallet-overlays.css`, deleted in the 2026-09-29 wallet rebuild, `501e173c`, Decisions #122–#124)
re-declared `padding: var(--space-5)` **and** `overflow-y: auto` inside `.ui-drawer__body`, which
already has both — 3rem of inline padding and **two nested scrollers on one axis**. A drawer that
lays out its own body today zeroes the package padding and keeps a single scroller
(`upload-drawer.css`, `explore-results.css`). And an irreversible action must never be able to
scroll out of view: the wallet's old `ConfirmMoveModal` island (deleted in the same commit) passed
its footer as **children**, so the "Confirm / Withdraw £X" commit landed inside the scrolling
`.ui-dialog__body` rather than the footer slot and dropped below the fold on a short viewport.
Footers go in the `footer` prop.

**The footer slot.** `Drawer` and `Dialog` both take `footer` (Dialog also `footerTemplate`). It
renders as the scroll body's **sibling** (`.ui-drawer__footer` / `.ui-dialog__footer`), `flex: none`
under a single `--hairline`, with `padding-block-end: max(var(--space-4), env(safe-area-inset-bottom))`
so a bottom sheet or phone-height drawer clears the home indicator. The slot supplies the seam and the
padding; what goes in it supplies neither again (the basket's `.bskd__foot` dropped its own hairline
and padding when it moved in). Pass the whole action block, totals included when they qualify the
commit:

```tsx
<Drawer visible={open} position="right" header="Basket" footer={<BasketFoot />}>
  {lines}
</Drawer>
```

A conditional footer may pass `false`/`null` — no empty hairline renders. The drawer's width is the
`--drawer-w` contract; `size` is for a genuinely different panel, never a per-feature retune (the
basket's `min(27rem, 94vw)` and the shell's `min(25rem, 92vw)` / `min(20rem, 88vw)` were removed).

**B.10.9 A second modal REPLACES the first — it never covers it.** When an overlay opens another (a
ticket opening a submission review, a review opening a file), the obvious implementation mounts the
second on top of the first. Do not. Every overlay in this system dims through a blurred `Backdrop`,
and a full-viewport `backdrop-filter` is the most expensive thing a browser can be asked to
composite each frame; stacking two multiplies that cost to make the lower surface unreadable anyway,
and leaves two focus traps arguing about Escape.

The contract is the `@projective/ui/overlay` **modal stack**: a chain where only the top frame
renders, and the frame beneath keeps its live UI state in a cache so returning restores the surface
the viewer actually left — the tab they were on, the tree node they had browsed to, where they had
scrolled — rather than a reset one. Three properties make it work and each is load-bearing:

1. **The state cache is not reactive.** A modal writing its scroll offset on every scroll event must
   not invalidate the frame list and re-render the host. The frames are a signal; the per-frame
   cache is a plain `Map` keyed by a monotonic frame id.
2. **Frames are keyed by that id, not by what they show.** The same ticket opened twice in one chain
   is two visits, and must not share a tab position.
3. **The chain owns its URL with `replaceState`, not `pushState` + `history.back()`.** The tempting
   design makes the browser's Back button close the overlay; measured, `history.back()` from a
   pushState entry was observed reloading the document, which destroys the chain and every cached
   frame with it. A Back that loses the work is worse than a Back that leaves the page. Replacing
   keeps the address bar honest — a link copied mid-review still addresses the submission — while
   making it structurally impossible for a traversal to tear the chain down.

**Both examples above are now built this way (Decision #162(E)).**

- **A ticket opening a file.** The ticket chain's `ticketStack` (`features/projects/core/ticket-view.ts`)
  carries a `"file"` frame beside `"ticket"` and `"review"`. A file clicked in a ticket's Attachments
  or Submissions tab is pushed as that frame and renders `AttachmentPreviewModal` with
  `frame={{ stack: ticketStack, uid }}` — the ticket's DOM is gone while the file shows, and popping
  the frame restores the ticket with its tab and scroll and refocuses the file it was opened from.
  Middle / Ctrl / ⌘-click still opens `/inspect` in a new tab. On a standalone chain `?tkv=` stays
  while a file frame shows.
- **A review opening a file.** `SubmissionExplorer` owns a per-surface
  `createModalStack<"review" | "file" | "presubmit" | "picker">()`; the review, the preview, PreSubmit
  and the asset picker render only as the top frame, never as sibling portals.
  `SubmissionReviewModal` keeps its rail selection, annotations and draft feedback in frame state (`useFrameState`, its mount reset guarded by
  `stack.has(uid, key)`), so a file opened from the rail and closed again returns to the unsaved
  review intact.
- **The preview modal is frame-aware.** With a `frame` it caches its own page index, aside, sheet,
  shortcuts and note draft per frame uid (aside scroll through `useFrameScroll`), and the stack — not
  the modal — owns dismissal; without one it behaves as a standalone modal. It draws one `Backdrop`
  as a frame exactly as it does alone, so a chain never shows two scrims.
- **A ticket opening the asset picker (Decision #162(E2)).** "From library" on a ticket's
  Attachments tab pushes a `"picker"` frame (`pushTicketPicker`, `ticket-view.ts`), and
  `TicketPickerFrame` renders `AssetPicker` with `frame={{ stack: ticketStack, uid }}`. The ticket is
  unmounted, the picker's own `Backdrop` is the one scrim, and dismissal pops the frame (`back()`,
  else `close()`). The picker frame copies the ticket's address (`ticketId`, `slug`, `standalone`,
  `mode`), and `addressingFrame` skips it as it skips a file frame, so `?tkv=` stays while it shows
  and Back closes the whole chain. `pushTicketPicker` refuses unless that ticket is on top and a
  mounted host renders picker frames for its posture (the file-frame host registry).
- **PreSubmit opening the asset picker.** "Add from your files" calls the host's
  `onOpenLibrary`; `SubmissionExplorer` records `PRESUBMIT_LIBRARY_TRIGGER` on the PreSubmit frame
  and pushes a `"picker"` frame that renders `AssetPicker` with `frame={{ stack, uid }}`. The picks
  land in the explorer's own `libraryPicks`, which stays mounted, so no handoff is needed. PreSubmit
  keeps its selected rail row in frame state, so the round trip returns to the row it was on.
- **The asset picker is a leaf frame.** Inspect and crop happen inside its own pane and "open raw"
  opens a new tab, so nothing ever covers it. Its folder, selection, inspect and crop state therefore
  live exactly as long as the component and are **not** frame-cached; it still resets on every open.
  Every awaited upload or link captures a session token, so one that lands after the frame popped
  still finishes in the library but is never picked, and the `/files` hub selection is restored when
  the picker closes **or** unmounts while open. A future picker that opens an overlay of its own
  moves its browsing state into `useFrameState` first.
- **A frame returns its result through the requesting frame's cache.** The frame that asked is
  unmounted when the answer arrives, so the picker's `onPick` writes the picks into that frame's own
  cache entry — `handOffPicks(stack, uid, assets)` under `PICKER_HANDOFF_KEY`, de-duplicated by id
  (`features/files/core/picker-frame.ts`) — and the restored frame reads and clears them once on
  mount (`takePicks`). The cache is the carrier because it is not reactive (the write re-renders
  nothing), it dies with its frame (a chain closed before the answer is read leaks nothing), and uids
  are per stack (`ticketStack`, the explorer stack and `eventStack` all count from 1, so a
  module-level map keyed by uid would collide). A requester that stays mounted beneath the chain
  needs no handoff.
- **Focus return has one mechanism.** The frame being replaced records a trigger under
  `FILE_FRAME_TRIGGER` (`features/projects/core/file-frame.ts`): a file id for a preview, a control
  token for anything else (`TICKET_LIBRARY_TRIGGER` = `"control:library"` for the picker). When the
  frame is restored, `useFileTriggerFocus` (`features/projects/hooks/useFileTiles.ts`) takes the
  trigger once and focuses it after the restored modal's trap has placed its own initial focus (one
  animation frame plus one task, with a timer fallback), and skips it if focus has already left that
  dialog; a token that is not a file resolves through `useFileTiles`' `locateTrigger`. A ticket being
  created leaves its title unfocused while a trigger is waiting. Do not add a second refocus path
  beside it.
- **Nothing is pushed over a ticket whose create is in flight.** `repointFrame` re-points only a
  ticket that is on top, so while a new ticket's save is in flight "From library" is disabled and an
  attachment opens in a new tab rather than as a frame.
- **A swap never unlocks the page.** `useOverlayStack`'s reference-counted body lock
  (`createScrollLock`, `packages/ui/hooks/scroll-lock.ts`, internal) releases deferred — two
  animation frames, with a timer watchdog for a tab that services none — and a claim arriving in
  between cancels the release. The lock is claimed in a layout effect, in the same commit that
  mounts the overlay, so a swap's incoming claim lands in the very task of the outgoing release and
  cancels it; a long task between the swap and paint (measured: 400 ms and 1 s injected) no longer
  lets the deferred release win, which it did while the claim waited for the post-paint effect.

Two piles remain and are flagged, not sanctioned (Decision #162 flag (v)): `NewConversationModal`
→ `ContactPicker` → `MediaCropPicker`; and the mobile profile `Drawer` → `PopoutChat` →
`ChatComposer`. A requester with no modal beneath it (a page's composer slot, a listing editor
section, the non-modal desktop `DraggablePopover`) keeps the global `openPicker` path.

> **Merge gate.** An overlay PR is not mergeable if it introduces a radius, width, seam token or
> scrim recipe outside this section, sets a static `z-index` instead of `useOverlayStack`, renders a
> panel without `BodyPortal`, encodes state in an animated property, fails any of B.10.6's seven
> focus items, or places a destructive/irreversible action anywhere it can scroll out of view.

---

### B.11 Anti-Tagification — the metadata containment rule (merge gate)

§B.9 governs the box around a *region*. This section governs the box around a *word*, which is the
same failure at a smaller scale and a great deal more common. A discovery and entity-view audit found
surfaces where a category, a delivery model, a skill, a turnaround, a file format, a language and a
timestamp were **each** wrapped in a pill — nine containers on one card, none of which could be
clicked. The reader is offered nine affordances and none of them is one.

**B.11.1 A chip is a control. Containment is a promise of interactivity.** A rounded fill with
padding around a short string is the same visual object as a button, a filter and a removable token,
because in this product it *is* those things (`Chip`, `Tag`, `SelectButton`, the catalogue's
facet chips). Putting metadata inside one asserts "you can act on this" and then refuses — the §B.4 tier-5
rule ("a full contour means interactive") applies to fills and pills exactly as it applies to
borders. If a reviewer asks what happens when a pill is clicked, **"nothing" is a finding.**

**B.11.2 Non-actionable metadata renders as inline text.** Category, sub-category, tags, delivery
model, turnaround, revision counts, seat counts, file formats, licence terms, language,
proficiency, location, read time and timestamps are **Meta register** (§A.4) — `--text-sm`,
`--fw-normal`, `--text-secondary` — set inline and separated by a middot with hair spacing:

```
Branding · Marketing · Pipeline · 3 revisions · 5–7 days
```

**`MetaLine` (`@projective/ui/display`) is THE way to render it** — never a hand-rolled join:

```tsx
<MetaLine items={["Owner", isPublic && "Public", { text: "4 members", tabular: true }]} />
```

`items` takes strings or `{ text, tabular?, title?, node? }` and drops falsy entries, so a
conditional fact needs no filter at the call site; `tabular` sets a changing figure in
`tabular-nums` (§A.4); `title` carries a fact's long form (a full date); `node` renders IN PLACE of
`text` when the fact is phrasing content rather than a string — a `MoneyView` pinned to its own
currency, a figure in its own isolating span — while `text` stays its plain form (an entry with no
words is still dropped). A `node` is inline content, never a control. A line of figures is
therefore `MetaLine` too, never a hand-copy of its markup (BU1 review: the business roster's Spent
cell and the business Finance head). `as` picks `p` (default) · `span` · `div`, and `size` the
Meta register's `sm` (default) or a dense row's `xs`. The separator is a real middot (`·`) in an
`aria-hidden` `.ui-meta-line__sep` span, in the line's own `--text-secondary` ink, with the items as
siblings so a screen reader reads a list rather than a sentence full of punctuation. It costs one
line, no fills, no radii, and it scales to any number of facts, which a pill row does not: pills wrap
into a ragged block whose height is unpredictable, which is why every card family that tagified its
metadata also had to hand-roll a height.

**B.11.3 The four things that ARE still allowed a container.** The distinction is not "short text"
— it is whether the containment is carrying a fact the text alone cannot.

| Allowed                        | Why                                                                                                        | Component                          |
| :----------------------------- | :--------------------------------------------------------------------------------------------------------- | :--------------------------------- |
| **A control**                  | It is clicked — a filter facet, a removable token, a segmented option                                       | `Chip` / `Tag` / `SelectButton`    |
| **A lifecycle status**         | The fill *is* the semantic channel (§A.1 role colours) — Draft, Paused, Disputed, Overdue                   | `Tag severity` / `.ex-status`      |
| **A required disclosure**      | It must survive an arbitrary photographic ground and be impossible to mistake for content — sponsorship, AD | glass token (§B.4.3 case 3)        |
| **A count that must not wrap** | A numeral whose neighbours would otherwise absorb it — unread, `+N` overflow                                | `Badge` / `OverlayBadge`           |

Everything else is text. **A status is a state that can change; a category is what a thing
permanently is** — that is the test when the two feel similar. "In review" is a status. "Branding" is
not, no matter how much it looks like one.

**B.11.4 Trust and promotional signals are inline composites, not badge rows.** A seller's standing
renders as one line: the `Avatar`, the name as a link, `RatingStars compact` (one star + the score),
then the derived signals — *Top rated*, *Fast replies*, *Available now* — as **subtle text links**
in the brand (`--primary`), each carrying a portal `Tooltip` (§B.6.4) that says what earned it. The signal is a
claim the reader may want to check, so it gets an explanation on demand; it does not get a fill,
because a fill makes six earned signals compete with the one lifecycle status that genuinely needs
the colour channel. Where a signal is inherently graphical — the verification crest — it is an
`Icon`, not a pill (§B.7.8).

**B.11.5 Two chips in a row is the smell.** One status on a card is a state. Two adjacent fills mean
at least one of them is metadata wearing a control's clothes. Reviewers should read a chip row
right-to-left and ask of each: *is this clicked, is this a lifecycle state, is this a legal
disclosure, is this a numeral?* The first "no" is the finding.

**B.11.6 A permitted container is still a solid fill (owner directive, 2026-10-09).** A chip or tag
that earns its container under B.11.3 fills it with a **solid tonal step** — `--surface-1` /
`--surface-2` for a neutral control, the role's own generated ramp tone for a lifecycle status —
never a semi-transparent brand wash (`rgba(primary, .15)`, `color-mix(… var(--primary) …,
transparent)`). The prohibition is the same one §B.4.2 states for active navigation rails and
middle-nav lists, and for the same reasons: the wash is unmeasurable over whatever it lands on, it
compounds when a tag sits on a tinted card, and a teal tint on a tag reads as the brand making a
claim the tag is not making.

> **Merge gate.** A PR that wraps non-actionable metadata in a pill, chip, tag or badge — or that
> ships two adjacent non-interactive fills on one row — is not mergeable. The fix is inline Meta-
> register text with middot separators, not a smaller chip. A permitted chip or tag whose fill is a
> translucent `--primary` wash is not mergeable either (B.11.6).
>
> **One scoped exception (product owner, 2026-09-10 — §8 Decision #96).** The public profile's
> context bar renders its **Skills** and **Languages** as monochrome, borderless pills (`.pf-tag`:
> `--surface-1` fill, `--text-secondary` ink, `--text-xs`). Skills are CONTROLS — each is a link
> into the Explore search for that skill — and are compliant on their own terms. Languages are not
> clickable and are the one non-actionable row on the platform permitted a fill, by the owner's
> explicit direction for that surface's editorial cluster. The pills are achromatic and identical in
> shape, so the exception does not smuggle a status colour in; it is recorded here so it is not
> generalised to a card, a lane or any other surface, where B.11.2 stands.
>
> The same bar's **availability status is not a container.** It is unboxed text led by an inline
> dot that differs by shape as well as by word: _Available_ draws a solid `--on-surface` dot beside
> `--on-surface` text at `--fw-medium`; _Away_ a hollow `--on-surface` ring beside `--text-secondary`
> text at `--fw-normal`. The sticky header band's pip matches. The dot stays achromatic under
> Decision #96's monochrome profile chrome — no `--success` for Available, and no `--warning` for
> Away, which would also collide with the amber commit (Decision #157 flag (a)).

---

### B.12 Button Feedback & the Contrast Invariant (merge gate)

§B.8 governs **which** button an action gets. This section governs what a button does when a person
actually touches it, and what its label is guaranteed to measure while they are looking at it. The
two belong together because they fail together: a control that does not acknowledge a press invites a
second press, and a control whose label thins out under the cursor is hardest to read in exactly the
moment it is being read.

> **Numbering note.** This is **§B.12**, not §B.11. §B.11 is Anti-Tagification and is referenced by
> name from root `CLAUDE.md` §3 gate 7 and §9, from Part E's "six component laws", and from Part F.
> Renumbering it to make room would have silently redirected five live cross-references.

**B.12.1 Scale-compression baseline.** A pressable control compresses under the pointer:

```css
transform: translateZ(0) scale(var(--btn-press-scale)); /* 0.97 */
transition-duration: var(--dur-press); /* 50ms in; --dur-fast out */
```

Icon-only controls take `--btn-press-scale-icon` (0.92) instead. The deeper step is not decoration:
compression is read **relative to the control's own size**, so 3% off a 96px button is ~3px of travel
while 3% off a 32px square is under a pixel and reads as nothing. The press-in is deliberately shorter
than the release — a press should land under the finger and settle on the way back; equal durations in
both directions read as a twitch. The resting `scale(1)` is **declared**, not implied: a transform
that exists only in `:active` animates from `none`, which is not interpolable with `scale()` in every
engine, and the return then snaps instead of easing.

Reduced motion sets `transform: none !important` under **both** `@media (prefers-reduced-motion:
reduce)` **and** `[data-motion="reduced"]`. These are two different populations — one reads the
operating system, the other is this product's own in-app overlay (§A.5), which a user can set without
touching an OS setting. Zeroing the duration is **not** sufficient, and that is the mistake to avoid:
the token layer already zeroes every `--dur-*` under the media query, which removes the animation but
leaves the compression, so the button still jumps to 97% instantly — which is the motion the setting
was turned on to avoid. The press stays legible through the tonal shift, which is not motion.

**B.12.2 The contrast invariant.** A filled control's label is `--on-<role>` on a `--<role>` fill, the
single most repeated colour relationship in the product. **Every filled pair must measure ≥ 4.5:1 in
every mode and contrast state; a mode-adaptive pair must reach ≥ 7:1 in dark; and the high-contrast
overlay must never narrow a pair.** All three are pinned by test in
`packages/ui/system/core/theme-engine.test.ts` — not asserted in prose, because this relationship
failed silently for months and reading the stylesheet never revealed it.

For a pair free to re-tone per mode, the mechanism is that the role and its `on-` partner must
**straddle mid-tone**. Dark `--primary` / `--on-primary` was once written `fg(55)` / `on(98)` — both
tones _above_ mid — and measured **3.57:1**. Worse, `fgTone` widens a fill upward in dark mode while
`onTone` widens an `on-` role downward, so the two **converged** under `data-contrast="high"` and
measured **1.75:1**: the accessibility setting made the product's most-used control unreadable, the
exact inverse of its job. `--secondary` and `--tertiary` were always written straddled and measure
**7.72:1**, and **14.55:1** under high contrast.

> **The brand pair is exempt from the 7:1 rule, because it is exempt from re-toning.** `--primary` /
> `--on-primary` are mode-invariant by product decision (§A.1.1): one colour in all four states,
> `#007680` on `#ebfdff`, **5.13:1** everywhere. A pair that cannot re-tone cannot straddle in both
> directions, so it is held to the AA floor and to the 3:1 non-text floor against every surface — not
> to AAA. Demanding 7:1 of it would be demanding the thing brand invariance forbids.

> **The accent pair is held to the whole rule — and it is fixed-polarity.** `--accent` /
> `--on-accent` (§A.1.2) re-tones per mode, so unlike the brand pair it owes all three clauses:
> **5.77:1** light, **7.39:1** dark (≥ 7:1), **7.07:1** and **11.63:1** under `data-contrast="high"`
> — wider in both modes, never narrower. Its polarity, however, does not flip with the theme (light
> fill, dark ink, always), so it neither straddles through `fg()` / `on()` nor blends toward
> `--btn-shade`: its widening is written per side, and its hover and press blend toward a
> mode-invariant LIGHT pole (§B.12.4). All four ratios join the pinned set in `theme-engine.test.ts`.

> **Ink is locked at the token layer, never by a literal.** Enforcing the invariant as a hardcoded
> `color: #fff !important` would break **§D.7.7**, the inverted conversion-lane CTA, which is itself a
> merge gate and works by overriding `--btn-on` — and after §A.1.1 it would be wrong on its own terms,
> since the brand ink is a resolved token rather than white. The base rule stays `color:
> var(--btn-on)`; the guarantee lives where it can be measured.

**B.12.3 Zero layout shift.** An interaction may move `transform`, `box-shadow`, `background`,
`border-color` and `color`. It may **not** move `padding`, `margin`, `inset`, `border-width`,
`block-size` or `line-height`. Those resize the box, and a control that resizes on hover drags its
neighbours with it — on a footer rig or a toolbar the whole row reflows under the cursor that is
trying to hit one thing in it. `transform` and `box-shadow` are composited and reserve no space, which
is why they lead the permitted set. A border that appears on hover is the common violation: give it a
resting `transparent` border of the same width and recolour it — which is a real channel, and the one
the brand button spends (§B.12.4).

**B.12.4 Tonal blending, its direction, and when a control cannot afford it.** Hover shifts the fill
by **8%**, active by **12%** — the §B.4 tint ramp (`--tint-soft` → `--tint`) reused rather than
re-invented, so a button's hover reads at the same strength as every other hover in the product.

The blend runs **toward `--btn-shade`** (`--on-surface`), and the direction is load-bearing. Mixing
toward the button's own ink walks both sides of the pair together: measured, a light-mode primary goes
from 5.13:1 at rest to **4.42:1 on hover and 4.12:1 pressed** — under the AA floor, in the state a
reader spends the most time in. `--on-surface` is the pole opposite the _page_, so for any role whose
polarity follows the theme it is also away from the ink, and contrast _rises_ with pressure:
`--secondary` runs 7.72 → 7.91 → 8.00 in dark and 6.13 → 6.69 → 6.99 in light.

**The accent takes the zero step (Decision #424).** Tier 1 is the monochrome inversion (§A.1.2):
its fill IS `--on-surface`, the default pole, so the default blend would be a no-op that reads as a
dead control, and a blend toward any other pole walks the fill toward its own ink. `.ui-button--accent`
therefore carries `--btn-mix-hover` / `--btn-mix-active: 100%` and draws its hover on the border
channel — a 60% `--on-accent` ring at the width the base reserves as `transparent` — exactly as the
structural tone and the brand do; the press is the shared scale compression. Both ratios are
untouched by pressure, at 17.14:1 / 13.83:1 resting (21.00:1 / 17.85:1 under high contrast), and the
fill clears 3:1 on every surface, so the waiver the amber needed (Decision #157 flag (b)) is closed
rather than carried. A feature-local accent control spends the same channel: the project board
footer's `.brd-rig__action--accent` keeps its fill on hover and press and adds an inset `--on-accent`
ring (`box-shadow`, the rig's controls have no border), and the entity view's navigating `CtaLink`
(`a.evp-cta__btn--accent`) does the same.

So the button family has **two pole rules**: `--on-surface` with the 92% / 88% steps for a
theme-following role, and a zero step with the border-channel hover for a fill that has nowhere to
move — the mode-invariant `--primary` (below), the structural tone and the accent.

> **A control with no contrast headroom spends a different channel — it does not spend the last 0.03.**
> The brand fill is mode-invariant (§A.1.1), so the single value it has must be readable under a
> near-white ink *and* findable on a near-black page at once, and in dark it clears both only just:
> 5.13:1 against its ink, **3.05:1** against `--surface-3`. Measured, neither direction is available.
> Darkening toward `--scrim` lifts the label but drops page visibility to 2.69:1 hovered and **2.51:1**
> pressed, under the 3:1 non-text floor. Lightening toward `--on-surface` lifts visibility but drops
> the label to 4.53:1 at 8% and **4.29:1** at 12%. The 8% step passes by 0.03, which is a rounding
> artefact rather than a margin. So `--primary` carries `--btn-mix-hover: 100%` / `--btn-mix-active:
> 100%` — a zero luminance step — and draws its hover on the **border**, a channel with no bearing on
> either ratio, at a width the base already reserves as `transparent` (§B.12.3). The press is carried
> by the scale compression every button shares. The rule this generalises: **when a state cannot be
> afforded in one channel, move it to another; do not shave a floor.**

`filter: brightness()` is **not** an acceptable substitute and was removed from the base button. It is
applied to the rendered element, so it darkens the label and the icon by exactly as much as the fill;
both sides move together, contrast is preserved only by luck, and the result cannot be measured
statically at all, because it depends on whatever the fill happened to resolve to.

> **Merge gate.** A PR is not mergeable if a pressable control gives no press feedback, or gives it by
> a means other than `transform`; if an interaction moves any box-model property; if a hover or active
> state lowers a filled control's label contrast or drops its fill under 3:1 against any surface it can
> sit on; if a filled pair measures below 4.5:1, if a mode-adaptive one measures below 7:1 in dark, or
> if any pair narrows under `data-contrast="high"`; if `--primary`/`--on-primary` differ between any
> two mode/contrast states; if `--accent`/`--on-accent` flips polarity in any state or blends its
> hover or press toward its own ink; or if press feedback survives either reduced-motion channel. The
> light `--accent` fill — **2.42–2.97:1** at rest across `--bg` and `--surface` … `--surface-3`,
> falling to **2.11:1** pressed on `--surface-3`, unchanged under high contrast (§A.1.2) — is a
> logged deviation from the 3:1 clause above and from §B.12.4's no-headroom rule (Decision #157
> flag (b)), not a precedent.

### B.13 Permission matrices — capability × role grids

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

| State         | Fill                    | Glyph (consumer `IconShell`) | `aria-*`                                   |
| :------------ | :---------------------- | :--------------------------- | :----------------------------------------- |
| `allowed`     | `--primary-tint`        | check                        | `aria-pressed="true"`                      |
| `conditional` | `--warning-tint`        | half                         | `aria-pressed="mixed"`                     |
| `locked`      | `--surface-2`           | lock                         | `aria-disabled`, `aria-describedby`        |
| `off`         | the row's own surface   | none                         | `aria-pressed="false"`                     |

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

### B.14 Screen-sharing obscurity — the four treatments (merge gate)

_Specified 2026-10-19 (Decision #297); built 2026-12-11 (ST3–ST5). Business rules: `PRODUCT_SPEC.md` §Screen
Sharing & Privacy Mode. State and hydration: `SYSTEM_ARCHITECTURE.md` §State Hydration → Screen
sharing mode._ Every treatment keys on one selector, `:root[data-screen-share="active"]`, and lives
in one BEM block, `ui-obscure`, with an `Obscure` primitive in `@projective/ui/utils` (§C.1
roster). A surface never invents its own hide.

**Tokens** (defined beside `--glass-blur` / `--scrim-blur` in `packages/ui/styles/index.css`):

| Token | Value | Use |
| :-- | :-- | :-- |
| `--obscure-blur` | `12px` | The blur radius for tier C. It is lighter than `--glass-blur` (18px) because it blurs content, not chrome. |
| `--obscure-bleed` | `1.04` | The scale that pushes tier C's soft edge halo outside the clipping frame. |
| `--obscure-mask` | `"••••••"` | Tier A's fixed glyph run. It never varies with the value's length. |
| `--surface-2`, `--radius-xs` | existing | Tier B's fill and corner. |

| Tier | Class | Scope | Rendering contract |
| :-- | :-- | :-- | :-- |
| **A. Mask** | `.ui-obscure--mask` | Exact money: balances, ledgers, transactions, rates, fees, splits, bank details. | `MoneyView` keeps the currency symbol and replaces the figure with `--obscure-mask` in the same register and `tabular-nums` width, so layout never shifts. It **omits** `data-money-minor` and the figure-bearing `title` / `aria-label`. The accessible name is "Amount hidden while screen sharing", and it marks itself `data-money-masked`. `NumberInput` masks its displayed value. A press-and-hold **Show** (a `Button` text, icon `eye`) reveals it only while held. |
| **B. Solid** | `.ui-obscure--solid` | PII: emails, phones, addresses, KYC/KYB document previews, dispute statements. | `background: var(--surface-2); color: transparent; user-select: none; border-radius: var(--radius-xs);`. The component renders a **placeholder of fixed width, not the text**: `color: transparent` alone fails under `forced-colors: active`, which forces the text colour back. The CSS-only fallback (pre-hydration) adds `forced-color-adjust: none`. A solid block is a redaction, not a card: no border, no shadow (§B.4, §B.9). |
| **C. Blur** | `.ui-obscure--blur` | Low-harm visuals: file thumbnails, submission covers, portfolio media, partner banners. | `filter: blur(var(--obscure-blur)); transform: scale(var(--obscure-bleed));` on the **media element** (`img`, `video`, `picture`'s image), inside a frame that carries `overflow: hidden`. Never on a container, never on a pressable (the scale would fight §B.12's press transform), never on the `::before` underlay of a glass surface. |
| **D. Omit** | `.ui-obscure--omit` | Client legal names in public headers, meeting links, API keys, webhook URLs, developer tokens. | It is not rendered: skipped in SSR and absent from island props. `display: none` is only the pre-hydration fallback. A control keeps working without its text: a meeting's Join button stays, and its URL text goes. Reveal and copy controls for a secret are disabled with the reason in their description (§3 gate 11 still holds: the disabled control says why). |

1. **Blur limits — the explicit ban on nested blur compositing.** `filter` makes its element a
   containing block for `position: fixed` descendants, exactly as `backdrop-filter` does (§B.4.3).
   Every blurred element is also a separate compositor layer. Therefore:
   - a tier C element never sits inside another filtered or glass layer, and never contains one;
   - **dense surfaces never run a per-item filter.** On `KanbanBoard`, `Gantt` (`@projective/ui/gantt`),
     `DataTable`, card grids and virtualised lists, a thumbnail swaps to its `ProgressiveImage`
     BlurHash ground and the picture is not loaded. The look is the same, there is no filter layer,
     and no image bytes are fetched;
   - a modal stack still composites one blurred backdrop (§B.10.9). Content beneath the scrim is
     never additionally blurred for screen sharing.
2. **Canvas surfaces paint their own mask.** CSS cannot reach a `<canvas>`. `Gantt`'s stage and the
   Canvas2D charts (Decision #217 (m)) read the `screenShareActive` store. They draw masked figures
   in labels, axes and tooltips, and drop the hover readout of an exact value.
3. **Reduced motion.** Under **both** channels (`prefers-reduced-motion: reduce` and
   `[data-motion="reduced"]`), entering and leaving a treatment is an instant jump: no blur fade and
   no scale transition. The static blur and scale themselves stay, because they are not motion.
   Without reduced motion, the change uses the §B.5 simultaneous theme transition, so every
   treatment on the page lands in the same frame.
4. **The indicator.** While the mode is on, the top bar carries one icon-only toggle button
   (`eye-off`, `aria-pressed="true"`, labelled "Screen sharing mode on, turn off"):
   `ScreenShareIndicator`, a plain `<button>` dressed by its host's own icon-button class
   (`shell-util__btn--share` in the signed-in tray, `site-header__share` in the public header, at
   every width) and filled with the solid `--primary-tint` under `--primary-ink` for as long as it
   is drawn (a resting fill is never translucent, §B.4.2). A press turns the mode off. It is a control, so it may be contained
   (§B.11). The account panel's row sits just above the theme control's footer rig: the eye glyph,
   "Screen sharing mode" with the chord as a meta line under it (the panel is too narrow for both
   on one line), and a `ToggleSwitch`. The panel is a labelled dialog rather than a `role="menu"`,
   so the row is a `role="switch"`, not a `menuitemcheckbox` (Decision #297, ST5 build notes).
5. **No layout shift.** Every treatment keeps its node's box: mask at the figure's register, solid
   at the field's size, blur inside the frame. Omit is the one treatment that removes a box, so it
   is used only where the slot can collapse without reflowing a neighbour that is being read.
6. **Toasts mask where they are drawn.** A toast's `summary` and `detail` arrive as finished
   strings ("US$1,200.00 released"), so no tier can wrap the value. `Toast` draws both lines
   through one component, `ToastBody`, which passes them through `maskSensitiveText` while the
   mode is on: figures take the tier A run, email addresses and phone numbers become words that
   say one is hidden. Every `useToast` caller is covered and none masks its own copy. `ToastBody`
   reads the store, so a live toggle redraws an open toast (Decision #297 flag (f)).

> **Merge gate.** A PR is not mergeable if a sensitive value in one of the four scopes renders
> without its tier under `data-screen-share="active"`. It is also not mergeable if a tier is
> drawn by a bespoke rule instead of `ui-obscure`, or if a masked node keeps the raw value in a
> `data-*`, `title` or `aria-*` attribute. Blur may not run on a container, a pressable, a dense
> surface or inside another blur or glass layer. Treatments may not animate under either
> reduced-motion channel, and an omit-tier secret may not reach the document or island props.

---

## Part C — Component Library Architecture (`@projective/ui`)

A single, decoupled, **copy-paste-portable** umbrella package (`packages/ui/`) with **multi-export
sub-paths** declared in `deno.json` (`packages/ui/deno.json`). It plugs into external projects
verbatim because every component depends only on the token contract (Part A) — no app coupling.

### C.1 The seven taxonomies (authoritative roster)

| Sub-path                        | Components                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| :------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`@projective/ui/layout`**     | Box, Container, Grid (auto-fit `minChildWidth` + column-capped `maxCols`; `fit="exact"` keeps every track at exactly `minChildWidth` so a zoom-driven width scales cards continuously, Decision #223; `fill` swaps `auto-fit` for `auto-fill` so a short row keeps full-row track widths, start-aligned, instead of stretching — the profile Services row), Row, Column, Stack, AspectRatio, Divider, Separator, Panel, Fieldset, Toolbar, ScrollPanel, ScrollRail (one row of items that scrolls along its inline axis once it outgrows its box: both arrow gutters are reserved only while it overflows, an arrow renders only on a side that hides items and pages by the whole items that fit less one, a vertical wheel scrolls it sideways until that end, items snap on a coarse pointer, an arrow that vanishes while focused hands focus to the end item; Decision #401), Splitter (+SplitterPanel), Stepper (+StepperPanel), MeterGroup                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **`@projective/ui/navigation`** | AppShell (optional `skipTo`: the shell's FIRST Tab stop becomes a "Skip to content" link to the page's main landmark, off-screen until focused, out of the shell grid — WCAG 2.4.1, Decision #144; `chrome` `"full" \| "focus" \| "bare"` — `bare` renders no top bar, rail or skip link for a page another surface frames, the catalogue buyer simulation, §D.6 / Decision #217 (j)), ShellFrame, ShellTopBar, ShellSidebar, MiddleNav (optional `panel` column — §D.4), PageCanvas (its body is the page's one `<main>` landmark, `id="main-content"` = `PAGE_CANVAS_MAIN_ID` unless `mainId` says otherwise, `tabIndex={-1}` so the skip link moves focus into it; a page inside it never renders a second `<main>`; optional `footer` slot — a positioned `.ui-page-canvas__footer` sibling AFTER `</main>` inside the frame, so the site footer it holds is the page's `contentinfo`, and below `--bp-md` it takes over the body's BottomNav clearance — §D.1 / Decision #295), NavItem (`aria-label` for a name that says more than the label, as a trailing count must, and `onClick` for a row a client state can answer without a page load, Decision #390; the `.proj-chan` row anatomy — `0.4rem 0.5rem`, `0.8rem` type, `0.9rem` glyph, `--radius-sm` — muted rest ink, a `--tint-soft` `--on-surface` hover, and an active `--tint` step inked `--on-surface` black in light and `--on-scrim` white in dark through `--ui-nav-item-active-ink` — except inside `.ui-app-shell__sidebar`, where the global rail's active keeps the solid `--primary` / `--on-primary` fill — no leading bar — §B.4.2, Decision #330; optional decorative `trailing` status slot — a lane's activity mark: a dot, or on the Project Details lane's top tier a plain figure (Decision #146) — removed with the label in a collapsed rail, its meaning carried by `dot`/`dotLabel` in the accessible name; `active` takes `"true"` for a SECTION link so a page beneath it announces `aria-current="true"` rather than `"page"` — Decision #133), BottomNav, Link, **ProgressStrip** (a one-line progress summary that opens its full breakdown, Decision #677. It holds a 28px `ProgressRing`, the measure with its `tabular-nums` figure, a `MetaLine` of facts, and at the inline end the single next step as a link raised above the row (`Next: <step> · +N pts →`). It is an interactive surface like `ChecklistRow`: `--card-radius`, `--surface-1` and one `--hairline` border, lifting to `--surface-2` and `--hairline-strong-color` on hover and keyboard focus, with no ring. The measure is a `<button>` (`aria-haspopup="dialog"`, `aria-expanded`) whose `::after` covers the row. Pressing anywhere but the next step therefore opens what `onOpen` opens (a buyer's setup `Drawer`, the Discovery Score `Dialog`), and only the next step's text and arrow take the pointer. The next step takes whatever the line leaves (a zero flex basis) and truncates its label, never its points. The strip is its own inline-size container: below 34rem the measure stays beside the ring and the step wraps under it. Without `onOpen` it is the static, unboxed variant with an `end` sentence. `openIcon` adds a decorative 32px `--surface-2` circle with that glyph at the inline end (lifting to `--surface-3` with the row), a visible cue that the row opens something. `density="compact"` (Decision #687) is the one-row utility variant: tighter padding, no facts line, and the box sized to its content (`inline-size: fit-content`, capped at 100%) rather than stretched, so a toolbar can set it beside other controls. A compact strip is therefore not a size container, because inline-size containment would collapse a fit-content box to zero. `layout="split"` (Decision #690) makes the strip two controls behind one hairline instead of one row with a raised link. Segment A (`.ui-progress-strip__segment--open`) is a `<button>` (`aria-haspopup="dialog"`, `aria-expanded`, its element handed out through `openRef` so an anchored `Popover` can wire itself to it) that holds the ring and the measure (title · figure · facts), and opens whatever `onOpen` opens. Segment B (`--next`) is the next step as a plain `<a>`, with `onNext` heard before the browser follows it, or the `end` sentence as `--end`. The frame keeps the contour (`--surface-1`, `--hairline`, `--card-radius`) and clips, and never lifts as a whole. Each segment lifts to `--surface-2` on its own hover or focus, and A stays lifted while `aria-expanded`. The divider is each segment's own start and top hairline pulled 1px outward and clipped by the frame: on one line B's start edge shows, and once the line wraps its top edge shows instead. That is one rule for both arrangements, with no width query. A split compact strip never wraps: the measure keeps its words, and the next step gives way first and ends in an ellipsis. The row layout's next link takes `onNext` too. The press is `transform: scale()` only, on the strip or on each split segment, removed under both reduced-motion channels), **ChecklistRow** (one step of an action checklist as a full-surface link, Decision #675: a `<li>` placed in an `<ol class="ui-checklist">` — a spaced, never boxed list that is also the rows' size container, so their narrow layout follows the width they are given (a drawer, a lane, a phone); an interactive surface, so it carries the full border an interactive surface may (§B.4): `--card-radius`, `--surface-1`, a `--hairline` border, lifting to `--surface-2` and a `--hairline-strong-color` edge on hover and on keyboard focus of its link — the lift is the focus cue, no ring is drawn; the title's anchor stretches over the row with `::after`, so one link per row and no nested interactive content; a 20px ring at the inline start, a hollow 1.5px `--hairline-strong-color` circle while open (`--hairline-strong` is a whole 1px border, so it cannot take another width) and a solid `--primary` disc with an `--on-primary` `check` once `done`, when the title steps back to `--fw-normal` `--text-secondary` and "(done)" is spoken; an optional subtitle in the meta register; at the inline end a `meta` slot (a `MetaLine`, `tabular-nums`), an optional `action` stacked above the link overlay so it keeps its own behaviour, and a `chevron-right` that shifts 2px on hover and focus; the press is a §B.12 `scale(var(--btn-press-scale))`, removed with the chevron shift under both reduced-motion channels; under a 30rem list the meta and action wrap beneath the text while the ring, title and chevron keep the first line (the text bases at 0 so a long title cannot push the chevron onto a line of its own); without `href` the row is static content — `.ui-checklist-row--static`, no border, no fill, no lift, no chevron — for a step the viewer cannot act on; with `icon` (an `IconName`, Decision #716, `.ui-checklist-row--icon`) the ring gives way to a 28px circular `--surface-2` icon well holding the step's glyph at `sm` (`--surface-3` on a lifted row, so it never melts into the hover), and once `done` the well's glyph steps back to `--text-secondary` while a 16px `--primary` badge with an `--on-primary` `check` sits on its bottom-end edge, cut out of the row by a 2px border in the row's own ground (`--checklist-ground`; a static row reads `--checklist-host-ground`, else `--surface`) — the narrow layout's indent follows the mark (`--checklist-mark-w`, 20px or 28px); the Discovery Score's rows, the business Readiness Score's and a buyer's Get set up), **ChecklistMark** (the row's leading mark on its own, Decision #716: the ring, or with `icon` the well and its done badge, for a row that wears the checklist surface without being a `ChecklistRow` — the Discovery Score's accordion step header and each of its parts; `aria-hidden`, the row speaks "(done)"), MiddleNavSplitter (the lane's trailing-edge `role="separator"` handle: `aria-valuenow` over an `aria-valuemin`/`aria-valuemax` clamp and Arrow/Home/End resize, persisted like a drag — Teams Z2; an invisible hit strip whose hover, keyboard focus or drag lights the canvas's own inline-start border as the §D.2 edge cue; first paint, Decision #697: `inheritWidthOnServer` leaves the server render's `--shell-lane-w` to `:root`, where the app's `pj.lane_w` cookie and pre-paint restorer have already put the stored width, `initial` takes that width, `onCommit` hears every committed width (the app mirrors it to the cookie), and the width transition is off until `data-hydrated="true"`, so a revive never animates the lane), MiddleNavPanel (the frame's drag-resizable right panel: leading-edge `role="separator"` handle with Arrow/Home/End resize and the inline-end edge cue, `min`/`max` clamp, persisted width hoisted to `.ui-middle-nav` as `--shell-panel-w`, `data-open` docking, own scroll body — §D.2), MobileMenu (overlay body-portalled at its `modal` stack slot), **DockTabs** (Decision #680 — the docking page-tab bar the `/[handle]` profile and `/home` share: link tabs with an optional leading glyph, `aria-current="page"` on the active key, an underlined strip on one hairline in flow that becomes a floating content-width glass pill (`.ui-docktabs__pill`, chrome glass on a `::before` underlay plus `--elevation-medium`) once it reaches its pinned line; the line is the host stylesheet's `--ui-docktabs-top`, `--ui-docktabs-bleed` runs the hairline gutter to gutter, a zero-height sentinel and the bar's computed `top` decide the stuck state (CSS has no `:stuck`), `resettleOn` re-measures after a band reveal that moves the page with no scroll event, an optional `end` slot (Decision #718) holds a page utility flush to the strip's inline end on the tabs' line — absolutely placed so the tabs stay centred, the strip reserving its width on both sides (`--ui-docktabs-end-size`; below 40rem on the end side only, the tabs start-aligned with a tighter inset and gap so three fit), faded out while stuck and instant under both reduced-motion channels — `onNavigate` hears a tab before the browser follows it; the transition moves only `border-color`, `opacity` and `box-shadow`, so CLS is 0), TreeNav, **TabStrip** (the one tab strip of every middle-nav surface, Decision #324: `tone="header"` — the header band's centred strip, link tabs with `href` (`aria-current="page"`) or in-place `onSelect` tabs — and `tone="lane"` — the start-aligned strip that fills a lane row, in the header tone's type, hover and focus states (`--text-sm` · `--fw-semibold`, Decision #366); the active label and glyph are `--primary` in light and `--on-surface` (white) in dark — one `--ui-tabstrip-active-ink` token, declared on the strip and its portalled picker — and the 2px active underline is `--primary` in both; when it no longer fits — `header`: the centred strip would reach the trailing tray, `lane`: it overflows its own track, both MEASURED on a hidden copy by a `ResizeObserver` and decided in pure `core/tab-strip.ts` — it collapses to the active tab as a tier-5 ghost dropdown (`Button` `text` · `secondary` · `sm` · `rounded`, the active ink on a neutral `--btn-accent: var(--on-surface)` hover, a caret, a `Popover` picker of every tab) between two ghost icon-only chevrons that step circularly, links on a link strip, each with a portal `Tooltip`; a horizontal swipe on the dropdown steps too; a lane strip under 8rem drops the chevrons; one tab shows nothing; an item's `lockedReason` keeps a tab visible but locked — an `aria-disabled` button in the `--fld-disabled-mix` ink, no underline, its glyph shown at every width, its reason in a portal `Tooltip`, a disabled picker option, skipped by the chevrons, which hide when no other tab is open — §D.4), **Lane chrome** (LaneHead, LaneFooter (+LaneFooterActions), LaneList, LaneBar, LaneTabs (the `TabStrip` `lane` tone in its `role="tablist"` form; a tab may carry an unseen-activity `dot` with its count spoken through a visually hidden `hint` — §D.1, a dot never a count; Arrow keys · Home · End move a roving tab stop, RTL-aware; an optional `panelId` gives each tab the id `{panelId}-tab-{value}` and `aria-controls`, so a section panel can name itself with `aria-labelledby` — the Members tab's Members · Requests · Invitations, Decision #136), LaneBackLink (the lane head's one way back to its parent surface — the `/projects/[id]` sidebar, the `/catalogue/[id]` outline and the team/business console all render it, never a local `__back` pill: `.ui-lane-back`, a quiet `--radius-full` link of the registry `chevron-left` at `--icon-sm` + the word "Back" at `--text-sm`/`--fw-medium` in `--text-secondary`, hover and keyboard focus both tint `--surface-2` with `--on-surface` ink, a §B.12 scale-only press removed under both reduced-motion channels; the destination is spoken in `label` ("Back to all projects", which must contain the visible word — WCAG 2.5.3) and shown in a portal Tooltip; the chevron mirrors under `:dir(rtl)`, and in the compact and collapsed density bands the word folds away to a 32px chevron), LaneCreateButton (a lane's ONE primary action as the tier-2 monochrome pill — `.ui-lane-create`, the §B.8.1 tier-2 / §D.7.7 inverted pair `--on-surface` fill · `--surface` ink, the same tone as `<Button structural>`, so it swaps with the theme by construction; its pill stands as the lane surface's own shape (§B.8.4); the §B.12 zero tonal step with the border-ring hover in `--surface` and a scale-only press, removed under both reduced-motion channels; the label folds away in a collapsed splitter; `href` renders the same pill as a link — a create action that lands on another page is an `<a>`, never a button that assigns `location`, as `LaneIconButton`'s `href`. Every lane's create action takes it — New message (Messages), Create project (Projects), New listing (Catalogue), and the four-zone Teams / Businesses lane's New team · New business on the roster (withheld in the roster's first run, where the canvas's `EmptyState` holds the page's one create — Teams R1) and Invite member in a console (only for an `invite_members` holder — otherwise no create at all; a button that opens the invite modal on Members, a link to `members?invite=1` from every other module; the collapsed workspace rail folds it to its glyph) — by Decision #228 (D), which closed #157 flag (i)), LaneCreateMenu (the popover a `LaneCreateButton` opens when a lane creates more than one kind of thing — Create project (Projects: Task · One-off · Pipeline), New listing (Catalogue: New product · New service); `.ui-lane-createmenu`, a section-header "Create" caption over glyph-led rows that carry the label only, never a description; a row runs `onSelect` after closing the popover, or with `href` is an `<a>` to the page whose create flow mounts the modal), LaneSearch (the `sm` field shell — `--fld-h-sm` tall, `--fld-r-sm` corners, `--fld-fs-sm` type, glyph inset `--fld-px-sm`; unfilled at rest and in focus, a solid `--surface-2` step on hover, the glyph and placeholder naming it and a `--primary` edge marking focus — Decisions #330, #346; an `inputRef` for a host that focuses it, and an optional `hint` drawn as a trailing `aria-hidden` `Kbd` `sm` chip, hidden while the field is focused or holds text and under `hover: none` — Decision #418, where the app renders every lane's search through `LaneSearchField` so Ctrl/Cmd+Shift+/ reaches it), LaneIconButton (square on `--fld-h-sm`, so every action beside a `LaneSearch` in a `LaneBar` shares its block size — Decision #346; `href` renders the same control as a link — a destination is an `<a>`, never a button that assigns `location`; hover and the engaged state `data-on` are a solid `--surface-2` fill with `--on-surface` ink, the engaged glyph taking a 16% `currentColor` fill; the `--accent` modifier keeps a `--primary` glyph and hovers to `--surface-2` — §B.4.2, no translucent wash; `fillWhenActive` draws the engaged state as a solid `--primary` / `--on-primary` fill instead, glyph unfilled (`.ui-lane-iconbtn--fill-active`) — for a link whose destination is a distinct mode, the lane footer's Edit project, Decision #163), LaneToggleRow, LaneSection(+LaneSections) (its header is the §A.4 section-header register — `--text-xs`, uppercase, `--fw-semibold`, `--tracking-wide` — Decision #220; an optional `href` makes the title a link to the section's own page (`.ui-lane-section__link`, `--on-surface` ink on hover and while `current` sets `aria-current="page"`, no underline) and the chevron a separate `aria-expanded` toggle named by `toggleLabel`, so following the title never folds the section and folding it never navigates — the team lane's Catalogue, Decision #316), LaneCollapseButton (stationary: docks to the `.ui-splitter` block-end/inline-start corner, centred on `--shell-lane-rail-w`, so render it in BOTH the expanded footer and the collapsed rail and the two share one hitbox), LaneEmpty — the shared middle-nav lane control set every lane surface composes), **Lane filter** (Decision #323: LaneFilterPopover — the ghost Filter trigger beside a lane's search, a `--primary` dot and "Filters (N active)" while anything narrows, never a drawn number, opening a solid `--surface` panel of a heading with Reset, an optional `LaneFilterSortSpec` row on `SortControl`, and the consumer's facets, each a LaneFilterFacet — a section-header caption above its control; LaneFilterIcons — icon-only multi-select ghost toggles named by tooltip + `aria-label`; LaneFilterChoices — worded multi-select, or `single` as a radiogroup; LaneFilterCombo — the team / workspace tag selector; every change applies live and no facet carries a count — the one filter popover `/catalogue`, `/projects` and `/messages` open), Menu (popup panel body-portalled at a stack slot), Menubar, MegaMenu, TieredMenu, PanelMenu, SlideMenu, ContextMenu (body-portalled at a stack slot, so a right-click over a Dialog/Drawer is neither clipped nor re-based and Escape closes only it; a right-click inside its panel never reaches the browser, and its `global` binding yields to a card surface that took the event — Decision #222), ActionMenu (the kebab/action-menu primitive, whose `MenuItem.content` puts custom content in the keyboard ring, Decision #395; a `locked` row stays live and in the arrow ring, so its command can open the host's explanation, and wears a trailing lock glyph in `--on-surface-variant` ink with its `disabledReason` in a Tooltip and a hidden reason line, while a `disabled` row is inert (`rowAccess` in `navigation/core/menu-tree.ts` decides which); `glyph` puts a domain glyph VNode in the icon slot and `ariaLabel` overrides a row's name, so a locked wallet row reads its label then ", unavailable" (§B.6.5, WP4) — and, given a `surface` (the card or list item, a ref or getter), that entity's right-click menu too: `contextmenu`, the ContextMenu key and Shift+F10 on the surface open the SAME model at the pointer or under the focused element, with focus returned to its prior holder; editable text, any live text selection on the page (Decision #521), Shift+right-click and an inner surface keep the browser's menu; a right-click inside any open panel is swallowed; `trigger` is optional for a context-only surface such as an Explore card. `linkActionItems` builds the browser utility rows Open · Open in new tab · Copy link · Share · Save, only those that work (`save.lists` makes Save a split row whose submenu saves into a named list, Decision #520), and `composeMenu` stacks row groups — every card or list item with actions adopts this, never a per-component `contextmenu` handler, Decision #222; a card or list item's link rows are ONE split `linkOpenItem` row with `copy: false` and a top-level Copy link row right below it, then the caller's Share · Save, never flat Open / Open in new tab rows; where a plain row already opened that page (a listing's Edit, a member's View profile) that row becomes the split row, so no menu offers two ways to the same page — project, Explore, conversation, listing, workspace and member cards and the workspace header kebab, Decision #373; `linkOpenItem` builds one SPLIT link row — pressing it (click, Enter, Space) opens the page, hovering it or ArrowRight unfolds Open · Open in new tab · Open in new window (`openInNewWindow`, a popup-style window — the web has no full-window, tab-group or private-window API) · Copy link (`copy: false` leaves Copy link to the host, which lists it beside the row), and a touch tap unfolds it; any row with both `items` and its own `url`/`command` is split; `MenuItem.submenuOn: "contextmenu"` makes a submenu open only on a right-click on its row (or ArrowRight / the ContextMenu key) — no caret, hover does nothing, a press or tap runs the row (Decision #372); `surfaceExclude` (a selector) leaves chosen descendants of a `surface` — the header bar's links, buttons and fields — to the browser's own menu; every `url` row, split parents included, is an anchor so a middle-click opens a new tab; `MenuItem.image` draws an `Avatar` (initials for `null`) in place of the icon; rows may change while open (a list read on demand) and focus returns to the first row if they replace the one holding it; a getter `surface` is read only while open, so it may touch `document` — the shell's header and rail right-click menus, Decision #370; a `Popover`-contract trigger render-prop opening a portalled `role="menu"` whose parent rows cascade into flyout submenus — every flyout its own `BodyPortal`, `right-start` flipping and clamping into the viewport, owned by its parent row so presses inside never dismiss; roving focus over readable rows (disabled ones included, their `disabledReason` in a Tooltip + `aria-describedby`), typeahead, Right/Enter/Space open onto the first child, Left/Escape close one level through the shared escape stack, Tab closes all; mouse hover-intent with a safe-triangle aim test, touch taps toggle; `danger`/`hint`/`emptyLabel` rows; pure logic in `navigation/core/menu-tree.ts`), Breadcrumb, Steps, TabMenu (tablist mode takes an optional `panelId`: every tab names that one `role="tabpanel"` in `aria-controls`, completing the WAI-ARIA tabs pattern — §D.9; an optional `id` fixes the root id so tab `i` is `{id}-tab-{i}`, letting a panel in another hydration root name its tab in `aria-labelledby` — the catalogue workspace's header band and canvas; every tab compresses on press, `scale(var(--btn-press-scale))` on `--dur-press`, removed under both reduced-motion channels — §B.12, Teams L2 review; a tab's count `badge` is set in `tabular-nums` at `--text-2xs` / `--fw-semibold`, so a count that changes never reflows the strip — §A.4, Teams R1 visual), TabView (+TabPanel), Paginator (alias Pagination)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **`@projective/ui/fields`**     | **Button** (4 variants `filled`/`outlined`/`text`/`link` × the 7 shared severities × 3 sizes, plus two Button-only severities on `ButtonSeverity` = `Severity | "accent" | "neutral"`, each typed to one variant: `accent` (`ButtonAccentTone`, `filled` only) is the terminal-commit tier on the global `--accent`/`--on-accent` pair — the monochrome inversion since Decision #424 — taking the zero tonal step with a border-channel hover — tier 1 is `severity="accent" rounded`, the pill coming from `rounded` (§A.1.2, §B.8.1 tier 1, §B.12.4); `neutral` (`ButtonNeutralTone`, `outlined` only) is the tier-4 utility action, `--on-surface` ink on a `var(--hairline-strong)` border with the `outlined` tint-soft hover (§B.8.1 tier 4). Neither is on the `Severity` union `Badge`/`Tag`/`Alert`/`Message`/`Toast` share (§B.8.3, Decision #157). Tier 2 is not a severity but the `structural` prop (`ButtonStructuralTone`, `filled` only — a type error with `outlined`/`text`/`link` or with `accent`/`neutral`): `.ui-button--structural` sets exactly the §D.7.7 inverted pair `--btn-accent: var(--on-surface); --btn-on: var(--surface)` over the carried ramp, with the zero tonal step and the border-channel hover (§B.8.1 tier 2, Decision #228 (D)). A `secondary` `outlined`/`text`/`link` Button inks `--secondary-ink` (`--text-secondary`), not `--secondary`, and lifts it to `--on-surface` on hover and press — the tier-5 ghost's label, ≥ 4.5:1 in all four states (§A.2 `--secondary-ink`, Decision #647, PRD-L7). The tone contract lives CSS-free in `fields/types/button.ts` so `button.test.ts` can pin those type errors. Plus the `raised`/`rounded`/`iconOnly`/`fluid` modifiers — governed by §B.8 and its Button Interaction Matrix, which is what decides _which_ of those 90 typed combinations is correct; the anchor form — `<a class="ui-button" href>` — never carries a link underline, whatever link rule is in scope (`.ui-button:any-link:not(.ui-button--link)`, (0,3,0), over the prose's (0,2,1)), so no surface cancels one locally, Decision #279. `href` is the href mode: the same control rendered as an `<a href>` with the same classes, for a region's one commit that is a navigation (a finished wallet movement's _Back to checkout_, `WalletDialogs`), so no surface hand-dresses an anchor in the Button's classes; a disabled or loading link drops its `href` and is `aria-disabled` (Decision #584). `triggerRef` hands the native `<button>` to an overlay the Button opens (`ActionMenu` / `Popover`'s `api.ref`), because a `ref` on a function component stops at the component and never reaches the node the overlay anchors to and returns focus to — the `LaneIconButton.triggerRef` seam; the workspace header band's tier-5 kebab uses it, Teams L2. A `text` Button carrying `aria-pressed="true"` — a two-state toggle — draws its engaged state as the §B.4.2 solid step, `--surface-2` fill with `--on-surface` ink, held under the pointer (`.ui-button--text[aria-pressed="true"]`); the workspace footer rig's Org chart toggle and the team Payouts module's per-member hold toggles use it, so no feature paints a pressed Button itself, Teams L2 review), SplitButton, SpeedDial (its list is a `role="menu"` whose `<li>`s are `role="none"`, so each action is a `menuitem` the menu owns directly, and each hover label is `aria-hidden` — it repeats the action's `aria-label`, and a `tooltip` is not a child a menu may own — Decision #279), InputText (a typed `enterKeyHint`, so a form that walks forward on Enter labels the virtual keyboard's key `next`/`go` to match — Decision #153; it and Textarea hover and focus by one `--fld-hover-mix` step over their own fill, and a red or amber status hovers as itself with a border deepened past 3:1 — §A.7.3, Decision #334), Textarea (`minLength` forwarded, so a plain pre-hydration post is length-checked by the browser while what was typed is still on the page — Decision #276; unless `autoResize`, its height is the reader's through the resize kit's bottom-edge `ResizeGrip` in place of the native grip — Decision #333; its `block-size: auto` and `align-items: stretch` over the one-line `.ui-field` box are written as `.ui-field.ui-textarea` and `.ui-field__input.ui-textarea__input`, because a production build appends the shared `field.css` chunk AFTER a control's own sheet, so an override of a `.ui-field` property that relies on source order holds in development and collapses the box in production — Decision #692), **ResizeFrame** (wraps ONE caller-styled native `<textarea>` so it gets the same grip and the `--primary` frame cue without changing its class, box or layout: the frame is full-width, copies the textarea's radius into `--resize-radius`, and switches the native grip off only once its own has mounted, so a frame that never hydrates still resizes — Decision #333), **InlineEdit** (text that becomes its own field in place, at identical metrics — the owner-editing affordance. `display` draws rich resting content beside a stretched button rather than inside one, which would hide it from assistive tech; `renderField` swaps in the caller's own control for a value a text input would damage, on the same Escape and focus-return rules; the resting box reserves the input's border, so a swap moves nothing, Decision #388), **NumberInput** (the product's one numeric field since Decision #522 retired `InputNumber`; every standalone field carries the whole rig, Decision #745: leading adornment that slides the value (`enableIconScrub` defaults on) · the value starting right beside it, never centred (`text-align: start`, so RTL keeps it against the mirrored lead) · ghost `+`/`−` steppers — `hideSteppers` and `enableIconScrub={false}` remain only for a composite whose own control is the drag, the `RangeSlider` boxes and a buyer number question with a slider; every numeric field on `/catalogue` and `/view` is this control, Decision #525, reachable four ways because the same control sets `3 seats` and `£250,000` and no one gesture is good at both. Type it; step it from a `-`/`+` pair sitting side by side in the trailing slot (`adjacent`, the default; `stacked` is the vertical column and `split` flanks the value), where a press fires once and a HOLD ramps after ~380ms and stops the moment the value stops moving, so a button held at its bound is not still running a timer; scrub it by dragging the leading adornment, logarithmically accelerated — `1 + gain · ln(1 + v/ref)^exponent`, capped — so a creep moves single steps while a flick covers orders of magnitude, through Pointer Lock for unbounded travel with a window-delta fallback that is honest about ending at the screen edge rather than continuing on the last known velocity; or spin the wheel over it, on a hand-attached non-passive listener because a wheel handler that cannot `preventDefault` scrolls the page out from under the field it is editing. The wheel has TWO gates, because the two gestures ask for different things: a plain wheel needs focus, since the event arrives merely because the pointer is over the field and a reader scrolling a long form past it did not ask to change anything; Ctrl+wheel needs only hover, since nobody holds a modifier and turns the wheel over one specific number field by accident. That second gate takes the browser's page zoom over any hovered field — a deliberate WCAG 1.4.4 trade, with zoom still reachable by keyboard and by the browser's own menu — and it fires on a whole-number field too, stepping by `step` rather than silently handing the zoom back while its neighbour steps. Left/Right jump to `min`/`max`, but ONLY on a fully bounded field — on a half-bounded one the caret keys keep the meaning every text field gives them. Typing is FILTERED live, on every `input` rather than on blur: digits, grouping commas, exactly one decimal point, and a leading sign only where the field's own `min` permits one — a field that accepts `abc` for as long as the reader is looking at it and then silently empties itself the moment they click away has taught them nothing about what went wrong. The filter is one left-to-right scan, which is what makes `sanitize(prefix)` a prefix of `sanitize(whole)` and so lets the caret be restored by counting survivors to its left; without that, correcting a typo in the middle of `1250.00` throws the reader to the far end of the figure on the very keystroke they used to fix it. Rejecting a character need not CHANGE the draft (`a` typed onto `12` filters back to `12`), so the element is corrected imperatively — a re-render that never happens cannot undo what the browser already painted. What survives the filter is then authoritative and is clamped but never snapped to the step grid: `step` is the size of a nudge, not a claim about which values are legal, and a currency field that steps by whole pounds must still accept `12.50`. Holding Ctrl (or Cmd) swaps the unit to `precisionStep` for EVERY gesture at once — arrows, wheel, steppers and drag — so "hold Ctrl to work in pennies" is one thing to learn rather than four; it is read live per pointer sample, so the modifier can be taken mid-drag to creep onto an exact figure, and swapping the unit IS the damping rather than a hardcoded divide-by-100 that only the drag would honour. It is ignored where `maxFractionDigits: 0` says the field holds whole numbers, since a fine step there produces a figure the next blur rounds away. A currency field puts its symbol in the leading adornment and NOWHERE else — the box holds the bare figure, because a symbol inside the string is something the reader has to type around, and `aria-valuetext` is formatted WITH the currency precisely because the visible text is not. The placeholder defaults to the field's OWN zero, formatted by the same formatter that renders the value (`0.00` at two fraction digits, `0` at none), so the hint shows the shape the box expects rather than a word describing the value's absence — a form of "Unpriced" / "Not set" / "No bonus" in boxes that only accept digits taught the reader nothing about what to type. The input is the `spinbutton` and carries the whole contract including `aria-valuetext`, so the steppers and the handle stay out of the tab order rather than adding three stops per field to a form that has nine of them. Every question of what a number BECOMES — clamp, snap, round, and the scrub curve — lives in the pure `fields/core/number-field.ts`, which `MoneyInput` also folds onto: two numeric controls that each rounded their own way would eventually disagree about one figure, and these fields carry prices), InputMask, Password (the show/hide toggle is a real `type="button"` — inside a form, an untyped button is a submit, and Enter in the secret input performs implicit submission by clicking the form's FIRST submit button; `onKeyDown` is an explicit prop, as on InputText, for a form that moves focus on Enter rather than submitting; the eye / eye-off glyphs are the registry's `Icon`s, never inline `<svg>`, Decision #664), InputGroup (+InputGroupAddon), FloatLabel (`over` · `on` · `in`; `in` grows the control to the shared `--fld-h-infield` two-line geometry so the floated label and the value never overlap — the one variant whose label stays inside the box and so composes with a `FormControl` hint row), IftaLabel (the same in-field geometry, pinned rather than animated), IconField(+InputIcon), Checkbox, TriStateCheckbox, RadioButton, RadioGroup (an option's `description` draws as a second, meta-register line under its label, the ring aligned to the label's first line, and is the radio's accessible DESCRIPTION — the input is named by its label alone (`aria-labelledby`) and described by that line (`aria-describedby`), never named by the two run together; `aria-labelledby` on the group names it from visible text, e.g. a `FormControl`'s `labelId`, in place of a duplicate `aria-label` — Decision #276), ToggleSwitch (alias InputSwitch; a disabled switch fades its checked fill by `--fld-disabled-mix` as it fades its ink, so a disabled "on" never reads as live — Decision #320), ToggleButton, SelectButton (an option's `description` switches the group to the **described layout** — two-line segments, label then a `--text-xs` `--text-secondary` line, on a wrapping grid at `--radius-lg` / `--radius-md` rather than a one-line pill, its column count the HOST's `--sb-described-columns` (unset, ≥ 9.5rem segments auto-fit); **`hrefFor(value)`** (single mode) renders the segments as links, so the choice works without JavaScript — server-rendered a plain `role="group"` of links with `aria-current` on the selected one and the selected treatment, hydrated the same radiogroup with each radio keeping its `href`: a plain press selects in place and is not followed, a modified or middle click still opens the link, Space and Enter select, and the host keeps the address bar in step with `history.replaceState` — Decision #276; an option disabled inside a live group steps its ink down `--fld-disabled-mix` toward the `--surface-1` track — never `opacity`, never stacked on a disabled group's own dim, never over a selected option's ink — so a withheld choice no longer wears the unselected option's `--text-secondary`; the team Payouts module's Pro-locked templates, Teams C4 visual; in dark the selected ink pales `--tint-heavy` toward `--on-surface`; the arrows, Home and End (wrapping, stepping over disabled segments, Tab leaving the group) are the pure, unit-tested `fields/core/segment-keys.ts`; a status paints the track's reserved `--fld-bw` border and its fill from the `--fld-*` status tokens, never a box-shadow, and stands down while focus is inside the group (U-26); an option's `ariaLabel` names a glyph segment, e.g. the channel dialog's `#` reads "No emoji" — WP4), **SwatchPicker** (Decision #408: the twelve §A.1c swatches as a two-row radio group with one tab stop — arrows move and pick, rows wrap, Home/End jump, RTL mirrored; the picked cell's ring is a `::after` border outside it, so it reads on every hue and survives the global focus neutralisation; Default is a `--surface-2` tile with a cross; `sm` is the 24px `--fld-hit` target, `md` the folder menu's 26px; press is a scale, removed under both reduced-motion channels; the value is a token name from `SWATCHES` or `null`; Decision #701: the row fills its width, `repeat(auto-fill, minmax(1.75rem, 1fr))`, and claims that width itself (`inline-size: 100%`, stretched) so a host that sizes it to its content, such as the rule editor's `align-items: flex-start` field, cannot collapse it to one column; the arrows step by the rendered column count, while `--menu` keeps six fixed columns for a host with no definite width; `allowCustom` ends the row in a **Custom colour** cell that shows the `palette` icon, or the picked colour once there is one. It opens a Popover with an inline `ColorPicker`, an "Aa" sample in the ink a block of that colour takes (white, or a deep tone of its hue) and that ink's ratio, Cancel and **Use colour**; the value is then a lower-case `#rrggbb`. The Event modal, the inspector and the availability rule editor offer it; the right-click colour row does not), **WeekdayRail** (Decision #379: the seven weekdays as `--fld-h-*` circular letter toggles — `M T W T F S S`, `Intl` narrow names in the caller's `locale`, each a native `<button aria-pressed>` named by its full weekday inside a caller-named `role="group"`; ordered from `weekStartsOn` while the value stays weekday NUMBERS (0 = Sunday, the `availability_rules.weekday` numbering), so a Sunday-first rail and a Monday-first one write the same thing; one roving tab stop, arrows (direction-aware), Home/End; resting a solid `--surface-2` disc under `--text-secondary`, selected solid `--primary` under `--on-primary`, borderless in both so a press never shifts the row; the brand fill has no luminance headroom, so its hover leaves it alone; press is `scale(var(--btn-press-scale-icon))`, removed under both reduced-motion channels; `min`/`max` refuse a toggle rather than correcting it; a press dragged across the rail sweeps a run of days from the first to the one under the pointer, selecting, or clearing when the first was selected, shrinking as it moves back and stopping at `min`/`max` (Decision #403, `core/weekday-rail.ts` `sweptSelection`), with a press that never leaves its day an ordinary toggle and the keyboard unchanged; `touch-action: pan-y`; `weekdayOrder(weekStartsOn)` exported), Rating, Select (alias Dropdown — with `optionTemplate`/`valueTemplate` for rows that carry an identity rather than a word: a person's face, a workspace mark, rendered in both the panel and the trigger while `Option.label` stays the name typeahead matches. Opens CENTRED on the current value and keeps the active row in view through Arrow/Home/End/typeahead, so a long list never asks the reader to hunt for the value they already chose; the centring runs before paint, because a deferred one visibly paints the wrong end of the list and snaps. The panel caps itself at `min(--fld-panel-maxh, --float-available-h)` and scrolls internally, so a list longer than the space below the trigger loses its scrollbar rather than its last rows. **`panelWidth`** (Decision #156) — `trigger` (default: the trigger's width, never under `--fld-panel-minw`) · `auto` (as wide as the widest row, never narrower than the trigger, capped at the viewport less the collision inset; the positioner measures the rendered box, so a wide panel slides back on screen) · any CSS length — and **`panelClass`**, the one hook for styling the portalled panel. An option may carry **`description`**, drawn as a second, meta-register line and searched by the filter (typeahead still matches the label). The trigger button paints no focus indicator of its own — not on focus and not while the arrows walk the open list, focus staying on it under `aria-activedescendant` — so the `.ui-field` wrapper's `--fld-focus-bd` border and `--fld-focus-glow` are the one indicator, inside a portal too (Decision #415); `MultiSelect`'s trigger follows the same rule), **CurrencySelect** (Decision #156 — THE currency picker: a `Select` whose trigger and every option draw the same `CurrencyLabel`, fed any `CurrencyChoice[]` such as `DISPLAY_CURRENCIES`; `panelWidth` defaults to `auto`, the filter turns on past eight currencies and searches code, name and country; used by Settings → Language & region, the checkout band, the project budget, the paid-call fee, the console Finance tile. `showClear` (Decision #722) offers the `Select`'s clear, setting the value to `""` ("All currencies" there). `Select`/`CurrencySelect` have no `variant` prop: a borderless trigger is asked for with `class="ui-field--bare"` (as `MemberToolbar` does), and the checkout band does exactly that, with `panelClass="cko-cur__panel"` giving a solid `--surface-2` panel with `--on-surface` ink), MultiSelect, Listbox, **EntityCombobox** (Decision #694 — a searchable directory field composed over AutoComplete, never a second listbox: an injected `search(q, signal)` that aborts the previous call, `freeText` so the field always keeps what was typed, 180 ms debounce with two skeleton rows. Each suggestion is a 24px `Avatar` square logo tile — the image, else a `fallbackIcon` (`building` · `graduation-cap` · `award`) — then the name and a `--text-xs` middot meta line (country · industry · issuer), never a pill; `textOnly` drops the tile for word lists. While the typed text matches no option exactly, a last row offers `Use “…”` with a plus mark and the meta "Not listed — kept as you typed it". `onTextChange` reports typing (the consumer clears its match id), `onPick` the chosen `EntityOption`; `openOnFocus` lists a short directory before a keystroke. A long name and meta are cut to one line at rest; the active row (hovered or reached by keyboard) wraps them in full, and under `(hover: none)` every row wraps, so near-identical names ("App Development with Swift …") are told apart before the pick (Decision #695). Owns only the row layout, `entity-combobox.css`), **AutoComplete** (the WAI-ARIA editable combobox: `sections` render labelled `role="group"` blocks that Up/Down cross as one list; `loading` draws skeleton rows (after any rows already shown) and sets `aria-busy`; a `removable` section — or a per-row predicate — lets Delete or the row's hover/active-only remove control forget a row, announced through `aria-describedby`; `onSelect` replaces the commit (return `true` to keep the panel open for an in-panel action such as Retry); `freeText` binds the value to the typed text and Escape on a closed panel clears it; `openOnFocus` + `onOpen`; `emptyMessage={null}` keeps an empty panel shut; Home/End stay with the caret, Alt+Down/Alt+Up open/close, Enter with no active row closes and lets the form submit; a polite status line announces loading and the row count. `bare` + `inputClass` + `anchorRef` render the wrapper and control as `display: contents`, so the input sits directly in a host's own search pill and the panel aligns to the whole pill — the app's `SearchSuggest` typeahead uses this in the shell `NavSearchBar`, the hero `SearchBar` and the results `ResultsHeader`; a section's `action` (`{ item, icon }`) draws a small circular ghost icon option on the label line — still an option, reached last in its section by the arrow keys and named by `item.label` — which `SearchSuggest` uses for "Clear recent searches"; the panel is glass, the megamenu's veil on a `::before` underlay with the rows scrolling in `__scroll`, Decision #356), Chips, TreeSelect, CascadeSelect, Slider (`allowCross` lets a range's two handles pass THROUGH each other — each keeps its DOM identity across the crossing so pointer capture and focus stay on the handle the reader is holding, and only its spoken role, "minimum"/"maximum", follows the value; a focus-gated wheel steps the focused handle, focus being the gate because the event reaches the track merely by the pointer resting over it, while Ctrl/Cmd + wheel needs only hover — the `NumberInput` two-gate rule; pressing the bare track jumps the nearest handle there AND keeps dragging it until release, so click-then-drag is one gesture — Decision #159), **RangeSlider** (alias `DualSlider` — the dual-thumb track over two adorned `NumberInput` boxes, one value set two ways and re-sorted whichever way it was changed, so typing a minimum above the maximum swaps the pair rather than refusing the entry; tab order is lower handle → upper handle → minimum box → maximum box, and the boxes are always the ORDERED pair), **StarRatingInput** (a half-precision star rating modelled as ONE `role="slider"` rather than a radiogroup — a value that steps by halves is a number on a scale, not one of five choices — with Arrow ±precision, PageUp/Down ±1, Home/End, pointer-position half previews in either writing direction, and click-again-to-clear; every star is the registry `star` glyph twice, an outline under a width-clipped filled copy, so the two cannot drift geometrically; the fill is `--ui-star-fill`, defaulting to the amber `--warning` ramp and re-tonable by the host, the rest state the neutral `--outline`), **MilestoneSlider** (a discrete, NON-LINEAR track of named stops equally spaced whatever their values — `Same day · 1–3 days · 1 week · 1 month` — composed over `Slider` so keyboard, wheel and capture are inherited; ticks beneath, the selected stop's label riding the handle, and `aria-valuetext` speaking the LABEL, never the index), Knob, SortControl, **ZoomSlider** (THE zoom control, Decision #223 — `zoom-out` / `zoom-in` lens buttons as ghost circles that step once on a press and repeat while held (`useHoldRepeat`, Ctrl/Cmd at press = a fine step), a muted rail with NO progress fill and a neutral handle, optional segment markers (`segments={0}` for none) and centre marker (`center={null}`), or several transition markers through `marks` for a track cut into more than two zones (Decision #326), Ctrl/Cmd + wheel steps on hover; `onStep` keeps a non-linear surface's own step maths and `onValueChange(v, source)` tells a `"drag"` from a `"step"` so a host can ease steps; used by every view rig, the timeline rig, the crop stage and the inspector's image zoom), **SplitBar** (the proportional basis-point split — one rail of segments, solid ramp tones cycled from a supplied list of categorical tone TOKEN NAMES (default the six `--split-bar-tone-*` declared in `split-bar.css`), and a `role="slider"` handle between each pair of neighbours. Handle `i` trades integer basis points between segments `i` and `i + 1` ONLY, so the whole is exactly 10 000 bp by construction; a `held` segment locks both its handles and is never changed by a neighbour; each segment's `min` (default 0) is a floor. Pointer 1 bp; arrows 1% (Shift 0.1%); PageUp/PageDown 10%; Home/End to the handle's reachable ends; horizontal arrows invert under RTL. Each handle speaks the LEFT neighbour's share as `aria-valuemin/max/now` in percent with two decimals, `aria-valuetext` "<left> 42.50% · <right> 17.50%" and an `aria-label` naming both neighbours. Controlled — `value` + `onValueChange(next, "drag" \| "key")` per frame, `onCommit(next)` once on pointer release or key release, so a console marks itself dirty and never saves per frame; pointer capture, and Escape mid-drag restores the drag-start split. Widths ride `--split-bar-seg` through the `styleVars` seam as ProgressBar's does and are NEVER transitioned (a share must not be shown mid-animation); no segment gets a minimum visual width. Press is `scale(var(--btn-press-scale-icon))` on the handle (centred by margins so `transform` is the press alone), removed under both reduced-motion channels; below `--bp-md` or on a coarse pointer the hit area grows to 44px without changing the track's visual height. The legend is a `MetaLine` of tabular percentages — no chips; `legend={false}` leaves it to a consumer that draws its own (the team Payouts module's legend carries each member's hold toggle, Teams C4). Every number lives in the pure, exported `fields/core/split-bar-model.ts`, whose outputs assert the 10 000 invariant; an unbalanced input (server drift) locks every handle rather than compounding it), DatePicker (`variant` — Decision #379 — sets the popup trigger's own `.ui-field` surface, so `variant="bare"` reaches the box it describes; a `class` lands on the wrapper and never could; a click anywhere on the field opens the calendar and puts focus in it — the first empty segment, else the first — while the icon toggles; the segments' separators follow `dateFormat` unless a `delimiter` of `/`, `.` or `-` overrides them; while open, Ctrl/Cmd + Left/Right steps a month, Ctrl/Cmd + Up/Down a year and Ctrl/Cmd + Shift + Up/Down five, from either the segments or the grid, the focused day travelling with the view so the grid keeps focus; over the panel a wheel notch steps one month and Ctrl/Cmd + wheel one year on a non-passive listener — scrolling DOWN steps forward and up steps back, the direction the `/calendar` Month view and any scrolled page travel (Decision #415; it was wheel-up-increments, as on `NumberInput`) — with a stream latched to ONE step until it pauses (50ms) or reverses, so a trackpad flick and its momentum are one step and a notch is exactly one; `wheelNavigation` defaults on in popup mode and off inline, and `DateTimePicker` opts its inline calendar in; a step that leaves no selectable day in view is refused as the chevrons are; Escape commits nothing, returns the view to the committed or typed date, and hands focus back to the field; the segments are spinbuttons and carry no popup state, since ARIA 1.2 allows neither `aria-haspopup` nor `aria-expanded` on one: the calendar button holds all three popup attributes, and the first segment names the panel by `aria-controls` only while it is open, since a closed panel is not in the DOM (WP4, `fields/core/date-segmented-aria.test.ts`); the rules live in the pure `fields/core/calendar-nav.ts`. Enter on the segmented field opens the calendar only while the date is INCOMPLETE — a complete date is a finished answer, so Enter is left to the surrounding form's implicit submission or a wizard's next-field rule, and Space opens the calendar at any time; Up/Down step the focused segment — the day and the month wrap (the day inside the month the others name; a month or year step clamps the 31st), the year stays inside `minDate`/`maxDate`'s years (its `aria-valuemin/max` too), an empty segment steps from the month in view, and a step that lands on the committed value fires no `onValueChange` (the pure `fields/core/date-segments.ts`, Decision #415); while the reader is in the field the active segment is drawn at `--on-surface` and `--fw-semibold` and its neighbours and the separators at `--text-secondary` — no box, tint, ring, caret or selection wash, and at rest the value reads in the field's ink — on boxes sized from a registered `--dp-seg-ch` (`@property`: one regular-weight digit, resolved on the row), so the semibold segment never widens, with day and month reserving 3.5 digits so a semibold `MM` placeholder fits; the month grid speaks the mini-month's visual language — one-letter weekday strip, seam-separated square cells on `--fld-opt-h`, the week band on the ROW as one continuous pill (today's week at rest, any week on hover), today the single solid `--primary`/`--on-primary` mark with no ring, and the selected day and range opaque `--tint-heavy`/`--tint-strong` mixes against `--surface` so they never compound with the band or read as today — copied rather than imported, because `calendar.css` ships only through the Calendar island; its month/year controls are the package's own `Select`, the year one windowed over a `yearSpan` that defaults to ±100 years and opens scrolled to the current selection), **TimeTumbler** (a drum-roll time picker — two reels, and under `hour12` an AM/PM switch beside them, drawn as a combination lock: pointer/touch drag with a release flick, wheel/trackpad, ▲/▼ controls that point at their target (the reel ascends downward, so ▲ brings the smaller neighbour above the centre into it and ▼ the larger one below, the way scrolling down turns it forward; each is named by what it does, "Decrease hours" ⁄ "Previous year" on ▲; owner direction, 2026-12-06), keyboard (Up/Down — Up still increases, the spinbutton convention — PageUp/PageDown a quarter turn, Home/End) and DIRECT numeric entry, because the centre cell IS the `role="spinbutton"` rather than a display with a hidden input beside it. One reel is `TumblerColumn` (`fields/components/`), shared with `MonthPicker`'s year: `wrap` (default on) lets a time reel turn past its ends while a year reel stops at them with that end's control disabled, and `width` (default 2) sets how many typed digits resolve a cell, so a year waits for all four. The selected cell is placed by LAYOUT and every gesture commits a whole number of cells synchronously — the reel’s transform carries only the sub-cell remainder — so the drum lands on the value the gesture asked for in a background tab, where rAF and every transition are frozen. `minMinutes`/`maxMinutes` narrow the REELS rather than rejecting a value afterwards, and a bound that misses the `minuteStep` grid is offered anyway, or a coarse step would make the earliest legal time unreachable; the faded neighbours are `aria-hidden` affordances, never content. The selected value sits in a solid `--primary` band under `--on-primary` ink, the mode-invariant filled pair (≥ 4.5:1 in all four mode/contrast states), inset `--space-1` so the viewport's `:focus-within` contour never fuses with it; a three-cell lens copy of the reel, clipped to the band and turned by the same `--tmb-drag`, keeps a glyph light exactly where it crosses the band mid-drag. Disabled steps the band to `--surface` under the disabled ink, read-only keeps it whole, forced colours take `Highlight`/`HighlightText`, and `MonthPicker`'s year reel shares it. Under `hour12` the hour reel is the whole day in 24-hour order (12, 01 … 11, 12, 01 … 11; `hourReel`), so stepping, scrolling, dragging or flicking across 11 ↔ 12 flips AM ↔ PM on the reel alone; PageUp/PageDown are six hours and Home/End the first and last offered hours. AM/PM is a two-option segmented switch stacked to the drum's height beside the minutes (`role="radiogroup"` of two `role="radio"` buttons, roving tab stop, every arrow moves to and selects the other half, Home/End to AM/PM, press feedback a `transform: scale()` removed under both reduced-motion channels); a half with no legal hour under `minMinutes`/`maxMinutes` is disabled, and a press keeps the clock-face hour and moves it into that half (`hourInHalf`). A typed hour resolves inside the half on the switch (`resolveTypedHour`: `3` at 5 PM is 3 PM, `12` is noon in the PM half; the other half only when the current one does not offer that number), and the hours spinbutton's `aria-valuetext` carries the half ("5 PM"). `TumblerColumn` takes an optional `valueText` (`aria-valuetext` override) and `resolveEntry` (typed-entry resolver override); Decision #711), **DateTimePicker** (ONE popover composing the inline `DatePicker` and the `TimeTumbler`, returning a single `Date` that carries both. `min`/`max` constrain the TIME on the boundary day and not merely the date, so a legal day can never be left holding an illegal hour; `defaultOpen` and `onClose` serve an in-place edit, where `onValueChange` fires on every tumbler cell and the close is the commit; the composed calendar keeps its grid and loses its card, since a bordered card inside a panel is a box in a box (§B.4)), **MonthPicker** (a month and a year, no day; Decision #692. The trigger is a typed `.ui-field` entry (`role="combobox"`) with a calendar glyph; it reads "Mar 2019", "March 2019", "2019 Mar", "03/2019", "2019-03" and a year alone, refuses a two-digit year rather than guessing its century, previews as it is typed and commits on Enter or blur. The popover sets the twelve months as a 3 × 4 grid (a roving tab stop: arrows by one and by a row, Home/End to January/December) beside a year reel that is the `TimeTumbler`'s own column, so a year turns the way a time does; picking a month commits and closes, and turning the year moves a held value's year and keeps its month. The value is `"YYYY-MM"`, or `"YYYY"` for a year whose month is not known; `min`/`max` take either form, a bare year widening to its first or last month, and they disable the months and stop the reel rather than rejecting a value afterwards; ArrowDown on the entry opens the panel on the value's year with the month focused; Escape closes the panel and nothing else. The rules live in the pure `fields/core/month-value.ts`), ColorPicker (`variant`: `square`, a saturation/brightness area over a hue rail, or `wheel`, a hue/saturation disc over a brightness rail, Decision #395), FileUpload (`aria-describedby` reaches the drop zone, or the basic picker, so visible limits are heard as well as seen — Decision #276), FormControl (`--space-2` from the label row to the control; the reserved hint row keeps a `--space-1` margin, its line box making the visible gap ≈ `--space-2` — Decision #346; its render child also receives `labelId`, the visible label's id, for a control `<label for>` cannot name — a `role="radiogroup"`, a listbox — Decision #276; `hint` renders behind a **HintPopover** "?" beside the label by default — `hintMode="inline"` keeps it a visible line — and `note` is live text such as a counter that always shows in the reserved row; the wiring is the pure, unit-tested `formControlRows`, Decision #305; optional `labelAside` puts meta text — an "Optional" `MetaLine` — at the far end of the label row, outside the `<label>`, Decision #664), **FieldLegend** (the one-line explanation an asterisk needs), **status marks** (AlertMark/CheckMark/GateMark/BusyMark + `FieldMark`/`statusMark` — the §A.5 icon channel rendered into every `.ui-field__mark` slot), **SelectionCheck** (the circular selected-state mark — a hollow `--outline` ring, a solid `--primary` disc with an `--on-primary` tick when `checked`; `md` 20px for a tile corner, `sm` 16px for a list row; decorative, so the wrapping control owns `role="checkbox"` + `aria-checked` or `aria-pressed` — the catalogue card select and lane facet rows, Decision #220), **MoneyInput** (Decision #217 / catalogue §4.5 — `value` / `onValueChange` in integer MINOR units, `currency`, `min`, `max`, `locale`; `inputmode="decimal"`; what is typed is read with the locale's own group and decimal separators by string arithmetic, never `major × 100`, clamped and re-grouped on blur through `Intl.NumberFormat` by the locale's OWN grouping rule (the `Intl` default, never forced `useGrouping: true`), so the box prints exactly the digits a `MoneyView` of the same amount prints in that locale — pt-PT's "1000,00", not "1 000,00" (Teams C4 visual); the currency mark sits on its locale's side as an adornment the input names in `aria-describedby`, the figure against it (a trailing mark, "12,00 €", aligns the figure to the end); it carries `NumberInput`'s gesture rig through that control's own hooks and CSS (`ui-number-input` mixed into its root, the mark as `ui-number-input__lead`), Decision #745 — the mark slides the amount on the same accelerated curve at `MONEY_FIELD`'s 3px per step, the `−` `+` pair in the trailing slot steps and ramps on hold, ArrowUp/ArrowDown step, a focus-gated wheel steps (Ctrl/Cmd + wheel on hover), a step is one whole currency unit (`step`, in minor units) and Ctrl/Cmd one minor unit, and the input is a `spinbutton` whose `aria-valuetext` names the currency; `core/money-input.ts` round-trips en-GB / de-DE / ja-JP; its consumers are a business's Spend module (`/businesses/:h/spend` — the approval threshold, and each member's spending limit and per-purchase cap, Decision #246), its Billing module (`/businesses/:h/billing` — the balance floor, Decision #247) and the team Payouts module's Preview amount (Teams C4), whose ledger passes the same `displayLocale` to the box and to every figure's `MoneyView` (the server's minor units through the `minor` + `currency` shorthand), so the amount typed and its total read in one number format; the app's other money fields, the catalogue editor included, are `NumberInput` in `currency` mode with the shared `MONEY_FIELD` preset and `moneyDigits(currency)` from `apps/web/utils/money-field.ts`), **NumberStepper** (− / + around a typed `role="spinbutton"` with `aria-valuenow/min/max/text`; ↑/↓ step, PageUp/PageDown big-step, Home/End go to the bounds, every value snapped to the step grid from `min` and clamped (`core/number-stepper.ts`); the buttons are pointer affordances outside the tab order), **DurationPicker** (no surface uses it since Decision #525 put the catalogue's session length on a `Slider` beside a minutes `NumberInput`; it retires with `NumberStepper`'s last user, the calendar's recurrence interval; a `SelectButton` of 15/30/45/60/90-minute presets plus "Custom", which reveals a `NumberStepper` over 5–600 in fives; a non-preset value reads back on Custom; the root is a size container, and below 30rem the presets wrap into a three-across track instead of overflowing a phone column), **TagCombobox** (ARIA 1.2 combobox — `aria-expanded` / `aria-controls` / `aria-activedescendant` over a body-portalled listbox of suggestions from an injected `suggest(q): Promise<string[]>`; Enter or comma commits, Backspace on an empty query removes the last tag, Escape closes then clears; case-insensitive de-duplication, `max` (default 10) and `maxLength` (40); the "7 of 10" count is inline `--text-secondary` meta, not a chip; keys are the pure `reduceTagCombo`; optional `labelFor(tag)` reads a stored key as words in its tokens, suggestions, remove labels and announcements — the reducer's `labelOf` — and optional `createLabel(q)` renders the suggestion equal to the typed query as the free-text row, "Add “q”" (Decision #663); `tokens={false}` leaves the field for typing only, for a caller that lists the chosen tags itself, and `onQueryChange(q)` reports every query change (Decision #664)), **EmojiPicker** (a non-modal `role="dialog"` Popover named "Emoji picker" over a host-owned trigger — `aria-haspopup="dialog"` / `aria-expanded` / `aria-controls` — holding a search field, a `role="toolbar"` category bar of nine icon-only ghost buttons with a roving tabindex, an ARIA grid of native ghost emoji buttons with a 2D roving tabindex under sticky section titles, and a preview line; search is lexical + prefix + one-to-two-edit fuzzy + feeling-word synonyms over CLDR labels, tags, GitHub shortcodes and emoticons (`searchEmoji`, whole-query shortcode/label/emoticon hits outrank any per-word sum); a category press scrolls to its section while browsing (`aria-current`, scroll-spied) and toggles a results filter while searching (`aria-pressed`); keys: Enter/ArrowDown search → grid, arrows move (Up from the first row returns to search), Enter/Space insert, a printable key or Backspace returns to search and edits it, Backspace on an empty search or Escape closes via `onReturnFocus`; picking never closes; focus starts in the search on `(pointer: fine)` and on the panel itself on touch; the `emojibase-data` JSON is fetched on first open from `/vendor/emojibase-data/{version}/` (`emoji-vendor.ts`, served by `vendorAssets()`), never bundled, emoji newer than Unicode 15 dropped; off-screen sections skip layout via `content-visibility: auto` instead of windowing; the host owns the caret — the chat composer's `ComposerEmojiAction` adds ⌘E / Ctrl+E). All geometry and every state read the `--fld-*` contract (§A.7). Screen sharing mode (§B.14 A): a `NumberInput` that is `sensitive` (default: every `currency` field) keeps the fixed mask run in its box while the mode is on — each edit lands on the draft through `beforeinput`, so neither the digits nor their count reach the screen, never `type="password"` — drops `aria-valuenow` for "Amount hidden while screen sharing", submits its `name` through a hidden input, and carries a press-and-hold **Show** (`Button` text, icon `eye`) that reveals the value only while a pointer or Space/Enter holds it. **MoneyInput** (always money) and a `currency` **NumberInput** take the same treatment through the shared `useHoldToReveal` |
| **features/quotes** (Decision #522) | **QuoteThreadCard** — one quote move inside its message bubble: the move from the viewer's side, the listing, the terms as they stood (price, turnaround, revisions, up to four deliverables), the **Terms ref** (the first eight characters of the terms' SHA-256, the full hash in a `Tooltip`), where the offer stands now as a lifecycle `Tag`, and the act the viewer may take on the request's live offer (Accept · Decline · Continue to checkout · Withdraw). Unboxed inside the bubble; read through one batched `quote-cards-state` request per thread. **QuoteCard** gains the buyer's answers, the terms reference and a `<details>` history of every move; **QuoteOfferDialog** composes a seller's own quote with a service picker; **QuotePanel** offers **Send a quote** in the conversation drawer and the catalogue client drawer. |
| **features/view · features/projects** (Decision #522) | **SeatShare** — the buyer's own seats on a group session in the lane body: one Meta sentence, who claimed the shared seats, and a Share control that becomes a read-only link field with Copy link and Turn off; with the email switch on (`canEmail`, MK-61, Decision #752) an email field and an outlined **Send** under the link send it to one address, and the confirmation never says what became of the address. **SeatInviteLanding** — `/invite/:token` for a seat link: who shared a seat on what, how many are left, and **Claim your seat** only while the link is open to this reader (copy pinned by `seat-invite-copy.test.ts`). **SessionAnswers** (MK-55, Decision #752) — the host's read of each booking's answers in the session sidebar. **EmailInvitationLanding** (PROJECTS NO1, Decision #566) — `/invite/:token` for an email invitation, on `invite-landing.css`: who invited the reader to what and as which role, then **Accept** (the one fill) and an outlined **Decline** only while it is theirs and open; `not_yours` names the masked address and links to the email settings (copy pinned by `email-invitation-copy.test.ts`). |
| **features/profile** (Decision #688) | **WorkGrid** (+ the `WorkGrid` island) — the portfolio's "Selected work" as a 3-column grid of 4:3 tiles (2 below a 48rem `pf` container, 1 below 30rem), the title and `client · category` UNDER the picture as Meta text, a piece of several items saying how many. A video tile plays muted and looped and a 3D tile turns on a turntable while on screen; hovering or focusing one piece sets `data-dimmed` on the rest (blur at half `--scrim-blur`, lowered opacity) and pauses their media; nothing moves on its own under either reduced-motion channel or on a low-spec device (`hardwareConcurrency <= 2` or `deviceMemory <= 2`), where a video rests on its poster with Play. `mode="editing"` takes the owner's chrome per tile. **WorkTileMedia** — one tile's still ⁄ video ⁄ model, the model drawn on a canvas. **WorkInspector** — the widescreen piece viewer in the stack-managed `Dialog`, `min(1280px, 100vw − 48px)` × `min(880px, 100vh − 48px)`: a `--surface-1` stage of about 68% (a video with its sound toggle, a model to orbit and zoom, a still to zoom into, ← ⁄ → and a thumbnail strip) beside a 32% rail (author, title, category, client, date, About, item count, then Hire · Message or the owner's Edit piece pushed to the rail's foot); stacked below 768px. **PortfolioDialog** — Add ⁄ Edit work (Decision #693): a Media head, then a centred `MediaSlotGrid` (`layout="centered"`, 4:3, at most 40rem) of five cards, three over two at one width; slot 1 is the piece's cover (`1 · Cover`) and there is no separate cover control. Every empty slot opens the ONE File Picker, as on the showcase (`AssetPicker` in attach mode over `Image` · `Video` · `3D`, capped at the room left, confirming "Add to piece": the library, or an upload into it), and rows picked there or files dropped anywhere on the grid fill the next empty slots in order; a filled card shows its still, a video's first frame with a play mark or a model's glyph, an upload's progress as `--pf-progress`, the grip and Remove in its top corners and its caption field below. Then a free-text `AutoComplete` Category over the curated list, Title, Client, About, Public. A piece that still carries a stored cover opens with a note and retires it on save. Add work opens on the cover slot and Edit on the dialog's title (`initialFocus="title"`), so a Remove is never the first stop. **OwnerPortfolio** — the owner's Selected work: in Edit mode the section is an OS-file drop target (`.pf-wdrop`, a dashed `--primary` outline and a `--surface-1` veil reading "Drop to add new work" while files are over it) that opens Add work with them. **ShowcaseEditor** — the hero's six-slot `ShowcaseGrid` (`1 · Thumbnail`), standing in Edit mode with no pencil; it reorders the Kanban way (Decision #693) and writes the new order optimistically, rolling back if the save fails; files dropped on a slot fill it, then the empty slots in order (`core/showcase-drop.ts`), the slot under the pointer outlined in dashed `--primary`. **ReviewsList** summary (`.pf-rsum`) — a solid `--surface-1` region (no border): the score at the display register, its stars and count, the 5★→1★ bars (`--pf-share`), each side's score under All, following the stance filter; rows below are hairline-separated, the review set as a quote. **ProfileAvailability** — a solid `--surface-1` region: the status dot and a semibold status with its next edge, `zone · time` as Meta, a Mon–Sun `ol` of 24-hour tracks (`--surface-2`) with the day's bands, today in `--on-surface` and a now tick while the clock is shown, then Book consultation · Edit hours · Full calendar. Feature components, not `@projective/ui` roster entries, until a second surface needs them. |
| **features/workspaces · features/home · features/profile** (Decision #713) | The team and business console on `/home`'s command center. **ConsoleOverview** (server) — the Overview: a centred identity hero in `home-band` classes (`EntityMark` `lg`, the name with its `VerificationStampBadge`, one `MetaLine` — handle · lifecycle · Standing rung · the wallet's available `MoneyView` · acting), then `HomeOverviewView` with its new **`slots`** (`readiness` replaces Home's own strip, `main` follows Proposals, `aside` follows Teams): the readiness slot is the Discovery strip for a published team, else **ConsoleSetupStrip** (island — Home's `HomeSetupStrip` and a text Hide, dismissed per member before paint by `heroDismissGuard`); `main` is a business's Recent escrow & spend and `aside` a team's Roster & split or a business's Wallet (`HomeSection` panels, `home-list` rows, money only as `MoneyView`). **ConsoleHeroActions** (island; the `workspace.css` carrier) — the hero's Act as (`ContextSwitchControl`, block) and a text Public page link. **ConsoleHomeTab** — Analytics and Activity are Home's own views over the entity, under **`HomeTabPathContext`** (`home-nav.ts`), which moves their range, category and paging links onto the console's address. **ConsoleSettings** (server) and **ConsoleSettingsNav** (island; carries `settings-home.css`) — Settings as an in-canvas `.wsp-settings` grid (`15rem` beside `1fr` from `--bp-md`, the rail sticky with its one hairline on `border-inline-end`; stacked below): `LaneSearch` over a `TreeNav` of the sections, then one section at `--measure` — the hub reuses `/settings`' `stg-attention` list and `stg-hub-card` directory, and General & identity and Lifecycle are **TeamSettingsScreen**'s new `section` prop on both kinds (`null` draws no fields, so the header band's Publish is the same on every section). **ConsoleProfileHost** (server) — the Profile tab: `ProfileHero` with its new **`host="console"`** (no visitor controls, trust marks, metrics or followers; the name an `<h2>`), `OwnerContextBar` narrowed to the console's blocks, `ClientProofStrip`, and one hand-off line to `/@handle`. Retired with it: `WorkspaceOverview`, `SetupHero`, `IdentityBand`, `OverviewNotices`, `TelemetryDeck`, `NeedsAttention`, `CashFlowPanel`, `OverviewRegion`, `ProjectList`, `ActivityFeed` |
| **features/workspaces · features/home · features/profile** (Decision #715, amending #713) | The console meets `/home` and `/@handle` in full. **No header band** on Overview · Analytics · Activity · Profile · Settings (`BANDLESS_MODULES` in `workspace-header-slot.tsx`; row 1 of the frame collapses). **ConsoleHomeTab** draws `ConsoleHero` and **`HomeDockTabs`** (new `label` and `clientNav` props — the console opts out of Fresh client nav, having no `home-body` partial) in the canvas over Overview · Analytics · Activity. **ReadinessScoreStrip** (island; carries `readiness-score.css`) — a business's Readiness Score as `ProgressStrip` `layout="split"`: the left segment (`onOpen`, `aria-haspopup="dialog"`; amended by #719: a `Popover` target first, as `/home`'s pill) opens **ReadinessScoreModal** (`features/workspaces/components/`, Decision #716; it replaced #715's `Popover` of the steps by phase) — the Discovery Score modal's own layout and sheet over `readinessCard()` (`core/readiness-card.ts`, unit-tested), see the Discovery Score card entry — the right segment links the next step in place, or is muted `MetaLine` text when the viewer may not take it (`readiness-model.ts`, unit-tested). **HomeSection `hint`** + **HomeHint** (island, `HintPopover`) — a region's explanation as a `?` beside its overline title, kept in the DOM as `aria-describedby`; **HomeEmpty `text`** is now optional. **HomeProjectRow** replaces `HomeProjectCard`: Active work is a tile of hairline rows. **ConsoleProfileHost** (server, rewritten) — Profile is its own lane row hosting `/@handle`'s owner layout: `pf-ownerbar` with a text Back to Overview, the score pill centred and `OwnerBar`'s icon buttons, then `ProfileHero`, `OwnerContextBar`, services, products and **ProfileTabs** with its new **`hostPath`** (tabs as `?tab=` on the console address). **OwnerBar** icon buttons take `Tooltip` instead of a native `title` (on `/@handle` too). **ConsoleSettings** loses its hub (`stg-hub-card` directory and the rail's Overview row): a `.wsp-settings__pagehead` (title + **ConsoleCommit**, island, reading `moduleCommit`), Needs your attention only while something does, Members & access as a `.wsp-settings__links` hairline list, each section's lead a `?` hint. **ModuleCommitButton** — the module commit at its filled tier, shared by the header band and `ConsoleCommit`. Retired: `ConsoleSetupStrip`, `HomeProjectCard`. |
| **features/home · features/workspaces · features/shell** (Decision #718) | **The full-width hero top bar and the five-status model.** `HomeBand` and `ConsoleHero` share one `.home-acts` grid (`minmax(0, 1fr) auto minmax(0, 1fr)`) spanning the page: the status pill at the far inline start (`HomeStatusControl`; empty on an entity), the acting-as pill or Act as true-centred, the `···` kebab flush to the inline end under a `Tooltip`. The islands draw their cells inside `.home-acts__pair` (`display: contents`). **ConsoleHeroActions** (island) is Act as plus the console kebab (`heroMenuRows`: View public page · Edit profile · Team ⁄ Business settings, each only where the viewer may open it). The identity (avatar, title, MetaLine) stays centred at `--home-band-max`, and the status never sits in the MetaLine. **HomeDockTabs** takes `settingsHref` and draws Settings in `DockTabs`' new `end` slot: icon-only, `Tooltip`, `aria-label="Settings"`, and a full load. **UserStatusPicker** opens with the **Sync with calendar & working hours** `ToggleSwitch` (its hint says what the sync reads now), then the five statuses as a radio group with the one showing now checked. Auto is gone. **UserStatusTrigger** and **HomeStatusControl** always name a status (`ownStatusReading`: Available when unread), never "Set a status". The working-hours link reads "Working hours". |
| **features/workspaces · features/discovery** (Decision #719, amending #715 and #716) | **The Readiness Score pill opens a popover first, then the modal, like `/home`'s.** **ReadinessScoreStrip**'s left segment is the `targetRef` of the same non-modal `Popover` (`.discovery-pop`) as the Discovery strip, holding **PhasePopoverBody** (exported from `DiscoveryPhasePopover.tsx`: the overline, phase name, note, the current phase's open rows and the icon-only expand, now shared by both scores); the expand (`READINESS_EXPAND_LABEL`, "Open the full Readiness Score") closes it and opens **ReadinessScoreModal**. With nothing left to do there is no popover and the segment opens the modal directly. The bar fills **in order**: `readinessCard()` pours `percent` into the phase segments left to right, so a later phase never lights before an earlier one. A composite step (a business's "Complete the business profile", a team's "Complete the team profile") is a `DiscoveryStepGroup` of its parts in both the popover and the modal; a part the viewer may not take is a static `.discovery-part__label` with no chevron. **PublishWorkspaceButton** (`features/workspaces/components/`, carries `publish.css`) + **PublishWorkspace** (island wrapper for the server-drawn hero): a draft's Publish, the tier-3 filled `Button` (`size="sm"`) over `WorkspaceService.update({ status: "active" })`, reloading on success and saying a refusal in a `--danger` meta line under it (`role="alert"`). It is offered by one rule, `publishAction()` (`core/publish-model.ts`, unit-tested; a `draft` and a `manage_settings` holder), in three places: the console lane's header under the identity block (`fluid`, the zone's one filled control; `ConsoleHeaderZone.publish`), under the command-center hero's facts inside `.home-band__identity` (the hero's one primary action; `.home-acts__start` stays the status pill's) and Settings' own page-head commit. |
| **features/workspaces** (Decision #720, amending #719 (E)) | **Publish finishes the profile, then asks.** **usePublishFlow** (`hooks/usePublishFlow.ts`) is what pressing a draft's Publish does in all three places (the lane header, the hero, Settings' page-head commit): it reads the detail fresh, and `publishStep()` (`core/publish-model.ts`, unit-tested) sends it on: a profile part left (`WorkspaceDetail.publishBlocker`) navigates to that part's editor on the console Profile with the target flash armed (the button shows its spinner while it reads, and never opens a dialog it would then abandon); nothing left opens a **ConfirmDialog** (`publishConfirm()`: "Publish {name}?", what the page does under its visibility, what being live lets it do, that it never returns to draft; accept `Publish team` ⁄ `Publish business` at the primary severity, reject "Not yet"); only the accept writes `active`. **PublishWorkspaceButton** draws the dialog itself; Settings draws its own beside Archive's and adopts the published detail instead of reloading. A refusal the server names as `publish_incomplete` opens the part it names; any other is said where the button says it. |
| **features/workspaces · features/profile** (Decision #721, refining #715 and #689) | **The console identity opens the profile; the console Profile links its public page.** **consoleIdentityLink** (`core/lane-model.ts`, unit-tested; carried as `ConsoleHeaderZone.identity`) — the console Profile for an `edit_profile` holder (`aria-current="page"` on it), else `/@handle` while `active`, else none. The **WorkspaceLane** head and **ConsoleHero** draw `HomeBand`'s pattern over it: the name is the link (`.wsp-lane__name-link` · `.home-band__name-link`, the register and ink kept, an underline on hover only) with a visually hidden ". Open its profile"; the mark is its twin (`.wsp-lane__mark` · `.home-band__avatar`), `tabIndex={-1}` and `aria-hidden`, so the destination is one tab stop; the `VerificationStampBadge` stays outside the link. **WorkspaceRail**'s mark takes the same destination (the Overview when there is none). **OwnerBar** gains `publicHref`: on a console Profile (**ConsoleProfileHost** `publicHref`) a third circle, **View public profile** (`globe`, `neutral` `outlined` icon-only `Button` with `href`, `aria-label`, portal `Tooltip`), between Preview and Settings; `/@handle` never draws it. |
| **features/workspaces · features/projects** (Decision #724, amending #259 and #307 (E)) | **The console's Projects, one screen for both kinds.** **EntityProjectsScreen** (island) is the module body of `/teams/:teamHandle/projects` and `/businesses/:businessHandle/projects` (it replaces `TeamProjectsScreen` and `EngagementRow`, both deleted, and a business's hand-off to `/projects`): a team's gate row (one `InlineNotice` per gate with its fix — Settings, or the structural Invite member), then **ProjectsToolbar** (the shared `.fx-toolbar`: bare `InputText` search with the `search` glyph, a bare status `Select` only when the view holds two statuses or more, `SortControl` Last activity · Due date · Value — Value for a Finance holder only), then **ProjectsTable** (`DataTable`: Project — title over counterparty · updated, an `AvatarStack` at its end — · Stage progress `n/m` over the due date · Workload Σ Wᵢ · Escrow held `MoneyView`, a Finance holder only · Status `Tag`; headers do not sort; the row kebab is Open board (pipelines only) · Open overview · Copy link) ⇄ **ProjectCard** (a `--surface-1` · `--card-radius` · `--elevation-low` card on the canvas, the title its stretched press target, a ui `ProgressBar` for the stage burn, the same kebab through `MemberActionsMenu`) on the Projects zoom. An empty view is the page's `EmptyState` (`projects` glyph — the registry has no `briefcase`) with one CTA. **ProjectPeek** (island) is the selection peek in the middle-nav panel (`dock="selection"` from 1280px, a right `Drawer` below; `?project=prj-…`): the stage burn and each stage (a check or ring marker, its status, due, Wᵢ against the cap, its held escrow), the people on it with their Wᵢ here and overall, the escrow held (a Finance holder only), and a filled Open workspace. The header band draws the Projects views as in-place `TabStrip tone="header"` tabs and a team's allowance as trailing `MetaLine` meta (`38/50 weekly · 12/12 ready`). **ProjectCreateModal** gains `billedTo`, which bills the project to a business and hides the Personal toggle. |
| **`@projective/ui/display`**    | **DataTable** (Decision #224 — the ONE table for every tabular surface, replacing the old `Table`, `FileTable`'s and `ListingsTable`'s markup: typed columns whose `type` picks the formatter — text (with a `lead` mark and a secondary line) · number · date (absolute or relative, the app may pass `formatDate`) · file (kind glyph, or a thumbnail at `thumbnailMinRowHeight`) · fileSize · image · status (one toned `Tag`, a lifecycle status, §B.11) · tags (middot text, never chips) · money (`MoneyView` micro; `income` = credit tone and `+`, `outgoing` = `−` in the deliberately neutral debit tone) · person (avatar + name) · people (`AvatarStack` + `+N`, names only in the label) · rating · duration · boolean · custom; selection none / single / multiple on the circular `SelectionCheck` in a `<button role="checkbox">` — Ctrl/Cmd toggles, Shift replaces with the range, Ctrl+Shift adds it, Shift on a check applies its new state to the range, Shift+Arrow extends, Space toggles, Ctrl/Cmd+A and Escape, the anchor an id (shareable as `selectionAnchor`); 3-state single or Shift multi-column sort (once a sort exists, the header's compact portal `Tooltip` says so with a `Shift+Click` key chip; `sortCycle`, `firstSortDir`, `sortKey` speaks the server's vocabulary); per-column filter popovers (text with in-cell match highlight · range in display units · date range · set); pointer / keyboard / double-click auto-fit resize previewed through CSS variables; drag or keyboard reorder through `@projective/ui/dnd`; a column chooser; `columnState` persistence (versioned, unknown ids dropped); `priority` hiding from the declared widths as the container narrows, then horizontal scroll with `pinned` columns; row link (`rowHref`, a stretched anchor), `onRowActivate` (with `activateOn?: "click" | "dblclick"`, default `click`; `dblclick` is the file-explorer model — a plain click selects the row and a double click activates it, while a touch tap, Enter and a `detail === 0` click still activate; Decision #399), a clickable row and a sortable header each compressing on press (§B.12 — the row by `scale(var(--btn-press-scale))` composed after its virtual position through the registered `--dt-press`, never on a press of a control inside it; the header like a text Button; both removed under both reduced-motion channels — Teams R1 visual), and `rowActions` on a kebab or meatball AND right-click through `ActionMenu.surface` (#222); `role="grid"` with a roving row tabindex; `client` or `server` data mode; sort, filters and selection each a signal, a controlled value or owned; the virtualizer in §C.5), **PermissionMatrix** (§B.13 — capabilities × roles, each cell `allowed` · `conditional` · `locked` · `off` carried by an opaque tint (`--primary-tint` · `--warning-tint` · `--surface-2` · the row's surface) AND a consumer-supplied `IconShell` glyph; `<table role="grid">` with a required `caption`, `th[scope=col]` roles (optional `meta` — one line, or one line per entry, the first level across the row — `locked` column with its own `lockedHint` reason, and an optional consumer header control — `columnActions`, e.g. a role's kebab `ActionMenu` — on the label's line, outside the roving focus, the role columns widening to seat it and every column's label then sitting on a `--fld-h-sm` line so names and counts stay level, Teams C3 visual), `th[scope=row]` capabilities (`hint`, `sensitive`) and `th[scope=rowgroup]` group rows in the section-header register; each `td` holds one toggle `<button>` named "<capability> for <role>: <state>" with `aria-pressed` true / false / mixed, or `aria-disabled` + `aria-describedby` when locked; `cellLock(row, column)` fixes one cell with its reason (a grant the editor may not make) — the cell keeps the state it draws, refuses activation and is described by that reason, one hidden sentence per distinct reason, and drops its interactive edge — kept edgeless under high contrast, where the other cells' edges harden (Teams C3, C3 review); one tab stop with arrow / Home / End / Ctrl+Home / Ctrl+End roving focus and no wrap; without `onToggle` it is `aria-readonly` and renders no buttons; fixed columns at least `--fld-h-md`, header row and capability column pinned on solid `--surface-1` inside a non-focusable `ScrollArea`, the capability column narrowing when the matrix itself is narrower than `--bp-sm` (a container query on the root); press `scale(var(--btn-press-scale-icon))`, none under both reduced-motion channels; pure model `core/permission-matrix-nav.ts`, stylesheet-free markup `components/PermissionMatrixGrid.tsx` so roles and names are unit-tested), TreeTable, Tree, DataView, VirtualScroller, Scroller, VirtualGrid, OrgChart, Timeline, GMap, AudioVisualizer, **VideoPlayer** (the ONE video surface, in two sizes — `compact`: Play ⁄ Pause + Mute as two ghost buttons in a corner; `full`: a glass transport bar with play · mute + an expanding volume slider · the clock · a seekable scrubber · a speed cycle, plus a centred paused-state mark. The `<video>` element is the single source of truth: every control writes to it and every piece of UI mirrors its events, so a host driving the element through `videoRef` — a carousel that lets only its active slide play — sees the controls agree with no second channel. Controls are hidden at rest and revealed by hover, keyboard focus or a tap (a second tap hides; a reveal on a playing video withdraws after a beat); the `full` bar also stands while the video is not playing. Every control stops propagation, so a press never follows a host's stretched link nor starts its swipe; a `children` slot layers a host's link and caption between the picture and the controls. Autoplay is always muted; an unplayable source (`#`, absent) renders the poster and NO controls; every colour is the scrim pair, on `::before` glass (§B.4.3), never a theme role; the fills are geometry that encodes a fact and are never transitioned. Reached through the narrow `./display/video` sub-path as well as the barrel), **MoneyView** (the single way a money figure reaches the screen, in the viewer's currency that `CurrencyContext` carries from the document root: an inline, baseline-aligned, `tabular-nums` amount in the VIEWER's display currency plus, when the figure is an estimate, an always-visible `≈` opening the amount's own run, and when it was priced in another currency its origin — `≈£78.50 (€90.00 EUR)`; never a hover, since the hover is unavailable on touch and this is the fact that says whether the number is exact. An estimate states its rate (Decision #337, ruling M5 (f); FBP UI5): a figure converted on the server or in the browser, or a `MoneyAggregate` summed over several currencies (its `estimated` · `asOf` · `stale` · `excluded`, which the `minor` + `currency` shorthand carries through `marks`), adds a `MetaLine` note in the meta register and `tabular-nums`. At `hero` · `figure` · `key` the note takes a line of its own (the figure becomes a block of lines as wide as the wider one, each following the surrounding `text-align`): `At rates from 1 Aug 2026`, `At stale rates from 1 Aug 2026` once the rate is past the freshness window, then `Excludes JPY · KRW` as text, never a chip. At `body` · `micro` it is inline and says only what changes the reading: `stale rate`, `excludes JPY · KRW`. The spoken label says the same (`approximately £78.50, converted from €90.00 EUR at a rate of 0.872222 from 1 Aug 2026, now stale`), and says a `sign` as a word, because the visible run is hidden from assistive tech and a debit must never be heard as a credit (`minus £2,059.06`, `plus £5.00, exactly`); the currency sweep speaks a swept figure's sign the same way. `hideNote` drops the note where the surface states it once for a group with **MoneyNote**; the figure keeps its `≈`. `hideOrigin` drops the indicator only where the surface itself names the other currency in visible text: the checkout's payment step and Buy now print every figure single-currency, say `Charged in USD` under the Order Total and open the exact figure and the locked rate from a tap-accessible ⓘ (`FxBreakdown`, Decision #433). Resolves its currency through props → the request context → the host's ambient resolver → the shared `@preact/signals` store, so the SAME component is correct in a zero-JS server component and reactive inside a hydrated island. Its text has ONE source (Decision #338 P5 (e)): `formatMoney` and `currencyExponent` are `@projective/types/finance/format`'s own functions, which the store re-exports, and the spoken estimate is `spokenMoneyLabel` with its rate through `fxRateLabel` (up to 6 dp), both exported from `./display/money`, so the app's currency sweep speaks a swept figure exactly as `MoneyView` speaks a rendered one. The minor units (pence, cents) sit on the SAME baseline as the major run — never raised — sized by `--minor-size` and faded by `--minor-fade` (§A.3, both widening under high contrast) through the per-step `--money-minor-size` / `--money-minor-fade` hooks: `hero` caps its tail at 0.42em, and `body`/`micro` keep it at full size and full ink because a split there is noise. Motion touches `opacity` only — never a property that carries the value. `exact` (Decision #435) prints a CHARGE as given: never converted, never marked `≈`, no `data-money` (so the currency sweep leaves it alone) and spoken as `£78.07, exactly`; its `reference` (`MoneyReference` — the listed figure and the server's rate label) follows as a secondary `ui-money__reference` statement, `Listed at €90.00 EUR at 1 GBP = 1.17 EUR` — inline at `body`/`micro`, on its own line under the amount at `hero`/`figure`), **MoneyNote** (`./display/money`, FBP UI5: a group's estimate stated once beneath the figures it qualifies, which render with `MoneyView hideNote` — the oldest rate's date, `stale` if any rate is, every currency left out, then `extra` facts such as each rate's statement, `1 USD = 0.7874 GBP`, printed only beside an estimate and left out while screen sharing because a rate is a figure; `values` are projected as `MoneyView` projects them (`useMoneyEstimate`), `estimate` adds one the surface holds, such as a checkout settlement's; renders nothing when nothing is an estimate or left out), **Card** (`elevated`/`filled`/`flat`, default **`filled`**; a **non-interactive** container — `raised` is a transient hover/drag/focus response, never a resting state; all geometry from the §A.3 card rhythm tokens, governed by §B.9), **StatusDot** (Decision #701: an availability status as a dot that reads by hue AND shape, so the statuses stay apart under the colour-blindness overlays and in high contrast. Solid `--success` is available; a `--danger` disc crossed by a bar is busy; a half-filled `--warning` disc is tentative; a `--swatch-purple` ring around a dot is focus; a hollow `--text-secondary` ring is not working and away. `sm` (8px) sits beside text and `md` (12px) on a larger avatar. `cutout` rings it in `--sdot-cut` (default `transparent`), which a host laying it over a picture sets to its own region tone. With a `label` it is `role="img"`; without one it is `aria-hidden`, and the text beside it must say the status), **Avatar** (fallback chain `image` → `fallbackImage` → initials of `label` → `icon`; `fallbackImage` is a host's stand-in picture, painted as a CSS background layer OVER the initials — fetched only when shown, and a stand-in that fails to load leaves the initials visible; it covers both "no photo" and "photo failed to load". The app draws every PERSON through `UserAvatar` / `UserAvatarStack` (`apps/web/components/UserAvatar.tsx`, which fixes the stand-in to `DEFAULT_AVATAR_URL` and requires `label`) and passes `kindFallbackImage(kind)` where one surface draws people and entities alike, so a team paints `/avatars/team.png` and a business or enterprise `/avatars/business.png` (the person default is `/avatars/profile.png`); group chats keep their own stand-in — Decisions #127, #714; `decoding` and `intrinsicSize` pass through to the photo's `<img>` as `decoding` and `width`/`height` (a numeric `size` by default), and the shell header's avatar is `loading="eager"` `decoding="sync"` at its painted size, Decision #697), AvatarGroup, **AvatarStack** (the data-driven cascading roster with a `+N` overflow chip and one composed a11y label; `fallbackImage` is forwarded to every face, never the `+N` chip; `total` names the group's real size when `people` is only a sample — a server's first five faces of twelve — so the `+N` counts everyone not drawn), Badge (+OverlayBadge), RatingStars, Chip, Tag (a permitted container under §B.11.3, filled with a SOLID tonal step, never a translucent `--primary` wash, §B.11.6: `filled` is the role's own fill and `--on-<role>` ink; `subtle` is solid `--surface-2`; `outlined` keeps a role-coloured border on a transparent ground. `outlined` and `subtle` share the label ink `--tag-ink` = `color-mix(in srgb, var(--tag-accent) 60%, var(--on-surface))` — raw role ink measured 2.57:1 for the light semantic roles and 4.38:1 for `primary`, while the mix measures 5.00:1 at worst across all 7 severities × 4 mode/contrast states — light `info` on `--surface-2`/`--surface-3`), **MetaLine** (THE non-actionable metadata line, §B.11.2 — `items` as strings or `{ text, tabular?, title?, node? }` — `node` renders in place of `text` when a fact is phrasing content such as a pinned `MoneyView`, `text` staying its plain form — falsy entries dropped, joined by an `aria-hidden` middot `.ui-meta-line__sep`; Meta register in `--text-secondary`, `size` `sm` · `xs`, `as` `p` · `span` · `div`; no container, no border, no fill; renders nothing when every entry is falsy; the markup is the stylesheet-free `core/meta-line.tsx` so it is unit-tested), **PaymentCard** (+ **PaymentCardOption**, + `paymentCardArt`) — the CR80/ISO-7810 saved-card instrument, its 1.586:1 face read from `--card-ratio-id1` (§A.3), with a real `preserve-3d` flip: three `aria-hidden` mask groups plus the REAL `last4`, and a back whose CVV box is `•••` **ornament** (never a value, never an `<input>`, no reveal affordance); art arrives as token expressions through `--pc-*` and geometry steps by `@container`, List, ListItem, Accordion (+AccordionTab; `variant="flush"` drops the tonal fill and inset for a disclosure inside a dialog or panel, Decision #388. Its header is a full-width ghost row: `--fld-h-sm` tall, `--radius-md`, a `--surface-2` hover, the chevron at the end, and a `scale()` press removed under both reduced-motion channels, so opening it never shifts the layout (Decision #701); `headingLevel` (default 3) sets each header's heading level and a tab's `headerId` names its header button, so a disclosure that is a page section keeps the page's outline and the id the page focuses, Decision #525), Carousel, **useSnapCarousel** + **CarouselPager** (the ONE horizontal media carousel engine — the `/[handle]` hero showcase and the `/view` listing stage both run on it, so drag, snap, keys and pager are identical on both (§D.8.0). `useSnapCarousel({ count, track, root?, loop?, onChange? })` → `{ active, index, moving, go, next, prev }` over a native `.ui-carousel-snap` scroll track — `scroll-snap-type: x mandatory`, one `__slide` snap point each with `scroll-snap-stop: always`, never a hand-rolled transform: touch and trackpad scroll natively; a mouse press that travels > 5px pans it 1:1 with snapping off (`data-carousel-state="dragging"`), the click after it swallowed in capture so letting go never opens a lightbox or toggles a video, and the release glides (over-damped, elapsed-time, watchdog-landed) to the NEXT slide on a flick or the nearest otherwise (`restSlide`), snapping back on only once it rests; a press on a slider, a form field or `[data-carousel-nodrag]` is never a drag. ← / → step it while focus is anywhere in `root`, reading-direction aware, skipping a key a control already handled or focus in a field / slider / arrow-key widget, and moving focus on to the new slide when the key came from inside one. The active index is a signal read from where the track comes to REST (`scrollend`, else 120ms still); `go()` sets it at once and scrolls smoothly unless either reduced-motion channel or a hidden tab asks for a jump; `moving` lets a host's autoplay hold under a finger. `CarouselPager` is the `‹ • • • ›` rail: a labelled `role="group"` of buttons (not a tablist), `aria-current` on the active dot, which swells into a pill; ≥ `--fld-hit` (24px) targets with the mark drawn by `::after`; chevrons with `aria-label` + portal `Tooltip`, glyphs flipped under `dir="rtl"`, disabled through `atStart` / `atEnd` only for a non-looping carousel; a polite visually hidden status (`live`, off for a host's own autoplay); `placement="overlay"` centres it on the stage's bottom edge on scrim glass on a `::before` underlay (§B.4.3 case 3) with Decision #101's measured inks (58% scrim, 72% dot); press `scale()` only, every transition and transform dropped under both reduced-motion channels; renders nothing under two slides. Pure rules `core/snap-carousel.ts` (unit-tested), sheet `snap-carousel.css`), Galleria, Image, **ProgressiveImage** (every card thumbnail's and every `Avatar` photo's `<img>`: the picture, else its BlurHash preview, else a neutral fallback slot — a zero-JS server frame whose ground colour is read from the hash's DC term on the server and whose full decode is painted client-side by ONE per-page watcher (`watchProgressiveImages`, document-level `load`/`error` capture + a `MutationObserver`, never a `src` rewrite), with optional `srcset` / `sizes` handed straight to the `<img>` so a processed image's WebP tiers are chosen by the browser (`sizes` is dropped when there is no `srcset` to size), reached through the narrow `./display/image` sub-path; `Avatar` renders its photo through it so a broken photo degrades to the same `fallbackImage`-then-initials a photo-less avatar shows; the pure decoder is `./display/blurhash`), **Flag** (Decision #156 — a circular national flag from an ISO 3166-1 code or `EU`, drawn inline from `flag-art.tsx` so it renders identically on every platform (regional-indicator emoji draw as two letters on Windows); `xs`–`xl` on the icon ramp; a hairline ring keeps a white field readable; a code without artwork falls back to its letters on a neutral disc; decorative unless given a `label`. The artwork carries the flags' own colours as CONTENT, like a brand mark, never through the token layer), **CurrencyLabel** (Decision #156 — the one way a currency is drawn: flag, then `[symbol] [code]` over the issuing country in the meta register; `currencyHeadline` drops the symbol when it IS the code), **VerificationStampBadge** (Decision #155 — the verification crest beside a name: `stamp` ∈ `id_verified` · `vault_verified` · `corporate_verified` renders the `seal-check` · `shield-check` · `keystone-check` glyph filled, its check knocked out to the call site's `--icon-knockout`, inked `--primary` · `--tertiary` · `--on-surface-variant` so SHAPE, not hue, tells the authorities apart; `none` renders nothing; `explained` (default) is a focusable crest with a portal `Tooltip` naming the claim and who checked it, `decorative` is `aria-hidden` for a crest repeated elsewhere on the surface; `celebrate` plays a one-shot `transform: scale()` stamp on `--spring-snappy`, none under either reduced-motion channel; call sites never re-ink it, and the app's owner-attribution wrapper is `VerifiedBadge` (`apps/web/features/explore/components/`), which takes the OWNER and resolves its crest through `ownerVerificationStamp` (Decision #227) — never a pill, §B.11.4), **TrustAdornments** (Decision #155 — earned trust signals as ONE Meta-register list: `--text-sm` · `--fw-normal` · `--text-secondary`, each an inline registry glyph + its claim, middot-separated by `aria-hidden` siblings, every claim explained by a portal `Tooltip`; no fill, no badge row; the caller passes them already ranked and capped — §B.11.2 / §B.11.4), **MediaSlotGrid** (island, Decision #693 — a fixed row of media slots for any host: `cells` holds an item or `null` per slot and slot 1 is the primary one; every cell is labelled under its card by a `MetaLine` bound to its index (`1 · {coverTitle}` · `2 · Video`), so the cover label stays on slot 1 while cards move under it; `layout="grid"` is three up (two below `--bp-md`), `layout="centered"` rows of three with the short last row centred, every card a third of the row; `ratio` 16:10 or 4:3. An empty slot is a `--surface-1` button with a 1px dashed `--hairline-strong-color` outline and a plus, calling `onAdd(index)`. Reorder is the Kanban drag on `@projective/ui/dnd`: the board's ghost (`DragOverlay`, `--elevation-high`, 1.02), the other cards shifting live into insert order (`moveCells`; gaps stay gaps) with a FLIP glide over `--dur-medium` on `--spring-standard` (`useFlipReorder`), and the slot it would land in drawn as a 1.5px dashed `--primary` placeholder on `--surface-2`; one droppable per slot, measured from offsets, so a shifting card never moves a target. The grip lifts on Space ⁄ Enter or a click; the arrows (RTL-mirrored), Home and End step in reading order; Space ⁄ Enter, or a click on another card, drops; Escape and Tab cancel; a lifted card is drawn at `--elevation-high` with a 2px `--primary` ring, focus returns to the moved grip and a live region announces each step. `canMove(from, to)` may refuse with a reason (a dashed `--danger` outline, announced). Desktop files dropped on a slot or on the grid reach `onFiles(files, index | null)`. The grip and the host's `renderActions` (`MediaSlotAction`: a 2rem `--surface` circle with a `Tooltip`) sit in the top corners on hover ⁄ focus, always on `(hover: none)`, and hide while a pointer drag shifts the cards; nothing glides or scales under either reduced-motion channel; pure model `core/media-slots.ts`), **ShowcaseGrid** (island, Decision #217(e) / catalogue §4.4, on `MediaSlotGrid` since Decision #693 — six 16:10 slots, slot 1 the cover (`coverTitle`: `Thumbnail` on the profile, `Cover` on listings); filled slots carry Replace / Alt text / Remove as `MediaSlotAction`s, a video a play mark bottom-start and a rendition still being cut a status line, both over a `--scrim` `::before` underlay (no `backdrop-filter`); reorder MOVES one filled slot onto another (gaps stay gaps) by the shared Kanban drag; `onReorder` fires only for a `legalMove`, so a video onto slot 1 is refused with its reason; `onFiles` takes desktop drops; `.ui-showgrid--hero` spans the cover 2×2 from `--bp-lg`; pure model `core/showcase.ts` incl. `reorderedPositions` = the catalogue reorder payload; the app wires it to the File Picker through `features/files/components/showcase/ShowcaseSlots.tsx`), **Charts** (`display/charts/`, Decision #217(m) — `AreaChart` (series as washed areas / lines on one shared y-axis, `invert` for a diverging series below zero, HTML ticks / gridlines / crosshair placed by the same ratios; since Decision #438 each area washes from its line to the baseline through a vertical `<linearGradient>` — stop opacity `--ui-chart-wash-1…4`, default the unitless `--chart-wash` token, the canvas tier painting the same wash — under a 2px `vector-effect: non-scaling-stroke` line drawn along the values only and only where the series moves (`edge`; a quiet run is left to the zero gridline), the focused bucket draws a `--hairline-strong` guide and a 10px `--surface` node ringed 2px in each series' ink, the x-axis prints up to five evenly spaced buckets with both ends kept (`xTickIndices`; the two minor ones drop in a frame under 26rem), `empty` draws a centred overlay over the still-drawn gridlines, zero baseline and date ticks when every value is zero (`seriesEmpty`; only the `0` y-label prints), `readout` places the live readout at the `foot` (default), the `head`, a floating `tooltip` at the crosshair (its content a `tooltip` render prop, else the bucket and every series) or nowhere, `legend={false}` drops the legend when the host's own toggles name the series, `yTicks` sets how many gridlines (the cash-flow chart draws at most three), each series takes a palette `tone` 1–4 and an optional `dash` (a non-colour channel between two lines), and `onActiveChange` hands the focused bucket to a consumer printing its own), `CashFlowChart` (Decision #680 — the ONE money-in / money-out chart `/home` Analytics and `/wallet` draw: In is the washed teal area (18% → 0%), Out a solid coral line, Net a quiet dashed line, each a toggle button carrying its window total (`totals`, already-rendered `MoneyView`s so screen sharing masks them) with no separate legend; Net is off by default (`defaultSeries`); the period switch (`periods`, e.g. 7D · 1M · 3M · 1Y · All) is links when each window is an address and in-place with `onPeriodChange`; a crosshair tooltip per bucket (`bucketName`), at most three hairline gridlines, `headerAction` and `filter` slots, `loading` dims the marks, `error` replaces the plot, and an all-zero window shows `emptyText` over the still-drawn baseline; minor units in, `MoneyView` out), `FunnelChart` (steps against the widest, each with share-of-first and drop-off as meta), `HeatmapGrid` (rows × columns on a five-step `color-mix(in oklch, var(--primary) var(--tint-*), var(--surface-1))` ramp, plus a `data-pattern` hatch of rising density under any `data-cvd` overlay), `Sparkline` (decorative inside a tile, the full contract standalone); `d3-scale` / `d3-shape` math only (`charts/geometry.ts`, moved from the wallet and generalised: `areaGeometry`, `funnelGeometry`, `heatSteps`, `sparkGeometry`, `timeAxis`, `chartTier`), no chart library; SVG at low density, escalating to native Canvas2D past an entity threshold or two measured over-budget updates (`useChartTier`), the canvas painting the same path strings through `Path2D` with colours resolved by the theme-bridge on a probe inside the figure, so a theme change recolours it; every chart is a `<figure role="group">` with a `<figcaption>`, a visually hidden data `<table>` (in a hidden wrapper, never on the table) and one focusable plot whose ←/→ move an `aria-live` readout; nothing tweens; colours via `--ui-chart-1…4` / `--ui-chart-accent` set on the chart or any ancestor), **StatTile** / **StatTileRow** (`ui-stat` / `ui-stats` — unboxed: tracked micro-label, the value at the display register in `tabular-nums` — a count, a server-formatted string, or a `MoneyView` element, which converts to the viewer's currency and takes the tile's weight and line box (`.ui-stat__value .ui-money__amount`), its origin disclosure at the tile's meta size, so a money tile reads at its neighbours' register (Teams C1's vault tile) — a signed delta as meta text with an arrow glyph so direction never rides on hue, an optional decorative `Sparkline`, and an optional `control` — one small control after the value on its row, such as the console Finance tile's bare `CurrencySelect` (Decision #722), at the meta size and weight; one hairline per boundary, turning to the block axis below `--bp-sm`; the single implementation the workspace console re-tunes through `--ui-stat-*`), **The editorial reading family** (PUBLIC_ROUTES P0, Decision #273 — the shared reader under `/legal`, `/help`, `/changelog` and `/articles`; its AST, document core, anchors and TOC tree are `@projective/types/content`). Two doors: `./display/editorial` is the server-rendered half and imports no stylesheet and no `Icon`, so `deno test` renders a whole document to a string; `./display/editorial-islands` holds the two islands and `EDITORIAL_ICONS`; the barrel re-exports both. All of it is styled by ONE aggregate, `display/styles/editorial.css` (imported by `apps/web/client.ts` and by both islands, because the server half's own CSS import would reach no page). Geometry follows the FRAME, not the viewport: `.ui-doc` is a named inline-size container (`ui-doc`) and every step is a container query on the breakpoint tokens' values. **DocumentLayout** (an `<article>` named by its title, reading column `minmax(0, var(--measure))`; one column below `--bp-lg` with the TOC as a disclosure (`--bp-md`–`--bp-lg`) or a bottom-sheet trigger (below `--bp-md`); TOC rail `--doc-rail-w` | column from `--bp-lg`; the meta `<aside>` rail on the far side from `--bp-xl`, after the body below it; each rail reserved by the grid the moment its slot is passed, so hydration shifts nothing; `--doc-chrome-h` feeds every sticky offset and heading scroll margin: outside the L-shell it is the package hook `--chrome-pinned-h` (`styles/index.css`, 0px; a host shell sets it — `.guest-shell` to its scrolled pill's `--site-header-pinned-h` — so the package names no app token), and inside `.ui-page-canvas__body` it is the frame's own block inset `--shell-frame-inset-block` (the top bar, plus a middle-nav header band when one is mounted, 0 under bare chrome); the container makes `.ui-doc` the containing block of `position: fixed` descendants and a stacking context, so anything inside a document that must pin to the viewport or float above the page portals out (`Portal` / `BodyPortal`); a surface varies the look only through a modifier on the frame (`class`) or the prose (`bodyClass`) declared in the shared sheet — `ui-doc--clauses` (one `--hairline` above each section after the first) and `ui-doc--article` (body at `--text-lg` from `--bp-lg` of frame, and a quotation set as a pull quote in the display register — sans, `--text-xl`, `--fw-light` so it never reads as a same-size section heading, `--tracking-tight`, balanced, still on the prose's one inline-start `--hairline`, its attribution in the meta register); a numbered document widens the TOC-side gap to `--space-8` so its hung clause numbers clear the rail; it renders NO `<main>` — the shell owns the one main landmark and its skip link), **DocumentHeader** (eyebrow in the section-header register · `<h1>` at `--text-3xl` / `--fw-medium` / `--tracking-tight`, fluid on `1rem + 3cqi` · the lead in `--font-reading` · one Meta-register facts line, `tabular-nums`, `aria-hidden` middots between list items (each hung in the column gap before its fact and clipped by the list where a fact starts a line, so a wrapped line never leads with one) — each fact text or phrasing content, the list the flex row and each fact in-flow inline text (`.ui-doc-header__meta-item { display: inline-block; position: relative }`, the containing block of its hung separator; a flex fact dropped the space between a prefix and its `<time>`), a date as **DocumentDate** (`Updated <time datetime="2026-10-17">17 October 2026</time>`, formatted in UTC), empty facts skipped · a slot for a required disclosure), **DocumentBody** (sections as un-named `<section>`s — no landmark per clause — each an `h2` AnchorHeading, an optional summary line (label `tldrLabel`, default "In short") on one solid `--surface-1` step with no border, then the ContentRenderer; `sectionSlots(section, i)` adds a class, content after the heading and content after the body to any section; a numbered document's prose carries `ui-doc-body--numbered`), **Prose** (`--font-reading` at `--text-base` / `--leading-relaxed`, capped at `--measure`; §B.4.1 asymmetric heading spacing; prose `h2`/`h3` at `--text-xl`/`--text-lg` `--fw-medium`, split by size; links keep the reading ink and spend `--primary` on the underline, readable in every mode; code blocks, inline code and keys on `--surface-2`, a quote on one inline-start `--hairline`, a callout's 2px rule in its tone hue, and under `data-contrast="high"` the callout's tone word takes the full `--on-surface` ink), **ContentRenderer** (+ **InlineContent** — the closed AST to semantic HTML: `p`, `h3`, nested `ul`/`ol` (an ordered list's `marker` — decimal · lower-alpha · lower-roman — is its `<ol type>`), a `blockquote` (attributed: a `<figure>` whose `<figcaption>` names the person outside the quoted words), `pre > code` keyboard-scrollable, `figure` + `img` with intrinsic `width`/`height` and lazy decoding, `callout` as `role="note"` that always prints its tone WORD beside the hue, `table` with `scope`d headers in a keyboard-scrollable wrapper that is a named `region` only when captioned, `dl` of `dt`/`dd` pairs; runs `<strong>` · `<em>` · `<code>` · `<kbd>` · `<a>`; a bare list's `h3` ids come from an optional shared `registry`, so a feed of bodies never repeats one; every string a text child — no `dangerouslySetInnerHTML`, no markdown parser), **AnchorHeading** (the heading's text is a real `<a href="#id">` to itself; the decorative link glyph appears on hover / `:focus-visible` and at rest on `(hover: none)`; optional clause number in `--font-mono` / `--text-secondary` / `tabular-nums`, hung in the gutter from `--bp-md` of frame in a numbered document), **TocNav** / **TocList** (one `<nav aria-label="On this page">` holding the rail list, a native `<details>` disclosure — the no-JS fallback at every width — and the sheet trigger, the last two at one row geometry; nested `<ol role="list">`, the current entry `aria-current="location"`, marked by `--fw-medium` + a 2px `--primary` inline-start bar the hairline track reserves `transparent`, each label stacked in one grid cell with an `aria-hidden` copy at `--fw-medium` so the heavier weight never re-wraps it; a `TocEntry` with `href` is a cross-page link (a rail of documents), never spied, `aria-current="page"` when `current`; clause numbers in `--font-mono`; Decision #273 flag (d)), **TableOfContents** (island — scroll-spy by `IntersectionObserver` re-reading every heading's position on each callback, so a long jump is still right; the current entry is kept scrolled into the rail, which is its own scroll container from `--bp-lg`; the sheet is a bottom `Drawer`, choosing an entry closes it, scrolls, writes the hash and hands focus to the heading's link through the Drawer's `returnFocusRef`), **ReadingProgress** (island — a zero-height sticky anchor at `--doc-chrome-h` with a 2px bar filled by `transform: scaleX(var(--doc-progress))`, starting past the page canvas's `--frame-radius` corner inside the L-shell, `role="progressbar"` + `aria-valuenow` / `aria-valuetext`, hidden and withdrawn from the accessibility tree until measured and on a document that scrolls under half a viewport), **PrintStylesheet** (`editorial-print.css`, `@media print`: every element that neither contains, is, nor sits inside the `.ui-doc` is not printed — chrome removed structurally, no app class named — the TOC, progress and buttons hidden, body in `--font-reading` at the `--doc-print-body` token (11pt), external links print their URL, headings / tables / figures avoid page breaks, `Canvas`/`CanvasText` under a forced light scheme) and the glyph seam `EditorialGlyphContext` (the server half reads its decorative glyphs from context; `EDITORIAL_ICONS` supplies the registry set). Screen sharing mode (§B.14): **MoneyView** masks itself (tier A) — sign and symbol stay, the figure becomes the fixed `ui-obscure__mask` run, `data-money-minor` / origin / reference / `title` are omitted and the root carries `data-money-masked`, which both DOM sweeps skip; its body lives CSS-free in `core/money-view.tsx` so the masked SSR is unit-tested. **ProgressiveImage** takes `obscure`: `blur` (tier C on the `<img>` inside the clipping frame) or `ground` (dense surfaces — the BlurHash ground only, the image never requested). The **charts** take `sensitive` (default `true`): axis ticks, readouts, `aria-label`s and the hidden table paint the mask run (`useValuesHidden`) |
| **`@projective/ui/feedback`**   | Message, Messages, Alert, Banner, **InlineNotice** (the unboxed edge-of-region status line — one sentence in the meta register plus at most one underlined `Button --link` action, no fill and no border, so a note appended under a list never reads as one more item in it; `busy` for an in-flight retry; the offline stall notice at the loading edge of every paginated list is this), **SaveStatus** (an editor footer band's save line, at the band's START: an optional `autoSave` switch (`{value: Signal<boolean>, onChange, hint}` — the Tooltip says what the mode does) LEADS so it never moves as the sentence changes length, then a `--space-2` state pip (`state` saved · saving · dirty · offline · error · conflict · archived → `--success` · `--primary` · `--text-secondary` · `--warning` · `--danger` · `--outline`, never the only channel), the sentence in the `--text-xs` meta register with `tabular-nums` and an ellipsis, and `actions` as underlined `--primary` text buttons beside it (Save now · Retry · Resolve · Discard); `announce` gives it its own polite live region and hides the ticking visible sentence from AT — omit it where the surface reports saves elsewhere. The switch's label is visually hidden below 620px of the nearest inline-size container. Used by the catalogue listing workspace rig (`/catalogue/[id]`, `/teams/:handle/catalogue/[id]`) and the project details rig (`/projects/[slug]/details`), so both read alike: "Saved · 2m ago", "Unsaved changes", "Offline · not saved"), **ErrorBoundary** (contains a client render or lifecycle failure to the subtree that threw: `onError` reports it, `fallback(error, reset)` replaces it, and the default fallback is an assertive `InlineNotice` with a "Try again" action that re-mounts the children. Server render errors go to the app `_error` route instead), **Ribbon** (the viewport-pinned bottom status strip for a fact about the whole SESSION — offline, a maintenance window — controlled and network-agnostic, `--on-surface`-on-`--surface` inverted so it clears ≥ 14:1 in every theme state by construction; enter/exit on `transform`/`opacity`, the closed state `visibility: hidden` after the exit so a withdrawn action is out of the tab order; **the box is always mounted — it is the `role="status"` live region — and EMPTY while hidden**: its glyph/statement/action are presence-gated (`usePresence`, exit grace `--dur-medium`), present only while visible or on the way out, so a closed strip paints nothing even before its island-carried stylesheet lands — a hidden strip that kept its words relied on CSS timing and painted them as a plain line of text at the bottom of every page for the window before the sheet applied; while open it writes `:root[data-ribbon="open"]`, which sets `--ribbon-inset` — the room every bottom-pinned surface [the middle-nav footer band, bottom toast anchors, the page tail] adds to its own offset so it moves WITH the strip rather than under it; sits at `--z-nav`, above sticky bands and below every backdrop; stacks above the mobile bottom nav when one is present), Toast (`position` — nine anchors, each resolved with logical insets so it mirrors under RTL; `bottom-start`/`-end` &c. are accepted spellings of the same points; the three bottom anchors clear `--ribbon-inset` plus `--toast-inset-block-end`, the height a mounted middle-nav footer band publishes, so a bottom toast never covers the chat composer; `useToast().show` with an `id` that is already showing renews that toast in place — new content, the countdown restarted, announced again — rather than stacking a copy (`upsertToast`), so a repeated trigger stays one toast, Decision #685; while screen sharing mode is on, `summary` and `detail` are drawn through `maskSensitiveText` by the stylesheet-free `ToastBody`, so a toast never shows a figure, an email address or a phone number, §B.14 item 6), Dialog (its title, like Drawer's, in the §A.4 title register at `--fw-medium` — Teams Z2; `footer`/`footerTemplate` — the same pinned, safe-area-padded slot as Drawer's, §B.10.8; `role`, `initialFocusRef`, `initialFocus` — `"title"` focuses the dialog's own title, made `tabindex="-1"`, for a dialog that opened with no opener (a `?do=` link, a bank's redirect back), so it is announced by name and read from its top, `returnFocusRef` — where focus goes on close in place of the element focused before it opened, so a dialog with no opener returns to the control that opens it (both Decision #584), `labelledBy` — names a templated dialog by its own title rather than its whole header region, `backdropIntensity` — `standard` | `heavy`, see the Backdrop row), DynamicDialog (`useDialog()` opens, updates and closes one from anywhere in an island tree; DialogHost, mounted once near the root, renders every open one), ConfirmDialog (`role="alertdialog"`, opens on the reject action; ← / → move focus between its two actions, wrapping and mirrored right-to-left, Home / End jump to either, Enter or Space presses the focused one — `confirmActionTarget`), ConfirmPopup (`label`), **CommitReview** (the review step before money moves — `title`, `total` (the figure: a `MoneyView exact` node, or a server-formatted string), `rows` (`{label, value, tabular?}` facts as a hairline-separated description list: From · To · Balance now · Balance after), `consequence`, then ONE commit: `commitLabel` + `onCommit` (async, resolves `null` to close or the reader's sentence for a refusal, said inside the review as an assertive `InlineNotice` with the commit relabelled "Try again") or `commitHref` (a hand-off commit, an anchor in the amber pill's classes); with neither, only a text Close. `role="alertdialog"`, focus opens on the action group so the text **Cancel** is the first stop and the tier-1 accent commit the last; nothing dismisses it while the commit is in flight; a bottom sheet below `--bp-md`. A refusal hands focus back to the commit, now _Try again_, or to the lone Close — the commit was disabled in flight, so the browser had dropped focus to the document (`commitReviewRefocusIndex`, unit-tested). `ConfirmDialog` cannot host it — its accept is never the amber pill, Decision #157 (o). Its body is the stylesheet-free **CommitReviewBody** — the wallet's movement dialog composes it in its own frame and imports `commit-review.css` itself, never through the barrel's side effect — and the actions contract is the pure `commitReviewActions` and the dialog contract the pure `commitReviewDialog` (role, initial focus, what dismisses it while sending), all unit-tested. Every figure — the total, each `tabular` value's run (`__figure`) and the commit's amount (`commitFigure`, rendered by the stylesheet-free **CommitLabel** as a tabular `__commit-figure` run after the verb: _Pay_ · _US$640.00_, dropped while it reads "Try again") — is isolated left-to-right (§A Figures); Decision #247), Drawer (alias Sidebar; `footer` — actions pinned below the scrolling body behind one `--hairline`, safe-area padded, rendered by the stylesheet-free `DrawerRegions` so the contract is unit-tested; width defaults to `--drawer-w`, §B.10.8; the header basket drawer composes it with the app's `BasketSwitcher` — a grouped `Select` of every owner's baskets and lists, each row's subtotal through `MoneyView`, "New list" last, `compact` icon-only trigger for the checkout band below `--bp-md` — in `header`, and totals + View all baskets + Proceed to Checkout in `footer`, §D.1 / Decision #70(k); its "New list" opens the anchored `NewListPopover`, Decision #429), **Tooltip** (a `BodyPortal` micro-popup in the static `--z-tooltip` band, exempt from `useOverlayStack` per §B.10.3; `describes={false}` leaves the anchor span without the tooltip's `aria-describedby`, for a control that already names the same text through its own and sits in a role that limits its children: an ActionMenu row's reason, where a described span would be a child the `menu` may not own (WP4, `navigation/core/menu-row-aria.test.ts`); `toggleOnPress` (Decision #433) adds the touch path — a press on the `<button>` the anchor holds opens it at once and pins it until a second press, Escape, blur or a press outside the anchor and the panel, hover and leave changing nothing while it is pinned. A tooltip never outlives its use (Decision #524): without `toggleOnPress`, a press on the anchor — pointer, Enter or Space, read in the capture phase — closes it and keeps it shut until the pointer leaves or focus moves on, so a label never hangs over the menu, dialog or new state the press produced; a pointer move outside the anchor and the panel closes a hover-opened one whose `pointerleave` was missed (an anchor re-rendered, hidden or moved under a still pointer), through the same grace an `interactive` one keeps; and window blur or a hidden tab closes it. A keyboard-focus-opened tooltip is not closed by pointer movement (WCAG 1.4.13 persistent). A pinned tooltip pushes its own `escape-stack` layer, so Escape closes the tooltip and not the dialog it was opened in; a hover tooltip still claims nothing. The panel is `inline-size: max-content` under its `18rem` cap, so near a viewport edge it keeps its width and is clamped inside rather than wrapping into the space left of its own position. An empty `content` closes an open tooltip; `delay` `none` 0ms (the collapsed rail) · `fast` 150ms (default) · `slow` 350ms · a number of ms — intent, so it does NOT collapse under reduced motion, only the fade does; `density` `default` (`--text-xs`, `--space-1`/`--space-3`) | `compact` (`--text-2xs`, `--space-px`/`--space-2` — calendar and board utility rigs); `variant` `inverted` (default, the `--on-surface`/`--surface` chip) | `surface` (`--surface-3` + `--hairline`); `tone` `neutral` | `warning` | `danger` — the filled status pair on inverted, the opaque `--*-tint` under `--on-surface` on surface; `shortcut` one chord or alternative chords as `<kbd class="ui-tooltip__kbd">` after the label — muted mono meta text (`currentColor` at 65%, no box; full ink under either high-contrast channel), drawn ONLY when the reader opted in through `<html data-tooltip-shortcuts="on">` (Settings → Keyboard shortcuts, Decision #371; off by default), so a label must read whole without its keys and a caller passes `undefined` for a shortcut the reader switched off; long text wraps in balanced lines within `min(18rem, 100vw − --space-4)`; high contrast adds a full `--outline` edge; `interactive` lets the pointer cross onto the panel (WCAG 1.4.13 hoverable) with a 150ms grace; focus opens it only when `:focus-visible`, so a script moving focus after a click does not flash a label; Escape closes it from anywhere while it is up; `whenTruncated` is the full-text reveal that replaces a native `title` on an ellipsized label — it opens only while a box inside the anchor clips its text (an ellipsis, or a tab label collapsed to its visually-hidden box below 640px), measured on each show, and adds `ui-tooltip__anchor--truncate` (`min-inline-size: 0` · `max-inline-size: 100%`, no `overflow: hidden` so a wrapped control keeps its focus ring) so the anchor shrinks with its row while the label keeps its own ellipsis; wrap the ellipsized element itself, and where the row grew that element (`flex: 1`) move the grow onto the anchor (`.row > .ui-tooltip__anchor`); an unbroken filename or hash breaks inside the panel (`overflow-wrap: break-word`)), **ActionCelebration** (a one-shot spark burst around a control whose action has just COMMITTED — never on press: eight `--space-1` dots leave the control's edges and fade on `--spring-snappy` while the control settles from a 1.06 lift; the wrapper is the anchor, so the control keeps its own box and press feedback; `tone` `primary` (beside a filled commit) | `neutral`; decorative and `aria-hidden`, the caller's status text says what happened; under EITHER reduced-motion channel the dots are not rendered at all. Triggered by `useActionCelebration(durationMs?)` → `{active, celebrate()}`, a no-op under reduced motion. Used by the catalogue Publish (with a "Published" confirmation) and the profile Follow; Decision #304), Popover (alias OverlayPanel; `label` promotes it to `role="dialog"` — an unnamed dialog announces worse than no role; `initialFocusRef` lands focus on a chosen element — a picker opens on its CURRENT choice; `initialFocusSelf` focuses that element itself even when it is `tabindex="-1"`; `restoreFocus={false}` hands focus placement to the owner — the emoji picker returns it to the message field's caret, and an outside click leaves it where the click put it; under EITHER reduced-motion channel — the OS query or `:root[data-motion="reduced"]` — it appears in place with no slide and no fade; `trapFocus={false}` (default `true`) leaves focus with the page while a hover preview shows, Decision #698), **HintPopover** (the "?" beside a label: an explanation that may carry a link, which a `Tooltip` may not, on a `Popover` with `role="dialog"` through `BodyPortal`; a click toggles it. `openOnHover` also previews it after 150ms of mouse hover or on keyboard focus, keeps it open while the pointer crosses into the panel, closes it 200ms after the pointer leaves both, and moves focus into the panel only once the reader engages it with a click, Decision #698), **TopNavigationProgress** (the 2px `--primary` line pinned to the viewport's top edge at `--z-progress` while a page loads, rendering the shared `topLoader` controller — `start()`/`done()`/`track()`/`reset()`, `useTopLoader()` — so a page navigation and any island's async transition draw one line; revealed after 120ms, a decelerating 12 → 96% trickle, a snap to 100% and a fade, a 12s self-completion; mounted once by the app's `NavigationProgressBridge`; §D.11, Decision #672), ProgressBar, ProgressSpinner, ProgressRing, Spinner, Loader, **Skeleton** (`shape` rect · circle · text, `lines`; `animation` `pulse` · `wave` · **`shimmer`** — a `--surface-2` band swept on `transform` across a `--surface-1` block, reversed under RTL, Decision #174; every treatment is a static block under EITHER reduced-motion channel; Explore composes it as `CardSkeleton` / `ProfileCardSkeleton` / `CardSkeletonGrid({ category })` for the Continue rail and an isolated scope's first load, and `ResultsGroupsSkeleton` for the "all" scope's grouped rails (the real `.ex-rail` header and `.ex-rail__cell` track, so the cards take the rail's cell width): the real card classes, a 16:10 media block (a 16:7 banner under an overlapping avatar on the profile scopes), laid out by the feed's own `FeedGrid`, Decision #697), **SkeletonRegion** (the accessible frame for a set of skeletons, Decision #697: an `aria-busy="true"` container, a visually hidden `role="status"` label naming the surface (`announce={false}` where a permanently mounted live region already speaks), and an `aria-hidden` body laid out with `display: contents`, so the surface's own list or grid class on `class` places each placeholder where its row will land; a text-line skeleton sits INSIDE the real typography element at `height="1em"`, `inline-block`, so the swap to content moves nothing; skeletons show only when there is neither server data nor a client cache entry), **useSkeletonGate** (the one wait before any skeleton is drawn, Decision #710: `SKELETON_DELAY_MS`, 180ms, so a read that settles sooner never paints a placeholder. `useSkeletonGate()` returns `{visible, begin(), end()}`: `begin()` where the read starts, `end()` on every settled path, and a second `begin()` keeps the first deadline. `{ pending }` drives it from a derived loading signal instead, closing the moment that turns false; `{ delayMs: 0 }` opens it at once when the skeleton takes over from another placeholder already on screen. Pair it with a live region that speaks only while `visible` is true. The Partials swap engine waits the same `SKELETON_DELAY_MS`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **`@projective/ui/overlay`**    | Backdrop (dismisses only on a press that starts and ends on the scrim itself, via the exported `useBackdropPress` + pure `isDismissPress` — reuse it for any bespoke dismiss surface; an open scrim takes the pointer itself, so a host may centre its panel in a `pointer-events: none` root and the press still lands on the scrim, never on the page beneath; tint/blur fixed by `--scrim`/`--scrim-tint`/`--scrim-blur`, no `blur` prop; ONE named second tier, `intensity="heavy"` → `--scrim-tint-heavy`/`--scrim-blur-heavy`, chosen by what the modal MEANS — "the page beneath cannot be used right now", the offline interstitial — never by taste, §B.10.2), **useAppModal** (the app-modal assembly: presence, BodyPortal, the Backdrop press, focus trap, Escape in stack order and a modal-band claim, with no layout; `dismissOnBackdrop: false` for a modal holding unsaved work, `presence: false` for one with no transition, §B.10.1. It replaced `Overlay`, **removed** under Decision #341, ruling E3 Q17: it rendered through the in-tree `Portal`, failing §B.10.4, and had zero consumers, so the removal breaks no caller but is a breaking change to this copy-paste-portable package), HoverCard (stack-managed, Escape-dismissable per WCAG 1.4.13), Portal, BodyPortal (its container leaves `document.body` in the commit that unmounts it and its projected subtree unmounts a microtask later, never inside the parent's diff, where a nested `render()` throws signals' "Out-of-order effect" under an untracked unmount), DraggablePopover (non-modal draggable/resizable window; a PASSIVE `useOverlayStack` claim that `raise()`s on touch and never takes `isTop`, §B.10.3) (+ `usePresence`, watchdogged enter), **MoneyFlowPopover** (the developer money-flow debugger composed ON DraggablePopover — glass on a `::before` underlay, a four-state capital meter whose segment widths are set from the value and **never animated**, a purchase → escrow → release → disburse simulator, a balance override, a before/after wallet preview and an ordered flow trace; **fully controlled, zero fetch, zero money arithmetic** — see the portability note below), **the modal STACK** (`createModalStack` + `useFrameState`/`useFrameScroll`/`bindFrameSignal`) — a replace-in-place router for a chain of modals: only the TOP frame renders, so a ticket → review chain composites ONE blurred backdrop instead of two, and each frame's live UI state (tab, inputs, scroll offsets) is held in a deliberately **non-reactive** cache so popping back restores the surface the viewer left rather than a fresh one (§B.10.9)                                                                                  |
| **`@projective/ui/utils`**      | CommandPalette (body-portalled at a `modal` stack slot), Kbd, ScrollArea (`focusable={false}` drops the viewport's tab stop when its content is itself focusable — a roving-focus grid such as `PermissionMatrix`), ScrollTop, EmptyState (`heading` `1 \| 2 \| 3` renders the title as that heading instead of a `<p>`, looking the same, only when the empty state IS the page's subject — the root error page's `<h1>`; drawn on its parent's ground with no fill, border or radius — the `/messages` `.msg-empty` anatomy: `flex: 1` + `min-block-size: 100%` so it fills a flex or definite-height parent and centres in it, the glyph on a `--surface-2` disc at `--icon-xl` (`--icon-lg` at `sm`), the description at `--text-md` capped at `40ch`; its title is the title register, `--text-xl` / `--fw-medium` — never heavier, the step from its sentence carried by size and ink, §A.4 — Teams R1 visual; an optional body slot, `children`, renders in `.ui-empty__body` between the description and the actions at the description's `40ch` measure — body text such as a business first run's three points, never a control, BU1; the markup is the stylesheet-free `core/empty-state.tsx`, so the slot order is unit-tested), BlockUI, Inplace, Terminal, Captcha (a dumb provider mount; `revealed={false}` keeps the frame out of layout and the accessibility tree until the provider asks for interaction — Turnstile's `interaction-only`, Decision #447 — and the caption is an optional `note`, none by default), FocusTrap, Defer, AnimateOnScroll, Ripple, **Obscure** (screen sharing mode's one hide, §B.14: `tier` `mask` · `solid` · `blur` · `omit` in the `ui-obscure` block; SSR reads `ScreenShareContext` or the host's ambient resolver, an island reads the `screenShareActive` store; hidden mask/solid/omit content is never rendered, so a child island's props are never serialized; `standIn` names the subject an omitted client name leaves, `as="div"` for block content. The store, context and `maskFigures` — money in free text as symbol + the fixed run — are reached CSS-free through `./utils/screen-share`, with `useMaskFigures()` for a label, `aria-label` or screen-reader line that embeds a formatted amount, `useMaskContacts()` for one that embeds an email address or phone number (`maskContacts`: "a hidden email address" / "a hidden phone number"; `maskSensitiveText` does figures and contacts in one pass) and `useHoldToReveal()` for a press-and-hold Show; Decision #297), **RevealHold** (a payment confirmation's press-and-hold Show, ruling (c): its children render through a `ScreenShareContext` that lifts the mask only while the `eye` Show `Button` is held by a pointer or Space/Enter; with the mode off it adds no control and never remounts its children), **Colour** (`getContrastForeground(color, { backdrop?, inks? })` → `{ fg, fgMuted, tone, ratio }`, or `null` for a colour it cannot read such as a `var()`. It picks white where white beats black, else `#111827`, else `#000000`, and never returns an ink under `TEXT_CONTRAST_FLOOR` (4.5:1). The muted line is the ink at 85% (white) or 72% (dark) only where that still clears the floor. `ensureReadable(tokenInk, fill)` keeps a token ink that passes and replaces one that fails. Also exports `contrastRatio`, `relativeLuminance`, `parseCssColor` and `CONTRAST_INKS`. The calendar canvas's filled chips and the Availability rule blocks take their ink from it, Decision #698)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **`@projective/ui/dnd`**        | DndContext, Draggable, Droppable, SortableContext (alias SortableContainer), DragOverlay (the ghost, at `--z-draggable` so it clears an open modal — Decision #420), **DropIndicator** (the landing seam a sortable list draws at the insertion point — the ghost says _what_, this says _where_) (+ hooks `useDraggable`, `useDroppable`, `useSortable`, `useDndMonitor`, `useDnd`; detectors `pointerWithin`/`closestCenter`/`defaultCollision`/`nextInDirection`; the context's `resample()` re-runs the hit-test at a held pointer for a container that scrolled under it — the Kanban edge auto-scroll's hook; the Escape that cancels a pointer drag is spent on the drag, so a `Dialog` the drag sits in stays open — Decision #693). A fixed row of media slots draws no `DropIndicator`: it reorders through `MediaSlotGrid` (`/display`), whose landing is a dashed placeholder while the other cards shift live |
| **`@projective/ui/kanban`**     | KanbanBoard, KanbanColumn, KanbanCard (the interactive root is the card's ONE tab stop; it points `aria-describedby` at the card body, which carries a `useId` id, so the facts a consumer draws inside — `TicketCard`'s priority, lock, due date, intensity and Frozen marks — are announced without each being its own focusable tooltip trigger), `useBoardViewport` (the board's wheel · Ctrl/Meta-drag pan · settle-on-release gestures, the middle button left to the browser's autoscroll, pure rules in `core/viewport.ts` — Decision #409), and the `renderItemMenu` / `renderColumnMenu` slots that hand a consumer's `ActionMenu` the card or column root as its `surface`. A card or column held within 80px of the board's left or right edge scrolls it that way, faster nearer the edge, and a released board settles flush with the edge it was travelling toward (`edgeScrollVelocity` · `settleTarget`, see the board viewport below). While a card is in flight a column its `itemDropRefusal` refuses steps down to `--surface-2`, its header and body recede to half opacity, the reason sits under the header behind a lock glyph, and the pointer reads not-allowed over it (the one `!important` that out-ranks the dnd `grabbing` cursor). An empty column's `emptyColumn` content centres on the whole column, header included: `.ui-kanban__col-empty` is absolutely placed on the column and passes the pointer through to the drop target except on its own controls (Decision #421)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **`@projective/ui/calendar`**   | Calendar (island — `loaded` names the span the host's events were read over, and while the period on screen is not wholly inside it the view lays a solid `--surface-1` "Not loaded" `role="status"` over itself instead of drawing unread time as free (`core/coverage.ts` `viewSpan` / `spanLoaded`, S-29), pointer-transparent so the grid still scrolls back into what is loaded; `CalendarEvent.fixed` marks an entry whose move the host cannot keep, so a drag on it stays a click in Week and on the Timeline, exactly as with no `onMoveEvent`; a `CalendarEvent.availabilityBehavior: "passive"` card is a hatched ghost on the masked card's quiet wash, in the canvas and the DOM alike, from `--hatch-color` and `--cal-passive-stripe` / `--cal-passive-pitch`, Decision #389; `CalendarEvent.ghost` draws an answer still owed the same way until hovering brings it up solid, and `leaving` fades a card out for its host to remove, Decision #390; `hideHeader`/`hideSidePanel` for a host that owns those regions itself, TRACKED `view`/`focus` + `onViewChange`/`onFocusChange` so an external switch and trail can drive it, a `headerActions` slot, a host-owned `spotlight` signal the Week grid centres and the timed grids ring (Decision #328), a host-owned `present` signal whose every new value centres the live now-line in the Day and Week grids — a "Go to now" outside the engine; a grid mounted after a request keeps its own opening position, which already centres now when today is in view (Decision #377); a composer the host RE-OPENS through `compose` (a minimised full surface, Decision #378) scrolls its dashed draft to the centre of the Day and Week grids once, smoothly, before anchoring to it, `directOpen` to send a single-card click straight to `onOpenEvent` instead of the summary popover, `snapZoom` (default on, Decision #361) for whether a released Ctrl+wheel settles on a mark, and a `renderSource` callback the consumer supplies its own provider marks through, and `onContextTarget` — what a right-click or the ContextMenu key on the Day, Week or Month grid landed on, a single entry or the empty slot snapped to the create step (a whole day in Month), reported before the event bubbles so the host's own `ActionMenu` `surface` builds its rows from it; the engine draws no menu and never cancels the event for it, and an `EventBlock` carries `data-event-id` for the DOM grids, Decision #380; `onEventDoubleClick` — a double-click on a single entry in Day, Week, Month or the Timeline, reported after the engine closes the popover its first click opened, while a folded cluster card names no one entry and does not report; and an open summary or stack popover follows its entries as `events` changes, re-pointed at the same id's new object so a recolour or a behaviour change shows in it at once, and closed when one leaves, Decision #441), CalendarHeader (period trail · nav · search · filter toggle · the consumer's `actions` slot · the `CalendarZoom` view control), **CalendarZoom** (the calendar's ONE view control, Decisions #326 / #328 — a RULER read from Day at the inline start through Week · Month on the calendar axis and on through Quarter · Year on the timeline, one named zone per stop with a major tick at every boundary and `RULER_TICKS_PER_STOP` minor mini-stops inside; the engine tracks a held pointer exactly — nothing snaps under a moving hand — and on release the value settles on the nearest mini-stop inside the stop it was let go in (a release never switches the view), the grid springing there while the marker rides the engine's published frames (it has no transition of its own, which made it trail a live zoom); `snap={false}` (the reader's "Snap zoom to intervals" off, Decision #361) leaves a release where it is; the keys step tick to tick either way; a `role="slider"` with arrows · Page · Home · End and the active stop spoken as `aria-valuetext`; mirrored in RTL by logical insets alone; and a tier-5 ghost `aria-pressed` Calendar ⟷ Timeline toggle; the pure model `core/zoom.ts` — `calendarZoomFor`/`calendarStateAt`, `timelineZoomFor`/`timelinePxPerDayAt`, the timeline edges pinned to the Gantt header's own tier changes — so a drag across a mark is exactly the view change Ctrl+wheel makes there; the island takes host-owned `zoom`/`timelineZoom` signals for a host that mounts the control in its own band), MiniMonth (one `.cal-mini__week` row per week carrying a continuous band — the ACTIVE week at rest, the week the main view shows in Week view and otherwise today's, and any week on `:hover`; today the single solid `--primary` mark, the Day-view focus day an opaque `--tint-heavy` mix; the same lattice as the fields DatePicker), AvailabilityPanel, TimeGrid (infinite Week; a press on a card is a CLICK until the pointer travels `DRAG_THRESHOLD` (4px) on either axis, and nothing a drag draws — the receding cards, the active card, the ghost, the grabbing cursor — appears before that (`pressAsDrag`), Decision #442; a card taller than the view keeps its title, time and identity rows riding one card-pad below the grid's top edge until they meet its bottom pad, the canvas's `position: sticky` (`stickyLadderTop` over `ladderHeight`), Decision #442), DayTimeline (infinite Day; its cards' row stack is `position: sticky` one card-pad below the scroller's top, over a card clip of `overflow: clip` because `hidden` would make each card its own scroller, Decision #442), MonthGrid (one continuous column of weeks — vertical, snapping to a row boundary on the package spring, 6 weeks by default and up to 10 zoomed out with rows sized by container units, the focal month (most days on screen) unmuted and reported as the focus, Ctrl+wheel anchored on the row under the cursor and handing the hovered day to the engine past six weeks; an empty cell click or a drag across days — a long press then a drag on touch — opens the composer, `C` on a focused day number; `core/month-window.ts`), TimelineView (the fourth view mode, `CalendarViewMode` `timeline`: a pure MAPPING of the calendar's events onto the Gantt engine's lanes, one per event kind, and of its gestures back onto the same `onOpenEvent` / `onQuickCreate` / `onExpandCreate` / `onMoveEvent` / `renderEventActions`; read-only without `canCreate` or `onMoveEvent`, a masked or `fixed` bar never movable; its scale is the `timelineZoom` px-per-day signal a host may own, and its stops are `year · quarter · month · week · day` — Timeline section below), EventBlock (+ the stacked `sources` provenance marks), NowIndicator, OverlayScrollbar, **GridCanvas** + **GridProbe** (the canvas layer, at two depths. `bandAccents` (swatch token names) probes a working-hours band for each rule colour: a `--tint` wash and a solid 2px leading edge of the swatch, picked by `GridRegion.accent`; the default band's edge is solid `--primary` (Decision #698). A filled chip's ink passes through `ensureReadable` (≥ 4.5:1). The Day `DayTimeline` stays HYBRID — the canvas paints its lattice, its events stay HTML cards. The Week `TimeGrid` is a PURE immediate-mode canvas: `.cal-tg__viewport` holds one `aria-hidden` `<canvas>` and NOTHING else, and the hour scale, day columns, working-hours bands, blackout hatch, every event card, the current-time rule, the drag preview, the period markers, the depth gauge and the return-to-present pill are all pixels from ONE ordered pass over one `GridScene`. There is no scroll container — `useCanvasViewport` owns the offset as a signal and re-implements what the native scroller was quietly providing (the three wheel `deltaMode` units, Arrow/Page/Home/End, clamping, and `reveal` in place of `scrollIntoView`) — and every gesture is resolved by mapping a pointer into scene coordinates and asking `hitTest` what is there. Because a canvas is opaque to assistive technology and to the keyboard, the viewport ships with a PARALLEL ACCESSIBLE LAYER as its SIBLING, which is the merge gate rather than a nicety: the same events as real focusable controls carrying the same names and firing the same handlers, a Return-to-now and a keyboard create ahead of the list (a control reached after twenty cards is a control lost), scroll-into-view when focus lands off-screen AND a hold on the focused card's block so paging cannot unmount the element under focus, and an `aria-live` region naming the visible range — quantised to the hour, so it speaks once per hour crossed rather than once per pixel. Its controls are visually hidden, so none of them can show a focus ring of its own: the canvas paints one for each — the focused card, the pill, and the whole viewport for the scroll region — TWO-TONE (halo inside, ink outside), because one tone cannot clear 3:1 against both an accent-tinted card fill and the grid, and a canvas ring cannot be fixed later by a cascade. There is no scroll container for a browser to pan, so the viewport declares `touch-action: pinch-zoom` and owns the one-finger drag: a finger SCROLLS, a tap activates, and pinch stays with the browser so page zoom survives. Where the host can create (`canCreate`), a finger RESTING on empty time for `LONG_PRESS_MS` (450ms) without moving cancels the pan (`CanvasViewport.cancelPan`) and starts the same drag-to-create the mouse starts on press (`beginCreate`) — the one way a touch says "draw" before it moves; drag-to-move stays pointer-only. A drag leaves the dashed draft and its composer only for a host with `onQuickCreate` or `onExpandCreate`; one with neither is only told the range through `onSelectRange` (Decision #376). The Week grid's keyboard "Create an event at the top of the visible range" and a touch tap on empty grid open that same half-hour draft and composer wherever the host composes, and only tell `onSelectRange` otherwise; with neither, the keyboard control is not drawn (S-28). On a canvas card the `sources` channel becomes a COUNT — one neutral dot each, "on N calendars" in the accessible name — since a consumer-supplied brand VNode cannot be painted; a masked card carries neither. A canvas cannot read a custom property, so every colour, width, radius, font and box is still authored in `calendar.css` against `var(--*)` on a hidden swatch subtree and read back RESOLVED — which is what makes `color-mix()`, the generated palette and the a11y overlays reach a canvas at all, `data-font` included now that the canvas draws type — re-resolved on any root theme write and on any change to the ACCENT SET, which is a property of the data rather than of the theme; the swatches opt out of the global crossfade so a read is always the final value and never the one a frozen animation clock is passing through. WHAT THE PIXELS COST: canvas text has no find-in-page, no selection and no native text cursor, which is why the hour LABELS stayed DOM while the backdrop was hybrid and why the accessible layer is not optional now that they are not) (+ hooks `useCalendarViewport`, `useCanvasViewport`, `useNowTick`, `useOverlayScrollbar`, `useGridCanvas`; the pure `paintGrid`/`paintScene`/`toCanvasColor` and the pure scene geometry `buildSceneEvents`/`hitTest`/`eventRect`/`gaugeGeometry`/`eventAccessibleName`, all unit-tested with no DOM — once a card is pixels, only arithmetic can tell a click from a miss; the PLACEMENT engine `packDayEvents`, which since 2026-08-22 answers a resting day and an EXPANDED cluster differently and deliberately. AT REST every overlap cluster collapses to ONE merged card carrying a `+N` chip, whatever the relationship between its members — the previous behaviour gave three different answers to "these two overlap" (a contained pair nested, a plain straddle folded, a demoted nest split), which is two too many for a reader to hold. PRESSING that card, or its chip, expands the cluster AND opens its list popover in one move: the expansion is DERIVED from the open popover rather than held beside it, so a click outside, an Escape and a committed pick all collapse it for free and the two facts cannot come apart. An expanded cluster is laid out FLAT — every member a root, in lanes — and each member is drawn `bare`: its fill and its shape, and no text at all. That is a measurement rather than a preference: `NEST_INSET_FRAC` leaves a container visible as two 6% strips, about 7px in a real column, which is not something a reader can identify or point at once the text is gone; and N titles clipped to three characters each is noise where the reader is trying to read a SHAPE. The names live in the list beside the grid, at a full line each, and hovering one there rings its block (`highlighted`) while every other card recedes (`recede`, resolved from `--cal-dim-drag`/`--cal-dim-focus` so the DOM Day card and the Week canvas step back by ONE number). `bare` is presentation only — the card keeps its rect, its hit target and its whole accessible name. The containment engine is preserved behind `PackOptions.merge: false`, which restores the pre-2026-08-22 resting layout wholesale; no app surface passes it today. A zero-duration event (`end === start`) is a DEADLINE and survives layout as an INSTANT — admitted rather than filtered out, given no synthetic duration, and drawn as a pin (rule + kind chip + timestamp pill) rather than as a box, because a deadline drawn as a plausible twelve-minute meeting is worse than one drawn as nothing; the total `dayWindow`; the lever physics `core/chrome.ts` (`leverTravel`/`leverDeflection`/`leverSpeed`/`leverScrollDelta`/`leverBall`/`handleLength`, plus the free-pointer `joystickVelocity` that the Gantt fly mode and `edgeHoldVelocity` keep) — the scroll handle is a RATE control, not a position mapping: pressing it morphs the pill into a circular joystick ball whose press point is the NEUTRAL origin; the ball then follows the pointer along the WHOLE track, clamped so its box never leaves it, and its deflection `d = (Y − Y₀) / (Y_end − Y₀)` ∈ [−1, 1] (each side normalised against its own reach, ±`LEVER_DEAD_ZONE_PX` 4px dead zone) scrolls LINEARLY at `d × LEVER_MAX_SCROLL_SPEED` periods per second (1 — a day per second in Day, a week in Week), integrated over real elapsed time in a rAF loop so 60/120/144 Hz travel alike; a ball held at either end keeps scrolling, which is what lets the gesture outlast a finite track on an axis that is effectively infinite, and release slides the ball home into the pill on the morph spring (Decision #365); and the handle's LENGTH encodes the share of one PERIOD visible at the live zoom rather than a proportional thumb of a nineteen-year axis (a hair nobody can grab). `EventPopoverLayer` is the HTML popover layer floating OVER the canvas — `BodyPortal`'d so it escapes the canvas viewport, the lane's `overflow: clip` and any glass ancestor's `backdrop-filter` re-base, positioned by `useFloating`'s collision model, with a single-event view, a two-step stack list → detail flow whose rows publish a `highlight` channel back to the grid (the panel is body-portalled, so travelling into it fires the viewport's own `pointerleave` — one hover channel would collapse the highlight on the very card the row stands for), and a quick-create composer that leaves a live DRAFT block on the grid: dashed, grabbable, draggable and resizable from either edge while the composer tracks its timestamps, with Enter committing on defaults, Escape cancelling and removing it, and `onExpandCreate`/`compose` carrying every entered field to a host's full surface and back again. The draft is painted pixels rather than an element, so overlay containment cannot see it — the grid raises a `pointerGuard` for the duration of a press that lands on it, from a document capture listener registered ahead of `useDismiss`'s, or the panel would close under the finger about to drag it. While ANY popover is open a press on empty grid only dismisses (§2 of the redesign): the create gesture is suppressed for that press, because "get this out of my way" must not produce another thing in the way; a canvas rect is not a DOM element, so the anchor is a zero-size portalled proxy and ownership is tethered by a second inline one (`overlay-registry` derives parentage from where a TRIGGER sits, not from where a panel renders). Zoom is CURSOR-ANCHORED — `zoomAnchor(viewportY)` pins the timestamp under the pointer and `zoomTo` interpolates through it, re-solving the offset in closed form on every frame so the fixed point holds for the whole journey. A Ctrl+wheel / trackpad pinch is LIVE while it fires and never snaps mid-gesture (Decision #361): each event's own delta is the scale (`wheelZoomFactor` — proportional, capped at one `ZOOM_STEP` notch); a pinch's sub-notch deltas are written straight through so the canvas re-solves on the same frame (never CSS-stretched), and a whole mouse notch eases there on `SPRING_SNAPPY`. The release is inferred conservatively — Ctrl / Cmd up, then 400ms with no wheel and no pointer movement past 4px, any of which restarts the wait — and only then springs to `snapPph`'s NEAREST quarter-stop mark, anchored on the pointer where it rests, unless `snapZoom` is off; timezone-explicit `calendarTime` matrix utils; `CALENDAR_KIND_LABEL`/`calendarKindLabel` — the ONE plain-language name per event kind, owned here because `packages/ui` may not read the Zod SSOT, so a map owned there could never reach the engine's own filter chips: every surface that names a kind reads this one, and a masked block still names none of it); **AvailabilityScheduler** (compound, plan §5.4 of `flows/CATALOGUE_REBUILD.md` — `Root` · `PresetBar` · `Toolbar` · `WeekCanvas` · `MonthPreview` · `RuleList` · `RuleEditor` · `Issues` · `ShortcutSheet` · `Studio` (three resizable panes on `Splitter`, the right one only while a rule is open) · `Library` (templates with a muted who-follows-it line) · `Details` · `Calendar` (the scheduler on the shared Calendar engine, Week first, zoomable Day ↔ Month; `bar={false}` drops its built-in bar for a host that draws period, undo, redo and zoom in its own chrome and passes host-owned `focus` (`0` reads as the moment the view mounted) · `view` · `zoom` signals and `present`, Decision #377; its one layer paints SOLID accents declared on `.ui-avsched` — working hours `--cal-ev-hours` = `--surface-3` · `--on-surface`, or the `--swatch-*` its rules share (Decision #408) — never the open-slot `--info` wash, Decision #376; `slotMarks`, a host-owned `ReadonlySignal` of `CalendarSlotMark`s, draws "Preview bookable slots" over Day and Week, Decision #702); engine INJECTED as `SchedulerEngine`, block `ui-avsched`; `Root` takes an injected `store` (`createSchedulerStore`) so several Roots in separate islands edit one history, and `satellite` Roots render no shortcut sheet and no live region so the primary's speak once; availability is one layer (Decision #408), so there is no layer list or toggle, and a host passes `pricing` to draw the rule editor's call price; `rruleHelpHref` links the RRULE field's `HintPopover` to the help centre. A span is titled by the label its rules share (else "Working hours") and carries the one call price they agree on ("Free", "£8.00") as `CalendarEvent.timeNote`. The editor's head (title, live sentence, close) is sticky over the form, its fill taken from `--avsched-head-bg` (default `--surface-1`). A time range splits around a 1-hour break, and a span drawn where no weekly rule covers the day mints a rule that opens in the editor (Decision #698); see "AvailabilityScheduler additions" below, Decision #329). A card's identity row is its faces (`attendeeFaces`; the app passes them only when someone else is on the entry, never the viewer). Its meeting mark (`CalendarEvent.meetingMark` `{ label, imageUrl? }`: the consumer's `data:` SVG artwork, else the engine's `CALENDAR_MEETING_PATH` video glyph) sits on a line of its own under the time, on a white disc the size of a face: `--cal-mark-ground`, the glyph in `--on-cal-mark-ground`, declared once in `calendar/styles/shell.css` for every mode because provider artwork is drawn for a white ground. It is the same on the canvas (a ladder rung after the time) and the DOM card (`.cal-event__meetingrow`), and "meeting on <label>" is in its accessible name. The canvas no longer draws a blank dot per synced calendar, which read as an empty face; "on N calendars" stays spoken. A `sync` entry names itself a Meeting only while it has a mark (`calendarKindName`) (Decision #700) Accessibility: the engine's JS motion (`prefersJumpToFinal`, `scrollBehaviorFor`) honours the in-app Reduce motion switch (`:root[data-motion="reduced"]`) as well as the OS query, and the canvas repaints on `prefers-contrast` and `forced-colors` changes, sampling CSS system colours under `forced-colors: active` |
| **`@projective/ui/gantt`**      | Gantt (island — the Timeline / Gantt engine: the HTML `GanttTaskList` beside the HTML tiered `GanttHeader` over ONE immediate-mode `<canvas>` stage, driven by a `@preact/signals` store (`createGanttStore`: `scrollX`/`scrollY`/`pxPerDay`/`rowScale`/hover/focus/fly, the computed `tier`/`visibleRange`/`contentH`, cursor-anchored `setZoom`, `fitRange`, `centerOn`) so a pan, a zoom or a hover moves the pixels with no VDOM render in the path. Generic, CONTROLLED, zod-free: `GanttLane[]` + `GanttItem[]` (a `bar` is a span, a `milestone` is an instant drawn as a diamond — a point in time has no width that could honestly encode a duration), `onOpenItem`/`onCreateRange`/`onQuickCreate`/`onMoveItem`, `onDoubleClickItem` (a double-click on an item, after the built-in popover its first click opened is closed — Decision #441), a host-owned `zoom` signal (a host's direct write — its own slider — is adopted about the viewport centre, `GanttStore.adoptZoom`, Decision #326), a one-shot `commands` channel (`today` · `fit` · `center`) and `onTierChange`. The time axis is linear (`x = (ms − origin) / DAY × pxPerDay`, `core/time-scale.ts`): seven zoom tiers from `year/quarter` down to `day/hour`, ticks generated through the calendar's own zoned-time matrix (DST-correct — a 23h day is 23h wide), `snapTo` at the live tier's grain, `fitZoom`, weekend bands, `AXIS_LIMIT_DAYS` two centuries each way. Rows are virtualized by lane window (`core/layout.ts`: `laneTop`/`laneAtY`/`laneWindow`; the hovered lane grows by `expandPx` and every lane beneath shifts by exactly that in the DOM list AND the canvas), `hitTestItems` is pure arithmetic over the same `itemBox` the paint used (once a bar is pixels, only arithmetic can tell a click from a miss), `dependencyPath` draws the elbowed link. GESTURES (§Part B): wheel scrolls time, Shift+wheel lanes, Ctrl+wheel zooms the time scale anchored on the cursor (the anchor is captured once and held for `ZOOM_ANCHOR_HOLD_MS` so a trackpad burst compounds around one point), Ctrl+Shift+wheel scales the rows; Ctrl-drag or middle-drag pans in 2D with momentum; a middle CLICK enters FLY MODE (a rAF velocity pan by pointer distance from the origin — the calendar's `joystickVelocity` reused — exited by any press, Escape, wheel or blur); Left/Right scroll time (Shift: a page), Ctrl+Up/Down scroll lanes, Up/Down move between items, Enter opens the focused item's popover, Escape closes; a left-drag on empty lane space creates (snapped, dashed draft, absent under `readOnly`); one finger pans, two fingers pinch-zoom the time scale (`touch-action: none` on the viewport — this engine owns both gestures, see the flag in Decision #91) and a tap opens. Hovering an item whose label or meta was TRUNCATED expands its lane (a spring on `expandPx`; the paint report says which items truncated, so the lane grows only when growing reveals something). THE THEME BRIDGE (`core/theme-bridge.ts`, SYSTEM_ARCHITECTURE §Charts): every colour, width, radius and font the canvas draws is authored in `gantt.css` against `var(--*)` on a hidden swatch subtree (`GanttProbe`) and read back RESOLVED through `getComputedStyle` — per-accent swatches `[data-accent]` for every token the DATA names, so a `color-mix()`, the generated palette and the a11y overlays reach the canvas; re-resolved on any root theme write and on any change to the accent set; `resolveCssColor` evaluates an arbitrary expression, `cssColorToHex` returns the numeric form a WebGL tier would take. A PARALLEL ACCESSIBLE LAYER is the viewport's sibling (the same items as real focusable controls, a live region naming the visible range, Return-to-today), visually hidden, with the canvas painting a two-tone focus ring for whichever has focus. The built-in popover (`GanttPopover`) is `BodyPortal`'d over the canvas with the two-proxy anchoring the calendar's layer uses (a portalled positioning proxy + an inline ownership tether); below `--bp-md` it becomes a bottom-sheet `Drawer` — the brief's `MobilePopup`, realised with the primitive the package already had. Portable + token-only; the consumer maps its own Zod projection into the shapes (the project timeline, the ticket modal's stage run and the calendar's Timeline view all mount the ONE engine) (+ hooks `useGanttViewport` [gestures · momentum · fly · zoom spring · pinch], `useGanttCanvas` [sync paint in a layout effect, ResizeObserver, palette invalidation]; the pure `paintGantt`, `readGanttPalette`, `ticksFor`/`tierFor`/`xOfMs`/`msAtX`/`zoomedScrollX`/`fitZoom`/`snapTo`/`weekendSpans`/`durationLabel`, `itemBox`/`hitTestItems`/`laneWindow`/`dependencyPath` — unit-tested with no DOM, 43 tests incl. DST days and zoom-anchor invariance across twenty notches). Screen sharing mode (§B.14 2): the stage reads the `screenShareActive` store and repaints on a flip; money in item labels and meta, lane meta, the popover's note and every item's accessible name passes through `maskFigures` |
| **`@projective/ui/icons`**      | Icon (registry glyph by canonical name), IconShell (the base every feature-owned glyph module renders through), `ICON_PATHS` registry + `IconName` union — the single icon contract (§B.7). Token-driven via `--icon-2xs…--icon-xl` + `--icon-stroke`; one 24-unit grid; `vector-effect: non-scaling-stroke` holds one rendered weight at every size. `data-filled` floods the whole glyph; a glyph may nominate ONE `data-knockout` part, which stays stroked in `--icon-knockout` (default `--surface`) so a solid badge with a cut-out symbol is expressible without the glyph naming a colour (§B.7.8) — the three verification crests (`seal-check` · `shield-check` · `keystone-check`, Decision #155) are the ones that use it. The colour-mode pair `sun` · `moon` is the theme toggle's mark; `timeline-cascade` (three bars stepping right) is the Timeline (Gantt) VIEW, distinct from `timeline`'s history track, and `pin-clock` (a marker holding a clock face) is Go to now, distinct from `pin-location`'s place (Decision #378); `receipt` (`document`'s slip with a torn foot) is a bill, an invoice or a statement (Decision #681); `alert-circle` (a ring holding an exclamation mark) is a message that did not go out, failed or blocked (Decision #684), distinct from `error`; `graduation-cap` (a mortarboard with its tassel) is a school or a qualification and `award` (a rosette on two ribbons) a certification — with `building`, the three marks a directory logo falls back to (Decision #694); third-party brand marks are NOT registry glyphs and live in one app module, `features/shell/components/brand-marks.tsx` (§B.7.1). The registry's 24-glyph **Inspector & canvas tools** group (`zoom-*`, `rotate-*`, `flip-*`, `print`, `move`, the 3D-scene and text-view marks; Decision #161) is listed in §B.7.1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **`@projective/ui/editor`**     | RichTextEditor — `autoFocus` puts the caret at the end once it is up (Decision #388) — a stripped, token-themed QuillJS wrapper (toolbar restricted to Bold/Italic/Strikeout/Underline/Bullet+Numbered lists/Headings H1–H3, each icon button named by a compact portal `Tooltip`; Quill's `snow`/`bubble` CSS not imported; client-only `import()` so it never evaluates during SSR). **Tab and Shift+Tab move focus** (Decision #144): Quill's Tab bindings — `tab` · `indent` · `outdent` · `remove tab` · the code-block pair — are switched off by name, because `indent` and `code-block` are not allowed formats (they only swallowed the key) and `tab` wrote a literal tab into the text, which a keyboard user crossing a form typed once per press. **IT SHIPS THE EDITOR IT OFFERS, AND NOT THE PACKAGE.** The `quill` default entry ends in one `Quill.register({ ...29 things... }, true)`, and because that is a side effect over live references no bundler may drop any of it — importing it ships both themes, the picker/tooltip UI, syntax, table, KaTeX formula and fourteen formats this toolbar already forbids in `ALLOWED_FORMATS`. `editor/core/quill-runtime.ts` assembles `quill/core` plus exactly the seven registrations the toolbar offers, so the bytes correspond one-to-one with the buttons and cannot drift: measured, **271 KB → 225 KB** on the shipped chunk. Adding a button is therefore two edits, deliberately — a format registered but not offered is dead weight, and one offered but not registered is a control that does nothing (§3 gate 11). **WHEN it loads is a separate decision from HOW.** Fresh boots a page by statically importing every island from one inline module script, so a fetch started in a mount effect begins only after that whole graph has downloaded AND executed; `warmQuill()` is called during RENDER instead, which overlaps the download with the rest of hydration. It is NOT called at module scope, because eleven island entries statically import this component — `ProjectBoard` and `CheckoutBasketScreen` among them — and most draw no editor, so module-scope warming would bill all eleven for it; render-time warming bills exactly the surfaces that show one. The import stays DYNAMIC for the same reason: made static it would become a 225 KB blocking dependency of all eleven. The promise is memoised, so the two editors on the project setup form perform one import between them, and a later one mounts synchronously via `loadedQuill()` with no microtask in which its container is on screen and empty. **THE PRE-MOUNT STATE IS DESIGNED, NOT INCIDENTAL** — `data-ready="false"` + `aria-busy` ship in the SSR markup and the mount effect clears them by writing the DOM (never by re-rendering, which would have Preact diff a subtree Quill owns): the ghost text is drawn from `data-placeholder` by CSS so the field reads as loading rather than broken, the toolbar recedes and stops offering a pointer it cannot honour, and a press that lands before Quill arrives is remembered and spent on `focus()` at mount instead of being swallowed. Nothing user-authored is ever put into the container as markup — the seed still goes through Quill's own sanitising converter, so a stored description carrying `<img onerror=…>` cannot become script. **SIZING IS CSS, AND ONLY A DRAG IS JAVASCRIPT.** Auto-expansion has no measurement loop at all: the editing surface is its content's natural height (`block-size: 100%` against an indefinite parent resolves to `auto`), floored by `defaultHeight` and ceilinged by `maxAutoHeight`, with the overflow scrolling — which the engine recomputes on every reflow, paints correctly on the first frame of a page load, and cannot get stuck on a frame that is never composited. A measure-and-set loop needs the height reset to `auto` before each read or it can only ever GROW, and it is the classic textarea trap. The MANUAL bounds are a SEPARATE pair — `minHeight`/`maxHeight`, the reader's limits rather than the layout's, deliberately wider — and the lock attribute is what switches CSS from one pair to the other, which is why `useEditorResize` stamps the lock BEFORE it reads `getComputedStyle`: by then the engine is reporting the manual pair, resolved to used pixels, so a consumer may express a bound in `rem`, `%` or `calc()` and the hook never parses a length itself. Dragging ANY handle retires auto-expansion for the rest of the session (a width drag included — once the box is in hand, a later reflow changing its height underneath is the surprise that prevents). Up to three of the resize kit's **`ResizeGrip`s** (`editor/components/ResizeGrip.tsx` + `editor/styles/resize.css`, shared with `Textarea`, `ResizeFrame` and DraggablePopover's cue — Decision #333) replace the native grip, which is unstylable, unthemeable, keyboard-inert and only ever offered at one corner (`resize: none` suppresses it): a full-width bottom strip always, plus a full-height inline strip and a corner under `enableHorizontalResize`. Each strip draws nothing at rest; hovering, keyboard-focusing or dragging it lights DraggablePopover's `--primary` frame cue on that edge or corner (the edge solid, its neighbours fading), held for the whole drag by `data-active` on the pressed grip, and painted on a pointer-transparent layer so no border width or box ever moves. For the length of a drag the root carries `ui-resizing`, which takes every descendant out of hit-testing, so no selection starts behind the gesture and the axis cursor holds over text. Grips render only once hydrated; each is a focusable `role="separator"` operable by arrow key (±16px, ±64 with Shift) because a mouse-only affordance excludes keyboard users from a capability the design is offering, and every other key passes through so the handle traps neither Tab nor Escape. Pointer listeners live on `window`, so a drag survives the cursor leaving the element and every exit — release, cancel, blur, unmount — runs one teardown; `setPointerCapture` is deliberately not used (it throws when the pointer is already gone, aborting the handler mid-gesture). Direction is a parameter and never an assumption: the inline handle sits at the opposite physical edge under `dir="rtl"`, so the same rightward travel and the same ArrowRight must SHRINK the box there, and the corner's cursor mirrors `nwse` → `nesw` — a physical keyword with no logical form. Width is clamped to the parent's content box, so no drag can push the page into horizontal overflow. The cue's `--primary` measures 5.38:1 against the editor surface in light mode and 4.81:1 in dark (2026-10-27), above the 3:1 a graphical object owes; the `--on-surface` grip pill it replaces was chosen against a `--primary` that then measured 2.97:1 in light, and is retired with that measurement (Decision #333). **MARKDOWN PASTE** is intercepted in the CAPTURE phase on the container, a strict ancestor of the node Quill binds its own listener to — two listeners on one node fire in registration order regardless of phase, and Quill registers in its constructor, so a JSX `onPaste` would always run second. Quill's handler opens with `if (e.defaultPrevented) return`, so `preventDefault()` is the whole hand-off and `stopPropagation()` is deliberately NOT called. Interception is declined when the clipboard's `text/html` already carries semantic tags — a rendered document is Quill's converter's job — but taken when that HTML is only wrappers and colour spans, which is exactly what a code editor puts on the clipboard beside the Markdown source. The pure `core/markdown.ts` escapes before it builds any tag (`<u>` is the one tag restored, by name), and unsupported constructs keep their words and lose only their decoration: a code fence becomes one paragraph per line with NO inline pass (or its own underscores italicise it), a table loses only its `\|---\|` rule, a link stays literal because that is lossless, and a thematic break is the one thing dropped — `---` is punctuation standing in for a rule this format set cannot draw. An ordered item may only OPEN a list when numbered 1, or "2024. The year we shipped." becomes a list item **The loader is exported too (Decision #131):** `loadQuill` / `loadedQuill` / `warmQuill` leave the sub-path so the chat composer can mount Quill's engine with no toolbar (its own four-mark allow-list, a floating selection bubble) on the SAME memoised import and registered format set — one Quill build per page, never two. **Hover, focus and status are the fields' (Decision #334):** hover and focus take the `--fld-hover-mix` step over `--fld-rest-bg`; `required` · `invalid` · `gate` · `warning` (the last styled for the first time) read the `--fld-*` tokens, stand down on focus, and hover one tint step up with the deepened border, while the toolbar paints nothing under a status so it carries the same tint; focus is `--fld-focus-bd` on `:focus-within` plus `--fld-focus-glow` on `:has(:focus-visible)`, measured identical to Input and Textarea in both modes. **The compact `marks` toolbar (Decision #691):** `toolbar="marks"` offers only the four inline marks (Bold · Italic · Underline · Strikethrough) and restricts Quill's `formats` to the same four, so a pasted heading or list arrives as plain lines; it is for text stored as plain words plus a message Delta (an away reply), so `delta` seeds the document from Quill ops (read once at mount, wins over `value`) and `onDeltaChange` emits `getContents().ops` on every edit for the caller to normalise with `normalizeMessageDelta`. The root carries `ui-rte--marks`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

> **Menu surface + row (Decision #364, §B.4.3).** `.ui-menu-surface`, `.ui-menu-item` (+ `__icon`,
> `--danger`) and `.ui-menu-separator` live in `@projective/ui/styles` beside `.ui-anchored`, with the
> `--menu-radius` · `--menu-inset` · `--menu-item-radius` · `--menu-item-fs` · `--menu-item-tint`
> tokens. Every anchored panel on this roster wears the surface — Popover, HoverCard, ConfirmPopup,
> ActionMenu, Menu, TieredMenu, Menubar (panel + mobile), ContextMenu, MegaMenu, Select,
> MultiSelect, AutoComplete, TagCombobox, TreeSelect, CascadeSelect, DatePicker, DateTimePicker,
> MonthPicker, ColorPicker (floating), SortControl, SplitButton, LaneFilterCombo, the calendar and Gantt popovers
> — and the action rows of ActionMenu, Menu, TieredMenu, Menubar, ContextMenu, MegaMenu, SplitButton,
> TabStrip's picker and LaneCreateMenu are `.ui-menu-item`s. A new dropdown takes both classes and
> declares no surface or row of its own.

> These supersede the deprecated `atoms/charts/data/time/files/system` split (see
> `SYSTEM_ARCHITECTURE.md` Restructure Change Log). Migration note: the former Fields/Data/Charts
> package docs describe existing implementations now re-homed under these sub-paths.

> **Off-system app components — deliberately not on this roster.** `LandingShell`, the
> `DemoStage` (with `DemoStageHeader` / `DemoStageView`, its `DemoHost` island and the lazily loaded
> demos — `BoardDemo` with `BoardPicture` / `BoardTicket`, `PaymentsDemo` with `PaymentsPicture`,
> `BookingDemo` with `BookingPicture`, `TeamPayDemo` with `TeamPayPicture`), the `LazyChatHost`
> island, `PaymentProtection`, `Pricing` (with `PricingSection` / `PricingCalculatorView` and its
> `PricingCalculator` island), `Faq`, `FinalCta` (with `HeroCtas`), and L5's `/features` — the one
> landing page since Decision #349 retired `/`'s (`LandingBackground` / `BackgroundFallback`,
> `LandingHero`, `HeroTheatre`, `MoneyFlowStage`, `LandingPageView`, `WhyDifferent`, `WaysToWork`,
> `LiveNumbers` and `ForTeams` are deleted, and the `HeroSearch` island with `HeroSearchForm` and
> `CategorySheet` since Decision #358) — `FeaturesPage` (the page
> controller) over `FeaturesPageView`, `FeatureIndex` (with `ChapterNav`, `FeatureChapterSection`,
> `FeatureRow` / `ComingSoonRow` and `ChapterStill`) and the `FeatureDemoDialog` island, which
> shares the demos' loader (`components/demos/demo-modules.ts`) and `useReducedMotion` with the
> stage's `DemoHost` — live in `apps/web/features/landing/**` under the #280
> exemption, outside `@projective/ui`; Part E, "Off-system surfaces", documents them, and gate 5 is
> answered there (Decisions #286 (B), #287, #288, #301). The retired marketing landing components
> (`Hero`, `HowItWorks`, the landing-only cards…) were app components too and were never roster
> entries.

> **The `/pricing` composites (feature components, SBP S6, Decisions #619, #674).** `PlaneSwitcher`
> (`features/pricing/islands/`) is the page's header band (`pricingHeaderFor`): the audience
> `TabMenu` (Individual · Team / Agency · Business / Enterprise, tablist mode, one `aria-controls`
> panel) and, while the plane has an annual price, the cycle `SelectButton` (links before
> hydration), whose Annual segment names the plane's saving from the plans' own prices, rounded down
> ("Annual · save 36%", "save up to N%" when plans differ). It holds no figure and no purchase
> control, and it acts on the server-rendered page by writing `data-plane` / `data-cycle` on its
> root (§3.11), and `data-currency` when the display currency store changes. `PricingHero`
> (`components/`) opens the page: the one `<h1>` ("More room to grow. The same 5% fee on every
> plan."), the lede and the return notice, in a **contained** region — `--radius-container-lg`,
> `overflow: hidden`, a solid `--surface-1` ground under an opaque radial brand wash, a
> stroke-weight top edge in a `--tint-heavy` brand mix, and the khatam weave (`hero-weave.ts`) masked
> into the top-right corner. `PlanColumn` (`components/`) is one plan, unboxed (§B.9), its five
> rows a subgrid of the plane's list so they line up across it: the name in the section-header
> register (a "Recommended" eyebrow in `--primary-ink` above the emphasised plan's), the price in the
> display register through `MoneyView hideOrigin` at `--fw-medium` (both cycles in one grid cell),
> a "Billed at £12.99 GBP" meta line under a converted estimate (an exact `MoneyView`, the code
> named once, so en-AU reads "Billed at GBP 12.99"; hidden by
> `.pricing[data-currency="GBP"]`), the annual saving, the seat price, at most one commit, then up to
> three headline figures (`--text-xl` `--fw-semibold` tabular, `--primary-ink` on a paid tier, the
> free plan's figure beside it) over a hairline, and the perks as a check-list (`Icon` `check`), read
> as "Everything in Free, plus" when true. The held plan reads "Your plan" as text. The emphasised
> plan is the one contained column: `--radius-container-lg`, `overflow: hidden`, a linear brand
> wash into `--surface-1` and a `calc(var(--icon-stroke) * 1px)` `--primary` edge. Both washes start
> at the page's `--pricing-wash`: `--tint-soft` in light, where `--primary-ink` must still clear 4.5:1
> over it (4.61:1; the 12% `--primary-tint` measured 4.36:1 under the eyebrow), `--primary-tint` in dark.
> **Decision #674 AMENDS, for these two regions only**, §B.9 (static content unboxed) and the "full
> borders only on interactive elements" gate, after #669's contained banners: every stop is an opaque
> mix of theme tokens, and high contrast (both channels) and forced colours drop the washes and the
> weave and keep the solid ground. `PricingPrinciples` (`components/`) is the "What no plan buys"
> trust band between the plans and the comparison: one solid `--surface-1` region, four unboxed
> promises (an `Icon`, a heading, one sentence) in four columns from a desktop-wide page and two from
> a tablet-wide one, and the Standing-taper line with its help link. `PlanMatrix` (`components/`, with the
> `PlanMatrixTable` island) is the comparison: the `DataTable` from `--bp-md` with no sort, filter or
> resize controls, and one `<details>` per plan below it. `PlanCommit` (`islands/`, SBP S4) is a
> column's one live commit: **Choose …** (the tier-1 accent pill on the emphasised plan, Decision
> #619 (a); tier-4 `neutral` outlined elsewhere) opens Stripe Billing Checkout, **Change plan** and **Manage plan** (`neutral` outlined)
> the customer portal; it shows `loading` while it runs and a refusal's sentence beneath it
> (`--danger`, `role="alert"`). A guest's **Choose …** is a `Button` link to sign in, in the same two tiers. Back from
> Stripe, one `InlineNotice` under the lede says what happened. Feature components, not
> `@projective/ui` roster entries, until a second surface needs them.

> **The `/home` command center (feature components, Decisions #633, #676, #677, #680).** `HomePage`
> (`features/home/components/`) is one page over three addressable tabs, `/home`, `/home/analytics`
> and `/home/activity`, all read by the one `loadHomeData` view-model, so no island reads anything.
> It is a single-rail surface: the `(dashboard)` layout's `laneFor` returns no section lane for
> `/home*`, so the canvas sits beside the global rail. Since Decision #680 the body is an
> **asymmetric two-column bento** that `/wallet` shares. Since Decision #718 `.home` spans the whole
> canvas, so the top bar's cells and the tab row reach its very ends, and the cap moved to each tab's
> body root (`.home-overview`, `.home-analytics`, `.home-activity`): `--home-max` (72.5rem, the
> brief's 1160px) less the two gutters, with `margin-inline: auto`, one column until the page's own container is 56rem
> wide, then `minmax(0, 1.65fr) minmax(0, 1fr)` with a `--space-5` / `--space-6` gap. Its gutter is
> `--space-4`, becoming `--space-5` from 40rem, a viewport query because `.home` is its own
> container.
>
> **The header (`HomeBand`).** A full-width top bar over a centred identity held to
> `--home-band-max` (45rem, the brief's 720px). The top bar spans the canvas end to end, inside
> the page's gutter (Decision #718): one `.home-acts` grid, `minmax(0, 1fr) auto minmax(0, 1fr)`, centred on the block
> axis, so the pill centres on the page whatever its neighbours' widths. Below 30rem of container the
> status and the kebab keep the first row's two ends and the pill takes its own row. The
> `HomeHeaderActions` island draws the centre and end cells inside `.home-acts__pair`
> (`display: contents`), so they are the grid's own items beside the server's first cell:
>
> - **Far left, the status pill** (`HomeStatusControl`, `.home-status`, size `sm`): the person's
>   status now (dot · word · "until …" · the note clipped at 12rem) opening the status picker, whose
>   first row is the **Sync with calendar & working hours** switch. It always names one of the five
>   statuses, Available when nothing says otherwise, never "Set a status". Where nobody here may change
>   it (a 13–17 account) the cell is a dot and its word in `--text-secondary`, not a pill; an entity's
>   home and console leave the cell empty, as an entity has no status.
> - **Top centre, the acting-as pill** `[avatar] Personal · £0.00 ▾`: a neutral outlined, rounded
>   `Button` (the primitive owns the contour, press scale and focus) opening an `ActionMenu` of the
>   principals grouped Personal · Teams · Businesses, then "New team" / "New business" and "Open
>   wallet" (`switcherModel`). The balance is the context wallet's available figure in `MoneyView`
>   pinned to its currency, so screen sharing masks it; a 13–17 account's pill carries no balance.
> - **Far right, the `···` kebab**, flush to the inline end: a neutral outlined, rounded, icon-only
>   `Button` at `--fld-h-md` (40px) under a `Tooltip` ("More actions", closed while the menu is
>   open; no native `title`). Settings left the band for the tab row (below). The kebab's `ActionMenu` (`homeActionModel`) lists New project ·
>   New service · New proposal (a seller; it starts at the open briefs) · Set availability · Settings
>   ("Workspace settings" on a team or business). The band itself is that menu's `surface`, with
>   links, buttons, menus and the tab list excluded: a right-click, the ContextMenu key or Shift+F10
>   on the band's empty space opens the same rows at the pointer, and the kebab is its visible,
>   keyboard-reachable twin. **+ Create left the band** (it is the menu's first rows), and so did
>   "At a glance": the balance is in the pill, the rest in Analytics.
>
> Under the corners the identity is centred. `ProfileProgressAvatar` (the setup ring, its pip the
> derived availability) links to the profile. The greeting, in the display register, links to the
> profile too: "Good morning / afternoon / evening, <first name>" on the viewer's own clock
> (`greetingAt`, `greetingName`); "Welcome back" covers the small hours and an unreadable zone, and
> an entity's home shows the entity's name instead. Its `VerificationStampBadge` follows the name.
> Then ONE centred `MetaLine` of facts: `@handle` · standing · client trust · `Workload x.x / y.y`
> (tabular). The status is never in the line (§B.11, Decision #718): it is the top bar's first cell,
> its dot the avatar pip's shape, so hue is never the only channel. The avatar link is
> `tabIndex=-1` and `aria-hidden`, so the name is the one profile stop.
>
> **The tabs dock.** Overview · Analytics · Activity are the `HomeDockTabs` island: the `/[handle]`
> profile's docking bar, `DockTabs` (§C.1), with a leading `Icon` per tab. It is a direct child of
> `.home`, never of the band, because a sticky bar pins only inside its parent; in flow it is an
> underlined strip on one hairline that spans the gutter (`--ui-docktabs-bleed`), stuck it is the
> floating glass pill. **Settings sits on the tab row's inline end** (Decision #718): `DockTabs`'
> `end` slot holds a bare icon-only `secondary` `text` `Button` (`settings`, no circle) under a `Tooltip`
> with `aria-label="Settings"`, linking to `/settings`, or the console's settings on a team or
> business (only for a viewer who may open them). It is a full load, never the in-place swap
> (`f-client-nav=false`), and it steps aside while the bar is stuck. Below 40rem it is not drawn at all (Settings stays in the
> kebab and the account menu), and the tabs centre as they did before the slot. A 13–17 account has no Analytics tab, and its `/home/analytics` answers 303
> to `/home`. The tabs swap only the body below them, in place (Decision #709): §D.14 has the
> behaviour, and the parts are listed under "Home's in-place navigation" below.
>
> **Tiles and empties.** Each region is a `HomeSection`: an overline title (label register), at most
> one tier-5 link, then the body. Every region is a **tile** (`tile`): one solid `--surface-1`
> step with the console card tokens (`--card-pad`, `--card-radius`), no border — Active work
> included, its projects hairline rows inside the tile rather than cards (Decision #715, so the tile
> never holds a card, §B.9.7). An empty region is **icon-led** (`HomeEmpty`): a 36px circular badge
> on the next tonal step (`--surface-2` in a tile, `--surface-1` on the canvas) holding the region's
> glyph, a one-line title, at most one short line (`text` is optional, and most regions omit it) and
> at most one tier-5 action link. What a region is for is its heading's **`?` hint** (`HomeSection`
> `hint`, Decision #715): `HomeHint` (island) wraps `HintPopover` beside the overline title in a
> `.home-sec__heading` row, the panel portalled and anchored, never a side panel; the same text stays
> in the DOM, visually hidden, as the section's `aria-describedby`. The body holds no fill.
>
> **The Overview bento.** The readiness strip spans both columns (`HomeReadinessSlot`): a seller's
> `DiscoveryScoreStrip` (Decision #675, demoted to a strip by #677; since #687 it opens the shared
> Discovery Score modal rather than a drawer, and the card's gate step is that modal's one fill), a buyer's `HomeSetupStrip` (its drawer holds
> `HomeSetupChecklist`, whose highest-priority step carries the one fill through `setupCtaTone`). A
> finished checklist shows no strip. Then:
>
> - **Main column.** **Needs you**, one queue: the unread notifications first ("3 unread
>   notifications", a `bell` glyph, a tier-5 **Open**), then the urgency-ranked rows (overdue · due
>   within 24 h · open), each an `Icon`, a title, a `MetaLine` of project · stage · time remaining
>   with any amount in `MoneyView`, and one tier-5 action. Truly empty, it is the `check` empty
>   "All caught up" with the way onward: "Explore open projects" for a seller, "Post a brief" for a
>   buyer. **Active work**: a tile of up to four `HomeProjectRow`s (Decision #715) — `home-list`
>   hairline rows, each a `projects` glyph, the title, role · scope · counterparty (a client's name
>   `Obscure tier="omit"` for a seller), the stage rollup and its bar, and Board · Timeline ·
>   Discussion on the row's end (under the text below a 34rem container). **Proposals
>   and matched briefs** (a seller): In flight ("N awaiting a reply", up to three rows) and Matched
>   open briefs (up to three funded projects from `ExploreBackendService.matchedBriefs`, budgets in
>   `MoneyView`).
> - **Aside.** **Next 48 hours** (rows by day, the room `Obscure tier="omit"`, a tier-5 **Join** once
>   the window opens; empty, "Nothing booked"), **Pick up where you left off** (up to three drafts;
>   absent when there are none), **In your basket** (a `ScrollRail`, "Proceed to checkout" as the
>   link; absent when empty and on a restricted home), and **Your teams** (a personal seller: the
>   first few teams linked to their consoles; with none, "No team yet" and "Start a team").
>
> Every Overview figure is a `MoneyView` with no pinned `displayCurrency`, so it reads in the
> viewer's display currency, and a converted figure is marked "~" with its origin (Decision #677).
> Analytics and Activity keep the account's own currency, because they total ledger amounts.
>
> **The Analytics bento (`HomeAnalyticsView`).** Real reads only; anything not measured says so in
> an icon-led empty, never a placeholder number (Decision #680 ruling (C)). A seller's rows:
>
> 1. **Figures**, an unboxed `StatTileRow` across both columns: Net earnings (30 days) · In escrow ·
>    Profile & listing views (distinct viewers, "Under 3" below the floor of three) · Inquiry
>    conversion ("1 of 4 became paid work").
> 2. **Money in** (`HomeMoneyChart` → the shared `CashFlowChart`, §C.1) over 7D · 30D · 90D · 1Y,
>    each window its own address (`?range=`) | **Revenue mix, 30 days** (Staged projects · Services ·
>    Digital products, each a `ProgressBar` with its share and `MoneyView`; a line that earned
>    nothing is not drawn) and the **Commission tracker**: the current marketplace rate in the figure
>    register, the five-rung ladder 8.0% → 6.5% with the current rung `aria-current="step"`, what the
>    next rung needs, and the two rules — no plan buys a lower rate, and the flat 5.0% project fee
>    never tapers (finance-model.md §16.3–§16.4).
> 3. **Profile & discovery reach** (distinct signed-in viewers · returning ones over 30 days in a
>    MetaLine, plus the listings' impressions · clicks · views; below three viewers, the "Fewer than
>    three viewers so far" empty. `org.recent_views` keeps one row per viewer, so no per-day series
>    is read: `HomeReachChart` (All · Returning, an `AreaChart` of viewers per day with the returning
>    ones as a line) draws only when the read carries a series, and until then the tile says views by
>    day are not measured. "Hiring now" is not measured either, so it is a sentence, not a dead
>    toggle — gate 11) and **On its way** (escrow due
>    and clearing releases by date) | **Top performing** (up to five listings, orders then views) and
>    **Standing** (each pillar a ten-segment gauge, `role="meter"`; an unmeasured pillar "Not
>    measured yet" over an unlit gauge).
> 4. **How people find you**, across both columns: Sources (not tracked yet, so its empty says so) |
>    Search keywords (the phrases that showed the seller's listings in Explore search).
>
> A buyer sees Active escrow · Available pool · Awaiting approval · Engagements, **Spend** on the same
> `CashFlowChart` (Out shown by default), and the bench with its rehire ratio as a `ProgressBar`.
>
> **Activity** is two columns: the stream's tile — the filter strip (All · Escrow & payouts · Stages
> & submissions · Team & membership; no money filter on a restricted home), the events by day, each
> an `Icon`, a title, a `MetaLine` and a signed `MoneyView`, and **Older activity** (a tier-4
> `neutral` outlined link carrying the opaque cursor) — beside a "Full records" aside naming where
> each record is kept in full. An empty filter is an icon-led `HomeEmpty` ("No money has moved yet").
>
> Every figure is a `MoneyView`, so Screen Sharing Mode masks the pill's balance, the tiles, the
> chart totals, the basket, the brief budgets, the attention amounts and the activity amounts. The
> zero-UI `HomeStyleAnchor` island and `HomeHeaderActions` carry `styles/home.css` and the
> primitives' sheets (classes `home-*`, token-only, container queries in `rem`). Two tests hold the
> gates.
>
> - `styles/home.gate.test.ts` runs the common sheet gates, forbids a four-sided border (every
>   contour on Home is a primitive's control), and allows only `--hairline` as a line. In the markup
>   it forbids a pill around metadata, raw `<svg>`, a symbol glyph, an inline style, a hand-joined
>   middot, a hand-placed fill, a pinned `displayCurrency` on the Overview and an island importing
>   server code. It also holds `setupCtaTone` in `HomeSetupChecklist`.
> - `components/home-ui.test.tsx` renders the page: no fill in the band and none in the body, one in
>   each drawer (read through `loadDrawerContent`); masking and omission under screen sharing; the
>   restricted home; the greeting and the two profile links; the top bar's three cells in order, the
>   kebab's rows and Settings on the tab row; the status as the bar's first cell, never in the facts
>   and never "Set a status"; the bento's
>   two columns in order; Needs you against "All caught up"; both readiness strips; the teams empty;
>   the analytics bento (the cash-flow chart's window links, the floored reach, the gaps in words);
>   the gauges and the ladder; and the Activity empty state. `core/home-header-menus.test.ts` holds
>   both menus' rows.
>
> Feature components, not `@projective/ui` roster entries, until a second surface needs them. The
> strip itself is the `ProgressStrip` roster entry, the tabs `DockTabs`, the chart `CashFlowChart`.

> **The Discovery Score card (feature components, Decision #675).** `DiscoveryScoreCard` and
> `DiscoveryChecklistRow` (`features/discovery/components/`) are a seller's own Discovery Score, the
> one earned 0–100 score that replaced Get set up, Discovery Readiness and the popover's
> profile-setup ring for sellers. The Dev Context Switcher's `discoveryScore` axis (Auto, "Phase 1 ·
> Account", "Phase 2 · Gated", "Phase 3 · Go live", Emerging, Established, Top tier; the `account`
> value joined with Decision #690) simulates every host. Owner-only, and no public card,
> profile or Explore surface ever renders a score. Since Decision #687 the card has one home, the
> **Discovery Score modal**, and the surfaces only open it:
>
> - **One host, one modal.** `DiscoveryScoreHost` (`features/discovery/components/`, rendered once
>   by the shell's `UserActions` island on every signed-in page of a seller context) carries
>   `styles/discovery-score.css` and owns the modal, the toast and the sparks. `DiscoveryScoreModal`
>   is the house `Dialog` (`visible` a Signal; BodyPortal, scrim, Escape and backdrop close, focus
>   trap) at `--discovery-modal-w` — `min(42.5rem, 100vw − --space-6)`, 680px on a desktop
>   (Decision #690; 720px under #689 (a)), wider than the overlay scale's `--overlay-w-md` (560px)
>   so a step's title, points and chevron keep one line — with `--space-6` padding, headed "Discovery Score", with the card
>   inside it headless (`heading={false}`). It is never a route change and never an edge drawer. It reads the score
>   from `GET /api/user/discovery` when it opens (the dev simulation, when set, instead), and the
>   group holding the strip's next step opens expanded. Following any step's link closes it.
>   Closing returns focus to the control that opened it, or to the account button when that
>   control was the popover's row, which is gone by then.
> - **Who opens it.** The account popover's row (`DiscoveryScoreMenuRow`: "Discovery Score · 17 /
>   100", `aria-haspopup="dialog"`) opens it in place on any page. Its `/home#discovery-score` href
>   remains only for a modified click and for a page with no host. A team console's Overview band
>   keeps the inline card.
> - **The split strip and its phase popover (Decision #690).** `DiscoveryScoreStrip` (Home, the
>   owner's `/[handle]`, the `/settings` header band) is `ProgressStrip` `layout="split"`.
>   - **Segment A** is the ring, "Discovery Score · N / 100" and the phase ("Phase 2"). It is the
>     `targetRef` of a non-modal `Popover` (`.discovery-pop`, `placement="bottom-start"`, no scrim,
>     the page stays live; focus trapped inside and restored to A on close) at `--overlay-w-sm`
>     (26rem, the "400px" of the brief). The popover sits on a solid `--surface-1` with a
>     `--hairline` and `--elevation-medium`, and turns off the glass underlay (`::before`) because it
>     is not viewport-pinned (§B.4.3).
>   - **`DiscoveryPhasePopover`** is the popover's body: an overline with the phase, the phase's name
>     and its note, then the active phase's rows as the same `DiscoveryChecklistRow` /
>     `DiscoveryStepGroup`. The group holding the strip's next step opens expanded. In the corner sits
>     an icon-only `expand` `Button` (`text` · `secondary` · `sm` · `rounded`, labelled "Open the full
>     Discovery Score"), which closes the popover and opens the modal through the same module signal
>     (`core/score-live.ts`). Every surface therefore shows one live figure.
>   - **Whose score the modal reads (Decision #716).** A strip given `teamId` (a team console's
>     pill) publishes `{ type: "team", teamId }` as `liveSubject`, so the host's read on open is
>     that team's (`/api/user/discovery?team=`) whoever the viewer is acting as; without it a team
>     strip leaves the host on its acting principal.
>   - **Segment B** is `stripNext(model, context)` (`core/score-strip.ts`). `context="profile"`
>     offers the first open `/@…` part, `context="settings"` the first open `/settings…` step, and
>     otherwise it is the active phase's top step.
>   - In a 26rem popover the house checklist's narrow rule would base a group's title at 0, so
    `.discovery-group__head` wraps under `@container (max-width: 30rem)` as `ChecklistRow` does.
>   - **A business's pill too (Decision #719).** `ReadinessScoreStrip` opens the same popover over
>     `PhasePopoverBody` (the generic body `DiscoveryPhasePopover` now wraps), listing the current
>     phase's open rows from `readinessCard()`; its expand opens `ReadinessScoreModal`.
> - **The journey and the rules in the modal (Decision #690).**
>   - `DiscoveryScoreCard journey` adds `JourneyList`: an `ol.discovery-journey` of the four phases,
>     each `li[data-state]` (`done` · `current` · `open` · `locked`) with a 20px marker (a `--primary`
>     disc with `check`, a hollow ring, or `lock`), "Phase n · Label" and a meta-register note. The
>     current phase carries `aria-current="step"`. A team's list starts at Phase 2.
>   - **The help link (Decision #716).** `ScoringRules` and its `<details>` "How scoring works" are
>     gone. `ScoreHelpLink` (`features/discovery/components/`) is one meta-register text link,
>     "How scoring & optimization work", with a trailing `external-link` glyph and a visually hidden
>     "(opens in a new tab)", to `scoreCardModel().helpHref` (`scoreHelpHref(subject)`:
>     `/help/discovery-score`, `#teams` for a team). In the modal it is the `Dialog`'s `footer`,
>     inline-start aligned on the dialog's `--space-6` inset under the footer hairline; the inline
>     card (a team console's band) ends with it in `.discovery-score__help`.
>   - **Step icon wells (Decision #716).** Every row and every part carries `icon` from
>     `stepIcon(id, factor)` (`core/step-icons.ts`, unit-tested: every setup step, profile part,
>     growth signal and business step has its own registry glyph, a growth action without one takes
>     its factor's), drawn by `ChecklistRow`'s `icon` well. `DiscoveryStepGroup`'s header and parts
>     draw the same well through `ChecklistMark`. In the completed run only the text, the end slot
>     and the well's glyph fade to `--ds-done-opacity`; the badge stays at full strength.
>   - **Shared parts (Decision #716).** `ScoreParts.tsx` holds the pieces both score modals draw:
>     `ScoreFigure`, `PhaseBar` (a `role="meter"` bar of phase segments, each `flex`-weighted by its
>     points through `--ds-weight` and filled by `--ds-fill`), `JourneyList` and `ScoreRun`. The
>     business's `ReadinessScoreModal` composes them over `readinessCard()` with `ChecklistRow`s,
>     inside the same `.discovery-modal` `Dialog` and `discovery-score.css`, so the two modals cannot
>     drift: a business's phases are never `locked`, and a step the viewer may not take is a static
>     row whose subtitle says whose step it is.
>   - The modal's rows are the active phase's. A Go live phase still locked lists nothing, and the
>     completed run (Phase 1 among it) stays at the bottom.
> - **The target flash (Decision #690).** Every step link (`DiscoveryChecklistRow`,
>   `DiscoveryStepGroup`'s parts, the strip's segment B) calls `armTargetFlash(href)`
>   (`core/target-flash.ts`).
>   - The arm is `{ path, id, at }` in `sessionStorage` (`SessionKeys.DISCOVERY_TARGET_FLASH`), fresh
>     for 8s. On the same page it is taken at once. Otherwise the host's `takeTargetFlash()` takes it
>     after the next load, and only on the path it names.
>   - Once the page has settled it finds the element by id, scrolls it into view if needed, adds
>     `.discovery-flash` and focuses its first field. It re-asserts that focus once after the
>     editor's own mount (450ms) unless the reader has already used the pointer or keyboard.
>   - `.discovery-flash` animates `box-shadow` only: a 3px `--primary` ring at 45% plus an inset
>     `--primary` wash at 10%, fading out over `calc(var(--dur-highlight) * 7 / 9)` (1.4s), with no
>     fill-mode. The target's own background and radius never change.
>   - Both reduced-motion channels remove the animation (`--dur-highlight` is 0 there too). The focus
>     still moves.
>   - The brand teal here is transient feedback, not profile chrome, so it does not contradict the
>     monochrome rule of Decision #96.
> - **The owner utility bar on `/[handle]` (Decisions #687, #689).** One row, with no hairline and
>   no banner, in three grid regions (`.pf-ownerbar`: `minmax(max-content, 1fr) minmax(0, auto)
>   minmax(max-content, 1fr)`, so the two outer tracks are equal and the centre is truly centred):
>   at the inline start the page copy of the shell's `MigratingBack` ("Back"); in the centre the
>   split strip at `density="compact"`, `context="profile"` (Decision #690); at the inline end two
>   40px icon-only `neutral` `outlined` circles (`OwnerBar`) on `--surface-1` behind a `--hairline`,
>   lifting to `--surface-2` and `--hairline-strong` on hover (`--hairline-strong` at rest under
>   high contrast): the **Preview** toggle (`eye`, `aria-pressed`; pressed it shows `eye-off` on the
>   §D.7.7 monochrome inverted pair, `--on-surface` fill and `--surface` ink, never the brand teal,
>   Decision #96) and **Settings**. The bar has no inset or width cap of its own (Decision #690): its
>   padding is the `.pf` page gutter (`--space-6`, `--space-4` under a 44rem `pf` container,
>   `--space-3` under 767px), so Back sits flush with the hero's start edge and the circles with its
>   end edge. Below a 34rem `pf` container the strip takes a row of its own beneath the two ends, at
>   full width, where the split compact strip may wrap its next step under a top hairline. A seller
>   with no score sees the two ends only, and a visitor sees nothing.
>   The hero no longer carries the owner's Back; a visitor's hero keeps its own.
>   On a team's or business's console Profile (Decision #721) a third circle sits between the two:
>   **View public profile** (`globe`), a real link to `/@handle` that opens in place. `/@handle`
>   itself never draws it.
>
> One unboxed region (§B.9):
>
> - the section header "Discovery Score" in the overline register;
> - the score in the display register (`--text-3xl` · `--fw-medium`, `tabular-nums`) beside "/ 100";
> - one `MetaLine` of the tier, the week's change ("+3 pts this week", "+1 pt" at one) and "Shown in
>   Explore";
> - a two-segment `--primary` bar, a `role="meter"` of 0–100 whose `4fr` / `6fr` break is the 40
>   mark where setup completes, captioned "Setup" and "40 · Growth … 100" in the meta register. The
>   rails open later, at the Emerging floor (50), so the bar's break no longer names Explore.
>
> Then the body:
>
> - **Setup**: the steps as `DiscoveryChecklistRow`s, sorted into runs (Decision #689): the open
>   required steps first; then the first offers (a freelancer's service · product · proposal, any
>   one of which completes setup) under a divider "Any one of these finishes setup", or "Extra
>   points" once setup is complete; and the steps already done last, under a "Completed" divider.
>   Each run is its own `ui-checklist`, and each divider (`.discovery-score__divider`) is a muted
>   label in the meta register (`--text-xs`, `--text-secondary`) set into a `--hairline` rule,
>   `aria-hidden` because the list's `aria-label` already speaks it. A completed row is the static
>   `ChecklistRow` (no `href`, so no border, fill, lift or chevron) drawn at `--ds-done-opacity`
>   (0.58), so it records what was earned and opens nothing.
>   A one-sentence unlock line sits in the meta register under the bar ("Finish setup to start
>   earning growth points. Explore's discovery rails open at 50 once …"; in growth, the points
>   still to go; none once on the rails). A composite step, the freelancer's "Add your photo, headline, bio, skills &
>   working hours", is a `DiscoveryStepGroup`: the same row shape with a disclosure `<button>`
>   (`aria-expanded`, `aria-controls`, a `chevron-down` that turns) and a `MetaLine` of "3 of 5 ·
>   +4 pts". Its panel opens on a `grid-template-rows` 0fr → 1fr spring and is `inert` while
>   closed. It holds the atomic parts as unboxed rows (no card in a card): a 16px ring, the part's
>   title, "+2 pts" and a `chevron-right`, each a link to its exact editor on the owner's page
>   (`#photo` the photo picker, `#headline` and `#story` their own blocks since Decision #689,
>   `#skills`, `#availability`; `#about` still opens the headline for an old link).
>   A single-action step stays a plain row.
> - **Growth**: "Momentum & score insights", with at most three growth actions as rows (the most
>   points still open first; a signal with nowhere to act is never offered), then the "How scoring
>   works" `<details>` (Decision #690). A perfect score shows one quiet line.
>
> A freelancer's gate conditions that no step carries (availability off, a hidden profile) are one
> solid `--surface-1` line with the `shield-check` glyph and its one way forward.
>
> `DiscoveryChecklistRow` is the house `ChecklistRow` with the step's points and what it unlocks as one
> `MetaLine` ("+6 pts · Unlocks Explore", never a pill, §B.11). Every open row is ONE control,
> pressed anywhere along its width, and carries no second control inside it (Decision #689: the
> gate step's nested "Verify identity" ⁄ "Add payout account" ⁄ "Invite a member" button is gone;
> the row's own link goes where that button went).
>
> No confetti, no badge and no tinted wash on the card itself. Its only motion is the bar's fill and
> the group's disclosure, and both jump under both reduced-motion channels. **The one celebration
> (Decision #687)** happens after the fact, not on the card: when a saved edit raises the score,
> the host shows one success `Toast` at the bottom centre with the `sparkle` glyph. It reads
> "+2 pts · Skills added", or "+N pts · 2 steps complete" for several gains at once, with "Discovery
> Score 46 / 100" under it. Two milestones take their own words and a longer life: "Setup complete"
> at 40, and "You're on Explore" once the rails open. The toast's companion is a burst of twelve
> 6px sparks, `--primary` and `--warning`, from the strip's ring (else from the toast). They fly
> out over `2 × --dur-slow` on `--spring-standard`, in three waves `--dur-stagger` apart. The sparks
> are not drawn at all under either reduced-motion channel; the toast still is. A
> device-local baseline (`localStorage`, per subject and handle) means a gain is celebrated once,
> including one earned on another device or by a background refresh. A fall, no change, or another
> subject's score celebrates nothing. The diff is the pure `core/score-gains.ts`.
>
> **The Phase 2 completion dialog (`DiscoveryPhase2Modal`, Decision #690).** It is the one moment
> that is not a toast.
>
> - **Trigger.** When the diff reports `trustComplete` (a freelancer's baseline had Phase 2 open, and
>   now every Profile & trust step is done), the host opens it instead of the toast and the sparks.
>   It is an event, not a state: the baseline records the crossing, so it never opens twice, and no
>   Dev Context Switcher axis simulates it. To verify it, reset the baseline's `trustDone` and send
>   `pj:discovery-refresh`.
> - **Frame.** The house `Dialog` (`visible` a Signal, `labelledBy`) at `--discovery-phase2-w`
>   (`min(30rem, 100vw − --space-6)`, 480px).
> - **Burst.** A 48px `--primary` disc with `--on-primary` `sparkle`, ringed by eight 6px `--primary`
>   sparks that fly out once over `2 × --dur-slow` on `--spring-standard` (`phase2-spark`, each
>   rotated `--spark-i × 45deg` through `styleVars`). Both reduced-motion channels do not draw them.
> - **Words.** "Phase 2 complete · Phase 3 unlocked" (`--text-lg` · `--fw-medium`, the second half in
>   `--primary-ink`), then one lead line in the meta register.
> - **The one choice.** A "Profile visibility" label with `VisibilityHelp`, a `SelectButton`
>   Public · Unlisted · Private, and the chosen option's definition under it in the meta register.
>   It starts on Public, or Unlisted with Public removed for a restricted (13–17) account,
>   Decision #208.
> - **Footer.** "Not now" (`text` `secondary`) and "Save and continue" (filled). Save calls
>   `ProfileService.save(handle, { visibility })`, closes, and refreshes the score. A refusal shows
>   inline in `--danger` ink.
>
> **The help tip (`HelpTip`, `features/profile/components/`, Decision #690).** An inline `?` that
> explains a label in place:
>
> - **Anatomy.** An 18px `help` glyph on a 24px round `<button>`, `--text-secondary` lifting to
>   `--on-surface`. The scale press is removed under both reduced-motion channels.
> - **The tip.** A `surface` `Tooltip` with `toggleOnPress` (hover, keyboard focus, or a press that
>   pins it for touch; Escape, blur or a second press closes it) and `interactive` (WCAG 1.4.13),
>   capped at 18rem.
> - **Name.** The button's accessible name says what it explains ("About profile visibility", "About
>   the showcase").
> - **Text only.** An explanation that must carry a link stays a `HintPopover`.
> - **Uses.** `VisibilityHelp` is the one visibility tip: a `dl` of `VISIBILITY_DEFINITIONS` (Public ·
>   Unlisted · Private), shared by the Phase 2 dialog and the Profile settings section, so the
>   definitions never drift. The showcase editor's head is a "Showcase" overline plus a `HelpTip`,
>   in place of its standing two-line hint.
> - **Why not the roster.** A feature component, not a roster entry, until a surface outside the
>   profile and settings needs it.
>
> **The owner's empty blocks (`OwnerEmptyBlock`, `features/profile/components/edit/`).** On the
> owner's own page, an empty Headline, Story, Skills, Working hours, Portfolio, Services or
> Experience ledger (roles · education · certifications) block is one invitation rather than a
> blank. For a list (the portfolio, each Experience ledger) the invitation is the list's ONLY Add
> while it is empty ("Showcase your best work", "Add a role", "Add education", "Add a
> certification"); once it holds an entry the invitation goes and a compact `text` "+ Add …"
> appears beside the list's heading, so one Add is ever on screen (Decision #689). Edit mode only:
> Visitor preview draws none. The whole box is the control (a `<button>` opening the block's
> editor, or a link). It is an interactive surface, so it carries a full edge: a 1px dashed
> `--hairline-strong-color` on `--surface-1` at `--card-radius`. Inside are a 36px `--surface-2`
> circle holding the block's glyph, a title in the body register ("Choose your skills"), a
> `MetaLine` of one sentence and the exact points still open ("+2 pts", spoken "to your Discovery
> Score", in `--primary-ink`; omitted when no step pays for the block), and a "+ Add" cue. The
> hover lift and the `scale()` press are removed under both motion channels. A visitor never sees
> one: the blocks render only behind the owner's `owned` flag. `core/owner-hints.ts` derives the
> points from the score's own open parts, never from copy.
>
> The model (`core/score-model.ts`) is pure. Its simulation speaks the SQL's
> own step, factor and signal titles, and `score-model.test.ts` and
> `packages/types/explore/discovery-score.contract.test.ts` pin every title, weight and tier to
> 00001400. These are feature components, not `@projective/ui` roster entries: their hosts share one
> feature folder and the score is Projective-domain. The row they are built on, `ChecklistRow`, is a
> roster entry.

> **The Settings console's in-place navigation (feature components, Decision #699).** These live in
> `apps/web/features/settings/` and are not roster entries; §D.12 describes the behaviour.
>
> - **`SettingsBody`** (component) is the page's frame. It holds the persistent `SettingsSwap`
>   island and the `settings-body` Fresh Partial, and keys the page's islands by a per-request stamp
>   so a swap always remounts them (#51).
> - **`SettingsSwap`** (island, outside the partial) owns the swap. It runs on the shared swap engine
>   (`startPartialSwap`, `apps/web/utils/partial-swap.ts`, Decision #704), which every surface that
>   swaps in place uses. The engine decides in the capture phase which clicks Fresh is about to take
>   (`clientNavClickOf`, `apps/web/utils/client-nav.ts`) and confirms each one as it bubbles past
>   `window`. It runs `aria-busy` and the top progress line, draws the skeleton after 180 ms unless
>   a `PerformanceObserver` has already seen the partial fetch complete (`isPartialFetch`), and
>   returns focus to the arriving page's `h1` when the swap took it. It runs every component's
>   unmount untracked (#704 (E)), so a departing cleanup that reads a signal never stalls the next
>   swap. The island adds the console's polite "Loading …" line and its skeletons, and sends its
>   events through the engine's `partialNavChannel("settings")`.
> - **`SettingsNavSync`** (island, inside the partial) is a hidden marker. It announces the arriving
>   section, marks and label on `pj:settings-nav`, which the lane, the trail and the swap host hear.
> - **`SettingsTrail`** (island, in the band's partial) is the band's `Breadcrumb`. When a swap
>   starts, the swap host announces its destination on `pj:settings-nav-start`; the trail and the
>   lane's highlight move there at once and settle on the arrival.
> - **`SettingsSectionSkeleton`** (`SettingsPageSkeleton` · `SettingsHubSkeleton` ·
>   `SettingsBlocksSkeleton`) is the section-shaped `SkeletonRegion` (§Decision #697 style: `1em`
>   lines inside the real type elements, cards on `--surface-1` lifting the shimmer pair one step).
>   It renders the real `SectionHead`, one group card per block and two rows per card, up to four
>   blocks. The `?settings=` modal shows the same blocks, flat, while a section loads.

> **A catalogue listing's in-place navigation (feature components, Decision #707).** These live in
> `apps/web/features/catalogue/` and are not roster entries; §D.10 describes the behaviour.
>
> - **`ListingBody`** (component) is the page body's frame on the workspace and on each Edit
>   sub-page (`/plan`, `/questions`). It holds the persistent `ListingSwap` island and the
>   `catalogue-listing-body` Fresh Partial. It keys the body's islands by a per-request stamp
>   (`listingStamp`), so a swap always remounts them (#51). The header band, footer rig, lane and
>   panel sit outside it and stay mounted.
> - **`ListingSwap`** (island, outside the partial) owns the swap on the shared engine
>   (`startPartialSwap`). Its owner rule is `listingSwapOwns` (`core/listing-nav.ts`): the same
>   listing, in the same catalogue, with the live card in the panel on both sides. It adds a polite
>   "Loading …" line and the page's skeleton, which is shown from the top of the page. It gives the
>   arriving page's `h2` as the focus target. Its events go through
>   `partialNavChannel("catalogue-listing")`.
> - **`ListingNavSync`** (island, inside the partial) is a hidden marker. On mount it announces the
>   page that arrived on `pj:catalogue-listing-nav`.
> - **`ListingSkeleton`** (`ListingEditSkeleton` · `ListingQuestionsSkeleton` ·
>   `ListingPlanSkeleton`) is a `SkeletonRegion` shaped like the body, drawn the #697 way: `1em`
>   lines inside the real type elements, sized from the store's live draft. The Edit skeleton draws
>   the section rail and the first three sections, with their real titles. The questions skeleton
>   draws the real head, the palette (unless intake is locked) and a card for each question, up to
>   three. The plan skeleton draws the summary, the switch row and a card for each session, up to
>   three. An ongoing booking with no plan gets one hint line instead.
> - **`SubPageLink`** carries `f-client-nav`, because every one points at another of the same
>   listing's Edit pages.

> **The Wallet's in-place navigation (feature components, Decision #708).** These live in
> `apps/web/features/wallet/` and are not roster entries; §D.13 describes the behaviour.
>
> - **`WalletBody`** (component) is the frame all four `/wallet` pages render in. It holds the
>   persistent `WalletHeroHost`, then `.wlt-frame` (no box: `display: contents`) with the persistent
>   `WalletSwap` island and the `wallet-body` Fresh Partial. It keys the body's islands by a
>   per-request stamp (`walletStamp`; the sync island takes it with a suffix), so a swap always
>   remounts them (#51).
> - **`WalletHeroHost`** (island, outside the partial) draws `WalletHero`, so the hero and its aurora
>   are never remounted by a swap. On `pj:wallet-nav-start` it turns to the destination's banner
>   (the full balance hero on the overview, the compact banner elsewhere). It reads the figures the
>   arriving body publishes (`walletOverviewLive`, `walletSwitcherLive`, `walletDisplayLive`,
>   `walletFlowLive`) and opens the body's dialogs through `openWalletDialog`. Over the failure body
>   it draws nothing, because that body carries its own `h1`.
> - **`WalletSwap`** (island, outside the partial) owns the swap on the shared engine
>   (`startPartialSwap`). Its owner rule is `walletSwapOwns` (`core/wallet-nav.ts`): one of the four
>   pages, with the same `?w=` and `?currency=`. Its `hold` is any open wallet dialog. It adds a polite
>   "Loading …" line and the sheet's skeleton, gives `#wlt-title` as the focus target, and keeps a
>   dialog from opening while a swap runs. Its events go through `partialNavChannel("wallet")`.
> - **`WalletNavSync`** (island, inside the partial) is a hidden marker. On mount it announces the
>   page that arrived, its label and its cash-flow window on `pj:wallet-nav`.
> - **`WalletSheetSkeleton`** is a `SkeletonRegion` shaped like the sheet, drawn the #697 way: `1em`
>   lines inside the real type elements. It repeats what the lane moves into the sheet below 767px,
>   then draws the page: the overview's allocation, cash-flow tile, Upcoming & pending and Recent
>   transactions; the ledger's head, tools and rows; the analytics board (`AnalyticsBoardSkeleton`,
>   whose cash-flow tile is `CashFlowSkeleton`); or the invoices (`InvoicesSkeleton`, billed or not
>   from the overview). `InvoicesSkeleton` also stands in for the invoices panel's own first read.
> - **`WalletPageNav`** (the lane's rows and the phone's strip), the collapsed lane's rail group and
>   the overview's "View all" and "Analytics" links carry `f-client-nav`, because each points at
>   another page of the same wallet.

> **Home's in-place navigation (feature components, Decision #709).** These live in
> `apps/web/features/home/` and are not roster entries; §D.14 describes the behaviour.
>
> - **`HomeBody`** (component) is the frame all three tabs render in: `.home-frame` (no box:
>   `display: contents`) with the persistent `HomeSwap` island and the `home-body` Fresh Partial,
>   which holds the tab's view. It keys every island in the body by a per-request stamp
>   (`homeStamp`), passed down through `HomeStampContext` so the views' deep islands (charts,
>   `MoneyView`, `ScrollRail`, the readiness strips) take it too and a swap always remounts them
>   (#51). The band and `HomeDockTabs` sit outside it and stay mounted.
> - **`HomeSwap`** (island, outside the partial) owns the swap on the shared engine
>   (`startPartialSwap`). Its owner rule is `homeTabOf` (`core/home-nav.ts`): one of the three tab
>   addresses. It adds a polite "Loading …" line and the tab's skeleton, gives the arriving body's
>   first `h2` as the focus target, and sends its events through `partialNavChannel("home")`.
> - **`HomeNavSync`** (island, inside the partial) is a hidden marker. On mount it announces the tab
>   that arrived and its label on `pj:home-nav`.
> - **`HomeDockTabs`** (island, outside the partial) wraps its `DockTabs` in `.home-tabnav` (no box,
>   so the bar stays sticky to `.home`), which carries `f-client-nav` because every tab is Home. The
>   active tab moves to the destination on `pj:home-nav-start` and settles on `pj:home-nav`.
> - **`HomeTabSkeleton`** is a `SkeletonRegion` shaped like the tab, drawn the #697 way: `1em` lines
>   inside the real type elements, a tile, card or strip lifting the shimmer pair one step. A region's
>   title is drawn as text where every viewer of that side gets the region; a region a read may leave
>   out (the basket, a buyer's setup strip) is not drawn. Overview: a seller's readiness strip, Needs
>   you, Active work's two rows, a seller's pipeline, the next 48 hours. Activity: the stream tile
>   (filters, a day, its events) and Full records. Analytics: the stat row (captions for a seller), the
>   cash-flow chart's head, legend and plot, and a seller's reach and aside tiles.

> **Skeletons for three client reads (feature components, Decision #704 (D)).** Each replaces a
> loading text that showed after first paint. Each is a `SkeletonRegion` of `shimmer` `Skeleton`s
> built from the real region's own elements and classes, with `1em` lines inside the real type
> elements (#697 (E)). Each shows only after 180 ms of an unanswered read, with no content on
> screen. Each host keeps a visually hidden `role="status"` mounted from its first render, which
> speaks only while the placeholder is up. Each failure sentence is unchanged.
>
> - **`TimelineSkeleton`** (`apps/web/features/projects/components/`, rules in `timeline.css`) is
>   the Gantt's own frame: a `.gantt` region with the rail's `.gantt__lanehead` (its real
>   "Stages" ⁄ "Tickets" heading), four `.gantt-lane` rows (dot, label, sub-line, count), the
>   `.gantt-head` strip's two rows of cells, and one bar per lattice row in `.gantt__viewport`.
>   `ProjectTimeline` draws it while its client read runs, which happens only after a failed
>   server read. It uses the board's gate, `useSkeletonGate` (Decision #710).
> - **`ConversationContextSkeleton`** (`apps/web/features/messaging/components/`, rules in
>   `conversation-context.css`) is the drawer's own column: the counterpart (a 48px disc, name and
>   handle lines), the request section (heading beside the real `.ui-tag` box, filled with the
>   shimmer, plus the project, terms and sent lines), and a scope section of three body lines.
>   Docked on the panel's `--surface-1`, the shimmer pair lifts one step (#697 (F)).
>   `ConversationContextPanel` draws it while "Try again" re-reads after a failed server read.
> - **`ContactListSkeleton`** (`apps/web/features/messaging/components/`, rules in
>   `contact-picker.css`) is five `.msg-picker__row`s (a 34px disc, name and handle, the reason
>   line, recency on alternate rows). The suggestions view adds a tier heading line; a search
>   result is flat. The rows are inert `disabled` `<button>`s like the live ones, so they keep the
>   button's own line box. `ContactList` draws it in place of "Finding people…".
>
> Both messaging hosts gate through `useSkeletonGate`'s `pending` form (Decision #710).
> - **`SettingsListSkeleton`** (component, Decision #704 (D)) stands in for a list a section reads
>   after first paint: Billing's saved cards (`stg-cards`) and Workspaces' teams, businesses and
>   enterprises (`stg-ws`). It is the real list's `ul` and two of its rows, as the swap placeholder
>   draws two per card: a `1em` line inside the name and the meta, and a `--fld-h-sm` slot for the
>   row's action. It sits in a `SkeletonRegion` named for the list, and inside a page card it lifts
>   the shimmer pair one step. The section holds it back with the shared gate
>   (`useSkeletonGate`, 180 ms): until the gate opens, the rows keep their space unseen and the
>   status is empty, so a quick answer never flashes. A section that first renders while another
>   Settings placeholder is still on screen (the swap's page placeholder, the modal's blocks) opens
>   the gate at once (`settingsPlaceholderShowing`), so the shimmer carries on through the hand-off
>   (Decision #705). Each failure sentence stays as it was.
>
> **The project configuration's live preview, stage structures and contract (feature components,
> Decision #671).** Four parts of `/projects/[slug]/details` (`apps/web/features/projects/`).
> **`SetupLivePanel`** (island, `styles/setup-live-panel.css`) is the middle-nav frame's right panel
> on that one address (`projectPanelFor`, a #129 consumer), docked from 1280px and a right `Drawer`
> below it, both opened and closed by the header band's `psu-panel-toggle` (`aria-controls`,
> `aria-expanded`). Nothing in it is boxed: a caption and a small `SelectButton` (Client ·
> Freelancer) head it (the caption is dropped in the drawer, whose own header names it); the snapshot
> is the title (`--text-lg`), one middot meta line and the total in `MoneyView` (`exact`,
> `tabular-nums`); the stages are an ordered rail of `--space-6` numbered markers joined by one
> hairline connector, the markers of stages held before work starts filled `--primary` / `--on-primary`
> (the panel's one brand fill) and the rest `--surface-2`; the start line and the protection list sit
> under one hairline each. Protections are icon + bold name + sentence rows; the agreement row ends in
> an underlined `--primary-ink` "View terms" text button (press `scale`, removed under both motion
> channels). **`SetupStagePresets`** sits atop the Stages section: a money `NumberInput` for the total,
> then the three structures as hairline pill buttons (label + `--text-secondary` shares) and a
> `psu-add--sm` "Split total evenly"; one that cannot apply is `aria-disabled` under a `Tooltip` giving
> the reason, a press on it says the reason, and every outcome is said in one polite status line. After
> a structure is applied, `stageReshapeEpoch`
> remounts the stage name and price fields, whose `useControllable` seeds once. **`ContractSection`**
> (`components/setup/SetupContractSection.tsx`, the setup rail's "Contract" entry) is a lede, then
> two option cards in an auto-fit `16rem` grid, each a real `<input type="radio">` inside its own
> label (one native arrow-key group) drawn as `ui-radio` draws its ring and dot (`appearance: none`,
> `--outline` ring, `--primary` dot), so it follows the app's theme rather than the browser's scheme.
> The cards are controls and carry the section's only borders (`--surface-1`, hairline, `--radius-md`;
> the selected one `--primary`). The custom card opens a "Contract PDF" `Field`: the attachments
> `DropZone`, a file row (name, size, an underlined Preview link, a trash `Remove`; it wraps its
> controls under the name in a narrow column), "Choose a PDF" (the `AssetPicker` on documents, a
> non-PDF refused on pick) and Upload, then the unattached `Note` and the escrow `Note`. Additional
> terms open from a `psu-add--sm` into a `Textarea` (4,000) with a "Remove additional terms" text
> button. **`ContractPreviewDialog`** (`styles/contract-terms.css`) is a `Dialog` at `40rem` titled
> with the agreement's label: unboxed parts, each an overline heading over body text or a `dl` of
> pairs (one column below 480px), the stages as a plain ordered list with `MoneyView` prices and their
> funding line as meta, and the governing documents as links with version and scope as middot meta.
> Every figure masks under screen sharing through `MoneyView`. Feature components, not `@projective/ui`
> roster entries: all four are this surface's own.

> **The Universal Invite modal (app composite, Decisions #318, #405).** `UniversalInviteModal`
> (`apps/web/features/invites/components/`) is the ONE invite surface for a project, a team and a
> business, laid out as an access list — props `targetType` (`project · team · business`) ·
> `targetId` · `targetName` · `availableRoles` (`{ id, name }`, custom roles included, rendered as
> plain labels) · `defaultRoleId` · `onClose` · `onSend`, plus each surface's `seats` · `refuse` ·
> `queueProblem` · `blocked` · `scope` · `link` (`InviteLinkControl`) · `people` (`AccessPerson[]`) ·
> `onRoleChange` · `onRemove`. A `Dialog` at `--overlay-w-md`: the header "Invite to {name}" with the
> seat picture as meta ("3 of 4 seats available", `tabular-nums`); then **`InviteBar`** — one row of
> the address field (a combobox for `@handles` and emails, the text deciding the kind through
> `parseInviteInput`, ranked contacts suggested as one types; it wears `InputText`'s own `ui-field`
> classes, so §A.7 drives its states and its invalid contour paints only after blur), the role
> `Select` and **Invite** (tier 3, the region's one fill), over a message slot that holds
> `--fld-hint-min-h` so an answer or a lock reason never moves the rows below; Invite sends the field
> as one batch at that role, and what was refused goes back into the field with the first reason.
> Then **`InviteLinkRow`** under one hairline — "Link access" and one sentence ("Anyone with the link
> can ask to join [as role]" / "Only people you invite can join"), Reset (tier 5) and a
> `ToggleSwitch` that turns the link on or off; and **`InviteAccessList`**, "People with access":
> `UserAvatar` at `--space-6`, name and `@handle` in the meta register, the role as a `Select` only
> where the surface's own rule lets the viewer change it (else read as text), and a tier-5 icon-only
> remove where it allows a removal — handed to the surface's own confirmation, which replaces the
> modal (§B.10.9). The footer is **Copy link** (tier 4, while the link is on) and **Done** (tier 5).
> No note, no footnote, nothing boxed. Opening, inviting and closing never navigate.
> `JoinRequestQueue` (`features/workspaces/components/`) renders Members › Requests.
>
> **The share surface (Decisions #145, #401, #405, #406).** `ShareHost` opens `ShareModalBody` as a
> `Popover` anchored to the Share button that asked (`ShareRequest.anchor`, `--overlay-w-sm`, no
> scrim) from `--bp-md` up, and as the `Dialog` from a menu row or on a phone. Signed in, it is
> headed **Send to…** and is Instagram's direct share, its one scroller the people: an
> `InputText size="sm"` search ("Search by name or @handle…", focused on open) over
> **`ShareContactGrid`** — four-column avatar cards in the server's relationship order
> (`useContactSearch`), each a `role="checkbox"` that a press toggles and never sends, one Tab stop
> with the arrows walking the cards; a chosen card is a solid `--surface-2` with a `--primary` check
> badge and never changes size, and a chosen person a new search leaves out is pinned ahead of the
> results. The grid is as tall as its rows, up to `min(15rem, 40vh)`, then scrolls. An anchored
> surface opens on the side of its button with more room and keeps it (`sideOf`, read once per
> request), because the positioner re-picks a side whenever a panel outgrows its room; that room
> (`--share-room`) caps the surface, and the grid gives way inside it — to the send footer too —
> rather than the panel crossing its button. Below them `ShareLinkBar`: the URL read-only with Copy inline (an icon-only tier-4 neutral
> circle whose glyph turns into a check for 1.6 s; "Link copied" in a status line that holds its
> height and clears after 2.2 s), then the destinations as a `ScrollRail` of 2.75rem circular,
> icon-only brand buttons. While anyone is chosen, **`ShareSendBar`** slides in at the foot under
> one hairline (`--ease-standard`, none under reduced motion): **Send a link** · **Send a copy** for
> a stored file (`SelectButton size="sm"`, its explanation behind a "?"), an optional note
> (`InputText size="sm"`, "Add a note…") and **Send to {n}** — tier 3, the surface's one fill — one
> direct message per person (`useShareSend`, at most `SHARE_SEND_MAX` = 10). Everyone reached closes
> the surface with a toast from the host; a refusal keeps who is left chosen, with the reason. A
> guest's surface, "Share this {noun}", is the link bar alone.
>
> **File link cards (Decision #401).** `FileLinkCard` (`features/links/components/`, `.file-linkcard`)
> is a file shared as a link, drawn the way a messenger unfurls one: a 3.5rem picture (an image's `sm`
> rendition, else the `FileTypeIcon` tile, and the tile again if the picture fails), the name, a meta
> line ("PDF · 2.4 MB") and the address in the footer, all `--text-sm`/`--text-xs`, ellipsised. The
> whole card is one anchor to the inspector (a full border is allowed: it is interactive), on solid
> `--surface-1`, hovering to `--surface-3` with the strong hairline (a step past the `--surface-2`
> bubble it sits in), pressing by `scale()` only. A
> chat bubble draws its link shares as these cards above its copies' tiles (`.msg-media--links`), and
> a pasted `/inspect/…` or `/share/…` link earns the same card in the link-preview row. The composer
> tray's cards a sender may link carry a 1.1rem round switch in the start corner (`link` glyph,
> `aria-pressed`, a `--primary` fill and a 2px `--primary` outline on the card while it is a link).
> Its name is `--fw-semibold` since Decision #682, matching its sibling for every other link, the
> message link card (`.msg-linkcard`, same chassis, a 32px slot; §D.4 "Links in a bubble"), and
> `LinkSafetyDetails` (`.link-safety`), the message menu's Safety details view.

> **Field validation statuses — two-tier creation gate.** Beyond the generic `invalid`/`success`/
> `warning` `FieldStatus`es, `fields` (and `editor`) expose the platform's "quick to onboard, slow
> to set up" gate as two explicit severities: **`required` (RED)** — needed _now_ to create the base
> record (e.g. a Project Name; drives the danger ramp + `aria-invalid`), and **`gate` (AMBER)** —
> optional to draft but needed to _publish_ to Explore / open for hiring (e.g. Description, Budget,
> Stage details; drives the warning ramp, soft-informative so NOT `aria-invalid`). Both carry a
> faint tonal fill so an unmet gate reads at a glance in a dense form.

> **The field contract — one state language, one geometry (§A.7 `--fld-*`).** Every control in
> `fields` resolves its size, surface and state from a single token layer on `:root`, and every
> state declares the same four channels: **border · surface · ink · ring**, plus a **mark**.
> Consequences a reviewer can check:
>
> - **Geometry is shared, not coincidental.** A Select and an InputText at the same size are
>   pixel-identical — 32/40/48px tall, 8/12/16px inline padding, 6/8/12px radius, 13/15/17px type.
>   Controls that cannot compose `.ui-field` (Checkbox, Slider, Rating, ZoomSlider…) keep their own
>   SHAPE but read the same state channels, so `disabled`/`readonly`/`invalid`/`gate`/`loading`
>   reach all of them rather than only the input family.
> - **One focus treatment.** `:focus-visible` (or `:has(:focus-visible)` on a composite), drawn with
>   `--focus-ring-shadow` on every control including the custom ones — or left to the base rule, which
>   draws the same ring as an `outline`. Never bare `:focus`, which fires on a mouse click.
>   `--focus-ring-shadow-inset` is the only permitted variant, and only where an outset ring
>   would be clipped by a segmented group's own overflow.
> - **One disabled value.** `--fld-disabled-mix` fades INK and BORDER, never the box, and never with
>   `pointer-events: none` — that silently cancels the `not-allowed` cursor it is paired with. It
>   measures 4.5:1 or better; a state you cannot read is not a state.
> - **Status never rides on hue.** Each validation state paints `--field-mark` and the control
>   renders it into a `.ui-field__mark` slot that is zero-width at rest (§A.5).
> - **A hit target floor.** `.ui-hit` grows any part smaller than `--fld-hit` (24px, WCAG 2.2 AA
>   2.5.8) via a transparent pseudo-element, so density survives the floor instead of trading
>   against it.
> - **Panels are one object.** Every dropdown shares option-row height, padding, type, panel
>   max-height, min-width, radius, border and surface — and renders through `BodyPortal` with a
>   managed z-index, because a `position: fixed` layer that stays in the tree is re-based by the
>   glass chrome (measured: 324px off).

> **Which labelling model.** `FormControl` is the default for every form field — it is the only one
> that wires `for` + `aria-describedby` + required + error together, and it reserves the hint row's
> height so an appearing error cannot shove the form down. **One scoped exception:** the checkout's
> Details step (`/checkout/details`, its own `DetailsField` row) renders the note only when it has
> text, because the reserved band under every control was the largest reason a one-sitting form
> scrolled at 900px — owner direction, Decision #153; everywhere else the reservation stands.
> `IconField` adds an affordance glyph
> inside an already-labelled control. `InputGroup` joins two controls that form ONE value
> (amount+currency). `IftaLabel` suits dense data-entry tables where a stacked label costs a row.
> `FloatLabel` suits marketing/auth surfaces only. Its `over` variant floats the label ABOVE the
> control's box and so collides with the previous field's described-by text — never in a form
> carrying hints or validation. Its `in` variant is the exception that makes the auth forms
> possible: the label stays INSIDE the box (the control grows to the same two-line
> `--fld-*infield*` geometry `IftaLabel` uses, so the value sits beneath the floated label), nothing
> leaves the control, and it composes with `FormControl` — pass `FormControl` no `label`, wrap the
> control in `FloatLabel variant="in"` with the threaded `id`, and the `for` association is the
> float label's while the hint/error wiring stays `FormControl`'s. Do not mix models within one
> form. A form that marks any field `required` renders `FieldLegend` once near its submit.

> **Hints sit behind a "?" (merge gate, owner directive, Decision #305).** On every form page and
> every form modal, a field's or section's explanation is a `HintPopover` "?" beside its label or
> heading, never a paragraph under the control. The text stays in the DOM, visually hidden, under the
> id the control's `aria-describedby` names, so it is still announced. `FormControl` does this by
> default; a form with its own field markup uses the same pair (the catalogue Edit's `FieldHead` /
> `ToggleHint`, the projects setup `Field`). **What stays a visible line** (`hintMode="inline"`,
> `note`): a live counter; a warning (personal data in a field); a reason a control is locked,
> disabled or empty ("part of Business Pro", "You have no other GBP wallet"); an instruction the value
> must match (type CONFIRM); a computed figure ("Buyers see £50 – £200 a ticket"); a status or a
> refusal (`role="status"`); and an empty state. Errors always replace the row.

**Implementation status:** `layout` is built and consumed by the app — Box, Container, Grid, Row,
Column, Stack, AspectRatio, Divider, Separator (`packages/ui/layout/`, zero-JS server components;
token-only BEM; `--space-*`/`--container-*`/`--font-*` tokens added to `styles/index.css`).

`navigation` ships the **nested shell layout engine** (Part D): AppShell (Red) → MiddleNav (Blue) →
PageCanvas (Green) with the ShellFrame exposed-corner curvature (top-left always; bottom-left when a
parent track remains), persona/device gates (guest/mobile hide the sidebar and switch the top bar to
a `--glass-blur` glass header). `MiddleNav` is a three-row frame carrying optional route-filled
**`header`** (`.ui-middle-nav__header`, sticky at `--shell-topbar-h`, token
`--shell-midnav-header-h`) and **`footer`** (`.ui-middle-nav__footer`, sticky at `bottom: 0`) bands
flush against the lane; each collapses to zero when unset (see §D.4, Decisions #29/#31). Plus
ShellTopBar, ShellSidebar, NavItem, Link, the `MiddleNavSplitter` and `MobileMenu` islands, and the
`useSplitter`/`useFlushBottom`/`useMediaQuery` hooks (`packages/ui/navigation/`, wired into the
app's group layouts). Shell tokens (`--radius-container-lg`, `--glass-blur`, `--shell-*`) added to
`styles/index.css`. The **wayfinding atoms** now ship alongside the shell (`navigation/islands/` +
`components/`): Menu, Menubar, MegaMenu, TieredMenu, PanelMenu, SlideMenu, ContextMenu (cascading
submenus over the shared `MenuItem` model + `navigation/core/menu.ts` helpers), ActionMenu (the
portalled kebab menu app surfaces adopt instead of a hand-built `Popover` + `role="menu"`; its
open-path, key-resolution and hover-aim logic is the pure, unit-tested `navigation/core/menu-tree.ts`),
Breadcrumb, Steps,
TabMenu, TabView (+TabPanel), and Paginator (alias Pagination) — full WAI-ARIA menu/tab/menubar
keyboard models, `useFloating`/`useDismiss` anchoring, and reduced-motion ink-bar transitions.

**Shell overhaul (Part D four-profile matrix).** `NavItem` drops the native `title` (the collapsed
rail wraps items in the real `Tooltip`, `placement="right"`) and gains a `dot` update-indicator
(pulsing dot, no count; state folded into `aria-label`). The interactive rail is an **app island**
(`apps/web/features/shell/islands/ShellSidebar.island.tsx`) composing the package `ShellSidebar`
frame

- `NavItem` + `Tooltip` + nested disclosures — it owns the cached collapse preference (via the app's
  `storage-keys.ts`, pre-painted through `:root[data-sidebar]`) and the Projects/Dashboard sub-link
  disclosures. New shell tokens: `--radius-2xl/-3xl`, fluid `--radius-container-lg/-xl`,
  `--hairline`, `--shell-nav-block`. `MiddleNavSplitter` no longer hardcodes its persistence key —
  the app wrapper passes `LocalKeys.MIDDLE_LANE_WIDTH` so the package stays portable.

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
close path of the `/view` booking dialogs worked). All type-check, lint, and `deno fmt` clean.

**A control overrides the field on two classes, never on load order (Decision #692).** A production
build ships `field.css` as a shared CSS chunk that loads AFTER a control's own sheet; development
serves them in import order, the other way round. So a one-class rule that changes a property
`.ui-field` or `.ui-field__input` also sets (the one-row `block-size`, `gap`, `padding-inline`,
`display`, `align-items`, the input's `flex`) wins in development and silently loses in production.
Every such override is written on the two-class element, `.ui-field.ui-<control>` or
`.ui-field__input.ui-<control>__input`, and only for the contested properties, so a consumer's own
two-class override of anything else still wins. Textarea, MultiSelect, TagCombobox, Chips,
AutoComplete, NumberStepper and `InputText block` follow it. Select, TreeSelect and CascadeSelect
contest nothing, since their roots only repeat the field's own values.

> **Roster rename (same-change, per §8 rule):** the original placeholder names were realigned to the
> PrimeNG vocabulary the product brief targets — `TextInput → InputText`, `Switch → ToggleSwitch`,
> `Toggle → ToggleButton`, `Autocomplete → AutoComplete`, and `RadioGroup` now ships alongside a
> single `RadioButton`. PrimeNG-familiar aliases are exported where our canonical name differs
> (`Dropdown → Select`, `InputSwitch → ToggleSwitch`). `Combobox` is covered by
> `Select`/`AutoComplete`; `FileUpload` now ships. **`TimePicker` now ships too, as `TimeTumbler`**
> — the earlier note folded it into `DatePicker`'s `showTime`, which was three native `<select>`s and
> therefore neither token-driven nor touch-usable; `DatePicker.showTime` stays for callers that want a
> compact clock under a calendar, and `DateTimePicker` is the composed control to reach for otherwise.
> `ButtonGroup`, `InputOTP`, `Dropzone` (covered by `FileUpload`'s drag zone), and `Form` remain
> scaffolded for a later pass.

The remaining four taxonomies — **`display`, `feedback`, `overlay`, `utils`** — are now built to
PrimeNG feature-parity, all type-check / lint / `deno fmt` clean:

- **`display`** — the performance-first collections (**DataTable** with typed cell formatters,
  single / multiple selection with Shift ranges and Ctrl/Cmd toggles, 3-state single or multi-column
  sort, per-column filters, resize / reorder / show-hide columns persisted per surface (a resize
  handle moves only its own edge: behind a `fill` column the columns after the handle pay for the
  change, nearest first, so nothing before it shifts), priority
  hiding on a narrow container, row actions on a kebab and right-click, and fixed or measured row
  virtualization with infinite scroll (Decision #224); TreeTable; Tree with checkboxes/drag-drop/filter/context-menu; DataView
  list⇄grid; VirtualScroller; Scroller; **VirtualGrid** — a windowed, infinite-scroll GRID of
  stretch-to-fill or `fit="exact"` cells (Decision #223: an exact cell is the zoom width itself, so
  cards scale continuously; cells are keyed by item and placed by `transform`, so a column-count
  change glides each card FLIP-style on `--dur-medium`/`--ease-standard`, skipped under reduced
  motion, while the item at the top of the view stays anchored) built as a "1D-by-row window" over `useVirtualScroll` (measures its own
  inline width → derives columns → virtualizes ROWS; `rowHeight` may be a function of the computed
  cell width for a square/aspect grid; the File Explorer's card grid) all window rows through the
  package-level `hooks/useVirtualScroll` (fixed **or** measured sizes; **own-container OR window
  scroll**; infinite `onReachEnd`; and — additively, for bottom-up feeds like the channel chat —
  `startAtEnd`/`scrollToEnd` to open at the bottom, `onReachStart` to load older at the head, and
  stable `getItemKey` measurement keys so a head-prepend never corrupts the offset table). Plus
  OrgChart, Timeline, GMap (dumb embed wrapper — no keys), Carousel, Galleria, Image
  (zoom/rotate/fullscreen), **AudioVisualizer** — a token-driven voice/audio player (play/pause ·
  seekable rounded-bar waveform · elapsed clock · optional speed cycle) with a dual
  real-`<audio>`/simulated transport and a two-tone `--wave-played`/`--wave-rest` waveform a
  consumer can re-tint (the projects chat memo + attachment/review previews consume it),
  **VideoPlayer** — the one video surface: a `compact` corner pair (Play ⁄ Pause · Mute ⁄ Unmute)
  for a tile, or the `full` transport (play · mute + expanding volume · clock · seekable scrubber ·
  speed) for a hero or a canvas, revealed on hover ⁄ keyboard focus ⁄ tap over the picture and
  mirroring the `<video>` element's own events so a host may drive playback through `videoRef`
  (the profile hero's carousel, the Selected-work tile and the entity canvas's video preview consume
  it; its pure rules — reveal, slider arithmetic, the clock — are `core/video.ts` and unit-pinned),
  **ProgressiveImage** — the frame every card thumbnail and avatar photo renders through: the
  picture on top, its BlurHash beneath (average colour from the hash's DC term at SSR, so the first
  byte is already the right tone; the full 32px decode painted once by the page's watcher into a
  `--pimg-hash` custom property), and a fallback slot — a muted `image` glyph, or an avatar's own
  initials — shown only on an `error` frame with no hash. State is an attribute the watcher writes
  from `complete`/`naturalWidth` and the document-level `load`/`error` CAPTURE (those events do not
  bubble), so no image carries a listener, a re-sourced image reports again for free, and nothing
  ever rewrites a `src` — the one way a reload loop could start. Motion is `opacity` only, and a
  frame that was already complete when observed never fades. Its placeholder shape is the metadata
  SSOT's `ImagePlaceholder` (`{blurhash, color?}`), which the package mirrors structurally — and the
  content atoms (Card, Avatar/AvatarGroup, Badge/OverlayBadge, RatingStars — a zero-JS read-only
  star meter (a `compact` prop renders a single primary star + score for dense card bylines, in
  place of the full five-star meter), the display counterpart to the interactive `fields` Rating —
  Chip, Tag, List/ListItem, Accordion). **`Card` defaults to `filled`, not `elevated`** — the
  default was the most RESTRICTED variant, so every future consumer would have inherited a resting
  shadow it never asked for. Elevation means the surface is genuinely above its neighbours (it
  overlaps content, drags, or is lifted out of flow); `raised` is a hover/drag/focus response and
  never a resting state. All four card variants and every feature card family read the §A.3 card
  rhythm tokens; none declares its own padding, radius or media ratio.

  **`PaymentCard` — the saved-card instrument, and where its honesty line falls.** A CR80 / ISO-7810
  ID-1 face (a real **1.586:1**, not a rounded 1.6) with a genuine 3D flip (`preserve-3d` +
  `rotateY(180deg)` + `backface-visibility: hidden`), a drawn EMV chip and contactless mark, a
  magnetic stripe and a hatched signature panel. It does **not** supersede the app's wallet
  `PaymentCard`, which renders a `PaymentMethodView` that genuinely has no expiry and no holder name
  and is right to print neither; this one renders a **saved card**, where Stripe returns `brand`,
  `last4`, `exp_month`, `exp_year` and a billing name, and printing what is stored is reporting
  rather than fabrication. The line falls in exactly one place and is structural, not stylistic: the
  PAN zone is three (two on Amex, which prints 4-6-5) **`aria-hidden` mask groups** plus the REAL
  `last4`, and the reverse's security-code box is a `•••` **ornament** — `aria-hidden`, never an
  `<input>`, never a value, with no reveal affordance in the markup or the BEM inventory, and the
  back face's accessible name states outright that no code is held. Every field **degrades to
  absence**: a null `expMonth`/`expYear` renders no expiry block rather than `--/--`, a null
  `cardholderName` renders nothing, a null `last4` renders no PAN.

  Three mechanics are worth knowing before touching it. **The flip control lives OUTSIDE the
  flipper**, because a face goes `aria-hidden` + `inert` the moment it turns away and a control on
  one would leave the accessibility tree exactly when it is needed (it is also what stops a Tab
  landing on an off-screen face). **The picker cell is a sibling component, not a prop** —
  `PaymentCardOption` renders `role="radio"` + `aria-checked` around a `decorative` (fully
  `aria-hidden`) face, because a nested `<button>` inside a `role="radio"` button is invalid HTML
  and the separation makes that combination unreachable rather than merely discouraged; the consumer
  owns the `role="radiogroup"` wrapper and the roving `tabIndex`, and passes a refusal reason as
  `describedBy`. **Geometry is fluid in `cqi`, never viewport-driven**: the root is its own
  `inline-size` container, and padding, radius (`clamp(--radius-lg, 3.8cqi, --radius-xl)`, the real
  3.18 mm-on-85.6 mm corner), chip, contactless mark and every type size scale with the card from a
  240px picker to a 420px hero; one step below 190px turns it into a thumbnail (holder, expiry,
  scope, hint and wave drop; one mask group stays). A consumer sets only `--pc-max` — never the
  ratio or the radius (Decision #432). Art is passed in as token expressions (`resolveCardArt()`
  from `@projective/types/finance`) and applied through
  `--pc-gradient`/`--pc-chip`/`--pc-sheen`/`--pc-fg`; `paymentCardArt()` in `display/core` is a
  byte-identical mirror pinned by a parity test, so the package stays importable with no SSOT.
  There is no network logo artwork anywhere in it — a network is named by its wordmark (`VISA`,
  `MASTERCARD`, `AMEX`), because there is no asset origin under the CSP and reproducing a trademark
  is a licensing claim a design system must not make for its consumers. Both non-colour states
  carry a glyph and a word as well as a tone (default: tick + "Default"; expired: warning mark +
  "Expired" + a grayscale face + a darkening veil + a hatch), and the holographic foil holds full
  opacity under reduced motion because its PRESENCE encodes "spends an entity's money" — only its
  drift stops.

  **The tactile face (Decision #432).** Every face is a deep three-stop ramp in its network's accent
  (`--primary` · `--secondary` · `--tertiary`, or a graphite `--scrim`/`--on-scrim` plate for an
  unknown network), built with relative colour — `oklch(from var(--accent) L min(c, 0.13) h)` — so
  the token keeps its hue and chroma while OKLCH lightness is pinned at ≤ 0.46. That makes the
  instrument identical in light and dark mode (as a physical card is), and lets every face print in
  `--on-scrim` ink at ≥ 4.5:1 in both; the `--on-primary`/`--primary` pair (3.57:1 in dark) is never
  ink. Over the ramp sit a 4–6% arch guilloché (`--pc-pattern`, two families of concentric arcs
  rising from below the bottom edge), a resting diagonal sheen that drifts on fine-pointer hover, and
  a specular bevel (`--pc-bevel`: a top highlight and a 12% inner edge) over `--elevation-medium`. The
  EMV chip is a brushed metal plate at **1.32:1** with 1px non-scaling contact traces, on one axis
  with the contactless arcs. A browser without relative colour falls back to a solid
  `--primary`/`--scrim` mix that clears the same floor. **High contrast** drops the pattern, sheen,
  foil and glare, darkens the face under a `--scrim` layer and prints every label at full ink;
  **both** motion channels (`prefers-reduced-motion` and `data-motion="reduced"`) remove the 3D
  rotation outright — the faces swap by `visibility` — and stop the sheen and foil drift. Selection
  in `PaymentCardOption` is a 2px `--primary` outline on the face itself (so it follows the fluid
  radius) plus the drawn tick; a disabled option grays the face rather than fading its opacity, which
  would wash white ink out over a light page.

  **`variant="wallet"` — the platform's balance plate.** The same object, printing no number at all:
  the `PROJECTIVE` wordmark (`art.networkLabel`) and the account's scope (`scopeLabel`, the
  `walletScopeNoun()` vocabulary `/wallet` already uses — "Personal wallet", "Team vault", "Business
  vault", "Enterprise vault") on the top row, the chip, then the holder and the ISO currency on the
  bottom row. An entity's wallet carries the foil. It has no reverse and is never flippable: a back
  face with a stripe and a security box would claim a physical card the wallet is not. `PROJECTIVE`
  is never printed on a saved card — the platform did not issue it. Every figure (the PAN, `last4`,
  the expiry, the currency) is `direction: ltr; unicode-bidi: isolate` in tabular digits; the holder
  name is `unicode-bidi: plaintext`, so an Arabic or Hebrew name keeps its own direction and its
  ellipsis lands at the right end.
- **`feedback`** — Message/Messages/Alert/Banner, InlineNotice (the unboxed edge-of-region status
  line with one underlined text action — the foot of a stalled list), Ribbon (the viewport-pinned
  bottom status strip for a session-wide fact, reserving `--ribbon-inset` for the pinned chrome
  beneath it while open), Toast (+`useToast`), the Dialog family (Dialog/DynamicDialog +
  `useDialog`/ConfirmDialog/ConfirmPopup), Drawer (alias Sidebar, bottom-sheet under `--bp-md`;
  header `actions` at the start, icon-only `tools` before Close at its `--overlay-action-size` and
  muted ink, and `initialFocusRef` focused itself — Decision #182),
  Tooltip, Popover (alias OverlayPanel), the top-edge navigation progress line (TopNavigationProgress + the shared `topLoader`, §D.11), and
  the progress/placeholder set (ProgressBar/Spinner/Ring,
  Spinner/Loader, Skeleton).
- **`overlay`** — Portal (in-tree fixed-layer, no `preact/compat`), BodyPortal (a real
  `document.body` DOM portal — still no `preact/compat`, built on Preact core `render` — for
  anchored micro-popups that must escape a transformed ancestor's re-based `position: fixed`; used
  by Tooltip, HoverCard, and ConfirmPopup), Backdrop, `useAppModal` (the app-modal assembly,
  §B.10.1; it replaced the generic controlled Overlay, removed with zero consumers), HoverCard,
  **DraggablePopover** (a non-modal draggable + resizable floating window — Pointer-Events drag with
  viewport clamping, keyboard move, eight resize grips [four edges + four corners, named logically
  `block-start` … `end-end` and sitting just OUTSIDE the frame so they never cover content or the
  body's scrollbar, which is why the panel does not clip with `overflow` and the header/body round
  their own corners; the opposite edge stays anchored so the box never inverts, held to the panel's
  computed `min-*`/`max-*` and the viewport; a start-edge grip also moves the origin and fires
  `onPositionChange` beside `onSizeChange`; the bottom inline-end corner is the one keyboard grip],
  a `--primary` resize cue [one `.ui-resize-cue` element — the resize kit's, `editor/styles/resize.css`,
  shared with every resizable editor (Decision #333) — masked to a 2px ring inside the hairline: the
  target edge or corner solid, its adjacent corners or edges fading to transparent over
  `max(--resize-radius, --space-3)`, held for the whole drag; mirrored with `scaleX(-1)` under
  `:dir(rtl)` like a directional glyph, §A.6],
  `aria-modal="false"`, no backdrop so the page stays interactive; renders through BodyPortal),
  **MoneyFlowPopover** (below), and the `usePresence` enter/exit helper.
- **`utils`** — CommandPalette, Kbd, ScrollArea, ScrollTop, EmptyState, BlockUI, Inplace, Terminal,
  Captcha (dumb mount point), and the directives FocusTrap, Defer, AnimateOnScroll, Ripple.

**`overlay/MoneyFlowPopover` — an app-specific debugger inside a portable package.** The money-flow
debugger is a floating, glassmorphic developer window that shows the active scope, each bound
wallet's Available / Escrow-held / Pending / Projected-payout meter, controls to override a balance
and to drive a purchase → lock escrow → fast-track release → disburse simulation, a before/after
preview of the inspected seller wallet, and the ordered flow trace that simulation produced. It
**composes** `DraggablePopover` rather than forking it, so drag, resize, keyboard move/resize, the
`BodyPortal` mount, the bounded z-stack and `role="dialog"` + `aria-modal="false"` are inherited
unchanged and the page beneath stays fully interactive — which is the point of the tool.

Three decisions in it are contract, not preference:

1. **Portability is resolved by control, not by exception.** `packages/ui` may not reach for app
   code, `@projective/types` or an API route. So the component is **fully controlled and
   data-driven**: it declares its own structural shapes (`FlowWallet`, `FlowLeg`, `FlowScope`,
   `FlowBalances`, `FlowSimulateRequest`, `FlowSetBalanceRequest`), performs **no fetch and no money
   arithmetic**, and emits intent through `onSimulate` / `onSetBalance` / `onSelectWallet` /
   `onScopeChange` / `onResetTrace`. The app wires those to `/api/…` and the fat service does every
   calculation. Money arrives as a `FlowMoney` — the SERVER's pre-formatted `display` string plus
   the minor units, which are used **only** for rail geometry and to state a before/after
   _direction_, never to produce a figure.
2. **The meter never lies under a frozen clock.** Segment widths are set from the value
   (`flex-basis: var(--mf-seg)`, written by the island) and **no property that encodes a datum
   carries a transition** — the failure this rule exists to prevent has already shipped once, a
   meter that animated `flex-grow` with a `backwards` fill and drew every share at zero width in a
   backgrounded tab, on a surface about money. Motion is confined to `opacity`/`transform`. There is
   also **no minimum segment width**: a sliver renders as a sliver with an overhanging achromatic
   pip, because a floor draws a share that does not exist. The rail is `aria-hidden` and decorative;
   the legend carries every fact in four redundant channels — shape mark, label, server-rendered
   figure and printed proportion. **Projected payout is a marker, not a fourth slice**: it is a
   forecast, and summing a forecast into a 100% capital bar would state something untrue.
3. **Glass rides a `::before` underlay**, never the panel, so the window does not become the
   containing block for its own `position: fixed` descendants (§B.10 / the glass-blur fixed-overlay
   trap). Its body text uses `--on-surface` and `--on-surface-variant` only — the veil scale carries
   the variant tone at 4.5:1 by construction, and **secondary text does not go on glass**.

File-Explorer additions (root CLAUDE.md §8 Decision #32): **`fields/SortControl`** (a sort-property
dropdown + an asc/desc toggle inside ONE borderless compound block, signal-first so it can share the
sort signals with a table's clickable headers), **`fields/ZoomSlider`** (zoom-out lens · a muted segmented track with
a distinct centre transition marker · zoom-in lens, for a zoom-density rig; redesigned by Decision #223; the track is 7rem
at rest and shrinks with its container rather than overflowing it), the borderless
**`.ui-field--bare`** variant (no resting border/background; hover reveals a faint tint, focus a
soft ring — for dense enterprise toolbars), and **`layout/Splitter` `SplitterPanel.maxSize`** (a
hard per-pane maximum so a modal split enforces a fixed structural ratio). **Splitter collision
note:** the layout `Splitter` and the nav lane `MiddleNavSplitter` share the `.ui-splitter` block
name and the nav's globally-loaded `splitter.css` sets
`.ui-splitter { inline-size: var(--shell-lane-w) }`; the layout splitter's root box rules are
therefore scoped to its `--horizontal`/`--vertical` modifiers (higher specificity; the lane never
carries them) so the two never corrupt each other — do NOT move those declarations back onto the
bare `.ui-splitter` selector.

Submissions additions (root CLAUDE.md §8 Decision #33): **`navigation/TreeNav`** — a wayfinding tree
explorer (a lighter sibling of `display/Tree`): borderless disclosure rows with **chevron**
open/close affordances (never triangles), an optional leading icon OR circular avatar per node, an
icon-only trailing status slot + a muted count, controllable selection + a controllable/internal
expanded-key set, `role="tree"`/`treeitem` with arrow/Home/End keys. A node may be `grouping` (a
heading that only folds), `expandable` (the chevron before `children` arrive; the host loads them from
`onToggle`) and carry `attrs` (`data-*` for a host addressing the row from outside); `rowActions` is a
row's menu on right-click, the ContextMenu key and Shift+F10 (Decision #394). The active row is a solid
`--surface-2` step with `--on-surface` ink at weight 600 — no leading indicator (§B.4.2, Decision
#330). Selecting a row scopes the host
workspace; a single-hairline vertical divider between the tree and the workspace is the host's
concern (§B.4). Also a backward-compatible **`Breadcrumb` extension**: a crumb may carry a
`MenuItem.command` for **client-driven** trails (an in-place tree navigator) — the crumb stays an
anchor (its `url` remains deep-linkable / new-tab-openable) but a plain left-click is intercepted
(`preventDefault` → `command`); crumbs without a `command` are byte-identical to before. Both
consume the review-modal's reuse of the existing `layout/Splitter` (hard min/max %), and inherit the
same **Splitter collision** discipline above unchanged (the feature does not touch `splitter.css` or
the nav splitter).

Kanban additions (root CLAUDE.md §8 Decision #35): two NEW sub-paths. **`@projective/ui/dnd`** — a
dependency-free, **Pointer-Events** drag-and-drop kit (NO native HTML5 `draggable`, NO external
library — root CLAUDE.md §3 · PRODUCT_SPEC §Libraries · SYSTEM_ARCHITECTURE §KanbanBoard). One
`DndContext` island owns the sensor engine (a pointer sensor with a movement-threshold so a click is
never a drag + capture-phase click-suppression, and a keyboard sensor: Space/Enter pick up · Arrows
move · Enter drops · Escape cancels) over a signal-first store;
`Draggable`/`Droppable`/`SortableContext` (alias `SortableContainer`) + the
`useDraggable`/`useDroppable`/`useSortable` hooks mark nodes; `DragOverlay` renders the elevated
ghost through `BodyPortal` (escapes the glass-blur `position: fixed` trap) at `--z-draggable`, above
any modal it is dragged in (#420); `useDndMonitor` lets a
consumer react to the drag lifecycle. Collision detectors (`pointerWithin` → `closestCenter`
fallback, and `nextInDirection` for the keyboard sensor) are pure. Signal-first, `--z-`/
`--elevation-high`/`--spring-*` token-only, reduced-motion collapses the ghost tilt, and it ships an
`aria-live` keyboard-DnD announcer. **`@projective/ui/kanban`** — a generic, **controlled**
`KanbanBoard` (+ `KanbanColumn`/`KanbanCard`) built on `dnd`: columns hold items; a card drags
across columns (and reorders within a `sortable` column), `reorderable` columns re-sequence, with
live drop indicators, WIP counts, sleek inner scrollbars and elevation-on-drag. **The whole card is
the handle** (Decision #94): it is the pointer drag surface AND the single tab stop — Space picks it
up for a keyboard drag (Arrows move · Enter drops · Escape cancels), Enter or a click ACTIVATES it
through `onItemActivate`, and `data-draggable` lets the sheet promise `cursor: grab` only where a drag
exists. There is no separate grip, and a consumer's `renderItem` content must stay non-interactive
(no nested `role="button"` root) or every card becomes two tab stops that both open it. It NEVER
mutates the model — it emits `KanbanItemMove`/`KanbanColumnMove` on drop, so
a consumer can commit immediately OR intercept a move behind a confirmation modal (the projects
board's stage-reorder / claimed-ticket / revision warnings). §B.4: columns are non-interactive
containers (tonal tint + a single hairline, no box); cards are interactive (surface + radius +
resting elevation). A card that needs a REAL control (the projects board's **Claim**) gets it through
`renderItemActions(item)`: `KanbanColumn` draws it in `.ui-kanban__card-actions`, a sibling of the
card inside the same `listitem` and outside its `role="button"` root, so the control is its own tab
stop, a press on it neither starts a drag nor activates the card, and its press feedback stays
`Button`'s own `scale()` (§3 gates 11–12). Return `null` for an item with none; the drag ghost never
carries it. A column that must refuse ONE item rather than all of them (`column.disabled` refuses
everything) answers `itemDropRefusal(item, column) → reason | null` (Decision #210 — the projects
board's column lock): while that item is dragged the refusing column takes `data-locked` (it steps
down to `--surface-2` instead of the drop tint, its cards recede, `cursor: not-allowed`), states the
reason in `.ui-kanban__col-lock` under its header, shows no drop indicator, and the live region
announces "{column} is locked. {reason}" in place of a position. The item's own column never refuses
it, and the consumer still re-checks on `onItemMove` (a keyboard drop, a stale board).

**The board viewport** (`useBoardViewport`, Decision #409) follows the calendar and Gantt gesture
vocabulary. A vertical wheel turn or a horizontal swipe moves `.ui-kanban__board` sideways **1:1**,
with no CSS `scroll-snap-type` and no per-tick smooth scroll, so a burst glides instead of stepping;
a vertical turn over a column whose body can scroll stays in that column, and Ctrl/Meta + wheel is the
browser's. **Ctrl/Meta + left-drag pans** the board 1:1 sideways and the column under the press
vertically: the press is taken in the capture phase before a card sees it (no card drag starts), a
pan that travelled swallows the click that follows, and `data-panning` draws `cursor: grabbing` with
selection off. **The middle button is the browser's own** (owner ruling, Decision #409): its native
autoscroll runs untouched, never a grab-pan. The board
**settles only after the reader lets go** — the wheel idle for `SNAP_IDLE_MS` (140ms), a pan, a
scrollbar drag, a card drag or a touch fling released — on `SPRING_STANDARD` (over-damped; both
reduced-motion channels land at once through `prefersJumpToFinal`), never while a card is dragged
and never off an edge the reader scrolled to. **The settle reads the direction of travel** (the
sign of the last `scrollLeft` change, physical, so a right-to-left board reads the same):
after leftward travel the leftmost column in view lands flush on the left content edge, after
rightward travel the rightmost column in view lands flush on the right content edge (inline padding
counted), and with no travel to read the board takes the nearest column start (`settleTarget`,
Decision #426). **A drag held near an edge scrolls the board**: within `EDGE_ZONE_PX` (80px, shrunk
to a quarter of a narrow board) of its left or right edge, at a speed rising linearly with depth to
`EDGE_MAX_SPEED` (1200px/s) at the edge and held past it (`edgeScrollVelocity`), on a frame loop
with sub-pixel carry; each step calls the context's `resample`, so the drop target follows the
columns passing under the still pointer, and no settle runs until the drag is released;
any new input stops a settle in flight, and so does any scroll it did not write itself (an
autoscroll, a key). **Right-click menus:** `renderItemMenu(item, surface)` and
`renderColumnMenu(column, surface)` hand the consumer the card's or column's own root, which it
passes to `ActionMenu`'s `surface` (§C.1 navigation, Decision #222) — so the menus are portalled out
of the column scroller, the ContextMenu key and Shift+F10 open them on a focused card, and a card's
menu takes the event first, so the column's yields (`defaultPrevented`) without any
`stopPropagation`. An empty column's `.ui-kanban__col-empty` fills its body and centres its content
in a column (`emptyColumn`); the projects board puts its drop hint and a tier-5 ghost **Create
ticket** (`--text-secondary` ink, §B.8.1) there for a viewer who may create in that column.

Calendar additions (root CLAUDE.md §8 Decision #37): one NEW sub-path **`@projective/ui/calendar`**
— a high-performance, generic, **controlled** Calendar & Schedule engine (Google-Calendar /
Monday.com inspired), portable + **zod-free** (a consumer maps its own domain data into the
presentational `CalendarEvent`/`CalendarAvailability` shapes and reacts to the selection/open
callbacks, so the ONE engine serves the project/channel calendar, `@handle` availability, and
session schedules). The `Calendar` island lays out a two-panel shell: a narrow left panel
(`MiniMonth` mini-map — each week is one row whose continuous `--tint` band lights the active week
and the hovered one, today is the single solid `--primary` mark, clicking jumps the main view —
over an `AvailabilityPanel` of working hours · timezone live clock · blackout dates) and a main
viewport (`CalendarHeader` view-switch + nav + search + a consumer-owned `actions` slot, over the
`MonthGrid`, the Week `TimeGrid`, or the infinite Day `DayTimeline`). Both panels are optional —
`hideSidePanel` and `hideHeader` let a host that has already given those duties a home of its own (a
surface built on the shell's region contract, Part D) mount the grid alone and drive it through the
tracked `view`/`focus` props, hearing back through `onViewChange`/`onFocusChange`. The header
previously carried a fixed row of external-calendar STATUS CHIPS painted from a hardcoded
five-provider list; they are gone, and the slot replaced them, because the package had no business
holding a connector vocabulary and the chips could not be pressed. An event's PROVENANCE is now
`CalendarEvent.sources` — every calendar an occurrence is on — drawn as a stack of overlapped
circular marks the consumer renders through `renderSource`, so the engine still carries no brand
artwork (§B.7 quarantines a brand mark out of the icon registry: it cannot be re-weighted or
recoloured without ceasing to be the mark). `useCalendarViewport` owns the time-grid engine:
**virtualized** hour cells, an initial scroll centred on the time-scale (now when today is in view,
else noon — symmetric room across both midnights via a ±3h overscroll pad), **Ctrl+wheel zoom** that
scales `--cal`-px-per-hour in place AND transitions Day↔Week↔Month across thresholds, middle-mouse /
Ctrl-drag 2D **panning** (handlers `preventDefault` so no native autoscroll/page-zoom), and a
return-to-present pill, plus an immediate scroll-signal `sync` after any programmatic scroll (so a
hidden/deferred `scroll` event never leaves a day-timeline virtualizing the wrong window). Every
navigation jump goes through `scrollToFocus`/`scrollToNow` rather than a hand-rolled `scrollTo`, and
their behaviour comes from `scrollBehaviorFor()`: on this surface the scroll offset is not
decoration but WHICH PERIOD the grid renders, so a smooth scroll — a frame-driven animation CSS
cannot neutralise — degrades to an instant jump under `prefers-reduced-motion` (the §B.5
jump-to-final rule, which a JS `scrollTo` has to honour itself) and in a hidden/background document,
where the animation clock is paused and the header would otherwise advance to a period the grid
never travelled to. The timed views replace the global native-styled scrollbar with
`OverlayScrollbar`/`useOverlayScrollbar` (`.cal-tg__scroll` opts out at class specificity, which
also closes the header/column misalignment the reserved native gutter caused): a self-hiding overlay
DEPTH gauge whose handle is longest at the shallow end and shrinks toward a 24px floor as you go
deeper, touching the leading end at the top of the range and the trailing end at the bottom —
because a proportional thumb on an effectively infinite axis is a hair that means nothing. The
handle's length FREEZES on pointer-down and stays frozen until the pointer has both released and
left it, so it never resizes under a stationary cursor. Position and length are written directly
from measurements and only `opacity`/`background-color` transition, because a frozen animation clock
(a hidden or background tab) must never be able to strand a value the reader is meant to trust.
Wheel and the container's middle-click/Ctrl-drag pan pass through the overlay unchanged. The live
current-time line is its own leaf (`NowIndicator`) reading the clock signal directly, and
`useNowTick` runs at a 60s cadence with everything upstream consuming a day-granular `computed`
instead — so a tick moves the indicator and nothing else (measured: 3 DOM mutations across the whole
calendar subtree for one tick, none of them in the event tree). **Both** timed views are genuinely
INFINITE, virtualized continuous timelines: the **Day** `DayTimeline` stacks days on a ~4-year
elapsed-time axis, and the **Week** `TimeGrid` stacks WEEKS — seven days are columns, so one week is
exactly 24 hours of vertical axis and scrolling past 24:00 flows into the next week's 00:00,
endlessly (~19 years each way). Only the blocks/days intersecting the viewport render, DST-correct
via zoned day arithmetic; inline period markers label each seam and the centred period is tracked
back to the header + mini-map. Both fall back to the FOCUSED period whenever the container is not a
bounded scroll viewport (SSR, or a host that does not cap the calendar's height), which is also the
condition the centering latch uses — a decades-long axis in an unbounded box would otherwise put
every block "in view". The **Month** `MonthGrid` is one CONTINUOUS column of weeks with no first or
last row (`core/month-window.ts`), as built (Decision #343, ruling C7 (b)): it scrolls vertically and
shows six weeks at a time, up to ten zoomed out, and every wheel notch, fling or arrow key glides on
the package spring and settles with a whole week at the top. There is no scroll container: the
position is a spring in ROWS written to the track's `--cal-month-pos`, rows are sized by container
units (`100cqb / weeks`) so the server paints the framed month exactly as it hydrates, and only the
rows in view are controls, with `OVERSCAN` (2) rows either side rendered as inert previews kept out of
the tab order. The month with the most days on screen is the FOCAL month: its days read normally,
the rest are muted, and it is reported through `onFocusChange` so the header's period follows the
scroll; Page Up / Page Down and the header's Prev/Next jump a whole month. Ctrl/Cmd + wheel changes
how many weeks are on screen, and past the closest zoom it hands the day under the cursor to the
Week view. Its per-cell chip cap is MEASURED against the cell rather than fixed, so hidden chips are
always announced by "+N more" instead of silently clipped. `packDayEvents` resolves overlap into
fractional side-by-side columns; the `calendarTime` matrix utils are **timezone-explicit** (`Intl`)
so SSR == the hydrated island (no drift).

**The timed views are CANVAS, at two depths** (`GridCanvas` + `useGridCanvas` + the pure `paintGrid`
and `paintScene`). Hour rules, day boundaries, day-column separators, working-hours bands and the
blacked-out-day hatch are decoration — every fact they carry is already spoken by the gutter's hour
labels, the column headers and the availability panel — and they used to cost an element apiece, so
the layer's node count tracked how much axis was on screen (measured on `/@handle/availability` at
1440×900: **52 nodes in Week and 105 in Day → 7**, and 7 at every zoom, scroll depth and column
count).

The **Day** `DayTimeline` stops there and stays HYBRID: its event cards remain HTML over the
lattice, so its hour LABELS stay in the DOM gutter too — at that depth there is no parallel layer to
carry them, and canvas text has no find-in-page, no selection and no text cursor. The **Week**
`TimeGrid` goes the whole way: `.cal-tg__viewport` holds one `aria-hidden` `<canvas>` and nothing
else, and the hour scale, day columns, every event card, the current-time rule, the drag preview,
the period markers, the depth gauge and the return-to-present pill are all pixels from one ordered
pass. **That is only shippable because of what sits BESIDE the viewport**, which is the merge gate
rather than a nicety: a parallel accessible layer of real focusable controls carrying the same names
and the same handlers — one per card, plus Return-to-now, plus a keyboard create — a `role="region"`
that owns Arrow/Page/Home/End scrolling, a `reveal` that replaces `scrollIntoView` and holds a
focused card's block in the layout window so paging cannot unmount it, and an `aria-live` line
naming the visible range, quantised to the hour so it speaks once per hour crossed rather than once
per pixel. Those controls are visually hidden and so can show no focus ring of their own; the canvas
paints one for each — around the focused card, around the pill, and around the whole viewport for
the region — **two-tone**, halo inside and ink outside, because a single tone cannot clear 3:1
against both an accent-tinted card fill and the grid behind it, and a canvas ring cannot be
corrected later by a cascade.

Three consequences are designed for rather than discovered. A canvas cannot read a CSS custom
property, so every colour, width, radius, alpha, box and glyph weight is still AUTHORED in
`calendar.css` against `var(--*)` — on a hidden swatch subtree whose resolved `getComputedStyle`
values the hook reads back, which is what lets `color-mix()`, the generated Material palette and the
a11y token overlays reach a canvas at all. The palette is re-resolved whenever the theme attributes
or inline tokens move on the probe's ancestor CHAIN (not the root alone — a portable consumer may
theme a `.ds-scope` subtree), the swatches opting OUT of the global crossfade so a read is always
the final value rather than the one a frozen animation clock happens to be passing through; and
because canvas type is now real type, the open-dyslexic overlay travels in FULL — family, tracking,
word spacing and leading, since `styles/index.css` calls all four documented reading aids rather
than a preference. And the draw is synchronous in a layout effect with **no `requestAnimationFrame`
anywhere in the path** (verified with rAF stubbed dead in a hidden tab: a scroll still repainted to
the exact new offset), because a grid whose lines needed a frame would simply be blank in a
background tab. The canvas itself is `aria-hidden`, takes no pointer, scales its backing store by
`devicePixelRatio` (verified: 1568×1361 for a 784×680.5 box at 2×, hairlines landing on whole device
pixels), observes its box with a `ResizeObserver` rather than a window listener, and mirrors under
`dir="rtl"` by a single negated horizontal scale so the column order matches the CSS grid's own RTL
flow. Because the Week viewport has no scroll container for the browser to pan, it declares
`touch-action: pinch-zoom` and owns the one-finger drag itself — a finger SCROLLS and a tap
activates — while pinch stays with the browser so page zoom survives (WCAG 1.4.4).

§Part 1.4 privacy masking: external-integration +
general-availability blocks render ONLY Available / Busy / Tentative (never a real title); public
group sessions may show an attendee counter. §B.4: grid lines/cells/panels separate by spacing +
tonal surface + single hairlines; the interactive event blocks + day cells + controls carry the
surface/accent/border + focus ring.

Cross-cutting behaviour lives in a new **package-level `packages/ui/hooks/`** (`useFloating`,
`useEdgeDetection` [alias `usePopoverPosition`], `useDismiss`, `useFocusTrap`, `useOverlayStack`
[z-index stacking + ref-counted scroll lock], `useVirtualScroll`, `useIntersectionObserver`,
`useMediaQuery`, `useRipple`, + re-exports of the value/id/list-nav hooks). Additive tokens added to
`styles/index.css`: the `--z-*` overlay-stacking scale, `--bp-*` breakpoints, and the over-damped
`--spring-*` curves. Shared collection/menu/overlay vocabulary (`MenuItem`, `TreeNode`,
`TableColumn`, `SortState`, `Placement`, `Edge`, …) lives in the package `types/mod.ts`. `MenuItem`
(re-exported from `@projective/ui/navigation`) carries seven optional ActionMenu fields: `danger`
(destructive row in the `--danger` role), `hint` (one Meta-register `--text-secondary` line under the
label, e.g. "Pending invite"), `disabledReason` (why a `disabled` row is refused — the row stays
visible and keyboard-readable, the reason shows in a Tooltip), `locked` (the row stays live and
runs its command, and wears a lock glyph with its `disabledReason`: a gated action whose command
explains the gate), `glyph` (a domain glyph VNode in the icon slot), `ariaLabel` (the row's name
when its label alone misleads, e.g. a locked row's "…, unavailable") and `emptyLabel` (shown inside a
submenu whose `items` is empty, so the parent is never a dead row).

**Overlay portalling + the layered z-scale (2026-07-23).** Every anchored/modal overlay panel now
renders through the real `document.body` **`BodyPortal`** — `Popover`/`Tooltip`/`HoverCard`/
`Dialog`/`Drawer`/`ConfirmPopup`/`DraggablePopover`. A `position: fixed` panel that merely stays in
the tree is NOT safe inside the authenticated shell: the sticky middle-nav lane is a stacking
context that caps its subtree's paint order, and any glass ancestor's `backdrop-filter` re-bases
`fixed` onto that ancestor's box — so a menu opened from the lane was clipped away. Portalling to
the body escapes all three (stacking context, `overflow: clip`, and the transform/filter re-base).
The `--z-*` scale in `styles/index.css` encodes a **strict class hierarchy** — page content
`--z-base` < nav lane `--z-raised` < sticky bands `--z-sticky` < site header `--z-nav` < navigation progress `--z-progress` (900) < popovers
`--z-popover`/`--z-overlay` (1100) < modals/drawers `--z-modal` (1300) < draggable windows
`--z-draggable` (1500) < toasts < tooltips. `useOverlayStack(layer)` allocates each mounted overlay
a live index from its class base, stepping above any overlay already open, so an
independently-opened modal always outranks an independent popover AND a dropdown opened _inside_ a
modal still stacks above it. The lane itself carries `z-index: var(--z-raised)` so its sticky bands
can never paint over its own content.

**The overlay family contract (2026-07-31).** A consistency audit found the family had drifted into
twelve panels with five radii, two seam tokens, six scrim recipes and seven ad-hoc dialog widths.
Geometry is now named once in `styles/index.css` and consumed everywhere: `--overlay-radius-sm`
(anchored/system tier — Popover, Tooltip, ConfirmPopup, Toast, Message, Alert, HoverCard) and
`--overlay-radius-lg` (workspace tier — Dialog, Drawer sheet, DraggablePopover, the app modals);
`--overlay-w-sm/md/lg/xl/full` and `--overlay-h-md/lg`, **each carrying a viewport term** so a panel
can never exceed the window; `--overlay-action-size` as the single close/action hit target (the four
shipped sizes included a 24px one that failed WCAG 2.5.8); and `--drawer-w`/`--drawer-h`, which the
Drawer now actually consumes. Seams are `--hairline` throughout — the package layer had used opaque
`--border-subtle` for the same job the app layer did with `--hairline`. **The scrim is one recipe:**
`--scrim` (the darkest neutral in BOTH themes) at a per-theme `--scrim-tint`, plus `--on-scrim` for
anything drawn on top of it, blurred by the single `--scrim-blur`. `Backdrop` no longer takes a
`blur` prop — how hard the page dims is a property of "a modal is open", not of the caller.

**Modal focus + dismissal contract.** `useFocusTrap` binds Tab to `document` (a container-scoped
listener stops firing the moment focus escapes, silently un-trapping the overlay), keeps a stack so
nested traps do not fight, resolves an `initialFocusRef` that points at a non-focusable scope to its
first tabbable (`ConfirmDialog` uses this to open on the REJECT button rather than the header ×),
and marks every sibling of the trapped subtree `inert` + `aria-hidden`. `useDismiss` routes Escape
through the LIFO `escape-stack`, so only the most recently opened overlay ever receives it;
`enabled` (pass `useOverlayStack().isTop`) further silences it while a non-dismissing layer such as
`BlockUI` sits above. `Portal`'s click-through default is `:where(.ui-portal) > *` (zero
specificity) so a component's own full-viewport positioner (`.ui-dialog`) stays `pointer-events:
none` whatever order the sheets load in — at equal specificity a later `portal.css` re-enabled it
and the positioner swallowed every Dialog backdrop click. `useOverlayStack` derives its ceiling from live claims
and pushes `isTop` to every open overlay (skipping `passive` claims — a persistent window raises the
ceiling but never owns Escape; `raise()` re-claims the top for a window touched to the front), so the class hierarchy cannot drift upward across a
session, and it compensates the scrollbar with `padding-inline-end` so `dir="rtl"` is not shifted.
`useFocusTrap`'s `returnFocusRef` (passed through by `Drawer`) redirects the restore on close to a
caller-chosen element, read at close: a sheet whose choice moved the reader elsewhere (the
editorial table of contents) hands focus to the destination once the trap has let go, instead of
to its trigger and then racing a timer to move it on.

**App-side frames on the modal stack (§B.10.9, Decision #162(E)/(E2)).** No `@projective/ui` export
was added for them; each is a feature module composed on `createModalStack` + `useFrameState`.
`AttachmentPreviewModal` takes `frame?: { stack, uid }`; `FileFrame` (`features/projects/components/`)
draws it as a frame of any stack and `TicketFileFrame` binds it to `ticketStack`.
**`AssetPicker`** (`features/files/islands/`) takes `frame?: PickerFrameRef` (always open; dismissal
pops the frame unless `onClose` is given), `title?: string` (header and dialog label for a
controlled or framed picker, before the open request's own title), `max?: number` (how many assets a
multi picker hands back, before the request's `max`), `confirmLabel?: string` (the attach action's
label, default "Attach Selected") and `returnFocusRef?: RefObject<HTMLElement | null>` (where focus
goes as the picker closes, read then, for a host whose pick replaces the control that opened it;
Decision #693); `TicketPickerFrame`
(`features/projects/components/ticket/`, `{ uid }`) binds it to `ticketStack` and hands the picks to
the ticket beneath. `features/files/core/picker-frame.ts` exports `PickerFrameRef`,
`PICKER_HANDOFF_KEY`, `handOffPicks` and `takePicks`; `features/projects/core/file-frame.ts` exports
`FILE_FRAME_TRIGGER` (a file id or a control token) and `takeFileTrigger`; `useFileTiles` takes
`locateTrigger?: (trigger) => HTMLElement | null` for a token that is not a file, and
`useFileTriggerFocus` is the one focus-return consumer. `TicketView` takes `saving?: boolean`, and
`TicketAttachmentsTab` takes `uid` and `saving?`. `PreSubmitModal` takes `onOpenLibrary?: () => void`
(replacing `onAddFromLibrary`; the control renders only when it is given) and `frame?: TileFrame`, and
exports `PRESUBMIT_LIBRARY_TRIGGER`.

**The `/files` hub chrome (`features/files/`, Decision #311).** `FilesFooterRig` is drawn like
`ListingActionRig`: the density `ViewZoomRig` and a read-only note at the start, the upload report in
the centre (Decision #399, below); at the end New folder · Attach link · Connect drive · Export list as tier-4 neutral outlined
circles (`Button rounded iconOnly size="sm"`, `.ui-hit`, an `aria-label` and a portal `Tooltip`
each), then **Upload**, the rig's one filled action (icon and text, last). No overflow menu: under a
28rem container the Upload label folds into its Tooltip, the button becomes a circle and the zoom's
lenses drop, the track doing what they do. New folder and Attach link are anchored `Popover`s
(`--overlay-w-sm`, `label` = the action, opened through the `trigger` render-prop on the rig's own
circle via `triggerRef`), each a `FormControl` form whose one fill is its commit — Create folder
tier 2 `structural`, Attach link tier 3 — submitted by Enter and dismissed by Escape or an outside
press. A menu row that opens one (the canvas menu's New Folder and Attach Link, a lane row's New
Folder) opens it where its row was pressed — `recentPress()` (`core/press-point.ts`, fed by
`usePressTracking`) hands the point to `askNewFolder` / `askAttachLink`, and the form anchors to a
zero-size `PointAnchor` portalled there (`.fh-point`, as `ActionMenu`'s own point is), `bottom-start`,
clamped to the viewport; a keyboard activation has no fresh press and keeps the rig's anchor — the
circle, or while the rig withholds it a zero-size `.fh-rig__anchor` at its end (Decisions #404, #407). The remaining dialogs use `Button`
(Cancel `text`, the commit filled). Connect drive opens Settings → Integrations on its Cloud storage
block (`openSettings("integrations", "storage")`, Decision #440); the hub has no connect dialog. `FilesHeaderBand` opens every popover through the
`Popover` `trigger` render-prop, and ends with the Details toggle (Decision #399). The band carries no scope name or trail (Decision #362): "where am
I" is the body's `.fh-hub__crumbbar`. Search leads the row flush to the inline-start edge as a GHOST
`bare` `InputText` pill — no fill or hairline at rest, the field's own one-step wash on hover and
focus — bound to `files-state.query` (200ms debounce, Enter commits); it moves behind an icon popover
under a 34rem band, where the phone-only Browse switcher also folds to a `--fh-row` icon with its own
Tooltip and the controls close to `--space-1` (the sort value never wraps). A coarse pointer sizes
every band icon at 2.5rem. `FilesFilterPanel` (`components/`, `onCleared?`) holds three groups, each
under a heading row of title · `(n)` active count (`--primary-ink`, tabular) · a round ghost clear
`Button` (`rounded iconOnly variant="text"`, rendered only while the group is engaged; the row keeps
`--fh-row` either way) that resets that group alone: **Type** is a `MultiSelect` (twelve
`FileCategory` rows plus one "Other types" row standing for the rest; the trigger shows up to two
labels, then "n selected"), **Sharing** is pressed rows led by `VisibilityMark`, and **Where it
lives** is an icon-only toggle group of `--fh-toggle` (2.5rem; 2.75rem on a coarse pointer) round
ghost buttons — `aria-pressed`, `aria-label` plus a portal Tooltip each, the library drawn with the
`Logo` mark — pressed as a `--tint-strong` `--primary` wash with `--primary-ink` glyph, pressing on the
shared `--btn-press-scale-icon`. "Clear filters" still resets all three and closes the popover; the
band's trigger shows a dot, the count is in its name. The body (`FilesHub`, new `canUpload?: boolean`, default
`true`) renders `FilesEmptyState` (`components/`: `EmptyState` with a `folder` / `search` glyph —
"Upload files" filled when the folder takes uploads, "Clear filters" neutral outlined when narrowed,
no action at a mounted location) and is an OS file drop target through `useFileDrop`
(`hooks/use-file-drop.ts`: files-only, a depth counter, `none` drop effect where uploads are refused);
`FileDropOverlay` draws the dashed `--primary` highlight absolutely inside the hub, so it never
reaches the sidebar or the lane. On `/files` the hub insets itself `--space-5` / `--space-6`
(`--space-4` below `--bp-md`) as the canvas body's direct child.

**The hub's lane, menus and drag (Decision #394).** `FilesLane` is one `TreeNav`: Library, Projects and
Connected Drives are rows like the folders beneath them, and a ghost gear in the `LaneFooter` opens
Settings. Every item has `ItemMenu`'s kebab (`.fh-kebab`, revealed on hover and focus, always shown
where nothing hovers) and the same rows on right-click; a table row gets them from `rowActions`, a card
from `ItemMenu`, and the canvas has its own `ActionMenu` over `.fh-hub`. `FilesDragSurface` is the one
drag source: `data-fh-drag` marks a row or card as its own handle past `DRAG_DISTANCE` (6px), a touch
press never arms, `M` picks up from the keyboard, and `data-fh-drop` marks a target in any region, which
`data-drop-over` tints. `DataTable` passes marks through `rowAttrs`. `.fh-hub__crumbbar` ends with
ghost Back · Forward · Up (`Button rounded iconOnly variant="text"`) after the trail (Decision #400), and `FilesInspector` is the
frame's `selection` panel, a `Drawer` below 1280px. The Asset Picker keeps its grip.

**Folders and their colour (Decisions #395, #407).** `FolderMark` (`color?`, `folderId?`, `size?`; `.fh-foldermark`) is the one drawing of a folder: unframed on `AssetFolderCard`, in `SubmissionNodeList`'s `lead` slot and in tree rows. The front panel takes the colour and the back mixes it toward `--surface-1`, so one value reads as depth in every theme, and a folder with none is a neutral `--on-surface` mix. `FolderColorGrid` (`folderColorRow(target)` for a menu) is two rows of six `.fh-swatch` rounded squares, the last cell a `+`, as `menuitemradio`s with spoken names; a ring marks the selected one, because a mark on the swatch cannot hold on every colour. The `+` opens `FolderColorPopover` (Decision #407): a 15rem anchored `Popover` (`.fh-colorpop`) of `ColorPicker inline variant="wheel"` over a footer holding the folder, drawn in the wheel's colour, and **Use colour** — at the press from a folder's menu, on the `+` itself in New folder's `FolderColorField`, which now ends in the same `+` (No colour, ten swatches by `fieldPalette`, a custom pick in the last place, the `+`: the menu's twelve cells). While it is open on an existing folder, `folderColorPreview` makes every `FolderMark` given that `folderId` draw the wheel's colour live, on the card, the list row and the lane's tree row; only Use colour writes, and Escape or an outside press puts the folder back. A folder's colour reaches the page as `--fh-folder` through `styleVars`, the one colour here that is data and not a token.

**File previews (Decision #396).** A card's picture is `contain`, never `cover`: it shows whole on the frame's own tone, so a tall scan and a wide panorama stay recognisable. `AssetThumb` (`.fx-thumb`, `features/files/components/`) holds the family tile until a picture is ready, then draws the picture, a line-numbered snippet or a waveform, with the tile moved to a corner badge (`.fx-card__family`); a file with no preview keeps the tile, and so does one whose picture fails to load (Decision #401): `usePictureFallback` (`features/files/hooks/`) remembers a failed address for the page, so a remounted card draws its tile at once, and `FallbackPicture` is the same rule for a small picture in a list or tray (the `LinkCard` favicon, the picker tray, the details panel's preview). A connected drive's card draws the provider's picture through this origin (`/api/files/drive-thumbnail`). `InspectPanel`'s preview carries Download and Open preview in opposite corners. `FilePreview`'s `LinkPreview` stacks share image, favicon and host, title, description and "Open external link", and `Placeholder` is the large tile, "No preview available." and Download. The tile itself is §A.1a.

**The explorer's keyboard (Decision #398).** `useFileExplorerKeyboardShortcuts` (`features/files/hooks/`) is the `/files` canvas's desktop keyboard and its modified clicks; `core/files-keyboard.ts` holds its pure rules. One capture-phase `document` listener, scoped by `zoneOf`: a field or a modal keeps every key, the side tree keeps `TreeNav`'s, and `<body>` counts as the canvas, because focus falls there when a focused row unmounts. An item is found by `data-key`, on `.fh-cell` and on a `DataTable` row alike, so both views and both kinds answer the same keys. `activeFocusedIndex` and `selection` are separate questions: arrows walk, Space chooses. `selection` holds folder ids beside asset ids; ~~a plain click on a folder still opens it~~ (Decision #399: a plain click selects a folder and a double click opens it), `Ctrl`/`Cmd`+click and `Shift`+click select it, and `AssetFolderCard` takes `selected`. `SubmissionNodeList` gains `rowKey`, `rowState`, `selection` and `onSelectionChange`, and `FileTable` gains `rowState`. A cut dims `.fh-cell.is-cut` and `.ui-dt__row[data-state="cut"]` to 50%. `RenameField` (`.fh-rename`) is F2's `InputText`, laid over the item's name in the hub's coordinates, because the name belongs to shared cards and windowed rows. Every shortcut is in the registry (#371, category Files): arrows, Enter and Space are protected, the rest switchable.

**Selection, the details panel and the upload report (Decision #399).** In both views a plain click on a file or a folder selects it and a double click opens it: `AssetFolderCard` takes `onSelect?` (given, a mouse click picks the folder and `onDblClick` opens it; a touch tap and a `detail === 0` activation still open, so a phone still drills down; the Asset Picker passes none and keeps click-to-open), and `FileTable` / `SubmissionNodeList` take `openOn?: "click" | "dblclick"`, passed to `DataTable`'s `activateOn`. A press that starts and ends on empty canvas inside `.fh-hub` (not on `.fh-cell`, a `DataTable` row or head, the crumb bar or any control, and not travelling past `DRAG_DISTANCE`) clears the selection. The details panel opens only when asked: `FilesHeaderBand` ends with a ghost `.fh-headerband__icon--toggle` (`panel-right`, `aria-expanded`, `aria-controls="fh-details"` where it docks, `aria-keyshortcuts`) whose engaged state is a resting `--surface-3` pill in `--primary-ink`; its portal Tooltip reads "Toggle details panel (Ctrl+I)" (⌘I on Apple platforms, the chord dropped while the `files-details` shortcut is switched off). `core/details-panel.ts` holds two flags in the shell's arrangement: `detailsDocked` (from 1280px, remembered under `FILES_DETAILS_OPEN`, closed by default) and `detailsSheetOpen` (the drawer below, never remembered). `FilesInspector` drives `selectionPanelOpen` from them, not from the pick, and open with nothing to describe draws `.fh-inspect--empty`: a title (nothing picked, the folder's name, or "n items selected") and one `--text-secondary` sentence, with the panel's Close. `UploadProgress` (`components/`, `.fh-upw`) is the rig's centre while a batch runs, in place of the `QuotaRing`: one ghost button (mark · "Uploading 3 of 10…" · tabular "~45s remaining" meta · a 0.25rem determinate `ProgressBar` weighted by bytes, an opacity-only `--on-primary` sheen pulsing over the fill on `--dur-ambient`) that opens `UploadDrawer`, which no longer opens itself; a success holds 4s and fades (`--dur-slow`), a note, a failure or an unanswered duplicate prompt stays (the first two with a round dismiss), the mark toned `--success` / `--warning` / `--danger`. Its sentence and figures are `core/upload-progress.ts`, and the report's retired ids live in `upload-drawer-state.ts`. Under a 36rem rig the meta hides; under 28rem the sentence moves into the button's name and Tooltip. Press feedback on all three controls is `scale()`, removed under both reduced-motion channels with the pulse and the fade.

**The console drive wears the same chrome (Decision #315).** On `/teams/:h/files` and
`/businesses/:h/files` the console's header and footer slots mount `FilesHeaderBand` and
`FilesFooterRig`, with the workspace lane kept. `FilesHeaderBand` takes `routing?: FolderRouting`
(default `"path"`; the console passes `"query"`, so the trail, Browse and every crumb address the
folder through `?path=`). `FilesFooterRig` takes `connectDrive?: boolean` (default `true`; the drive
passes `false`, as a connection is the person's, never the entity's) and `lockedNote?: string | null`
(set, it withholds every write action as a read-only location does and is the rig's one note). The
rig mounts the drive's `UploadDrawer`, so the body mounts none. `FilesHub` takes
`readOnlyNote?: string | null` for its read-only strip. ~~`EntityFilesScreen` renders the body with
the entity's storage allowance (`QuotaMeter`, bounded by `--wsp-field`) in the head band.~~ The head
band is gone (Decision #317): the allowance is the footer rig's centre ring, and the body is drawn in
`FilesFrame` with the drive's folder tree on the left.

**One layout for every file surface (Decision #317).** `FilesFrame` (`features/files/components/`,
`styles/files-frame.css`, `.ffr`) is the body layout the team and business drive, the project ·
stage · conversation File Explorer and the Submissions explorer all draw: `aside?` (a directory tree,
in a sticky left panel `--ffr-aside-w` 15rem wide behind ONE `--hairline`, pinned below the host's
`--fx-chrome` and stopping above the footer band; absent, the listing takes the whole width — a
conversation passes none), `asideLabel?`, `trailing?` (a column after the listing, 17.5rem — the
Submissions explorer's Tasks panel) and the listing as `children`. Below 768px the panel stacks above
the listing, capped at 18rem with a block-end hairline. It uses the explorers' viewport query, never
a container query, because containment would re-base the fields' `position: fixed` panels.
`FolderTreePanel` (`components/`) is a drive's tree for that panel: `AssetTree` over `files-state`,
painted from `initialTree` / `initialPath` until the body seeds, the folder in view selected and its
ancestors opened, a selection pushing `?path=` and calling `commitFiles`; it resolves a path spelled
by folder id or name (`core/folder-tree.ts` `resolveTreePath`) and re-reads its tree once when an
unnarrowed listing shows child folders it lacks (`treeIsStale`); an empty drive reads "No folders
yet. New folder in the action bar adds one." under the root row. `QuotaRing` (`components/`,
`styles/quota-ring.css`, `.fh-qring`; `quota`, `ownerLabel?`) is a library's allowance as a quiet
pill button: a 20px `ProgressRing` (tone primary → warning → danger with the meter's band, its arc
never transitioned, its track the meter's `--tint-soft` tint) and a `tabular-nums` figure ("24%",
"<1%" for a sliver, never a "0%" that reads as empty); hover or focus is a portal `Tooltip`
("6 GB of 25 GB used · 24%"), a press opens the full `QuotaMeter` in a `Popover` titled
"{owner}'s storage"; unlimited draws no arc — the `box` glyph and the stored figure stand in; `null`
renders nothing. `upgradeHref?` adds a meta line under a BOUNDED meter, "Need more storage? Upgrade
plan" (`.fh-qring__upsell`, the link `--primary-ink`); only the host knows whose plan the allowance
resolves through, so the ring never guesses it — the asset picker's footer passes
`/settings/billing#plan`, the `/files` rig passes none (Decision #367). The words are `core/quota-ring.ts` `quotaRingView`. `FilesFooterRig` takes
`quota?: StorageQuota | null` and `quotaOwner?: string`: given `quota`, the ring stands truly centred
in `.fh-rig__centre` (painted from the prop until the body seeds, then the live `files-state.quota`;
its figure folds into the tooltip under a 36rem rig). Since Decision #399 the rig is ALWAYS three grid
tracks (`minmax(0, 1fr) auto minmax(max-content, 1fr)`; `data-centred` is gone), because the upload
report stands in the same centre on `/files`; an empty centre is a zero-width `auto` track.

**The console drive's mounts and the folder · one · many inspector (Decision #723).** A team's or
business's tree carries two read-only roots beside the library's `root` node: `nodeKind`
`"projects"` (Project files, one `"project"` child per project the entity delivers or commissions,
each `readOnly`) and `"shared"` (Shared with {entity}); `NodeMark` draws them with the `projects`
and `share` glyphs. `core/asset-model.ts` `splitMounts(tree)` parts them from the library, so
`rootChildren` never lifts them under the root row: `AssetTree` takes `mounts?` and draws them as
sibling roots after the library's own root row, each with its muted `tabular-nums` count, and
`FolderTreePanel` selects a mount path as it stands (`entityMountOf`, `@projective/types/files`)
rather than resolving it against the library. `FilesHeaderBand`'s Browse menu (the tree's stand-in
below 768px) lists them with the same glyphs. `segmentOf(folder)` (`asset-model.ts`) is the one
address rule: a library folder by name, a mounted one by its own id (`mnt-prj-…`).
`FilesInspector` picks its body from the selection. Nothing picked, or one folder, is
`FolderInspector` (`components/`; `name`, `mark` (a `FolderMark` with the folder's colour, or a
mount's `NodeMark`), `meta` (count · size as a `MetaLine`; a size is withheld while the listing
is paged or narrowed rather than undercounted), `access` (who may do what there, one
`--text-secondary` sentence), and the quick actions `onOpen?` (a picked folder only) · `onNewFolder?`
(opens the footer rig's anchored New folder `Popover` through `askNewFolder`) · `onCopyLink?`
(the folder's absolute address, `files-state.hrefOfPath`, confirmed by a toast)); an action the
place does not allow is not passed, so it does not render. One file is `InspectPanel`, whose title is
an `InlineEdit` (`onRename?`, withheld on a mount or an archived drive; a file the viewer does not
manage stays text), whose head opens the file "Open in inspector" at `/inspect/[slug]` (a link or a
drive file opens at its own address), and whose type · size · uploader · date now sit in one
`MetaLine` under the title (the `<dl>` keeps Where · Shared in · Privacy · Status · Link safety ·
Downloads · Content hash); its preview sits in `Obscure tier="blur"`. On a console drive the
uploader is a person (the listing's `sender`), where `/files` falls back to the source, and a mounted
file's Where is the mount's own trail (Project files / {project}). Several items are
`BatchInspector` (`components/`; count, combined size, then Download (`files-actions.downloadMany`:
the risk gate and the ledger per file, each saved as an attachment from the media proxy, so no tab
opens per file) · Move (an anchored `Popover` of the library's folders, `.fh-inspect__moves`,
indented by depth) · Delete (the footer rig's `ConfirmDialog`)); Move and Delete act on the rows the
viewer uploaded and say so when that is fewer than were picked, and on a read-only place, where
none of the three can act, the panel gives the place's own sentence (`readOnlyNote`) rather than
standing empty. A connected drive's file carries "Add to Library": where the library has a folder,
`AddToLibraryDialog` (`components/`, `.fh-addto`; `open` · `asset` · `targets` · `busy` ·
`onChoose`) lists its root then every folder, indented by depth like Move, focus on the root, one
press adding the file there; a press scales, removed under both reduced-motion channels (Decision
#568 (b)). A mount the viewer added, or any mount in a library they own or administer (`canUnmount`,
#568 ruling 2), carries "Remove from Library" in its menu and in
`InspectPanel` (`onUnmount?`, the panel's inline confirm), and the footer rig's `ConfirmDialog` then
says the file stays at its provider and only the reference goes (`core/removal-copy.ts`, #568 (c)).
The pure rules are
`core/folder-inspector.ts` (`placeKindOf`, `accessNoteOf`, `canAddFolderAt`,
`summariseSelection`, `placeStats`, `moveTargetsOf`, `addTargetsOf`, and `sizeLabelOf`, pinned to
the server's `fmtSize`), unit-tested. Screen sharing (§B.14): `AssetThumb` loads and draws no picture and no
code lines while the mode is on (the card keeps its tile), and `LinkCard`'s and `FileCard`'s
pictures are `ProgressiveImage obscure="ground"`, because a grid is a dense surface; `FileCard`
carries it everywhere it is drawn (project Files, attachment and submission tabs). `FolderTreePanel`'s
empty note names the library it is about once mounts sit beside it, and never shows on a mount.

**The explorers' header band and toolbar (`features/projects/`, Decision #317).** `ExplorerToolbar`
(`components/`; `noun: "files" | "submissions"`, `placement?: "band" | "body"`) is the explorers'
one toolbar — search (300ms debounce) · Attachment-Types `MultiSelect` · `SortControl` — over the
shared `core/explorer-state.ts` intent, committing through `commitExplorer` to the body that
registered with `registerExplorer`. It is drawn exactly once per route: `placement="band"` inside
`ExplorerHeaderBand` (`islands/`, `.fxh`; `title`, `noun` — an `h1` title at `--text-base` /
`--fw-semibold` then the toolbar as the band's trailing cluster; `.fx-toolbar--band` neither pins
nor paints a pill) on a project's own Files and Submissions routes, whose band no channel header
claims; `placement="body"` as the sticky glass `.fx-toolbar` above the grid where a channel's or a
conversation's header owns the band. Below 768px the band keeps the title whole (at most 40%) and
the search gives way down to its icon. `FileChannelTree` takes `hrefOf?` — on a channel's own Files
route every node is a LINK to its address (`aria-current="page"` on the channel), elsewhere a button
that scopes in place — and its "Channels" group header is the §A.4 section-header register.

**`SubmissionReviewModal` — the revision allotment (`features/projects/components/`, Decision #167).**
Two optional props: `revisions?` (the stage's `SubmissionRevisions` — `used`, `allowed`
(`null` = unlimited), `priceMinor`, `priceLabel` — as the host resolved it, the Dev Context
Switcher's `revisionAllotment` applied) and `onBuyRevision?` (same feedback payload as
`onRequestRevision`). The footer gains one meta line, `.subm-review__allotment` ("1 of 2 free
revisions used", `--text-secondary`, `tabular-nums`; absent when unlimited), beside the hint; the
footer wraps below `--bp-md`. Past the allotment the revision control reads **"Buy a revision ·
{price}"** and calls `onBuyRevision` (the host raises the round, then opens Buy Now for a
`paid_revision` line through a `BuyNowModal host="body"` it mounts — since Decision #199 through
`PaidRevisionPayDialog` first); with no price or no handler it
stays disabled and the hint says why (§3 gate 11). `revisionIsFree` (`@projective/types/projects`)
and `revisionAllowanceLabel` (`core/submission-model.ts`) are the one rule and the one sentence. The
freelancer's side is a `Message` (success, subtle) in the explorer: "Paid revision, funded, you can
start." Since Decision #213, **Accept & release payment** is the trigger of a `ConfirmPopup`
(`placement="top"`, "Accepting releases this ticket's escrow to the freelancer now. This cannot be
undone." · **Accept & release** / **Not yet**): acceptance moves money irreversibly (#194), so it is
never one click; dismissal is rejection, and `onAccept` fires only from the popup's accept.

**`PaidRevisionPayDialog` (`features/projects/components/`, Decision #199).** Opens once a paid
round is raised: `open`, `round` (`PaidRevisionRaised`), the route address (`projectId`, `stageId`,
`submissionId`) and `onClose` / `onFunded(message)` / `onAddToBasket`. Built on the shared `Dialog`
with the `subm-modal` classes (no CSS of its own). The note states the price and that it is held in
escrow until the revised work is approved. Footer: **Add to basket** (text) · **Pay by card**
(outlined) · **Pay from wallet** (tier 1, `severity="accent" rounded`, Decision #404), one in flight at a time and the dialog not dismissable
while one is. **Pay from wallet** is offered only when the quote's `walletCovers` is `true`: the
server's answer, judged in the charge's own currency (O·WP6, audit L-20). Otherwise **Pay by card**
is the only method and takes the tier-1 accent; with no quote read, or no flag on it, the wallet
is withheld (`fundingMethods`, `features/payments/core/funding-charge.ts`). The fund door still
refuses a wallet that does not cover the round. Card mounts `StripeElementPanel` ("Pay {price}") and polls `waitForLock`: `locked` →
`onFunded`; declined or lock-failed → back to the choice with the reason; slow → a status line saying
the round opens when the payment clears. On open it reads what the round charges
(`SettlementService.paidRevisionQuote`, Decision #436), and every button waits for that read. When
the round converts, the title and the card's submit name the exact charge in the payer's billing
currency, the note names what escrow holds (the round's own price), and `FundingConversion`
(`align="start"`) sits under the note. **Pay by card** is off when no card quote matched. A read that
fails leaves the round's own price, as before. `CreateSubmissionModal`'s tickets are now the page's `tickets` (the viewer's open tickets,
revision rounds marked) — the hash-generated `submissionTickets` is gone.

**`CreateStagePopover` (`features/projects/components/`, Decision #416).** The one surface that
appends a stage, replacing `CreateStageModal`: an anchored `Popover` (`--overlay-w-sm`, `label`
"Create stage", `.proj-stagepop`) holding a `FormControl` form submitted by Enter — **Stage name**
(focused on open through a scope `initialFocusRef`), **CREATE category (optional)** (a `Select` over
the six categories then "Not set", its "?" saying it labels the work and never changes $W_i$) and
**Baseline rate (optional)** (`MoneyInput` in the engagement's currency, withheld on a personal
project or an unknown currency) — then Cancel (tier 5) · **Create stage** (tier 2 `structural`,
loading while the write is out). Props: `open`, `projectId`, `currency`, `trigger?` (the trigger's own
native button through the render-prop: the board and timeline rigs), `anchor?` (`{ kind: "element" }`
for the lane's Discussion ＋ and the collapsed rail's ＋, which close it on a second press;
`{ kind: "point" }` for a board column menu's Add stage, standing where the row was pressed per #407,
the column's corner for a keyboard activation), `placement?`, `onCreated?`. It writes through
`BoardService.createStage`, whose announcement (`stage-events.ts` `lastCreatedStage`) every island
that draws stages splices in; a refusal stays inline (`role="alert"`) with the draft kept. Escape and
an outside press dismiss it.

**`AssignTicketDialog` (`features/projects/components/`, PROJECTS ST3, Decision #547).** The
client's "Assign to…" picker on a Manual stage's Ready ticket, opened from the board's ticket menu
(`ticketMenuModel`'s `canPin` · `assign`). A `Dialog` (Signal `visible`, `width="28rem"`, the overlay's
sheet below `--bp-md`) with a lede (body register, the ticket's title in `<strong>`, "Nothing is held
until then") and one row per live-seat holder (`BoardStageRef.pinnable`): each row is a `<button
class="pin-pick__row">`, the dialog's only bordered element because it is the control, carrying a
`UserAvatar`, the name (`--fw-medium`) and the load in the meta register (`tabular-nums`, "Holds W 1
of W 3 here"). A row whose load plus the ticket's would pass the stage cap is disabled and says so;
the global cap is the door's answer. A refusal renders as a `Message` under the rows; the footer is
one text Cancel. Press feedback `transform: scale(var(--btn-press-scale))`, removed under both
reduced-motion channels (`styles/pin-picker.css`). Its partners: `StageInspector`'s `routing` prop
(the **Routing** `SelectButton`, Open pull ⇄ Manual, in Stage overview → Operating settings, with a
meta hint; a stage on a planned mode reads its label and selects neither), and the board card's
action slot, which reads "Accept" for a ticket pinned to the viewer, "Assigned by the client" (meta
text, `.brd-pin`) to other freelancers, and "Waiting on {name}" to the client.

**`FairExitDialog` (`features/projects/components/`, Decision #198).** The reviewer's "End stage
(Fair Exit)" confirmation. `SubmissionActionBar` gains `onEndStage` and renders **End Stage (Fair
Exit)** — the `--danger` text button with a new `ExitGlyph`, its word dropped below 1100px like
Delete's (`aria-label` kept) — whenever a stage is in scope (`WorkflowActions.endStage`: a reviewer
on a stage channel or under a stage node; not tied to a unit, because ending early is for a stage
that never reached an acceptance). Built on `Dialog` (`alertdialog`, 34rem), not `ConfirmDialog`,
which closes on accept and cannot hold a disabled or loading confirm. Props: `open:
Signal<boolean>`, `projectId`, `stageId` (uuid or `stg-…`), `stageName`, `onExited(result,
message)`. It owns its read (`GET …/stages/:stageId/fair-exit` on open; a superseded answer is
dropped), its tier (`SelectButton` over 0 · 25 · 50 · 75 · 100 %, only the tiers at or above the
preview's `lowestFloor`, opening on the lowest offered; a sentence instead of a one-option switch when
only 100 % is left — PM-WP4a, Decision #602) and its write. Under the tier, `FairExitRaised` names
each ticket a higher floor holds up as one meta-register line (title · settles at N % · the floor's
reason, `tabular-nums`), and one sentence says the escrow waits out its contest window
(`contestHours`) before it settles. The figures are a
`dl` of three rows — paid to the freelancer · platform fee · refunded to the client — with
meta-register terms, `tabular-nums` values and the one hairline above the refund row; under them a
meta line (held amount · tickets that close · prepaid money returned whole · "this cannot be
undone"). Every amount arrives formatted by the server; the island does no money math
(`core/fair-exit-model.ts` only picks the chosen tier's quote and decides when the confirm may fire).
A settled stage, or one with nothing held, shows an info `Message` and a disabled confirm; a failed
read a danger `Message` with **Try again**; a refused exit stays in the dialog beside the confirm.
Initial focus lands on **Keep stage open**. On success the explorer states the server's notice in
its bar and re-reads the page. Styles: `styles/fair-exit.css`. Not a conversion-lane surface
(§3 gate 10 governs entity-view routes only).

**Ticket files and the linked-project file flows (`features/projects/components/`, Decision #679).**
`TicketAttachmentsTab` renders the ticket's real files (`TicketAttachment[]`, the hub's `AssetItem` plus
`sender` and `origin`) in the same `FileCard` grid and `FileTable` list as before. A device upload goes
through `useAttachmentUpload` and joins the card once it is an asset; a library pick joins as it is; the
list view's row menu (`FileTable` `rowActions`) offers **Remove from ticket** (`danger`) to the client
side. Progress, failures and the 50-file ceiling read as `.tkv-note` lines under the workspace; nothing
new is boxed. `ProjectCreateLinkSection` takes `files`, `carried`, `filesError?` and `onCarryChange`,
and under a linked ticket renders **Files to share**: a frameless `fieldset` (`.pjc__carry`) whose legend
sits in the link label's register with an inline meta count, one `Checkbox` per file (none ticked) with
its size as `tabular-nums` meta, unticked rows inert at the cap of 10, and the door's refusal under the
list (`.pjc__carry-error`, `--danger`). `SubmissionActionBar` takes `onCopyBack?`, `copyBusy?` and
`copyTarget?` and renders **Copy to ticket** (the `--soft` button with `TicketGlyph`; its accessible name
adds the ticket's title) for `WorkflowActions.copyBack`: a reviewer on an accepted unit of a project
spun off from a ticket. The explorer states the result as a success `Message` with one underlined
**Open the ticket** link (`.subm-copied__link`). Styles: `styles/project-create-modal.css`,
`styles/submission-actions.css`.

**`CancelProjectDialog` (`features/projects/components/`, Decisions #456, #467).** The one Cancel
confirmation for a client's brief and a bought service (it replaced `CancelServiceDialog`). Built on
`Dialog` (`alertdialog`, 36rem), like `FairExitDialog`. Props: `open: Signal<boolean>`, `projectId`,
`title`, `kind` (`project` · `service`, the preview's own answer wins), `onCancelled(result,
message)`. It owns its read (`GET /api/projects/:id/cancel` on open; a superseded answer is dropped),
one tier (`SelectButton` over 0 · 25 · 50 · 75 · 100 %, only those at or above that stage's
`lowestFloor`, opening on it) per stage holding claimed work, with its `FairExitRaised` lines and the
contest-window sentence (PM-WP4a), and its write.
The settlement is stated before the commit: "Back to your wallet now" when unclaimed money or a
reservation comes back, then per stage a `dl` of paid for the work delivered · platform fee · refunded
to you, every figure a `MoneyView` of the server's number, then a meta line (tickets that close ·
"this cannot be undone"). `core/project-cancel-model.ts` only picks quotes, words the kind and decides
when the confirm fires; it computes no money. **The commit is the tier-1 accent pill — "Settle and
cancel", `<Button severity="accent" rounded>` — only when cancelling moves money**
(`projectCancelMovesMoney`); an engagement holding nothing cancels through a plain `danger` confirm
("Cancel project" / "Cancel service"). A blocked engagement (`ended` · `dispute` · `sittings` ·
`settling`) shows an info `Message` and no commit; a failed read a danger `Message` with a tier-4
**Try again**; a refused cancel stays in the dialog. Initial focus lands on **Keep project** /
**Keep service**. Entry points: the lane kebab's **Cancel project** / **Cancel service**
(`SidebarHeader`); the feed card's menu (`ProjectCard`, whose actions rest visible under
`hover: none`); below `--bp-md`, where the shell renders no lane, the Overview header band's
**Cancel …** button (`ProjectOverviewHeader`, `data-project-cancel`, answered by the still-mounted
lane island) — moved, never shown beside the lane's; and an archive refused because money is held
(`settle_first`) opens it in the archive's place. Styles: `styles/project-cancel.css`. Not a
conversion-lane surface (§3 gate 10 governs entity-view routes only).

**The ticket-level Fair Exit (`features/projects/components/`, PM-WP4a, Decisions #594, #602).**
`ticket/TicketFairExitDialog` is the reviewer's **End this ticket** (the ticket view's kebab, the
`--danger` tone, last item; shown to the board's reviewer on an open ticket): a `Dialog`
(`alertdialog`) reusing the `fexit` classes, reading `GET …/tickets/:ticketId/fair-exit`, stating the
ticket's floor and its reason, offering only tiers at or above it, a plain sentence and no confirm for
a `blocked` reason, the confirm **End ticket** (`danger`) beside the ghost **Keep ticket open**, which
takes focus. `ticket/TicketFairExitLine` is the window's status block in the ticket's Finances tab,
for both sides: one lifecycle `Tag` (Open · Contested · Settled) and one meta line (settles at N % ·
what the freelancer is paid · when the window closes, `tabular-nums`); inside the window the payee gets
a text **Contest** that opens `FairExitContestDialog` (shaped like the dispute raise form: one required
`Textarea` of up to 4,000 characters, a filled primary **Contest the tier**), and a contested window
offers **View dispute**, the existing EX2 frame. `FairExitRaised` is the shared raised-ticket lines.
`hooks/useFairExitWindow` reads `GET …/contest`. The Dev Context Switcher's `fairExitFloor` and
`fairExitWindow` force the floor the dialogs offer and the window state the line shows. Styles:
`styles/ticket-fair-exit.css`.

**`CompleteProjectDialog` and `ReopenProjectDialog` (`features/projects/components/`, EX1, Decision
#546).** The client's Complete confirmation, built on `Dialog` (32rem), and the Reopen confirm, built
on `ConfirmDialog`. `CompleteProjectDialog` props: `open: Signal<boolean>`, `projectId`, `title`,
`kind`, `onCompleted(result, message)`; it reads `GET /api/projects/:id/complete` on open (a superseded
answer is dropped), states what completing does (it closes and opens the reviews; nothing is held, so
no money moves; reopen to extend), then a meta line of what closes (unfunded tickets · open stages ·
"its reviews open"). The commit **Complete project** / **Complete service** is the core workflow fill
(`Button`'s default), never the financial pill, because no money moves; the escape hatch **Not yet**
holds initial focus. A blocked engagement shows an info `Message` in the server's reason
(`core/project-complete-model.ts` words it) and no commit; a failed read a danger `Message` with a
tier-4 **Try again**. `ReopenProjectDialog` props: `visible`, `title`, `kind`, `onAccept`; accept
**Reopen project** / **Reopen service**, reject **Keep it completed**. Entry points: the lane kebab
(`SidebarHeader`'s **Complete …**, only when the detail read's `viewerCanComplete` is true, and
**Reopen …** on a completed engagement for its client side, `canReopenEngagement`); below
`--bp-md`, the Overview header band's buttons (`ProjectOverviewHeader`, `.pjd-head__moved`,
`data-project-complete` / `data-project-reopen`, answered by the still-mounted lane island) — moved,
never shown beside the lane's. Styles: `styles/project-complete.css`. Not a conversion-lane surface.

**`SittingRoomLink` (`features/projects/components/`, Decision #383, rulings R2 and R7).** A host's
way out when a paid sitting has no room: a sentence, a link to Settings, the warning that a link they
add cannot record attendance so the payout is held, then `InputText` (https only, checked by
`checkJoinLink`) and **Add link**. Mounts above `SessionDisputes`, and renders nothing unless
`workspace.roomWanted` names a sitting.

**`CallActionBar` + `CallProposePanel` (`features/calendar/components/`, Decision #343, ruling C3).**
The moves a discovery call offers this viewer, from `CalendarEvent.callMoves`, in the event modal's
gate slot. The server decides which moves exist, and every door judges them again.

**`SessionDisputes` + `DisputeCaseDialog` (`features/projects/components/`, Decision #212).** A
session engagement's no-show section and its case dialog. `SessionDisputes` mounts in
`ProjectSidebar` under the Normal or Group session panel (props: `workspace` — the viewer's
`SessionWorkspace` after the dev preview — and `onNotice(message, severity)`, the sidebar's toast).
It is static text and controls, not a card (§3 gate 6): a meta-register label ("No-show claims")
under one hairline, then **Report no-show** (`--danger` text `sm` button, with the sitting's title
and UTC time as meta text) for an attendee on `workspace.claimable` only — the provider never sees it,
because PRODUCT_SPEC lets only the client claim — and one row per live claim plus the latest ruling:
the lifecycle `Tag` (`subtle`, rounded; warning for open / awaiting response, info under review,
success released / refunded, secondary split — a lifecycle status, §3 gate 7), one sentence written
for the viewer's side, and a **View case** text button. Report opens a `Dialog` (`alertdialog`,
32rem; initial focus on the actions) that explains what happens to the money and how the claim is
decided, with an optional reason `Textarea` (480); a refusal stays beside the confirm. After a claim
or a statement the section re-reads the workspace (`SessionService.workspace`), so the list follows
the act (§3 gate 11). Renders nothing with nothing to report and no claim.
`DisputeCaseDialog` (`Dialog`, 36rem; props `open: Signal<boolean>`, `summary`, `workspace`,
`onChanged`) is the status panel and the Evidence Vault: the `Tag` and sentence, a `dl` of facts
(session · payment at stake · response due · paid to the provider / refunded to the attendee, every
amount server-formatted, `tabular-nums`), `DisputeRoomLog` (time in the room as one meta line, then
the room's frozen join and leave list, the same evidence the operator's `DisputeRulingDialog` shows,
Decision #383 (b)), the ruling's reasons, then the
statements (who · when · text, evidence files as links to `/api/media/proxy/:id`) and, while the
case is live, the response form: `Textarea` (4,000) + `FileUpload` (advanced queue, `sm`, a secondary
outlined **Attach evidence** in its header, `customUpload` → `uploadForProject` into the viewer's own
library) + **Send response** / **File statement**; **Send to an auditor now** in the footer when the
case is awaiting a response. A previewed case (the `disputeState` dev axis) is built client-side by
`devDisputeCase` and never fetched. Model: `core/dispute-view.ts` (labels, tones, sentences, UTC
times, the dev preview). Styles: `styles/session-disputes.css` (`sess-dispute*`, `dispute-dlg*`).

**The ticket dispute (PROJECTS EX2, Decisions #548, #549): `DisputeCaseDialog` generalised,
`TicketDisputeFrame`, `TicketDisputeLine`, the card's Disputed `Tag`.** `DisputeCaseDialog` also takes
`disputeId` (a case by id) and `raise` (`{ticketId, stageId, ticketTitle, window}`, with no case named:
the form that raises one); `summary` and `workspace` are a session's. On a ticket case it names the sides
"The client" and "The freelancer" (by which side raised it), its facts add the ticket · stage and read
"Clearing earnings at stake" for money already released, and every new figure is a `MoneyView`. The
raise form is one lede saying what happens to the money, one meta line on the 48 hours and the offer, an
`InputText` (what is disputed, 200), the account `Textarea`, the same evidence `FileUpload`, and
**Raise dispute** (tier 1); after it the same dialog reads the new case — one dialog, never two. An
**Offers** section lists each offer as text (who · share · when · accepted or replaced, then each side's
`MoneyView`, `tabular-nums`, and its note), with **Accept and settle** (filled — the region's one
decision) on the standing offer the other side made; below it, while the viewer may offer, a `Slider`
(0–100 %, step 5) previews both sides' amounts through `disputeOfferSplit` (the TS mirror of the
settlement's arithmetic, from the case's `escrowAmounts` and `feeBp`), an optional note `Textarea`
(1,000) and **Send offer** (secondary outlined). `TicketDisputeFrame` is the board's `dispute` frame on
the ticket chain (`pushTicketDispute`, `core/ticket-view.ts`): it replaces the ticket as the one modal
(§B.10.9), keeps `?tkv=`, and goes back to the ticket on close. `TicketDisputeLine` sits in the ticket
view's Finances tab under the funding line: meta text (`--text-secondary`) and one text `sm` button,
**Raise a dispute** or **View dispute**, shown only where `finance.ticket_dispute_state` offers one —
never a box (§3 gate 6). A board card with a live case wears a **Disputed** `Tag` (`danger`, `subtle`,
rounded — a lifecycle status, derived from the dispute row, §3 gate 7). The `ticketDispute` dev axis
(Auto · None · Raisable) previews the line. Styles: `styles/ticket-view.css` (`tkv-dispute*`),
`styles/session-disputes.css` (`dispute-dlg__split`, `dispute-dlg__offer`).
**The Evidence Vault (PROJECTS EX3).** On a ticket case with a vault, an **Evidence Vault** section
(before the ruling) is one `MetaLine` (`xs`: sealed or copying files · frozen when · `SHA-256` and the
hash's first 12 characters, `tabular-nums`, the full hash as its `title`) and one text link, **Download
the case summary (PDF)** (`/api/finance/disputes/:id/summary.pdf`), never a box (§3 gates 6, 7). The
operator's `DisputeRulingDialog` shows the same section with two links: **Open the raw snapshot** (the
vault's JSON, `/api/finance/disputes/:id/vault`, new tab) and the PDF. The labels are
`disputeVaultFacts` (`@projective/types/finance`).

**`SessionForfeits` (`features/projects/components/`, FBP DB21).** The host's forfeits, mounted in
`ProjectSidebar` under `SessionDisputes` with the same props. Static text and controls under the same
hairline label ("Forfeited sessions"): one row per `workspace.forfeits` entry, its title, its
`MoneyView` and a tier-5 **Refund this forfeit** text button, which opens `CommitReview` (the amount;
Session · Goes to · Comes from; **Refund in full**, its tier-1 commit, beside **Keep it**). After a
refund the section re-reads the workspace. Renders nothing for anyone but the host, and with no
forfeit. The order history's tier-5 **Cancel** on a digital product whose sale is still clearing
(`CheckoutOrdersScreen`, `line.cancel`) opens the same `CommitReview` (Purchase · Goes back to;
**Cancel purchase**), and the page re-reads on success.

**`SessionSeatCancel` (`features/projects/components/`, SCH-WP7; audit S-22; Decision #343, ruling C2
(b)).** The attendee's own Cancel, mounted in `ProjectSidebar` beside the session's other sections
with the same props. Under a hairline label ("Your seat" on a group session, "Your booking" on a 1-1)
it states the outcome BEFORE the press as body text a step heavier than its reason (`--fw-medium`;
"Full refund", "Full refund: inside your hour's grace", "Full refund: the provider moved it", "Part
refund: the provider moved a session" (a started cohort's dissent exit, #344 (f)), "Part refund",
"The provider keeps the payment"), then the reason as `--text-secondary` meta, then a tier-5
**Cancel my seat** / **Cancel my booking** text button that opens `CommitReview` (If you cancel now ·
Why; its tier-1 commit beside **Keep it**). The outcome is the server's (`membership.cancel`), worded
by `seatCancelCopy` (`core/seat-cancel-view.ts`); the island never derives it. After a cancel the page
reloads, so the join control and the calendar follow the seat. Renders nothing for a host, a
prospect, an ended seat, or a booking whose every session has started. Dev axis:
`sessionCancelWindow`.

**`SessionSittings` (`features/projects/components/`, SCH-WP7).** The provider's sessions, mounted
beside `SessionSeatCancel`. One unboxed row per upcoming sitting (its title, its UTC time and "session
n of m" as meta, a tier-5 **Rename** that edits the title in place with **Save** · **Keep it**), a
meta line naming the payout's two steps ("a 24-hour review window, then 7 days pending"), and on a
group session a tier-5 **Add a session** that opens an inline form (cohort when there is more than
one, title, day, start in UTC, length) whose **Add session** is the region's one filled button; the
door's refusal shows beside it as meta text. Renders nothing for anyone but the host.

**`SessionAnswers` (`features/projects/components/`, MK-55, Decision #752).** What each booking
answered to the listing's questions, for the host, mounted in `ProjectSidebar` before `SessionFiles`
with the same props. Static text under a hairline label ("What your client told you" on a 1-1, "What your
attendees told you" on a group session) and one `--text-secondary` lede saying contact and payment
details are hidden. One unboxed `<details>` row per booking, in booking order: the buyer's name, then a
meta line ("2 seats · booked 3 Oct", "Seat shared by Ana Ruiz · claimed 3 Oct", "· finished"), opening
onto a `<dl>` of question and answer, a file question's files as `--primary` links where the host may
open them. A claimed seat says whose answers cover it, an account under 18 that its answers are not
shown, and a booking with none "No answers given." A 1-1's single booking starts open. The words are
the server's, already masked (`projects.get_session_answers`), worded by `core/session-answers-view.ts`.
Renders nothing for anyone but the host, and when nobody has booked (§3 gates 6, 7).

**`SessionFiles` (`features/projects/components/`, MARKETPLACE SC12, Decision #638).** A session
plan's files, mounted after `SessionSittings`. For an attendee: "Session files" in the section-header
register, then one unboxed row per file of the version they booked: an open file is a `--primary`
link (download glyph and name) to `/api/sessions/[slug]/files/[fileId]`, a shut one plain text with
a lock glyph, and under each a `--text-secondary` meta line ("Session 2 · PDF · 2 KB" and, while
shut, when it opens in the sidebar's UTC labels, or "Opens when your host reveals it"). A file whose
session was refunded in full is not listed. For the host: "Files to reveal", a meta sentence, and one
row per sitting holding a Manual file (title; "Session 4 · Thu 3 Dec · 18:00 UTC · 1 file"), with a
tier-5 **Reveal now** that opens `CommitReview` (Session · Opens · Who, "They're told the files are
ready. You can't hide them again.", its tier-1 **Reveal now** beside **Not yet**); a revealed row
says when. The list is read on mount and after a reveal. Renders nothing with nothing to list. Dev
axis: `sessionFiles` (`auto` · `open` · `shut` · `none`), a preview over the server's list.

**`PlanFiles` (`features/catalogue/components/plan/`, MARKETPLACE SC12, Decision #638).** The files
one sitting hands its buyer, under its description on `/catalogue/[id]/plan`: one row per file (an
attachment glyph, the name truncated, a small `Select` for when it opens — On booking · At session
start · After session · Manual reveal, each option carrying its meaning as a description, the On
booking one naming the cancellation caveat — and an icon-only Remove), one hairline between rows,
then a tier-4 neutral outlined **Attach files** that opens the page's one `AssetPicker` for that
sitting. A new file starts At session start; at most eight per sitting. Below a 30rem container the
row wraps its Select under the name. The page's hint says a buyer gets the files as published.

**File questions (`IntakeFields` · `QuestionFacets` · `QuoteCard` · `ConversationContextDrawer`,
MARKETPLACE SC13, Decisions #639, #648).** A buyer question of the `file` kind renders in
`IntakeFields` (`features/profile/components/hire/`) as the `@projective/ui/fields` **FileUpload** in
`advanced` mode inside the question's `FormControl`: its hint is the seller's, then one meta line of
the limits ("Up to 3 files · pictures, PDF, text, Office or ZIP · 10 MB each"), wired as the drop
zone's description. A file uploads as it is chosen (`auto`, one at a time) and joins the answer once
it is in; one that fails keeps its row with the reason and never joins; removing a row takes it off
the answer and leaves the file in the buyer's library. In the builder it is the palette's seventh
tile, **File upload** with the `upload` glyph, whose one facet is a `NumberInput` (1–5, "Files a buyer
may send", locked once published) over a `cat-sec__hint` sentence. The seller reads a file answer
as its question and the file's name, the name a `qte__link` / `msg-ctx__link` text link to
`/inspect/fil-…` (new tab) when they can open it, plain text when they no longer can: in the
`QuoteCard` answers list and in the conversation drawer's Questionnaire. No new token, class
family or container: the controls are the field layer's own and the links the surfaces' own.

**`ReportProblemDialog` (`features/checkout/components/`, FBP DB21).** The order history's tier-5
**Report a problem** on a downloaded product whose sale still clears (`line.problem.canReport`) opens
it: one `Dialog` (props `open: Signal<boolean>`, `title`, `onSend`) with the purchase's title, a
`SelectButton` (The files didn't arrive · The files are faulty), a `Textarea` (4,000), a meta sentence
saying what sending does (the seller's earnings held, an upheld report paying back the wallet that
paid, one report only), a refusal as an assertive `InlineNotice`, and **Not now** (tier 5) · **Send
report** (the primary fill: it opens a case and moves none of the buyer's money, so not the amber).
Once sent the history re-reads, and the line's meta text says where the report stands (Problem under
review · Refunded after review · Problem report dismissed), never as a `Tag`.

**`SaleRequestsBlock` + `SaleRequestDialog` (`features/projects/`, MARKETPLACE SC7).** How a maker
asks to sell work made on a released stage and how the client decides. `SaleRequestsBlock` is the
Overview's aside region "Requests to sell" (server component, `Block` + `pjd-row` links, no card of its
own): one row per stage the viewer may sell from or holds a request on, its state as inline Meta text
(`MetaFacts`: You may ask to sell it · Waiting for the client · Granted · Draft ready · Declined ·
Awaiting your decision · 10 % royalty to you), each a link to `?sell=<stage slug>`; nothing renders
with nothing to show. `SaleRequestDialog` (`islands/`, props `slug`, `sales: ProjectSaleRequests`,
`initialStage`; `Dialog`, `--overlay-w-md`, `visible` a Signal opened on first paint when the URL asks,
`?sell=` dropped with `replaceState` on close) branches on the viewer's side. **The maker**: a title
`InputText`, the delivered files as `Checkbox`es (a file with no whole-file fingerprint is listed, not
offered, with its reason as meta text), a `NumberStepper` for the royalty in % with its meaning as
meta text (none on a shared-ownership stage), a note `Textarea`, and **Send request** (or **Create the
draft**) as the one fill; a waiting request shows its facts and a tier-5 **Withdraw request**; a
granted one links **Open the draft** (`/catalogue/<prd-…>`). **The client**: the request's facts, the
maker's note set off by an inline-start hairline (a quote, not a card), what the royalty means, the
files to grant as `Checkbox`es (all by default) and a scope `Textarea`, then **Grant** (the one fill)
beside a tier-5 **Decline**, which turns the dialog into its own step (an optional reason, **Back** ·
**Decline request**). ⚖️ While grants wait for counsel there is no Grant: an `InlineNotice` says so and
Decline stays. A refusal is an assertive `InlineNotice`; every act re-reads the page on the same
`?sell=`. The `saleRequest` dev axis previews each state. Styles: `styles/sale-requests.css`
(`sale-dlg*`).

**`ReviewDialog` + `ReviewReplyThread` + `ReviewsBlock` (`features/reviews/`, `features/projects/components/overview/`, Decision #487).**
How a client reviews what they completed, and how the reviewed side answers. `ReviewsBlock` is the
Overview's aside region "Reviews" (server component, `Block` + `pjd-row` links, no card of its own):
one row per provider the viewer may review — avatar, name, and the state as inline Meta text
(`MetaFacts`: Not reviewed yet · Open until … / Reviewed · Editable until … / Reviewed · Replied /
Review withdrawn / Review window closed …) — each row a link to `?review=<slug>`; nothing renders
while nothing is reviewable. `ReviewDialog` (`islands/`, props `slug`, `items: Reviewable[]`,
`initialOpen`; `Dialog`, 36rem, a bottom sheet below `--bp-md` (`position="bottom"` there, as
`ClientTrustDialog` too); a product review addresses the next buyer and names "its seller" as who
replies, a client review the next freelancer; `visible` a Signal, opened on first
paint when the URL asks, `?review=` dropped with `replaceState` on close) branches on each item's
`reviewStateOf`: **open** and **reviewed** write — a `SelectButton` picker when several providers are
reviewable, `StarRatingInput` (half stars, not clearable), a headline `InputText` (120), the review
`Textarea` (100–5,000) with a tabular counter that says how many characters are still needed —
footer Cancel (tier 5) · **Post review** / **Save changes** (the one fill, teal primary: a core
workflow commit), and for an editable review **Withdraw review** (tier 5, inline-start) which turns
the dialog into its own confirm step (Keep it · **Withdraw review**, `danger`) — one dialog at a time;
**locked** shows the review and its reply under one inline-start hairline and says why it is fixed;
**withdrawn** and **closed** say so; their footer is Close alone. A refusal is the door's sentence in
a `Message` above the footer. `ReviewReplyThread` (`components/`, rendered inside `ReviewsPanel` on
`/view` and `ReviewsList` on `/@handle/reviews`; props `reviewId`, `reply`, `viewer`) is the
reviewed side's one reply under a review — "Reply · <date> · edited" meta line, body at `--measure`,
set off by one inline-start hairline, never boxed — and the viewer's tier-5 text actions: **Reply**
or **Edit reply** (for whoever answers for the target; an inline composer: `Textarea` 1,000, tabular
counter, Cancel · **Post reply** / **Save reply**) and **Edit review** (the author's link to the
dialog). It renders nothing for a guest on an unreplied review. Model: `core/review-client.ts` (the
one fetch), `core/review-state-sim.ts` (the `reviewState` dev axis, `pj.dev.review-state`). Styles:
`styles/reviews.css` (`rv-thread*`, `rv-reply*`, `rv-composer*`, `rv-dialog*`). Since Decision #486 a
provider reviews the client back from the same block and dialog (the lead names the Client Trust
Score), and a review still blind says so: "Hidden until they review you" in the block's Meta line and
"Nobody reads it once … reviews you too, or on …" in the dialog.

**`ClientTrustDialog` (`features/reviews/components/`, Decision #486 (C)).** The Informed Consent
before a freelancer applies to, asks through an invite link to join, or accepts a hire on a warned
client's project. A `Dialog` (32rem, a bottom sheet below `--bp-md`, `visible` the module Signal
`clientTrustOpen`) stating the Client Trust Score in the display register (`--text-3xl`,
`--fw-medium`, tabular, no container) with its unit, a `MetaLine` (N reviews from freelancers · Warned
below 3.00), one lead sentence, an underlined "Read this client's reviews" link, and a note that the
acknowledgement is recorded per project. Footer Cancel (tier 5) · **Acknowledge and continue** (the
one fill, teal primary). Driven by `core/client-trust.ts` (`ensureClientTrustConsent(project)` →
opens it only for a warned, unacknowledged client and resolves when it closes; the caller opens its
own dialog only after, so one dialog shows at a time; the messaging slide-over closes first below
1280px). Rendered by `ProjectApplyModal`, `ConversationContextPanel`, `InviteLinkLanding` and
`EmailInvitationLanding`. Dev
axis `clientTrust` (`data-dev-client-trust="warned"`). Styles: `styles/reviews.css` (`ct-dialog*`).

**`DisputeDesk` + `DisputeRulingDialog` (`features/admin/`, Decision #212).** The platform operator's
dispute desk at `/admin/disputes` — rendered only for `security.is_admin()` (the controller 404s
anyone else, so no ruling control ever reaches a non-operator, §3 gate 11). `DisputeDesk`
(`islands/`, props `initial: DisputeQueue`, `preview`) is a page, not a card (§3 gate 6): the display
title with a meta-register lede and a text **Refresh** (it re-reads `GET /api/finance/disputes`), a
warning `Message` while any review is overdue, a `TabMenu` (tablist mode, one `tabpanel`) — Under
review · Awaiting response · Open · All live, each with the server's count as its badge (a count, §3
gate 7) — then one hairline-separated row per case, oldest-due first: the case title (the sitting,
else the engagement, else the purchase on a product case, FBP DB21), one `--text-secondary` meta line (claimant v. respondent · the held amount,
`tabular-nums` · the deadline that applies: ruling due / ruling overdue since / response due /
raised), the claim reason clamped to two lines, a meta evidence count, and a secondary outlined `sm`
**Review**. A row carries a lifecycle `Tag` only on All live (elsewhere the tab already says it) and a
danger **Overdue** `Tag` when the review SLA has passed (a required disclosure). An empty tab is an
`EmptyState` (`sm`). Below `--bp-md` rows stack with the button full-width. `DisputeRulingDialog`
(`components/`, `Dialog` 40rem; props `open: Signal<boolean>`, `item`, `onRuled`) reads the case
(`GET /api/finance/disputes/:id`): the status `Tag` (+ **Overdue**) and an operator sentence, a `dl` of
facts (claimant · provider · session · payment held · raised · response due · under review since ·
ruling due), the attendance-audit line, a ticket case's Evidence Vault line and links (PROJECTS EX3),
the claim and every statement with its evidence links
(`/api/media/proxy/:id`), then — while `canResolve` — the ruling form: a `SelectButton` (Pay the
provider · Refund the attendee · Split; on a product case Pay the seller · Refund the buyer, never
Split, `outcomesFor`) with a one-line hint, a `NumberInput` for the provider's share
in % (0.01–99.99, sent as basis points) on a split, a `Textarea` (2,000) for the reasons both parties
read, the form's first problem as meta text, and **Record ruling**, which opens an in-place confirm
(warning `Message` naming what moves and that it is final, **Back** · danger **Confirm ruling**). A
refusal stays beside the form; a ruling closes the dialog, states the server's notice and re-reads
the queue. The island does no money math: amounts are server-formatted. The `operatorDesk` dev axis
renders sample cases (`previewQueue` / `previewCase`, never fetched; a ruling still meets the
database's refusal). Model: `core/dispute-desk.ts` (tabs, counts, names, deadlines, the form's
validity mirroring `DisputeResolveInputSchema`, the preview). Styles: `styles/dispute-desk.css`
(`ddesk*`, `ddesk-row*`, `ddesk-dlg*`).

**`ReportsDesk` + `ResolveReportDialog` (`features/admin/`, T&S R3, Decision #632).** The reviewer desk at
`/admin/reports`, built on the dispute desk's frame: rendered only for `security.is_admin()` (the
controller 404s anyone else). `ReportsDesk` (`islands/`, props `initial: ReportDeskQueue`, `preview`)
is a page, not a card: the display title, a meta lede, a text **Refresh**, a danger `Message` while a
child-safety report waits (a required disclosure), a `TabMenu` Pending · Actioned · Dismissed with the
server's counts as badges, and two `sm` `Select`s filtering by source and by detector (each re-reads the
queue). One hairline-separated row per report: a danger **Child safety** `Tag` on a pending child-safety
report only, the reason as the title, then `--text-secondary` meta lines (where it came from, what it
names, how long ago · the author and their record · when it was resolved) and a neutral outlined `sm`
**Review** (**Open** once resolved). `ResolveReportDialog` (`components/`, `Dialog` 40rem; props `open`,
`item`, `defaults`, `max`, `onResolved`): the origin line, a child-safety danger `Message`, the frozen
evidence as a `dl` (a row's text, or a finding's categories, scores and ids), a neutral outlined
**Open what it names** (the audited `ops.read_report_subject` read, rendered as plain text), the
author and their record, the reporter for the operator only, and while pending the decision: a
`SelectButton` (Dismiss — no violation · Action — violation verified), on Action two `NumberInput`s
(Standing points, lapse in days; started from the reason's default, capped by the dial) with the effect
sentence, a `Textarea` (2,000) for the notes, the form's first problem as meta text and **Record
decision**, which opens an in-place confirm (warning `Message` saying what happens and who is told;
**Back** · **Confirm and penalise** (danger) or **Confirm dismissal**). One filled button at a time. A
resolved report shows its outcome `Tag`, when and the notes. The `reportsDesk` dev axis renders sample
reports (`previewReportQueue`; a decision still meets the database's refusal). Model:
`core/reports-desk.ts`; client: `core/ReportsDeskService.ts`. Styles: `styles/reports-desk.css`
(`rdesk*`, `rdesk-row*`, `rdesk-dlg*`).

**`ReportDialog` + `ReportButton` (`features/reports/`, T&S R2, Decision #635).** The one way a person
reports something. `ReportDialog` (`components/`, `Dialog` 32rem centred, a bottom sheet under
`--bp-md`; props `open: Signal<boolean>`, `subject: { subjectType, subjectId } | null`): a lede naming
the subject ("What's wrong with this message?") that also says a reviewer looks at every report and
the reported person is never told who reported them, a danger `Message` for a refusal (the sentence
for the server's 401 · 404 · 429 · 503), and a vertical `RadioGroup` of the closed person reasons
(`REPORT_REASON_LABELS` over `PERSON_REPORT_REASONS`, #533), labelled by the lede. No note: the
client sends only the subject and a reason. Footer: a text **Cancel** and the one filled **Send
report**, disabled until a reason is chosen. Filed (or already reported, the server's 409) it says so
as a `role="status"` lede with a meta line (a notice follows the review; nobody is told who
reported) and **Done**. `ReportButton` (`islands/`, props `subjectType`, `subjectId`, `placement`
`inline` | `foot`) is a secondary text `sm` **Report** with the `flag` icon, its `aria-label` naming
the subject; `foot` is its own end-aligned row at the end of a page. It carries no person's id: the
caller renders it only when `canReport` (signed in, not the author) holds where the author is known.
Entry points: **Report message** in `MessageActions` and `MessageContextMenu` (the feed's
`FlagIcon`, on someone else's message that still has its content; `/messages`, project rooms and the
pop-out chat), a `ReportButton` in the submissions crumb bar beside the workflow actions, **Report
file** in the files hub's row menu, the details panel's icon row (`InspectPanel`) and the inspector
page's tools (`access: member` only; `canReportFile` keeps it off a file the viewer owns or manages
and off a drive file), a `foot` line on a person's profile and at the end of a `/view` item's own
content (a service, a product's listing, a project; never in a preview or a simulation), and a
text **Report** in `ReviewReplyThread`'s actions row. Model: `core/report-form.ts` (the nouns, the
options, `canReport`, `canReportFile`, the refusal sentences); client: `core/ReportClient.ts`.
Styles: `styles/report-dialog.css` (`rpt-dlg*`, `rpt-entry`, `rpt-entry--foot`).

**`BlockDialog`, `BlockButton`, `BlockedPeopleList` and `ProfileMoreMenu` (`features/blocks/`,
`features/profile/components/`, Decision #749, PJ-78).** The one way a person blocks or unblocks
another. `BlockDialog` (`components/`, `Dialog` 32rem centred, a bottom sheet under `--bp-md`; props
`open: Signal<boolean>`, `target: { handle, name } | null`, `action: "block" | "unblock"`, `onDone`):
for a block, a lede saying what stops, both ways, and a meta line saying what is removed, what carries
on and that the other person is not told; for an unblock, that contact reopens and that removed files
and follows do not come back. A danger `Message` for a refusal. Footer: a text **Cancel** and the one
filled **Block** (`danger`) or **Unblock** (`primary`). Done, a `role="status"` lede with the server's
sentence, a meta line and **Done**; the done state keeps what landed, so the opener's flip cannot
relabel it. `BlockButton` (`islands/`, props `handle`, `name`, `blocked`) is a secondary text `sm`
**Block** / **Unblock** with the `user-minus` icon beside `ReportButton` in a person's profile foot
(`blk-foot`, one end-aligned row). `ProfileMoreMenu` (props `block`, `userId`, `size`) is the profile
rig's last control, an icon-only outlined `kebab-horizontal` trigger (tooltip "More") opening an
`ActionMenu` with **Report profile** and **Block {name}** (danger) / **Unblock {name}**; the rig renders
it in the hero and in the sticky header band, for a signed-in visitor of another person's profile only.
`ConversationMenu` gains the same row for a 1-1 conversation (`blockCounterpart`), shown once the
viewer's blocks have loaded (the trigger loads them on approach). `BlockedPeopleList` is Settings →
Privacy's Blocked people: one row per person (an `sm` `Avatar`, the name linking to the profile, a
`--text-secondary` meta line "@handle · Blocked 3 Dec 2026" in `tabular-nums`, an outlined `sm`
**Unblock**), rows divided by one hairline, never boxed; empty, a plain line. Shared state:
`core/blocks-store.ts` (the viewer's own blocks only); client `core/BlocksClient.ts`. Styles:
`styles/blocks.css` (`blk-dlg*`, `blk-foot`, `blk-entry`, `blk-list*`).

**Copyright claims: `CopyrightNoticeForm`, `TakedownNotice` + `CounterNoticeDialog`, and the desk's
Copyright claim section (MARKETPLACE SC8, Decision #496).** `CopyrightNoticeForm` (`features/legal/
islands/`, prop `listing`) is the public form at `/legal/notice`, inside the legal reading frame
(`WorkspaceFrame`): four groups separated by spacing alone, each headed by the section-header register
(The listing · You · The work · Statements; no box, §B.4) — `FormControl`-wrapped `InputText` /
`Textarea` fields with inline hints, a `SelectButton` (I own the work · I act for the owner), three
`Checkbox` statements and a typed signature — a danger `Message` for a refusal, each field's own
sentence under it, the lazy Turnstile widget (action `notice`, armed on first focus as the newsletter's),
and one filled **Send notice** (full width under `--bp-md`); sent, a `role="status"` heading, lede and
meta line say what happens next. Model and client: `notice/core/notice-form.ts`; styles
`styles/notice.css` (`lgl-notice*`). `TakedownNotice` (`features/catalogue/components/edit/`, props
`slug`, `takedown`) heads a held listing's Edit canvas: a warning `Message` with the title, the
reviewer's reason, a `--text-secondary` meta line (off sale since · it stays paused until a reviewer
lifts the hold · counter-notice sent, tabular figures) and, while the claim is pending and unanswered,
a neutral outlined `sm` **Send a counter-notice**. `CounterNoticeDialog` (`Dialog` 36rem, a bottom
sheet on a phone; props `open`, `slug`, `onSent`): a lede saying the claimant gets a copy, a danger
`Message` for a refusal, name, postal address, why (`Textarea`), two `Checkbox` statements, a typed
signature; a text **Cancel** and the one filled **Send counter-notice**. Styles in
`styles/edit-sections.css` (`cat-takedown*`, `cat-counter*`). In `ResolveReportDialog`, a copyright
claim about a listing or service adds a **Copyright claim** section: the repeat counts as one meta line
(the creator's and the workspace's upheld claims, "shown only"), the notice as a `dl`, the hold (when,
the listing's status, the reason) and the seller's counter-notice as a `dl`, then a `Textarea` and one
button — a filled danger **Take the listing down** while the claim is pending and no hold stands, or a
neutral outlined **Lift the hold** while one does; the Decision section keeps its own filled control.
The `reportsDesk` preview carries a claim sample with a hold, a counter-notice and both counts.

**`CardRefundDialog` + the Unledgered payments section (`features/admin/`, FBP MR3, Decision #464).**
The one money act on `/admin/ledger` (`LedgerHealth` island). The section is a `MetaLine` (how many
payments await reconciliation · how many are refundable to card), a `DataTable` (the problem in words
with the payment's short id · purpose · wallet as its secondary line; Received, Refunded or asked and
Left to refund as `MoneyView exact`; a tier-4 neutral outlined `sm` **Refund to card**, or meta text
"Chargeback open" / "Nothing left" in its place), and a lookup form (`InputText` for a payment id or
`pi_…`, a tier-4 **Find payment**, disabled until the reference is well-formed) for a top-up support
agrees to return. One dialog at a time, replaced in place: `CardRefundDialog` (`components/`,
`Dialog` 34rem, a bottom sheet below `--bp-md`; props `open: Signal<boolean>`, `payment`,
`onRefunded`) reads `GET /api/finance/payments/:id/refund`: a meta line (payment · problem · case ·
settled), a `dl` of three figures (Stripe received · refunded or asked · left to refund), the
payment's refunds as rows (a lifecycle `Tag` · `MoneyView` · who, when, why as meta), then the form:
`MoneyInput` defaulting to the whole of what is left (capped at it), a required `Textarea` reason
(500), the wallet effect as a sentence with inline `MoneyView`s ("Takes £X back from @owner; £Y would
be a platform loss", or that nothing is taken when the ledger never credited it), and ONE tier-1
accent rounded **Refund to card**, disabled with its first problem as meta text (`refundProblem`,
which mirrors the door, the stale sign-in included). A refusal stays beside the form; success closes
the dialog and the section states the server's notice. The island does no money math beyond the
effect preview (`cardRefundEffect`, `@projective/types/finance`, unit-tested). No dev axis: the
section renders only for an operator, and nothing in it is simulated. Model: `core/ledger-health.ts`
(`unledgeredProblem`, `refundStatus`, `walletLabel`, `refundProblem`, `canRefund`); client:
`core/CardRefundClient.ts`. Styles: `styles/ledger-health.css` (`ledger-lookup*`, `crf-dlg*`).

**The document page and the SEO head (`features/marketing/components/`, PUBLIC_ROUTES P0, Decision #273).**
`DocumentPage` is a whole editorial document in one component — reading progress, `DocumentHeader`,
the "On this page" table of contents and the body, every heading anchored once — that the legal,
help, changelog and article readers render; `DocumentPageView` is the same composite with its islands
injected (`STATIC_DOCUMENT_ISLANDS` in a render test). Neither renders a `<main>` (the shell's) or any
SEO: a route sets `applyPageMeta(...)`, which `_app` writes into `<head>` through **`PageMetaTags`**
(the one canonical link, alternates, robots, Open Graph, the Twitter card), and renders
**`JsonLd`** beside the page (a server `<script type="application/ld+json">` plus the
`SchemaInjector` island's live copy). No visual surface of their own.

**`PublicFooter` + `FooterLinkGroups` (`features/marketing/`, Decisions #13 / #279 / #352).** The
public footer: one row of five lanes on one solid tonal step off the canvas (`--surface-1` under a
single `--hairline` at its top edge; no other rule, box or overlay). Lane 1 is the brand — the 7:2
lockup (Decision #668), tagline, copyright (the year rendered per request) and, under it,
`FooterPreferences` (Decision #674): one `role="group"` of two `size="sm"` controls on `--surface-2`
panels — a `Select` of languages (English (UK), the default, and English (US); a reader's own
non-English locale is kept in the list) and a `CurrencySelect` of the display currencies. A currency
applies at once to every figure on the page (the display currency store and `CurrencyBridge`'s
sweep) and is kept in `pj.currency`, and on the account when signed in; a language writes `pj.locale`
(and the account) and reloads, because dates and numbers are drawn on the server. Lanes 2–4 are the three quick-link stacks,
`FooterLinkGroups`' `<details>` (open columns from `--bp-md`, accordions below it): **For talent &
teams** (Find projects · Become a partner · Showcase your services · Sell your products · Start a
team), **For clients** (Hire ready-made teams · Browse services · Post a project · Safe & easy
payments · Features · Pricing → `/features#pricing`) and **Company & legal** (About · Articles · Help
centre · Contact · Terms, Privacy, Cookie Policy and the escrow terms, titled from the legal library ·
All legal documents). Lane 5 is the newsletter capture with the social row under it. The capture
(`NewsletterForm`) is one pill command field — 44px, `--surface-2` (the `--lp-field` hook),
`--hairline-strong-color` border, `--radius-full` — with a 36px `--primary` circular submit that
presses at `--btn-press-scale-icon`; its focus is the form-control family's `--fld-focus-bd` border
and `--fld-focus-glow` (the one indicator `global.css` keeps), and its outcome — a retry warning in
`--danger` or the success line — is one always-rendered `role="status"` line at a reserved two-line
height, so nothing moves when it speaks. Its Turnstile check (action `newsletter`, #480) arms on the
first focus inside the form and stays concealed, out of layout; only when Cloudflare asks for a click
does its frame open between the field and the status line. The social row is five 32px `--radius-full` targets with
18px brand marks (`brand-marks.tsx`: X · LinkedIn · YouTube · Instagram · TikTok), `--text-secondary`
at rest, `--on-surface` on a `--surface-2` lift on hover, each `target="_blank"
rel="noopener noreferrer"` with a "Follow Projective on …" name. Below 900px the lanes stack in
one column and the field holds a 26rem measure. An action's label leads to where it is taken
(Showcase / Sell → the seller console's create flow, Post a project → `/projects?create=1`, Start a
team → `/teams/create`), never to a browse page or to `/join`. Every destination is
`core/footer-links.ts`, whose test resolves each href against the route tree, the help content and
the legal slugs. There is no status line (nothing measures the platform's health). It is always a
sibling of `<main>` on a guest page, so it is the page's `contentinfo` landmark (`GuestShell`, Part
D). Token-only, strict BEM (`lp-footer*`, `styles/footer.css`).

**The help centre (`features/help/`, P2 — `/help`, `/help/:category`, `/help/:category/:article`).** `HelpSearch` (island) is the omnibar: a real `<form role="search" method="get" action="/help">` bar (`.hc-omni`, `hero` on the hub · `compact` in the top bar of a category or an article) — one hairline contour on a solid `--surface-1`, stepping to `--hairline-strong` on hover and focus, a `/` `Kbd` hint (hidden on touch, and `aria-hidden`: the field carries `aria-keyshortcuts="/"` and `aria-haspopup="dialog"`, since it opens one) and a ghost icon-only submit with `aria-label` + `Tooltip`; the compact field keeps the 16px mobile floor on a touch phone (field.css). Typing, clicking the field, Enter or `/` anywhere on the page (`isFocusSearchShortcut`, never from a field or behind a modal) opens a `Dialog` (`.hc-palette`; `position="top"`, so a bottom sheet below `--bp-md`; `--overlay-w-lg` × a FIXED `--overlay-h-md`, so results scroll inside it and typing never moves the panel — the scroller is the listbox itself (`.hc-palette__list`, the body a column it shrinks into), so the region that scrolls is the combobox's own popup, reached row by row with ↑ / ↓, and the status line stays put above it (Decision #279); enter `--dur-medium` on `--ease-emphasized`, exit `--dur-fast` on `--ease-exit`, `transform: none` under both reduced-motion channels). Its header is the combobox (`aria-activedescendant`, `aria-expanded`, `aria-controls`) and a ghost **Close**; its body one `listbox` of `group`s per category, each hit a `HelpHit` option (title + a two-line snippet, the active row a solid `--surface-2`, a matched word `<mark>` in `--fw-semibold` with a 2px `--primary` underline — no fill, so it reads on every ground and overlay); ↑ / ↓ / Home / End wrap, Enter opens, Escape closes; an empty field lists the last eight searches (`localStorage`, try/catch, a ghost **Clear** above the listbox — a listbox holds options only) else the common questions; a polite status line counts the results, or says the search failed — the body then holds only a tier-4 `neutral` outlined **Try again** (no listbox, so the combobox is collapsed); the footer lists the keys (hidden on touch). The overlay is addressable — `?q=` written with `replaceState` while open, opened by a page requested with it, removed on close — and without JavaScript the hub renders the same `HelpHit`s as a server list (kept under the overlay that opens on its query, removed when it closes, so waking up never shifts the page). `HelpfulnessPrompt` (island) is "Was this helpful?": plain text and two tier-4 `neutral` outlined buttons; **No** opens an optional 280-character `Textarea` with a characters-left count, a ghost **Skip** and a tier-3 **Send** last (§B.8.6); while an answer is on its way the form that sent it stays mounted, its controls `aria-disabled` (never `disabled`, which drops focus) and the pressed one `aria-busy`; a note that fails keeps its text and shows the error in its own form; an answer becomes one quiet thank-you line in a polite live region — no toast — and focus moves to the block's heading; without JavaScript it is a form whose post returns a 303 to the block. `HelpStillStuck` is the hub and category pages' closing band: a solid `--surface-1` region holding controls, tier-3 **Contact support** last and, signed in, tier-4 **How disputes work** (it opens the article; it becomes **Raise a dispute** when a member dispute route exists, Decision #275 (a)). The hub's "Start here by role" is four text lists under `--text-xs` caps labels (never cards), one column, then 2 × 2, then four across, stepped on the `hc` frame container; its Topics are link rows on `--bg` with a `--surface-1` hover, one `--icon-md` glyph, a `--surface-2` article-count pill (a count, §B.11.3) and one hairline between rows; its FAQ native `<details>`. A category is a list of heading links with their summaries and a Meta read time; an article is P0's `DocumentPage` under a `Breadcrumb` trail and the compact search (a bar on the document frame's geometry — the reading column, plus the TOC rail and its gap from 1024px of frame — so it lines up with the article), followed by the helpfulness block, related articles and a previous / next pager. Section headings sit at the reading family's h2 (`--text-xl`, `--fw-medium`). The three pages are `HelpHubPage`, `HelpCategoryPage` and `HelpArticlePage` (`features/help/{hub,category,article}/components/`), each server-rendered around the two islands. Styles `features/help/styles/help.css` (`hc-*`), carried by both islands — with the Breadcrumb's sheet, which has no island of its own.

**The scoring guide (`features/help/score/`, Decision #716 — `/help/discovery-score`).**
`ScoreGuidePage` (server) is "How scoring & optimization work", drawn from the pure `scoreGuide()`
(`core/score-guide.ts`, unit-tested and pinned to `org.fn_compute_business_setup_score`'s weights)
in the help centre's own frame (`.hc.hc--score`): the `hc-bar` breadcrumb and compact
`HelpSearch` — the island that carries `help.css` and the Breadcrumb sheet onto the page — then an
unboxed head (eyebrow, the `hc-title` display heading, the `hc-lead`, and "On this page" as an
inline middot `nav` of anchors, never chips). Each section (`#principle` · `#phases` · `#personal`
· `#teams` · `#businesses` · `#optimization`) is a `section.hc-score__section` on a solid
`--surface-1` tonal step at `--radius-lg`, no border, its title in the section-header register and
`scroll-margin` clear of the public top bar. A breakdown lists its steps as static rows separated by
one `--hairline`, each with the modals' 28px `--surface-2` icon well (`.hc-score__well`, the same
`stepIcon` glyph) and its points right-aligned in `tabular-nums`; a composite step's parts indent
under the well. The phases and the habits are `auto-fit` grids (13rem and 18rem minimums, so they fall
to one column on a phone with no breakpoint), a section's inset tightens under the help frame's
30rem `hc` container, the Explore bar is the one `strong` (`.hc-score__em`, `--fw-medium`), and
nothing on the page is a control but its links. It ends with the help centre's `HelpStillStuck`.

**`ProjectCreatePricingFields` (`features/projects/components/`, Decision #195).** The Quick-Init
create modal's money row: a `CurrencySelect` (`DISPLAY_CURRENCIES`, the set the workspace's Rules
section offers and the fat service accepts; filterable, fluid) beside an optional baseline price
`NumberInput` (`MONEY_FIELD`, the currency's own exponent and minor-unit step) whose label and hint
follow the format (`BASELINE_PRICE_LABEL` / `BASELINE_PRICE_HINT`: a per-ticket rate or a whole
escrow budget), the label ending "(optional)". Both are `FormControl`s with their hints behind the
"?" (Decision #305; the currency's says it is fixed to the project), Decision #404. Props `format`, `currency`, `amount`
(MAJOR units, `null` = unpriced), `onCurrencyChange`, `onAmountChange`, `field(key)` (the modal's
focus-tracking wrapper, keyed `currency` · `baselineAmountCents` so a server refusal lands on its
field), `currencyStatus` / `amountStatus` and optional `currencyError` / `amountError`, which replace
the hint as an error line. Presentational only — the modal owns state and submits the minor amount.
Styles: the modal's `pjc__row` (`projects/styles/project-create-modal.css`), token-only.

**Articles — `ArticleTile` · `ArticleTopicFilter` · `ArticlePagination` · `ArticleByline` · `ArticleCta` · `ArticleMeta` · `ArticleMediaFade` (`features/articles/`, Decision #271).**
Projective's own articles on `/articles` and `/articles/[slug]`, composed by the two page views
`ArticlesIndexView` and `ArticleReaderView`. **`ArticleMeta`** is a tile's facts line (below). Every component is server-rendered;
the `ArticleMediaFade` island renders nothing and carries `articles.css` (block `artl-`; `art-` is the
member-article view's) plus the Button sheet onto every state of both routes, and fades lazy images in
at `--dur-medium` — only under no-preference motion in both channels, never the eagerly loaded lead or
cover, and nothing is hidden without JavaScript. **`ArticleTile`** is an interactive media card
(§B.9.5): solid `--surface-1`, `--card-radius-media`, resting `--elevation-low`, no border, the §A.3
card rhythm tokens, media at `--card-media-ratio` on a `--surface-2` ground with intrinsic
`width`/`height`; one stretched title link is its only control (hover raises `--elevation-medium` and
zooms the media by `--card-media-zoom`; a press compresses by `--btn-press-scale`; both reduced-motion
channels set `transform: none`; keyboard focus underlines the title in `--primary` — no ring). Variants
`lead` (beside its picture from 1024px of the `artl-index` container; stacked below, where its text
column would be ~280px), `feature`, `grid` and `compact` (the reader's related rows). A tile's cover
is decoration (`alt=""`) — the title link names the card; the reader's cover keeps its description.
Its eyebrow is the primary topic in the section register and its facts — byline · reading time ·
date — one Meta-register line with `aria-hidden` middots (§B.11.2), never chips; each middot closes
the fact before it, so a wrapped line never starts with a separator. **`ArticleTopicFilter`** is a control group of real links (`?topic=`, any-of, back to page 1):
pill chips with a full `--hairline-strong` border, the chosen ones `aria-current="true"` on a solid
`--surface-2` step with an `--on-surface` border and a check glyph, so the state never rides on hue;
counts in `tabular-nums`. **`ArticlePagination`** is Previous · "Page n of m" · Next as tier-4 neutral
outlined links that keep the filter; an unusable neighbour is omitted, not disabled. The reader is
P0's `DocumentPage` with the `ui-doc--article` frame: **`ArticleByline`** is the article's unboxed
`<address>` (picture, name — a link only when the author has a page — and role; the role's weight
is explicit, so the dyslexic overlay's bold `address` never makes it heavier than the name, and the
end-of-article `artl-byline--lg` sets the name at `--text-base`, never smaller than the bio under
it); **`ArticleCta`** is the article's one call to action, an `<aside>` on a solid `--surface-1`
step after ~60% of the body holding the region's only filled button (tier 3 brand primary; a guest
is sent to `/join`, a signed-in reader into the product), which re-asserts the Button's press
transition over the prose link rule and is not printed (`data-print="hide"`). The index frame (`artl-index`) is a named inline-size container — features
two-up from 768px, the grid two-up from 480px and three-up from 1024px — and static content on it
(the header, the summary, section labels, the empty state) is never boxed. The `ui-doc--article` variant also sets a
quotation as a pull quote in the display register (sans, `--text-xl`, `--fw-light` so it never reads
as a same-size section heading, on the prose's one `--hairline`). P0's `DocumentHeader` facts are
no longer flex containers, which had dropped the space between a date's prefix and the date; the
integrated rule is the help centre's (`.ui-doc-header__meta-item` is `display: inline-block` and
positioned for its hung separator).

**`PromoSlot` (`features/explore/components/promos/`, Decision #175).** The Explore Home's one promo
surface; it replaces `SponsoredFrame`, `CtaBanner` (both "Become a Freelancer" and "Launch a Team")
and `HelpArticlesStrip`, which are deleted. One prop, `slot` (the `PromoSlot` union from
`@projective/types/explore`, discriminated by `variant`): **`sponsored`** — a promoted placement
read from `marketplace.promoted_placements` (Decision #454: at most one slot per services / products
rail, rotating hourly among live flights), rendered as a two-cell featured `RailCell` (`featured`
prop, `.ex-rail__cell--featured`: `min(2 × --ex-cell-w + gap, 100%)`) at the head of the rail of the
listing it promotes — on the Home (`explore_home`) and on a grouped results rail (`explore_results`,
`ResultsGroupRow`'s `promoted` prop), or in `.ex-uni__promoted` (an `expromo` container, 48rem at
most) before an isolated services / products results feed. It sits BESIDE the rail's own cells,
which stay exactly as ranked: the promoted listing keeps its organic cell, unlabelled
(`promotedInRail`, `core/promo-model.ts`, replaced `featureInRail`, which removed it and so moved
every later card). The whole slot is one link — a ghost like the cards around it, transparent at
rest, a solid `--surface-1` step on hover and the card's inset ring under high contrast — and its
media is `ProgressiveImage` in the card family's 16:10 `.ex-media` with nothing floating on it: side
by side (the `expromo` container from 28rem) the tile fills the row's height, held inside the product
frame's 4:5–16:9 showcase band (`files/aspect.ts`), rather than leave the cell's lower half empty.
Its only disclosure is **`PromotedLabel`** (`promos/PromotedLabel.tsx`, `.ex-promoted`): the word
"Promoted" in a solid `--surface-2` tonal step with `--on-surface` ink at the meta register, opening
the slot's body — a required disclosure, the container §B.11 allows, deliberately unlike the coloured
trust chips so a placement never borrows an earned signal's look; the link's name is "Promoted: …".
Decision #454 RETIRES the cards' `PromotedBadge` "AD" token (and `.ex-ad`): an organic card is never
marked, so the disclosure appears only on the slot (AMENDS #349, which moved this slot's disclosure
off the media but left the cards their badge).
**`cta`** — a conversion banner in one of three formats (Decision #669: `CtaPromo` is discriminated on
`format`, its copy is `services/explore/conversion-banners.ts`), drawn by **`ConversionBanner`**
(`promos/ConversionBanner.tsx`; sheet `explore-banners.css`, carried by `PromoGate`). **`proof`**
(after Services) is a contained `.ex-banner--ink` panel: a radial charcoal-to-teal ground of opaque
`color-mix` stops (`--on-surface` into `--primary` in light, `--surface-3` in dark), `--on-scrim`
ink, and a **`KhatamField`** (`components/KhatamField.tsx`: the hero's khatam tile as a static SVG
`<pattern>` in `currentColor`, its id unique per field) at ~7% over its right half. Eyebrow ·
headline · `MetaLine` anchors · the accent pill and an arrow text link sit beside an escrow
vignette (`figure.ex-proof`: an ordered list of stages, the held one with a lock node and a teal
note). The vignette is a picture of the product, one raised tonal step with no border or shadow,
never a card in a card. **`photo`** (after Freelancers) is a `--surface-1` split whose right 45% is a
photograph masked into the ground (`media` / `mediaAlt`; the lattice in `--primary` stands in until
one is supplied); below 44rem the media is a band above the copy. **`split`** (after Articles) is
two tracks side by side from 48rem at `--space-5`: a `--surface-2` tonal track with an `AvatarStack`
sample roster and a `MetaLine` of roles, and an ink track with a teal corner glow. Each track is a
`role="group"` with an h3 and its own accent pill. Every commit is `Button` `severity="accent"
rounded`; on ink it is re-pointed through `--btn-accent` / `--btn-on`, so the pill still inverts
against its ground. A member's commit takes `memberHref`, never `/join`. The banners draw no hairline:
§B.4 keeps full borders for interactive elements, and the ground is the one separation device
(§B.9.3). High contrast adds an inset `--hairline-strong-color` contour and lifts muted ink to full;
forced colours drop the grounds, lattice and photo for `Canvas` / `CanvasText`. `audience` (`everyone` ·
`non_freelancers`) and `dismissible` are enforced by the **`PromoGate`** island
(`features/explore/islands/`; its `format` prop names the banner it frames), which owns the slot's `.ex-home__section`, withholds a
`non_freelancers` slot from a viewer who can sell (`userContext.isFreelancer`, or the simulated
persona) or who is a restricted (13–17) account and so cannot become a seller (`viewerRestricted`, or
the switcher's Age axis — Decision #192), and renders an icon-only ghost dismiss `Button` over the banner's top-right corner (`close`, named "Dismiss banner: {title}"; `--on-scrim` ink on an ink ground) that stores the slot id in
`LocalKeys.EXPLORE_DISMISSED_PROMOS` (applied after hydration; the Dev Context Switcher's
`promoDismissal` axis forces every dismissible slot shown or dismissed). **`editorial`** — the shared
`RailHeading` (lead · tail) with a "view all" link over a list of help reads — the help hub's opening
topic in reading order ("New here? Start with these" → `/help/getting-started/…`, "All help articles"
→ `/help`), built by the pure `helpStripFrom` from `HelpBackendService`'s cached library and absent
when the help centre cannot be read; never member posts, which keep their own rail (Decision #295,
closing #279 (h)). `editorial` draws no region (Decision #349; the conversion banners are the one
exception, Decision #669): it is typography on the page canvas, set apart by asymmetric space
(`--space-7` above, `--space-3` below), and its links step to solid `--surface-1` on hover (no
translucent `--primary` wash, §3 gate 6), on the rails' measure inside `.ex-home__section` (no
`--container-xl` cap); its title takes `--ex-rail-title-size`, the rail-heading register and its
ceiling (§3 gate 8), and a banner headline sits one step above it (`--text-xl` → `--text-2xl`,
`--fw-medium`, 24ch); the stacked ⇄ two-column reflow is a container query on the `expromo`
container (the featured cell, `.ex-home__section--promo` or the banner's gate), never the viewport;
press feedback is `scale(var(--ex-press-scale))` on the link surfaces and the house `Button` press
on the banners' pills, with no hover `translateY`, and `transform: none` under both reduced-motion
channels (§3 gate 12).
The same change moves the glass of `.ex-ad` and `.ex-actions__btn` onto a `::before` underlay (§3
gate 9); `.ex-actions__btn`'s fill is `--ex-actions-fill`, so hosts override the variable, not
`background`.

**Explore Home shelves and card intent (`features/explore/`, Decisions #174, #347).** The Home is a
stack of shelves inside `.ex-shelves`: the hero fold, then `.ex-home` at one `--ex-section-gap`:
rails, the projects grid, the chip-filtered Products rail and the editorial promos (the sticky
category chip bar is retired, #347; the Recommended panel and its 2×2 tile board are retired,
Decision #349 — the discovery rails already lead with the ranked work). It is also the guest's
front page, `/` (Decision #349). **The hero is the discovery gateway (Decisions #350, #351):** no
band and no card — it paints nothing, so the page canvas runs from it into the rails with no seam; the hero's
bottom `--space-7` is the space above the first heading, and `--ex-section-gap` is `--space-7`
above every heading, the rail's `--space-3` below. It stacks three layers: the guest's underlay
light (below), the stencil, then the content. The stencil (`.ex-hero__stencil`) is interlaced
eight-point star strapwork, a khatam lattice (`core/hero-weave.ts`, Decision #353: polygons in contact
on the 4.8.8 tiling at a 67.5° contact angle, one 128px tile — eight-point stars in the octagons, the
linking crosses in the squares; each line a strap of two edges 9px apart, laced over and under
alternately at every crossing with a 1.5px gap, every turn filleted 3px; no circles) on a canvas
(the `HeroWeave` island, Decision #384: static, so it paints on mount and again only when its box, the
device pixel ratio or the theme changes; it needs hydration to appear), stroked 1.5px in
`--on-surface` at 5% in light and 8% in dark (Decision #667: a light line on near-black reads fainter
than the same share of a dark one on white), read from `.ex-weave`'s computed `stroke` — lighter than `--bg` in dark
mode, darker in light, and translucent so the light beneath shows through (a stroke; §B.4.2 governs
region fills) — under a static two-pool radial mask (`ellipse 75% 60% at 75% 30%` and `ellipse 55% 45%
at 20% 68%`, the second gone before the hero's bottom edge) that shows it at the upper right and the
lower left and fades it into the space between. The h1 is the display register at `--fw-medium` /
`--tracking-tight` (`clamp(2.5rem, 5vw, 4.25rem)`, leading `--leading-tight` − 0.05), its closing
words an italic `--text-secondary` accent. The shared `SearchBar` is a command pill there: 60px,
solid `--surface` (the ramp's top step, so it lifts clear of `--bg` in light mode, Decision #667),
one `--hairline-strong` contour, `--elevation-low`, a soft `--primary` glow on
the pill at `:focus-within` (a solid-mix `box-shadow`, nothing moves), and a circular `--primary`
submit — the hero's one fill — compressing to `--btn-press-scale`; under it, "Try" discovery prompts
(`--text-xs` `--fw-medium` `--text-secondary` on solid `--surface-1`, `--surface-2` on hover, the
same press) write their words into the field and search. **The prompts are the catalogue's own and
they cycle (Decision #667):** four at a time from `HomeFeed.prompts` (skills and listing categories
with two or more listings, at most 20 characters, the most-listed first, topped up from
`DISCOVERY_PROMPTS_FALLBACK` to eight; other surfaces use that fallback pool). Every 5.5s the next
non-repeating batch replaces them: the four float up and out (`−8px`, `--ease-standard`), then the
next four float up and in (`+8px → 0`, `--spring-standard`), each pill `--dur-stagger` after the one
before over `--dur-medium`, in a row whose `min-block-size` is held at the tallest batch shown, so the
hero never moves. The row holds still while the pointer or focus is in it, off screen or in a hidden
tab, and never rotates under either reduced-motion channel; each prompt stays a `<button>`
(§B.11.3). Its scope is the shared `ScopeSelect`: a
full-height left segment with one `--hairline` divider on its right and the pill's start radii, so
its hover tints the whole segment. Without JavaScript the bar is still a search (`flows/LANDING.md`,
the search bar): the form is `action="/explore" method="get"`, the field is `q`, and until the
island mounts `ScopeSelect` (given `name="category"`) paints a native select of the same scopes,
"Search in", dressed as its trigger. The same bar (`hero-search--hero`, `hero-search.css`) is the
search on `/explore?q=` (`ResultsHeader`, which adds a clear control) and in `/features`' final call
to action (Decision #358). For a guest `ex-hero--gateway` makes it the
fold: the full width, `68svh` (Decision #667: the first rail's heading and the top of its cards show
above the fold on a desktop viewport), one `--text-secondary` sentence under the h1, the pill as the
header search's hand-off anchor (§D.5), and the
**`HeroPatternGlow`** island (`features/explore/islands/`): an `aria-hidden`, pointer-inert pair of
canvases BENEATH the stencil. Each fine-pointer move adds a `--primary-mid` particle that lives 2200ms,
contracting from 90px to 14px on `(1 − t/τ)^1.6` while it fades, dimmed only gently by
`1 / (1 + 0.000005·d²)` of its distance from the cursor (half at ~447px), so a sweep leaves a long
tapering trail, not a spotlight (`core/pattern-glow.ts`). The same light is drawn on both canvases and
cut to a tile baked once per device ratio (`core/weave-canvas.ts`, Decision #384): the top canvas to the
weave's ribbons (the stencil's path, 2.5px at 0.8 opacity), lighting them where the stencil's mask hides
them too; the one beneath, at CSS resolution because a halo is soft, to their bloom — blurred 1.5px at
0.9 (a bright halo over the first 2–4px) and 3.5px at 0.3 (a band falling off over the next 3–8px) — so
light reaches the empty canvas only close to a lit strap. The compositor stacks the two: nothing is
blurred or copied between canvases per frame, each particle is a scaled stamp rather than a new
gradient, and each cut is clipped to the lit box. The light is `--primary-mid`, the same teal in both
modes. Particles saturate at the `.ex-hero__glow` wrapper's own `opacity: 0.28` (I_peak); it fades out over
the hero's last fifth. Only a move that moved lights anything: a zero-movement `pointermove` (the
browser re-targeting a still cursor when the page shifts under it) is ignored, so nothing is lit
before the reader moves (Decision #667). Never started on touch; under either reduced-motion channel (read every
frame) or out of view (`IntersectionObserver`) it drops its particles, clears and stops; no frame
runs while nothing is alive. The signed-in frame (`/explore`) keeps the hero at its content height, with no
sentence, but the same stencil and the same `HeroPatternGlow` light (Decision #354). The Search Results header
(`ResultsHeader`, `/explore?q=…`) is the hero's quieter sibling (Decision #357): it keeps its large
thin query title and its search, sits on the page canvas with no bottom rule, and carries the same
stencil (`HeroWeave`, the shared `.ex-weave` block, under the same two-pool mask) without the light;
its "Related" searches are the house `text` `Button` (`sm`, rounded) in muted ink with no hover fill,
the ink stepping up to `--on-surface` (white) on hover in dark mode and to `--primary` in light. `RailFrame`
takes
`facets` / `facetLabel` for in-rail filter chips matched on `RailCell`'s `facet` (`data-facet`; a
featured promo cell has none and shows only under "All"). Rail arrows (`.ex-rail__nav`) are
revealed on rail hover or focus for fine pointers and always shown on touch. A rail header reads
title · progress · `search` (when the rail has one: Articles) · action · arrows (Decision #669). The
search is a ghost field: no ground and a transparent 1px edge at rest, `--surface-2` on hover (its
resting ground on touch), then `--hairline-strong-color`, `--surface` and `--fld-focus-glow` while
focused or holding a query. It widens from 13rem to 17rem on `--spring-standard` (a snap under reduced
motion), and its border never changes width, so the row and the progress track never move. Below
768px it keeps its own full-width row. The conversion banners follow Services, Freelancers and
Articles, one of each format. A profile card with no cover, or a cover that fails, fills the frame's
fallback slot with `coverArt` (`core/cover-art.ts`): a `KhatamField` over a tonal wash of the card's
`--ex-accent` into `--surface-2`, with angle, strength, scale, rotation and offset hashed from the
handle, so a seller keeps one cover everywhere and neighbours never repeat in step. It replaces the
image glyph on grey. An article card's summary drops a leading repeat of its title
(`distinctExcerpt`, `core/excerpt.ts`) and is omitted when nothing is left. Media cards (service,
product, profile) end with `CardReveal` — one `--on-surface-variant` line of the summary that opens
on a **rail** card after `--ex-reveal-delay` (350ms) of hover, or at once on `:focus-within`, into
the track's reserved `--ex-reveal-reserve` (held only by a track that has a shelf); a profile card
omits it when the summary would repeat its headline; grids never reveal and card media never scales
(#77(H) stands). "New" (created < 14 days, `isNew`) is inline middot meta (`NewFact`), "Available
now" carries a three-cycle pulse dot, and "0 delivered" is omitted. A service card's classification row (the
delivery model · the turnaround), a project card's skills and the results drawer's skills
(`SkillPills`, each still a search link) are one inline `--text-secondary` line joined by
`aria-hidden` middots — never tag boxes, uppercase labels or category glyphs (§B.11.2, Decision
#349). Edge-fade masks take
`--ex-fade-ink`, never a raw hex. A card link into `/view` names the card's media
`ex-hero-media` on click (`core/hero-morph.ts`), matching `.evp-canvas__stage`, for a
cross-document View Transition; any un-armed navigation from Explore skips its transition, consuming
the skipped transition's `ready` rejection first (`PageSwapLike.ready`), so leaving Explore by a
help read or a footer link raises no unhandled `AbortError`.


**Notifications (`features/notifications/`, §D.9, Decisions #173 · #429).** `NotificationRow`
(avatar, or the category glyph on a solid `--surface-2` tile for the platform's rows · title · body
clamped to two lines · one inline meta line · unread dot on a solid ramp step · a sibling Archive
control revealed on hover or focus; the row is a link to `actionUrl`, or a mark-read button when
there is none; optional bulk-select checkbox), `NotificationList` (`shimmer` placeholder rows on the
first read and under the list while Load more reads · error notice with Retry · empty state ·
hairline rows · Load more · the polite live region), `NotificationDrawerPanel` (the drawer's feed
UI: category `Select` · All/Unread `SelectButton` · Mark all as read), `NotificationsPageHeader`,
`InboxFilterBar` (the page's phone filter row), `InboxFilterNav` + `InboxLaneRail` (the lane's
`NavItem` groups and its collapsed rail), and three islands: `NotificationDrawer` (the drawer's
light host, mounted by `UserActions`, which runs the page's ONE `/summary` poller),
`NotificationsLane` (the `/notifications` lane, from `notificationsLaneFor`) and `NotificationsPage`.
State and rules live in `core/` (`NotificationService`, `notification-model`, `notification-state`,
`inbox-filter-state`, `useNotificationFeed`, `notification-sim`) and `hooks/useInboxSearch`.
Replaces the `nav-fixtures` notification list and the `.shell-feed` rows; the category `TabMenu`
(`NotificationTabs`) is gone with Decision #429.

**`ContactIntake` + `ContactRail` + `AttachmentDropzone` (`features/contact/`, Decision #276).** The
`/contact` page: a page header (eyebrow · display `<h1>` · lede at `--measure`), then a split canvas —
the intake column 3 : the rail 2 from 60rem of PAGE (a container query on `.ctc`, never the
viewport — 60rem of the guest shell's content box lands at about a `--bp-lg` viewport), stacked below
that with the rail moved under the form, never copied. **`ContactIntake`**
(island, the carrier of `contact.css` for the whole page) is the intent switcher — `SelectButton`
with descriptions and `hrefFor`, two segments a row on a narrow column and four from 40rem of
column — over one `<form method="post" action="/api/contact">` whose four intents are four
`<fieldset>`s with legends (**`IntentFieldsets`**; the support form's Topic select is the help
centre's categories in hub order, titled as the help centre titles them, then "Something else" —
`contactSupportTopics`, read by the page from `HelpBackendService`, Decision #279); on the split canvas they share ONE grid cell, so the column is as tall
as the tallest and switching moves nothing, while stacked (below 60rem) the inactive three leave the
flow (absolute, clipped to the active one's box) so the rail follows the active form's Send button
with no reserved band — a resize the reader's own switch causes, not layout shift. The inactive
three are `disabled`, `inert` and `aria-hidden`, and the pair
cross-fades on `--dur-fast` (opacity, with a delayed `visibility` step on the way out; a cut under
both reduced-motion channels). Labels sit above fields through `FormControl`, hints are
`--text-secondary`, and an error is inline and `aria-describedby`; a signed-in reader's name and
address open pre-filled (editable); a submission is pre-checked against the shared Zod schema and
the first invalid field takes focus. A refusal of the whole request (a rate limit, the intake
unavailable, files still checking) is a danger `Message` directly above the active form's actions,
where the sender is looking, announcing itself (`role="alert"`) and not repeated to the live region;
only a no-JavaScript refusal, which the page opens on, sits at the top of the form. The outcome replaces the
form: `ContactReceiptPanel` (a plain `div` — the intake region already takes its heading as its name)
— a success mark, the heading in the display register (`--text-2xl` · `--fw-medium`, sentence case,
the focus target) over two section-header eyebrows, the reference in `--font-mono` with a Copy
control that really copies (a success is said through the live region), the intent's next steps, and Send another
(neutral outlined) beside Browse the help centre (a `link`-variant anchor; no fill competes once the
request is in) — announced through the intake's polite live region independently of any motion. Each form's submit
is the column's one filled primary; the sales form's Book a discovery call is `neutral` `outlined`
(tier 4), sized to its label and top-aligned with Send, and, while no Projective sales profile
exists, `aria-disabled` with its reason as visible text (gate 11). Routing notes (sign in to pick an engagement; a session's no-show claim; responsible
disclosure) are one glyph and one or two sentences, unboxed. The anonymous box is a `Checkbox` (a
real input, so a report can be anonymous without JavaScript — CSS hides the name and email while it
is ticked); hydrated, ticking it removes those fields and says so through the live region. A
`ToggleSwitch` would not do: its `role="switch"` button needs a script to turn. **`AttachmentDropzone`** composes
the package `FileUpload` (drag-and-drop plus click) with this surface's rows: the bucket's limits
printed above the zone, then per file its name, size and state in the meta register — Uploading
with a determinate `ProgressBar`, Checking the file (the pipeline's `scanning`), Ready, or Not
attached with the reason; rows are spaced by a gap, not boxed — and an icon-only Remove with its file
name in the label and a `Tooltip`. Remove works at every step but the brief check: while a file
uploads it cancels the PUT, and once the server knows the file it takes it back there (row and bytes
go); during the check it stays focusable, `aria-disabled`, with the reason in its name and tooltip.
The zone is named `Attach files (optional)` and described by the limits line. A guest sees why
attachments need an account instead. **`ContactRail`** (server
component, zero JavaScript) is the page's one tonal region — a solid `--surface-1` at
`--radius-xl`, no border, no shadow, nothing boxed inside it — with three groups separated by
spacing and ONE hairline: who you're contacting (the brand `Logo` and the entity facts as a `dl`,
`XXXX-XXXX` in `--font-mono` until supplied; the mark carries intrinsic `width`/`height` so it never
paints rail-wide before its CSS lands), when you'll hear back (one reply target per intent),
and answers without waiting (`/help`, `/legal`). No status line: no health endpoint exists to read
one from.

**Saved (`features/saved/`, Decisions #180 / #181).** The one saved system's client half.
`SavedService` (thin client over `/api/saved/*`, substituted by `saved-sim` while the Dev Context
Switcher's `saved` axis is set — Auto · Nothing saved · Every type), `optimistic` (THE star / save
write discipline: apply at once → persist → roll back on refusal → hand back the sentence to
announce; one press in flight per key) and `saved-state` (`toggleSaved`; `savedFlag` — one shared
signal per listing / profile / project, answered for a whole Explore grid by ONE batched
`/api/saved/state` read; `savedTypeOf` maps an Explore entity to its kind). Every star control
(`CardActions`, the view lanes, `ProjectCard` / `SidebarHeader`, the conversation header / row menu
/ inbox row, `ChatFeed` / `PopoutChat` favourite, the file `PreviewHeader`, `ChannelHeader`) keeps
`aria-pressed` and announces its outcome in a polite region or toast. Components:
`CollectionPicker` (a `Dialog`: a `RadioGroup` of No collection + the viewer's collections, nothing
preselected when the current one is unknown, an inline **New collection** field, Cancel / Save;
saving through it saves the thing too) and `SavedRow` (lead picture — a person's `UserAvatar`, a
thumbnail, else the kind's glyph on `--surface-2` — · the title as the row's link · ONE inline
`--text-secondary` meta line, kind · owner or place · when saved; Add to collection and Remove are
sibling icon-only text `Button`s named with the row's title, never inside the link). The island
`SavedPage` (`/saved`): display title; a `TabMenu` tablist (All · Services & products · People ·
Projects · Messages · Files) deep-linked with `?tab=`; a collection `Select` (+ Delete collection)
only on a tab with a collectable kind and only once a collection exists; hairline rows, **never
cards or chips**; **People you follow** as its own labelled section after the saves; loading
placeholders, an error `InlineNotice` with Try again, an `EmptyState` (`star`) whose sentence names
the tab; removal in place, rolled back and explained on refusal; Load more.

> **Superseded in part by Decision #520 (2026-11-19).** The save glyph is the **bookmark**
> everywhere a card, lane, drawer, project header or `/saved` row saves something (the star stays
> for ratings, Promoted and the files / messages favourites). A saved card's bookmark is
> `color-mix(in srgb, var(--warning) 72%, var(--on-surface))` amber, stays visible at rest in the
> far-end slot, and on hover / focus slides back to its own slot while More takes the end
> (`.ex-actions[data-saved]`, `.proj-card__actions[data-saved]`; a `transform` on `--dur-medium` /
> `--spring-standard`, none under both reduced-motion channels, no swap under `hover: none`). Card
> action buttons are ghosts that stay neutral on hover (no `--primary` tint). Since Decision #524
> Share, Save and More are real tier-5 ghost Buttons (`severity="secondary" variant="text"`,
> `iconOnly`, 32px) in `--text-secondary` ink on their glass underlay, full `--on-surface` ink and
> a neutral underlay tint on hover or while More's menu is open; they were `primary` `filled`
> Buttons whose own hover out-ranked `.ex-actions__btn` and painted them teal. The card's outcome
> line (`.ex-actions__status`: "Saved.", "Link copied") clears itself after 2.4s. A collectable card's
> Save menu row is split: a press toggles, its submenu (`saveListRows`) saves straight into a list
> or opens `CollectionPicker` for a new one. `/saved` is laid out as `/notifications`: `SavedLane`
> (Categories only filter; Lists with New list in the section action; the collapsed icon rail), a
> full-width body (`.svd-page` and `.ntf-page` lose their `--measure-wide` cap), `SavedPageHeader`
> (title · scope meta · Buy list · Rename · Delete list · New list), `SavedFilterBar` below
> `--bp-md`, `ListBoards` (a cover mosaic, name and count per list, links into the list; a New list
> tile), `ListNameDialog` and `BuyListDialog` (an existing or new basket; products land, each
> service is named with its page and the step it needs). The UI word is **list**.

Elsewhere in the same
change: Explore's `CardActions` is **Share · Save** — the kebab and its Report / Add to project stubs
are gone (§3 gate 11, as Decision #140; a **More** (⋯) returned under #422's DS3 amendment once
the card menu's rows were real); the file preview's star renders only for a file the viewer
may star (its owner); `projects/core/channel-stars` carries a room star from the channel header to
the sidebar tree's **Starred** filter without a reload; the profile hero's meta line gains the
follower / following counts (`tabular-nums` text controls) that open `ConnectionsDialog`
(`features/profile/components/`, hairline rows of avatar · name · `@handle · kind`, Load more); the
account menu gains **Saved** (`NavIcon` `saved`, a bookmark glyph).

**Legal (`features/legal/`, Decision #270).** The public legal hub and documents compose the
editorial layer above and add no `@projective/ui` export. `LegalHubView` (`/legal`): the display
title, a reading-face lead, the library's `LegalDraftNotice`, then the documents in two groups
(section-header labels) as a plain hairline-free list — each row its title as a `--text-lg` /
`--fw-medium` heading whose link is stretched over the row, a one-line summary and ONE Meta-register
facts line (version · effective · updated · Draft — each fact opens with its middot inside a clipping
wrapper, so a line that wraps never starts with a separator), a `--surface-1` tint on hover and on the link's
`:focus-visible`, **never cards or chips** — and a "Questions" side note beside the list from
`--bp-lg` of its own width. `LegalDocumentViewComponent` (`/legal/:slug`): `DocumentLayout` with
`ui-doc--clauses`, the "Legal documents" rail (every document as an `href` entry, the open one
expanded into its numbered clauses), each clause opening with its "Plain-English summary".
`LegalDraftNotice`: the "Draft — pending legal review" required disclosure (§B.11.3) — `role="note"`
named by its title, one solid `--warning`-tinted step, no border, printed. A dated fact
(`Effective 17 October 2026`) is P0's `DocumentDate` straight into the facts: both facts lines keep
each fact's content in flow (the frame's `.ui-doc-header__meta-item`, the hub's `inline-block`
`lgl-facts__item`), so the prefix keeps its space — the `LegalDate` wrapper that worked around the
old inline-flex item is retired (Decision #279). `LegalCompareBody` (`?compare=`): each changed, added or removed clause in
full with a 2px `--info` gutter bar and a "Changed in version X" Meta line that describes its diff
group (`aria-describedby`); `<ins>` / `<del>` words on a solid tint of `--success` / `--danger`
over the page AND an underline / strike, with visually hidden "Added:" / "Removed:" (a small gap before
an insertion only where it starts a new word); a table drawn as the document's own `ui-prose__table`
(caption, column and row headers), diffed cell by cell; a unit that did not change word by word in
its authored form, links kept; every run of unchanged clauses folded behind a native `<details>`
("Show n unchanged clauses" / "Hide …"; a fold still closed at print time is left off the paper). The
island `LegalVersionControls` (the meta rail, `data-print="hide"`): a `<form method="get">` of two
native `RadioGroup`s (Version · Compare with — the latter only versions older than the one picked)
with a tier-4 submit, so it works without JavaScript; Download PDF (a tier-4 `ui-button` link — the
Button's anchor form draws no underline) and
Print (tier 4, offered once hydrated; it opens every fold before printing). The hub's sheet rides the
zero-UI `LegalStyleAnchor` island. Below the frame's meta-rail width the controls render after the
body, so each version's "What changed" notice under the header also links "Compare with version X".
Classes `lgl-*`, token-only (`styles/legal.css`).

**The `/about` page (`features/marketing/about/`, PUBLIC_ROUTES P4, Decision #277).** `AboutView`
composes the page — its bands, in order — from three app-level pieces, on one editorial column (`--measure-wide` display, `--measure` prose) of
full-bleed bands in SOLID alternating tones (`--bg` / `--surface-1`, each band publishing its
ground as `--abt-ground`; the founders band is drawn only once real founders exist — an empty
`ABOUT_FOUNDERS` draws none, never stock portraits, and the bands after it re-pair their tones so
two of one tone never meet, Decision #279), no cards, a named inline-size container (`abt`)
answering every breakpoint. **`AboutMetrics`** — the live metrics row: one unboxed tile per published figure
(section-caps label · the figure at `--text-3xl` / `--fw-medium` / `tabular-nums`, an abbreviated
money figure carrying its exact words for assistive technology · one `--text-sm` meta sentence ·
`As of <time>` in `--font-mono` `--text-2xs`), one column below 768px of frame (a block hairline
between tiles) and two a row from it (an inline hairline between the pair, rows separated by spacing
alone), so a display money figure never breaks mid-number; a figure below the threshold has NO tile
and one sentence names what is withheld; a failed read says so and shows none. Feature-local rather
than `StatTile` because it needs the timestamp slot and must render under `deno test` (`StatTile`
imports its sheet). **`TourFigure`** —
the walkthrough diagram: inline SVG in tokens only (`fill` / `stroke` set by class, `--icon-stroke`
with `vector-effect: non-scaling-stroke`; labels a step up the scale, `--text-base` places and
`--text-md` numerals, because the viewBox is drawn smaller than itself, so they render at 11px or
more), eight numbered nodes on a rail, the money's place bracketed (in the muted ink, ≥ 3:1) and
named beneath, a token moved by `transform` alone (`--dur-medium` / `--ease-standard`; colour on the
theme clock, `--dur-slow`); two layouts of one drawing — a row of eight from 768px of frame
(`--bp-md`), two rows of four with a U-turn below, capped at `--measure-narrow` — exactly one
displayed; `role="img"` named by its `<title>` and described by its `<desc>`
(`aria-describedby`). **`DeliveryTour`** (island, the page's only one
and its stylesheet carrier) — the WAI-ARIA tabs pattern over that diagram: eight real buttons
(roving tabindex, arrows wrap, Home / End, automatic activation; a reserved transparent 2px
block-end bar recoloured `--primary` when selected, each label set twice in one cell, the copy at the
selected weight, so selection re-wraps nothing; press `scale()` removed under both reduced-motion
channels) controlling one explanation panel ("Where the money is" + two lines; all eight stacked in
one grid cell, only the selected one visible, so the panel never changes height under autoplay), a
visually hidden ordered list as the text equivalent, and a ghost Play / Pause / Replay control.
Autoplay is one pass, only under no-preference motion on BOTH channels, only once 35% of it is on
screen, never in a hidden tab; a pointer resting on it holds it, keyboard focus or a picked step
stops it for good (the WAI-ARIA carousel rule), and under reduced motion there is no autoplay and no
control. The closing band's actions are native links in the Button class set: the neutral outlined
escape first, the one filled `--primary` commitment last (§B.8.6).

**Changelog (`features/changelog/`, PUBLIC_ROUTES P5, Decision #278).** The public release feed,
composed on the editorial reading family. **`ui-doc--feed`** — a new `DocumentLayout` variant in
`document-layout.css`'s Variants region: from `--bp-md` of frame the reading column widens by a
dated gutter (`--doc-feed-gutter`, 8.5rem) and `--space-6`, so an entry's body still reads at
`--measure`. **`ChangelogFeedView`** (`/changelog`: `DocumentHeader` with the display title, the
standfirst and a Meta-register facts line — count · latest version · `Updated <time>` — and, in its
slot, the subscribe row: a tier-4 neutral outlined **RSS feed** link beside `NewsletterForm
topic="changelog" source="changelog"`, the field's `--lp-*` hooks pointed at solid tones; then
`CategoryFilters`, the timeline and `FeedPager`). **`CategoryFilters`** (a `<nav>` of real links —
"All releases" plus a chip per category that has releases or is selected; each toggles its category
on page 1, several may be on; solid `--surface-1` fill, the selected chip the inverted
`--on-surface` / `--surface` pair Explore's chip bar uses, with `aria-current="true"` and the count
in tabular figures and in its name). **`ReleaseEntry`** (one `<li>` of the `<ol
class="chl-timeline">` holding an `<article>` named by its `h2` `AnchorHeading` — `#v0-12-0`, a link
to itself — at the document family's h2 step: `--text-xl` / `--fw-medium`; a gutter of `<time
datetime>` (short month, `23 Sept 2026`, `nowrap`, so it fits under every font overlay) and the
version as a small solid-fill link to the release page, both `--font-mono` and spaced as text,
sticky at `--doc-sticky-top` from 768px of frame, its dot riding ONE `--hairline` spine —
`--primary` for the newest release, which also says "Latest" in words, `--text-secondary` for the
rest; the categories as inline meta text with a TRAILING `::after` middot (a wrapped line never
opens on a dot), never chips; the summary in the reading face; the body through `ContentRenderer`
against ONE page-wide anchor registry; entries `--space-7` apart). **`ReleaseGallery`** (a
responsive grid of 16:10 `--card-media-ratio` tiles, each a real link to its picture carrying
`data-chl-image="<anchor>:<n>"`, intrinsic `width`/`height`, every picture lazy (a gallery follows
its release's whole body), a required caption under the tile that also describes the link; hover the
card family's `--card-media-zoom` inside the tile's corner, press `--btn-press-scale`, both removed
under either reduced-motion channel). **`FeedPager`** (Newer / Older releases as tier-4 links with
`rel`, "Page n of m" between, rendered only for links that exist, above one `--hairline`).
**`ChangelogReleaseView`** (`/changelog/[version]`: breadcrumb, `DocumentHeader` with "Released
<time>" · version · categories — the date and the version figure in `.chl-mono`, the words around
them in the sans face — the body and gallery in a `<section>` under a visually hidden `h2` so the
body's `h3`s never skip a level, and a footer of previous / next release rows beside "All releases":
one column below `--bp-md` of frame, older left and newer right from it, each row's hover tint hung
into the margin so the text lines up with the hairline and the button). **`ChangelogNoticeView`**
(the 404 and 503 states in the same frame, one `<h1>`, one way out). The island
**`ChangelogLightbox`** is the one owner of `?image=` and the CSS carrier of every changelog page
(it imports `changelog.css` and the button sheet, and mounts even on a page with no pictures); it
draws the app's one media lightbox, `MediaLightbox` (Decision #184), which gains an optional caption
for it. Press feedback is `transform` only and removed under both reduced-motion channels; every
step is a container query on the `ui-doc` frame.

**Feedback board (`features/feedback/`, Decision #272).** One body, `FeedbackBoard`, renders both
`/feedback` (the `FeedbackPage` island) and the `?feedback=open` drawer (`FeedbackDrawer`, the
overlay family's right `Drawer` at `--drawer-w`, imported on first use by the `FeedbackHost` island
the public, profile and dashboard layouts mount; entering at `--dur-medium` / `--ease-emphasized`,
leaving at `--dur-fast` /
`--ease-exit`). The board's header is the display title (page only) with its lede and **Suggest an
idea** — the region's one filled primary (tier 3), a sign-in link for a guest; then a `TabMenu`
tablist (All · Under review · Planned · In progress · Shipped, roving tabindex) whose counts are
`--surface-2` count chips, and a Top / New `SelectButton`. On the page the All tab is the roadmap —
three solid `--surface-1` columns (Planned · In progress · Shipped) from 1024px of frame, stacked
below it — and never the drag-surface `kanban` package; in the drawer it is one list. Components:
**`VoteButton`** (a stacked `chevron-up` over a `tabular-nums` count that reserves `3ch`; a
`<button aria-pressed>` named "Upvote <title>, n votes", pressed = the brand pair with a
border-channel hover, §B.12.4; press = `scale(var(--btn-press-scale-icon))` only, `transform: none`
under both reduced-motion channels; a guest gets the same face as a sign-in link; a shipped idea
gets a borderless count, not a control), **`IdeaRow`** (unboxed — one hairline between rows, never a
card, since the drawer is an elevated panel, §B.9.2: the vote control, the title as the link that
opens the idea, a one-line reason, and one meta line — the lifecycle `Tag` (subtle, rounded:
Under review `secondary` · Planned `info` · In progress `primary` · Shipped `success`; only on a
mixed list — a roadmap column or a single-status tab already names it), then category · age as
inline middot text, each dot closing the item before it so a wrapped line never starts with one; a
refused vote's reason inline as an alert; on the page the row's `id` is its slug, the
`/feedback#<slug>` anchor the JSON-LD lists), **`IdeaDetail`** (the idea with a large `VoteButton`
and its inline refusal, an
`<address>` byline with `UserAvatar`, the team's response behind one inline-start hairline, the
status history with `--font-mono` dates, related ideas), **`IdeaComposeForm`** + **`ComposeActions`**
(title ≤ 90 with a live `tabular-nums` count, category `Select`, "What problem does this solve?",
optional details, an "Already suggested?" list whose action button reads **Vote for this instead**
/ **Remove my vote** — an action, not a toggle, so no `aria-pressed`; `aria-disabled` while in
flight — with each refusal inline, and votes announced by the FORM's own live region, since on the
page the form's Dialog makes the board inert; the contact-detail hint as you type;
the commit pinned in the drawer's or dialog's footer) and **`SentFlourish`** (the owner's "whoosh":
the `send` glyph flies off the success mark once — transform and opacity only, never overshooting,
not rendered under either reduced-motion channel; the success itself is announced by the form's own
polite live region, present before the send, and focus moves to the success heading).
Votes are optimistic through `core/vote-store.ts`; a vote that lands is announced in a polite
region, a refusal once, by its inline alert. Loading placeholders are `role="status"` regions with a
visually hidden "Loading…" (the `Skeleton`s stay `aria-hidden`).

**Routines (`RoutineSection`, `EventsSection`, `RoutineSummary`, `RoutineEntriesDialog`; Decisions
#389, #441, #442).** The `/calendar` lane holds two folding `LaneSection`s, **Routines** (one
collapsible row per routine, and New routine as the header's action) and **Events** (every entry in no
routine), in ONE scroller (`.cal-lane__scroll`) between the pinned search head and the pinned footer:
one scrollbar, the two sections scrolling together, each header sticking to the scroller's top on the
lane's solid `--surface-1` while its body passes under it. Nothing inside scrolls on its own (the
shared `.ui-lane-list`'s own overflow is overridden), an open Routines body keeps a floor of two rows'
height so a lone routine is never a clipped strip, a pick on the grid unfolds the section holding its
row before centring it, and a row held near the scroller's top or bottom edge scrolls it
(`useLaneEdgeScroll`, the board's `edgeScrollVelocity` on the block axis), which is what keeps a
routine in reach of a row dragged from far down the list. Neither fold is stored: the first frame is
the server's, both open. A routine row is a borderless tonal list row (`--surface-2` on hover or keyboard
focus, `--surface-3` and `aria-current` while it is the routine in the inspector) of up to three
controls side by side: the chevron folds it (`aria-expanded`/`aria-controls` on its `role="group"`
body), the name opens the routine in the inspector, and an `iconOnly` `text` `secondary` `sm` **+**
(`plus`, Tooltip "Add an entry", named "Add an entry to <routine>") opens the event modal on a new
entry already in the routine, on its behaviour and cadence (`routineSeed`, the join `joinRoutine` and
the modal's Routine field make), at the slot New event uses; the + shows on hover or keyboard focus,
and always where there is no hover (Decision #711). Nothing is boxed or tagged (§B.4, §B.11): a
`--pip-dot` dot in the routine's colour (solid for what holds time, a ring for what yields, as the
grid's ghost card is), the name, then a `MetaLine` `xs` (`3 entries · Available`, the count
`tabular`). An open routine with nothing in it says so in one quiet line, and its entries indent so
their dots sit under the routine's. An agenda row (`AgendaRow`: the lane and `PanelAgenda`) is the
same borderless tonal row, parted from the next by `--space-px` rather than a hairline: a dot in the
colour its card is painted on the grid (`entryMark`: the entry's accent, else the engine's state
colour; a ring where the card is an outline, a ghost or a tentative card by its amber edge; a busy
wash by its ink), the title, the day and time as a `MetaLine` `xs` in tabular figures, and any other
facts (Invitation · repeat · behaviour) as a second. The Events section's empty state says why (No
invitations · No events match · No events yet), and when every listed entry is in a routine, one quiet
line names the drop target. The two sections are parted by `--space-2` either side of the one
hairline. A lane row drags by its whole width through
`@projective/ui/dnd`, and from the keyboard by its grip, which appears on hover or focus, and always
where there is no hover. A drop target takes one inset `--primary` hairline, never a wash. On the
grid a passive card is a ghost of the solid one: the masked card's quiet wash and neutral ink, its
accent as an outline, and `--hatch-color`, with "open to bookings" in its accessible name, because a
texture says nothing to a listener. A disruptive card is unchanged. Whether an entry holds its time
is a two-way `SelectButton` shared by the modal, the inspector and New routine, and a commitment gets
the answer in words rather than a control it could only be refused on. A passive routine's inspector
ends on a `text` `secondary` `sm` **View matching session services** (`arrow-up-right` after the
label) into Session Services, never a raw underlined link or a panel, and its cadence is a **Repeats**
`ToggleSwitch` that opens the rule editor (Decision #711). Joining a routine takes its
behaviour and leaving one gives a passive entry its time back, so the hatching goes with the routine
(`joinRoutine` · `leaveRoutine`, Decision #441). A right-click on a lane row opens the grid's own
**`EntryActionMenu`** (Edit event · the colour grid · Routine ▸ · Delete event, or Open details), and
anywhere else in the lane its own rows: New event · New reminder · New routine · Add entries to a
routine…, which on a routine's row names that routine and opens `RoutineEntriesDialog` (a routine
`Select` and a filterable `MultiSelect` of the entries the reader may organise, a series once). A
lane row's double-click opens the event modal.

**Calendar import (`CalendarImportPopover`, `CalendarDropOverlay`, `CalendarImportReview`; Decisions
#325, #442).** A `.ics` / `.ical` / `.vcs` file becomes the reader's OWN entries, editable like any
other: read in the header band's Import popover, or dropped on the grid, where a held file shows the
overlay family's scrim tone over the body and one drop target in the middle (a dashed `--primary`
border, being the one interactive thing on screen; `--warning` and "That isn't one calendar file" when
the drag names another media type or several files; pointer-transparent, so the surface keeps the
drop). A midnight-to-midnight block is read as the whole days it covers, so it lands in the all-day
lane, and a `TRANSP:TRANSPARENT` entry arrives Passive (the hatched ghost). Up to `IMPORT_REVIEW_THRESHOLD` (8) entries are saved at once with a toast; a larger file opens
**Review import** first: a Meta summary line, then one row per thing the import writes — a selection
box, the title, and one Meta line of facts (`Weekly on Monday · 09:00 · 12 events · 2 Nov – 18 Jan ·
Repeats in the file`, `Already on your calendar`, `New routine: Fitness`, `Left out`), nothing boxed or
tagged. The file's own series and runs of identical entries arrive already merged into one repeating
entry; the sticky selection toolbar (on the dialog's solid `--surface`) merges rows into a repeating
entry (refused, in words, when no one rule reproduces their dates), puts them in a new routine (an
inline name field and the shared behaviour `SelectButton`), splits a series back into single entries,
or leaves rows out. The footer pins the tally and **Import N events**, and while it writes says
"Saving 40 of 120…" in a polite live region.

**The event inspector (`EventSummary`, in `CalendarPanel`; Decisions #388, #403).** On `/calendar` an
entry is read beside the grid: in the middle-nav panel from 1280px, in the panel's drawer below it.
The panel opens on Month and has no Event tab: a pick replaces the view with the entry, headed by a
`text` `secondary` `sm` **Back** Button (`chevron-left`, named "Back to Month") that returns to the tab
the pick covered and lets the entry go (`leaveInspector`). Below the Month navigator, past one
`--hairline`, sits the picked day's entries as agenda rows (`PanelDay`, Decision #725). On a team's or
business's Calendar module the panel carries Month · Events (`LaneTabs`), Events being the agenda list
the `/calendar` lane holds (`PanelAgenda` over the shared `AgendaFilters` and `AgendaRow`), since that
console's lane is its rail, split into Milestones & deadlines and Sessions & meetings with each row's
`EntityEntryMenu` (§D.10). The docked panel is `.cal-panel` on solid `--surface-1` with one `--hairline` at its leading edge
(Decision #700). Nothing is boxed (§B.4): the title, then Meta text (`Event`, or `Event · Meeting` only
once the entry has a provider or an allow-listed link (`hasMeeting`); repeat, place), the times
as a list of one-line facts each exactly `--fld-h-sm` tall, the host, then the rig: one filled
`primary` **Join Meeting** and an `iconOnly` `neutral` `outlined` copy per secret (`link`, `lock`), each
saying the outcome in its glyph, its portal `Tooltip` and a live region (the shared `CopyButton`,
`components/CopyButton.tsx`). A host's rig ends with an `iconOnly` `edit` (Edit the meeting); an
entry with no meeting gets an `outlined` `neutral` **Add meeting** (`video-camera`) in its place, and a
made room whose link is not back yet reads "… link on its way" with **Edit meeting** (Decision #700).
Then attendees (`EventAttendeePanel`), the agenda, reminders, and **Edit in Modal**. The agenda is
stored HTML through `sanitizeRichText`, never a live editor. Its heading row (`.cal-sum__head`)
carries a host's `text` `secondary` `iconOnly` `edit`, or a `text` **Add an agenda** where there is
none. The agenda's edit opens the modal on Details and the meeting's on the Meeting tab
(`openEventModal(id, tab, focus)`, Decision #711), focusing the agenda's editor with the caret at the
end or the Video meeting section's checked provider. A host's title and times are `InlineEdit`s; **the swap
moves nothing, measured to 0px**: a time's picker fills its row.
Each field saves alone, on commit, so a tumbler spin is one write. A seat that cannot edit reads the
same words with no affordance. A host also gets **Colour** (`SwatchPicker`) under the agenda. A pick
fills the panel only while the panel is open (Decision #441): with it closed, or with
`calendar_inspect_mode` on `popover`, a pick opens the engine's `EventPopoverLayer` instead, its
action slot holding Join · Open in Panel · Edit in Modal, so a click never opens the panel by itself;
a lane row or Month card, which paint no popover, use one layer the body mounts, and a pick with
nothing to anchor to docks. An open popover follows its entry as it changes. A double-click on any
entry, on the grid or in the lane, opens the event modal (`CalendarProps.onEventDoubleClick`).
**Colour, behaviour and routine are optimistic** wherever they are changed (either menu, the
inspector, an existing entry's modal): drawn at once on every view, and saved once the entry has
stayed put for 500ms (`core/debounced-writes.ts`), so a run of picks is one write; a refusal puts the
last saved value back and says why.

**The event composer (`features/calendar/components/`, `EventModal` in `create` mode, and for an
entry's host in `view` mode, so editing an entry is composing it, with its other tabs beside Details).**
A calendar entry is written in the ticket modal's chrome (Decision #700): the same panel
(`--overlay-w-full` × `--overlay-h-lg`) and header (`--space-4` padding) whether composing or open,
the tab strip in the one-hairline bar from creation (Details · Meeting · Attachments, Decision #711:
Meeting for any entry that has a room, any host's entry that can take one, and a party's entry with
people on it, `hasMeetingTab`; Reschedule joins them once anyone besides the host is on the entry or a
time is under negotiation, `hasInvitedAnyone`, and reads an empty state until there is a proposal, and
it alone opens the attendee side rail), the side rail told apart
by one `--hairline` with no tonal step (`.evm__side` transparent), and a footer with no tint of its
own. The header holds **Colour**, the title field and, in `.evm__controls`, the
entry type as a `SelectButton` radiogroup over the host's `createKinds` (on `/calendar`: Event ·
Reminder) on a solid `--surface-2` track, then Availability and Routine (Decision #711). Colour is
`EventColourTrigger`: a 24px `--radius-full` dot filled with the entry's colour (`--evm-colour`), or
the `palette` glyph on `--surface-2` inside a `--hairline-strong` contour while it takes its type's
default, opening a portalled `Popover` that holds the full `SwatchPicker` with `allowCustom`.
Availability and Routine are `EventHeaderOrganise` on the personal agenda: `sm` Selects sized to
their value (`AvailabilityBehaviorField compact` with its status dot, `RoutineSelect compact`), or for
a commitment the answer, a dot and **Busy** with a Tooltip. All three are staged on a new entry and
written as picked on one that exists (Decision #441). Below 640px the group drops to a full-width row. Choosing a kind marked `instant` collapses the range to one
instant (`end === start`) and takes the room off the form, and the When row shows a single **When**
(or, on a deadline, **Due**) picker. A host's bar draws no meta line, only the tabs. Details
is one column held to a 46rem measure (`.evm-doc--edit`, Decision #711): **When & repeats**
(`EventMetaBar timesOnly`, then `EventRecurrenceField`), the agenda, **Reminders**
(`EventRemindersField`), then **Keep this on Projective only**, separated by spacing alone. A saved
entry's Repeats is the same control when its cadence can be set (`canTakeCadence`: the host's own
on the personal agenda, nobody invited; the update door lays a first cadence down on Save), and
otherwise a sentence. **An entry in a series** (Decision #712) opens with the series' rule
(`withSeriesRule`), and stages its colour, routine, availability and the reader's alerts with the rest
(`stagedFingerprint`) rather than writing them at once, because a Save on it reaches as far as the host
picks: a `sm` `SelectButton`, **All events · This event only** (aria-label "Save changes to"), sits
ahead of Discard and Save in the footer, and defaults to All events. This event only swaps Repeats for
the sentence "Saved on its own, this event leaves its series. The rest keep repeating." A clean
working copy takes the server's copy after a save, re-mounting the form only when the entry joined or
left a series or its rule changed. Outside the modal, a colour, alerts or an inspector edit on an
occurrence reach the whole series, and a grid drag moves the one occurrence out of it. **Ctrl+S / Cmd+S** presses Create or Save changes while the modal is
on top, and holds back the browser's Save page while it is open. The Meeting tab (`EventMeetingTab`,
Decision #711) is the room, then **Invite & share**, then the attendees. The room is `MeetingRoomField`
(`components/MeetingRoomField.tsx`, Decision #700), a **Video meeting** section. Its provider is
`MeetingProviderRail`, a radiogroup led by the word **None** (`.evm-providers__word`, `data-word`,
"No video meeting"; a new entry rests on it) and then marks (Google Meet · Zoom · Microsoft Teams ·
Custom link). Each segment is named by `aria-label` plus a portal `Tooltip`, and the checked one
carries a `--primary` contour while the rest are greyscale. On None it says **No video meeting added**
(`.evm-meeting__none`). A made room is a status row, unboxed because the panel is already the elevated
surface (`.evm-roomstatus`: the provider's mark, then "{Provider} link ready" over the link in the Meta
register, truncating, or "Generated automatically on save" ⁄ "Being created…" until it lands), with a
labelled `CopyButton` (**Copy link**) and **Regenerate** (`refresh`, labelled `outlined` `neutral`), confirmed by a
`ConfirmPopup` ("the current one stops working for everyone who has it"). While the server's cooldown
holds (`EventMeeting.regenerateAfter`), Regenerate is `aria-disabled` rather than `disabled`, so its
portal `Tooltip` still says when it opens. With no account to make the room on (`roomAccount`,
`hooks/room-accounts.ts`), `.evm-meeting__connect` says so beside an `outlined` `neutral` **Connect**
that opens Settings → Integrations → Video calls over the modal (`openSettings`; the draft stays, and
`SETTINGS_CLOSED_EVENT` re-reads the accounts when it closes) and a `text` **Use a custom link instead**.
Only **Custom link** takes the Link and Passcode fields.
Teams says it needs a work or school account (ruling R4). What the modal showed is what is saved
(`roomOf`). A pasted link passes the shared allow-list (`apps/web/utils/meeting-link-validator.ts`) and
names its own provider; a Twitch or YouTube link is checked live by the server, and Save waits on that
check. A refused link is `aria-invalid` with its reason beside the field, and Create stays disabled;
from another tab the footer's gate slot is a `text` `warning` **The meeting link needs a look** that
opens the Meeting tab. **Invite & share** is the host's `EventGuestList inviteFirst` (the search, "Invite
by name, @handle or email", then the roster), with `LobbyCopyLink` (**Copy lobby link**) beside the
search once the room has a `/meet/rom-…` lobby; a custom link has none, so it offers none. An entry that
cannot take guests says why in place of the search (`inviteBlock`). A reader gets the room as facts
(provider, join link, passcode), the lobby link and the roster.
The Attachments tab's Agenda pack offers **From library** (`folder`, the Asset Picker over the modal, picks joined
once each) beside **Add attachment**, as the ticket's does. `EventRecurrenceField` (Decisions #403, #711) leads with a
**Repeats** `Select` (Does not repeat · Daily · Every weekday (Mon–Fri) · Weekly on {weekday} · Monthly
on … · Custom…), so any entry repeats without a routine; the routine inspector's `cadenceOnly` form is
a **Repeats** `ToggleSwitch`. Custom lays the rule out as the availability rule editor does: `Every [NumberInput] [Day · Week · Month · Year]`, for a weekly rule **On** as a
`WeekdayRail` (Monday first, at least one day, click or drag across the days), then an end (Never ·
On a date · After N). Beside the Repeats select an **Import from Availability template** `Select` offers the
reader's Availability templates (`withTemplates`, `useRepeatTemplates`, Decision #441): picking one
copies its days and interval into the rule, which stays editable, and the select reads back whichever
template the rule still matches; a template no single rule can follow is left out, and a Meta line
says how many. Every control writes `recurrenceRule` and reads it back. Under them, a polite
live region reads the rule as one Meta-register sentence. On Create, `seriesOf`
(`core/event-recurrence.ts`) lays the master and its occurrences onto the grid at the master's
wall-clock time, capped at `ENTRY_BATCH_MAX` and saying so. **Times stay mounted**: whether the When
row shows one picker or two follows the entry's kind (`composesAsMoment`), never its span, and an
Event's two ends stay at least five minutes apart (`core/entry-span.ts`, Decision #711): moving the
start carries the end, keeping the length (five minutes when there is less to carry), and an end
pulled to within five minutes of the start, or before it, takes the start to five minutes before it;
an Event that arrived ending at or before its start keeps both pickers, marks End
`invalid` with the reason beside it, and holds Create back. **A new entry may start in the past**: the
footer says so in a `warning` `Message` (`pastNotice`) without holding Create back — a single entry
when it starts before now, a series only when none of the occurrences it lays down is still to come.
The footer's left side is a `MetaLine` of the occurrence (date · time · length · zone,
`tabular-nums`), and the right side is Cancel (`text`) then Create (`filled` `primary`). On every event, the live status ("Upcoming in…") is
plain Meta text with no container (§B.11). Under an hour from the start it gains one `--pip-dot`
pip in `--warning`.

**The attendee row (`EventAttendeePanel`, `features/calendar/components/`; Decision #703).** One row
for the event modal's side rail, the inspector's guest list (`EventGuestList`) and the meeting
lobby. Each person is a three-track grid (`.evm-people__row`: `auto minmax(0, 1fr) auto`, centred,
`--space-3` apart): a 36px `UserAvatar`; who they are, the name in `--text-sm` `--fw-medium`
`--on-surface` (a `/[handle]` link with no underline whose colour eases to `--primary-ink` over
`--dur-fast`), a muted `--text-xs` **(You)** for the reader, and under it their part (Host · Participant
· Optional · Guest) in `--text-xs` `--text-secondary`; then their answer on the trailing edge, the word
beside its glyph in its semantic ink (Going `check` · Maybe `help` · Declined `close` · Awaiting reply
`hourglass`), so it is never colour alone. Where the host may take someone off (the inspector's guest
list; never the host's own row), a `text` `danger` `sm` `iconOnly` `close` named "Remove {name}" with a
portal `Tooltip` ("Remove attendee") follows the answer. It shows on the row's hover or focus-within,
always where there is no hover, and without a transition under either reduced-motion channel. A Meta
tally heads the list (2 going · 1 maybe · 0 declined · 1 awaiting reply). In the lobby the part line
adds the check-in, ` · Joined · 10:28 AM` in `--success` or ` · Not joined yet`, `tabular-nums`.

**The meeting lobby (`MeetLobby`, `features/calendar/islands/MeetLobby.island.tsx`,
`styles/meet-lobby.css`; Decision #703).** `/meet/rom-…` has no app shell: its route skips
`(dashboard)/_layout.tsx` (`skipInheritedLayouts`) and draws its own sticky top bar (`.meet__bar`,
solid `--surface-1`, one `--hairline` under it). The leading edge holds the `Logo` (to `/home`) and a
`text` `secondary` `sm` **Back to calendar** (`arrow-left`). The trailing edge holds the reader's zone
as Meta text beside a `globe` glyph ("London · GMT", its words hidden below 640px; a fact, never a
pill, §B.11) and `LobbyCopyLink`, an `outlined` `neutral` `sm` **Copy lobby link** whose label carries
the outcome (Copied · Couldn’t copy) with a live region for a reader who sees neither. The page is a
container (`meet`) that sets the dossier and the people side by side from 56rem of its own width
(`7fr 4fr`). The dossier, on `--bg`, leads with the status line. It is a lifecycle status, so its tone
may carry it, but always with words and a shaped mark (a ring, a filled dot once open), in `--text-sm`
`--fw-medium` `tabular-nums` with `role="timer"`, ticking each second: "Starts in 14m 20s" · "Room open
· Starts in 4m 05s" · "Room open · Live now" · "Meeting ended", open and live in `--success`. Then the
title in the display register (`--text-3xl`, `--fw-medium`), what it belongs to as a `--primary-ink`
link, a `MetaLine` (date · time · length · provider), and one `filled` `primary` `lg` **Join Google
Meet** (Zoom · Microsoft Teams · meeting; `video`). Outside the window it is disabled with the reason
under it ("Join opens at 10:20 AM."), a host's reads **Open room early**, and under it sits "Joining
records your attendance." (`shield-check`, Meta). Room details, Agenda and Agenda pack follow as
sections told apart by one top `--hairline` and the section-header register (`.meet__h`), never boxed.
Room details is a `dl` of one-line facts: the meeting link, which is the lobby's own address and never
the provider's, and the passcode, each `--font-mono` with the shared `CopyButton`. The agenda is the
sanitised stored HTML in `.evm-rich`, and the pack is `FileCard`s; each says plainly when it is empty.
The side region (solid `--surface-1`, `--radius-lg`) holds an invitee's **Your answer** (`RSVP_ACTIONS`
as `sm` Buttons, `aria-pressed`, the chosen one `filled`) over `EventAttendeePanel` titled "Host &
attendees", with check-ins. A refusal is the same bar over one `EmptyState` with **Back to your
calendar**. Every state renders through the island, so its stylesheet always has a carrier.

**`FundStageDialog` (`features/payments/components/`, Decision #197).** The client funds a whole
stage — every ticket in it nobody has paid for, claimed or not — from the stage board's money sentence
("{n} tickets need {total} to start." → **Fund stage**; the project board keeps **Fund all**, the
basket hand-off). Props `visible` (a `Signal<boolean>`), `project` (`prj-…`), `stage` (`stg-…` or
row id), `onFunded`. It renders on the shared `Dialog` at `--overlay-w-sm`: the stage name (Meta),
the server's figure (`--text-2xl`, `--fw-medium`, `tabular-nums` — never computed in the island; read
from `GET /api/finance/escrow/quote`), the ticket count, a `SelectButton` **From wallet · By card**
only when the paying wallet covers the stage (else the card alone), one `--text-secondary` sentence
on where the money sits, and one tier-1 `accent` commit (_Fund €X_ or _Continue to payment_). The card
path mounts `StripeElementPanel` (payment mode) on the escrow intent's PaymentIntent and then waits
for the webhook (`PaymentsService.waitForLock`), saying which of locked · declined (nothing charged)
· lock failed (the money is in the wallet) · still clearing happened. A stage with an unpriced ticket,
a finished stage or one with nothing waiting shows a warning `Alert` and no commit (§3 gate 11).
Copy and the method rule live in `payments/core/stage-funding.ts` (tested), shared with the wallet's
**Fund a stage** dialog, which gains the same **From this wallet · By card** choice and now lists
an individual owner's stages on their personal wallet. Not a conversion-lane control: `/projects`
routes are a workspace, not an entity view (§D.7.10). Styles `payments/styles/stage-fund.css`
(`.sfd*`), token-only, no box around static text. **Paying in one's own currency (Decision #436):**
the quote read also answers `funding` (`FundingCharge`). When it converts, the figure is the exact
charge in the payer's billing currency (`funding.charge.display`), with `FundingConversion` directly
under it. The method rule is judged in the charge's currency (`stageFundingPlan(quote, funding)`);
the card is always offered. The figure is a preview: both routes send it (`expectedCharge`) and the
press locks its quote at exactly it. A rate that moved in between is refused, re-read and restated in
a warning `Alert` above the new figure for a second press (`rateMoved`, Decision #730).

**`FundingConversion` (`features/payments/components/`, Decision #436).** The lines under a funding's
charge when its payer pays in their own currency, shared by `FundStageDialog` and
`PaidRevisionPayDialog`. Props: `funding` (`FundingCharge`), `onPayIn(currency)` (the host re-reads
the quote in that currency), `disabled?`, and `align?` (`center` under a centred figure, `start`
under left-aligned copy). It renders Meta lines (`--text-sm`, `--text-secondary`, `tabular-nums`):
`Listed at €90.00 EUR at 1 GBP = 1.17 EUR`, `Includes the 1.5% conversion margin: £1.15`, or the
server's reason when paying in their currency is not possible now. Under them sits one `link`
`Button`, **Pay in EUR instead** (or **Pay in GBP instead** going the other way), the checkout's
`PayInChoice` copy; it is a button here because a dialog's choice is not an address. All text comes
from `fundingConversionOf()` (`payments/core/funding-charge.ts`, tested), and the figures and labels
are the server's. No box. Styles `payments/styles/funding-conversion.css` (`.fund-fx*`).

**`FundingStatus` (`features/projects/components/`, Decision #169).** One ticket's payment &
work-start line (PRODUCT_MANAGEMENT §3.6): props `funding` (the server-derived `FundingStatus` from
`@projective/types/finance`, never derived in an island), `side` (`client` · `provider`),
`freelancer?`, `dateLabel?`, `compact?`, `pollSlug?` (re-reads the ticket every 3s while
`processing`), `busy?`, and the handlers `onBuyNow` · `onAddToBasket` · `onReview` · `onRetry` ·
`onStart` — a control renders only when its handler is given, except Start work, which renders
DISABLED with the sentence as its `aria-describedby` while the ticket is not funded (§3 gate 11). It
draws a lifecycle tag (a solid role fill on the `.pjd-status` recipe, §B.11.3/§B.11.6), one Body
sentence (`aria-live="polite"`, `tabular-nums`) and at most one decision's controls (Buy now `accent`
filled + Add to basket `neutral` outlined; Review / Start work brand filled; Retry from wallet
`accent`), press feedback being `Button`'s own `scale()`. `compact` is the board card's mark: the tag
alone with the sentence in a `Tooltip`, an icon-only check when funded, nothing for the states the
card's column already states. With `kind: "session"` a seat's `in_review` tag reads **Review
window** and its sentences name the 24-hour review window and the days of pending that follow
(Decision #343, ruling C2 (c); `sessionTerms.payoutHours` / `pendingReleaseDays`). Copy, actions and
the dev preview live in `core/funding-ui.ts`
(`fundingSentence`, `fundingAction`, `fundingAskSentence`, `previewFunding`); the Dev Context
Switcher's `fundingState` axis forces a state. The board's and `StageInspector`'s "needs … to
start" line reads the server's `fundingAsk` (O·WP6), never a client sum. It has ONE home per
surface: the ticket modal's footer, moved into
the Finances tab while that tab is open, status-only in `StageInspector` (prop `funding?`). The same
change adds `TicketView`'s `onBuyNow?` · `onAddToBasket?` · `onStartWork?` · `fundingBusy?`,
`TicketFinanceTab`'s `funding?`, `TicketCard`'s `side?`, the ticket chain's REPLACING `buy` frame
(`pushTicketBuy`, §B.10.9), `BuyNowTarget.ticket?` (a ticket purchase with the Payment Element in the
modal), and the Overview's `ReadyBlock` ("Ready to start?"). The freelancer's self-claim adds
`TicketView`'s `onClaim?` · `claimBusy?` (a filled **Claim ticket** in the footer actions, passed only
while `viewerCanClaim` holds, which the card's server `claimable: false` withdraws (O·WP6));
`onStart` is now offered only on a CLAIMED ticket, because Start work
on an unassigned one is a `move_ticket` the escrow sync must refuse. Decision #428 adds `inBasket?`
and `onOpenBasket?` (threaded through `TicketView`, which also takes them), and draws Add to basket
with `AddToBasketButton`; `onAddToBasket` now resolves `true` when a line landed. Decision #430 orders
the fund controls **Add to basket** (tier 4) then **Buy now** (tier 1 `accent` filled pill) at the
row's far end, Buy now's glyph a trailing `arrow-right` (a padlock read as locked), and adds `tag?`
(default `true`; `false` drops the line's own tag), `prepaidStages?` (the names of the later stages
already paid for, stated after the sentence — "Design and Build are prepaid.", `prepaidSentence`) and
`basketPicker?` (Add to basket opens it in a popover first). It exports **`FundingTag`** (the line's
tag on its own, same label, tone and dev preview) and **`useLiveFunding(funding, pollSlug?)`** (the
server card superseded by the 3s poll while `processing`), so `TicketView` reads the facts once and
shows the tag in its header beside the status badge (`.tkv__badges`, `.fst-tag.tkv__fund-tag` at the
badge's own 1.5rem / `--text-2xs` metrics; below 640px the title drops under the two badges) while
every one of its funding lines passes `tag={false}`. The Dev Context Switcher's **Prepaid stages**
axis (`prepaidStages`: Auto · None · Some · All later) previews the prepaid names
(`previewPrepaidStages`; `previewQuote` in the stage pickers). Decision #556 makes the prepaid
names everyone's (the board reads them through `projects.get_project_prepaid_stages`, ids only), so
`prepaidStages?` now carries `{ stageId, name }[]`, and adds `onRefundStage?(stageId)` with
`refundingStageId?`: on the payer's side only, one `neutral` outlined **Refund {stage}** per prepaid
stage at the end of the row (never a fill: the region's one fill stays Buy now), the stage in flight
spinning and the others waiting. `TicketView` threads it as `onRefundPrepaid?(card, stageId)` ·
`refundingStageId?`, passed by the board and the timeline, which toast `prepaidRefundNotice` and
re-read the card. The setup stage editor's price `Field` hint says how many tickets keep the price
they were prepaid at (`prepaidPriceHint`, from `StageSetup.prepaidCount`) when no lock reason
takes the hint.

**`StageFundingSelectorDialog` — retired (Decision #430).** The Decision #428 dialog that stood
between the ticket's funding line and Buy now / Add to basket is gone, with its `fund` frame
(`pushTicketFund`) and `projects/styles/stage-funding-selector.css`. Its stage list lives on as
`StagePicker`, inside `BuyNowModal` and the Add to basket popover (`TicketBasketPicker`), where any
stage the server marks `fundable` can be chosen.

**`AddToBasketButton` (`features/checkout/components/`, Decision #428).** A purchasable's Add to
basket and its persistent **In basket** state. Props `inBasket`, `onAdd → Promise<boolean> | boolean`
(`true` when the line landed), `onOpenBasket`, `label?`, `size?`, `disabled?`. Both states are tier 4
(`neutral` outlined pill) — beside a tier-1 commit, which keeps the region's one fill (§B.8.1 /
§B.8.2; tier 2 shares tier 1's fill since Decision #424, so a tier-2 Add to basket would put two
identical fills in one footer). While the add is in flight the control is `aria-busy`, not `loading`
(which disables the native button and drops focus). In basket swaps the glyph to `check` and the
label, keeps the same `<button>` (focus stays), names itself "In basket. Open your basket" with `aria-haspopup="dialog"`,
and opens the shell's basket drawer (`openBasketDrawer`, `basket-state.ts`; the basket page when no
drawer is mounted) — not a toggle, so no `aria-pressed`. A landed line settles the control once
(`transform: scale(0.94 → 1)` on `--spring-snappy` over `--dur-slow`, on the wrapper so the Button's
own press `scale()` is untouched) with a six-spark burst at its leading edge (`--space-1` dots in
`--primary` / `--accent`, `--dur-slow`, behind the button, `pointer-events: none`, `aria-hidden`).
Both reduced-motion channels drop the burst (`display: none`) and the settle (`animation: none;
transform: none`), held by `checkout/styles/basket-button.gate.test.ts`. The ticket ids the open basket
holds are `basketTicketIds` (`basket-state.ts`, from the drawer's own read). Styles
`checkout/styles/basket-button.css` (`.bkb*`). Decision #430 adds `picker?(done)` and
`pickerLabel?`: the idle control is then a `Popover` trigger (the `Button`'s `triggerRef`,
`aria-haspopup="dialog"`, `aria-expanded`, placement `top-end`, panel `.bkb-pop`) whose body calls
`done(true)` once its lines landed — the settle and the burst play then, and only then — or
`done(false)` to close.

**The payment step (`CheckoutPaymentScreen`, `/checkout/payment`, Decision #431).** One native
window scroll: no region inside the step scrolls. The main column reads top to bottom:
`CheckoutContractBanner` — unboxed text, a section-header label _Billing & delivery_ with an inline
_Change Details_ link (`?edit=1`), the recipient and one `MetaLine` (billed-to · email · address); the
settlement currency and the FX rate are NOT restated, because `OrderTotals` discloses both beside
the total — then _How you'll pay_: `ExpressCheckoutElement` first (a Meta-register label, Stripe's
buttons, and an **OR** hairline divider only while buttons can show), then `PaymentMethodChooser`,
then the monthly-invoicing action. The rail (`OrderSummaryRail`) ends in its commit region:
`PayGateNotice`, Buy Now, the reassurance line. `SpendLimitNotice` states the envelope (spent ·
limit · left) unboxed for every verdict; its refusal sentence is the session's `spend_limit` blocker,
said once in the pay notice. The step draws no tinted blocker box.

**`BuyNowModal` (`features/checkout/islands/`, Decisions #166, #404, #430, #431).** One purchase
checked out in place: a listing (`BuyNowTarget`) or the stages of one project ticket
(`BuyNowTarget.ticket`: `ticketId` · `ref` (`tkt-…`, else the id) · `projectId` (`prj-…`) ·
`onSettled?`). Host election (`host`: `lane` outranks `body`) keeps one panel per page; the board
and the timeline mount `host="body"` and open it as the ticket chain's REPLACING `buy` frame
(§B.10.9). It renders in the profile's two-column `SplitModal` at `--overlay-w-lg` (Decision #431),
its parts the checkout's own so the panel and `/checkout` cannot describe one purchase two ways.
LEFT, on the panel's own surface: `StagePicker` (a ticket only) with the escrow sentence beneath it,
then `PaymentMethodChooser` `compact` (no wallet face) — the whole column a `<fieldset>` disabled
while a commit is in flight. RIGHT, a solid `--surface-1` pane flush with the panel beside one
`--hairline` (stacked under one hairline below a 40rem container), sticky while the left scrolls:
_Your order_ — `OrderLines`, `OrderTotals` and the one `PayGateNotice` (account-level obstacles and
the chosen route's gate; a line's own obstacle stays its line's flag). The footer is the dialog's own,
so the commit never scrolls away: a quiet _Review on the full checkout_ link carrying the same
narrowing · text Cancel · one tier-1 commit (`.bnow__commit`, `accent` filled pill, `tabular-nums`)
whose leading glyph is the state — `lock` at rest, a `ProgressSpinner` while pending (_Taking
payment…_, _Confirming with your bank…_; `aria-busy`, `aria-disabled`, focus kept), then `check`
settling in on `transform: scale(0.6 → 1)` over `--dur-medium` on `--spring-snappy` (no overshoot,
removed under both reduced-motion channels) with the label _Paid_ for `SETTLE_MS` before a ticket's
modal closes (its `onSettled` runs even if the buyer dismisses during the beat) or a listing shows its
outcome. The first read draws `BuyNowInputsSkeleton` / `OrderLinesSkeleton` / `OrderTotalsSkeleton`
(`components/BuyNowSkeleton.tsx`, `Skeleton` `shimmer`, each bar in the real row's own classes so the
row heights hold); a stage change shimmers the ledger's lines and `OrderTotals pending` figures in
place. The outcome is `BuyNowOutcome` in the left column, taking focus. **Add a payment method** is a
second frame of the modal's own `createModalStack<"buy" | "add-card">`: the purchase's `SplitModal`
unmounts while `AddPaymentMethodModal` shows (one `Backdrop`), and popping back finds the new card
chosen. A ticket's stage change is `BasketService.setTicketStages` (`replaceStages`) then a session
read narrowed `?ticket_id=`, one write at a time and only the newest waiting selection sent next, so a
slower answer never paints over a newer one; the client sums nothing. Styles
`checkout/styles/buy-now.css` (`.bnow*`) over the checkout barrel and `profile-hire.css` for the
frame.

**`PaymentMethodChooser` (`features/checkout/components/PaymentChoice.tsx`, Decision #431).** ONE
`role="radiogroup"` of payment routes — **Projective Wallet** (sub: the wallet's scope noun; meta:
the balance in the buyer's currency only, `tabular-nums`; a balance held in another currency gets an
`FxBreakdown` ⓘ beside the row's radio, never inside it — `Held in USD: …` and the locked rate when
the quote converts that pair, Decision #433) · **Credit / Debit Card** (sub: the chosen card, else how many are on
file) · **Invoice** (only once monthly invoicing is arranged; sub: the statement note) — each a
compact row (`.cko-route__head`: a drawn radio dot that fills `--primary` when chosen, a registry
glyph, name and Meta sub) inside one bordered list (the control's border, §B.4), the chosen row on a
solid `--surface-2` step. Only the chosen route expands its panel: the wallet's decorative
`PaymentCard variant="wallet"` face at `--cko-plate-w` (omitted when `compact`; no `currency` code on
the checkout's face, #433 — the row and the ⓘ already say it) beside a tier-4
**Top Up** (and, when short, _Set up automatic top-ups_ and a reload note); the card route's
`CardChooser` (its own radiogroup, card facts as `MetaLine` text — only _Expired_ keeps a tag) and a
tier-4 **Add a payment method**. Every route is choosable, refused or not: a refused route's reason is
said once by the step's `PayGateNotice`, and the chosen route's radio is `aria-describedby` it
(`refusalId`). Props add `provider` and `cardId` (the `(chosenProvider, chosenCardId)` pair, so the
card route can be chosen before a card — `selectCardRoute()`) and `onSelectCardRoute`. Roving
`tabIndex` with arrows that move and select; press `scale(var(--btn-press-scale))`, `transform: none`
under both reduced-motion channels.

**`PayGateNotice` (`features/checkout/components/`, Decision #431).** The ONE statement of why
payment is off, set directly beside the disabled commit on `/checkout/payment` (above Buy Now in the
rail's commit region) and in Buy now's ledger: an unboxed `InlineNotice` (lock glyph in
`--text-secondary`, `--on-surface` text, no fill, no border) with one line per blocker in the
server's own words; a line-scoped blocker links to its row on the basket step (_Fix in basket_). Its
`id` is the commit's `aria-describedby`. It replaces the payment step's tinted blocker box and its
translucent "Pay is off until…" box; `CheckoutBlockers` is retired.

**`DeliveryTermsNotice` (`features/checkout/components/`, Decision #488, ruling A8).** The required
disclosure above Buy Now whenever a paid line is a digital product: an unboxed `InlineNotice` (the
non-refundable-once-downloaded sentence, `DELIVERY_TERMS_COPY`, pending counsel) and one unticked
`Checkbox` whose sentence is its `<label>`. Buy Now stays disabled, `aria-describedby` this block,
until it is ticked, and an express wallet button refuses with the same reason. Contained only as a
required disclosure (§B.11); no fill, no border. A confirmation download line of a several-file
bundle is one outlined `cko-order__act` link per file plus "Open in Purchases" (`DownloadAction`).
`/files?source=purchases` (`PurchasesView`) composes roster pieces only: `MetaLine` facts, a
`Tag` for a refunded purchase's lifecycle status, `InlineNotice` while files are prepared, and
outlined neutral Download links — rows separated by one hairline, never cards. A source-code purchase
adds **Install with npm** (`RegistryAccess`, Decision #656): a `MetaLine` of the package and version,
token rows (the name over a `MetaLine`, a danger text Revoke that a `ConfirmDialog` confirms), a
one-line form (`InputText` and an outlined neutral **Make a token**), and the shown-once `.npmrc` lines
in its one tinted surface, a copyable `<pre>` with **Copy the lines** and **Done**.
`/files?source=shared` (`SharedWithMe`, Decision #570) is the same shape: per file one `MetaLine` (who,
through what, level, date, size) and one outlined neutral **Open** link to the inspector, hairline rows.
A tier drop that would stop share links (409 `links_would_stop`) is confirmed by a `ConfirmDialog`
(danger accept "Stop the link(s)…", reject "Keep it shared") from the Access tab and the hub's privacy
control, and in place inside `ShareDialog` (`.fsh-confirm`: a warning `Message` and the same two
buttons), which is already the one dialog up.

**`CommitAcceptanceDialog` (`features/legal/components/`, Decision #534, LG3).** The first-commit
ask: a `Dialog` (`--overlay-w-sm`) that a claim or funding host opens when its door answers 409
`legal_acceptance_required`. It stacks over a funding dialog (the overlay stack keeps it top-most).
Its body is one `--leading-relaxed` lead sentence and one unticked `Checkbox` whose `<label>` reads
"I accept the {IP Transfer Deed | Escrow Terms} v{version}", the title linking `/legal/{slug}` in a
new tab. The version is the refusal's, never the client's. The footer has a text **Cancel** and one
fill, disabled until ticked: **Accept and claim** (teal) or **Accept and fund** (accent pill). Accept
closes the dialog and hands the host `{ [document]: version }`, and the host runs the same commit
again. Props: `request` (`Signal<LegalAcceptanceRequired | null>`, set back to `null` on close) and
`onAccept(stamp)`. Hosts: `ProjectBoard`'s claim, `FundStageDialog`, the wallet's Fund escrow dialog
and `PaidRevisionPayDialog`. It is contained only as a required disclosure (§B.11), with no fill or
border of its own.

**`StagePicker` (`features/checkout/components/`, Decision #430).** Which of a ticket's stages to pay
for — the one list `BuyNowModal` and `TicketBasketPicker` share. Props `quote` (the server's
`TicketFundingQuote`), `selected` (`Signal<readonly string[]>`), `onChange(next)`, `disabled?`,
`idPrefix`, `labelledBy`. A stage the quote marks `fundable` gets a `Checkbox` (its name a
`<label for>`, its phase note the `aria-describedby`); a finished, held or prepaid stage is a static
row with a `check` mark and its phase as Meta text — no chips (§B.11). Notes: _Held in escrow as soon
as you pay_ · _Prepaid now · held when the ticket reaches it_ · _Paid when the ticket reaches it_ ·
_Held in escrow_ · _Prepaid · held when the ticket reaches it_ · _Finished_. With two or more
fundable stages a **Select all stages** `Checkbox` leads, `indeterminate` (`aria-checked="mixed"`)
while partial. Prices are `Amount` over the quote's `MoneyView`s; `PREPAY_TERMS` shows while a later
stage is ticked; a blocked quote shows `TICKET_FUNDING_BLOCK_SENTENCE`. Rows are one subgrid
(control · name and note · price) so checkbox and static rows align; below a 20rem container the
price drops under the name. The model is `checkout/core/stage-picker.ts` (pure, unit-tested);
styles `checkout/styles/stage-picker.css` (`.stp*`), token-only, nothing boxed.

**`TicketBasketPicker` (`features/checkout/components/`, Decision #430).** The Add to basket
popover's body for a ticket listing more than one stage (`needsStageSelector`): props `project`,
`ticket`, `onConfirm(stageIds) → Promise<boolean>`, `onCancel`, `preview?`. It reads the ticket's
quote, opens on the stage the ticket is funded in, and ends in a hairline foot: Cancel (tier 5
`text`) · **Add to basket** / _Add N stages_ (tier 1 `accent` pill, the overlay's one fill,
`aria-busy` while in flight). A one-stage ticket adds straight away. Styles in `stage-picker.css`
(`.stbp*`).

**`OrderLines` · `OrderTotals` (`features/checkout/components/`, Decision #430).** The order
summary's lines and arithmetic, extracted from `OrderSummaryRail` so the rail and `BuyNowModal`
print one implementation. `OrderLines` (`items`, `empty`, `lineIdPrefix?`): thumbnail, title, the one
detail line, one `Amount` per line, and a closed line's `unavailableReason` as a warning flag on the
line itself (`.cko-rail__flag`, its figure muted). `OrderTotals` (`view`, `id?`): Items, seller and
promo discounts, the fee disclosure (`feeDisclosure`), tax, a contribution only once the server added
one, the Order Total with its ISO code, and — when the charge is in another currency — one meta line
under it, `Charged in USD`, beside an `FxBreakdown` ⓘ (Decisions #153, #433). Every figure is
single-currency (`hideOrigin`). Both compute nothing. When the charge is converted into the buyer's
own currency (`buyerCharge.quote`, Decision #435), the display Order Total and the disclosed margin
(`{marginLabel}`: `1.5% conversion margin` · `£1.15`) become two ordinary rows, and the hero row
is **You pay**. That row holds the exact charge (`Amount exact`, hero), its ISO code and the
conversion `FxBreakdown`. Under it, flush with the row's end, sits one meta line, `Listed at €90.00
EUR at 1 GBP = 1.17 EUR` (`.cko-rail__listed`). The hero is therefore always the figure the card is
charged, matching Buy now's label, and the `Charged in` line is not drawn. **`PayInChoice`**
(`components/PayInChoice.tsx`) sits under the block in the rail only: a tier-4 `--primary-ink` link,
_Pay in EUR instead_ / _Pay in GBP instead_, to the payment step's other `?pay_in=` address. When
paying in the billing currency is not possible now, the server's reason is shown as meta text
instead, and nothing at all is shown when the conversion is simply switched off.

**`FxBreakdown` (`features/checkout/components/FxBreakdown.tsx`, Decision #433).** The ⓘ beside a
figure the buyer reads in their own currency but is charged (`kind="charged"`) or held
(`kind="held"`) in another. It is a 1.5rem `<button type="button" class="cko-fx-trigger">` named "View
currency and exchange rate breakdown", holding `Icon name="info" size="xs"`, with press `scale()`
only. It sits in a `Tooltip variant="surface" toggleOnPress`, so a tap opens it and the
`--z-tooltip` portal keeps it clear of the Buy now modal's and the sticky rail's clip boxes. The panel
holds `fxBreakdownLines()` (`core/checkout-model.ts`, unit-tested): `Charged in USD: US$1,220.00`
(lead, `--on-surface`), `Rate: 1 USD = 0.7874 GBP (locked 1 Aug 2026 00:00 UTC)` only when the
quote converts that currency, and, for a charge, "Your bank may apply its own conversion fee." All
of it is the server's strings. The same sentences are always in the DOM as the trigger's
`aria-describedby`. `pending` shuts the panel and marks the trigger `aria-disabled`. With
`conversion` (Decision #435) the panel holds `conversionBreakdownLines()`: `Charged in GBP: £78.07`,
`Listed at €90.00 EUR`, `Rate: 1 GBP = 1.17 EUR (locked …)` and `1.5% conversion margin: £1.15`.
There is no bank caveat on this path, because the card is charged in the currency the buyer pays
in. `ConfirmPayDialog` states the converted charge as a visible `Charged in USD` row instead,
because it is the moment of consent. With a conversion quote, the dialog's hero figure and its
`Pay …` button are the exact `buyerCharge` with its listed `reference`, and the margin is its own
row. `OrderTotals pending` (Decision #431) swaps every figure for a shimmer `PendingAmount` on the
figure's own money line box (`aria-busy` on the block), so a recompute never shows a stale amount
and never moves a row. `OrderSummaryRail` (both focus steps) never scrolls inside itself: it lists
three lines and folds the rest behind a tier-4 **Show all N items** toggle, its head is the
section-header register with a tier-4 **Change** link, and its column pins under the top bar only
when the viewport is at least 40rem tall, so a rail taller than a short window scrolls with the page.

**The ticket modal's create pane, stage rows and footer (Decision #414).** A ticket being CREATED
composes its stages in the side pane beside the Details tab — the pipeline list (`TicketStagesTab`,
titled "Stages") drilling into `StageInspector` (`nav="back"`: a ghost back arrow, "All stages") — so
the brief and task list on the left and which stages and each one's settings on the right read in
one view; it has no Stages tab while that pane exists (`stagesInPane`), and its stage count is a
figure, not a way in. A saved ticket keeps Recent activity in the collapsible pane beside Details and
the Stages tab with the inspector beside it (`nav="close"`). Below 900px (`useMediaQuery`, where
`.tkv__side` is hidden) the Stages tab returns on both postures and the inspector replaces the list
inside it. A press on a stage card selects the stage and moves focus into the inspector (one
macrotask later); the selected card is a solid `--surface-2` with its name one weight step heavier
(`--fw-semibold`) — fill and ink only, no leading mark (#330; the `::before` bar is retired,
Decision #425). The card's intensity chip became Meta text — a lock
glyph with `LOCKED_INTENSITY_HINT` on a stage sold at one fixed intensity — and the Details tab's
stage pills became a `.tkv-stagesum` Meta line (`Name £x · Name £y`, §B.11), omitted beside the
create pane. The inspector's intensity `Select` names each option's price (`Low (0.75×) · £240`, or
the seller's tier price), a fixed stage reads its intensity as text, and a stage **Due date**
`DatePicker` sits beneath it with its rule behind "?" (`HintPopover`); it and the meta bar's Due are
withdrawn while the engagement does not allow deadline bonuses (`BoardPage.dueDatesEnabled`, #425).
A read-only field (a fixed intensity, a locked due date, how a stage runs) keeps the label-over-value
shape of the controls beside it (`.tkc-readout`, `--text-sm`), never a Fact grid. The meta bar's intensity
options print their price multiplier (`Low (0.75×)` · `Standard (1.0×)` · `High (1.5×)`) — the
owner's brief, amending this surface's "intensity is never a number" — and read as locked text when
every stage is fixed; its Due reads, rather than offers, the latest stage date on a multi-stage
ticket (`ticketDueMode`). The footer is `TicketFooter`: a leading money-and-metrics group and a
trailing status-and-actions group ordered by `justify-content` (§B.8.6 — the `--spacer` span is
gone), on the panel's `--surface` like `ProjectCreateModal` and `SubmissionReviewModal`, with
**Create ticket** tier 2 `structural`. The scrim (`Backdrop` → `useBackdropPress`), Escape and the ×
all dismiss through one guard that asks before unsaved work is thrown away (`ConfirmDialog`, Keep
editing as the reject); Cancel and Discard changes stay direct. The title field takes the heading's
`--fw-semibold`, and the active tab's count pill a solid `--surface-2` (was a translucent `--primary`
wash, §B.11.6).

**The ticket modal's stage cards (Decision #420).** The stage pane speaks the Kanban card's
language: each stage is a `StageCard` — a solid `--surface-1` on the region's `--surface`,
`--radius-base`, `--elevation-low` resting and `--elevation-medium` on hover, no outline — whose
whole surface is the drag handle and the single tab stop (#94), with no numbered rail, no grip and no
remove button. Its body reads like `TicketCard`: the name, then one Meta line (`Step n` ·
intensity · due) ending in the price (`tabular-nums`). Two zones split by one hairline hold the
cards: **Included in this ticket**, one row per step, and **Available project stages**. A step whose
stages run in parallel is one row of side-by-side cards (`.tkc-band`, a `repeat(auto-fit,
minmax(10rem, 1fr))` grid that stacks when narrow) under a Meta label `Step n · In parallel` with a
trailing hairline — no container, no tint — and its cards drop `Step n` from their own line (#425).
A pointer drop is read against the pane, not a target: anywhere below the divider takes the stage
out, anywhere above it lands on the step rows (a row's top / bottom 30% is the seam before / after
it, its middle runs the stage in parallel with that step). A press selects a stage in either zone;
Shift+click, a middle click, Shift+Enter and the card's `+` / `−` add or remove it. That `+` / `−`
is a full-height control in a reserved end gutter, sliding in on hover / focus (`--spring-standard`,
static under reduced motion, always shown under `(hover: none)`), press `scale()` only, not a tab
stop. The drag ghost is a `DragOverlay` at `--elevation-high`. Every card carries one `ActionMenu` —
a hover/focus-revealed `…` in its top corner and the same rows on right-click (#222) — with
Configure stage, Move up / down, **Run in parallel with ▸** (every other included stage; the pick
joins this card's step, its old step kept together), **Run sequentially** (while it shares a step)
and Include / Remove from ticket, a refused row disabled with its reason. The inspector's **Runs**
(`SelectButton` Sequentially / In parallel, then a `MultiSelect` of the stages it runs alongside)
sets the same thing. A ticket keeps its last stage, and a claimed ticket's stages all lock with
their reason (#291).

**Presence must never depend on a frame.** Every panel's resting CSS is `opacity: 0`, corrected only
by `[data-state="open"]` — so the enter flip in `usePresence` (and the initial focus move, and the
Toast enter class) carries a timer watchdog beside its `requestAnimationFrame`. A hidden or
throttled tab never services rAF, which previously left a mounted, scroll-locked, focus-trapped,
**invisible** modal that never repaired itself. Reduced motion opens in the same commit and skips
the frame entirely. The same rule governs CSS: the Toast countdown animates `transform: scaleX()` on
a statically full-width bar, never `inline-size`, so a frozen animation clock cannot leave the bar
claiming a timer that has already expired.

**Collision + boundary model (`useFloating` / `useEdgeDetection`).** Anchored overlays resolve in
three layers: (1) **viewport flip/clamp** — flip to the opposite side when the preferred one lacks
room, then clamp on-screen (minus `padding`); (2) **higher-level nav avoidance** (`avoid`) — a hard
constraint keeping the panel clear of primary layout chrome (the site sidebar, the header), shifting
it away (a left sidebar pushes it right); (3) **lower-level allowed overflow** (`allowOverflow`) —
the panel may spill past the named viewport edges into subordinate regions (a header search dropping
into the body/middle-nav). `avoid` accepts CSS selectors (re-measured on every reposition so
collapsed/expanded/dragged chrome stays honoured), refs, or rects. `useFloating` is the
ref-consuming engine `Popover`/`Tooltip` compose (both now take `avoid`/`allowOverflow`);
`useEdgeDetection` is the ref-owning facade a feature reaches for to hand-roll a dropdown, returning
`{ triggerRef, ref, style,
placement, … }` to spread onto a panel carrying the `.ui-anchored`
primitive class (fixed + `--float-*`), so ancestor `overflow: hidden`/`clip` never truncates it.

Timeline / Gantt additions (root CLAUDE.md §8 Decision #91): one NEW sub-path **`@projective/ui/gantt`** — the
high-performance Timeline / Gantt engine, and the reuse point for every surface that lays work on a time axis: the
project timeline (`/projects/[id]/timeline`, one lane per stage), a stage's timeline (`/projects/[id]/[channel]/timeline`,
one lane per ticket), the ticket modal's **Timeline** tab (one lane per required stage, steps from the execution bands,
links band to band), and the calendar's fourth view mode, **Timeline** (`CalendarViewMode` gains `timeline`;
`components/TimelineView.tsx` is a pure MAPPING from the calendar's events onto the engine's lanes — one per event KIND —
and from the engine's gestures back onto the calendar's own `onOpenEvent`/`onQuickCreate`/`onExpandCreate`/`onMoveEvent`/
`renderEventActions`, so a host that wired the calendar gets the view for free and there is no second vocabulary for
"an event was opened"). It follows the Week grid's architecture exactly — tiered rendering (HTML chrome, ONE immediate-mode
canvas stage, a parallel accessible layer), a signal store that bypasses the VDOM, a swatch-reading theme bridge, sync
paint in a layout effect with no frame ever REQUIRED (every rAF loop is decoration over geometry that is already correct)
— and reuses the calendar's pure modules rather than copying them: its zoned-time matrix (`core/time.ts`),
`toCanvasColor`/`fitText`, the lever physics (`joystickVelocity` drives fly mode), the momentum constants and the
`packages/ui/core/motion.ts` springs. Nothing on it is fabricated: the DATA layer is a projection over the board
(`@projective/types/projects/timeline.ts` — `buildProjectTimeline`/`buildTicketTimeline`, pure and total, pinned by 14
tests), a stage with no scheduled window is an empty lane, a ticket with no date is counted in its lane's caption and
drawn nowhere, and a claimed ticket with no due date is a milestone at its claim rather than a bar to an invented end.
Two positions are flagged rather than silently taken: the viewport declares `touch-action: none` because the brief
mandates native pinch-to-zoom of the time scale, which reverses the calendar's logged WCAG 1.4.4 position that two-finger
gestures belong to the browser (Decision #75(c)); and the brief's `MobilePopup` names no primitive in this package, so the
mobile popover is a bottom-sheet `Drawer`.

AvailabilityScheduler additions (Decision #217, work order C10): `@projective/ui/calendar` gains the rule-based
availability editor of `flows/CATALOGUE_REBUILD.md` §5.4 as a compound component,
`AvailabilityScheduler = Object.assign(Root, { PresetBar, Toolbar, WeekCanvas, MonthPreview, RuleList, RuleEditor,
Issues, ShortcutSheet })` in `calendar/islands/availability-scheduler/`. `packages/ui` never imports
`@projective/types`, so the preset, rule, band, occurrence, explanation and issue shapes are structural mirrors and the
engine is injected (`SchedulerEngine { evaluate; explain; describe; validate; parseRRule; draftToRRule }`) — the Gantt
adapter precedent. State is one signal over a pure `reduce(state, action)` (undo depth 50); `createSchedulerStore`
projects the plan's signals and commits every draft change through `onChange`. `WeekCanvas` draws the active weekly
`add` rules as a `role="grid"` (7 days × 96 quarter hours, `aria-activedescendant` cursor, bands as named buttons
"Wednesday, 06:00 to 12:00, working hours, rule: …"); an edit to a band edits its RULE, so a band of a Mon–Fri rule
moves on all five days, and a cross-day move forks one band of a split shift into its own rule. Overnight drags are
stored as two bands joined by a continuation mark. The keyboard map is the pure `keyToAction(event, state, context)`;
a polite live region announces every create, move, resize and delete. `MonthPreview` shows evaluated band bars and
a summary per date and opens `explain()` in a `Popover` on click or Enter (not on hover: the popover traps focus).
The block sizes from its container (`.ui-avsched-scope` carries `container-type`; two columns from 64rem), so it
works unchanged inside a `Dialog` or on a page. Working bands are `--surface-3` with a `--outline` edge, call bands an
`--accent` tint with a 45° hatch, blackouts a crossed hatch; the drag ghost's `--avsched-ghost-opacity` reads
`--fld-loading-alpha` because the theme engine emits no state-layer alpha. The package has no component gallery, so
there is no demo entry; the two hosts (a full-height `Dialog` and the item workspace) land in work order C13.
Hosting rules, verified in a browser: render `Root` inside an app island (its `engine` holds functions, which cannot
cross an island boundary as props), and put the whole `Root` inside a `Dialog`, never only its parts — `BodyPortal`
mounts overlay content with a separate `render()`, so context does not reach a part portalled away from its `Root`.

The availability modal (Decision #329) adds four parts and re-weights the existing ones. `Studio` lays the
scheduler out as three `Splitter` panes — a side pane (`--surface-1`) of templates, settings and rules, the
main pane, and a detail pane (`--surface-1`) that exists only while `editing` is set, so closing a rule hands
its width back — and stacks them below a 48rem container. `Library` lists the owner's templates as rows of
name plus one `--text-secondary` meta line (`Default · Profile · <service>`), a solid `--surface-3` fill on
the open one and a `--warning` dot for unsaved edits; its add button opens the starting points in a `Popover`.
`Details` holds the name, the Default switch (its reason behind a `HintPopover`, locked on the saved default),
the zone as meta, the binding line and an icon-only danger Archive behind a `ConfirmPopup`. `Calendar` is the
`/calendar` engine itself (`hideHeader`, `hideSidePanel`, `directOpen`, a host-owned `zoom` signal driven by a
`CalendarZoom` ruler in its own bar) fed by `engine.evaluate()` over 42 days before to 84 after the focus.
Availability is one layer (Decision #408): every span is working hours, drawn in the swatch its rules share,
else the solid `--cal-ev-hours` fill (none, or rules that disagree); a drag on empty time is `createBand`, a
span opens its rule, and a span of one weekly rule drags to move its band. `RuleList`, `Issues` and `RuleEditor` are icon-first —
add, pause/resume, delete, edit, add time, remove time and close are icon-only with `Tooltip`s — and `Issues`
renders nothing while clean. Inside `.ui-avsched-scope` ghost and link buttons and the selected `SelectButton`
segment take `--on-surface` ink rather than `--primary`. The reducer gains `setDetails` (name, default) as an
undoable draft edit.

The rule editor on the token contract (Decision #379). `RuleEditor` composes `@projective/ui/fields`
controls only, every one on the `bare` surface (no resting border or fill, a tint on hover, the field
halo on keyboard focus); no `InputMask` and no `SelectButton` remain in it. It reads top to bottom as
its sentence does: **Repeats** `Every [NumberInput] [Select]` over Day · Week · Month · Year ·
Doesn't repeat, the interval running as far as the recurrence contract does (days 1–30, weeks 1–8,
months 1–12, years 1–10, Decision #381) and the unit pluralised in the trigger's `valueTemplate`;
every single day stays a weekly rule on all seven days, read as Day while the editor was asked for
it, and only a wider gap is a `daily` rule, which draws no On row. **On** is the unit's own shape — a
`WeekdayRail` for a week, for a month a Select between Dates of the month (a seven-column grid of the
rail's discs, 1–31 then Last, keeping any stored value it does not draw) and A weekday of the month
(`The [First…Last] [weekday]`), `[day] [month]` for a year, a `DatePicker` for one date. **Skip when
it falls on** is a `WeekdayRail` with `min={0}`. **Times** are two time Selects per band on the
grid's snap (`0`…`1440`, `24:00` included, an off-grid value kept so the trigger names what is
stored); moving a start past its end carries the end. **Effect** stands alone (Decision #408 retired
Layer; choosing Remove clears a price and a colour), and Starts · Ends (`DatePicker`, Ends empty for
never, bounded by each other) are an auto-fit pair; the Label is a bare `InputText`, then **Colour**, a
`SwatchPicker` (`sm`) for any rule that adds hours. The rule's **Call price** — a bare `MoneyInput` in
the host's currency whose meta line names the inherited call price, empty to inherit — drawn only while
the host passes `pricing` (always, since paid calls are booked: SCH-WP6), the raw RRULE and the replace Priority sit in a
closed **Advanced** `<details>` above a single hairline. A colour shows in the rule list as a small dot
before the rule's sentence. Field labels are the meta register, under the editor's section header. The weekday order
everywhere — the rail, the weekday Select, the range calendar's first column — is the Root's
`weekStartsOn`, which hosts derive from the viewer's `org.user_preferences.locale`
(`firstWeekdayOf`, `@projective/types/org`: a CLDR region table, not `Intl.Locale#getWeekInfo`, so a
server render and every browser agree).

Right-click on the scheduler (Decision #380). `AvailabilityScheduler.Calendar` takes `onContextTarget`, the engine's
report in rule terms (`SchedulerContextTarget`: the rule a span came from, or an empty slot's weekday and minute, the
minute `null` for a whole Month day); each `RuleList` row carries `data-rule-id`. The reducer's `addRule` takes an
optional `day` and `minute` (an hour from that minute, clamped to end by midnight; else 09:00–17:00 on the cursor's
day) and gains `duplicateRule` (a copy after its source, opened in the editor) — both one undoable step. The menus
themselves are the app's: `/calendar?view=availability` binds `ActionMenu` surfaces to the grid, the panel and the
lane (`features/calendar/components/AvailabilityMenus.tsx`).

Preview bookable slots (Decision #702). `CalendarProps.slotMarks` (`CalendarSlotMark`: `start` · `end` · `open`) is a
canvas paint layer. `buildSceneSlots` places each mark in its day column (`GridScene.slots`) and `paintSlots` draws it
after the cards: an open slot is a solid `--info` capsule at the column's trailing edge, and a held one (taken, or a
group session that is full) is a hairline outline of the same capsule. Both sit on an `--on-info` halo, so they read
over a card. Every measure (colour, halo, stroke, width, inset, gap, radius) is read from the always-rendered
`.cal-grid__swatch--slot` probe, so the layer is token-only. The Week canvas draws the marks in its one pass. The Day
timeline adds a second `aria-hidden`, pointer-less `GridCanvas` (`.cal-grid--slots`) above its HTML cards. Nothing
animates, so neither reduced-motion channel has anything to remove. A mark has no name, so the host speaks the layer:
`AvailabilityScheduler.Calendar` takes `slotMarks` as a `ReadonlySignal`, and the availability studio pairs it with a
polite count and a visually hidden list of times per day. The switch ("Preview slots", a `ToggleSwitch`), a `Select`
of bookers where more than one books the template, and the meta count sit on the footer band's leading edge
(`AvailabilityFooter`). The engine's host-sync effects for `view` and `focus` compare with `peek()`. An effect flushed
at the start of a re-render runs inside the host's signal tracking, so a `.value` read there subscribes the host to
the engine's own signal, and the next write loops.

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

### C.2 Engineering guidelines (merge-gated)

- **Zero framework libraries.** Raw, native, high-performance **CSS via strict BEM** only. No
  Tailwind, no CSS-in-JS, no UI-library dependencies. (Sole exception: the Part A.2 theming engine.)
- **Signal-first reactivity.** `@preact/signals` for local state; islands are "dumb" (no direct
  Supabase/DB — `fetch` internal routes only), per `SYSTEM_ARCHITECTURE.md` §2.
- **Token-only styling.** Components read `var(--*)`; never hardcode a hex, radius, duration, or
  shadow. This is what makes the package portable and theme-adjustable.

### C.3 Responsive fluidity

Every component works on **Desktop / Tablet / Mobile out of the box** using **fluid** rules —
`clamp()`/`min()`/`max()` for type & spacing, container queries where a component must adapt to _its
own_ box rather than the viewport, and CSS Grid/Flex. Breakpoint tokens: `--bp-sm 480`,
`--bp-md 768` (the modal→bottom-sheet swap point), `--bp-lg 1024`, `--bp-xl 1280`.

### C.4 Media asset infrastructure

- **Open-source fallbacks.** Placeholders/fallbacks map to external open registries (e.g.
  **Unsplash** `https://images.unsplash.com/...` for imagery/video streams). Fallback source URLs
  are centralized in `packages/ui/system/asset-registry.ts`, never inlined per component.
- **Stored asset bytes come through the proxy, at a tier (Decision #162(A)).** A file thumbnail,
  tray item or preview resolves its address with `assetMediaSrc(asset, tier)` /
  `assetMediaSrcset(asset)` (`apps/web/features/files/core/asset-media.ts`) and draws through
  `ProgressiveImage` with `assetPlaceholder(asset)` (the stored BlurHash): `sm` (320px) for grid
  cells, table rows, trays and rails, `md` (1280px) for chat bubbles, the original or `lg` on a
  canvas. A row without stored bytes (a fixture, a web link, a connector file) falls back to its own
  URL; a storage host never reaches the markup.
- **Aspect-ratio enforcement (strict).** Logos, user avatars, and org/branding marks use the
  `AspectRatio` primitive with two enforced variants (resolved 2026-07-12 to match `PRODUCT_SPEC.md`
  §Visual Identity — the SSOT): **1:1** (icon-only — favicons, avatars, profile placeholders) and
  **7:2** (wordmark — primary header navigation / branding marks). The earlier "3:1" figure from the
  brief is superseded; 7:2 is the actual wordmark lockup geometry. The canonical lockup is
  `static/logo-wordmark.svg` (700×200, Decision #668): the unchanged mark beside "Projective" as
  outlined paths in Poppins at 550, whose i/j dots are the mark's bowl in miniature and whose `t`
  and `r` share one 31° shear, the cap-height sized to the bowl and centred on the mark. In the app a
  brand slot composes it as `Logo` + `Wordmark` (`apps/web/components/`) at one `block-size` with
  no gap, because the wordmark's viewBox is drawn in the mark's 485-unit space with the lockup's gap
  built in; the mark takes the slot's `--primary` (or `--on-primary`) and the word `currentColor`.
  Keep the lockup at least 24px tall: the 7:2 frame leaves the word a 7px cap at 20px.

### C.5 Performance-first Tables & Charts

- **Virtualization primitives.** Infinite-scrolling panes virtualize rows (1D) and masonry (2D):
  gap-detection data manager + `ResizeObserver` variable heights + `@preact/signals` `batch()` (the
  existing Data package architecture, re-homed under `display`).
- **Intelligent SVG ↔ Canvas switch.** Complex charting grids (**Gantt**, **Pipeline flows**) switch
  between **SVG** (few entities: crisp, stylable, accessible) and **high-density HTML5 Canvas**
  (large datasets: no DOM bloat) based on a **performance metric** (entity count threshold +
  measured frame budget). A `theme-bridge` resolves `var()`/`calc()` colors to numeric values for
  the canvas/WebGL engine so charts recolor instantly when the theme shifts (§B.5). **Engine
  (resolved):** tiered **D3 (SVG/math) → Canvas2D → PIXI/WebGL**, escalating by density — see §B.5.
- **Shipped tiers (Decision #217(m), 2026-10-14).** The SVG and Canvas2D tiers are built in
  `@projective/ui/display/charts` (`AreaChart`, `FunnelChart`, `HeatmapGrid`, `Sparkline`, with
  `StatTile`). A chart renders SVG while its entity count is under `DEFAULT_TIER_POLICY.threshold`
  (2,000) and switches to native Canvas2D past it, or after two consecutive SVG updates measured
  over `budgetMs` (8 ms; the first mount is never measured, because its commit carries the whole
  page's hydration). Both tiers draw the same `d3-shape` geometry and meet the same figure, caption,
  hidden-table and keyboard contract; canvas colours resolve through the theme-bridge and re-resolve
  on any theme attribute change. PIXI/WebGL stays reserved for the densest engines and is not used
  by these charts.

- **The DataTable virtualizer (Decision #224).** `useTableViewport` windows rows against the page or
  a scroller (a dialog's list passes `virtualize={false}`, Decision #67). Fixed heights are
  arithmetic; measured heights live in a Fenwick tree (`core/table-metrics.ts`), so one
  measurement and one offset lookup are O(log n), and a row above the fold that grows scrolls the
  page by the same amount, so nothing in view moves. A fixed height may be a signal: a zoom step
  rescales the scroll so the same row stays under the top edge, and rows are placed by
  `translateY(var(--dt-i) × var(--dt-row-h))`, so each spring frame writes one variable and
  re-renders no cell. Rows are class components that skip re-rendering unless what they show changed;
  the visible range is written only when it changes; the next page shows skeleton rows at the real
  column widths, so nothing shifts when it lands.

### C.6 ARIA & context isolation

- **Comprehensive ARIA.** Every interactive element ships correct `role`, name, state, focus
  management, and keyboard model (Dialog traps focus + `ESC`; Menu/Combobox roving tabindex; Tabs
  arrow-key model; etc.). ARIA is a merge gate, not a follow-up.
- **Nested `<DesignSystemProvider>` / `DesignSystemContext`.** A nestable context exposes the
  **active layout configuration tokens** (current mode, seed, `--radius-scale`,
  `--shadow-intensity`, a11y flags, breakpoint) so components read live config dynamically. Nesting
  scopes a subtree to a different theme (e.g. a always-dark preview pane inside a light app) by
  writing that subtree's custom properties — see §D.3.

---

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
   seams.
3. **Mobile Guest** (`< --bp-md`) — compact glass header (icon mark · centered search ·
   veggie-burger → blurred side drawer of megamenu accordions); the `GuestShell`'s floating side nav
   and sub-header **drop** (header + full-bleed body only). _[Phase 2/3]_
4. **Mobile User** (`< --bp-md`) — glass header (centered search · Messages · Notifications · avatar
   → account sheet) + a persistent bottom utility nav. _[Phase 2]_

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
100dvh`, **no** `overflow` cap) and the **browser window** owns the single main
scrollbar. The chrome stays put by **pinning to the viewport, not by locking the document**: the top
bar is `position:
sticky; top: 0`; the global sidebar and the middle-nav lane are `position: sticky`
just below the top bar (`inset-block-start: var(--shell-topbar-h)`), each capped to the remaining
viewport height with its **own** internal overflow (`.ui-shell-sidebar__items`,
`.ui-splitter__body`) so a tall rail scrolls inside itself rather than lengthening — or scrolling
away with — the page.

> **The two rails express that cap differently, and the difference is load-bearing.** The global
> sidebar sits in a single grid row, so a definite `block-size: calc(100dvh - topbar)` with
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
- **Nested sub-links (YouTube-style).** Under **Projects**, an expandable disclosure of the viewer's
  most recently-active workspaces — each shown by its **owner's circular avatar** (never a generic
  icon); under **Teams** / **Businesses**, the entity the session is acting as. The Projects (and
  Catalogue) disclosures render **only once the viewer's own recent projects (and listings) have a
  read** — until then the entry is a plain link (Decision #296 (C)): the fixture list they carried
  showed every user the same two non-existent projects, four 404 listings and hot-linked avatars.
  **Analytics** leads to the acting context's real view — the team's or business's Analytics
  module, or a personal seller's `/catalogue?view=analytics` — and is withheld where there is none
  (there is no `/analytics` page). Sublinks show only in the expanded rail, keyed off a
  guide-hairline indent. The disclosure caret is **hidden in the collapsed rail**, toggles
  **vertically** (chevron down = closed, up = open), and its wrapper has **no hover background** —
  only the glyph itself transitions color.
- **Update indicators.** Micro-updates on destinations are shown as a **pulsing colored dot** (a
  visual color state), **never** a text/count badge (a `NavItem` `dot`; the visually-hidden state is
  folded into the `aria-label`). Elsewhere use `Badge dot` / `OverlayBadge`.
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
  block_ — the `UserActions` island, left→right: **Create · Notifications · Basket · User Profile**, led by screen sharing mode's
  eye-off mark while the mode is on (§B.14 item 4),
  every control vertically centered with **soft circular** hover highlights (`border-radius: 999px`,
  not rounded squares).
  - **Create** opens a context-aware quick-create menu (Popover): Project · Team · Business ·
    Service · Product, gated on the hydrated `UserContext` exactly as the sidebar is
    (`createMenuOptions`) — the seller surfaces (Service/Product) appear only for `isFreelancer` (so
    a client/buyer-only profile never sees "Create Product"), Business follows the buyer-side
    allowance (Decision #230 (a)), Team is hidden inside an `enterprise` context, and a restricted
    (13–17) account keeps Project alone. **Every entry opens a create flow that exists** (§3 gate
    11, Decision #295): Project → `/projects?create=1` (the feed's Quick-Init), Team →
    `/teams/create`, Business → `/businesses/create`, Service / Product →
    `/catalogue?create=service|product` (the seller console's Quick-Init on that kind). There is no
    Create Article until member posts have a create flow — `/articles/new` is the editorial reader's
    404; a test resolves every entry against the route tree. Project's href is ONE constant,
    `PROJECT_CREATE_HREF` (`actions-model.ts`), which the BottomNav's Create re-exports, and the
    menu's and the BottomNav's tests ask one shared check (`core/route-tree.ts`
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
    ("Funds {freelancer} to start {ticket}. Held in escrow until you approve the work." / "Held in
    escrow until after the session."); its **footer** is Subtotal · Creator discounts · **Total
    before fees** in `tabular-nums` (a valid promo is a note below, never a third deduction — `net`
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
    band, half-filled `--warning` amber when the seller's held workload has reached the Global Soft
    Cap inside that band (Busy), hollow `--text-secondary` outside it (Away); absent when no hours are
    published. Presence is derived from the hours, the clock and the held load (`presenceAt`), never
    chosen. No ring is drawn while completeness is unmeasured — never a ring at 0% for a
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
Splitter island** (not a static rule). It reflows the middle column into three
**pixel-column-driven** layouts (spring: `--spring-standard`, §B.5):

| Width band             | Layout                      | Content                                  |
| :--------------------- | :-------------------------- | :--------------------------------------- |
| **Collapsed** (narrow) | **Vertical icon-only rows** | Single icon column, tooltips on hover    |
| **Moderate**           | **Icon matrix**             | Multi-column icon grid with short labels |
| **Maximized** (wide)   | **Full master-detail**      | Rich list + detail pane data layout      |

The Splitter is keyboard-accessible (`role="separator"`, `aria-orientation`, arrow-key resize),
persists its width (per `SYSTEM_ARCHITECTURE.md` caching: local storage), and drives layout via a
signal bound to a `--middle-nav-w` custom property so the reflow is a single synchronized
transition. Beyond drag, `useSplitter` accepts an opt-in **`collapseEventName`**: a window
`CustomEvent` (dispatched by lane chrome such as the Projects lane's footer toggle) collapses the
lane to its rail (`min`) or restores the last expanded width — the programmatic equivalent of
dragging the handle shut, matching the main-nav rail toggle. Off by default so the package stays
portable.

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

Below `--bp-md` (768px) the frame adapts:

- **Strict viewport isolation.** The desktop shell mechanics are **completely stripped** on mobile —
  no global sidebar, no middle-nav lane, no nested `ShellFrame` chrome. Every `ShellFrame`
  **flattens** (`--frame-radius: 0`, all `--hairline` seams removed) and the AppShell/MiddleNav
  content **gutters collapse to 0**, so the body is a single **full-width, un-nested,
  native-scrolling** column. The shell zeroes the rail's width variable (`--shell-sidebar-cur-w`)
  here, because every fixed frame fill and seam offsets itself by it — left at the desktop value they
  started 64px in on a phone and drew a hairline "L" down the page (Decisions #108(e) / #123), and the
  top bar's outer frame "L" is hidden like the nested frames' own seams. Only three things render: the glass mobile header, the flat main body,
  and the fixed `BottomNav`. This is pure CSS `@media` (no JS breakpoint / conditional render), so
  switching viewports never shifts layout or overlaps containers.
- **Backdrop-filter blur** surfaces (header/drawer/sheet use `backdrop-filter: blur()` over
  content).
- **Mobile-User header (`UserActions`).** Below `--bp-md` the trailing tray swaps its set via
  `.shell-util__slot--desktop`/`--mobile` (pure CSS — no JS breakpoint branching, so no hydration
  mismatch): the desktop **Create · Basket · Profile-Popover** give way to **Messages ·
  Notifications · Profile-avatar** (the same ringed avatar). The avatar toggles a right-side
  **account side-sheet** (`Drawer`) — identity · acting-as · setup nudge · destinations · screen sharing mode · theme ·
  log out — instead of the desktop Popover; the same `accountBody` feeds both so they never drift. (The integrated search is hidden
  here pending the mobile search overlay.)
- **Pull-out drawer side-menu** (the global sidebar becomes a `NavigationDrawer`, slides from the
  edge, focus-trapped).
- **Ergonomic bottom utility nav bar** — the `BottomNav` component (`@projective/ui/navigation`): a
  `position: fixed`, glass (blurred), single-top-hairline bar of **exactly five** thumb-reachable
  primaries — **Home · Explore · Create · Workspace** (Projects/Services) **· Calendar** — each an
  icon + short label with an active tint and a pulsing update-dot (never a count). Every primary
  leads to a route that exists (gate 11, Decision #296 (B)): **Create** opens the project
  Quick-Init modal (`/projects?create=1`, the Create menu's first entry — there is no `/create`
  page) and never lights itself (Workspace does); the fifth slot is **Calendar** because the former
  **Dashboard** pointed at the retired `/dashboard` (a 404 the `[handle]` route titled "Profile")
  and the dashboard IS `/home` (PRODUCT_SPEC sitemap), so it duplicated Home — the choice of fifth
  primary is FLAGGED for the owner. The destinations are the pure `bottom-nav-destinations.ts`;
  Create's `BOTTOM_NAV_CREATE_HREF` re-exports the Create menu's `PROJECT_CREATE_HREF`, so the two
  cannot drift. It is
  **mobile-only** (`display: none` ≥ `--bp-md`), so the shell renders it unconditionally; the page
  reserves `--shell-bottomnav-h` (+ `env(safe-area-inset-bottom)`) of trailing space so content
  never hides behind it. Icons are supplied by the app (`bottom-nav-model.tsx`) — the package stays
  icon-agnostic. Modals/side-panels auto-replace with the **bottom sheet** at this breakpoint. The
  file preview modal is the one workspace modal that instead goes fullscreen and moves its side panel
  into an in-panel bottom sheet (the mobile preview sheet, Part D intro; Decision #162(F)).

Nested `<DesignSystemProvider>` (§C.6) lets the mobile shell (e.g. a blurred overlay) carry its own
scoped tokens without affecting the page beneath.

### D.4 Channel / chat view chrome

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
off-canvas, as a console footer rig's Invite member and Settings (`rigBandEmpty`). An idle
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
  `/businesses`), the catalogue `CatalogueHeader` (Listings · Analytics · Clients) /
  `ListingHeader` (Edit · Preview · Analytics · Clients, Clients dotted while buyers wait) on
  `/catalogue`, `/catalogue/[id]` and `/teams/:h/catalogue*`, and the owner's `ProjectSetupHeader`
  (Details · Preview on `/projects/[slug]/details|preview`, Preview locked by its `lockedReason`
  until the required setup steps are done — Decisions #144, #366). The strip sits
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
  `--toast-inset-block-end`, so a bottom toast clears it. Microphone and capture failures are the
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
  message (the browser menu is suppressed), Up/Down with the composer unfocused, or a Ctrl/Shift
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

### D.5 Guest floating shell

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
  `PAGE_CANVAS_MAIN_ID` and `tabIndex={-1}` — the same target as `AppShell`'s `skipTo`. Explore is a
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
  correctly on the first byte (no flash-of-wrong-width).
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
  applies across every scope.
- **The Explore results bar and facet panel (Decision #696).** The bar (`ResultsBar`) reads from the
  inline start: the filter toggle, a 40px circular icon-only outlined neutral `Button` (its contour
  `--hairline-strong`, the glyph `filter` / `filter-off`, named "Hide filters" / "Show filters" with
  the applied count, a portal `Tooltip`; below `--bp-md` it opens the filter sheet instead), carrying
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

### D.6 Focus chrome (the distraction-free mode)

**Focus chrome is a chrome _density_, not a fifth navigation profile.** The four profiles above are
resolved by form factor × auth and describe _which shell composes the page_; focus chrome is a
property of the **route** that says how much of that shell is constructed. It applies to the
authenticated profiles (2 and 4) and is expressed as one prop — `AppShell`/`UserShell`
`chrome?: ShellChrome` (`"full" | "focus" | "bare"`, default `"full"`,
`packages/ui/navigation/components/AppShell.tsx`) — which stamps `data-chrome="focus"` (or `"bare"`)
on `.ui-app-shell` as the single CSS hook. In `focus` the shell renders **no global sidebar, no lane,
no header search, no utility bar and no `BottomNav`**; the top bar keeps the brand mark and, in its
centre slot, the route's **focus trail** (`UserShell` `focusTrail`, Decision #431) — on the checkout
that is the step trail, so the flow's progress costs no band of its own.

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
desktop. But withholding it does **not** by itself free the bottom edge: at `≤767px`
`middle-nav.css` lifts the footer band by `--shell-bottomnav-h` unconditionally (it otherwise shares
the bar's exact rect — measured `390 × 56` for both), and `page-canvas.css` reserves the same offset
on `.ui-page-canvas__body`. With nothing occupying those 56px the clearance becomes a **dead gap
under the step's commit action**, and the buyer's thumb lands on empty canvas. The focus overrides
drop both to `env(safe-area-inset-bottom, 0px)`. **They are a pair** — move one without the other
and the pinned band and the scrolling body disagree about where the viewport bottom is.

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
> historically reached the page **only** through the client bundles of `ShellSidebar` and
> `UserActions` — a sheet imported by a server component alone never ships (§C.1). Focus mode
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

---

### D.7 The Conversion Lane — public entity view pages (merge gate)

`/view/[entity]` and `/[handle]/view/[item]` are the product's evaluation-and-purchase surface. The
transaction has ONE home on the page — a bounded purchase card in the frame's end column — and the
evaluation has another — a single editorial column — so the two can never disagree about what is
sold or what it costs (Decision #424, ratifying the in-page column `EntityViewPage` has rendered
since September and superseding this section's earlier "no right-hand card" rule).

**D.7.1 The purchase card is the page's END column, sticky and bounded.** At a content width of
**1024px** and up (`@container evp-body`, so the authenticated rail and the guest gutter are both
already paid for) the `.evp-frame` is two tracks: the editorial column, `minmax(0, 1fr)`, and the card,
`--evp-lane-w` (22.5rem / 360px), separated by `--evp-frame-col-gap` (`--space-7`). The listing's
**header spans both tracks** — the top line (Back + the Meta line, D.7.8), then the title, byline and
summary — and the media row and the card **start on the same line** beneath it, so the stage and the
price are both above the fold at 1440 × 900 (Decision #673). The frame, the rails row and the reviews
row are capped at `--evp-page-max-w` — the stage's own maximum + the gap + the card, 1208px — and
centred: at the full content box (Decision #524, which #673 amends) the bounded 800px stage left the
rest of a 1fr column as a void between the media and the card. Prose keeps its own `--evp-measure`
cap inside the column, and the guest header band reserves the card's track from the page's computed
edge (`max(--space-5, (100vw − --evp-page-max-w) / 2)`). A listing with no media keeps the card
beside the header from the first row (`--nomedia`). The card is
`position: sticky` at the shell's pin line (`--evp-pin-top`: the top bar plus `--space-5` signed in,
the guest header band's line for a guest) and is **content-sized: no `max-block-size`, no
`overflow-y: auto`, never an inner scrollbar** — the key terms (Delivery, Revisions, Protection) and
the action stack are always reachable. It is `background: var(--surface-1)`, `border-radius:
var(--radius-xl)`, `padding: var(--space-5)` — a commerce panel, not a boxed region of static content
(§B.9.7). The old objection to a right rail — a fourth track squeezing the media — no longer applies:
the shell lane is not rendered on a listing (`viewLaneFor` returns `null`, D.7.5), so the frame
pays for two tracks, not four. A project's `ProjectLane` takes the same column, the same `.evp-card`
and the same pin line (Decision #523).

**D.7.2 The card IS the transaction, and it carries no identity.** One component (`EntityLane`) in
one place for a signed-in buyer and a guest alike. Its anatomy is fixed, top to bottom:

1. **Price, with the kebab.** The converted local figure through `MoneyView` (`tabular-nums`), the
   creator's original currency beneath it in Meta register (`Listed at £76.99 GBP`, the checkout's own
   words for that figure, Decision #435) — two registers, one
   figure, never two equally weighted numbers; a discount is a third Meta line, never a chip. Every
   SECONDARY action lives behind the overflow kebab at the row's end: _Share listing · Save · Add to
   collection… · Request custom scope_. **There is no identity band** — the creator's avatar, name,
   crest and rating are said once, in the editorial column's byline (D.7.3), and repeating them 200px
   away was the duplication this section exists to forbid.
2. **Stage / seat summary.** A pipeline's or staged one-off's stages as compact quick-jump rows
   (ordinal · name over its floor price · chevron), **capped at four**: a longer run folds the rest
   into one "N more stages" jump into the body's stage ledger, which is what keeps the card bounded. A
   cohort's ONE seat meter (the hero no longer repeats it).
3. **Key terms.** The summary ledger — Delivery, Stage, Format, Revisions, Response, and Protection
   where the format escrows — as inline Meta rows (§B.11.2), one hairline above. **One fact, one
   row** (Decision #673): a session or cohort states its shape from the structured facts
   (`core/lane-terms.ts` — _Sessions · 6 × 45 min_, _Session · 60 min_, _Sessions · 45 min each_)
   in place of the free-text Delivery line and the composed Format line, which said the same thing
   twice in different words; a 1-on-1 block adds _Schedule · Session 1 when you book_ (the rest then
   or after checkout) and an ongoing listing _Schedule · One at a time_. No row states a cadence
   ("fortnightly") — no listing carries one as data. **Protection is the format's own**
   (`protectionFor`): a pipeline _Held in escrow · Fair Exit_ (released as each stage is approved); a
   session _Held in escrow_ (refundable until the notice window before each session — the 24-Hour
   Rule; Fair Exit is a stage mechanism and never a sitting's); a cohort the same, timed from the
   first session. The phone buy bar's shield line is the same protection as one sentence. The
   body's session ledger uses the same shape row, so the card and the body never word it apart.
4. **The action stack — one fill.** Tier 1, the money verb as the accent pill (`<Button
   severity="accent" variant="filled" rounded fluid>`: **Buy now** · **Book session** · **Reserve
   seat** · **Continue** · **Add to projects**); tier 4, **Add to basket** where the listing has a
   basket line (`severity="neutral" variant="outlined" rounded`, Decision #424 — it was a second fill);
   tier 5, **one** ghost, _Message seller_ / _Contact_, the single sanctioned exception to "secondary
   actions live in the kebab" because asking a question is something a buyer does on the way to
   buying. A second ghost action is a finding. **When _Contact me_ is the card's only secondary** —
   no basket line, and a primary that is not the outlined waitlist control — it takes the tier-4
   shape instead, `severity="neutral" variant="outlined" rounded fluid` (`ContactPopover`
   `variant="outlined"`), so the stack reads fill → outline rather than fill → faint text (Decision
   #673). Beside an outlined basket line or waitlist primary it stays the ghost, so two outlined pills
   never compete. _Apply to project_ is tier 3 teal (§D.7.7).
5. **A cohort is never a dead end.** With no cohort enrolling, or the open one full, the primary is
   `join_waitlist` — a tier-4 neutral outlined pill, **Notify me when a cohort opens** / **Join the
   waitlist**, writing `projects.waitlists` through `POST /api/services/waitlist` — with the state
   beside it as a Meta sentence. It replaced a disabled "No cohort open" / "Cohort full" pill that
   looked pressable until read. A group session offers **no custom quote** anywhere (Decision #521):
   no _Request a private cohort_ link, no _Request custom scope_ in the kebab, no quote row in Contact.
6. **Decision #520 amendments.** Helper text — a refused reason, a note, the draft-archive hint, the
   proposal-cost disclosure, the phone bar's escrow note — sits ABOVE the primary it qualifies.
   **Add to projects** opens `PipelineBriefModal` (the `SplitModal` frame: the buyer's requirements
   and the seller's intake on the left, the stages at their own prices with nothing due on the right,
   **Open Projects** as the footer's one primary, which creates the draft with its brief and opens it);
   once a draft exists the primary is **Open project →** with a circular icon-only ghost **Remove
   draft** (`archive-box`, behind the same confirmation) beside it. `CtaButton`'s opt-in `spark` plays a
   one-shot adornment on press — six `--primary` sparks off the pill's edges and an icon nudge,
   `transform` + `opacity` only on `--dur-slow` / `--spring-standard`, removed under both
   reduced-motion channels — reserved for commitment verbs that move no money (Apply to project, Add
   to projects, Open Projects); a money verb never bursts. The lane column is capped at the viewport
   below the pin line, so the commit is never cut off; the project lane keeps its single inner
   scroller.
7. **Decision #521 amendments.** The purchase card is head · body · footer: only `.evp-card__body`
   scrolls, and the footer's action stack stays on screen. A right-click (or the ContextMenu key /
   Shift+F10) anywhere on the card — or the project lane — opens the kebab's rows with the rig's own
   controls above them (`LaneContextMenu`, rows from the CTA mirror, so each runs the rig's handler);
   any highlighted text keeps the browser's menu. In LIGHT mode the tier-1 fill inside `.evp-cta` is
   the brand `--primary` / `--on-primary` pair (`--accent` re-scoped there); dark mode keeps the
   monochrome inversion. Once the reader scrolls past `.evp-frame` — the lane has scrolled off — the
   condensed header band offers, in this order, the contact control as a small tier-5 GHOST button
   (glyph + label, muted ink, a neutral tint on hover — on a service the lane's own `ContactPopover`,
   so it opens the same Contact me panel; Message client on a brief) and then the rig's primary as a
   small filled pill at the band's inline end (`EntityFrameProbe` → `pastFrame`; Decision #524).
   Below 768px the ghost keeps only its glyph, its label visually hidden and offered by a
   `whenTruncated` Tooltip, so the title keeps its room. Before that the band carries none, so the
   transaction is never on screen twice. The media stage is a snap track
   of every gallery item, scrubbed by a mouse drag (`attachDragScroll`: past 5px a press is a drag and
   its click is swallowed) or a swipe, synced with the thumbnails; a click on a still slide opens the
   lightbox, and the zoom glyph is gone. Every form field in `/view` is a `@projective/ui` control
   (`Textarea`, `InputText`, `MoneyInput`, `NumberInput`, `FileUpload`), each with a placeholder — the
   quote's _Rough budget_ shows the listing's current price (`quotePlaceholder`).
8. **Decision #522 amendments.** _Apply to project_ opens `ProjectApplyModal` in the `SplitModal`
   frame: the inputs on the left — the stage as pills (`SelectButton`, the stage's name without its
   order number, its ticket price and open seats as the sub-line), the role, **Apply as** only when the
   viewer has a team to apply as, the cover note — and the chosen opening on the right (`OfferLedger`
   with `applyLedger`). The kebab is an `ActionMenu` (`LaneMenu`), so Save is ONE split row: press it
   to save, or open its submenu to file the listing into a list or a new one; the right-click menu
   shares the model. A cohort's seat meter reads the offer's real remaining seats; the seat field is
   `NumberInput` capped at them, and a count past them is refused at submit, never trimmed. A buyer
   holding several seats sees `SeatShare` in the card body (their seats, who claimed the shared ones,
   Share → one link with Copy and Turn off). The quote dialog asks the seller's own questions under the
   scope (follow-ups open under the answer that reveals them; a number's field and slider move
   together), runs a tighter rhythm (`--sbk-gap-section: var(--space-4)`, collapsed hint rows), and
   states the seller's guide price for the answers in its footer when a question is priced.

**D.7.3 The editorial column is for evaluation.** Everything that helps a reader _decide_ lives in one
column that fills the frame beside the card (Decision #524), its prose capped at the reading measure: the category and format as ONE middot Meta line above the title (never
pills, §B.11.2); the title in the Display register (`--text-3xl`, `--fw-medium`, `--tracking-tight`);
the byline — avatar, name linking to `/@handle`, `VerificationStampBadge`, compact rating, earned
signals as text — the ONLY place the creator is named; the summary; then the full-width **16:10** media
stage (`view-transition-name: ex-hero-media`) with its thumbnail strip beneath; then the body sections,
separated by `--space-7` above an `--text-xs` uppercase section header and `--space-3` below it
(§B.4.1): **What you get** (the unboxed checklist with `--primary` checks, §B.9.8), **Stages & scope**
for a staged listing (hairline rows, expandable inline, never cards), the format's own sections, and
the rails; the reviews follow the frame. It carries **no price and no purchase control** on desktop —
the offer has exactly one home. The earlier 50/50 media-beside-hero split squeezed the text into a
~450px column on a 1440px screen and is gone.

**D.7.4 Below 1024px of content the duty transfers; it does not duplicate.** The card is
`display: none` and a single body-side transactional block (`EntityBuyBar`: price, the seat meter,
the same rig) is revealed **exactly where the card is not**, so the two are mutually exclusive by
`display` and only ever one is in the accessibility tree. Both derive their offer from the same
server-resolved object and their tones from the same `BookingCtaRig`, so they cannot drift. This is
the same pattern as the `/wallet` header switcher (§8 Decision #63): **a duty removed from one region
is re-homed in another, never rendered twice.**
For a restricted (13–17) viewer (Decision #192) the duty is an EXPLANATION, not a transaction: the lane
and the body-side block each hold one unboxed `InlineNotice` ("Buying services and selling work unlock
on your 18th birthday…", `RESTRICTED_REFUSAL`) instead of the price and the Buy / Book / Apply controls
(`RestrictedLaneNotice`, `placement` `lane` | `body`, the body one riding `.evp-buybar`'s
breakpoint) — still one region at a time, and no control that would only be refused (§3 gate 11).

**D.7.5 Resolution is a per-URL slot resolver, and it dispatches on the item's type.**
`viewLaneFor(url, authed)` is a member of the `laneFor` / `middleNavHeaderFor` / `middleNavFooterFor`
/ `checkoutChromeFor` family: pure, synchronous, evaluated by the `(public)` and `[handle]` layouts,
returning `null` for a URL it does not own. It must never be an island — a client-resolved lane
cannot paint on the first SSR byte and would flash an empty rail on every navigation. It dispatches
by the **resolved item type**, not by a query string: an article gets the table of contents as its
shell lane (an article has no transaction); every other archetype — the five commerce bodies and a
project — answers `null`, because its card is the page's own END column (`EntityLane` / `ProjectLane`,
D.7.1), resolved by `EntityViewPage` from the SAME server-resolved offer on the first byte. No
`.ui-middle-nav__lane` is constructed, so the frame pays no shell track for it; `viewOwnsLaneSlot`
tells the `[handle]` layout the view owns the decision even when the answer is `null`.
`?type=` in the URL is presentational SEO only and never decides what renders.

**D.7.6 The scroll-migrated sticky header.** Once the body hero passes under the sticky chrome, the
middle-nav header band reveals a condensed identity: the title (capped at **24ch** with native
truncation), the seller line (avatar · `@handle` · verification crest · compact rating), the
archetype label as unboxed text, and **one contact control**.

Four things about it are rules rather than choices:

- **It carries no purchase control.** `.guest-shell__subheader` is `display: none` at ≤767px while
  `.ui-middle-nav__header` still renders there, so a CTA in this band would exist for a signed-in
  phone user and not for a guest one — and would sit alongside the body transactional block, which
  owns the offer below `--bp-md`. Two primaries on one phone screen is the §D.7.4 duty-transfer
  conflict. Contacting the seller is not a purchase, so the one control here is safe.
- **The reveal is `min-block-size` + `max-block-size`, never `block-size`.** The band sits in the
  frame's grid context, which overrides an explicit height; only the min/max logical constraints are
  honoured. Recorded in `profile-skeleton.css`, verified twice.
- **The band root must carry `.pf-stickyhead`.** That is load-bearing, not cosmetic reuse: the guest
  shell keys its glass underlay, hairline and elevation off the literal selector
  `.guest-shell__subheader:has(.pf-stickyhead[data-condensed="true"])`. A band that drops the class
  renders unstyled for guests **while looking correct when signed in**, which is the worst shape a
  regression can take.
- **The probe measures once on mount, before any event.** A deep link into the middle of a page, a
  restored scroll position, or a throttling environment must still resolve the correct initial state.

**The probe, the signal and the back control are the SHELL's, shared by every surface that registers
a band** (`apps/web/features/shell/{core/migrating-header.ts,hooks/useMigratingHeader.ts,components/MigratingBack.tsx,styles/migrating-back.css}`,
Decision #112). One `headerCondensed` signal and one `useMigratingHeader(anchor)` hook — the entity
view attaches it to its hero (a zero-height sentinel as the hero's last child), the profile to its
hero's action rig — so the two surfaces condense on one rule: the band reveals when the anchor's
bottom edge passes under the line the band itself pins to (measured off the band element, never a
token), leaves one band-height lower in the authenticated frame (the hysteresis below), and never
condenses at all where no band is rendered (a guest phone, whose sub-header is `display: none`) —
which is what lets the page keep its own back control there without a per-shell CSS exception.

**The way out is ONE control with two homes.** `MigratingBack` renders the Explore tree's contextual
`ExploreBackNav` as the page copy (arrow + "Back", in the meta register, near the top of the content
area) and as the band copy (the compact circle, §B.6, with the destination in a portal `Tooltip` +
`aria-label`). The probe's write withdraws the page copy with `visibility` on
`:root[data-header-condensed]` — its box left in place, so nothing shifts on the crossing — in the
same instant `.pf-stickyhead`'s own `visibility` gating reveals the band copy, so a keyboard or
screen-reader user meets exactly one "Back" at every scroll position (§D.7.4 — moved, never
duplicated). **Focus follows the hand-over**: if the copy about to withdraw holds focus, the copy
taking over receives it, with `preventScroll` so the hand-over never moves the page — and it is
deferred one macrotask, because the signal write only QUEUES the band's re-render and a synchronous
`focus()` lands on a band still `visibility: hidden` (measured: focus fell to `<body>`). The band's
box is `inline-size: 100%` of its header container in the authenticated frame with no margin or cap
of its own; the `--space-4` inline inset is the skeleton's content gutter, declared once.

**The profile's band is the one exception to the control rule, and the reason is structural, not a
preference.** `ProfileStickyHeader` (`/[handle]`, Decision #111) carries the hero's own action rig
in its compact size — Hire · Add to project · Message · Follow, or Message · Follow, or Settings ·
Share — because a profile has no body-side transactional block for the duty to transfer to: the
rig IS the hero's, and once it has scrolled away nothing else on the page can open the
conversation or the hire flow. What keeps §B.8.2 whole is the **probe's threshold**: it watches the
rig itself (the shell's `useMigratingHeader`, anchored on the rig), so the band reveals exactly as the rig's bottom edge
passes under the band's pinned line and the two copies of the filled Hire are mutually exclusive
by render condition. The rig is ONE component (`ProfileRig`) rendered twice, its handlers ONE
module (`core/rig-actions.ts`), and its modals are mounted once, in the hero, on shared signals —
a row picked in the band's popover opens the modal a row picked in the hero's would. Two further
facts are load-bearing: **the hysteresis is the band's own height** (in the authenticated frame the
reveal grows the band's grid row and shifts the page beneath it, so a single threshold oscillates —
the rule to leave the condensed state sits one band-height below the rule to enter it; the guest
band is `fixed` and takes a small margin instead); and **secondary text on the glass is
`--on-surface-variant`, never `--text-secondary`** — at the 76% chrome veil over a white tile the
variant measures 4.83:1 in dark and 4.77:1 in light where `--text-secondary` measures 3.59:1 and
3.28:1. On a guest phone the sub-header is not rendered, and the hero's rig scrolls away like any
in-flow control — recorded here, not solved.

**The profile's tab bar is the page's own sticky element and has two states in one box.** In flow it
is a full-width strip: transparent, sharp-cornered, closed by the one hairline the active tab's
underline lands on. Stuck — a small gap (`--space-2`) beneath the band — it becomes a floating
pill of the tabs' own content width: the strip lets go of its hairline while the pill
(`.ui-docktabs__pill`; since Decision #680 the bar is the `DockTabs` primitive, which `/home` reuses)
around the tabs takes chrome glass (a `--surface-1` veil, blur, saturation and hairline, on a
`::before` underlay) plus `--elevation-medium`, and the strip around it passes pointer events
through to the content beneath. The transition moves only `border-color`, `opacity` and
`box-shadow` — no width, padding or height — so it costs no layout and CLS is 0 by construction.
CSS has no `:stuck`, so a zero-height sentinel marks the natural position and the island compares
it against the bar's own computed `top` (the offset lives in the stylesheet and nowhere else),
re-measuring a beat after the band flips because that reveal moves the page with no scroll event.

**The tabs switch in place over server-rendered panels (Decision #689).** `ProfilePanels`
(`features/profile/components/`) renders every section the profile's kind has beneath the bar, one
`.pf-tabpanel__pane[data-pf-panel]` each, all but the active one `hidden` (out of view, the tab
order and the accessibility tree). A tab press in `ProfileTabs` flips those `hidden` attributes,
moves the address with `pushState` and sets the document title. Nothing above the bar re-renders,
so there is no flicker and no layout shift. Fresh Partials stay retired (Decision #52). Each tab is
still a real `<a>`: a modified or middle click opens a new tab, and with no script the press is an
ordinary navigation. Where the reader lands is the pure `core/tab-scroll.ts` `tabSwitchLanding`:
above the bar they stay put; inside the old section they land at the top of the new one, the bar
pinned. A section whose read failed says so in its own panel. `ProfileEmptySection` is the one
visitor empty state ("No experience yet" and the section's sentence), shared by the server
dispatcher and the owner's islands.

**The owner's two modes (Decision #689).** `.pf-scope[data-pf-mode]` is `edit` (the owner's default)
or `preview` (`?preview=1`) from the first byte, and `OwnerBar` moves it with the toggle. Islands
read the same fact through `isOwnerEditing` ⁄ `isOwnerPreview` (`core/profile-state.ts`). Edit mode
draws the pencils and invitations, hides the action rig in the hero and the band, and narrows the
tab bar to Work and Experience. Visitor preview draws the visitor's page. A server-rendered part
that belongs to one mode carries `.pf-owneronly` or `.pf-visitoronly`, which `profile-base.css`
hides in the other mode. A visitor's page has no mode attribute. A prose field (the headline, the
story, a portfolio piece's About) is `InputText` ⁄ `Textarea` with `pf-prosefield`: `--field-px`
of `--space-4`, and a textarea's block padding `--space-3`.

> **On IntersectionObserver.** The obvious implementation is an observer on the hero, and the brief
> that requested this feature named it first. It was built that way and then replaced. In this repo's
> preview harness **neither observer callbacks nor `scroll` events fire** — both are compositor-driven
> and it does not composite — while `scrollY` moves normally, so neither mechanism can be verified
> there. Given two unverifiable options, the shipped one wins: a passive `scroll` listener is what the
> profile and project views already run in production. The observer is the better mechanism and should
> replace this the moment there is somewhere to prove it works; it is not currently a correctness
> question but a verifiability one.

**D.7.7 The action rig: one fill, ranked by tier (Decision #424).**

Two rigs share this idiom and they are not the same rig, so which control takes which tier of the
Button Interaction Matrix (§B.8.1, Decision #157) is stated per control:

| Rig                                | Control                                                                 | Tier (§B.8.1)                         | Treatment                           |
| :--------------------------------- | :---------------------------------------------------------------------- | :------------------------------------ | :---------------------------------- |
| Profile hero + band (`ProfileRig`) | **Hire**                                                                | 3 · brand (Decision #183)             | teal `--primary` pill, white ink    |
| Profile hero + band (`ProfileRig`) | **Add to project** — beside Hire or alone                               | 2 · structural commitment             | monochrome inverted pill            |
| Profile hero + band (`ProfileRig`) | Seller rig: Message · Follow (a team's Message reaches its owner)       | 4 · neutral outlined, icon-only       | `neutral` `outlined` circle         |
| Profile hero + band (`ProfileRig`) | Team rig, a member who may edit it: Manage team (an `<a>`, Hire's slot) | 4 · neutral outlined (Teams P1)       | `neutral` `outlined` pill           |
| Profile hero + band (`ProfileRig`) | Buyer rig (client · enterprise): Message · Follow                       | 4 · neutral outlined                  | `neutral` `outlined` text pill      |
| Profile hero + band (`ProfileRig`) | Business rig: **Message** (reaches the owner)                           | 3 · brand (Decision #244)             | teal `--primary` pill, white ink    |
| Profile hero + band (`ProfileRig`) | Business rig: Follow                                                    | 4 · neutral outlined, icon-only       | `neutral` `outlined` circle         |
| Profile hero + band (`ProfileRig`) | Business rig, a member who may edit it: Manage business (an `<a>`)      | 4 · neutral outlined                  | `neutral` `outlined` pill           |
| Profile hero + band (`ProfileRig`) | Owner rig: Settings (an `<a>`) · Share                                  | 4 · neutral outlined                  | `neutral` `outlined` pill           |
| Owner's own profile (Decision #439) | A block's pencil (`OwnerEditButton`) · a ledger row's or portfolio tile's Remove | 4 · neutral outlined, icon-only | `neutral` `outlined` circle, revealed on hover or focus under `(hover: hover)`, always on touch |
| Owner's own profile                | An inline form's **Save** · a dialog's **Add …** / **Save changes** | 2 · structural commitment | monochrome inverted pill (`pf-edit__save`) |
| Owner's own profile                | Cancel · a section's Add a role / Add education / Add a certification / Add work · Display settings · Call settings | 5 · text | `text`, ink (`pf-edit__ghost`) |
| Owner's own profile                | The owner bar's Settings, icon-only (Decision #687; opens the Settings modal, or a workspace's Settings as an `<a>`) | 4 · neutral outlined, icon-only | `neutral` `outlined` 40px circle on `--surface-1` + `--hairline` |
| Owner's own profile                | The owner bar's Preview toggle, icon-only (Decision #689; `aria-pressed`)  | 4 · neutral outlined, icon-only | the same circle; pressed, the monochrome inverted pair (`--on-surface` fill, `--surface` ink) |
| Owner's own profile                | An empty block's invitation (`OwnerEmptyBlock`, Decision #687): the whole box opens its editor | 4 · interactive surface | dashed `--hairline-strong-color` box on `--surface-1`, "+ Add" cue |
| Entity-view lane (§D.7.2 item 3)   | Primary CTA, non-financial verb (_Apply to project_)                    | 3 · brand (Decision #183 flag (c))    | teal `--primary` pill               |
| Entity-view card (§D.7.2 item 4)   | Primary CTA, money verb (_Buy now_ · _Book session_ · _Reserve seat_ …) | 1 · terminal conversion               | `--accent` pill (`accent`), monochrome |
| Entity-view card (§D.7.2 item 4)   | _Add to basket_                                                         | 4 · neutral outlined (Decision #424)  | `neutral` `outlined` pill (`neutral`) |
| Entity-view card (§D.7.2 item 5)   | _Notify me when a cohort opens_ / _Join the waitlist_                   | 4 · neutral outlined (Decision #424)  | `neutral` `outlined` pill (`neutral`) |
| Entity-view card (§D.7.2 item 4)   | _Message seller_ / _Contact_                                            | 5 · ghost                             | `text`                              |
| `/view` conversion dialogs         | _Continue to checkout_ (scope · brief · session · seat)                 | 1 · terminal conversion               | `--accent` pill (`accent`)          |

The entity-view purchase card holds ONE fill: the tier-1 money verb, with Add to basket a tier-4
outlined pill beneath it (§B.8.2). The profile seller rig's teal Hire beside
monochrome Add to project is an owner-directed exception scoped to `ProfileRig` (Decision #183
flag (a)); the client / enterprise buyer rig and the owner rig have no filled control at all —
§B.8.2 caps fills at one and sets no minimum — and the business rig has at most one, its Message,
which a member who may edit the business sees as the tier-4 Manage business link instead, and which
is withheld (Follow then stands alone) when the read names no owner for it to reach (Decision #244;
the business rig's Message is the `Button` `severity="primary" variant="filled"` preset, the same
class set as Hire). A team's editor sees the tier-4 Manage team link in Hire's place, so their rig
keeps one fill — Add to project's monochrome pill — and the team rig withholds its Message icon
when the read names no owner for it to reach (Teams P1; `rigFills` / `rigFor` in
`features/profile/core/profile-model.ts`). Manage team is twice Hire's width, so below the phone cusp
one control per rig gives up its words: the band folds Manage team to a `settings` glyph circle, and
the hero folds Add to project to its `plus` circle (as the band already does) so Manage team keeps
the words the owner header's preview note names; a folded control's label is its accessible name.
The member notice above a business page outsiders cannot
open (`ProfileMemberNotice`) carries no control: BP1's tier-4 link to Settings waits for a Settings
screen that can publish a business or change its visibility (Decision #244 (d)). A TEAM page's
notice carries its tier-4 "Team settings" link (`neutral` `outlined` `sm` pill, an `<a>`) to the
console's Settings, for a `manage_settings` holder, beside the line and wrapping beneath it on a
phone (Teams P1 SPEC 1): Teams C6 (Decision #261) gave the team's Settings screen Publish,
Restore and Visibility, so `SETTINGS_PUBLISHES` in `features/profile/core/profile-model.ts`, the
one switch, reads `team: true`. A business's reads `false`: a draft business publishes from its
Overview since Decision #248, but its Settings is still a placeholder (Decision #261 (c)) and its
visibility has no control (root CLAUDE.md §3.11). The markup per tier: Hire is the bare
`ui-button--primary ui-button--filled ui-button--rounded` class set on a native `<button>` (its
`Popover` needs the ref `Button` does not forward), with no rig-local colour override; Add to project is `ui-button--primary ui-button--filled` plus `.pf-rig__cta--mono`, the
inverted override, wherever it renders; every tier-4 control is the shared
`severity="neutral" variant="outlined"` preset (`ui-button--neutral ui-button--outlined` on the
Settings anchor), the rig keeping only a muted ink for a pressed Follow
(`.pf-rig__cta--neutral[aria-pressed="true"]`). The entity-view card's tones are `CtaButton` /
`CtaLink`'s `CtaTone`: `BookingCtaRig` passes `accent` to a money-verb primary (button and link
forms alike; the button IS `<Button severity="accent" variant="filled">`, so it takes the accent's
zero step and border-channel hover) and `neutral` to Add to basket and to a waitlist primary
(`<Button severity="neutral" variant="outlined">`). Every other `CtaButton` keeps the default teal
`inverted` tone (Decision #183, resolving #157 flag (f)); the `mono` tone was retired with the
basket's fill (Decision #424).

The monochrome fill — the card's money verb (tier 1) and the profile rig's Add to project (tier 2) — is **inverted**: the
page's ink colour as its fill. Expressed as
`--btn-accent: var(--on-surface); --btn-on: var(--surface)` — the inverted-surface idiom the system
already has in `Tooltip` — the pair swaps sides with the theme by construction, so one declaration is
correct in both directions: near-white on near-black in light, near-black on near-white in dark.
The shared spelling of this override is `<Button structural>` (`.ui-button--structural`, §B.8.1),
and `LaneCreateButton` wears the same pair (Decision #228 (D)). The profile rig's `.pf-rig__cta--mono`
override predates it and keeps its own tonal ramp toward `--surface`; the structural tone, the accent
and the lane pill take the zero step with the border-channel hover.

**Measured, because the alternative was not viable.** The inverted pill is **17.14:1** light /
**14.93:1** dark, and it *improves* under `data-contrast="high"` (~20:1 both), so it needs no
accessibility carve-out and is unaffected by the colour-blindness overlays, being achromatic.

**Historical (pre-#183): in the entity-view lane**, the secondary carried the brand teal, and **its
ink was `--surface` too**. (Since Decision #183 the lane's teal is gone and the profile's Hire is
the teal fill, on the mode-invariant `--on-primary`.)
Solid `--primary` with white text measures **5.38:1 in light** (correct, and literally white) but
**3.75:1 in dark**, and the token pair `--on-primary` measures **3.57:1** there. Both then *collapse*
under `data-contrast="high"` in dark — **2.52:1** and **1.75:1** — so the overlay meant to rescue
them makes them unreadable. `--surface` resolves to `#ffffff` in light and `#0b0f0f` in dark, so it
**is** the white text where white works and flips where it does not: 5.38:1 / 5.15:1.

> **Root cause — FIXED at the token layer (§B.12.2).** `theme-engine.ts` set dark
> `--primary: a1.tone(fg(55))` and `--on-primary: a1.tone(on(98))` — both above mid-tone 50, which
> violated the file's own stated invariant that a colour and its `on-` pair must straddle it. Every
> other dark `on-` pair correctly used `on(20)`, and the comment directly above the offending line
> described code that was not there. That is the defect flagged since §8 Decision #64 and routed
> around seven times. It is now resolved a different way: `--primary` and `--on-primary` are
> **mode-invariant** (§A.1.1, product owner 2026-09-07), resolving from raw tone constants in both
> branches, so the pair is `#007680` on `#ebfdff` — **5.13:1** — in light, dark, and both
> high-contrast states. It is pinned by test, so it cannot silently drift back.
>
> The measurements above are therefore **historical**, and the rig's own reasoning survives them
> intact: `--surface` is still the right ink for the brand secondary here, because it is achromatic
> and swaps sides with the theme by construction. What changed is that it is no longer the *only*
> viable choice — a filled `--primary` control elsewhere in the product now clears AA on its own token
> pair in every state, rather than 3.57:1 in dark and 1.75:1 under the overlay.

Geometry (entity-view lane): both pills are `--radius-full`, `--fw-medium`, and **36px** tall. The
profile rig's pills are `--radius-full` too, but take the Button `size` ramp the rig is rendered
at per placement (hero, sticky band), and are not bound by this height. That height is
deliberately OFF the `--fld-h-*` ramp, which steps 32 → 40 → 48 — a compact commit control is neither
of its neighbours. It stays on the ramp's own 4px grid, and if the pattern spreads the ramp should
gain the step rather than each surface re-declaring it.

> **§B.8.2 note.** Only the profile's seller rig renders two solid fills (its buyer and owner rigs
> render none): its teal Hire against monochrome Add to project is an owner-directed exception scoped
> to `ProfileRig` (Decision #183 flag (a)). The entity-view card renders ONE since Decision #424 —
> the amber + monochrome pair it used to carry would now be two identical monochrome fills. Neither
> generalises: any second fill remains a finding on every other surface.

**D.7.8 The canvas is content-first.**

Structured information leads and media follows: the Meta line, title, byline and summary, then the
media stage, then the body. A listing is evaluated by reading, and a gallery-first canvas makes the
reader scroll past pictures to reach the terms. Since Decision #673 the header spans both tracks
(D.7.1) and the Meta line rides the top line beside Back (`.evp-topline`, a breadcrumb of what this
is — _Product · Session · 6 × 45-minute sessions · Mentoring · UX · Design systems_), while the
byline is one middot-separated line (creator · rating · handle · kind · standing). Since Decision
#424 the visual order IS the DOM order — header, media, body, with the card after them — so a keyboard or screen-reader user
reaches the title of the thing they are being asked to buy before a strip of thumbnails, at every
width, with no `order`, no `direction` and no grid-area reversal.

**D.7.9 The cross-sell is Explore's rail, contained.** "More by …", "Similar & recommended" and the
article's "Suggested" sections (`RelatedSection`, `apps/web/features/view/components/RelatedRail.tsx`)
are built from the `/explore` section module, not from `@projective/ui/display`'s `Carousel` (§8
Decision #177, reversing #43's choice). One idiom across Explore and the view page means a reader
learns the drag, the progress separator and the arrows once.

- **Composition.** A section is **one shelf** (Decision #673): `HomeRail` → `RailFrame` with
  `variant="contained"`, every listing card in it as a server-rendered `RailCell` + `EntityCard
  productLayout="fixed"` child, in transactional-first group order. When the shelf holds more than
  one format the rail's own facet chips (`All · Services · Products …`, `RailCell facet`) filter it
  in place — it used to fan out into one labelled block per format, so a creator with one service
  and one product filled two rows, two headings and two empty right-hand halves for two cards.
  Active projects, whose cells are sized to the rail (`ex-rail--projects`), keep a rail of their
  own: the section's rail when they are all it has, otherwise a second rail under `RailHeading
  level={3}`, the section-header register (§A.4), never the same size as the section heading at a
  different weight. "See all" is the module's `action` slot
  (`.ex-viewall.ex-rail__action`) and the heading links to the same place, so the destination
  survives the phone header where the action folds away. The subtitle is `RailFrame` / `HomeGrid`
  `subtitle`, in the Meta register, pulled up to its heading.
- **Contained, not bled.** The track stops at its column; past it is the conversion lane (§D.7.1),
  not the viewport edge. Cells size to the column, never the viewport:
  `--ex-cell-w: clamp(17rem, 30cqi, 19rem)` against `.vw-related { container-type: inline-size }`.
  The floor is the widest service card's kind + delivery row, measured at 269px across the corpus
  ("Direct deliverable · 7-day delivery"). A 14rem floor truncated it in the article's 728px column
  at 1440. 30% of the column leaves the next card peeking at every width, including a 390px phone
  (one 272px card + an 86px peek). The cards are SSR-sized by CSS alone, with no script-measured
  slide widths, so hydration moves nothing.
- **Edge states (all rails, both surfaces).** The arrows are withheld (`visibility`) whenever
  `data-scrollable="false"`. A single-cell rail withholds them from the server render on.
  They are pinned to the trailing edge (`margin-inline-start: auto`), so a phone header without
  its progress track or action does not leave them beside the title. The track carries
  `overscroll-behavior-x: contain`. `useCarousel`'s `atStart` / `atEnd` and
  `pageScroll` read a right-to-left track's negative `scrollLeft` correctly, and the paging glyphs
  flip under `dir="rtl"`.
- **Carriers.** `RailFrame` imports `explore.css` · `explore-home.css` · `rail.css`.
  `ViewStyleAnchor` imports them too, because a cross-sell made only of project grids mounts no rail
  island.

**D.7.10 A project's workspace is not an entity view.** The lane gate governs `/view/[entity]` and
`/[handle]/view/[item]`, where a buyer evaluates an offer. `/projects/[slug]/…` is the participants'
workspace for work already bought, and funding a stage there (Decision #197) is not a listing
purchase: it lives in the stage board's one-line money sentence and opens `FundStageDialog` — never a
sticky column, never a price in the board's header band, and never on `/view`. The `/view` pipeline
lane's **Fund Stage 1** stays what it is, the listing's purchase through checkout. One transaction
still has one home per surface: the stage board offers **Fund stage**, the project board **Fund all**,
never both on one board.

> **Merge gate.** A view-page PR is not mergeable if it introduces a third sticky column, renders a
> price or a purchase control in the main stage on desktop, adds a THIRD fill or a SECOND ghost to
> the lane rig (§D.7.7), promotes any action other than seller contact out of the kebab, duplicates
> the transactional block across two simultaneously-visible regions, puts a purchase control in the
> sticky header band (§D.7.6), flips the canvas columns with `order`/`direction` rather than in the
> DOM (§D.7.8), resolves the lane from an island rather than a URL resolver, or renders a
> recommendation block through anything other than the contained Explore rail module (§D.7.9).
### D.8 Entity-view archetypes — the render contract

One page, six bodies. The archetype is resolved server-side from the listing's own delivery model,
and each dictates what the main stage renders and what the lane's summary ledger says. All six —
the five commerce archetypes and a project (§D.8.6) — inherit §B.4, §B.9.7 and §B.11 without
exception — **none of these is built from cards.**

**D.8.0 The media showcase is common to all five.** A **bounded** 16:10 stage (`EntityCanvas`,
Decision #673): `inline-size: 100%`, at most `--evp-stage-max-w` (800px), `aspect-ratio: 16 / 10`
between `--evp-stage-min-h` (280px) and `--evp-stage-max-h` (480px), solid `--surface-2`, one
`--hairline`, `--card-radius`, `overflow: clip`. Bounded, it stands BESIDE the purchase card above
the fold rather than filling the column. The active thumbnail strip sits **directly beneath it**,
never floating over it, and an audio or video artefact embeds `AudioVisualizer` or the
`VideoPlayer` (`full`) **inside the same box** — the box is the layout contract, the artefact is
what fills it, so switching media type causes no reflow.

- **Each picture is framed by its own shape** (`core/media-fit.ts`, measured on load from
  `naturalWidth / naturalHeight`): a ratio within **1.35–1.95** (a standard landscape) is `cover`,
  edge to edge; anything else — a square mark, a portrait poster, a text-heavy banner — is
  `contain` inside a `--space-4` inset on the stage's `--surface-2`, so no headline or edge is cut
  off. A picture not yet measured is `contain`, the answer that cannot crop.
- **Ways through it — unified carousel parity.** The stage runs on the design system's ONE
  horizontal media carousel engine, `useSnapCarousel` + `CarouselPager` (§C.1), the same one the
  `/[handle]` hero showcase (`ProfileShowcase`) runs on, so the two behave identically. A drag or
  swipe scrubs the native scroll-snap track (one snap point per item); past 5px a press is a drag
  and its click is swallowed; a flick commits to the next item; ← / → step it while focus is in the
  stage; the pager centred on the bottom edge (`‹ • • • ›` on scrim glass, the active dot a pill,
  `aria-current` in a labelled group) jumps or steps, wrapping; a thumbnail jumps. The pager's polite
  status replaces the `n / m` count pill, and it replaces the hover-revealed `--surface-1` previous /
  next circles; a video preview's transport bar and a code excerpt's last line clear it. A click on a
  still opens the lightbox below, and closing it leaves the stage on the picture the reader ended on.
- **The thumbnails are fixed, and the strip scrolls.** Each is 88 × 66 (`--evp-thumb-w`, 4:3,
  `--card-radius`, `flex: none`), left-aligned with a `--space-2` gap and `--space-3` above — never
  `1fr` cells, which made a thumbnail's shape a function of the column (four of them were 234 × 68
  slivers on a laptop). Inactive ones sit at 0.72 opacity and lift to 1 on hover; the active one
  carries a 2px `--on-surface` ring (`aria-current`). When they outnumber the width the strip
  scrolls, and the active one is kept in view by scrolling the strip alone, never the page. A
  single-item gallery renders no strip.

Opening a still mounts the app's one media lightbox (`MediaLightbox`, `vw-lightbox`, its own
`lightbox.css`; Decision #184), shared with the `/[handle]` showcase and chat messages of two or more
images. It keeps only the embed container of the file modal (`.ins-embed`'s box: full viewport,
`overflow: clip`, solid `--bg`), with no header and one floating Close. The picture fits, zooms
and pans against the **viewport**, never inside a frame, through the inspector's `core/viewport.ts`.
A bitmap is never upscaled to fit and never zoomed out past the fit. A click toggles fit ↔
enlarged at the click point; wheel and pinch zoom at the pointer; a drag pans an enlarged picture and
swipes the gallery while it is fitted. A bottom carousel (Previous · thumbnail strip with an
`aria-current` ring · Next · `n / m`) is drawn only for two or more items. An item may carry a
`caption` (the changelog's release pictures do, Decision #278): it renders as a `--surface-1` band
between the stage and the tray, in `--text-sm` `--on-surface`, and is the dialog's
`aria-describedby`; an item without one renders nothing there.

**D.8.1 Pipelines and multi-stage services.** The stage ledger is a **continuous vertical timeline
track**: one hairline running the full height of the run, with each stage's step number in a small
circular **outline** on it (a `--primary` ring with the numeral on the surface pair). The ring was
originally chosen to route around `--on-primary` on `--primary` measuring 3.57:1 in dark; §B.12.2 has
since fixed that pair at the token layer, so the ring is now a composition choice rather than a
workaround — an outline reads as a waypoint on a track where a filled disc reads as a button. A
stage's title
is Section-header register, its brief is Body, its turnaround and stage budget are inline Meta.
Expanding a stage reveals its deliverable checklist (§B.9.8) **inline, without interrupting the
track** — the line runs behind the expansion, because a track that breaks at every open stage stops
reading as a sequence, which is the only thing it was drawn to communicate. It is not an `Accordion`:
that component brings a bordered panel per tab, which is the boxed accordion this rule exists to
prevent. The expansion stays native `<details>` (server-rendered, keyboard-operable, working without
script) and is **animated in CSS alone**: `::details-content` is a one-row grid whose row springs
`0fr` ⇄ `1fr` on `--spring-standard` / `--dur-medium` (the caret's own timing), with
`content-visibility` transitioned `allow-discrete` so content is not removed before the row closes
over it, and a padding-free `.evp-track__reveal` clip inside it (a box cannot shrink below its own
padding). The single track rule is on the list, so it grows and shrinks with the expansion frame by
frame and never breaks. Both reduced-motion channels jump to final; an engine without
`::details-content` opens instantly. The same ledger serves `?type=services` and `?type=projects`
(Decision #142). Lane ledger: `Stage 2 of 5 · Discovery`, plus per-stage quick-jumps.

**D.8.2 One-off deliverables.** No timeline — a single unboxed **scope checklist** (`Icon` `check` +
Body text, one row per item) under a Section header, followed by a key–value specification ledger
(turnaround, revisions, source files, commercial licence) as a two-column definition list separated
by single hairlines, never as a bordered table. Lane ledger: the delivery window and revisions.

**D.8.3 Session-based services (1-on-1).** A Session wears the Pipeline / One-Off frame exactly
(Decision #411): the media column, the hero, the lane, and a body whose primary block is the §D.8.1
timeline track with **one node per sitting** instead of per stage (`SessionPlanTrack`, the same
`evp-track` block) — the seller's title for the sitting, its length, and its description as the
`<details>` disclosure, numbered by position. A single sitting the seller did not describe renders no
track. One lead sentence above it states what a booking commits the buyer to: one sitting; a block,
whose session 1 needs a time and whose other sessions can be scheduled then or after checkout; or an
**ongoing** listing, booked one session at a time with no fixed number and no plan. The rows carry
no price (§D.7.3).

**The page carries no calendar.** The full-bleed availability stage, its Availability ⇄ Showcase
switcher and the lane's **Full schedule** secondary are retired, and `/view/[id]/schedule` 308s to the
listing. Times are chosen only in the slot picker the lane's primary opens, which names the zone it
draws them in, and the provider's too when the two differ. A time that is right for one party and
unlabelled for the other is the single most expensive error this surface can make.

**A block's picker lists every session.** The modal shows the block as the hairline `sbk__stages`
ledger — numbered rows named by the session plan — and fills a row as its time is picked: picks are
kept in time order, so the earliest is session 1, each with a remove control. Session 1 is the only
required row; the confirm control waits for it alone, and every row still without a time reads **Book
later**. Lane ledger: format and session length; primary CTA **Book session** or **Book _n_ sessions**.
The profile's Hire popover opens this SAME dialog (`SessionBookingDialog`) for a Session or Group
Session listing, in its loading state from the pick, rather than a picker of its own (Decision #453).

**D.8.4 Group sessions (cohorts).** Capacity is a **segmented track meter** on `--track-meter`
(§A.3) — filled segments for taken seats, recessed for remaining, `--space-px` seams — with the fact
stated in words beside it (`4 of 10 seats remaining`). The meter is decorative and `aria-hidden`; the
sentence is the accessible fact, because a bar cannot be read aloud and a nearly-full cohort is
precisely when the number matters. Geometry is set directly and never animated — a frozen animation
clock in a background tab must not be able to draw an empty cohort as full (§8 Decision #60). The
body is the D.8.3 frame and track: one row per sitting — the seller's plan where written, extended to
every scheduled sitting so none is dropped — each carrying its day and time (`SittingTime`: UTC in
the first byte and labelled so, the viewer's own zone once hydrated). Lane ledger: remaining seats,
then the terms the cohort was opened on (Decision #498) as key-terms rows — **Starts** (the first
sitting, with the cadence as its note: "Weekly · 3 sessions"), **Enrolment** ("Closes Mon 30 Nov,
18:00") and, when the seller set one, **Minimum** (the seat count, with what happens below it as its
note); below the lane they move, unduplicated, into one Meta-register sentence in `EntityBuyBar`
(`.evp-buybar__terms`). Primary CTA **Reserve seat**, which opens the seat panel: the cohort's fixed
sittings, the minimum restated under them, a seat stepper, the note and the seller's intake questions,
whose answers ride the seat to its order line (Decision #453). The seller opens and cancels cohorts in
the listing's Availability section (`CohortsBlock`): one hairline-separated row per cohort, its
lifecycle status as the row's one container, its start, cadence, seats against its minimum and close in
Meta text, and both dialogs addressed by `?cohort=` (ROUTING.md).

**D.8.5 Digital products** (templates · 3D assets · audio stems · video presets · code kits). The
16:10 canvas carries the **live** artefact, not a screenshot of it: `AudioVisualizer` for stems, a
the `VideoPlayer` transport for video (never the browser's own `controls` — the one default-styled control set the page would otherwise carry), an interactive viewport for 3D, a syntax-highlighted excerpt for a code kit.
Beneath it, a key–value **file specification ledger** — formats (`.blend`, `.wav`, `.psd`),
uncompressed payload size, dimensions or sample rate, the compatibility matrix (host application and
version), and the licence permissions in full — as hairline-separated rows in Meta register. Licence
is never abbreviated into a chip: it is the term of the sale, and a reader who cannot see whether
commercial use is included has not been told the price of anything.

**D.8.6 Projects — a brief being staffed.** A project renders through the SAME frame as the five
commerce bodies, never a template of its own. It has no media column, so its hero spans the frame's
two content tracks and its title is the page's
primary optical area — top-left, directly after the back link. **There is no banner** (Decision #142,
retiring the slim strip of Decision #96(B)): the client's identity is the seller line — face, name and
role headline. Then title · one inline meta line (live stage · classification · leading skills) ·
summary · the seller line, whose score jumps to the client reviews below.
The body is a two-column details ledger (type · current stage · stage count · open seats · posted
by), the roles being hired as ONE inline meta line, and the stage run on the §D.8.1 timeline track
with its seat facts and open roles shown. The conversion rail is `ProjectLane` in the END column,
the SAME `.evp-card` as `EntityLane` (D.7.1–D.7.2, Decision #523), built from the same lane parts
(`lane-parts.tsx`) and carrying no identity band — the client is named once, in the seller line: the
per-ticket price (the floor, "From", for a pipeline; the fixed amount for a one-off) with the kebab
(Share project · Save project) · stage quick-jumps, capped at `CARD_STAGE_LIMIT` with an "N more
stages" jump · summary ledger · a footer carrying ONE inverted primary **Apply to project** and ONE
ghost **Message client** (a team's or a business's brief reaches its owner, and the ghost is withheld
when the read names none — Decision #422 (b)) — no secondary, since a brief is applied to and never
basketed. It pins to the listing card's line and steps below the band as it reveals; the owner's
preview (`.evp[data-mode="preview"]`), whose Details ⁄ Preview band never collapses, reserves the
band's height for the whole visit (`--evp-band-offset`), so its card pins one gutter below the band.
In the authenticated shell the card sits at `--z-raised` — BELOW the in-flow header band — so a card
carried up by the frame's foot passes under the band instead of covering it.

The project hero and body keep every archetype's order (Decision #520): the Meta line, the title, the
owner's seller line with the client-review anchor, the description; then **Project details** (its
"Roles needed" a ledger row, no longer a section of its own) and the stages.

Below the body, at the product owner's direction (Decision #142, reversing #44/#96): **"More by
[client]"** — the client's other public briefs as project cards (stage pipeline shown), first —
then **"Similar & recommended"** — other clients' briefs ranked by shared skills, then classification;
a brief sharing no skill is dropped, not padded in. Since Decision #520 both are carousels in a
full-width row beneath the frame (`.evp-railsrow`, so the sticky lane comes to rest at the body's
foot), each project card about half the rail (`.ex-rail--projects`: one card under a 36rem rail, two
up to 96rem, three to 128rem, four past it) and held to two rows of metadata (the stage run and the
skills one line each, the description two) — and then the **client's reviews**:
the reviews freelancers left on the owner AS A CLIENT (the client track only — a client's helper
reviews are a different reputation), read through `org.get_profile_reviews`, which releases an
engagement's title only when that project is `public`; an unlisted or private engagement prints
nothing rather than a placeholder. A client nobody has reviewed reads "No freelancer has reviewed …
yet", never a 0.0 score. Payment-timeliness and spec-clarity sub-scores are NOT rendered: no column
stores them (flagged in Decision #142).

**The owner's preview (`/projects/[slug]/preview`, View Mode 2 of 2)** is the same `EntityViewPage` in
`mode="preview"`, composed by the same service from the owner's own rows (drafts included): the back
link's row carries a one-line Meta notice — _This is how freelancers and applicants evaluate your
project brief._ · **Edit details** — with no fill, border or dismiss; there are no rails and no
reviews; the lane has no kebab; and the lane footer and apply bar NAME the applicant's two actions
(_Applicants act here_ · Apply to project · Message client) instead of rendering them — a disabled
Apply would be a control that does nothing (§3 gate 11). Below the frame breakpoint `ProjectApplyBar` re-homes the
price and the rig into the body (§D.7.4), and the header band is the same `EntityStickyHeader` a
listing shows, labelled _Project_. Read as a Gutenberg diagram: primary optical area (top-left) =
title + identifiers; strong follow (top-right) = the lane's identity and price; weak follow (body) =
the ledgers and the stage run; terminal (bottom-right) = the pinned Apply.

**Apply and its cost (Decision #154).** Beneath **Apply to project**, in the shared `ProjectCtaRig`
(so the lane and the apply bar quote one cost, §D.7.4), sits the required disclosure of what the
primary spends — `1 proposal token · 12 ready` (`AllowanceDisclosure`) — as centred inline Meta text,
never a chip. Apply opens `ProjectApplyModal`, mounted ONCE per listing (not in the lane or the bar,
which hide each other by `display`): stage · role (only roles that take proposals) · **apply as**
(yourself, or a team you may bind) · an optional cover note, with the cost in the footer's Meta
register beside the one primary, **Send proposal**. Its pre-flight statement is an `InlineNotice`
used inside a dialog (the `prop-notice` modifier keeps the glyph beside a two-line sentence and drops
the notice's own edge padding): the pacing limit with a live `04h 12m 30s` countdown — the ticking
figure is `aria-hidden` and a still phrase ("about 4 hours 13 minutes, at 11:52") is spoken instead,
because a figure changing every second inside a live region would be announced every second — the
spent week with its reset and the upgrade, a one-member team, or a missing `bind_seat`. When the
status refuses, Send proposal is disabled; while the allowance runs as a meter only, the notice says
the application will still go through and the primary stays live. "Applied" is derived from the
viewer's real pending proposals, and pressing it opens the same dialog, which lists them first with
the quiet text action **Withdraw proposal (refunds 1 proposal)** (two presses — the action, then
Confirm — because a withdrawal cannot be taken back). `/projects` carries the same list under the
portfolio ("Your proposals": hairline rows, the lifecycle status the one contained thing).

> **Merge gate.** An archetype PR is not mergeable if it boxes the stage ledger, scope list or spec
> table; breaks the timeline track at an expansion or builds it from `Accordion`; renders session
> times without naming the zone the grid is drawn in, or claims a zone the engine is not using;
> confines the booking calendar to a hero column, or ships a second/one-way availability switcher;
> encodes seat capacity in an animated property or omits the spoken count; reduces licence terms
> to a chip; or renders a project through a frame of its own — a boxed stage card, a pill for its
> classification or roles, a banner of any scale, an Apply control anywhere but the lane footer
> and the below-breakpoint apply bar, or a live Apply/Message control on the owner's preview; or
> names an engagement in a review whose project is not `public`.
### D.9 Notifications — the header drawer and the inbox page

The in-app inbox has two surfaces over one read model (`comms.notification_feed` through
`/api/notifications/*`, `NotificationInboxBackendService`): the header **drawer** and the
**`/notifications`** page. Both are built from the same parts in `features/notifications/`
(`NotificationList`, `NotificationRow`, the `useNotificationFeed` hook, the category options), so a
rule stated here holds on both. Islands stay dumb: they call the thin `NotificationService`, never
Supabase. Neither surface has a category tab strip (Decision #429): filtering is a compact control
in the drawer and the middle-nav lane on the page.

**D.9.1 Anatomy — the drawer.** A right `Drawer` (§B.10, `--drawer-w`) titled "Notifications",
top to bottom: ONE **utility row** — the **category `Select`** (`size="sm"`, `panelWidth="auto"`; All
categories · Money · Work · Messages · Schedule · Discovery · Account · System, each option's unread
figure its Meta-register second line), the **All · Unread** `SelectButton`, and **Mark all as read**
(`Button variant="text" size="sm"`) at the inline end, wrapping under the two filters on a narrow
panel rather than clipping; then the slice's **rows**; and, in the pinned **`footer`** slot
(§B.10.8), one link — **View all notifications**, a tier-4 `neutral` `outlined` full-width link to
`/notifications` on the same category and view. The rows bleed to the panel's edges (the body's own
padding is cancelled on the list, then re-applied inside each row) so the unread step and the
hairlines run edge to edge. Opening a row's link closes the drawer. The Select's panel portals above
the drawer (§B.10); nothing stacks a second scrim. **Loading:** `NotificationDrawer` is a light host
in the shell bundle; the feed UI (`NotificationDrawerPanel`) is fetched in its own chunk on the
trigger's hover or focus, or on first open, and opens as soon as it lands — a chunk that cannot be
fetched sends the press to `/notifications` instead.

**D.9.2 Anatomy — the page.** `/notifications` (ROUTING.md) has its own **middle-nav lane**
(`notificationsLaneFor` → `NotificationsLane`, in place of the default section switcher): the
find-in-inbox `LaneSearch` (through `LaneSearchField`) in the `LaneHead`; two `LaneSection`s of
`NavItem` rows — **Views** (All notifications · Unread · Archived, glyphs `inbox` · `bell` ·
`archive-box`) and **Categories** (All categories and each category, with its glyph from
`inbox-icons.ts`) — each row's figure plain `tabular-nums` text at its end (All notifications =
`total`, Unread = `unread`, a category = its unread, a zero dropped; Archived has none, the summary
carries no archived figure) spoken in the row's name; and the `LaneFooter`'s `LaneCollapseButton`, with the
collapsed rail showing the same rows as icon links (a dot, not a figure, where there is something to
count). Every row is the real address of its filter; a plain press is answered in place through the
shared `inboxFilter` signal, a modified one is left to the browser. The **body**, at
`--measure-wide`: a display-register title "Notifications" with the open category's **unread
figure** inline in the Meta register ("12 unread in Money"); at the inline end **Mark selected read**
and **Archive selected** while rows are ticked, otherwise **Mark all as read** (all tier-4 `neutral`
`outlined`), then **Notification settings** (`openSettings("notifications")`, the contextual modal);
a Select all checkbox above the rows; the rows and **Load more** (keyset on `created_at`). The
filter is the URL — `?category=&view=&q=`, replaced in place, defaults omitted — so any state on
screen is a deep link. **Below `--bp-md`**, where the shell removes the lane (§D.3), the body opens on
the **filter bar** (`InboxFilterBar`: Status `Select` · Category `Select` · `LaneSearch`, one wrapping
row, `display: none` from `--bp-md` up) — the lane's duty moved, never duplicated on screen; only the
padding and the title step down (`--text-3xl` → `--text-2xl`).

**D.9.3 Categories.** All categories · Money · Work · Messages · Schedule · Discovery · Account ·
System — the `comms.notification_category` enum **minus `marketing`**, which lives only in Settings →
Notifications (a promotion is never a filter in someone's inbox; an in-app marketing row, if a user
opted into one, still lists under All categories, its meta reading "Projective"). A category's
figure is its unread count from `/summary` (`byCategory`, sparse — absent is zero; All reads
`unread`), capped at `99+`, `tabular-nums`, as inline text — a figure in the drawer's option line or
the lane row, never a badge (§B.11).

**D.9.4 The row.** One `<li>`, separated from the next by **one `--hairline`** — never a card, never
a radius, never a shadow (§B.9). Left to right:

- the **actor's avatar** (`UserAvatar`, its picture, else `DEFAULT_AVATAR_URL`, else initials); the
  platform itself (no actor) is the row's **category glyph** on a solid `--surface-2` circle. Both
  are `--space-6`, as is the loading placeholder's circle;
- the **title** (`--text-md` / `--fw-medium`, `--on-surface`);
- the **body** (`--text-sm`, `--text-secondary`, clamped to two lines);
- ONE **meta line** (`--text-xs`, `--text-secondary`, `tabular-nums`): **category · context · relative
  time**, middot-joined inline text — never pills (§B.11). Context is the project or stage the
  payload names (`project_title` → `stage_name` → `entity_name`), omitted when it names none;
- the **unread mark** — a `--space-2` `--primary` dot in the leading gutter, level with the title;
- **Archive** — an icon-only text `Button` (`archive-box`) behind a `Tooltip`, named "Archive: …", a
  sibling of the link, never inside it; revealed when the row is hovered or holds focus, always shown
  where the pointer cannot hover (`@media (hover: none)`).

The row's main area is **a link to `actionUrl`** that marks the row read on click (`keepalive`, so the
write outlives the navigation). A row with no unambiguous destination (`actionUrl` is `null` — never
a broken link) is a button that only marks it read. **Unread** = the row sits on the **next solid ramp
step** of the surface it lists on — `--surface-1` in the drawer (on `--surface`), `--surface-2` on the
page — never a translucent wash (§B.4.2); the link's name is prefixed "Unread:" for assistive tech.
The title's weight does not change with read state (§A.4: levels never differ by weight alone).

**D.9.5 Grouped rows.** A row the router collapsed (`group_count > 1`, keyed by `group_key`) is ONE
row with the latest event's title and body; its count rides the meta line as the last item —
`Messages · 2h ago · 3 updates`. No stacked avatars, no expander: opening it goes to the conversation
or object that holds all of them.

**D.9.6 States.** **Loading** — five placeholder rows (the lead circle, then title, body and meta
bars inside the real row's own line boxes, so each is exactly a row's height; `Skeleton
animation="shimmer"`), `aria-busy`; while **Load more** reads, two more placeholder rows sit
under the list and the button stays in place, `aria-busy`, so focus never drops. **Error** — an
`InlineNotice` with the server's sentence and **Try again**; a failed _write_ rolls the optimistic
change back and shows the same notice above the rows. **Empty** — an `EmptyState` (`bell`) whose
sentence names the slice: "No notifications yet" · "No money notifications" · "Nothing unread in
Work" · "Nothing archived" · "Nothing matches “…”". Empty is not an error and never offers Retry.

**D.9.7 Mark all as read** is **scoped to the open category** (`POST /read-all { category }`; All
categories sends none), applies server-side — so rows beyond the loaded page move too, whatever the
view or search — and is `aria-disabled` (inert, still focusable) when the category has nothing
unread. On the page, while a selection exists it gives way to **Mark selected read** and **Archive
selected**; a **Select all** checkbox (indeterminate on a partial selection) heads the rows. The
Archived view has no selection, no archive control and no Mark all — there is nothing left to
dismiss (restore is not built).

**D.9.8 Seen vs read, and the header dot.** The header trigger keeps its **dot, never a count**
(§D.1). It shows while `/summary.unseen > 0`. Opening the drawer (or the page) calls `POST /seen`,
which clears the dot without marking anything read; reading is per row or per mark-all.

**D.9.9 Realtime behaviour.** The shell **polls `GET /api/notifications/summary`** (Decision #173):
every 30 s while the tab is visible, at once when it becomes visible again, never while hidden. ONE
poller runs per page — started by `UserActions`, so the dot never waits on the drawer's chunk — and
publishes the summary on a shared signal; the dot, the drawer's options, the lane's figures and the
page's unread figure read it. When `total` or `unseen` **rises**, an open list re-reads its first page
and **prepends only rows newer than its head** (known rows take their fresh state; nothing the reader
is looking at reorders), then marks the inbox seen again. Arrivals are announced in a `polite` live
region, **rate-limited**: the first speaks at once, later ones inside the next 8 s are summed into one
"N new notifications". Nothing animates in; the Archive reveal's fade and the rail's press scale are
removed under both reduced-motion channels.

**D.9.10 Search.** The lane's search (and the phone bar's) matches **title or body**,
case-insensitively, server-side (`?q=` → `/api/notifications?q=`, 1–100 characters; PostgREST
delimiters and wildcards are made inert, so a typed `%` or `,` matches nothing special). Typing is
applied once it rests for 250 ms; the field shows what is typed at once.

**D.9.11 Accessibility.** The drawer's filters are a labelled group ("Filter notifications") of a
`Select` named Category and a `SelectButton` named Show; the lane's groups are `nav` landmarks
(Notification views · Categories) whose rows mark the open filter `aria-current="true"` and speak
their figure ("Money, 3 unread"). The rows are a `role="list"` inside a region named for the slice
("Money notifications, unread"); every control has a name that includes the row's title ("Archive:
…", "Select: …"). Writes announce their outcome in the same polite region ("Notification archived.",
"All marked as read.").

**D.9.12 Dev Context Switcher.** The `notifications` axis (Auto · None · Many unread · Realtime burst)
substitutes the inbox client-side through `notification-sim`, which honours the category, view and
search: no notifications at all; 56 rows across every inbox category, most unread (counts, paging,
bulk select); or a small read inbox plus eight arrivals 1.2 s apart while the poller runs at 1 s (the
merge, the dot, the rate-limited announcement). Nothing is written to the server.

> **Merge gate.** A notification surface that boxes a row, draws metadata as a pill or tag, washes an
> unread row with a translucent fill, prints a count on the header trigger, gives marketing a filter,
> brings back a category tab strip, nests the archive control inside the row's link, stacks a second
> scrim over the drawer, or reads Supabase from an island is not mergeable.

### D.10 Workspace console — the four-zone lane, the header band and the footer rig

`/teams`, `/businesses` and every console beneath them (Decision #61) fill the middle-nav frame
(§D.2, §D.4) with three chrome islands. Each one's rules are a pure, unit-tested model in
`apps/web/features/workspaces/core/`. Those models and the decision rows are the source of truth,
and this entry only points at them:

- **The lane, in four zones** (Decision #255, Teams L1; the console zones are Decision #306's, their
  order Decision #307's). Top to bottom: the header strip, the context controls, the views and the
  docked footer, the `/projects` lane's order. `laneZones` (`lane-model.ts`) composes them, and the
  expanded lane and the collapsed `WorkspaceRail` both read it. The context zone is always drawn and
  opens on the find-in-lane `LaneSearch`, icon-first in a `LaneBar` as `/projects` draws it; the head
  gives up its block-end hairline so head and context read as one band, closed by one hairline above
  the views. On the roster index the head carries the title and a count line; the context zone holds
  the search with the Invitations toggle beside it (a `LaneIconButton` with a dot while invitations
  wait, set apart from the partition), then the All · Owned · Member `LaneTabs` (the shared lane tab strip, Decision #324); the footer holds
  the collapse toggle and at most one `LaneCreateButton` (§C.1). Inside a console:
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
    "+" opens the create modal in place on the console and links to `?create=1` from every other page.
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
  rig in step with `?view=` ([`ROUTING.md`](../architecture/ROUTING.md)).
- **Members** (Decision #319) wears the project roster's anatomy: the project's `MemberSectionBar`
  (Members · Requests · Invitations, the seats line and the faces at its end) over its
  `MemberToolbar` (search and a role filter over the roles somebody holds; the table sorts by its own
  header, #224), then the People `DataTable` ⇄ cards on the footer zoom, a queue, or the org chart.
  The cards ARE the project roster's `MemberCard` shell (the workspace `MemberCard` only fills its
  slots: role headline, title · stake or envelope, overrides, workload · joined foot, Message and
  kebab; the owner's crown and a team member's availability dot named for the workspace through
  `authorityLabel` / `presenceLabel`). The org chart turns the whole body into an SVG canvas (`OrgChart`, geometry in
  `org-chart-layout.ts`): an endless dotted ground, `OrgChartNode` cards on elbow connectors, drag to
  pan, wheel and pinch to zoom about the pointer, the bar floating over its top edge. An
  `OrgChartNode` (Decision #322) is a fixed 220px card — an SVG rect (`--surface-1`, a
  `--hairline-color` non-scaling stroke, `--radius-base`) under an HTML body in a `foreignObject`: the
  36px `Avatar` and the role in the section-header register (uppercase `--text-2xs`, `--text-secondary`
  — text, not a pill, §B.11), the name (`--text-sm` · `--fw-medium`) over `@handle` · title (Meta
  `xs`), and a tabular foot (Workload · Stake, else Joined). A manager's fold toggle (chevron + the
  count below) sits on the card's lower edge, a pointer shortcut for the tree's Left / Right.
  **Picking a member** in the table, the cards or the chart opens the **member inspector**
  (`MemberInspector`, Decision #322): docked in the middle-nav panel from 1280px with no scrim, a right
  `Drawer` with its backdrop below; `?member=<handle>` is its address. Its dossier
  (`MemberDetailPanel`) is a head (48px avatar · name · handle · role · title, then joined · workload ·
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
  Discard and Save keep their words). On the roster index the rig's New
  is a tier-4 utility beside the lane or its collapsed rail. With the lane off-canvas it is the
  tier-2 create, or the lane's plan reason where the plan admits none, and beside the rail the rig
  says that reason too (Decision #245 (k), §B.8.2). That swap follows the frame's own `px` lane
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
  with its fix; the allowance meter is the band's trailing meta, and each stage's Wᵢ moves into the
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
  rail in place of the catalogue lane. The toolbar keeps the search and the shared Filter popover
  (`CatalogueFilterPopover`, the lane's own control: sort, Status · Highlights · Delivery model
  (services only) · CREATE category as `LaneFilterIcons`, applied live, no counts) at every width
  (Decision #323, replacing #312 (D)'s Filter dialog). The rules are `lane-model.ts`, unit-tested.
- **Files** (Decisions #315, #317, #723) is the `/files` drive's chrome over the entity's library:
  `FilesHeaderBand` (`routing="query"`) and `FilesFooterRig` (no Connect drive, the entity's
  `QuotaRing`) in the console's header and footer slots, the body in `FilesFrame` with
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

### D.11 The navigation progress line (Decision #672)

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

### D.12 Settings pages — group cards, the header band and the save pill (Decision #691)

Every `/settings*` page — the console's section pages, `/settings/verification` and the hub — is one
**820px reading spine** (`--stg-spine: 51.25rem`, centred, as Home's #677) under the middle-nav
frame's **header band**.

- **Header band.** `settingsHeaderFor` (`features/settings/core/settings-slots.tsx`) registers
  `SettingsHeaderBand` in the frame's HEADER slot on every `/settings*` URL. Its start side is an
  interactive `Breadcrumb`: `Settings` on the root and `Settings / <section>` below it, the first
  crumb linking to `/settings`. Its end side holds a seller's compact Discovery Score strip
  (`DiscoveryScoreStrip compact context="settings"`, #690), read only for a freelancer. The band keeps
  the band contract (`.cal-band`, §D.10): exactly `--shell-midnav-header-h`, `--space-4` inline
  padding, transparent over the shell band's solid `--surface-1`, never wrapping. Below a 48rem band
  (a container query on `.stg-band`) the strip steps out and the trail keeps the row; above it, the
  strip's next-step segment ellipsizes first. The band replaced `SettingsBreadcrumb` (#346 (E)) and
  still shows below `--bp-md`, so it remains the page's way back up where the lane is gone.
- **Moving between pages swaps in place (Decision #699).** The band and the page are two Fresh
  Partials. The lane, the breadcrumb and the hub's cards replace only those two and leave the shell
  and the lane mounted, so the lane's search and scroll stay put. The lane's highlight and the
  breadcrumb move to the destination the moment a swap starts, so a slow swap's skeleton never sits
  under the departing page's location; the lane's attention marks follow the arriving page. A swap whose answer arrives within 180 ms shows only the top progress line
  over the old page until the new one renders; a slower one shows the arriving page's skeleton (its
  `SectionHead`, then its group cards in shimmer) in place of the old page, never a blank. A swap
  that fails reloads the address.
- **Group cards, on the page only.** In `mode="page"` each `SettingsBlock` is a group card
  (`.stg-block--card`): solid `--surface-1`, one `--hairline` rim, `--card-radius`, `--space-5`
  padding, its rows divided by single hairlines and never boxed again. Verification's checks are the
  same cards (`.vrf > .vrf__group`); a business is a row of the Businesses card, never a card of its
  own. The `?settings=` **modal** keeps the flat rhythm: the dialog is an elevated panel, and a card
  inside one is the §B.4.2 violation. This amends the separation ladder for settings pages only — a
  static group of controls on a page reads as one unit, and the rim is its one hairline.
- **A block's one line can carry a hint** (Decision #700). `SettingsBlock`'s `hint` sits at the end
  of its description's line: a `HintPopover` holding what would otherwise make the line a paragraph,
  as a short list (`.stg-hint__points`) and one link on to Help (`.stg-hint__more`). Integrations →
  Calendars uses it ("How calendar sync works", linking `/help/integrations`).
- **The Unsaved-changes pill.** `FormFooter` in page mode renders `SaveBar`: a pill floating at the
  bottom centre (sticky, `inset-block-end: --space-5`, zero layout height so it never pushes the
  page) — `--surface-1`, a `--hairline-strong` rim, `--radius-full`, `--elevation-medium` —
  holding a `--warning` dot with "Unsaved changes", Discard (text) and Save. It rises and fades in on
  `--spring-standard` while the draft is dirty, stays while saving or after a failed save, lingers
  2.4s after a save to say so, and is `inert` while hidden; both reduced-motion channels drop the
  transition. The outcome is also announced from a visually hidden polite live region outside the
  pill, so a screen reader hears it whether or not the pill is on screen. The modal keeps its
  in-flow footer.
- **Status glyphs.** The Identity and Payouts cards lead their status with `StatusMark` (§B.11.2): a
  check circle in the success tone once done, a warning triangle in the warning tone while an action
  is owed, so every state carries a word and a silhouette as well as a colour.
- **Controls.** Every settings control is a `@projective/ui` one. Away replies use `InputText` for
  the rule's name and keyword, `DateTimePicker` for its window (12-hour, as the calendar's pickers),
  and the compact `marks` `RichTextEditor` for the reply, which is stored as the plain body plus a
  message Delta (`comms.auto_responses.message_delta`) and sent formatted.

FLAG: the brief named `--radius-card`, `--radius-pill` and `--elevation-mid`, which do not exist;
built on `--card-radius`, `--radius-full` and `--elevation-medium`.

### D.13 Wallet pages — the hero and the lane stay, the sheet swaps (Decision #708)

Moving between the four `/wallet` pages (Overview · Transactions · Analytics · Invoices &
statements) swaps only the sheet. The lane stays mounted: its page links, Pots & reserves, Scheduled,
the gate and its collapsed state. So does the hero: its aurora, scope pill, currency tabs and money
pills. A swap starts from the lane's page links, the phone's page strip, the overview's "View all",
the cash-flow card's "Analytics", or Back and Forward. The parts are listed in §C.1.

- **At once.** The lane's highlight and the hero turn to the destination as the swap starts: the
  full balance hero for the overview, the compact banner titled with the page elsewhere.
- **After 180 ms.** A swap whose answer has not arrived takes the old sheet out of the flow and draws
  the destination's sheet skeleton under the hero. A quick answer shows no placeholder.
- **The end.** The arriving sheet takes over, the polite status names it, and focus moves to the
  hero's title if it lived in the old sheet.
- **Never under a money flow.** While a top-up, transfer, withdrawal or any other wallet dialog is
  open, nothing swaps: a link loads the ordinary way, and Back or Forward reloads the entry. No
  dialog opens while a swap runs.
- **Full loads.** Another wallet or currency wallet (the scope carousel, the currency tabs), a
  retired deep page, and every link off the wallet.

### D.14 Home tabs — the band and the tabs stay, the body swaps (Decision #709)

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

## Part E — Contracts & merge gates (summary)

A PR touching `@projective/ui` must satisfy (enforced via root `CLAUDE.md`):

1. Token-only styling — no literal colors/radii/durations/shadows.
2. BEM class naming; no framework CSS; no CSS-in-JS.
3. Separation-hierarchy rule (§B.4) — full borders on interactive elements only.
4. Reduced-motion + the four a11y overlays (§A.5) honored; comprehensive ARIA.
5. Responsive at Desktop/Tablet/Mobile without app-side overrides.
6. New/changed component ⇒ its entry in the §C.1 roster + this spec updated **in the same change.**
7. **The seven component laws** — §A.7 field state contract, §B.7 iconography, §B.8 buttons, §B.9
   cards, §B.10 overlays, §B.11 anti-tagification, §B.12 button feedback & the contrast invariant.
   Each carries its own gate paragraph; they are listed here so a reviewer has one place to check
   rather than seven.
8. **§B.12's contrast invariant is machine-checked, and that is the point.** Every filled
   `--<role>` / `--on-<role>` pair must measure ≥ 4.5:1 in all four mode/contrast states, a
   mode-adaptive pair must reach ≥ 7:1 in dark, no pair may narrow under `data-contrast="high"`, and
   `--primary`/`--on-primary` must be byte-identical across every state (§A.1.1). `--accent` /
   `--on-accent` (§A.1.2) is in the set on the full terms — ≥ 4.5:1 in all four states, ≥ 7:1 in
   dark, never narrowing under high contrast — and, being fixed-polarity (light fill, dark ink in
   every mode), its hover and press blend toward a light pole, never toward `--on-surface`; its
   light fill's sub-3:1 page visibility (2.42–2.97:1, 2.11:1 pressed) is a logged deviation
   (Decision #157 flag (b)), not a precedent. Press
   feedback must be `transform`-only, must move no box-model property, and must be disabled by
   **both** reduced-motion channels. The colour half is pinned in
   `packages/ui/system/core/theme-engine.test.ts` because it is the one law here whose failure is
   invisible to a source-reading review — the pair it governs shipped at 3.57:1, and at 1.75:1 under
   the accessibility overlay, for months without anyone reading a stylesheet and noticing.
9. **The three composition laws** — §A.4's four typographic registers (hierarchy over raw weight),
   §B.4.1–B.4.3 (asymmetric spacing, solid tonal steps, functional transparency only), and §D.7/§D.8
   (the conversion lane and the entity-view archetypes). These govern how a *page* is assembled
   rather than how a *component* is built, which is why they are listed apart: a PR can satisfy every
   component law and still ship a boxed, tagified, three-column view page.
10. **Screen-sharing obscurity (§B.14).** Every sensitive value carries its `ui-obscure` tier under
    `data-screen-share="active"` from the first paint. No masked node keeps its raw value in an
    attribute, and blur never runs nested or on a dense surface.
11. **The design-token gate (Decision #341, ruling E3 Q6).**
    `apps/web/utils/design-tokens.gate.test.ts` (part of `deno task test:unit`) reads every sheet of
    `packages/ui` and `apps/web` and names `file:line` for (a) a `var()` without a fallback that
    resolves to no declaration in any sheet, no `buildScheme` key and no property a TypeScript file
    sets; (b) a literal radius, transition or animation time, or box-shadow; (c) a `card` block whose
    padding, corner or media ratio is not a `--card-*` token (§B.9.6); (d) a `--primary` /
    `--accent` wash to `transparent` on a state selector; and (e) a translucent resting fill
    (§B.4.2). A ratchet holds each count to `design-tokens.baseline.json`: a count that rises or a
    sheet that joins a rule fails, and a count that falls prints the lower figure to commit
    (`DESIGN_TOKENS_BASELINE=write`). Rules (a) and (c) stand at zero; the landing's off-system
    paths below are exempt from (b)–(e), never from (a).

**Off-system surfaces (Decision #280).** The marketing home page and its extension page are the one
sanctioned exception to items 1, 3 and 9, and to §B.9 (cards) within item 7 — never to items 2, 4,
5, 6 or 8: `apps/web/features/landing/**`, the `/` route and the `/features` route may carry their
own palette, type, radii, shadows, glass, glows, cards and motion — but only as `lp-` BEM classes
and `--lp-*` tokens scoped to `.lp-root` (and `.lp-portal` on a portalled panel), with the token
values declared once in `features/landing/styles/lp-theme.css`. What stays enforced there:
accessibility (AA contrast on every text-over-effect, keyboard paths, ARIA; focus follows the
app-wide no-focus-ring directive, so the landing draws no ring either — #285 (A)), both
reduced-motion channels, islands never touching Supabase, thin routes over fat services, security,
SEO and the landing's performance budget ([`flows/LANDING.md`](../flows/LANDING.md) §7).
`apps/web/features/landing/core/lp-leak.test.ts` (part of `deno task test:unit`) fails, naming
`file:line`, on any `lp-` name or `--lp-*` token outside those paths; its allowlist reaches only the
six footer files #285 (B) names — there, the `lp-footer` BEM family exactly (plus the block's three
ids and one keyframes name), footer-local `--lp-*` tokens declared in the file that reads them, and
`marketing/styles/hero-search.css`'s one `--lp-hair-strong` read — until that block is renamed
after P8. `core/lp-theme.contrast.test.ts` recomputes every §3.3 contrast pairing of
`flows/LANDING.md` from `lp-theme.css` and fails a cell below its floor or a published cell that
no longer matches. Every gate in this document still applies everywhere else,
including to app components rendered inside the landing (the board mock keeps the app's own tokens),
and the exemption widens only by a new decision row.

- **`LandingShell`** (`features/landing/components/LandingShell.tsx`) is the chrome of `/features`
  (alone since `/` became the Explore Home, Decision #349), in place of GuestShell / UserShell (`ROUTING.md`, `(public)/_layout.tsx`): the solid
  `.lp-root` canvas; a skip link to `PAGE_CANVAS_MAIN_ID` (#285 (C)); the app's one guest header,
  `SiteHeader` (Part D; it replaced the landing's own `LandingHeader`, #347), with
  `products={false}` so its Explore megamenu names no Products pillar until W2 (#298 (E)) and "Open
  app" for a signed-in visitor; the `<main>`; and the unchanged `PublicFooter` rendered after
  `.lp-root`, outside it, so neither namespace's tokens reach the other (#285 (B)). `.lp-root` sets
  the package's `--chrome-pinned-h` hook to `--site-header-pinned-h`, `--lp-header-h` reads
  `--site-bar-h` and `--lp-header-inset` reads `--site-header-gap` (the floating bar's bottom edge,
  #348). The `FeatureDemoDialog` island, which `/features` always renders, carries `lp-theme.css`,
  `lp-shell.css`, `lp-faq.css` and `lp-final.css`, since a stylesheet imported by a server component
  never reaches the page. No landing surface draws a grid, spotlight or grain (Decision #349).
- **`DemoStage`** (`features/landing/components/`) is `#demo`, the demo stage (L3): the server
  renders the section header, the one h2, the always-visible stage note and the role note
  (**`DemoStageHeader`**), then the **`DemoHost`** island over **`DemoStageView`**, the stage's
  markup as a pure function of its state — a tablist of four links (`/features?demo=…#demo`, which
  the thin controller renders open with no JavaScript; `/?demo=` answers a `303` there, Decision
  #349) with a roving tab stop and manual activation, one
  `tabpanel` per tab (the closed ones `hidden`), each a straight-on window (`--lp-window`, the
  section's one elevated object) whose viewport reserves its aspect ratio (3 / 4, 4 / 3 from
  `--bp-sm`, 16 / 9 from `--bp-lg`, 2 / 1 from 1280px) around the tab's poster and crawlable
  description, then the caption and "Start again" (named by its own words, #298 (D); it keeps its
  room and shows only while a demo is live). Server-rendered, every tab is its own tab stop; the
  roving tab stop starts once `DemoHost` hydrates (#298), and below `--bp-md` the host scrolls the
  open tab into the strip's view. Each poster (`.lp-demo-poster`, one `role="img"`, `inert`) is a
  server-rendered still of its demo's opening picture drawn by the demo's own parts, handed to the
  island as JSX props (`children` for the board, `paymentsPoster` / `bookingPoster` /
  `splitsPoster`); `DemoHost` carries every demo's stylesheet so a poster is styled with no
  JavaScript. `DemoHost` opens tabs in place (`history.replaceState`, no scroll jump; same-page
  `?demo=` links included), and once the stage nears the viewport imports only the open tab's demo
  module (`components/demos/*.demo.tsx`, outside `islands/`, each its own lazy chunk) and renders it
  with the `core/demos/demo-contract.ts` props: the server's fee, either reduced-motion channel read
  live, the "Start again" count and the stage's one polite live region. Every demo's frame mode and
  controls share `lp-demo.css`'s chrome (`.lp-demo-frames`, `.lp-demo-counter`, `.lp-demo-step`,
  `.lp-demo-btn`, tier 1 `.lp-demo-btn--money` only where money moves, `.lp-demo-note`). The Work
  board (**`BoardDemo`**, with **`BoardPicture`** for its poster and frames and **`BoardTicket`**
  for its faces) is the real `@projective/ui` `KanbanBoard` over the work-board model: its pointer
  drag and keyboard path where a fine pointer and `--bp-md` allow a drag, and otherwise each card's
  own "Move to…" disclosure (lanes as buttons, one lane at a time with a pager below `--bp-md`),
  lanes refusing a card exactly where the model does (`dropRefusalOf`, the product's column lock);
  one filled money control on the board (`moneyLead`, #298 (C)); under either reduced-motion
  channel, six labelled stills with Previous step / Next step. **`PaymentsDemo`** (Payment
  protection, V2; its parts **`PaymentsPicture`**: the stages on the product's funding tag, the five
  stops, the ledger, the Fair Exit results, and the server poster) is a native-range scrubber over
  `payments-model.ts`'s SQL-mirrored release and Fair Exit, "Approve and pay" its one tier 1
  control, "Try Fair Exit" a switch and the tiers native radios. **`BookingDemo`** (V4; its parts
  **`BookingPicture`**: the slot list on the product's `SlotPicker` anatomy, the booked summary, the
  group session's roster, ballot and ending, the frame stills and the poster) runs
  `booking-model.ts` over the product's scheduling rules. **`TeamPayDemo`** (V5; its parts
  **`TeamPayPicture`**: the release, the ledger rows and the poster) drives the product's `SplitBar`
  over `split-model.ts`, the mirror of `fn_team_split_plan`. Each renders its six frames under
  either reduced-motion channel; the money-moving control is tier 1 amber, everything else tier 4 or
  native. Their status text uses the stage's audited `--lp-ok-*` / `--lp-refuse-*` inks inside the
  viewport (§3.3, #298 (F)).
- **`PaymentProtection`** (`features/landing/components/`) is `#protection` on `/features` (Decision
  #349; the Money chapter's row owns `#payment-protection`), a warm band, in the editorial voice (the serif display at `--fw-medium`): the section header, the h2, the
  page body's one "payment protection (escrow)" explainer, the eight points as ONE column of
  labelled rows — a ledger, the h3 a label beside its body from `--bp-md` — and the money's five
  stops as a rail (down the page on a phone, across it between `--bp-md` and 1279px, beside the
  ledger and sticky from 1280px; its stop names in the body sans with lining figures), then the
  Fair Exit example from the `fn_fair_exit_split` mirror, and the links: "Get help with payments"
  and, only once a lawyer has reviewed the escrow terms in effect (`core/protection-terms.ts`, §9
  row 8), "Read the payment protection terms".
- **`Pricing`** (`features/landing/components/`) is `#pricing`, the second warm band:
  `PricingSection`'s serif h2 "A {fee} fee. You pay the price you see.", the lead and the worked and
  rounding examples computed with `platformFeeFor` (truncating like SQL), beside the calculator
  panel — the band's one raised object, since it holds controls. **`PricingCalculator`** (the
  island) renders `PricingCalculatorView`: "Stage price" with its "£" prefix and two steppers in one
  contour, three quick picks as underlined text buttons, then You pay · From the team's payment ·
  Projective fee · The team receives, the rows and the empty / invalid message in one grid cell,
  and a polite live region that speaks every state. Before hydration (and with no JavaScript) the
  controls' cell shows the default price as text in the same cell, so the controls appear without a
  shift and never render dead. Its notes end "Example only." (the figures are exact for a stage paid
  as one payment at the standard rate). Without a fee the panel and the examples are omitted.
- **`Faq`** (`features/landing/components/`) is `#faq`: the section header and the h2, then the
  eight questions as native `<details>` (the first open; the same text as the FAQPage JSON-LD, the
  fee question asking "Who pays the fee?" when the fee is unavailable), one hairline between items,
  a drawn plus that becomes a minus; "More answers in Help" follows the questions in the source and
  on the page alike. No island.
- **`FinalCta`** (`features/landing/components/`) is `#get-started`: the h2 "Find your team." and
  its subline, the shared hero `SearchBar` (Decision #358: the same bar as `/`, `/explore` and
  `/explore?q=`, holding the `/` shortcut as the page's only search), and the calls to action (**`HeroCtas`**, in `FinalCta.tsx` since the
  hero was retired), on the solid canvas — no grid (Decision #349).
- **`FeaturesPage`** (`features/landing/routes/`) is the page controller of `/features` (L5;
  `flows/LANDING.md` §2.5, §2.6, §4.12), behind the thin route `routes/(public)/features.tsx` (a
  `?tkv=` 303 first, then the §4.12 head, the fee from `PublicMetricsService` and the chapter
  `?section=` names). It builds the
  island-bearing parts — each chapter's still, real components only (Find & hire the Booking demo's
  opening picture, `BookingPoster`; Run the work the Work board's real kanban held still,
  `BoardPicture`; Money the Payment protection demo's opening picture, `PaymentsPoster`; Trust and
  Coming soon none, their rows beside their head — #302 (C) retired the placeholder stills), the
  `FeatureDemoDialog`, the demo stage (`DemoStage`, on the tab `?demo=` names), `Pricing` and the
  page's only search (`-final`, which takes `/`, #282 FLAG (a)) — and hands them to
  **`FeaturesPageView`**: the WebPage + ItemList JSON-LD of the printed rows, the page head (the
  section header "Features", the one h1 "Everything Projective does" and the `[P9]` subline on the
  solid canvas), the chapter index, the deep dives that left `/` (the demo stage, `PaymentProtection`,
  `Pricing` and `Faq`, whose FAQPage joins the page's graph — Decision #349), then `FinalCta`. Nothing on the page moves while browsing
  (§2.7).
- **`FeatureIndex`** (`features/landing/components/`) is the editorial chapter index that replaced
  the work order's bento grid (#288: static content is never boxed). **`ChapterNav`** — numbered
  in-page links, one sideways row below `--bp-md`, pinned under the bar from it on the canvas's
  solid tone with one hairline; `aria-current="location"` marks the chapter `?section=` names, then
  follows the chapter the reader is in (the island's `chapterAt`) — then five
  **`FeatureChapterSection`**s (`#find-and-hire`, `#run-the-work`, `#money`, `#trust`,
  `#coming-soon`), each a landmark labelled by its display h2 (weight 500; the serif on the warm
  band for Money and Trust, their number `lp-eyebrow--editorial`) under its section-header number,
  holding plain-text rows on one hairline each: **`FeatureRow`** — the h3, the §4.12 line word for
  word, any small print, then "Try it" (tier 4 outlined; named by its visible words, then the title
  visually hidden, "Try it: {title}", #302 (A)) only where L3 built the demo (Work board, Payment
  protection, Booking, Team pay) and "Learn more" (a text link, "Learn more: {title}") only where
  the help centre has the article; **`ComingSoonRow`** — static and muted, its "Coming soon:" lead in
  the stronger ink, no control. From `--bp-lg` a chapter's still (**`ChapterStill`**: the demo
  stage's own window and viewport around a real-component still, `role="img"`, `inert`) holds the
  right column beside the rows. Every control under the pinned chrome keeps a `scroll-margin` that
  clears it when focus scrolls the page (WCAG 2.4.11). The catalogue — chapters, rows, demos, help
  slugs, V10 and V11 held — is `core/features-catalogue.ts`.
- **`FeatureDemoDialog`** (`features/landing/islands/`) is `/features`' "Try it" and the page's
  stylesheet carrier (`lp-features.css`, `lp-feature-dialog.css` and every demo sheet). Each "Try
  it" is server-rendered as a link to the landing's demo stage on its demo (`/?demo=…#demo`), so it
  works with no JavaScript; hydrated, the island makes it a button that opens the app's `Dialog`
  (#171: portal, scrim, focus trap, Escape, focus back to the trigger; marked `lp-portal`) — the
  feature's name and line, the stage note `[P9]` (the intro, which alone describes the dialog), the
  demo in the stage's product viewport with its window flattened (the panel is the one elevated
  surface), "Start again" and "Learn more"; a bottom sheet sized to the demo below `--bp-md` (#302
  (D)), a centred panel from it — and imports only the pressed row's demo module, on the press, with
  the `DemoProps` contract, through the loader it shares with `DemoHost`, falling back to the link's
  address should the chunk fail. It also lands once on the chapter `?section=` names, focusing its
  h2, and keeps the chapter navigation's marker on the chapter the reader is in.
- **`LazyChatHost`** (`features/landing/islands/`) is the landing paths' stand-in for the global
  `ChatPopoutHost` for a signed-in visitor (#286 (A)): it renders and loads nothing until the tab has
  a floating chat open, then imports the real host once and renders it with the same `path`.
- **The old marketing landing is retired.** `features/marketing/components/` `LandingPage`, `Hero`,
  `HowItWorks`, `Testimonials`, `OpenProjectsGrid`, `ProductsMasonry`, `SectionHeading` and the
  landing-only `ProfileCard` / `ProjectCard` / `ServiceCard` / `ProductCard` (the Explore cards of
  the same names are separate files and stay), the `HeroParticles`, `MagneticField`,
  `ProfilesCarousel` and `ServicesCarousel` islands, and `styles/landing.css` are deleted;
  `core/landing-data.ts` keeps only the search-scope vocabulary, and the old landing's head copy and
  graph (`seo.ts` `LANDING_META`, `landingJsonLd`), its `freelancerFloor` price string and the
  `data-magnetic` hooks it read are gone. `SiteHeader`, `PublicFooter`, `SearchBar` (Explore Home's
  hero search), `NewsletterForm`, `RecentlyViewed`, `SchemaInjector` (now always given its graph by
  `JsonLd`) and the carousel helpers stay.

---

## Part F — Deferred / conflicted (awaiting a ruling)

Recommendations surfaced by the Button, Card, Iconography, Form-primitive and Overlay audits that
were **not** encoded above, because each conflicts with a standing house rule. Per the root
`CLAUDE.md` §8 rule, they are logged rather than silently resolved. Both positions are stated; none
is currently in force.

**F.1 — Focus ring: `box-shadow` composite vs. native `outline`.** _Partially resolved 2026-09-08;
the forced-colors half is still open._ _Audit position:_ the focus indicator should be an `outline`
with `outline-offset`. `outline` is never clipped by an ancestor's `overflow`, and — decisively —
**Windows High Contrast / forced-colors mode discards `box-shadow` entirely**, so a shadow ring
vanishes for exactly the users most dependent on it. _House position (§A.7.1, in force):_
`--focus-ring-shadow` is a two-tone composite because **no single colour clears 3:1 against both the
control fill and the page** — the previous single-colour ring measured 1.00:1 on `--primary` in dark.
An `outline` is one colour.

_What changed:_ both now ship, and the audit's own argument is what decides which is used where. A
zero-specificity `:where(…):focus-visible` base rule draws a NATIVE `outline` for every control that
has no sheet of its own — previously those fell through to the user agent's default, so this is new
coverage rather than a swap — and a single colour is legal there precisely because `outline-offset`
keeps the ring off the fill, which is the dependency that forced two tones. The 556 controls that
draw their own ring keep the composite, whose neutral gap layer both reads as that offset and remains
the tone that rescues the indicator on an accent fill.

_Still open, and it is the half that mattered most:_ **forced-colors** still discards the composite,
so those 556 controls remain uncovered there while the base-rule remainder is now fine. The proposed
`@media (forced-colors: active){ outline: 2px solid Highlight }` was deliberately NOT taken here — it
is the ruling this entry defers, and it would give every control two focus implementations. It is now
a smaller change than it was, since the mechanism and the geometry already exist.

**F.2 — Eight severities is more than this product means.** _Audit position:_ `help` (mapped to
`--tertiary`) carries no meaning anywhere in Projective, and `info` vs `secondary` were literal
visual duplicates until 2026-07-30 — evidence that the set is wider than the vocabulary. A smaller
set is harder to misuse, and §B.8.3's whole problem is misuse. _House position:_ the roster is
committed to **PrimeNG feature-parity** (§C.1 roster-rename note); a severity is part of that
surface, and removing one is a breaking change to a copy-paste-portable package. _Ruling needed:_
keep all seven parity severities and forbid `help` by policy, or drop it from the `Severity` union.
_Since Decision #157:_ `Button` carries two more, `accent` (filled only) and `neutral` (outlined
only), neither of which is a PrimeNG severity — the parity argument above no longer describes
`Button` exactly. Both are confined to `Button` (`ButtonSeverity`, §B.8.3) so the shared `Severity`
union, and the parity of the five other severity-bearing components, is unchanged; whether that
departure is acceptable is part of the same ruling.
_Since Decision #230 (j):_ `--tertiary` itself now carries one meaning — the business kind hue
(§A.1.3, BU1). The audit's point stands for the `help` SEVERITY, which still means nothing; but a
`help` Tag or Button would now paint in the business hue, so forbidding `help` by policy has become
the safer half of the ruling.

**F.3 — The `filled`-per-view cap vs. genuinely two-primary surfaces.** _Resolved (Decisions #337
ruling E3 D-13, #438 and #584)._ The case was the wallet footer rig's **Top up** and **Withdraw**:
co-equal money primaries that §B.8.2's one fill per decision region would have forced apart, since
both start a money flow and two tier-1 fills in one region is what the cap forbids. It no longer
arises. #331 moved the pair into the lane footer with Top up at tier 2; #438 then took every money
action out of the lane, so Top up · Transfer · Withdraw · More live only in the `/wallet` hero's
glass action-pill row (`WalletHero.tsx` `.wlt-pill`). Ruling E3 D-13 keeps those pills glass under
the #122 licence, rules #157 flag (j) the broad way (tier 1 marks every act that starts or commits a
money flow) and asked for the lane's Top up at tier 1. That lane control is gone, so #584 records the
ruling as met by the dialogs: each pill opens its movement dialog, whose commit is the flow's one
tier-1 control (§B.8.1, "Where tier 1 renders today"). An open hero holds no fill, and a dialog holds
one. A locked pill's accessible name carries its lock reason (`actionName`). Should the pills ever
become filled, the options return — (a) pick a winner and move the other to tier 2 or 4, (b) a
scoped co-primary exception, (c) separate regions — as a new decision.

**F.4 — §B.6 icon-first density vs. §B.7.7's ban on icon inflation.** _These two sections point
opposite ways and the boundary is undrawn._ §B.6 mandates a glyph on every lane row and every dense
list item; §B.7.7 bans "a decorative icon beside every label" and "icons that duplicate their
label." A lane row reading `[folder glyph] Files` satisfies the first and arguably violates the
second. _Ruling needed:_ state where the density mandate stops — e.g. "a glyph is required where it
is the row's **only** distinguishing mark at a glance, and banned where the label alone is already
unique within its list."

**F.5 — Card nesting vs. the shipped split-pane modals.** _Audit position (encoded as §B.9.2):_ no
card inside a card, and no card inside an elevated panel. _Conflict:_ four app modals (attachment
preview, ticket, project-create, submission review) are `Splitter`-based two-pane workspaces where
the panes are, structurally, containers inside an elevated panel. §B.9.2 as written condemns the
pattern; what it _means_ to condemn is a nested **surface + shadow**, not a nested **region**.
_Ruling needed:_ an explicit carve-out for a layout region that carries tint and spacing but no
shadow and no border, so the rule is enforceable without flagging four legitimate modals.

**F.6 — Toast auto-dismiss vs. WCAG 2.2.1.** _Audit position:_ a Toast carrying an action
auto-dismisses at 3000ms with **no keyboard path to reach it** — a keyboard or screen-reader user
cannot act on it at all, which is a Timing Adjustable failure, not a polish item. _House position:_
toasts are transient by design and a persistent toast becomes an `Alert`. _Options:_ (a) actionable
toasts never auto-dismiss; (b) any focus or hover within the region pauses every timer; (c) actions
are banned from `Toast` outright and promoted to `Alert`. Not encoded because all three change
shipped behaviour.

**F.7 — `--scrim-blur` vs. the glass identity.** _Audit position:_ the scrim's `backdrop-filter`
stacks on top of the shell chrome's own `--glass-blur`, and two composited blur layers over a full
viewport is the most expensive thing the app draws — on low-end hardware it is the modal-open jank.
Drop blur from the scrim; the corrected `--scrim` tint (F/B.10.2) now provides the separation the
blur was compensating for. _House position:_ glass is a stated part of the visual identity (§D.1,
§D.5), and the scrim is where it reads most. _Ruling needed:_ keep, drop, or gate behind a measured
device signal.

**F.8 — The type ramp has zero adoption in the overlay family.** Not a conflict so much as an
unbudgeted migration: `grep var(--text-*)|var(--fw-*)|var(--leading-*)` across all fourteen overlay
sheets returns **nothing**, and the off-ramp literals (`1.0625rem`, `1.05rem`, `0.74rem`, `0.72rem`)
are what produce five header-density systems and bar heights running 40→64px within one class.
Encoding it as a gate would make the next overlay PR responsible for a family-wide refactor. _Ruling
needed:_ ship it as a gate now, or as a tracked migration with a deadline. _Since then:_ most of the
family reads the ramp. The Dialog and Drawer titles take the title register (Teams Z2,
Decision #265), and `CommitReview` (Decision #247), the notices, confirms, tooltips and hint
popover read `var(--text-*)` / `var(--fw-*)`. None of the four off-ramp literals above is left in
`feedback/styles` or `overlay/styles`, but `toast.css` (`0.875rem` / `600`) and `progress-bar.css`
(`0.8125rem` / `600`) still set their type by literal. Whether to gate it stays open.

**F.9 — A queue's first-row fill vs. "a repeated action is never filled".** _As built:_ the
`/teams` · `/businesses` invitation strip gives the FIRST row's Accept the region's one fill
(tier 3) and every other Accept tier 4 neutral outlined, handing the fill on as rows are answered
(`invitation-strip-model.ts`, Decision #253); a business's Spend queue gives the first decidable
row's Approve tier 3 and every other tier 4 (`spend-model.ts`, Decision #246, BU2 step 4).
_Conflict:_ §B.8.2 says a repeated action is never `filled`. _Ruling needed:_ name the queue as a
§B.8.2 exception (one fill, on the row a reader decides first), or drop the fill so every row's
commit is tier 4 (Decision #299 FLAG (a)).

---

_Related: [`PRODUCT_SPEC.md`](../business/PRODUCT_SPEC.md) §Visual Identity ·
[`SYSTEM_ARCHITECTURE.md`](../architecture/SYSTEM_ARCHITECTURE.md) §UI ·
[`PRODUCT_MANAGEMENT.md`](../PRODUCT_MANAGEMENT.md) ·
[`packages/ui/CLAUDE.md`](../../packages/ui/CLAUDE.md)_
