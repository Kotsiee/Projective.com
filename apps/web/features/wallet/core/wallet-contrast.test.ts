/// <reference lib="dom" />
/**
 * wallet-contrast.test.ts — the wallet's contrast pairs, computed from the token sheets themselves.
 *
 * Every figure here is recomputed from `styles/wallet-tokens.css`, the package's `styles/index.css` and
 * the theme engine's roles (`buildScheme`, the same call `_app.tsx` emits), in each of the four
 * mode/contrast states, with the WCAG 2 maths in `aurora-engine.ts`:
 *
 *   - **The static ground (FA D2).** The hero's resting gradient is modelled from its five layers
 *     (wallet-hero.css; a guard below fails if the declaration drifts from the model) and sampled over
 *     the box where the top row, the pills and the balance can sit. Every hero ink — solid and soft,
 *     bare and on resting or hovered glass — keeps 4.5:1 there, and 7:1 under high contrast.
 *   - **High contrast (FA D1).** The soft ink and the glass are opaque, and the rim is a 3:1 boundary.
 *   - **No blur (FA D4).** The opaque glass keeps the hero's inks at 4.5:1.
 *   - **Reserved funds (FA D3, Decision #337 ruling E3 FA (l)).** The aurora shade itself in light and
 *     dark, 3:1 against its regions in all four states; every fund mark is held to the same floor.
 *   - **Tints and the live aurora.** A team's or a business's tint (`hero-tint.ts`) keeps the same
 *     floors on its own static ground, and `HERO_INKS` — the inks the live aurora's ceiling and the
 *     tint are solved for when there is no cascade to read — are the token sheet's own.
 *   - **Credit and attention (FA D8).** Each ink keeps 4.5:1 where it sets words, and 3:1 where it
 *     only inks a glyph on its own tint.
 *   - **The sheets' own gates (FA D8, D9, D11).** Across every wallet sheet: a `transparent` mix
 *     operand only in the licensed glass, glow, shadow and veil declarations; `opacity` only on
 *     marks and the hero's drawn layers, so no text dims; and every reduced-motion rule has its
 *     `data-motion` twin, rule for rule.
 */
