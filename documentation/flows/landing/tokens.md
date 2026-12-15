# Token sheet (`--lp-*`)

Fonts, palette, the contrast table, type scale, radii, shadows, recipes and the selector map. `lp-theme.contrast.test.ts` recomputes §3.3 from `lp-theme.css`.

Part of [`LANDING.md`](../LANDING.md). Section numbers never change, so cite `LANDING.md §<n>`.

## 3. Token sheet (`--lp-*`)

Lives in `features/landing/styles/lp-theme.css` (L1), scoped to `:is(.lp-root, .lp-portal)`. **34
audited rows (248 measured values across the four mode/contrast states) pass; one row is info-only**
— dark, light, dark high-contrast (HC) and light HC, each measured against the worst case of the
effect stack (spotlight, lit grid line and grain together; §3.3 states the grain model). L0 counted
34 rows and 236 values and L1 added the transparent header pill; #288 removed the wash, halo, node
and ring rows and added the search field's edge and the brand pair. The §3.3 table is generated from
the stylesheet by `features/landing/core/lp-contrast.ts`, and `core/lp-theme.contrast.test.ts` fails
any cell below its floor and any published cell that no longer matches the sheet (± 0.01), so the
table cannot drift.

### 3.1 Type families and font loading

The app ships no webfont (`packages/ui/styles/index.css:169-171`, `:241`; `DESIGN_SYSTEM.md:440`),
`apps/web/static/fonts/` does not exist, and CSP is `font-src 'self' data:`
(`apps/web/utils/csp.ts:79`). The landing therefore uses **system stacks only**: zero bytes, no
swap, no CLS, no CSP change. A self-hosted OFL face is an owner decision not taken (§9).

| Token | Value | Resolves to |
| :-- | :-- | :-- |
| `--lp-font-display` | `"Segoe UI Variable Display", "Segoe UI Variable", var(--font-sans)` | Windows 11: Segoe UI Variable (optical size follows font size). macOS: SF Pro Display. Android: Roboto. |
| `--lp-font-serif` | `ui-serif, "Iowan Old Style", "Sitka Display", "Sitka", "Sitka Text", Charter, "Bitstream Charter", Cambria, Georgia, "Noto Serif", serif` | Safari: New York. Chrome on macOS: Iowan Old Style. Windows: Sitka. Android: Noto Serif. Linux: Charter or the default serif. |
| `--lp-font-body` | `var(--font-sans)` | The product UI's own face, so the board mock matches. |
| `--lp-font-mono` | `ui-monospace, "SF Mono", "Cascadia Mono", var(--font-mono)` | Cascadia Mono before Cascadia Code (no ligatures); always `font-variant-ligatures: none`. |

