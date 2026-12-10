/**
 * @projective/ui/core — colour: read a RESOLVED CSS colour, and pick the ink that stays readable on it.
 *
 * Pure: no DOM, no signals, no clock. A caller that holds a token resolves it first (a canvas reads it
 * off a probe with `getComputedStyle`), then asks here. Nothing in this module decides what a colour
 * IS — the token layer does that — only whether text on it can be read.
 *
 * The contrast maths is WCAG 2.x (relative luminance, SC 1.4.3's 4.5:1 floor for body-size text),
 * because that is the measure the platform's accessibility gates are written against. It is a
 * measurement, not a taste: on the shipped mid-tone swatches (blue `#3b82f6`, purple `#8e5cf0`) white
 * reads at 3.7:1 and 4.3:1 and fails the floor, so the ink this picks there is the dark one.
 *
 * A filled block's text follows that side ({@link getTonalForeground}, Decision #701 (G)): white on a
 * strong fill, and on a pale one a deep tone of the fill's own hue rather than one black for every hue.
 */

// #region Parse
/** A colour resolved to sRGB channels (`r`/`g`/`b` 0–255, `a` 0–1). */
export interface Rgba {
	r: number;
	g: number;
	b: number;
	a: number;
}

const HEX = /^#([0-9a-f]+)$/i;
const FUNCTIONAL = /^(rgba?|color)\(([^)]*)\)$/i;

function clamp(n: number, lo: number, hi: number): number {
	return n < lo ? lo : n > hi ? hi : n;
}

/**
 * One channel token. A percentage is a fraction of the notation's own full-scale value — 255 for the
 * legacy `rgb()` channels, 1 for `color(srgb …)` and for every alpha — and `none` (CSS Color 4's
 * missing component) resolves to zero, which is what it composites as in sRGB.
 */
function channel(token: string, scale: number): number {
	if (token === "none") return 0;
	const n = parseFloat(token);
	if (!Number.isFinite(n)) return NaN;
	return token.endsWith("%") ? (n / 100) * scale : n;
}

/**
 * Parse a resolved CSS colour.
 *
 * The `color(srgb r g b / a)` form with 0–1 components is not an edge case here: this app generates
 * its palette through the Material colour engine and `getComputedStyle` hands back exactly that
 * notation for a `color-mix()` result, so a parser that only knew `rgb()` would fail on every token
 * the calendar actually draws with. Hex and the legacy/modern `rgb()`/`rgba()` forms are accepted too
 * because a consumer outside this app may well author them.
 *
 * Returns `null` for anything else — a named colour, `display-p3`, a gradient — so the caller can
 * hand the original string on untouched rather than guess.
 */
export function parseCssColor(value: string): Rgba | null {
	const v = value.trim().toLowerCase();
	if (!v) return null;
	if (v === "transparent") return { r: 0, g: 0, b: 0, a: 0 };

	const hex = HEX.exec(v);
	if (hex) {
		const digits = hex[1];
		const short = digits.length === 3 || digits.length === 4;
		if (!short && digits.length !== 6 && digits.length !== 8) return null;
		const size = short ? 1 : 2;
		const at = (i: number): number => {
			const part = digits.slice(i * size, i * size + size);
			return parseInt(short ? part + part : part, 16);
		};
		const hasAlpha = digits.length === 4 || digits.length === 8;
		return { r: at(0), g: at(1), b: at(2), a: hasAlpha ? at(3) / 255 : 1 };
	}

	const fn = FUNCTIONAL.exec(v);
	if (!fn) return null;
	const name = fn[1];
	// A slash separates the alpha in every modern form; the legacy comma form leaves it as a fourth
	// positional token. Normalising both here is what lets one token walk cover all five notations.
	const [head, afterSlash] = fn[2].split("/");
	const parts = head.trim().split(/[\s,]+/).filter(Boolean);
	if (name === "color" && parts.shift() !== "srgb") return null;
	let alphaToken = afterSlash?.trim() ?? "";
	if (!alphaToken && parts.length === 4) alphaToken = parts.pop() as string;
	if (parts.length !== 3) return null;

	const scale = name === "color" ? 1 : 255;
	const raw = parts.map((p) => channel(p, scale));
	const alpha = alphaToken ? channel(alphaToken, 1) : 1;
	if (!raw.every(Number.isFinite) || !Number.isFinite(alpha)) return null;

	const to255 = (n: number) => clamp(Math.round(name === "color" ? n * 255 : n), 0, 255);
	return { r: to255(raw[0]), g: to255(raw[1]), b: to255(raw[2]), a: clamp(alpha, 0, 1) };
}
// #endregion

