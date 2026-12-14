import { assert, assertEquals } from "@std/assert";
import { SWATCHES } from "@ui/fields/core/swatches.ts";
import { SWATCH_COLOR_TOKENS, SWATCH_NAMES } from "@projective/types/scheduling";
import { FOLDER_COLORS } from "@features/files/core/folder-colors.ts";
import { getTonalForeground, parseCssColor, toHsl, TONAL_INK_TARGET } from "@ui/core/colour.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

/**
 * The swatch palette agrees across its three homes (Decision #408): the picker's cells
 * (`@projective/ui`), the stored vocabulary (`@projective/types`), and the token layer that paints them,
 * whose hues are the `/files` folder menu's, in its order. Since #701 (G) ten fills are those hues
 * deepened just far enough for white text, and Amber keeps its fill with a deep tone of its own hue.
 */

const css = readFileSync(
	new URL("../../../../../packages/ui/styles/index.css", import.meta.url),
	"utf8",
);

function token(name: string): string {
	const found = css.match(new RegExp(`\\s${name}:\\s*([^;]+);`));
	assert(found, `${name} is not declared`);
	return found[1].trim();
}

function luminance(hex: string): number {
	const n = parseInt(hex.slice(1), 16);
	const channel = (c: number) => {
		const v = c / 255;
		return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * channel(n >> 16) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

function contrast(a: string, b: string): number {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
}

test("the picker's cells are the stored vocabulary, in order and by name", () => {
	assertEquals(SWATCHES.map((s) => s.slug), [...SWATCH_COLOR_TOKENS]);
	assertEquals(SWATCHES.map((s) => s.label), SWATCH_COLOR_TOKENS.map((t) => SWATCH_NAMES[t]));
});

/** HSL hue in degrees of a `#rrggbb`. */
function hue(hex: string): number {
	return toHsl(parseCssColor(hex)!).h;
}

/** The gap between two hues, around the wheel. */
function hueGap(a: string, b: string): number {
	const d = Math.abs(hue(a) - hue(b)) % 360;
	return Math.min(d, 360 - d);
}

/** What an ink token resolves to with no high-contrast override set. */
function resolved(ink: string): string {
	if (ink === "var(--swatch-ink-light)") return token("--swatch-ink-light");
	const tone = ink.match(/^var\(--tone-ink-dark, (#[0-9a-f]{6})\)$/);
	assert(tone, `unexpected ink ${ink}`);
	return tone[1];
}

test("each colour is a declared token pair whose hue is the /files folder menu's, in its order", () => {
	const colours = SWATCHES.slice(1);
	assertEquals(colours.length, FOLDER_COLORS.length);
	colours.forEach((swatch, i) => {
		const fill = token(`--swatch-${swatch.slug}`);
		const folder = FOLDER_COLORS[i].hex.toLowerCase();
		assert(hueGap(fill, folder) <= 4, `${swatch.slug}: hue moved ${hueGap(fill, folder)}°`);
		// Deepened, never lightened: the folder colour or darker.
		assert(luminance(fill) <= luminance(folder), swatch.slug);
	});
	assertEquals(token("--swatch-amber"), FOLDER_COLORS[3].hex.toLowerCase());
});

test("each declared ink is the one the shared block rule picks for its fill", () => {
	for (const swatch of SWATCHES.slice(1)) {
		const fill = token(`--swatch-${swatch.slug}`);
		assertEquals(
			resolved(token(`--on-swatch-${swatch.slug}`)),
			getTonalForeground(fill)?.fg,
			swatch.slug,
		);
	}
});

test("white carries every strong swatch's title, deepened no further than it needs", () => {
	for (const swatch of SWATCHES.slice(1)) {
		if (token(`--on-swatch-${swatch.slug}`) !== "var(--swatch-ink-light)") continue;
		const ratio = contrast(token(`--swatch-${swatch.slug}`), "#ffffff");
		assert(ratio >= 4.5 && ratio < 4.7, `${swatch.slug} is ${ratio.toFixed(2)}:1`);
	}
});

test("Amber's deep tone reads at 7:1, and black takes over under high contrast", () => {
	const fill = token("--swatch-amber");
	const tone = resolved(token("--on-swatch-amber"));
	assert(contrast(fill, tone) >= TONAL_INK_TARGET, contrast(fill, tone).toFixed(2));
	assert(hueGap(tone, fill) <= 5, `amber tone hue moved ${hueGap(tone, fill)}°`);
	assert(contrast(fill, token("--swatch-ink")) >= 4.5);
	assert(
		/--tone-ink-dark:\s*var\(--swatch-ink\);/.test(css),
		"high contrast restores the strong ink",
	);
});