import { assert, assertEquals } from "@std/assert";
import { buildScheme } from "@ui/system/core/theme-engine.ts";
import {
	AURORA_PALETTE_TOKENS,
	compositeOver,
	contrastRatio,
	HERO_INKS,
	linearToSrgb,
	parseCssColor,
	relativeLuminance,
	type Rgb,
	type Rgba,
	srgbToLinear,
} from "./aurora-engine.ts";
import { heroPaletteFrom } from "./hero-tint.ts";
import { test } from "@projective/testing";
import { readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";

// #region Sheets
const WALLET_TOKENS = await readFile(
	new URL("../styles/wallet-tokens.css", import.meta.url),
	"utf8",
);
const WALLET_HERO = await readFile(new URL("../styles/wallet-hero.css", import.meta.url), "utf8");
const PACKAGE_TOKENS = await readFile(
	new URL("../../../../../packages/ui/styles/index.css", import.meta.url),
	"utf8",
);

/** The seed `_app.tsx` builds the app's scheme from. */
const APP_SEED = "#288690";

type Decls = Record<string, string>;

/** One rule or at-rule: its prelude and its raw body. */
interface Block {
	prelude: string;
	body: string;
}

function stripComments(css: string): string {
	return css.replace(/\/\*[\s\S]*?\*\//g, " ");
}

/** The blocks at the top level of `css`, each with its own body unparsed. */
function blocks(css: string): Block[] {
	const out: Block[] = [];
	let start = 0;
	let i = 0;
	while (i < css.length) {
		const ch = css[i];
		if (ch === ";" || ch === "}") {
			start = i + 1;
		} else if (ch === "{") {
			const prelude = css.slice(start, i).trim().replace(/\s+/g, " ");
			let depth = 1;
			let j = i + 1;
			while (depth > 0 && j < css.length) {
				if (css[j] === "{") depth += 1;
				else if (css[j] === "}") depth -= 1;
				j += 1;
			}
			out.push({ prelude, body: css.slice(i + 1, j - 1) });
			i = j;
			start = j;
			continue;
		}
		i += 1;
	}
	return out;
}

/** Split on `sep` outside parentheses. */
function splitTop(text: string, sep: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let from = 0;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (ch === "(") depth += 1;
		else if (ch === ")") depth -= 1;
		else if (ch === sep && depth === 0) {
			parts.push(text.slice(from, i));
			from = i + 1;
		}
	}
	parts.push(text.slice(from));
	return parts.map((p) => p.trim()).filter(Boolean);
}

function declarations(body: string): Decls {
	const out: Decls = {};
	for (const decl of splitTop(body, ";")) {
		const colon = decl.indexOf(":");
		if (colon < 0) continue;
		out[decl.slice(0, colon).trim()] = decl.slice(colon + 1).trim().replace(/\s+/g, " ");
	}
	return out;
}

/** Every top-level rule whose prelude is exactly `selector`, merged in source order. */
function rule(css: string, selector: string): Decls {
	const merged: Decls = {};
	for (const b of blocks(stripComments(css))) {
		if (b.prelude === selector) Object.assign(merged, declarations(b.body));
	}
	return merged;
}

/** The rules with `selector` inside the top-level at-rule whose prelude is `atRule`. */
function nestedRule(css: string, atRule: string, selector: string): Decls {
	const merged: Decls = {};
	for (const b of blocks(stripComments(css))) {
		if (b.prelude === atRule) Object.assign(merged, rule(b.body, selector));
	}
	return merged;
}
// #endregion

// #region States
const STATES = ["light", "dark", "light HC", "dark HC"] as const;
type State = (typeof STATES)[number];

const isDark = (s: State) => s.startsWith("dark");
const isHigh = (s: State) => s.endsWith("HC");

const HIGH = ':root[data-contrast="high"]';
const OS_HIGH = "@media (prefers-contrast: more)";
const OS_HIGH_ROOT = ':root:not([data-contrast="normal"])';
const NO_BLUR =
	"@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))";

/**
 * Every custom property in effect on `:root` in one state: the package sheet, then the wallet's, in
 * each sheet's own cascade order, with the theme engine's roles on top (as `_app.tsx` emits them).
 */
function tokensFor(state: State): Decls {
	const dark = isDark(state);
	const high = isHigh(state);
	const layer = (css: string): Decls => ({
		...rule(css, ":root"),
		...(dark ? rule(css, ':root[data-theme="dark"]') : {}),
		...(high ? rule(css, HIGH) : {}),
		...(dark && high ? rule(css, ':root[data-theme="dark"][data-contrast="high"]') : {}),
	});
	return {
		...layer(PACKAGE_TOKENS),
		...layer(WALLET_TOKENS),
		...buildScheme({ seed: APP_SEED, dark, highContrast: high }),
	};
}

const TOKENS: Record<State, Decls> = Object.fromEntries(
	STATES.map((s) => [s, tokensFor(s)]),
) as Record<
	State,
	Decls
>;
// #endregion

// #region Colour evaluation
function toOklab(rgb: Rgb): Rgb {
	const [r, g, b] = rgb.map(srgbToLinear);
	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
	const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
	return [
		0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
		1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
		0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
	];
}

function fromOklab([L, a, b]: Rgb): Rgb {
	const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
	return [
		4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
		-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
		-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
	].map(linearToSrgb) as unknown as Rgb;
}

/** Substitute every `var()` in `value` from `tokens`, recursively. */
function substitute(tokens: Decls, value: string, depth = 0): string {
	assert(depth < 24, `var() cycle in ${value}`);
	return value.replace(
		/var\((--[\w-]+)(?:,\s*([^()]*))?\)/g,
		(_, name: string, fallback?: string) => {
			const next = tokens[name] ?? fallback;
			assert(next !== undefined, `${name} is not declared`);
			return substitute(tokens, next, depth + 1);
		},
	);
}

/** CSS Color 5 `color-mix()`, premultiplied, in `srgb` or `oklab`. */
function mix(space: string, a: Rgba, pa: number, b: Rgba, pb: number): Rgba {
	const total = pa + pb;
	const [wa, wb] = [pa / total, pb / total];
	const alpha = a[3] * wa + b[3] * wb;
	if (alpha === 0) return [0, 0, 0, 0];
	const enc = (
		c: Rgba,
	): Rgb => (space === "oklab" ? toOklab([c[0], c[1], c[2]]) : [c[0], c[1], c[2]]);
	const [ea, eb] = [enc(a), enc(b)];
	const mixed = [0, 1, 2].map((i) =>
		(ea[i] * a[3] * wa + eb[i] * b[3] * wb) / alpha
	) as unknown as Rgb;
	const rgb = space === "oklab" ? fromOklab(mixed) : mixed;
	return [rgb[0], rgb[1], rgb[2], Math.min(alpha, 1) * (total > 100 ? 1 : total / 100)];
}

function percent(token: string): number | null {
	const m = /^([\d.]+)%$/.exec(token.trim());
	return m ? Number(m[1]) : null;
}

/** Evaluate a colour value as `:root` resolves it in one state. */
function colorOf(tokens: Decls, value: string): Rgba {
	const v = substitute(tokens, value).trim();
	const mixed = /^color-mix\(in (srgb|oklab),(.*)\)$/s.exec(v);
	if (mixed) {
		const [first, second] = splitTop(mixed[2], ",").map((arg) => {
			const parts = splitTop(arg, " ");
			const p = parts.length > 1 ? percent(parts[parts.length - 1]) : null;
			const color = p === null ? arg : parts.slice(0, -1).join(" ");
			return { color: colorOf(tokens, color), p };
		});
		const pa = first.p ?? (second.p === null ? 50 : 100 - second.p);
		const pb = second.p ?? 100 - pa;
		return mix(mixed[1], first.color, pa, second.color, pb);
	}
	const hex = /^#([0-9a-f]{6})$/i.exec(v);
	if (hex) {
		const n = parseInt(hex[1], 16);
		return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1];
	}
	const parsed = parseCssColor(v);
	assert(parsed, `cannot evaluate colour "${value}" → "${v}"`);
	return parsed;
}

