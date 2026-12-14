/**
 * css-gate.testing — the stylesheet merge gates (root CLAUDE.md §3), shared by every feature that holds
 * its sheets to them as a test (`features/workspaces/styles/styles.gate.test.ts`,
 * `features/auth/styles/styles.gate.test.ts`).
 *
 * The repo has no CSS lint hook (`deno.json` runs `deno lint` over TypeScript only), so a feature reads
 * its own sheets with {@link readSheets} and registers the common gates with
 * {@link registerCommonGates}; anything surface-specific (a sanctioned exception, a dead-rule list, a
 * stagger ladder) stays in the feature's own test, built from the helpers below.
 *
 * The design-token gate (`utils/design-tokens.gate.test.ts`, Decision #341 ruling E3 Q6) is the one
 * gate that reads the WHOLE tree rather than one feature: {@link readTreeSheets} walks every sheet of
 * `packages/ui` and `apps/web`, and its rules hold each count to `design-tokens.baseline.json` through
 * {@link ratchet}.
 *
 * Comments are blanked before matching (line breaks kept, so offsets still map to source lines): the
 * sheets explain their own history in prose — "never `opacity`", "the 767px step" — and prose must not
 * trip a gate. `url()` arguments are blanked for the colour, pixel and duration gates for the same
 * reason: a resource path is a name, not a value.
 */
import { assert } from "@std/assert";
import { test } from "@projective/testing";
import { readdirSync, readFileSync } from "node:fs";

// #region Sources
/** One stylesheet, read for gating. */
export interface Sheet {
	name: string;
	/** The sheet with every comment blanked to spaces, line breaks preserved. */
	css: string;
}

/** Blank every character of `text[start, end)` except line breaks, so offsets keep their line. */
export function blankRange(text: string, start: number, end: number): string {
	return text.slice(0, start) + text.slice(start, end).replace(/[^\n]/g, " ") + text.slice(end);
}

/** `src` with every comment blanked to spaces, line breaks preserved. */
export function stripComments(src: string): string {
	return src.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "));
}

/** Every `.css` file directly in `dir`, sorted by name, comments blanked and line endings normalised. */
export function readSheets(dir: URL): Sheet[] {
	return [...readdirSync(dir, { withFileTypes: true })]
		.filter((entry) => entry.isFile() && entry.name.endsWith(".css"))
		.map((entry) => entry.name)
		.sort()
		.map((name) => ({
			name,
			css: stripComments(readFileSync(new URL(name, dir), "utf8").replace(/\r\n?/g, "\n")),
		}));
}

/** Every `.tsx` under `dir`, named by its path below `/features/`, for gates that reach past the sheets. */
export function readFeatureTsx(
	dir: URL,
	out: { name: string; src: string }[] = [],
): { name: string; src: string }[] {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.isDirectory()) readFeatureTsx(new URL(`${entry.name}/`, dir), out);
		else if (entry.name.endsWith(".tsx")) {
			const url = new URL(entry.name, dir);
			out.push({ name: url.pathname.split("/features/")[1], src: readFileSync(url, "utf8") });
		}
	}
	return out;
}
// #endregion

// #region Helpers
/** The 1-based line of `index` in `text`. */
export function lineOf(text: string, index: number): number {
	return text.slice(0, index).split("\n").length;
}

/** Index of the `)` closing the `(` at `open`, or -1. */
export function closeParen(text: string, open: number): number {
	let depth = 0;
	for (let i = open; i < text.length; i++) {
		if (text[i] === "(") depth++;
		else if (text[i] === ")" && --depth === 0) return i;
	}
	return -1;
}

/** Index of the `}` closing the `{` at `open`, or -1. */
export function closeBrace(text: string, open: number): number {
	let depth = 0;
	for (let i = open; i < text.length; i++) {
		if (text[i] === "{") depth++;
		else if (text[i] === "}" && --depth === 0) return i;
	}
	return -1;
}

/** The text with the ARGUMENTS of every `fn(` call blanked, so a gate can ask "outside var()". */
export function blankCalls(text: string, fn: string): string {
	let out = text;
	const pattern = new RegExp(`\\b${fn}\\(`, "g");
	for (const match of text.matchAll(pattern)) {
		const open = match.index! + fn.length;
		const close = closeParen(text, open);
		if (close > open) out = blankRange(out, open + 1, close);
	}
	return out;
}

