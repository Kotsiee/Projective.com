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
	TONAL_INK_TARGET,
} from "./colour.ts";

/**
 * The shared contrast decision (Decision #698): Availability rule blocks and Events chips take their
 * ink from one function, so these pin the measured answers rather than a taste.
 */

const rgba = (v: string) => parseCssColor(v)!;

/**
 * The eleven `/files` folder hues, which the swatches shipped as until #701 (G) deepened ten of them:
 * the mid-tones #698's measurements are about, and colours a host may still pick.
 */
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

/** The swatch fills `styles/index.css` ships since #701 (G): ten deepened for white, Amber kept. */
const SHIPPED: Record<string, string> = {
	blue: "#2b71e4",
	emerald: "#008754",
	coral: "#d73a42",
	amber: "#f5a524",
	purple: "#8957ea",
	rose: "#cd3c8a",
	teal: "#008575",
	orange: "#d14700",
	cyan: "#007bbd",
	bronze: "#a16938",
	slate: "#6d7689",
};

Deno.test("block ink (#701 G): a strong fill takes white wherever white clears the floor", () => {
	for (const [name, hex] of Object.entries(SHIPPED)) {
		if (name === "amber") continue;
		const out = getTonalForeground(hex)!;
		assertEquals(out.fg, CONTRAST_INKS.light, name);
		assertEquals(out.tone, "light", name);
		assert(out.ratio >= TEXT_CONTRAST_FLOOR, `${name}: ${out.ratio.toFixed(2)}:1`);
		// Each is the folder menu's hue, deepened: the hue holds within a few degrees.
		assert(hueGap(hex, SWATCHES[name]) <= 4, `${name}: hue moved ${hueGap(hex, SWATCHES[name])}°`);
	}
	// White wins on the deepened blue even though black measures a little higher there.
	assert(
		contrastRatio(rgba("#000000"), rgba(SHIPPED.blue)) > getTonalForeground(SHIPPED.blue)!.ratio,
	);
	for (const deep of ["#1e3a8a", "#581c87", "#7f1d1d"]) {
		assertEquals(getTonalForeground(deep)?.fg, CONTRAST_INKS.light, deep);
	}
});

Deno.test("block ink: a pale fill takes a deep tone of its own hue at 7:1", () => {
	for (const pale of [SHIPPED.amber, "#a0c2ff", "#bfe8d3", "#f8c9cb", "#fde68a"]) {
		const out = getTonalForeground(pale)!;
		assertEquals(out.tone, "dark", pale);
		assert(out.ratio >= TONAL_INK_TARGET, `${pale}: ${out.ratio.toFixed(2)}:1`);
		assert(out.ratio < TONAL_INK_TARGET + 0.3, `${pale} stops at the target, keeping its hue`);
		assert(hueGap(out.fg, pale) <= 5, `${pale}: hue moved ${hueGap(out.fg, pale).toFixed(1)}°`);
	}
	assertEquals(getTonalForeground("#a0c2ff")?.fg, "#002c7c");
	assertEquals(getTonalForeground(SHIPPED.amber)?.fg, "#3b2603");
	// A grey keeps a grey.
	const grey = rgba(getTonalForeground("#eeeeee")!.fg);
	assert(grey.r === grey.g && grey.g === grey.b);
});

Deno.test("block ink: a mid-tone white fails on keeps a trace of hue a hair under black", () => {
	// The folder menu's own blue, picked as a colour: white is 3.68:1, black 5.71:1.
	const out = getTonalForeground(SWATCHES.blue)!;
	assertEquals(out.tone, "dark");
	assert(out.fg !== "#000000", "not flattened to black");
	assert(out.ratio >= TEXT_CONTRAST_FLOOR && out.ratio < 5.71, out.ratio.toFixed(2));
	// Never under the floor, even where black itself is close to it.
	assert(getTonalForeground(SWATCHES.purple)!.ratio >= TEXT_CONTRAST_FLOOR);
	// A lower target gives a lighter tone; it is the dark side's aim, never the floor's.
	const soft = getTonalForeground("#a0c2ff", { target: 4.5 })!;
	assert(soft.ratio >= TEXT_CONTRAST_FLOOR && soft.ratio < TONAL_INK_TARGET);
});

Deno.test("block ink: nonsense is null; a wash is judged over its backdrop", () => {
	assertEquals(getTonalForeground("var(--swatch-blue)"), null);
	assertEquals(
		getTonalForeground("rgba(59, 130, 246, 0.12)", { backdrop: "#0b0f19" })?.tone,
		"light",
	);
	assertEquals(getTonalForeground("rgba(59, 130, 246, 0.12)")?.tone, "dark");
});