const token = (state: State, name: string): Rgba => {
	const value = TOKENS[state][name];
	assert(value !== undefined, `${name} is not declared in ${state}`);
	return colorOf(TOKENS[state], value);
};

const opaque = (c: Rgba): Rgb => [c[0], c[1], c[2]];

/** Contrast of `ink` laid over the opaque `ground`. */
function over(ink: Rgba, ground: Rgb): number {
	return contrastRatio(relativeLuminance(compositeOver(ink, ground)), relativeLuminance(ground));
}

const ratio = (a: Rgb, b: Rgb) => contrastRatio(relativeLuminance(a), relativeLuminance(b));
// #endregion

// #region The static ground (wallet-hero.css)
/** The `.wlt-hero` background the model below reproduces, layer for layer. */
const HERO_BACKGROUND =
	"radial-gradient(110% 90% at 2% 0%, var(--wlt-hero-glow) 0%, transparent 60%), " +
	"radial-gradient(120% 95% at 98% 100%, var(--wlt-hero-shade) 0%, transparent 65%), " +
	"radial-gradient(90% 70% at 45% 55%, var(--wlt-hero-bridge) 0%, transparent 65%), " +
	"linear-gradient(155deg in oklab, transparent 0%, var(--wlt-hero-deep) 75%), " +
	"var(--wlt-aurora-base)";

/** One radial glow: its ellipse (fractions of the box) and where it fades to nothing. */
interface Glow {
	hue: string;
	share: string;
	rx: number;
	ry: number;
	cx: number;
	cy: number;
	end: number;
}

/** Painted bottom to top, so the last listed in CSS comes first here. */
const GLOWS: Glow[] = [
	{
		hue: "--wlt-aurora-bridge",
		share: "--wlt-hero-bridge-mix",
		rx: 0.9,
		ry: 0.7,
		cx: 0.45,
		cy: 0.55,
		end: 0.65,
	},
	{
		hue: "--wlt-aurora-shade",
		share: "--wlt-hero-shade-mix",
		rx: 1.2,
		ry: 0.95,
		cx: 0.98,
		cy: 1,
		end: 0.65,
	},
	{
		hue: "--wlt-aurora-glow",
		share: "--wlt-hero-glow-mix",
		rx: 1.1,
		ry: 0.9,
		cx: 0.02,
		cy: 0,
		end: 0.6,
	},
];

const WASH_DEG = 155;
const WASH_END = 0.75;

/** Aurora stops written on the hero itself (a tint), keyed by their `--wlt-aurora-*` token. */
type Stops = Readonly<Record<string, Rgb>>;

/**
 * The opaque colour of the static ground at (`px`, `py`) in a `w` × `h` hero, painted from the
 * token sheet's palette or, given `stops`, from a tint's.
 */