/** [start, end) ranges of every `@<at-rule>` block whose prelude matches `prelude`. */
export function blocks(text: string, prelude: RegExp): [number, number][] {
	const ranges: [number, number][] = [];
	for (const match of text.matchAll(prelude)) {
		const open = text.indexOf("{", match.index!);
		const close = closeBrace(text, open);
		if (open >= 0 && close > open) ranges.push([open, close]);
	}
	return ranges;
}

/** True when `index` falls inside any of `ranges`. */
export function within(ranges: [number, number][], index: number): boolean {
	return ranges.some(([open, close]) => index > open && index < close);
}

/** The declaration block of the rule enclosing `index`. */
export function ruleBody(text: string, index: number): string {
	const open = text.lastIndexOf("{", index);
	const close = text.indexOf("}", index);
	return text.slice(open + 1, close < 0 ? text.length : close);
}

/** The selector list of the rule whose declaration block encloses `index`, whitespace collapsed. */
export function ruleSelector(text: string, index: number): string {
	const open = text.lastIndexOf("{", index);
	const start = Math.max(
		text.lastIndexOf("}", open),
		text.lastIndexOf("{", open - 1),
		text.lastIndexOf(";", open),
	) + 1;
	return text.slice(start, open).replace(/\s+/g, " ").trim();
}

/** `source` with every regex metacharacter escaped, for building a pattern from a selector. */
export function escapeRegExp(source: string): string {
	return source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The declaration block of the `:root[data-motion="reduced"] <selector>` twin, or `null` when the sheet
 * has none. `flat` is the sheet with whitespace collapsed. The selector must END where the twin's
 * selector does (at a `,` or the `{`), so `.x` is not satisfied by a twin for `.x-glyph` or `.x::after`.
 */
export function reducedTwin(flat: string, selector: string): string | null {
	const twin = new RegExp(
		`:root\\[data-motion="reduced"\\] ${escapeRegExp(selector)}(?=\\s*[,{])`,
	).exec(flat);
	if (!twin) return null;
	const open = flat.indexOf("{", twin.index);
	const close = flat.indexOf("}", open);
	return flat.slice(open + 1, close < 0 ? flat.length : close);
}

/** A selector list split on its top-level commas (a comma inside `:is(…)` does not split it). */
export function splitSelectorList(list: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < list.length; i++) {
		if (list[i] === "(") depth++;
		else if (list[i] === ")") depth--;
		else if (list[i] === "," && depth === 0) {
			parts.push(list.slice(start, i));
			start = i + 1;
		}
	}
	parts.push(list.slice(start));
	return parts.map((part) => part.replace(/\s+/g, " ").trim()).filter(Boolean);
}

/** Every selector of every rule directly inside the at-rule block `[open, close)`. */
export function blockSelectors(text: string, open: number, close: number): {
	selector: string;
	body: string;
}[] {
	const out: { selector: string; body: string }[] = [];
	for (const rule of text.slice(open + 1, close).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
		for (const selector of splitSelectorList(rule[1])) out.push({ selector, body: rule[2] });
	}
	return out;
}

/** The single declaration (`prop: value`) that `index` falls inside. */
export function declarationAt(text: string, index: number): string {
	const start = Math.max(
		text.lastIndexOf(";", index),
		text.lastIndexOf("{", index),
		text.lastIndexOf("}", index),
	) + 1;
	const end = text.indexOf(";", index);
	return text.slice(start, end < 0 ? text.length : end).trim();
}

/** A match filter: keep the match at `index` of `sheet`? */
export type Keep = (sheet: Sheet, index: number, match: RegExpMatchArray) => boolean;

/** `file:line  snippet` for every match of `pattern` in `sheets` the `keep` predicate accepts. */
export type Offences = (
	pattern: RegExp,
	keep?: Keep,
	view?: (sheet: Sheet) => string,
) => string[];

