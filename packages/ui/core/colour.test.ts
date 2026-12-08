import { assert, assertEquals } from "@std/assert";
import {
	CONTRAST_INKS,
	contrastRatio,
	ensureReadable,
	getContrastForeground,
	getTonalForeground,
	parseCssColor,
	relativeLuminance,
	TEXT_CONTRAST_FLOOR,
	toHsl,
} from "./colour.ts";

/**
 * The shared contrast decision (Decision #698): Availability rule blocks and Events chips take their
 * ink from one function, so these pin the measured answers rather than a taste.
 */

const rgba = (v: string) => parseCssColor(v)!;

/** The eleven shipped swatches (`styles/index.css`), as the token layer declares them. */
const SWATCHES: Record<string, string> = {
	blue: "#3b82f6",
	emerald: "#22a06b",
	coral: "#e5484d",
	amber: "#f5a524",
	purple: "#8e5cf0",
	rose: "#ec5aa5",
	teal: "#14b8a6",
	orange: "#f76b15",
	cyan: "#0ea5e9",
	bronze: "#a8703f",
	slate: "#7c8598",
};

Deno.test("luminance and ratio: the WCAG endpoints", () => {
	assertEquals(relativeLuminance(rgba("#000")), 0);
	assertEquals(relativeLuminance(rgba("#fff")), 1);
	assertEquals(Math.round(contrastRatio(rgba("#000"), rgba("#fff")) * 100) / 100, 21);
	assertEquals(contrastRatio(rgba("#777"), rgba("#777")), 1);
});

Deno.test("every shipped swatch gets an ink at or above the 4.5:1 text floor", () => {
	for (const [name, hex] of Object.entries(SWATCHES)) {
		const out = getContrastForeground(hex)!;
		assert(out.ratio >= TEXT_CONTRAST_FLOOR, `${name}: ${out.ratio.toFixed(2)}:1`);
		assert(
			contrastRatio(rgba(out.fgMuted), rgba(hex)) >= TEXT_CONTRAST_FLOOR,
			`${name} muted line`,
		);
	}
});

Deno.test("white is chosen only where it beats black — the mid-tone swatches measure dark", () => {
	// White on the shipped blue is 3.68:1 and on purple 4.25:1: under the floor, so not offered.
	assert(contrastRatio(rgba("#ffffff"), rgba(SWATCHES.blue)) < TEXT_CONTRAST_FLOOR);
	assertEquals(getContrastForeground(SWATCHES.blue)?.tone, "dark");
	assertEquals(getContrastForeground(SWATCHES.blue)?.fg, CONTRAST_INKS.dark);
	// Deep fills do take white.
	for (const deep of ["#1e3a8a", "#581c87", "#7f1d1d", "#3f2a1d", "#1f2937"]) {
		const out = getContrastForeground(deep)!;
		assertEquals(out.tone, "light", deep);
		assertEquals(out.fg, CONTRAST_INKS.light, deep);
		assert(out.ratio >= TEXT_CONTRAST_FLOOR, deep);
	}
	// Bright fills take the soft near-black.
	assertEquals(getContrastForeground("#f5a524")?.fg, CONTRAST_INKS.dark);
	assertEquals(getContrastForeground("#e5e7eb")?.fg, CONTRAST_INKS.dark);
});

Deno.test("a mid-tone the soft dark ink cannot clear falls to black, never under the floor", () => {
	// #111827 on purple is 4.17:1 and on bronze 4.27:1.
	assertEquals(getContrastForeground(SWATCHES.purple)?.fg, CONTRAST_INKS.darkest);
	assertEquals(getContrastForeground(SWATCHES.bronze)?.fg, CONTRAST_INKS.darkest);
});