function groundAt(state: State, w: number, h: number, px: number, py: number, stops?: Stops): Rgb {
	const tokens = TOKENS[state];
	const stop = (name: string): Rgb => stops?.[name] ?? opaque(token(state, name));
	let ground = stop("--wlt-aurora-base");
	const angle = (WASH_DEG * Math.PI) / 180;
	const [dx, dy] = [Math.sin(angle), -Math.cos(angle)];
	const line = Math.abs(w * dx) + Math.abs(h * dy);
	const along = ((px - w / 2) * dx + (py - h / 2) * dy) / line + 0.5;
	const deep = stops?.["--wlt-aurora-deep"] ?? opaque(token(state, "--wlt-hero-deep"));
	ground = compositeOver(
		[deep[0], deep[1], deep[2], Math.min(Math.max(along / WASH_END, 0), 1)],
		ground,
	);
	for (const glow of GLOWS) {
		const hue = stop(glow.hue);
		const share = percent(substitute(tokens, tokens[glow.share]));
		assert(share !== null, `${glow.share} is not a percentage`);
		const t = Math.hypot((px / w - glow.cx) / glow.rx, (py / h - glow.cy) / glow.ry);
		const alpha = t >= glow.end ? 0 : (share / 100) * (1 - t / glow.end);
		ground = compositeOver([hue[0], hue[1], hue[2], alpha], ground);
	}
	return ground;
}

const REM = 16;
const px = (state: State, name: string): number => {
	const v = substitute(TOKENS[state], TOKENS[state][name]);
	const m = /^([\d.]+)(px|rem)$/.exec(v);
	assert(m, `${name} is not a length: ${v}`);
	return Number(m[1]) * (m[2] === "rem" ? REM : 1);
};

/**
 * The heroes the wallet draws: the content column beside a lane, with it collapsed, a tablet, two
 * phones; each at its full and compact height, and the phones once more grown taller by their content.
 */
const VIEWPORTS: [width: number, height: number][] = [[1096, 900], [1376, 900], [704, 1024], [
	390,
	844,
], [360, 640]];

interface HeroBox {
	label: string;
	w: number;
	h: number;
	top: number;
	bottom: number;
}

/**
 * The hero starts below the top bar (Decision #681), so its content begins `--wlt-hero-pad-top` from
 * its own top edge; its heights are the fixed `--wlt-hero-h` and `--wlt-hero-h-compact`, and the sheet
 * covers the last `--wlt-sheet-overlap` of either.
 */
function heroBoxes(state: State): HeroBox[] {
	const top = px(state, "--wlt-hero-pad-top");
	const overlap = px(state, "--wlt-sheet-overlap");
	const full = px(state, "--wlt-hero-h");
	const compact = px(state, "--wlt-hero-h-compact");
	const boxes: HeroBox[] = [];
	for (const [w, vh] of VIEWPORTS) {
		const heights: [string, number][] = [["full", full], ["compact", compact]];
		if (w < 768) heights.push(["tall", 1.4 * full]);
		for (const [kind, h] of heights) {
			boxes.push({ label: `${w}×${vh} ${kind}`, w, h, top, bottom: h - overlap });
		}
	}
	return boxes;
}

const STEPS = 40;

/** The worst ratio any ink keeps over any glass state, anywhere in the box the hero's content can take. */
function worstOnGround(state: State, stops?: Stops): { ratio: number; where: string } {
	const inks = [token(state, "--wlt-hero-ink"), token(state, "--wlt-hero-ink-soft")];
	const veils = [null, token(state, "--wlt-glass-fill"), token(state, "--wlt-glass-fill-hover")];
	let worst = { ratio: Infinity, where: "" };
	for (const box of heroBoxes(state)) {
		for (let j = 0; j <= STEPS; j++) {
			for (let i = 0; i <= STEPS; i++) {
				const x = (box.w * i) / STEPS;
				const y = box.top + ((box.bottom - box.top) * j) / STEPS;
				const ground = groundAt(state, box.w, box.h, x, y, stops);
				for (const veil of veils) {
					const under = veil ? compositeOver(veil, ground) : ground;
					for (const ink of inks) {
						const r = over(ink, under);
						if (r < worst.ratio) {
							worst = { ratio: r, where: `${box.label} at (${x.toFixed(0)}, ${y.toFixed(0)})` };
						}
					}
				}
			}
		}
	}
	return worst;
}
// #endregion

// #region Tests
test("the hero gradient is the layer stack this file models", () => {
	const hero = blocks(stripComments(WALLET_HERO)).filter((b) => b.prelude === ".wlt-hero")
		.map((b) => declarations(b.body).background).find(Boolean);
	assertEquals(hero, HERO_BACKGROUND);
});

