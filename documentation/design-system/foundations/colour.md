# Colour: the palette and the Material You engine

Read this before adding or changing any colour token, chart hue, swatch or theme.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## A.1 The Core Palette

The brand anchor is **Brand Teal `#288690`** (from `PRODUCT_SPEC.md` §Visual Identity). Teal seeds
the tonal system (Part 2), and its own neutral pair, inverted, is the one accent role (§A.1.2). All base semantic
targets below are the product spec's values, expressed here as the token contract components
consume.

### Brand & semantic seeds

| Token | Light | Dark | Role |
| :-- | :-- | :-- | :-- |
| `--brand` / `--primary` | `#288690` | `#288690` (tonal-lifted for contrast, see §A.2) | Brand primary — tier 3 (§B.8.1) |
| `--success` | `#268C66` | tonal | "Complete" / approved |
| `--warning` | `#D98216` | tonal | "In Progress" / time-sensitive |
| `--danger` | `#D94141` | tonal | "Incomplete" / error / no-show |
| `--info` | `#3D7BD9` | tonal | Neutral-informational state (Ready / To do / advisory) |
| `--accent` | `#191c1d` | `#e0e3e3` (= `--on-surface`, monochrome — §A.1.2) | Terminal financial / conversion commit (§B.8.1) |
| `--on-accent` | `#ffffff` | `#151819` (= `--surface`) | Ink on `--accent` — the page itself (§A.1.2) |
| `--bg` | `#FAFAFA` | `#1A1A1A` | Primary canvas |
| `--surface` | `#FFFFFF` | `#212121` | Elevated cards/headers/sidebar |
| `--text-main` | `#1A1A1A` | `#FFFFFF` | Body & headings |
| `--text-secondary` | `#666666` | `#B3B3B3` | Labels, muted info |
| `--text-disabled` | `#B3B3B3` | tonal | Non-interactive |
| `--border-subtle` | `#E6E6E6` | tonal | Razor-thin indicators only (§B.4) |
| `--focus-ring` | `#4a6366` | `#b1cbcf` | Focus ring — generated, tracks `--secondary` (§A.7.3) |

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

### Contrast engineering (light **and** dark)

Teal `#288690` is chosen because it clears **4.5:1 against `#FAFAFA`** for text and holds up on
`#1A1A1A`. The rule (from `PRODUCT_SPEC.md` §Accessibility): the primary teal is verified ≥ 4.5:1
against whatever canvas it sits on. In dark mode the raw seed is **tonally lifted** (a higher tone
from the generated ramp, §A.2) rather than used flat, so contrast is preserved without hand-picking
a second hex. Every semantic color ships as a **tonal ramp** (0–100), and light/dark simply select
different tones from the _same_ ramp — one source, two selections.

### A.1a File-type families (Decision #396)

The type a person recognises a file by. Eleven fills, one per family, decided by
`fileFamily()` (`@projective/types/files`) and drawn by `FileTypeIcon` as a filled tile on cards,
list rows and the inspector. They are a fixed identity palette, mode-invariant like a brand mark, so
they are static tokens in `packages/ui/styles/index.css` and not engine-derived: a spreadsheet is the
same green in both themes and under every seed.