/** An {@link Offences} finder over `sheets`. */
export function offencesIn(sheets: Sheet[]): Offences {
	return (pattern, keep = () => true, view = (sheet) => sheet.css) => {
		const found: string[] = [];
		for (const sheet of sheets) {
			const text = view(sheet);
			const global = new RegExp(
				pattern.source,
				pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`,
			);
			for (const match of text.matchAll(global)) {
				if (!keep(sheet, match.index!, match)) continue;
				const line = lineOf(text, match.index!);
				found.push(`${sheet.name}:${line}  ${sheet.css.split("\n")[line - 1].trim()}`);
			}
		}
		return found;
	};
}

/**
 * The sheet with every `url()` argument blanked: a path such as `/icons/24px/mark.svg` or a fragment
 * such as `#fade` is a resource name, not a pixel or a colour.
 */
export function withoutUrls(sheet: Sheet): string {
	return blankCalls(sheet.css, "url");
}

/** Fail with `gate` and every offence, one per line, unless there are none. */
export function assertNone(found: string[], gate: string): void {
	assert(found.length === 0, `${gate}\n  ${found.join("\n  ")}`);
}
// #endregion

// #region The common gates
/** What a surface tells {@link registerCommonGates}. */
export interface CommonGateOptions {
	/** The test-name prefix, e.g. `"workspace styles"`. */
	label: string;
	sheets: Sheet[];
	/** True for a `px` match a sanctioned exception owns (both `px` gates skip it). */
	pxException?: (sheet: Sheet, index: number) => boolean;
	/** The fix the `px` breakpoint gate names. */
	pxBreakpointFix?: string;
	/** The fix the `px` literal gate names. */
	pxLiteralFix?: string;
}

/**
 * Register the gates every policed surface shares: no translucent `color-mix`, no literal weight, no
 * `--fw-bold`, no literal duration, no hex or `rgb()`, no glass, no `px` breakpoint, no `outline: none`
 * without a ring, `px` only in token declarations, both reduced-motion channels, and an in-app stop for
 * every opt-in animation.
 */
export function registerCommonGates(options: CommonGateOptions): void {
	const { label, sheets } = options;
	const offences = offencesIn(sheets);
	const pxException = options.pxException ?? (() => false);

	test(`${label}: no color-mix() against transparent`, () => {
		// The acceptance pattern verbatim, plus a paren-balanced read: `[^)]*` stops at the first `)`
		// inside a nested `var()`, so on its own it misses `color-mix(in srgb, var(--x) 8%, transparent)`.
		const literal = offences(/color-mix\([^)]*transparent/);
		const balanced = offences(/color-mix\(/, (sheet, index) => {
			const open = index + "color-mix".length;
			return /\btransparent\b/.test(sheet.css.slice(open, closeParen(sheet.css, open)));
		});
		assertNone([...new Set([...literal, ...balanced])], "translucent color-mix() (§B.4.2):");
	});

	test(`${label}: no literal font-weight`, () => {
		// The longhand, and a weight inside the `font` shorthand (`font: 600 1rem/1.2 …`).
		assertNone(
			[
				...offences(/font-weight:\s*([0-9]|bold|bolder|lighter)/),
				...offences(
					/(?<=^|[;{\s])font\s*:[^;{}]*?(?<=[\s:])([1-9]00|bold|bolder|lighter)(?=[\s;}]|$)/,
				),
			],
			"literal font-weight — use var(--fw-*) (§A.4):",
		);
	});

	test(`${label}: no heading heavier than --fw-semibold`, () => {
		assertNone(offences(/var\(--fw-bold\)/), "--fw-bold on this surface (§A.4):");
	});

	test(`${label}: no literal duration outside var()`, () => {
		assertNone(
			offences(
				/\b\d+ms\b|\b\d+(\.\d+)?s\b/,
				undefined,
				(sheet) => blankCalls(withoutUrls(sheet), "var"),
			),
			"literal duration — use var(--dur-*):",
		);
	});

	test(`${label}: no hex colour`, () => {
		assertNone(
			offences(/#[0-9a-f]{3,8}\b/i, undefined, withoutUrls),
			"hex colour — use a theme token:",
		);
	});

	test(`${label}: no rgb()/rgba()`, () => {
		assertNone(offences(/rgba?\(/), "rgb()/rgba() — use a theme token:");
	});

	test(`${label}: no backdrop-filter`, () => {
		assertNone(offences(/backdrop-filter/), "backdrop-filter on this surface (§B.4.3):");
	});

	test(`${label}: no px breakpoint`, () => {
		assertNone(
			offences(/@media[^{]*\d+px/, (sheet, index) => !pxException(sheet, index)),
			`px in @media — ${options.pxBreakpointFix ?? "spell the breakpoint in rem"}:`,
		);
	});

	test(`${label}: no outline: none without a ring in the same rule`, () => {
		// `outline: 0` and a zero `outline-width` hide the outline exactly as `none` does. The ring must
		// be a real `box-shadow` declaration, not a custom property whose name happens to end in one.
		assertNone(
			offences(
				/(?<=^|[;{\s])outline(-style|-width)?\s*:\s*(none|0(\.0+)?[a-z]*)\s*(!important\s*)?(?=[;}]|$)/,
				(sheet, index) =>
					!/(^|[;{\s])box-shadow\s*:[^;]*var\(--(focus-ring|fld-focus)/.test(
						ruleBody(sheet.css, index),
					),
			),
			"outline: none with no box-shadow ring beside it:",
		);
	});

	test(`${label}: px literals live only in token declarations`, () => {
		assertNone(
			offences(
				/(\d*\.?\d+)px\b/,
				(sheet, index, match) =>
					Number(match[1]) !== 0 && !declarationAt(sheet.css, index).startsWith("--") &&
					!pxException(sheet, index),
				withoutUrls,
			),
			`px literal in a rule — ${options.pxLiteralFix ?? "read a token (--space-*, --icon-*)"}:`,
		);
	});

	test(`${label}: every reduced-motion rule has both channels`, () => {
		const missing: string[] = [];
		for (const sheet of sheets) {
			const flat = sheet.css.replace(/\s+/g, " ");
			// Any prelude that asks for reduced motion — `screen and (…)`, the boolean form — not one
			// spelling.
			const reduce = /@media[^{]*\(\s*prefers-reduced-motion(\s*:\s*reduce)?\s*\)[^{]*\{/g;
			for (const [open, close] of blocks(sheet.css, reduce)) {
				for (const { selector } of blockSelectors(sheet.css, open, close)) {
					if (reducedTwin(flat, selector) === null) {
						missing.push(`${sheet.name}:${lineOf(sheet.css, open)}  ${selector}`);
					}
				}
			}
		}
		assertNone(missing, 'prefers-reduced-motion rule with no :root[data-motion="reduced"] twin:');
	});

	test(`${label}: an opt-in animation stops under the in-app reduced-motion switch`, () => {
		// A `no-preference` block runs its animation for everyone whose OS has not asked for reduced
		// motion — including a reader who switched motion off in the app. Each animated selector must be
		// scoped out of `:root[data-motion="reduced"]` or reset there.
		const unguarded: string[] = [];
		for (const sheet of sheets) {
			const flat = sheet.css.replace(/\s+/g, " ");
			const opted = /@media[^{]*\(\s*prefers-reduced-motion\s*:\s*no-preference\s*\)[^{]*\{/g;
			for (const [open, close] of blocks(sheet.css, opted)) {
				for (const { selector, body } of blockSelectors(sheet.css, open, close)) {
					if (!/(^|[;{\s])animation(-name)?\s*:/.test(body)) continue;
					if (selector.startsWith(':root:not([data-motion="reduced"])')) continue;
					const twin = reducedTwin(flat, selector);
					if (twin === null || !/(^|[;\s])animation(-name)?\s*:\s*none\b/.test(twin)) {
						unguarded.push(`${sheet.name}:${lineOf(sheet.css, open)}  ${selector}`);
					}
				}
			}
		}
		assertNone(
			unguarded,
			'no-preference animation with no :root[data-motion="reduced"] { animation: none } twin:',
		);
	});
}
// #endregion

// #region The design-token gate
/**
 * The repo-wide token gate (`design-tokens.gate.test.ts`, Decision #341 ruling E3 Q6): every sheet
 * under `packages/ui` and `apps/web`, held to five rules that each report `file:line`.
 *
 *   (a) every `var(--x)` without a fallback resolves to a declaration: a `--x:` in any sheet, a key
 *       of the theme engine's scheme, or a property a TS source sets (`setProperty("--x")`, a
 *       `styleVars` key, an inline `--x:` style string);
 *   (b) no literal `border-radius`, `transition` / `animation` time, or `box-shadow` length or colour
 *       (a zero and `none` are not literals; a custom-property declaration is a token, not a use);
 *   (c) a `*card*` block (a BEM block whose name contains "card") sets its padding, its corner and
 *       its proportion only through the `--card-*` rhythm tokens (§B.9.6);
 *   (d) no `--primary` / `--accent` wash (`color-mix(…, transparent)`) on a state selector (§B.4.2);
 *   (e) no translucent `background` (`color-mix(…, transparent)`) on a resting selector (§B.4.2).
 */

/** Directories the repo-wide walk never enters: build output, caches and dependencies. */
export const SKIPPED_DIRS: ReadonlySet<string> = new Set([
	"_fresh",
	"node_modules",
	"dist",
	".vite",
	"coverage",
]);

/** Every file under `root/dir` whose name matches `name`, as a `/`-separated path from `root`, sorted. */
export function walkFiles(root: URL, dir: string, name: RegExp): string[] {
	const out: string[] = [];
	const visit = (rel: string) => {
		for (const entry of readdirSync(new URL(`${rel}/`, root), { withFileTypes: true })) {
			if (SKIPPED_DIRS.has(entry.name)) continue;
			const path = `${rel}/${entry.name}`;
			if (entry.isDirectory()) visit(path);
			else if (entry.isFile() && name.test(entry.name)) out.push(path);
		}
	};
	visit(dir);
	return out.sort();
}

/** Every `.css` under each of `dirs`, named by its path from `root`, comments blanked, LF endings. */
export function readTreeSheets(root: URL, dirs: string[]): Sheet[] {
	return dirs.flatMap((dir) => walkFiles(root, dir, /\.css$/)).map((name) => ({
		name,
		css: stripComments(readFileSync(new URL(name, root), "utf8").replace(/\r\n?/g, "\n")),
	}));
}

/** A line lookup for `text`: the 1-based line of an offset, by binary search over the line starts. */
export function lineLookup(text: string): (index: number) => number {
	const starts = [0];
	for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
	return (index) => {
		let lo = 0;
		let hi = starts.length - 1;
		while (lo < hi) {
			const mid = (lo + hi + 1) >> 1;
			if (starts[mid] <= index) lo = mid;
			else hi = mid - 1;
		}
		return lo + 1;
	};
}

/** One declaration of an innermost style rule. */
export interface Declaration {
	/** The sheet's name (its path from the repo root in the tree gate). */
	sheet: string;
	line: number;
	/** The property, lower-cased; a custom property keeps its `--` prefix. */
	property: string;
	value: string;
	/** The rule's selector list, whitespace collapsed. */
	selector: string;
}

/**
 * Every declaration of every innermost rule. An at-rule prelude is never read as a selector, and an
 * at-rule with a body of declarations (`@font-face`, `@property`) is skipped.
 */
export function declarationsOf(sheets: Sheet[]): Declaration[] {
	const out: Declaration[] = [];
	for (const sheet of sheets) {
		const lineAt = lineLookup(sheet.css);
		for (const rule of sheet.css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
			const prelude = rule[1];
			const selector = prelude.slice(prelude.lastIndexOf(";") + 1).replace(/\s+/g, " ").trim();
			if (!selector || selector.startsWith("@")) continue;
			const bodyStart = rule.index! + prelude.length + 1;
			for (const decl of rule[2].matchAll(/([-\w]+)\s*:\s*([^;]*)/g)) {
				out.push({
					sheet: sheet.name,
					line: lineAt(bodyStart + decl.index!),
					property: decl[1].toLowerCase(),
					value: decl[2].replace(/\s+/g, " ").trim(),
					selector,
				});
			}
		}
	}
	return out;
}

/** `file:line  <selector> { <property>: <value> }`, clipped, for an offence list. */
export function describe(decl: Declaration): string {
	const text = `${decl.selector} { ${decl.property}: ${decl.value} }`;
	return `${decl.sheet}:${decl.line}  ${text.length > 160 ? `${text.slice(0, 157)}...` : text}`;
}

/** The selector-list markers of an interaction or selection state. */
export const STATE_SELECTOR =
	/:(hover|active|checked|focus|focus-visible|focus-within)\b|\[aria-(selected|current|pressed|checked|expanded)\b|\[data-(active|selected|current|on|state)\b|\.is-(active|selected|current|checked|open)\b|--(active|selected|current|checked)\b/;
// #endregion

// #region Rule (a): undefined custom properties
/**
 * The custom properties something declares: a `--x:` or `@property --x` in a sheet, a key of the
 * theme engine's scheme, and in TS a whole `"--x"` string (a `setProperty` argument, a `styleVars`
 * key, a constant) or a `--x:` inside an inline style string.
 */
export function declaredProperties(
	sheets: Sheet[],
	sources: string[],
	scheme: Iterable<string>,
): Set<string> {
	const out = new Set(scheme);
	for (const sheet of sheets) {
		for (const m of sheet.css.matchAll(/(?<![\w-])(--[\w-]+)\s*:/g)) out.add(m[1]);
		for (const m of sheet.css.matchAll(/@property\s+(--[\w-]+)/g)) out.add(m[1]);
	}
	for (const src of sources) {
		for (const m of src.matchAll(/(?<![\w-])(--[\w-]+)\s*:/g)) out.add(m[1]);
		for (const m of src.matchAll(/["'`](--[\w-]+)["'`]/g)) out.add(m[1]);
	}
	return out;
}

/**
 * Rule (a): every `var(--x)` with no fallback whose name nothing declares. A `var()` WITH a fallback
 * resolves to that fallback — a hook a consumer may set — so only the fallback's own `var()` is held.
 */
export function undefinedProperties(sheets: Sheet[], declared: ReadonlySet<string>): string[] {
	const found: string[] = [];
	for (const sheet of sheets) {
		const lineAt = lineLookup(sheet.css);
		for (const m of sheet.css.matchAll(/var\(\s*(--[\w-]+)\s*([,)])/g)) {
			if (m[2] === "," || declared.has(m[1])) continue;
			found.push(`${sheet.name}:${lineAt(m.index!)}  ${m[1]}`);
		}
	}
	return found;
}
// #endregion

// #region Rule (b): literal radius, time and shadow
const LENGTH =
	/(?<![\w.#-])(\d*\.?\d+)(px|r?em|ex|ch|vw|vh|vi|vb|vmin|vmax|[sdl]v[hwib]|cq[iwhb]|cqmin|cqmax|pt|pc|cm|mm|in|q)(?![\w%-])/gi;
const PERCENT = /(?<![\w.#-])(\d*\.?\d+)%/g;
const TIME = /(?<![\w.#-])(\d*\.?\d+)(ms|s)(?![\w-])/gi;
const COLOUR_LITERAL =
	/#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(|(?<![\w-])(black|white)(?![\w-])/i;

/** True when `pattern` finds a non-zero figure in `value`. */
function nonZero(value: string, pattern: RegExp): boolean {
	return [...value.matchAll(new RegExp(pattern.source, pattern.flags))].some((m) =>
		Number(m[1]) !== 0
	);
}

/** A value with every `var()` and `url()` argument blanked, so a token name or a path never reads as a figure. */
function outsideTokens(value: string): string {
	return blankCalls(blankCalls(value, "url"), "var");
}

/** What rule (b) looks for. */
export type LiteralKind = "radius" | "time" | "shadow";

/** The properties each rule (b) kind polices. */
const LITERAL_PROPERTY: Record<LiteralKind, RegExp> = {
	radius: /^border(-[a-z]+)*-radius$/,
	time: /^(transition|animation)(-duration|-delay)?$/,
	shadow: /^box-shadow$/,
};

/** Is `value` (outside its tokens) a literal of `kind`? */
function isLiteral(kind: LiteralKind, value: string): boolean {
	const bare = outsideTokens(value);
	if (kind === "radius") return nonZero(bare, LENGTH) || nonZero(bare, PERCENT);
	if (kind === "time") return nonZero(bare, TIME);
	return nonZero(bare, LENGTH) || COLOUR_LITERAL.test(bare);
}

/** Rule (b): every declaration of `kind`'s properties that spells a literal instead of a token. */
export function literalDeclarations(decls: Declaration[], kind: LiteralKind): string[] {
	return decls
		.filter((d) => LITERAL_PROPERTY[kind].test(d.property) && isLiteral(kind, d.value))
		.map(describe);
}
// #endregion

// #region Rule (c): card geometry
/** The properties that make up a card's geometry (§B.9.6). */
const CARD_GEOMETRY = /^(padding(-[a-z]+)*|border(-[a-z]+)*-radius|aspect-ratio)$/;
/** A card's media slot, whose proportion is the card's (`--card-media-ratio*`). */
const CARD_MEDIA =
	/^(media|banner|frame|cover|thumb|thumbnail|image|img|figure|preview|hero|poster|visual)$/;
const KEYWORD = /^(0+(\.0+)?[a-z%]*|none|auto|inherit|initial|unset|revert)$/i;

/** A class name's BEM parts. */
export function bemParts(cls: string): { block: string; element?: string; modifier?: string } {
	const [head, ...modifiers] = cls.split("--");
	const [block, element] = head.split("__");
	return { block, element, modifier: modifiers.join("--") || undefined };
}

/**
 * The classes of a selector's subject — the last compound, with every parenthesised argument and
 * attribute test removed. A selector whose subject is a pseudo-element has none: the card's own box
 * is not what it styles.
 */
export function subjectClasses(selector: string): string[] {
	let s = selector;
	for (let prev = ""; prev !== s;) {
		prev = s;
		s = s.replace(/\([^()]*\)/g, "");
	}
	s = s.replace(/\[[^\]]*\]/g, "");
	const subject = s.trim().split(/\s*[\s>+~]\s*/).pop() ?? "";
	if (subject.includes("::")) return [];
	return [...subject.matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
}

/** Every custom property's declared values, for following an alias to what it reads. */
export function customPropertyValues(decls: Declaration[]): Map<string, string[]> {
	const out = new Map<string, string[]>();
	for (const d of decls) {
		if (!d.property.startsWith("--")) continue;
		out.set(d.property, [...(out.get(d.property) ?? []), d.value]);
	}
	return out;
}

/**
 * True when `value` reads nothing but `--card-*` tokens and keywords. A family alias counts when
 * every value it is ever declared with does (`--ex-card-r: var(--card-radius-media)`).
 */
export function readsOnlyCardTokens(
	value: string,
	values: Map<string, string[]>,
	seen: ReadonlySet<string> = new Set(),
): boolean {
	const v = value.replace(/!important/gi, " ");
	for (const m of v.matchAll(/var\(\s*(--[\w-]+)/g)) {
		const name = m[1];
		if (name.startsWith("--card-")) continue;
		const declared = values.get(name);
		if (!declared || seen.has(name)) return false;
		const next = new Set([...seen, name]);
		if (!declared.every((d) => readsOnlyCardTokens(d, values, next))) return false;
	}
	const rest = blankCalls(v, "var")
		.replace(/\bvar\(\s*\)/g, " ")
		.replace(/\b(calc|min|max|clamp)\(/g, " ")
		.replace(/[(),*/+]/g, " ")
		.replace(/(^|\s)-(?=\s|$)/g, " ");
	return rest.trim().split(/\s+/).filter(Boolean).every((token) => KEYWORD.test(token));
}

/** Does `decl` set a `*card*` block's geometry? (the container, its body's padding, its media's ratio) */
function setsCardGeometry(decl: Declaration): boolean {
	if (!CARD_GEOMETRY.test(decl.property)) return false;
	return splitSelectorList(decl.selector).some((selector) =>
		subjectClasses(selector).some((cls) => {
			const { block, element } = bemParts(cls);
			if (!/card/i.test(block)) return false;
			if (element === undefined) return true;
			if (element === "body") return decl.property.startsWith("padding");
			return CARD_MEDIA.test(element) && decl.property === "aspect-ratio";
		})
	);
}

/**
 * Rule (c): a `*card*` block's padding, corner or proportion that does not come from the `--card-*`
 * rhythm (Decision #341 ruling E3 Q6; §B.9.6). The block itself and its modifiers are held on all
 * three, its `__body` on padding, its media slot on its ratio.
 */
export function cardGeometryOffences(decls: Declaration[]): string[] {
	const values = customPropertyValues(decls);
	return decls
		.filter((d) => setsCardGeometry(d) && !readsOnlyCardTokens(d.value, values))
		.map(describe);
}
// #endregion

// #region Rules (d) and (e): washes and translucent fills
/** True when some `color-mix()` in `value` mixes against `transparent` and its arguments pass `test`. */
function mixesToTransparent(value: string, test: (args: string) => boolean): boolean {
	for (const m of value.matchAll(/color-mix\(/g)) {
		const open = m.index! + "color-mix".length;
		const close = closeParen(value, open);
		const args = value.slice(open + 1, close < 0 ? value.length : close);
		if (/\btransparent\b/.test(args) && test(args)) return true;
	}
	return false;
}

const BRAND = /var\(\s*--(primary|accent)\s*[,)]/;

/**
 * Rule (d): a `--primary` or `--accent` wash — `color-mix(…, transparent)` at a literal or a token
 * percentage — declared on a state selector (§B.4.2; Decision #341 ruling E3 Q4). WP9 drives it to 0.
 */
export function brandWashesOnState(decls: Declaration[]): string[] {
	return decls
		.filter((d) =>
			splitSelectorList(d.selector).some((s) => STATE_SELECTOR.test(s)) &&
			mixesToTransparent(d.value, (args) => BRAND.test(args))
		)
		.map(describe);
}

/**
 * Rule (e): a translucent `background` — any colour mixed against `transparent` — on a rule none of
 * whose selectors is a state: a region, a fact or a tag filled with a wash instead of a solid ramp
 * tone (§B.4.2, §B.11.6). State fills are rule (d)'s and #330's; a gradient's fade to `transparent`
 * is an edge, not a fill, and is left out.
 */
export function translucentBackgrounds(decls: Declaration[]): string[] {
	return decls
		.filter((d) =>
			/^background(-color)?$/.test(d.property) && !/gradient\(/.test(d.value) &&
			!splitSelectorList(d.selector).some((s) => STATE_SELECTOR.test(s)) &&
			mixesToTransparent(d.value, () => true)
		)
		.map(describe);
}
// #endregion

// #region The ratchet
/** A rule's offence count per sheet. */
export type FileCounts = Record<string, number>;
/** The committed ratchet: rule → sheet → count. */
export type Baseline = Record<string, FileCounts>;

/** `offences` (each `file:line  …`) counted per file, keys sorted. */
export function countByFile(offences: string[]): FileCounts {
	const counts: FileCounts = {};
	for (const offence of offences) {
		const file = offence.slice(0, offence.indexOf(":"));
		counts[file] = (counts[file] ?? 0) + 1;
	}
	return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
}

/** How one rule's counts moved against its baseline. */
export interface RatchetMove {
	/** `file: baseline → now` for a count that rose, or a file the baseline never listed. */
	rose: string[];
	/** `file: baseline → now` for a count that fell (the lower figure is the one to commit). */
	fell: string[];
}

/** Compare one rule's current counts with its committed baseline. */
export function ratchet(current: FileCounts, baseline: FileCounts): RatchetMove {
	const rose: string[] = [];
	const fell: string[] = [];
	for (const file of new Set([...Object.keys(current), ...Object.keys(baseline)])) {
		const now = current[file] ?? 0;
		const was = baseline[file];
		if (was === undefined) {
			if (now > 0) rose.push(`${file}: new file, ${now}`);
		} else if (now > was) rose.push(`${file}: ${was} → ${now}`);
		else if (now < was) fell.push(`${file}: ${was} → ${now}`);
	}
	return { rose: rose.sort(), fell: fell.sort() };
}
// #endregion