for (const state of STATES) {
	const floor = isHigh(state) ? 7 : 4.5;

	test(`static ground: every hero ink keeps ${floor}:1, bare and on glass — ${state}`, () => {
		const worst = worstOnGround(state);
		assert(worst.ratio >= floor, `${worst.ratio.toFixed(2)}:1 at ${worst.where}`);
	});

	/*
	 * The meter and the release pips are drawn in a board tile (`--surface-1`, wallet-board.css) and
	 * the meter's detail popover on `--surface`. Those are the fund marks' regions.
	 */
	test(`reserved funds and every fund mark keep 3:1 on their regions — ${state}`, () => {
		for (
			const mark of [
				"--wlt-fund-available",
				"--wlt-fund-earmarked",
				"--wlt-fund-escrow",
				"--wlt-fund-reserved",
			]
		) {
			for (const surface of ["--surface", "--surface-1"]) {
				const r = ratio(opaque(token(state, mark)), opaque(token(state, surface)));
				assert(r >= 3, `${mark} on ${surface}: ${r.toFixed(2)}:1`);
			}
		}
	});

	/*
	 * Each floor follows the use: the credit ink sets figures on the surfaces (text) and a glyph on its
	 * disc (non-text); the attention ink sets the overdue and disputed words, the disputed one on its
	 * tint, and the gate's pip.
	 */
	test(`credit and attention inks keep their floors on the surfaces and their own tint — ${state}`, () => {
		const pairs: [ink: string, ground: string, floor: number][] = [
			["--wlt-credit-ink", "--surface", 4.5],
			["--wlt-credit-ink", "--surface-1", 4.5],
			["--wlt-credit-ink", "--wlt-credit-fill", 3],
			["--wlt-attention-ink", "--surface", 4.5],
			["--wlt-attention-ink", "--surface-1", 4.5],
			["--wlt-attention-ink", "--wlt-attention-fill", 4.5],
		];
		for (const [ink, ground, min] of pairs) {
			const fill = token(state, ground);
			assertEquals(fill[3], 1, `${ground} is not opaque`);
			const r = ratio(opaque(token(state, ink)), opaque(fill));
			assert(r >= min, `${ink} on ${ground}: ${r.toFixed(2)}:1, under ${min}:1`);
		}
	});
}

/** Pictures at the edges of what a tint can be given: no hue, neon, near-black, a brand red. */
const TINT_SOURCES: Record<string, Rgb> = {
	black: [0, 0, 0],
	white: [1, 1, 1],
	neonYellow: [1, 1, 0],
	neonCyan: [0, 1, 1],
	nearBlackNavy: [0.02, 0.02, 0.08],
	brandRed: [0.86, 0.15, 0.2],
};

function tintStops(source: Rgb): Stops {
	const palette = heroPaletteFrom(source);
	return Object.fromEntries(
		(Object.keys(palette) as (keyof typeof palette)[]).map((role) => {
			const n = parseInt(palette[role].slice(1), 16);
			return [AURORA_PALETTE_TOKENS[role], [
				((n >> 16) & 255) / 255,
				((n >> 8) & 255) / 255,
				(n & 255) / 255,
			]];
		}),
	);
}

for (const state of STATES) {
	const floor = isHigh(state) ? 7 : 4.5;
	test(`a tinted hero's static ground keeps every hero ink at ${floor}:1 — ${state}`, () => {
		for (const [name, source] of Object.entries(TINT_SOURCES)) {
			const worst = worstOnGround(state, tintStops(source));
			assert(worst.ratio >= floor, `${name}: ${worst.ratio.toFixed(2)}:1 at ${worst.where}`);
		}
	});
}

test("HERO_INKS are the token sheet's default inks", () => {
	const pairs: [keyof typeof HERO_INKS, string][] = [
		["ink", "--wlt-hero-ink"],
		["softInk", "--wlt-hero-ink-soft"],
		["glassFill", "--wlt-glass-fill"],
		["glassHover", "--wlt-glass-fill-hover"],
	];
	for (const state of ["light", "dark"] as const) {
		for (const [key, name] of pairs) {
			const expected = HERO_INKS[key];
			assert(expected, `HERO_INKS.${key} is null`);
			const actual = token(state, name);
			assert(
				actual.every((c, i) => Math.abs(c - expected[i]) < 1e-6),
				`${name} in ${state} is ${actual.join(" ")}, HERO_INKS.${key} is ${expected.join(" ")}`,
			);
		}
	}
});