Deno.test("the muted line is the quieter ink where it still reads, else the ink itself", () => {
	const deep = getContrastForeground("#1e3a8a")!;
	assertEquals(deep.fgMuted, "rgba(255, 255, 255, 0.85)");
	const pale = getContrastForeground("#ffffff")!;
	assertEquals(pale.fgMuted, "rgba(17, 24, 39, 0.72)");
	// On the shipped blue a 72% near-black would be 3.2:1, so the muted line keeps the full ink.
	const blue = getContrastForeground(SWATCHES.blue)!;
	assertEquals(blue.fgMuted, blue.fg);
});

Deno.test("a translucent fill is judged over its backdrop, white unless named", () => {
	const wash = "rgba(59, 130, 246, 0.12)";
	assertEquals(getContrastForeground(wash)?.tone, "dark");
	assertEquals(getContrastForeground(wash, { backdrop: "#0b0f19" })?.tone, "light");
});

Deno.test("an unparseable colour answers null rather than a guess", () => {
	assertEquals(getContrastForeground("var(--primary)"), null);
	assertEquals(getContrastForeground("rebeccapurple"), null);
});

Deno.test("ensureReadable keeps a passing token ink and replaces a failing one", () => {
	const kept = ensureReadable("#000000", SWATCHES.blue)!;
	assertEquals(kept.fg, "#000000");
	assertEquals(kept.tone, "dark");
	const replaced = ensureReadable("#ffffff", SWATCHES.amber)!;
	assertEquals(replaced.fg, CONTRAST_INKS.dark);
	assertEquals(ensureReadable("#000", "not a colour"), null);
});

/** The hue gap between two colours, in degrees around the wheel. */
function hueGap(a: string, b: string): number {
	const d = Math.abs(toHsl(rgba(a)).h - toHsl(rgba(b)).h) % 360;
	return Math.min(d, 360 - d);
}

Deno.test("tonal ink (#701 G): every shipped swatch's text is its own hue, dark, at the floor", () => {
	for (const [name, hex] of Object.entries(SWATCHES)) {
		const out = getTonalForeground(hex)!;
		assertEquals(out.tone, getContrastForeground(hex)?.tone, name);
		assert(out.ratio >= TEXT_CONTRAST_FLOOR, `${name}: ${out.ratio.toFixed(2)}:1`);
		assert(out.ratio < TEXT_CONTRAST_FLOOR + 0.25, `${name} sits near the floor, keeping its hue`);
		assert(out.fg !== "#000000", `${name} is not flattened to black`);
		assert(hueGap(out.fg, hex) <= 4, `${name}: hue moved ${hueGap(out.fg, hex).toFixed(1)}°`);
		assertEquals(out.fgMuted, out.fg, name);
		// A monochrome glyph or a face's initials painted in the ink clear the 3:1 non-text floor too.
		assert(contrastRatio(rgba(out.fg), rgba(hex)) >= 3, name);
	}
	assertEquals(getTonalForeground(SWATCHES.blue)?.fg, "#031d46");
});

Deno.test("tonal ink: a deep fill takes a pale tint of its hue, a grey a grey", () => {
	for (const deep of ["#1e3a8a", "#581c87", "#7f1d1d"]) {
		const out = getTonalForeground(deep)!;
		assertEquals(out.tone, "light", deep);
		assert(out.fg !== "#ffffff", deep);
		assert(out.ratio >= TEXT_CONTRAST_FLOOR, deep);
		assert(hueGap(out.fg, deep) <= 4, deep);
	}
	const grey = rgba(getTonalForeground("#777777")!.fg);
	assert(grey.r === grey.g && grey.g === grey.b);
});

Deno.test("tonal ink: a target the fill cannot carry is its side's end; nonsense is null", () => {
	// Black is 5.71:1 on the shipped blue, so a 7:1 ask lands on black itself.
	assertEquals(getTonalForeground(SWATCHES.blue, { target: 7 })?.fg, "#000000");
	assertEquals(getTonalForeground("var(--swatch-blue)"), null);
	// A wash is judged over its backdrop, as the contrast rule judges it.
	assertEquals(
		getTonalForeground("rgba(59, 130, 246, 0.12)", { backdrop: "#0b0f19" })?.tone,
		"light",
	);
});