| Family | Token / ink | Fill | Extensions (the extended lists live in `families.ts`) |
| :-- | :-- | :-- | :-- |
| Spreadsheet | `--file-spreadsheet` · white | `#0F9D58` | `.xlsx` `.xls` `.csv` |
| Document | `--file-document` · white | `#4285F4` | `.docx` `.doc` `.txt` `.rtf` `.md` |
| Presentation | `--file-presentation` · `#202124` | `#F4B400` | `.pptx` `.ppt` `.key` |
| PDF | `--file-pdf` · white | `#DB4437` | `.pdf` |
| Image, texture | `--file-image` · white | `#EA4335` | `.png` `.jpg` `.webp` `.svg` `.hdr` `.exr` |
| Video | `--file-video` · white | `#A142F4` | `.mp4` `.webm` `.mov` |
| Audio | `--file-audio` · `#202124` | `#FA7B17` | `.mp3` `.wav` `.ogg` |
| Code | `--file-code` · white (Decision #400) | `#00838F` | `.js` `.ts` `.py` `.json` `.html` `.css`, … |
| 3D model | `--file-model` · white | `#C2185B` | `.obj` `.stl` `.gltf` `.glb` |
| Archive | `--file-archive` · white | `#5F6368` | `.zip` `.tar` `.gz` |
| Web link | `--file-link` · `#202124` | `#03A9F4` | a stored link |

Each fill names its ink as `--on-file-*`: white where it clears the 3:1 graphics floor (WCAG 1.4.11),
`#202124` on the four fills it does not. This is a graphics floor, not §B.8's 4.5:1 text floor, because
a tile holds a glyph and never a label. The type is never carried by colour alone: each family has its
own silhouette and the name and extension are always beside it. A tile is an icon, so it is not a
"tag" under §B.11; it says nothing that clicking it would change.

### A.1b Software tiles (Decision #397)

A file an application owns shows that application. `fileSoftware()` (`@projective/types/files`)
decides from the extension alone, because these formats arrive as `application/octet-stream`, and
`FileTypeIcon` draws the application's fill and mark over the family's. The family does not change:
a `.psd` is still an `image` to thumbnails and viewers. A link stays a link, whatever its address
ends in.

| Software | Fill · ink | Extensions | Mark |
| :-- | :-- | :-- | :-- |
| Photoshop | `#31A8FF` · `#202124` | `.psd` `.psb` | `Ps` |
| Illustrator | `#FF9A00` · `#202124` | `.ai` `.ait` | `Ai` |
| Premiere Pro | `#9999FF` · `#202124` | `.prproj` | `Pr` |
| After Effects | `#9999FF` · `#202124` | `.aep` `.aet` | `Ae` |
| InDesign | `#FF3366` · `#202124` | `.indd` `.indt` | `Id` |
| Lightroom | `#31A8FF` · `#202124` | `.lrcat` | `Lr` |
| Figma | `#2C2C2C` · white | `.fig` `.jam` | Five-part mark, full colour |
| Sketch | `#F7B500` · `#202124` | `.sketch` | Diamond |
| Blender | `#2C2C2C` · white | `.blend` `.blend1` | Emblem, full colour |
| Maya | `#0696D7` · `#202124` | `.mb` `.ma` | The icon's M |
| 3ds Max | `#0696D7` · `#202124` | `.max` | `Mx` |
| AutoCAD | `#E51937` · white | `.dwg` `.dxf` | The icon's A |
| Cinema 4D | `#002D62` · white | `.c4d` | Roundel |
| ZBrush | `#000000` · white | `.zpr` `.ztl` | `Zb` |
| Unity | `#222C37` · white | `.unity` `.prefab` `.asset` | Cube |
| Unreal Engine | `#0E1128` · white | `.uproject` `.uasset` | U badge |
| DaVinci Resolve | `#383838` · white | `.drp` | Three petals, full colour |
| Ableton Live | `#000000` · white | `.als` | Four bars, drawn here |
| Pro Tools | `#702A8C` · white | `.ptx` | Wave roundel |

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

### A.1c Swatches (Decision #408)

The colour a calendar entry or an availability rule is drawn in: Default and the eleven hues the
`/files` folder menu offers, in its order, as two rows of six. Mode-invariant like the families, so
an entry reads the same colour to everyone it is shown to. Ten fills are the folder hue deepened in
OKLCH just far enough for white text (Decision #701 (G)); Amber keeps the folder's own fill.

| Swatch | Fill | Swatch | Fill | Swatch | Fill |
| :-- | :-- | :-- | :-- | :-- | :-- |
| Blue | `#2B71E4` | Purple | `#8957EA` | Cyan | `#007BBD` |
| Emerald | `#008754` | Rose | `#CD3C8A` | Bronze | `#A16938` |
| Coral | `#D73A42` | Teal | `#008575` | Slate | `#6D7689` |
| Amber | `#F5A524` | Orange | `#D14700` | | |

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

## A.2 Dynamic Material You integration

> **Approved library exception.** `@material/material-color-utilities` is the **only** third-party
> package permitted in the UI layer, and **only** inside `packages/ui/system/` (the theming engine).
> It never enters a component. Recorded in `SYSTEM_ARCHITECTURE.md` §3.

**Goal:** from a **brand seed** (default `#288690`, or a user's chosen brand colour) generate a
full, accessible, contextual set of tonal palettes, and write them into the same `--*` CSS custom
properties the components already read. Components stay 100% library-agnostic; only the engine knows
Material exists.

### The mathematical path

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

| State | `--accent` | `--on-accent` | Ratio | Fill on every surface |
| :-- | :-- | :-- | :-- | :-- |
| Light | `N.tone(10)` = `#191c1d` | `N.tone(100)` = `#ffffff` | **17.14:1** | ≥ 15.53:1 |
| Dark | `N.tone(90)` = `#e0e3e3` | `N.tone(8)` = `#151819` | **13.83:1** | ≥ 12.70:1 |
| Light, high contrast | `N.tone(0)` = `#000000` | `N.tone(100)` | **21.00:1** | ≥ 19.02:1 |
| Dark, high contrast | `N.tone(100)` = `#ffffff` | `N.tone(8)` | **17.85:1** | ≥ 16.40:1 |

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

| State (brand seed) | Ink on tint-hi (`.wsp-mark`) | Ink on tint | Ink on `--surface-1` | `--on-tertiary` on the hue | Edge vs `--surface-1` |
| :-- | :-- | :-- | :-- | :-- | :-- |
| Light | 5.62:1 | 6.30:1 | 7.21:1 | 6.18:1 | 1.86:1 |
| Dark | 7.41:1 | 9.05:1 | 11.09:1 | 7.72:1 | 2.45:1 |
| Light, high contrast | 8.24:1 | 9.19:1 | 12.85:1 | 10.05:1 | 4.29:1 |
| Dark, high contrast | 7.34:1 | 8.94:1 | 15.69:1 | 14.60:1 | 7.05:1 |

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

### Framework-level user adjustments (not per-component hacks)

The engine exposes three **global** knobs, each a small set of root variables that cascade
everywhere. Adjusting them re-themes the whole app; **components never special-case them.**

| Knob | Mechanism | Root variables |
| :-- | :-- | :-- |
| **Colors** | brand seed + scheme flavor → §A.2 pipeline | all `--primary/-accent/-surface/-outline/…` |
| **Border radius** | one global scale multiplier | `--radius-scale` × the `--radius-*` ramp (§A.3) |
| **Shadow intensity** | one global opacity/spread multiplier | `--shadow-intensity` × the `--elevation-*` ramp (§A.3) |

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