test("light and dark keep the reserved violet itself for reserved funds (ruling E3 FA (l))", () => {
	for (const state of ["light", "dark"] as const) {
		assertEquals(token(state, "--wlt-fund-reserved"), token(state, "--wlt-fund-reserved-hue"));
	}
});

test("the hero ground carries no violet or indigo: every aurora stop sits in the teal-to-neutral band", () => {
	const stops = [
		"--wlt-aurora-glow",
		"--wlt-aurora-bridge",
		"--wlt-aurora-shade",
		"--wlt-aurora-deep",
		"--wlt-aurora-base",
	];
	for (const state of STATES) {
		for (const name of stops) {
			const [r, g, b] = opaque(token(state, name));
			// A violet or indigo has blue AND red above green; teal and charcoal never do.
			assert(!(b > g + 0.02 && r > g + 0.02), `${name} in ${state} reads violet (${r} ${g} ${b})`);
		}
	}
});

test("high contrast: every hero ink and glass is opaque, and the rim is a 3:1 boundary", () => {
	for (const state of ["light HC", "dark HC"] as const) {
		for (
			const name of [
				"--wlt-hero-ink-soft",
				"--wlt-glass-fill",
				"--wlt-glass-fill-hover",
				"--wlt-glass-edge",
			]
		) {
			assertEquals(token(state, name)[3], 1, `${name} is translucent in ${state}`);
		}
		const edge = opaque(token(state, "--wlt-glass-edge"));
		for (const fill of ["--wlt-glass-fill", "--wlt-glass-fill-hover"]) {
			const r = ratio(edge, opaque(token(state, fill)));
			assert(r >= 3, `rim on ${fill}: ${r.toFixed(2)}:1`);
		}
		for (const box of heroBoxes(state)) {
			for (
				const [x, y] of [[0, box.top], [box.w, box.top], [box.w / 2, (box.top + box.bottom) / 2]]
			) {
				const r = ratio(edge, groundAt(state, box.w, box.h, x, y));
				assert(r >= 3, `rim on the ground, ${box.label} at (${x}, ${y}): ${r.toFixed(2)}:1`);
			}
		}
	}
});

test("the OS high-contrast channel declares exactly the in-app overlay", () => {
	assertEquals(nestedRule(WALLET_TOKENS, OS_HIGH, OS_HIGH_ROOT), rule(WALLET_TOKENS, HIGH));
});

test("with no blur, every glass control is opaque and keeps the hero's inks at 4.5:1", () => {
	const fallback = nestedRule(WALLET_TOKENS, NO_BLUR, ":root");
	assertEquals(fallback["--wlt-glass-fill"], "var(--wlt-glass-solid)");
	assertEquals(fallback["--wlt-glass-fill-hover"], "var(--wlt-glass-solid-hover)");
	assertEquals(
		nestedRule(WALLET_TOKENS, "@media (prefers-reduced-transparency: reduce)", ":root"),
		fallback,
	);
	for (const state of ["light", "dark"] as const) {
		for (const name of ["--wlt-glass-solid", "--wlt-glass-solid-hover"]) {
			const fill = token(state, name);
			assertEquals(fill[3], 1, `${name} is translucent`);
			for (const ink of ["--wlt-hero-ink", "--wlt-hero-ink-soft"]) {
				const r = over(token(state, ink), opaque(fill));
				assert(r >= 4.5, `${ink} on ${name}: ${r.toFixed(2)}:1`);
			}
		}
	}
});
// #endregion

// #region The sheets' gates
const SHEETS_DIR = new URL("../styles/", import.meta.url);
const SHEETS: Record<string, string> = Object.fromEntries(
	[...readdirSync(SHEETS_DIR, { withFileTypes: true })]
		.filter((e) => e.isFile() && e.name.endsWith(".css"))
		.map((e) => [e.name, stripComments(readFileSync(new URL(e.name, SHEETS_DIR), "utf8"))]),
);

/** One style rule: its sheet, the innermost at-rule around it, its selectors and declarations. */
interface StyleRule {
	sheet: string;
	context: string;
	selectors: string[];
	decls: Decls;
}

