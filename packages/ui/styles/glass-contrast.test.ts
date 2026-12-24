/**
 * The shell's glass over anything at all (DESIGN_SYSTEM.md §B.4.3, §D.3). A bar or sheet of glass is
 * lit by whatever the page has scrolled beneath it, so each ink on it is measured with the brightest and
 * the darkest backdrop there can be, white and black, in both themes: 4.5:1 for words, 3:1 for glyphs,
 * marks and focus rings. The veils and inks are read from the token sheet, so a lighter veil fails here.
 */
import { assert, assertEquals } from "@std/assert";
import { readFileSync } from "node:fs";
import { test } from "@projective/testing";
import { buildScheme } from "@ui/system/core/theme-engine.ts";
import { composite, contrastRatio, parseCssColor, type Rgba } from "@ui/core/colour.ts";

// #region The sheet
const CSS = readFileSync(new URL("./index.css", import.meta.url), "utf8")
	.replaceAll("\r\n", "\n")
	.replace(/\/\*[\s\S]*?\*\//g, "");

/** The sheet with every at-rule block removed: what applies with no media or feature query matched. */
const PLAIN = (() => {
	let out = "";
	let at = 0;
	for (const { index } of CSS.matchAll(/^@(?:media|supports)[^{]*\{/gm)) {
		if (index < at) continue;
		out += CSS.slice(at, index);
		at = CSS.indexOf("\n}", index) + 2;
	}
	return out + CSS.slice(at);
})();

/** Every declaration of the rules in `css` whose selector is exactly `selector`, in source order. */
function declared(selector: string, css: string = PLAIN): Record<string, string> {
	const out: Record<string, string> = {};
	const head = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	for (const [, body] of css.matchAll(new RegExp(`(?:^|\\n)\\s*${head} \\{([^}]*)\\}`, "g"))) {
		for (const [, name, value] of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
			out[name] = value.trim().replace(/\s+/g, " ");
		}
	}
	return out;
}

/** The body of the first at-rule that opens with `prelude`. */
function atRule(prelude: string): string {
	const at = CSS.indexOf(prelude);
	assert(at >= 0, `no ${prelude}`);
	let depth = 0;
	for (let i = CSS.indexOf("{", at); i < CSS.length; i++) {
		if (CSS[i] === "{") depth += 1;
		else if (CSS[i] === "}" && --depth === 0) return CSS.slice(CSS.indexOf("{", at) + 1, i);
	}
	throw new Error(`unclosed ${prelude}`);
}
// #endregion

// #region One state
type Theme = "light" | "dark";

/** The tokens in effect in `theme`: the sheet's, with the theme engine's roles on top. */
function tokensOf(theme: Theme, highContrast = false): Record<string, string> {
	const dark = theme === "dark";
	return {
		...declared(":root"),
		...(dark ? declared(':root[data-theme="dark"]') : {}),
		...(highContrast ? declared(':root[data-contrast="high"]') : {}),
		...buildScheme({ seed: "#288690", dark, highContrast }),
	};
}

/** `var(--x)`, a hex, or a two-colour srgb `color-mix`, as a colour. */
function colour(value: string, tokens: Record<string, string>): Rgba {
	const ref = /^var\((--[\w-]+)\)$/.exec(value);
	if (ref) return colour(tokens[ref[1]], tokens);
	const mix = /^color-mix\(in srgb, (.+?) ([\d.]+)%, (.+)\)$/.exec(value);
	if (mix) return blend(colour(mix[1], tokens), colour(mix[3], tokens), Number(mix[2]) / 100);
	const parsed = parseCssColor(value);
	assert(parsed, `cannot read ${value}`);
	return parsed;
}

function blend(over: Rgba, under: Rgba, share: number): Rgba {
	return composite({ ...over, a: share }, under);
}

const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };
const BLACK: Rgba = { r: 0, g: 0, b: 0, a: 1 };

/** The least contrast `ink` keeps on `ground` veiled at `veil`, over any backdrop. */
function worst(tokens: Record<string, string>, ink: string, ground: string, veil: string): number {
	const share = Number.parseFloat(tokens[veil]) / 100;
	assert(share > 0 && share <= 1, `${veil}: ${tokens[veil]}`);
	const surface = colour(`var(${ground})`, tokens);
	const fg = colour(`var(${ink})`, tokens);
	return Math.min(
		...[WHITE, BLACK].map((page) => contrastRatio(fg, blend(surface, page, share))),
	);
}
// #endregion

const THEMES: Theme[] = ["light", "dark"];

test("shell glass: the layers are the declared mixes, so the figures below measure what is painted", () => {
	const root = declared(":root");
	assertEquals(
		root["--glass-chrome-bg"],
		"color-mix(in srgb, var(--surface-2) var(--glass-chrome-veil), transparent)",
	);
	assertEquals(
		root["--glass-sheet-bg"],
		"color-mix(in srgb, var(--surface) var(--glass-sheet-veil), transparent)",
	);
	assertEquals(root["--glass-filter"], "blur(var(--glass-blur)) saturate(var(--glass-saturate))");
	const light = declared(":root");
	const dark = declared(':root[data-theme="dark"]');
	for (const name of ["--glass-chrome-veil", "--glass-sheet-veil", "--glass-edge-mix"]) {
		assert(light[name] && dark[name] && light[name] !== dark[name], `${name} is tuned per theme`);
	}
});

test("shell glass: words keep 4.5:1 on the bars and the sheets, whatever is behind them", () => {
	for (const theme of THEMES) {
		const t = tokensOf(theme);
		for (const ink of ["--on-surface", "--on-surface-variant"]) {
			const bar = worst(t, ink, "--surface-2", "--glass-chrome-veil");
			assert(bar >= 4.5, `${theme} ${ink} on a bar: ${bar.toFixed(2)}`);
		}
		for (const ink of ["--on-surface", "--on-surface-variant", "--text-secondary"]) {
			const sheet = worst(t, ink, "--surface", "--glass-sheet-veil");
			assert(sheet >= 4.5, `${theme} ${ink} on a sheet: ${sheet.toFixed(2)}`);
		}
	}
});

test("shell glass: the current item's glyph and bar, and the focus ring, keep 3:1", () => {
	for (const theme of THEMES) {
		const t = tokensOf(theme);
		const bar = worst(t, "--primary-ink", "--surface-2", "--glass-chrome-veil");
		assert(bar >= 3, `${theme} --primary-ink on a bar: ${bar.toFixed(2)}`);
		// A bar's ring takes the words' ink, held above to 4.5:1; a sheet's is the overlays' own.
		assertEquals(t["--glass-focus-ring"], "2px solid var(--on-surface)");
		assertEquals(t["--overlay-focus-ring"], "2px solid var(--fld-focus-fg)");
		const sheet = worst(t, "--fld-focus-fg", "--surface", "--glass-sheet-veil");
		assert(sheet >= 3, `${theme} --fld-focus-fg on a sheet: ${sheet.toFixed(2)}`);
		// A dot sits in its own opaque ring of the bar's ground, so the page never touches it.
		const dot = contrastRatio(colour("var(--primary)", t), colour("var(--surface-2)", t));
		assert(dot >= 3, `${theme} dot: ${dot.toFixed(2)}`);
	}
});

test("shell glass: solid in high contrast, where words keep 7:1", () => {
	for (const theme of THEMES) {
		const t = tokensOf(theme, true);
		assertEquals(t["--glass-chrome-bg"], "var(--surface-2)");
		assertEquals(t["--glass-sheet-bg"], "var(--surface)");
		for (
			const [ink, ground] of [
				["--on-surface", "--surface-2"],
				["--on-surface-variant", "--surface-2"],
				["--on-surface-variant", "--surface"],
			]
		) {
			const ratio = contrastRatio(colour(`var(${ink})`, t), colour(`var(${ground})`, t));
			assert(ratio >= 7, `${theme} ${ink} on ${ground}: ${ratio.toFixed(2)}`);
		}
	}
});

test("shell glass: every way to turn it off leaves a solid ground and no blur", () => {
	const off = {
		"the in-app switch": declared(':root[data-transparency="reduced"]'),
		"the in-app contrast": declared(':root[data-contrast="high"]'),
		"the OS setting": declared(
			":root",
			atRule("@media (prefers-reduced-transparency: reduce), (update: slow)"),
		),
		"the OS contrast": Object.assign(
			{},
			...[...CSS.matchAll(/@media \(prefers-contrast: more\)/g)].map((m) => {
				const rest = CSS.slice(m.index);
				return declared(':root:not([data-contrast="normal"])', rest.slice(0, rest.indexOf("\n}")));
			}),
		),
	};
	for (const [how, t] of Object.entries(off)) {
		assertEquals(t["--glass-chrome-bg"], "var(--surface-2)", how);
		assertEquals(t["--glass-sheet-bg"], "var(--surface)", how);
		assertEquals(t["--glass-filter"], "none", how);
	}
	const noBlur = declared(":root", atRule("@supports not ((backdrop-filter: blur(1px))"));
	assertEquals(noBlur["--glass-chrome-bg"], "var(--surface-2)");
	assertEquals(noBlur["--glass-sheet-bg"], "var(--surface)");
});