// #region Contrast
/** WCAG 2.x SC 1.4.3: the least contrast body-size text may have against what it sits on. */
export const TEXT_CONTRAST_FLOOR = 4.5;

/** White — what a translucent fill is composited over when the caller names no backdrop. */
const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };

/** Lay `top` over an OPAQUE `under` (source-over), returning the opaque result. */
export function composite(top: Rgba, under: Rgba): Rgba {
	const a = clamp(top.a, 0, 1);
	const mix = (t: number, u: number) => Math.round(t * a + u * (1 - a));
	return { r: mix(top.r, under.r), g: mix(top.g, under.g), b: mix(top.b, under.b), a: 1 };
}

/** WCAG 2.x relative luminance of an sRGB colour: 0 for black, 1 for white. Alpha is ignored. */
export function relativeLuminance(c: Pick<Rgba, "r" | "g" | "b">): number {
	const lin = (v: number) => {
		const s = v / 255;
		return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}

/**
 * The WCAG contrast ratio of text `fg` on fill `bg`, 1–21. A translucent fill is first laid over
 * `backdrop` (white unless named), and translucent text over the resulting fill — which is what the
 * reader's eye actually receives.
 */
export function contrastRatio(fg: Rgba, bg: Rgba, backdrop: Rgba = WHITE): number {
	const ground = bg.a < 1 ? composite(bg, composite(backdrop, WHITE)) : bg;
	const ink = fg.a < 1 ? composite(fg, ground) : fg;
	const [hi, lo] = [relativeLuminance(ink), relativeLuminance(ground)].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
}

/**
 * The candidate inks {@link getContrastForeground} chooses between. `darkest` is the fallback when
 * the softer `dark` ink falls under the floor on a mid-tone (it does on `#8e5cf0` and `#a8703f`); pure
 * black and pure white between them always clear 4.5:1 on any opaque fill, so a choice always exists.
 */
export interface ContrastInks {
	light: string;
	dark: string;
	darkest: string;
	/** The secondary-text alpha of {@link light} (meta lines on a dark fill). */
	lightMutedAlpha: number;
	/** The secondary-text alpha of {@link dark}. */
	darkMutedAlpha: number;
}

/**
 * The default inks: white, the slate-900 near-black, and black. They are computed TEXT colours, not
 * design tokens — a token names a role and this is the measured answer to "which side of this fill
 * is readable" — so they live with the maths rather than in the theme.
 */
export const CONTRAST_INKS: Readonly<ContrastInks> = {
	light: "#ffffff",
	dark: "#111827",
	darkest: "#000000",
	lightMutedAlpha: 0.85,
	darkMutedAlpha: 0.72,
};

/** The ink for text on a coloured fill, and a quieter one for its secondary line. */
export interface ContrastForeground {
	/** The ink, as a CSS colour string. */
	fg: string;
	/**
	 * A quieter ink for meta text (`rgba(…)`). It is {@link fg} itself wherever the quieter one would
	 * fall under the floor: a muted line nobody can read is not quieter, it is missing.
	 */
	fgMuted: string;
	/** Which side of the fill the ink sits on: light text on a dark fill, or dark on a light one. */
	tone: "light" | "dark";
	/** {@link fg}'s contrast against the fill. */
	ratio: number;
}

function rgbaText(c: Rgba, alpha: number): string {
	return `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha})`;
}

/** {@link ContrastForeground} for a chosen ink, its muted line derived on the same side. */
function foregroundOf(
	fg: string,
	ink: Rgba,
	ground: Rgba,
	tone: "light" | "dark",
	inks: Readonly<ContrastInks>,
): ContrastForeground {
	const alpha = tone === "light" ? inks.lightMutedAlpha : inks.darkMutedAlpha;
	const muted = { ...ink, a: alpha };
	return {
		fg,
		fgMuted: contrastRatio(muted, ground) >= TEXT_CONTRAST_FLOOR ? rgbaText(ink, alpha) : fg,
		tone,
		ratio: contrastRatio(ink, ground),
	};
}

/** Options for {@link getContrastForeground}. */
export interface ContrastOptions {
	/** What a translucent fill sits on (default white). */
	backdrop?: string | Rgba;
	/** The candidate inks (default {@link CONTRAST_INKS}). */
	inks?: Readonly<ContrastInks>;
}

function rgbaOf(value: string | Rgba): Rgba | null {
	return typeof value === "string" ? parseCssColor(value) : value;
}

/**
 * The readable ink for text on `color` — the shared decision behind every coloured block the
 * calendar draws (Availability rule blocks and Events chips alike).
 *
 * Light text where light beats black (the fill's luminance is under WCAG's 0.179 crossover, which
 * guarantees ≥ 4.58:1); otherwise the softer dark ink where it clears 4.5:1, else black. Returns
 * `null` for a colour it cannot parse, so the caller keeps whatever it had rather than a guess.
 */
export function getContrastForeground(
	color: string | Rgba,
	options: ContrastOptions = {},
): ContrastForeground | null {
	const inks = options.inks ?? CONTRAST_INKS;
	const bg = rgbaOf(color);
	const backdrop = options.backdrop === undefined ? WHITE : rgbaOf(options.backdrop) ?? WHITE;
	const light = parseCssColor(inks.light);
	const dark = parseCssColor(inks.dark);
	const darkest = parseCssColor(inks.darkest);
	if (!bg || !light || !dark || !darkest) return null;
	const ground = bg.a < 1 ? composite(bg, composite(backdrop, WHITE)) : bg;

	if (contrastRatio(light, ground) >= contrastRatio(darkest, ground)) {
		return foregroundOf(inks.light, light, ground, "light", inks);
	}
	return contrastRatio(dark, ground) >= TEXT_CONTRAST_FLOOR
		? foregroundOf(inks.dark, dark, ground, "dark", inks)
		: foregroundOf(inks.darkest, darkest, ground, "dark", inks);
}

/**
 * Keep `ink` where it already clears the floor on `fill`, else fall back to
 * {@link getContrastForeground}. This is how a token-verified pair (`--swatch-*` / `--on-swatch-*`)
 * stays the source of truth while a fill nobody verified — a theme-generated tone, a consumer's own
 * accent — still gets a readable ink. Returns `null` only when `fill` cannot be parsed.
 */
export function ensureReadable(
	ink: string,
	fill: string | Rgba,
	options: ContrastOptions = {},
): ContrastForeground | null {
	const bg = rgbaOf(fill);
	const given = parseCssColor(ink);
	if (!bg) return null;
	const backdrop = options.backdrop === undefined ? WHITE : rgbaOf(options.backdrop) ?? WHITE;
	const ground = bg.a < 1 ? composite(bg, composite(backdrop, WHITE)) : bg;
	if (given && given.a === 1 && contrastRatio(given, ground) >= TEXT_CONTRAST_FLOOR) {
		const tone = relativeLuminance(given) > relativeLuminance(ground) ? "light" : "dark";
		return foregroundOf(ink, given, ground, tone, options.inks ?? CONTRAST_INKS);
	}
	return getContrastForeground(ground, options);
}
// #endregion

// #region Tone
/** Black — the dark end of every hue's tones. */
const BLACK: Rgba = { r: 0, g: 0, b: 0, a: 1 };

/** HSL of an sRGB colour: hue in degrees (0 for a grey), saturation and lightness 0–1. */
export function toHsl(c: Pick<Rgba, "r" | "g" | "b">): { h: number; s: number; l: number } {
	const r = c.r / 255;
	const g = c.g / 255;
	const b = c.b / 255;
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	const l = (max + min) / 2;
	const d = max - min;
	if (d === 0) return { h: 0, s: 0, l };
	const s = d / (1 - Math.abs(2 * l - 1));
	const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
	return { h: h * 60, s, l };
}

/** The opaque sRGB colour at a hue (degrees), saturation and lightness (0–1), channels rounded. */
function fromHsl(h: number, s: number, l: number): Rgba {
	const c = (1 - Math.abs(2 * l - 1)) * s;
	const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
	const m = l - c / 2;
	const [r, g, b] = h < 60
		? [c, x, 0]
		: h < 120
		? [x, c, 0]
		: h < 180
		? [0, c, x]
		: h < 240
		? [0, x, c]
		: h < 300
		? [x, 0, c]
		: [c, 0, x];
	const to255 = (v: number) => clamp(Math.round((v + m) * 255), 0, 255);
	return { r: to255(r), g: to255(g), b: to255(b), a: 1 };
}

/** `#rrggbb`, lower-case, for an opaque colour. */
export function toHex(c: Pick<Rgba, "r" | "g" | "b">): string {
	return `#${[c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * The contrast a dark tone aims for (Decision #701 (G)): WCAG's enhanced 7:1, so text on a pale fill
 * reads as firmly as black would while keeping its fill's hue (`#002c7c` on `#a0c2ff`).
 */
export const TONAL_INK_TARGET = 7;

/**
 * How far under black's own ratio a dark tone stops on a fill black barely clears, so the deepest
 * tone still shows its hue rather than landing on black.
 */
const TONAL_HEADROOM = 0.3;

/** Options for {@link getTonalForeground}. */
export interface TonalOptions {
	/** What a translucent fill sits on (default white). */
	backdrop?: string | Rgba;
	/** The contrast a dark tone aims for (default {@link TONAL_INK_TARGET}). */
	target?: number;
}

/**
 * The ink for text on a coloured block (Decision #701 (G), owner: "white text on strong fills" and
 * "deeper text on pale fills").
 *
 * A STRONG fill, one white clears 4.5:1 on, takes white, even where black would measure a little
 * higher: on a saturated block white reads as the block's own label, black as a smudge. A PALE fill takes its own hue and saturation at the lightness
 * nearest the fill that reaches `target`, 7:1 by default: a deep navy on pale blue, a deep brown on
 * amber, rather than a flat black that greys every hue alike. On a mid-tone black itself barely
 * clears, the aim drops to a hair under black's ratio, never under 4.5:1, so the tone still shows its
 * hue. At a fixed hue and saturation luminance only rises with HSL lightness, so the tone is found by
 * bisection between black and the fill, and the rounded colour is checked again.
 *
 * The muted line is the ink at {@link CONTRAST_INKS}' alpha where that still clears 4.5:1, else the
 * ink itself. Returns `null` for a colour it cannot parse.
 */
export function getTonalForeground(
	color: string | Rgba,
	options: TonalOptions = {},
): ContrastForeground | null {
	const bg = rgbaOf(color);
	if (!bg) return null;
	const backdrop = options.backdrop === undefined ? WHITE : rgbaOf(options.backdrop) ?? WHITE;
	const ground = bg.a < 1 ? composite(bg, composite(backdrop, WHITE)) : bg;
	const black = contrastRatio(BLACK, ground);
	if (contrastRatio(WHITE, ground) >= TEXT_CONTRAST_FLOOR) {
		return foregroundOf(CONTRAST_INKS.light, WHITE, ground, "light", CONTRAST_INKS);
	}
	const goal = Math.max(
		TEXT_CONTRAST_FLOOR,
		Math.min(options.target ?? TONAL_INK_TARGET, black - TONAL_HEADROOM),
	);
	const { h, s, l } = toHsl(ground);
	const passes = (t: number) => contrastRatio(fromHsl(h, s, t), ground) >= goal;

	// The lightest tone in [0, l] that passes.
	let lo = 0;
	let hi = l;
	for (let i = 0; i < 24; i++) {
		const mid = (lo + hi) / 2;
		if (passes(mid)) lo = mid;
		else hi = mid;
	}
	let t = lo;
	let ink = fromHsl(h, s, t);
	while (contrastRatio(ink, ground) < goal && t > 0) {
		t = Math.max(0, t - 0.002);
		ink = fromHsl(h, s, t);
	}
	return foregroundOf(toHex(ink), ink, ground, "dark", CONTRAST_INKS);
}
// #endregion