function styleRules(sheet: string, css: string, context = ""): StyleRule[] {
	return blocks(css).flatMap((b) =>
		b.prelude.startsWith("@") ? styleRules(sheet, b.body, b.prelude) : [{
			sheet,
			context,
			selectors: splitTop(b.prelude, ","),
			decls: declarations(b.body),
		}]
	);
}

const RULES = Object.entries(SHEETS).flatMap(([name, css]) => styleRules(name, css));

/**
 * The declarations licensed to mix toward `transparent` (DESIGN_SYSTEM's Wallet exception): the
 * hero's three glows, the hero glass's soft ink, fills, rims and bubble, the shadows, and the ledger
 * link's underline veil. Every other tint is an opaque mix or a §B.4.2 `*-tint` token.
 */
const LICENSED_TRANSPARENT = new Set([
	"wallet-hero.css --wlt-hero-glow",
	"wallet-hero.css --wlt-hero-bridge",
	"wallet-hero.css --wlt-hero-shade",
	"wallet-tokens.css --wlt-hero-ink-soft",
	"wallet-tokens.css --wlt-glass-fill",
	"wallet-tokens.css --wlt-glass-fill-hover",
	"wallet-tokens.css --wlt-glass-edge",
	"wallet-tokens.css --wlt-glass-edge-hover",
	"wallet-tokens.css --wlt-glass-bubble",
	"wallet-tokens.css --wlt-pill-lift",
	"wallet-tokens.css --wlt-sheet-shadow",
	"wallet-ledger.css text-decoration-color",
]);

test("a `transparent` mix operand appears only in the licensed glass, glow, shadow and veil declarations (FA D8)", () => {
	const operand = /\btransparent\s*\)|color-mix\(\s*in [\w-]+\s*,\s*transparent\b/;
	for (const r of RULES) {
		for (const [prop, value] of Object.entries(r.decls)) {
			if (!operand.test(value)) continue;
			const where = `${r.sheet} ${prop}`;
			assert(
				LICENSED_TRANSPARENT.has(where),
				`${where} (${r.selectors.join(", ")}) mixes toward transparent`,
			);
		}
	}
});

/** The subject of a selector: what follows its last top-level combinator. */
function subjectOf(selector: string): string {
	let depth = 0;
	let from = 0;
	for (let i = 0; i < selector.length; i++) {
		const ch = selector[i];
		if (ch === "(" || ch === "[") depth += 1;
		else if (ch === ")" || ch === "]") depth -= 1;
		else if (depth === 0 && /[\s>+~]/.test(ch)) from = i + 1;
	}
	return selector.slice(from);
}

/**
 * What may take `opacity`: the marks (a ledger line's category disc, the meter's segments, the bars and
 * the release pips), the hero's drawn layers (the live canvas's fade-in, the weave), and the hero's
 * swipe slide, which fades only while a finger carries it off (`--wlt-swipe-p`), never at rest.
 */
const DIMMABLE = new Set([
	"wlt-lrow__mark",
	"wlt-alloc__seg",
	"wlt-bars__fill",
	"wlt-rel__pip",
	"wlt-rel__mark",
	"wlt-hero__canvas",
	"wlt-hero__weave",
	"wlt-hero__slide",
]);

test("only marks and the hero's drawn layers take opacity, so no text dims (FA D9)", () => {
	for (const r of RULES) {
		if (!("opacity" in r.decls)) continue;
		for (const selector of r.selectors) {
			const classes = [...subjectOf(selector).matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
			assert(
				classes.length > 0 && classes.every((c) => DIMMABLE.has(c)),
				`${r.sheet}: ${selector} sets opacity on ${classes.join(", ") || "an unclassed subject"}`,
			);
		}
	}
});

test("every reduced-motion rule has its data-motion twin, rule for rule (FA D11)", () => {
	const reduced = ':root[data-motion="reduced"]';
	for (const sheet of Object.keys(SHEETS)) {
		const rules = RULES.filter((r) => r.sheet === sheet);
		const twins = new Map<string, Decls>();
		for (const r of rules) {
			for (const s of r.selectors) {
				if (s.startsWith(`${reduced} `)) twins.set(s.slice(reduced.length + 1), r.decls);
			}
		}
		for (const r of rules.filter((r) => r.context === "@media (prefers-reduced-motion: reduce)")) {
			for (const s of r.selectors) {
				assertEquals(twins.get(s), r.decls, `${sheet}: ${s} has no identical twin`);
			}
		}
	}
});
// #endregion
