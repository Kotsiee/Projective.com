/**
 * The swatch palette (Decision #408): "Default" and the eleven hues the `/files` folder menu offers, in
 * its order, as two rows of six. Each colour is a token pair in `styles/index.css` (`--swatch-<slug>`
 * with its `--on-swatch-<slug>` ink), mode-invariant so a colour reads the same to everyone who sees
 * it. A picker stores the token NAME, and `null` for the default.
 */
import { type ContrastForeground, getTonalForeground } from "../../core/colour.ts";

// #region Palette
/** One cell of the palette. */
export interface Swatch {
	/** What is stored: the token name, or `null` for the default. */
	token: string | null;
	/** The slug the token and the BEM modifier are named by. */
	slug: string;
	/** The spoken and shown name. */
	label: string;
}

/** How many swatches a row holds. */
export const SWATCH_COLUMNS = 6;

const COLOURS: readonly (readonly [string, string])[] = [
	["blue", "Blue"],
	["emerald", "Emerald"],
	["coral", "Coral"],
	["amber", "Amber"],
	["purple", "Purple"],
	["rose", "Rose"],
	["teal", "Teal"],
	["orange", "Orange"],
	["cyan", "Cyan"],
	["bronze", "Bronze"],
	["slate", "Slate"],
];

/** Every swatch, the default first. */
export const SWATCHES: readonly Swatch[] = [
	{ token: null, slug: "default", label: "Default" },
	...COLOURS.map(([slug, label]) => ({ token: `--swatch-${slug}`, slug, label })),
];

/** The swatch a stored token names; the default for none, or for a token that is no swatch. */
export function swatchFor(token: string | null | undefined): Swatch {
	return SWATCHES.find((s) => s.token !== null && s.token === token) ?? SWATCHES[0];
}

/**
 * Whether a value is a colour picked outside the palette, `#rrggbb` (Decision #701). A picker that
 * allows one stores it lower-cased, so one colour is one string.
 */
export function isHexColour(value: string | null | undefined): value is string {
	return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}

/**
 * The ink for text on a picked colour, as CSS (Decision #701 (G)): white where white clears 4.5:1,
 * else a deep tone of the colour's own hue ({@link getTonalForeground}), the rule each swatch's
 * `--on-swatch-<slug>` follows, behind the same high-contrast hook (`--tone-ink-dark` or
 * `--tone-ink-light`, set only under high contrast). `null` for a value that is not `#rrggbb`.
 */
export function pickedInkPaint(hex: string | null | undefined): string | null {
	const ink = pickedInk(hex);
	return ink ? `var(--tone-ink-${ink.tone}, ${ink.fg})` : null;
}

/** The measured ink behind {@link pickedInkPaint}, with its ratio; `null` for a value that is not `#rrggbb`. */
export function pickedInk(hex: string | null | undefined): ContrastForeground | null {
	return isHexColour(hex) ? getTonalForeground(hex.toLowerCase()) : null;
}
// #endregion

// #region Keyboard
/**
 * The cell an arrow key moves to from `index`, wrapping at the ends: left and right step one cell,
 * up and down a row (`columns` wide: the row the picker's fluid grid lays out, measured by its host),
 * Home and End to the first and last. `null` for any other key.
 */
export function swatchStep(
	key: string,
	index: number,
	rtl = false,
	columns = SWATCH_COLUMNS,
): number | null {
	const count = SWATCHES.length;
	switch (key) {
		case "ArrowLeft":
			return (index + (rtl ? 1 : -1) + count) % count;
		case "ArrowRight":
			return (index + (rtl ? -1 : 1) + count) % count;
		case "ArrowUp":
			return (((index - columns) % count) + count) % count;
		case "ArrowDown":
			return (index + columns) % count;
		case "Home":
			return 0;
		case "End":
			return count - 1;
		default:
			return null;
	}
}
// #endregion
