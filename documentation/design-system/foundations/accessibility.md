# Accessibility themes and ARIA

High contrast, dyslexic, colour-blind and reduced-motion channels, and the ARIA rules every component keeps.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## A.5 Accessibility themes (design tokens)

Accessibility is a set of **token overlays** toggled at the framework level (a `data-a11y-*`
attribute on `:root` or a `<DesignSystemProvider>` scope), never per-component patches.

| Theme | Trigger | Token effect |
| :-- | :-- | :-- |
| **Open-dyslexic typography** | `data-font="dyslexic"` | Remaps `--font-sans`/`--font-reading`/`--font-mono` → OpenDyslexic (`local()` first, so an already-installed copy costs zero bytes); widens all three `--tracking-*`, raises all four `--leading-*`, shortens `--measure` to 55ch, collapses `--fw-*` to the face's only two masters, turns ligatures off, and replaces synthesised italics with a weight step. **The woff2 is the one asset the repo cannot ship** — see the `@font-face` snippet in `packages/ui/styles/index.css`; every other effect works without it. |
| **Color-blindness shifts** | `data-cvd="protan\|deutan\|tritan"` | Swaps status hues for a CVD-safe set and **adds a non-color channel** (icon/shape/label) to every status token so meaning never rides on hue alone — success gets a check glyph token, danger a cross, etc. |
| **High contrast** | `data-contrast="high"` | Drives the Material `contrast` param (§A.2) to a wider tone separation; promotes `--border-subtle` to a visible `--outline`; forces `≥ 7:1` (AAA) text. |
| **Reduced motion** | `prefers-reduced-motion: reduce` **or** `data-motion="reduced"` | Every transition/spring collapses to `0ms` **jump-to-final** (per spec §Motion Reduction); ripples and theme-crossfades disabled; only opacity/position _end states_ apply. See §B.5. |
| **Reduced transparency** | `prefers-reduced-transparency: reduce` **or** `data-transparency="reduced"` | The shell's glass layers (`--glass-chrome-bg`, `--glass-sheet-bg`, `--glass-filter`) go solid with no blur, all from one block in `index.css` (§D.3, Decision #804). High contrast does the same. Settings → Appearance → Reduce transparency writes it (`ui_settings.reduce_transparency`, and `_glass-off` in the `pj.a11y` cookie so the first byte is right). |

```css
@media (prefers-reduced-motion: reduce) {
	:root {
		--dur-fast: 0ms;
		--dur-medium: 0ms;
		--dur-slow: 0ms;
		--dur-swap: 0ms;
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

## C.6 ARIA & context isolation

- **Comprehensive ARIA.** Every interactive element ships correct `role`, name, state, focus
  management, and keyboard model (Dialog traps focus + `ESC`; Menu/Combobox roving tabindex; Tabs
  arrow-key model; etc.). ARIA is a merge gate, not a follow-up.
- **Nested `<DesignSystemProvider>` / `DesignSystemContext`.** A nestable context exposes the
  **active layout configuration tokens** (current mode, seed, `--radius-scale`,
  `--shadow-intensity`, a11y flags, breakpoint) so components read live config dynamically. Nesting
  scopes a subtree to a different theme (e.g. a always-dark preview pane inside a light app) by
  writing that subtree's custom properties — see §D.3.