- The serif display is set at `--fw-medium` like every display (#288, §A.4); a listed serif with no
  500 master renders its 400 by CSS weight matching, never a synthesized bold. No serif for figures
  (Georgia has only old-style numerals): figures use the display sans with
  `tabular-nums lining-nums`.
- Weight fallbacks are acceptable: Android Roboto has no 600 (renders 700); Windows 10 static Segoe
  UI has no 500 (renders 400).

### 3.2 Palette (name | dark | light | purpose)

**Canvas and surfaces** (all solid)

| name | dark | light | purpose |
| :-- | :-- | :-- | :-- |
| `--lp-bg` | `#07090A` | `#F6F8F8` | Page canvas |
| `--lp-surface-1` | `#0D1012` | `#FFFFFF` | Raised: search field, cards, typeahead panel, sheets |
| `--lp-surface-2` | `#13171A` | `#F2F5F6` | Inside a raised surface: stage body, kanban column, rail tile |
| `--lp-surface-3` | `#1A1F23` | `#E9EDEF` | Hover or selected fill, active tab |
| `--lp-window` | `#13171A` | `#FFFFFF` | The theatre's window: one measurable tone step off the canvas (#288) |
| `--lp-step-bg` | `#0D1012` (`--lp-surface-1`) | `#F2F5F6` (`--lp-surface-2`) | The neutral region step (Why it's different): one solid tone off the canvas, never the white window (#301 (H)) |

**Text**

| name | dark | light | purpose |
| :-- | :-- | :-- | :-- |
| `--lp-text` | `#EEF1F2` | `#101417` | Headings and primary text. Allowed on glass. |
| `--lp-text-2` | `#C6CED2` | `#3E484D` | Sublines and paragraphs; dark ≥ 7:1 even in the hero. Allowed on glass. |
| `--lp-text-3` | `#A1ABAF` | `#475156` | Metadata, placeholder, captions. **Never on glass.** |

**Warm editorial voice** (payment protection, numbers, pricing bands)

| name | dark | light | purpose |
| :-- | :-- | :-- | :-- |
| `--lp-warm-bg` | `#12100E` | `#F6F1E9` | Editorial band background (warm charcoal / stone paper) |
| `--lp-warm-surface` | `#1A1714` | `#FFFCF7` | Raised surface inside an editorial band (the calculator) |
| `--lp-warm-text` | `#F3EEE6` | `#1D1913` | Serif display and primary text |
| `--lp-warm-text-2` | `#C5BBAE` | `#52483D` | Editorial body text |
| `--lp-warm-text-3` | `#A39A8D` | `#61574B` | Editorial metadata |
| `--lp-warm-hair` | `rgb(243 238 230 / .08)` | `rgb(29 25 19 / .10)` | Single-edge dividers (decorative) |

**Amber** — brand `#D98216` (Decision #157). Same fill in both modes; hover and press move lighter,
so label contrast only rises.

| name | dark | light | purpose |
| :-- | :-- | :-- | :-- |
| `--lp-amber` | `#D98216` | `#D98216` | Tier 1 only, where money moves or checkout begins (#288 (E)): the demos' Pay and Approve and pay. Never in the hero or the header |
| `--lp-amber-hover` | `#E5953A` | `#E39433` | Hover fill |
| `--lp-amber-active` | `#ECA457` | `#EAA453` | Press fill (press itself is `scale()` only) |
| `--lp-on-amber` | `#0A0C0D` | `#101417` | Label on the amber fill |
| `--lp-amber-edge` | `#D98216` | `#A35F0C` | 1px inset contour in **every** state; the light fill is 2.61:1 off the canvas (1.88:1 pressed) and the contour holds ≥ 3.24:1 — #157 flag (b) solved locally |
| `--lp-amber-ink` | `#F5AD5E` | `#7D4303` | Amber as text: figure accents |

**Brand** — tier 3: the product's own `--primary` pair (`DESIGN_SYSTEM.md` §A.1.1), byte-identical
in light, dark and both high-contrast states, so the hero's teal button is the product's (#288 (E)).

| name | dark | light | purpose |
| :-- | :-- | :-- | :-- |
| `--lp-brand` | `#007680` | `#007680` | The hero Search submit; 5.13:1 with its label |
| `--lp-brand-hover` | `#006A73` | `#006A73` | Hover fill, darker so the label gains contrast (6.05:1) |
| `--lp-brand-active` | `#005F67` | `#005F67` | Press fill (7.07:1) |
| `--lp-on-brand` | `#EBFDFF` | `#EBFDFF` | Label on the brand fill |

**Teal** — brand `#288690`, already the app seed (`apps/web/routes/_app.tsx:17`).

| name | dark | light | purpose |
| :-- | :-- | :-- | :-- |
| `--lp-teal` | `#288690` | `#288690` | Structure. **Never text** (light 4.0:1 on the canvas, 4.3:1 on white). |
| `--lp-teal-ink` | `#6CCDD5` | `#0A5A62` | Links, live and held labels |
| `--lp-teal-fill` | `#6CCDD5` | `#1F747D` | Filled control inside the demo stage; dark uses a light fill with dark ink so hover/press raise contrast and stay ≥ 3:1 off the canvas |
| `--lp-teal-fill-hover` | `#8ADDE3` | `#1B6870` | Hover fill |
| `--lp-teal-fill-active` | `#9FE5EA` | `#175C63` | Press fill |
| `--lp-on-teal` | `#031214` | `#FFFFFF` | Label on the teal fill |

**Monochrome** — tier 2, structural (#288 (E)): the header's Get started and Open app, and the menu
sheet's Get started.

| name | dark | light | purpose |
| :-- | :-- | :-- | :-- |
| `--lp-mono` | `#EEF1F2` | `#161B1E` | Rest fill |
| `--lp-mono-hover` | `#FFFFFF` | `#0B0E10` | Hover fill |
| `--lp-mono-active` | `#FFFFFF` | `#0B0E10` | Press fill |
| `--lp-on-mono` | `#07090A` | `#FFFFFF` | Label |

**Lines and focus**

| name | dark | light | purpose |
| :-- | :-- | :-- | :-- |
| `--lp-hair` | `rgb(255 255 255 / .07)` | `rgb(16 20 23 / .08)` | Decorative single-edge separators |
| `--lp-hair-strong` | `rgb(255 255 255 / .12)` | `rgb(16 20 23 / .12)` | The outlined button's border, the picker divider, link underlines |
| `--lp-edge` | `#7A858A` | `#646F75` | Interactive boundary ≥ 3:1: the field's hover edge, the outlined button's hover, tabs |
| `--lp-field-edge` | `#5C666B` | `#848E93` | The search field's resting 1px contour, ≥ 3:1 against the canvas and the field (HC: `--lp-edge`'s values) |
| `--lp-focus` | `#8ADDE3` | `#0B5D65` | Unused: no focus ring on the landing (#285 (A)) |
| `--lp-focus-w` / `--lp-focus-offset` | `2px` / `2px` | `2px` / `2px` | The offset keeps the ring against the canvas, never a fill |

**Demo-stage status** — always colour + icon + the app's word.

| name | dark | light | purpose |
| :-- | :-- | :-- | :-- |
| `--lp-refuse-ink` / `-fill` / `-edge` | `#FFA39B` / `#2A1517` / `#B24E46` | `#9C2228` / `#FCEDEC` / `#C24A44` | Refused move: lock + "Needs funding" |
| `--lp-ok-ink` / `-fill` | `#6AD9A7` / `#0F2A21` | `#126645` / `#E7F4EE` | Approved: check + "Team paid" |
| `--lp-held-ink` / `-fill` | `#6CCDD5` / `#0E2528` | `#0A5A62` / `#E5F2F3` | Money held: shield + "Funded" |

Status uses rose, green and teal; amber stays tier 1 only, which avoids #157 (a)'s accent/warning
collision.

**Effects** (glass header; #288 retired B1 and B9, #349 the B7 grid, its spotlight and B10 grain)

| name | dark | light | purpose |
| :-- | :-- | :-- | :-- |
| `--lp-glass-veil` / `-blur` / `-saturate` | `82%` / `16px` / `1.4` | same | Header bar glass on `::before`, over `--lp-bg` (text-2 needs 70–71%, teal-ink 74–77%) |

**High-contrast overrides** (dark HC | light HC). Surfaces are deliberately not widened (as in the
app engine); HC hairlines are decorative and not audited.

| name | dark HC | light HC | | name | dark HC | light HC |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| `--lp-text` | `#FFFFFF` | `#000000` | | `--lp-edge` | `#97A2A7` | `#4A555B` |
| `--lp-text-2` | `#D9E0E3` | `#252D32` | | `--lp-field-edge` | `#97A2A7` | `#4A555B` |
| `--lp-text-3` | `#BEC7CB` | `#30393E` | | `--lp-focus` / `-w` | `#B0F1F5` / 3px | `#053F45` / 3px |
| `--lp-warm-text` | `#FFFFFF` | `#000000` | | `--lp-refuse-ink` / `-edge` | `#FFC1BB` / `#E0766C` | `#781117` / `#9A2A2A` |
| `--lp-warm-text-2` | `#E4DCD2` | `#372E25` | | `--lp-ok-ink` | `#8FEAC1` | `#0A4C33` |
| `--lp-warm-text-3` | `#CDC3B6` | `#433A30` | | `--lp-held-ink` | `#93E3EA` | `#06444A` |
| `--lp-amber-ink` | `#FFBC70` | `#663800` | | `--lp-glass-veil` | `88%` | `88%` |
| `--lp-amber-edge` | `#D98216` | `#6E3E03` | | `--lp-hair` / `-strong` | `rgb(255 255 255/.16)` / `/.24` | `rgb(0 0 0/.18)` / `/.28` |
| `--lp-on-amber` | `#000000` | `#000000` | | `--lp-brand` (+ hover, active, on) | unchanged | unchanged |
| `--lp-teal-ink` | `#93E3EA` | `#06444A` | | | | |
| `--lp-teal-fill` | `#93E3EA` | `#134F55` | | | | |
| `--lp-teal-fill-hover`, `-active` | `#AEEBF0` | `#0F4247` | | | | |
| `--lp-on-teal` | `#031214` | `#FFFFFF` | | | | |
| `--lp-mono` (+ hover, active) | `#EEF1F2` / `#FFFFFF` | `#000000` | | | | |
| `--lp-on-mono` | `#000000` | `#FFFFFF` | | | | |

### 3.3 Contrast table

Each row is the worst ground in its family. Every ground is solid: #349 retired the hero with its B7
grid, spotlight and B10 grain (and their `--lp-grid-*`, `--lp-spot*`, `--lp-grain-*` tokens), so the
hero family and the grain model are gone. The table below is `lp-contrast.ts`'s output
(`deno run --allow-read apps/web/features/landing/core/lp-contrast.ts` prints it).

**Header bar.** Wherever JavaScript has not run, and once the page is scrolled, the bar wears its
glass (`--lp-bg` at `--lp-glass-veil`, the glass-bar row). Hydrated, within 48px of the top it sheds
the glass and its hairline, so its text sits on the canvas (the transparent-bar row).

**The search.** The field's 1px contour (`--lp-field-edge`) holds ≥ 3:1 against both the canvas and
the field. The tier-3 submit is the product's invariant `--primary` pair: its label row and its
boundary row are gated at gate 12's 4.5:1 and at 3:1 in all four states, not at the landing's HC
floors (dark HC: 5.13 and 3.55).

**Tier 4 at rest, and the warm band's labels.** An outlined control's contour at rest is the
recipe's `--lp-hair-strong` on every ground, `/features`' "Try it" on the warm band included (#302):
decorative, since its label names the control, and widened under both high-contrast channels; on
hover it takes `--lp-edge`, measured in the "edge vs … editorial" row. A section-header label on the
warm band (`/features`' chapter numbers) is `lp-eyebrow--editorial`, the "warm-text-2 on editorial"
row, never the canvas's text-2.

| pairing (worst ground) | dark | light | dark HC | light HC | floor (HC floor) | pass |
| :-- | --: | --: | --: | --: | :-- | :-- |
| text on canvas + surface-1..3 | 14.63 | 15.71 | 16.61 | 17.82 | 4.5 (7) | PASS |
| text-2 on canvas + surface-1..3 | 10.41 | 7.96 | 12.44 | 11.88 | 4.5 (7) | PASS |
| text-3 on canvas + surface-1..3 | 7.09 | 6.91 | 9.67 | 10.01 | 4.5 (7) | PASS |
| amber-ink on canvas + surface-1..3 | 8.72 | 6.66 | 10.03 | 8.37 | 4.5 (7) | PASS |
| teal-ink on canvas + surface-1..3 | 8.96 | 6.72 | 11.40 | 9.22 | 4.5 (7) | PASS |
| text · text-2 on the transparent header bar (at the top of the page, once hydrated) | 17.58 · 12.50 | 17.37 · 8.80 | 19.95 · 14.94 | 19.70 · 13.13 | 4.5 (7) | PASS |
| warm-text on warm-bg / warm-surface | 15.45 | 15.56 | 17.85 | 18.68 | 4.5 (7) | PASS |
| warm-text-2 on editorial | 9.43 | 7.94 | 13.15 | 11.82 | 4.5 (7) | PASS |
| warm-text-3 on editorial | 6.43 | 6.28 | 10.26 | 9.90 | 4.5 (7) | PASS |
| amber-ink / teal-ink on editorial | 9.37 / 9.63 | 6.98 / 7.04 | 10.78 / 12.25 | 8.77 / 9.66 | 4.5 (7) | PASS |
| on-amber on amber / hover / active | 6.68 / 8.11 / 9.35 | 6.31 / 7.54 / 8.76 | 7.15 / 8.69 / 10.01 | 7.15 / 8.55 / 9.93 | 4.5 (7) | PASS |
| on-mono on mono / hover / active | 17.58 / 19.95 / 19.95 | 17.36 / 19.36 / 19.36 | 18.50 / 21.00 / 21.00 | 21.00 / 21.00 / 21.00 | 4.5 (7) | PASS |
| on-teal on teal-fill / hover / active | 10.30 / 12.30 / 13.51 | 5.45 / 6.44 / 7.64 | 13.10 / 14.49 / 14.49 | 9.22 / 11.11 / 11.11 | 4.5 (7) | PASS |
| on-brand on brand / hover / active (the hero Search; invariant in all four states) | 5.13 / 6.05 / 7.07 | 5.13 / 6.05 / 7.07 | 5.13 / 6.05 / 7.07 | 5.13 / 6.05 / 7.07 | 4.5 (gate 12) | PASS |
| text on surface-2 / surface-3 (outlined and ghost hover) | 15.88 / 14.63 | 16.90 / 15.71 | 18.02 / 16.61 | 19.17 / 17.82 | 4.5 (7) | PASS |
| text · text-2 · teal-ink on the glass bar (veil 82%, HC 88%, over white or black content) | 10.81 · 7.69 · 6.62 | 11.41 · 5.78 · 4.88 | 15.09 · 11.30 · 10.36 | 15.00 · 10.00 · 7.76 | 4.5 (7) | PASS |
| refuse-ink on refuse-fill · text on refuse-fill | 9.00 · 15.19 | 6.91 · 16.28 | 11.16 · 17.24 | 9.76 · 18.46 | 4.5 (7) | PASS |
| ok-ink on ok-fill · held-ink on held-fill | 8.81 · 8.62 | 6.17 · 6.91 | 10.71 · 10.97 | 8.87 · 9.48 | 4.5 (7) | PASS |
| refuse / ok / held ink on surface-1 and -2 | 9.41 / 10.38 / 9.72 | 7.17 / 6.36 / 7.23 | 11.67 / 12.62 / 12.37 | 10.14 / 9.15 / 9.91 | 4.5 (7) | PASS |
| viewport (the app's tokens): text-secondary on bg / surface-1 / surface-2 | 8.75 / 7.77 / 7.46 | 6.17 / 5.85 / 5.55 | 12.52 / 11.11 / 10.67 | 9.58 / 9.09 / 8.62 | 4.5 (7) | PASS |
| viewport: ok-ink · refuse-ink on the app's bg and surface-1, -2 (Booking's statuses) | 9.87 · 8.95 | 5.99 · 6.75 | 12.00 · 11.10 | 8.61 · 9.53 | 4.5 (7) | PASS |
| edge vs canvas + surfaces · editorial | 4.39 · 4.72 | 4.38 · 4.59 | 6.36 · 6.84 | 6.50 · 6.81 | 3 (4.5) | PASS |
| amber-edge vs canvas + surfaces · editorial | 5.66 · 6.08 | 4.24 · 4.45 | 5.66 · 6.08 | 7.57 · 7.94 | 3 (4.5) | PASS |
| field-edge vs canvas · field (the search's contour) | 3.39 · 3.24 | 3.14 · 3.35 | 7.64 · 7.31 | 7.19 · 7.66 | 3 (4.5) | PASS |
| mono fill vs canvas + surfaces | 14.63 | 14.74 | 14.63 | 17.82 | 3 (4.5) | PASS |
| brand fill vs canvas · field (at rest; its label names the control) | 3.71 · 3.55 | 5.05 · 5.38 | 3.71 · 3.55 | 5.05 · 5.38 | 3 | PASS |
| teal-fill vs canvas + surfaces · editorial | 8.96 · 9.63 | 4.63 · 4.85 | 11.40 · 12.25 | 7.83 · 8.20 | 3 (4.5) | PASS |
| refuse-edge vs surface-2 | 3.49 | 4.40 | 5.99 | 7.00 | 3 (4.5) | PASS |
| focus vs canvas + surfaces · editorial | 10.70 · 11.50 | 6.44 · 6.75 | 13.25 · 14.23 | 9.88 · 10.36 | 3 (4.5) | PASS |
| focus vs amber / mono / teal fill (separated by the 2px gap) | 1.89 / 1.37 / 1.19 | 2.58 / 2.29 / 1.39 | 2.34 / 1.10 / 1.16 | 3.97 / 1.80 / 1.26 | info only | info |
| hover/press boundary: teal-fill (all states) vs worst of bg, surface-1, -2, warm-bg | ≥ 9.72 | ≥ 4.85 | ≥ 12.37 | ≥ 8.20 | 3 | PASS |
| hover/press boundary: light amber fill (rest → press) | — | 2.61 → 1.88 | — | 2.61 → 1.88 | carried by `--lp-amber-edge` (≥ 4.45) | PASS via contour |

### 3.4 Type scale

Sizes in px at 375 / 768 / 1280 / 1600; every clamp keeps max ≤ 2.5 × min, so 200% zoom works.

| register | token | value | px | family | weight | tracking | leading |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| 1 Display | `--lp-fs-hero` (the hero's h1) | `clamp(2.5rem, 1.6rem + 3.6vw, 4.5rem)` | 40 / 53 / 72 / 72 | `--lp-font-display` | `var(--fw-medium)` | -0.035em | 1.02 · each sentence its own line, broken between phrases first; dyslexic 36 / 49 / 68 / 68 at 1.2, tracking 0 (§2.8) |
| 1 Display | `--lp-fs-section` (editorial) | `clamp(2rem, 1.4rem + 2.5vw, 3.5rem)` | 32 / 42 / 54 / 56 | `--lp-font-serif` | `var(--fw-medium)` | -0.012em | 1.08 |
| 1 Display | `--lp-fs-section` (precision) | same | same | `--lp-font-display` | `var(--fw-medium)` | -0.022em | 1.08 |
| 1 Display | `--lp-fs-figure` | `clamp(2.25rem, 1.6rem + 2.8vw, 4rem)` | 36 / 47 / 61 / 64 | `--lp-font-display` | `var(--fw-medium)` | -0.03em | 1.0 · `tabular-nums lining-nums` |
| 2 Heading | `--lp-fs-h3` | `clamp(1.125rem, 1.02rem + .45vw, 1.375rem)` | 18 / 20 / 22 / 22 | display sans | `var(--fw-semibold)` | -0.01em | 1.3 |
| 2 Section header | `--lp-fs-eyebrow` | `0.75rem`, uppercase | 12 | `--lp-font-body` | `var(--fw-semibold)` | `var(--tracking-wide)` (0.08em) | 1.35 · `--lp-text-2` (editorial: `--lp-warm-text-2`); no teal, no amber, no mono |
| 3 Body | `--lp-fs-body-lg` | `clamp(1.0625rem, .98rem + .3vw, 1.25rem)` | 17 / 18 / 19.5 / 20 | `--lp-font-body` | 400 | -0.005em | 1.7 (`--leading-relaxed`) · `--lp-measure-lead` · text-2 |
| 3 Body | `--lp-fs-body` / `--lp-fs-body-sm` | `1rem` / `.875rem` | 16 / 14 | body | 400 | 0 | 1.65 / 1.55 · `--lp-measure` |
| 3 Body | `--lp-fs-search` | `clamp(1rem, .95rem + .25vw, 1.125rem)` | 16 / 17 / 18 / 18 | body | 400 | 0 | 1.3 · never below 16px on coarse pointers (`DESIGN_SYSTEM.md:586-587`) |
| 3 Body | `--lp-fs-btn` / `-lg` | `.9375rem` / `1rem` | 15 / 16 | body | `var(--fw-medium)` | -0.005em | 1 · no control outweighs the headline |
| 4 Meta | `--lp-fs-meta` | `clamp(.75rem, .72rem + .12vw, .8125rem)` | 12 / 12.4 / 13 / 13 | `--lp-font-body` | 400 | 0 | 1.45 · `tabular-nums` · text-3; mono survives only in `kbd` and the Enter hint |

The four registers follow `DESIGN_SYSTEM.md` §A.4 (#288): they differ by size, family, case and
tracking, never by weight alone; the display is `--fw-medium` and no landing text is `--fw-bold`.
Weights alias `--fw-*`, so the dyslexic overlay collapses them automatically.

### 3.5 Radii, shadows, layout, motion

`si` means `var(--shadow-intensity)`.

| name | dark | light | purpose |
| :-- | :-- | :-- | :-- |
| `--lp-r-xs` … `--lp-r-2xl` | `calc(4/8/12/16/24/32px * var(--radius-scale))` | same | Keyboard hint · small controls · cards and typeahead · rail media and stage inner · demo stage and search field · final CTA and bento |
| `--lp-r-pill` / `--lp-r-search` / `--lp-r-btn` | `999px` / `var(--lp-r-md)` / `var(--lp-r-sm)` | same | Tier 1 and tier 2 fills (§B.8.4, §D.7.7) · the search field · every other control |
| `--lp-shadow-1` | `inset 0 1px 0 rgb(255 255 255/.04), 0 1px 2px rgb(0 0 0/calc(.5*si))` | `0 1px 2px rgb(16 20 23/calc(.05*si)), 0 2px 6px -2px rgb(16 20 23/calc(.06*si))` | Card at rest |
| `--lp-shadow-pop` | `0 0 0 1px var(--lp-hair-strong), 0 16px 40px -8px rgb(0 0 0/calc(.65*si))` | `0 0 0 1px var(--lp-hair), 0 12px 32px -6px rgb(16 20 23/calc(.14*si))` | The search field in use; the menu and category sheets |
| `--lp-shadow-panel` | `var(--lp-shadow-pop)` | `0 0 0 1px var(--lp-hair-strong), 0 16px 40px -8px rgb(16 20 23/calc(.16*si))` | The suggestions panel: a firmer edge, since the white panel opens over the white window (§2.8) |
| `--lp-shadow-window` | `inset 0 1px 0 rgb(255 255 255/.06), 0 32px 64px -24px rgb(0 0 0/calc(.7*si))` | `0 1px 2px rgb(16 20 23/calc(.04*si)), 0 24px 48px -16px rgb(16 20 23/calc(.14*si))` | The theatre's window: one top highlight and depth, no ring and no coloured glow (#288) |
| `--lp-theatre-h` / `--lp-theatre-h-poster` | `15.25rem` / `14.375rem` | same | The board frame's fixed height: the loop's tallest frame (236px) plus `--space-2`, or the poster's still frame (its two-line bar and the Ready lane's card) |
| `--lp-gutter` | `clamp(1rem, .25rem + 3.5vw, 3rem)` | same | Side gutter: 17 / 31 / 48 / 48px |
| `--lp-section-pad` / `--lp-section-pad-end` | `clamp(4rem, 2.5rem + 6.5vw, 9rem)` / `calc(var(--lp-section-pad) * .6)` | same | Section block padding: 64 / 90 / 123 / 144px above a head; a canvas section's foot is the shorter end pad (38 / 54 / 74 / 86px), so two canvas sections never meet across a doubled pad; a band or the step keeps the full pad inside its tone (#301 (H)) |
| `--lp-hero-pad` | `calc(var(--lp-header-h) + var(--lp-header-inset) + clamp(1.5rem, 6vw - .5rem, 4.5rem))`; from `--bp-lg` `… + clamp(3.5rem, 15svh - 2.5rem, 7rem)` | same | Hero top: 24px under the bar at 375, 38 at 768; from `--bp-lg` it follows the viewport's height (80px at 800px tall, 95 at 900) |
| `--lp-field-h` | `3.5rem` (`3.75rem` from `--bp-md`) | same | The search field's height, which the calls to action beside it centre on |
| `--lp-header-h` / `--lp-header-inset` | `3.5rem` (`4rem` from `--bp-md`) / `0px` | same | The full-width header bar's height; it sits flush at the top |
| `--lp-gap` / `--lp-heading-gap` | `clamp(.75rem, .5rem + 1vw, 1.5rem)` / `clamp(.75rem, .55rem + .8vw, 1.25rem)` | same | Grid and rail gap · eyebrow → display → lead |
| `--lp-stack-2xs` … `--lp-stack-3xl` | `var(--space-1)` … `var(--space-8)` | same | Vertical rhythm |
| `--lp-maxw` / `--lp-maxw-wide` / `--lp-maxw-text` | `76rem` / `90rem` / `44rem` | same | Content (the hero and its window) · wide bands · text column |
| `--lp-measure` / `--lp-measure-lead` / `--lp-measure-title` | `var(--measure)` / `56ch` / `30ch` | same | Reading measures; `--lp-measure-title` caps every precision-voice section h2 (one rule, #301 (H)); the serif h2s keep their phrase breaks |
| `--lp-dur-press` / `-fast` / `-base` / `-slow` | `50ms` / `140ms` / `220ms` / `360ms` | same | Press-in · hover and colour · tabs, panels, stage swap, typeahead and the How it works step reveal (inside L3's 150–250ms) · the board loop's card highlight |
| `--lp-dur-reveal` / `-demo` / `-demo-hold` / `--lp-stagger` | `600ms` / `900ms` / `1600ms` / `50ms` | same | Section entrance only (never the step reveal) · one simulated step · pause between steps · stagger |
| `--lp-ease-out` / `-standard` / `-in-out` / `-exit` / `-linear` | `cubic-bezier(.16,1,.3,1)` / `cubic-bezier(.2,0,0,1)` / `cubic-bezier(.65,0,.35,1)` / `cubic-bezier(.4,0,1,1)` / `linear` | same | No overshoot anywhere |
| `--lp-reveal-distance` / `--lp-press-scale` | `12px` / `.96` (L2's `scale(0.96)`) | same | Both become `0px` / `1` under either reduced-motion channel |
| `--lp-mask-ink` | `#000` | same | The opaque stop of every CSS alpha mask (grid fade, lit grid, the poster's trailing fade, the typewriter's end), never painted |

### 3.6 Recipes

**Theme keying.** The selectors mirror the app's exactly (`_app.tsx:34-56`). `.lp-portal` goes on
the root of any panel `BodyPortal` moves to `<body>` (the current hero search portals at
`SearchBar.island.tsx:193`), so `--lp-*` resolves there too. Colour tokens are declared only in the
mode and HC blocks; type, motion and layout tokens only in the base block.

```css
/* LIGHT (#8 airy) — the app's :root default (no attribute, or data-theme="light") */
.lp-root,
.lp-portal {
	color-scheme: light;
	--lp-bg: #F6F8F8; /* …light column + type, radii, layout, motion; solid, no wash (#288) */
}
/* DARK (#1 precision) */
:root[data-theme="dark"] :is(.lp-root, .lp-portal) {
	color-scheme: dark;
	--lp-bg: #07090A; /* …dark column… */
}
/* HIGH CONTRAST — OS channel, mirrors _app.tsx:38-47 (mode-qualified so light can never override dark) */
@media (prefers-contrast: more) {
	:root:not([data-theme="dark"]):not([data-contrast="normal"]) :is(.lp-root, .lp-portal) {
		/* light HC */
	}
	:root[data-theme="dark"]:not([data-contrast="normal"]) :is(.lp-root, .lp-portal) {
		/* dark HC */
	}
}
/* HIGH CONTRAST — in-app channel, mirrors _app.tsx:49-56 */
:root:not([data-theme="dark"])[data-contrast="high"] :is(.lp-root, .lp-portal) {
	/* light HC */
}
:root[data-theme="dark"][data-contrast="high"] :is(.lp-root, .lp-portal) {
	/* dark HC */
}
```

**Reduced motion — both channels.**

```css
@media (prefers-reduced-motion: reduce) {
	:root :is(.lp-root, .lp-portal) {
		--lp-dur-press: 0ms;
		--lp-dur-fast: 0ms;
		--lp-dur-base: 0ms;
		--lp-dur-slow: 0ms;
		--lp-dur-reveal: 0ms;
		--lp-dur-demo: 0ms;
		--lp-dur-demo-hold: 0ms;
		--lp-stagger: 0ms;
		--lp-dur-word: 0ms;
		--lp-stagger-word: 0ms;
		--lp-word-blur: 0px;
		--lp-word-rise: 0px;
		--lp-reveal-distance: 0px;
		--lp-press-scale: 1;
	}
}
:root[data-motion="reduced"] :is(.lp-root, .lp-portal) {
	--lp-dur-press: 0ms;
	--lp-dur-fast: 0ms;
	--lp-dur-base: 0ms;
	--lp-dur-slow: 0ms;
	--lp-dur-reveal: 0ms;
	--lp-dur-demo: 0ms;
	--lp-dur-demo-hold: 0ms;
	--lp-stagger: 0ms;
	--lp-dur-word: 0ms;
	--lp-stagger-word: 0ms;
	--lp-word-blur: 0px;
	--lp-word-rise: 0px;
	--lp-reveal-distance: 0px;
	--lp-press-scale: 1;
}
/* end-state transforms go to none (the #174(D) / gate-12 precedent); hidden start states only when BOTH allow motion */
@media (prefers-reduced-motion: reduce) {
	.lp-reveal,
	:is(.lp-btn, .lp-search__submit, .lp-chip, .lp-tab):active {
		transform: none;
	}
}
:root[data-motion="reduced"] .lp-reveal,
:root[data-motion="reduced"] :is(.lp-btn, .lp-search__submit, .lp-chip, .lp-tab):active {
	transform: none;
}
@media (prefers-reduced-motion: no-preference) {
	:root:not([data-motion="reduced"]) .lp-reveal:not(.is-in) {
		opacity: 0;
		translate: 0 var(--lp-reveal-distance);
	}
}
```

**Headline blur-fade (#288 (F)), CSS only.** The server renders each word of the h1 as
`.lp-word[data-lp-w="n"]` with real spaces between (the h1's text is the one sentence pair; no
`aria-label`, nothing hidden). The hidden start state exists only in the `from` keyframe, declared
only while both channels allow motion, so under either reduced-motion channel the words paint final
at first contentful paint, with no blur and no 0ms flash. `backwards` fill: once a word lands it
carries no animation value, so no `filter` lingers. Each sentence is a block and each phrase an
inline box (§2.8), so a line breaks between phrases before it breaks inside one. On desktop the
largest word is the LCP element, counted once its animation ends, which is why the reveal is 440ms a
word with a 20ms stagger.

```css
.lp-word {
	display: inline-block; /* translate needs a box; keeps "ready-made" whole */
}
@keyframes lp-word-in {
	from {
		opacity: 0;
		filter: blur(var(--lp-word-blur));
		translate: 0 var(--lp-word-rise);
	}
}
@media (prefers-reduced-motion: no-preference) {
	:root:not([data-motion="reduced"]) .lp-word {
		animation: lp-word-in var(--lp-dur-word) var(--lp-ease-out) backwards;
	}
	:root:not([data-motion="reduced"]) .lp-word[data-lp-w="1"] {
		animation-delay: calc(1 * var(--lp-stagger-word));
	}
	/* … one rule per index up to data-lp-w="11" */
}
@media print {
	.lp-word {
		animation: none;
	}
}
```

- **JS gate** (spotlight follow, demo autoplay, typewriter):
  `matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "reduced"`,
  re-checked on the media query's `change` event and by a MutationObserver on `data-motion` /
  `data-theme` / `data-contrast` / `data-cvd` (as
  `apps/web/features/wallet/core/aurora-runtime.ts:80,405-406` does). The existing `SearchBar`
  typewriter checks only `matchMedia` — the landing must not copy that.
- **Spotlight gate**, in addition (`core/background-gate.ts`, `static | spotlight`): a fine pointer,
  no Save-Data, `deviceMemory ≥ 4` (unknown passes) and `hardwareConcurrency > 4`; forced colours
  and a forced `static` keep the SSR paint; it holds still offscreen and on a hidden tab. #288
  retired the WebGL gate with the constellation.

**Dyslexic overlay inside `lp-`.**

```css
:root[data-font="dyslexic"] :is(.lp-root, .lp-portal) {
	--lp-font-display: var(--font-sans);
	--lp-font-serif: var(--font-sans);
	--lp-font-body: var(--font-sans);
	--lp-font-mono: var(--font-mono);
	--lp-fs-hero: clamp(2.25rem, 1.35rem + 3.6vw, 4.25rem); /* the face runs wide */
	--lp-track-hero: 0em;
	--lp-track-section: 0em;
	--lp-track-figure: 0em;
	--lp-track-h3: .01em;
	--lp-track-body: var(--tracking-normal);
	--lp-track-meta: var(--tracking-normal);
	--lp-track-eyebrow: var(--tracking-wide);
	--lp-lead-hero: 1.2;
	--lp-lead-section: 1.25;
	--lp-lead-h3: 1.45;
	--lp-lead-body-lg: 1.75;
	--lp-lead-body: var(--leading-normal);
	--lp-measure: var(--measure);
	--lp-measure-lead: var(--measure); /* the wide face sets the subline in balanced lines */
}
```

The `lp-` tracking tokens override `body`'s letter-spacing, so they are remapped here; ligatures-off
and italic-to-weight still inherit from `index.css:995-1011`.

**Colour-blind and forced colours.**

```css
/* value-scoped, never bare [data-cvd] — the client writes data-cvd="none" (context.ts:142) */
:root:is([data-cvd="protan"], [data-cvd="deutan"], [data-cvd="tritan"]) .lp-card--refused {
	background-image: repeating-linear-gradient(135deg, var(--lp-refuse-edge) 0 1px, transparent 1px
		6px);
}
@media (forced-colors: active) {
	.lp-bg {
		display: none;
	}
	.lp-search {
		border-color: CanvasText;
	}
	.lp-header::before {
		backdrop-filter: none;
		background: Canvas;
	}
}
```

**B7 grid + spotlight, B10 grain** (background stack, under content; #288).

```css
.lp-hero {
	position: relative;
	isolation: isolate;
	container-type: inline-size; /* --lp-grid-origin resolves in the hero's container units */
}
.lp-bg {
	position: absolute;
	inset: 0;
	z-index: -1;
	overflow: clip;
	contain: strict;
	pointer-events: none;
	background: var(--lp-bg); /* solid: no wash, no gradient (§B.4.2) */
}
.lp-bg::before,
.lp-bg__lit {
	background-size: var(--lp-grid-size) var(--lp-grid-size); /* --lp-grid-size-wide from --bp-md */
	background-position: var(--lp-grid-origin) 0; /* a vertical line on the h1's edge */
}
.lp-bg::before {
	content: "";
	position: absolute;
	inset: 0;
	background-image: linear-gradient(to right, var(--lp-grid-line) 1px, transparent 1px),
		linear-gradient(to bottom, var(--lp-grid-line) 1px, transparent 1px);
	/* the top-right corner the words leave empty, ruled from the bar's bottom edge (a hard edge from
	   --bp-md, where 64px cells sit under a 64px bar; a fade across the bar below it) */
	mask-image: radial-gradient(ellipse 70% 12rem at 100% 0%, #000 15%, transparent 80%),
		linear-gradient(to bottom, transparent, #000 calc(var(--lp-header-h) + var(--lp-header-inset)));
	mask-composite: intersect;
	/* from --bp-md: ellipse 50% 34rem */
}
.lp-bg::after {
	content: "";
	position: absolute;
	inset: 0;
	opacity: var(--lp-grain-opacity); /* B10, static */
	background-size: var(--lp-grain-size);
	background-image: url("data:image/svg+xml,…feTurbulence…");
}
/* a host-sized origin moved by translate (compositor only), carrying a 2r disc */
.lp-bg__spot {
	position: absolute;
	inset: 0;
	translate: var(--lp-spot-x) var(--lp-spot-y);
	transition: translate var(--lp-dur-fast) var(--lp-ease-out); /* over-damped follow; 0 under RM */
}
.lp-bg__spot::before {
	content: "";
	position: absolute;
	left: calc(var(--lp-spot-r) * -1);
	top: calc(var(--lp-spot-r) * -1);
	inline-size: calc(var(--lp-spot-r) * 2);
	aspect-ratio: 1;
	background: radial-gradient(closest-side, var(--lp-spot), transparent); /* neutral */
}
```

Pointer handling: a passive `pointermove`, coalesced to one write per animation frame through
`host.style.setProperty('--lp-spot-x', x + 'px')`, only when the gate says `spotlight`. The lit grid
(`.lp-bg__lit`) is the same grid in `--lp-grid-line-lit`, masked to the spotlight's circle (and
ruled from the bar like the base grid) and blended darken (light) / lighten (dark); it is drawn only
while the spotlight follows a pointer (`.lp-bg[data-lp-spot="on"]`, set on the first pointer move
and cleared when the gate pauses or stops the spotlight), so the hero at rest and the still paint —
no JavaScript, touch, either reduced-motion channel, a forced static — keep the grid to its corner.
Grain is a background layer below content (text pixels stay clean, no full-viewport
`mix-blend-mode`; `img-src data:` allows it, `csp.ts:78`). Since L4 the hero's grain fades out over
its last 12rem (`.lp-bg--hero::after`, masked with `--lp-mask-ink`): the grain lifts the tone a
step, so without the fade the plain canvas of the section after the hero met it as a hard line (#301
FLAG (k)).

**The final call to action's background (`variant="final"`, L4).** `.lp-bg--final` is the same stack
under `#get-started`: the ruled field on the container's left edge rising from the region's foot
(the headline sits on calm canvas, the search and the calls to action on the grid), the spotlight
resting at the foot's centre, the grain fading in from the region's top. A second
`LandingBackground` instance runs the same gate over its own region, so only the one on screen
follows the pointer, and reflects its state on its own host, never on `.lp-root` (§3.7).

**The search field (B9 glow ring retired by #288).** One honest contour: the hero's only full
outline (§B.4 tier 5), its states moving only the border colour and the shadow (no ring, #285 (A)).

```css
.lp-search {
	min-block-size: var(--lp-field-h); /* 56px, 60px from --bp-md */
	padding-inline-end: calc(var(--lp-stack-2xs) - 1px);
	border: 1px solid var(--lp-field-edge); /* ≥ 3:1 against the canvas and the field */
	border-radius: var(--lp-r-search); /* 12px */
	background: var(--lp-surface-1);
	box-shadow: var(--lp-shadow-1);
}
.lp-search:hover {
	border-color: var(--lp-edge);
}
.lp-search:focus-within,
.lp-hero-search--open .lp-search {
	border-color: var(--lp-text-2);
	box-shadow: var(--lp-shadow-pop);
}
.lp-search__submit {
	align-self: stretch;
	margin-block: calc(var(--lp-stack-2xs) - 1px); /* inset 4px: 12 − 4 = 8, concentric */
	border-radius: var(--lp-r-sm);
}
```

**Hero theatre: a straight-on window** (#288: no tilt, no glow, no fade into the page).

```css
.lp-theatre__stage {
	padding: var(--lp-stack-xs);
	border-radius: var(--lp-r-lg); /* --lp-r-md below --bp-md */
	background: var(--lp-window); /* one tone step off the canvas */
	box-shadow: var(--lp-shadow-window); /* a top highlight and depth; no four-sided ring */
	container-type: inline-size;
}
.lp-theatre__frame {
	block-size: var(--lp-theatre-h); /* the loop's tallest frame + --space-2; fixed, so no shift */
	border-radius: var(--lp-r-md);
	background: var(--bg);
	overflow: clip;
}
```

Inside the frame the real `@projective/ui` board keeps the app's own tokens so the mock matches the
product (#280 flag c). Below `--bp-md` the window is the poster (`--lp-theatre-h-poster`, a trailing
fade over its last lanes).

**Glass header bar** (full width, glass on `::before`; #288).

```css
.lp-header {
	position: sticky;
	inset-block-start: var(--lp-header-inset); /* 0 */
	z-index: 10;
	isolation: isolate;
	display: grid;
	grid-template-columns: auto minmax(0, 1fr) auto; /* brand · nav (leading) · actions (trailing) */
	block-size: var(--lp-header-h);
	padding-inline: max(var(--lp-gutter), (100% - var(--lp-maxw)) / 2); /* on the hero's container */
}
.lp-header::before {
	content: "";
	position: absolute;
	inset: 0;
	z-index: -1;
	background: color-mix(in srgb, var(--lp-bg) var(--lp-glass-veil), transparent);
	-webkit-backdrop-filter: blur(var(--lp-glass-blur)) saturate(var(--lp-glass-saturate));
	backdrop-filter: blur(var(--lp-glass-blur)) saturate(var(--lp-glass-saturate));
	box-shadow: inset 0 -1px 0 var(--lp-hair); /* one bottom hairline */
}
.lp-header--top::before {
	opacity: 0; /* hydrated, within 48px of the top */
}
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
	.lp-header::before {
		background: var(--lp-bg);
	}
}
```

Only `--lp-text`, `--lp-text-2` and `--lp-teal-ink` sit on glass; the bar's one fill is Get started
(tier 2), or Open app.

**Focus — two options; the owner chooses (#280 flag b). L1 ships neither until then.**

```css
/* (A) visible ring — overrides apps/web/styles/global.css:263-282 for the lp scope only */
.lp-root :is(a[href], button, summary, [tabindex]:not([tabindex="-1"])):focus-visible,
.lp-portal :is(a[href], button, [tabindex]:not([tabindex="-1"])):focus-visible {
	outline: var(--lp-focus-w) solid var(--lp-focus) !important;
	outline-offset: var(--lp-focus-offset) !important;
}
/* (B) directive-compliant — no outline or box-shadow: border colour, surface tint and underline */
.lp-root :is(.lp-chip, .lp-tab, .lp-btn--outline):focus-visible {
	border-color: var(--lp-focus);
	background: var(--lp-surface-3);
}
.lp-root a:focus-visible {
	text-decoration: underline 2px var(--lp-focus);
	text-underline-offset: 3px;
}
```

**Constellation (B1) — retired by #288 (2026-10-18).** The WebGL2 canvas, its static SVG, the
quiet-zone mask and their tokens are deleted. LandingBackground reflects
`data-lp-bg="spotlight|static"` and `data-lp-bg-reason` on `.lp-root` (the wallet aurora's rule,
`DESIGN_SYSTEM.md:927-938`), and the Dev Context Switcher's `landingBackground` axis forces either
path (§6).

### 3.7 Selector and attribute map

| concern | selector / attribute | where |
| :-- | :-- | :-- |
| Light (default) app tokens | `:root` | `apps/web/routes/_app.tsx:35` |
| Dark app tokens | `:root[data-theme="dark"]` | `_app.tsx:36`; `packages/ui/styles/index.css:911` |
| Theme written before first paint | inline script: `localStorage "theme"` or `prefers-color-scheme` | `_app.tsx:116-122` |
| Theme written and read at runtime | `el.dataset.theme = cfg.mode` / `data.theme === "dark"` | `packages/ui/system/core/context.ts:139` / `:159` |
| High contrast, OS | `@media (prefers-contrast: more) { :root:not([data-contrast="normal"]) … }` | `_app.tsx:38-47`; `index.css:915-923` |
| High contrast, in-app | `:root[data-contrast="high"]`, `:root[data-theme="dark"][data-contrast="high"]` | `_app.tsx:49-56`; `index.css:890, 925, 929` |
| HC attribute writers | server writes only when on / client writes `"high"` or `"normal"` | `apps/web/utils/a11y-context.ts:115` / `context.ts:140` |
| Dyslexic | `:root[data-font="dyslexic"]` | `index.css:965-1011`; writers `a11y-context.ts:116`, `context.ts:141` |
| Reduced motion, OS | `@media (prefers-reduced-motion: reduce)` (zeroes `--dur-*`, kills transitions and animations) | `index.css:1307-1323` |
| Reduced motion, in-app | `:root[data-motion="reduced"]` (same) | `index.css:1329-1342`; writers `a11y-context.ts:118`, `context.ts:143` |
| Colour-blind | `:root[data-cvd="protan\|deutan\|tritan"]`, value-scoped | `context.ts:142`; precedent `features/workspaces/styles/workspace-tokens.css:430-440` |
| Theme crossfade (applies to `lp-` automatically) | `*, *::before, *::after { transition: color/background-color/border-color/fill var(--dur-slow) }` | `index.css:1296-1305` |
| Focus suppression | token overrides · element `outline/box-shadow: none !important` · field glow · portal ring | `apps/web/styles/global.css:245-255` · `:263-282` · `:337-345` · `:356-367` |
| Spotlight following a pointer | `.lp-bg[data-lp-spot="on"]` (the lit grid is drawn only then) | `islands/LandingBackground.island.tsx`; `styles/lp-background.css` |
| Hero background state | `.lp-root[data-lp-bg="spotlight\|static"]`, `[data-lp-bg-reason]`, `[data-lp-bg-paused]` | `islands/LandingBackground.island.tsx` |
| Final call to action background state | `.lp-bg--final[data-lp-bg="spotlight\|static"]`, `[data-lp-bg-reason]`, `[data-lp-bg-paused]` (its own host, never `.lp-root`) | `islands/LandingBackground.island.tsx` (`variant="final"`); `styles/lp-background.css` |
| Headline words | `.lp-word[data-lp-w="0…9"]` (the reveal's stagger delays) | `components/LandingHero.tsx`; `styles/lp-shell.css` |
| Portal host | `data-ui-portal` on the `<body>` child | `packages/ui/overlay/components/BodyPortal.tsx:35` |
| `/` search shortcut | `isFocusSearchShortcut` (+ skip `isEditableTarget`) | `apps/web/features/shell/core/shortcuts.ts:32-38, 57-61` |
