/**
 * design-tokens.gate — the card token contract and the token-only law, held over EVERY stylesheet in
 * `packages/ui` and `apps/web` (Decision #341 ruling E3 Q6; audit SC-6, SC-11; DESIGN_SYSTEM §B.9.6).
 *
 * The repo has no CSS lint hook, so the gate is a test run by `deno task test:unit` and, through it,
 * by `deno task test`, the merge gate. Its rules live in `css-gate.testing.ts` (region "The
 * design-token gate"):
 *
 *   (a) every `var(--x)` without a fallback resolves to a declaration          — held at zero;
 *   (b) no literal radius, transition / animation time or box-shadow           — a ratchet;
 *   (c) a `*card*` block's padding, corner and proportion read `--card-*` only — held at zero;
 *   (d) no `--primary` / `--accent` wash on a state selector                   — a ratchet WP9 drives to 0;
 *   (e) no translucent background on a resting selector                        — a ratchet.
 *
 * THE RATCHET is `design-tokens.baseline.json` (rule → sheet → count). A count that rises, or a sheet
 * the baseline does not list, fails here with its `file:line` offences. A count that falls passes and
 * prints the lower figures: commit them by re-writing the baseline —
 *
 *   DESIGN_TOKENS_BASELINE=write deno test --allow-env --allow-read --allow-write apps/web/utils/design-tokens.gate.test.ts
 *
 * Rules (a) and (c) carry empty baselines, and the test fails if anyone gives them entries.
 *
 * The landing (`features/landing/**`) is the one sanctioned exception to rules (b) to (e) — its own
 * `--lp-*` palette, radii, shadows and motion (Decision #280) — and is held to rule (a) like
 * everything else, because an unresolved token is a defect on any surface.
 */
import { assert, assertEquals } from "@std/assert";
import { buildScheme } from "@projective/ui/system";
import {
	assertNone,
	type Baseline,
	brandWashesOnState,
	cardGeometryOffences,
	countByFile,
	declarationsOf,
	declaredProperties,
	type FileCounts,
	literalDeclarations,
	ratchet,
	readTreeSheets,
	type Sheet,
	stripComments,
	translucentBackgrounds,
	undefinedProperties,
	walkFiles,
} from "@web/utils/css-gate.testing.ts";
import { test } from "@projective/testing";
import process from "node:process";
import { readFileSync, writeFileSync } from "node:fs";

// #region Sources
const ROOT = new URL("../../../", import.meta.url);
const BASELINE_URL = new URL("./design-tokens.baseline.json", import.meta.url);
const SHEET_DIRS = ["packages/ui", "apps/web"];
/** The landing's scoped exemption (Decision #280): rules (b)–(e) do not read its sheets. */
const EXEMPT = /^apps\/web\/features\/landing\//;

const SHEETS = readTreeSheets(ROOT, SHEET_DIRS);
const POLICED = SHEETS.filter((sheet) => !EXEMPT.test(sheet.name));
const DECLS = declarationsOf(POLICED);

/** The TS that may set a custom property: every non-test module of the package and the app. */
const SOURCES = SHEET_DIRS
	.flatMap((dir) => walkFiles(ROOT, dir, /\.tsx?$/))
	.filter((path) => !/\.(test|testing)\.tsx?$/.test(path))
	.map((path) => readFileSync(new URL(path, ROOT), "utf8"));

/** Every key the theme engine writes, in every mode and contrast state. */
const SCHEME_KEYS = [false, true].flatMap((dark) =>
	[false, true].flatMap((highContrast) =>
		Object.keys(buildScheme({ seed: "#288690", dark, highContrast }))
	)
);
// #endregion

// #region The rules
/** Each rule's offences over a set of sheets. */
const RULES: Record<string, (sheets: Sheet[]) => string[]> = {
	"a-undefined-property": (sheets) =>
		undefinedProperties(sheets, declaredProperties(SHEETS, SOURCES, SCHEME_KEYS)),
	"b-literal-radius": (sheets) => literalDeclarations(declarationsOf(sheets), "radius"),
	"b-literal-time": (sheets) => literalDeclarations(declarationsOf(sheets), "time"),
	"b-literal-shadow": (sheets) => literalDeclarations(declarationsOf(sheets), "shadow"),
	"c-card-geometry": (sheets) => cardGeometryOffences(declarationsOf(sheets)),
	"d-brand-wash-on-state": (sheets) => brandWashesOnState(declarationsOf(sheets)),
	"e-translucent-background": (sheets) => translucentBackgrounds(declarationsOf(sheets)),
};
/** The rules held at zero: no baseline entry is ever allowed. */
const ZERO_RULES = ["a-undefined-property", "c-card-geometry"];

/** Each rule's offences over the tree (rule (a) over every sheet, the rest over the policed ones). */
const OFFENCES: Record<string, string[]> = Object.fromEntries(
	Object.entries(RULES).map((
		[rule, find],
	) => [rule, rule === "a-undefined-property" ? find(SHEETS) : find(POLICED)]),
);
// #endregion

// #region The tree
test("design tokens: the walk reads every sheet of the package and the app", () => {
	assert(
		SHEETS.length > 400,
		`expected 400+ sheets under ${SHEET_DIRS.join(", ")}, read ${SHEETS.length}`,
	);
	assert(DECLS.length > 40_000, `expected 40,000+ declarations, read ${DECLS.length}`);
	assert(
		SHEETS.some((sheet) => sheet.name === "packages/ui/styles/index.css"),
		"the token sheet was not read",
	);
	assert(!SHEETS.some((sheet) => /(^|\/)_fresh\//.test(sheet.name)), "build output was read");
});

test("design tokens: (a) every var() without a fallback resolves to a declaration", () => {
	assertNone(
		OFFENCES["a-undefined-property"],
		"undefined custom property — declare it, read a defined token, or give the var() a fallback:",
	);
});

test("design tokens: (c) a *card* block reads its geometry from the --card-* rhythm", () => {
	assertNone(
		OFFENCES["c-card-geometry"],
		"card geometry outside --card-pad* / --card-radius* / --card-media-ratio* (§B.9.6, #341 E3 Q6):",
	);
});
// #endregion

// #region The ratchet
/** The tree's counts, every rule, keys sorted. */
function currentBaseline(): Baseline {
	return Object.fromEntries(
		Object.keys(RULES).map((rule) => [rule, countByFile(OFFENCES[rule])]),
	);
}

/** The committed baseline, or `null` when it has not been written yet. */
function readBaseline(): Baseline | null {
	try {
		return JSON.parse(readFileSync(BASELINE_URL, "utf8"));
	} catch (error) {
		if ((error as { code?: string }).code === "ENOENT") return null;
		throw error;
	}
}

/** The baseline as committed: tabs, one sheet per line, a final newline. */
function serialise(baseline: Baseline): string {
	return `${JSON.stringify(baseline, null, "\t")}\n`;
}

test("design tokens: the ratchet — no count rises and no sheet joins a rule", () => {
	const current = currentBaseline();
	if (process.env.DESIGN_TOKENS_BASELINE === "write") {
		writeFileSync(BASELINE_URL, serialise(current));
		return;
	}
	const baseline = readBaseline();
	assert(
		baseline,
		`design-tokens.baseline.json is missing. Write it with\n  DESIGN_TOKENS_BASELINE=write deno test --allow-env --allow-read --allow-write apps/web/utils/design-tokens.gate.test.ts`,
	);
	assertEquals(
		Object.keys(baseline).sort(),
		Object.keys(RULES).sort(),
		"the baseline's rules are not the gate's rules",
	);

	const rose: string[] = [];
	const fell: string[] = [];
	for (const rule of Object.keys(RULES)) {
		const move = ratchet(current[rule], baseline[rule] as FileCounts);
		for (const line of move.rose) {
			const file = line.slice(0, line.indexOf(":"));
			const where = OFFENCES[rule].filter((offence) => offence.startsWith(`${file}:`));
			rose.push(`[${rule}] ${line}\n      ${where.join("\n      ")}`);
		}
		fell.push(...move.fell.map((line) => `[${rule}] ${line}`));
	}
	if (fell.length) {
		console.log(
			`design tokens: ${fell.length} count(s) fell — commit the lower figures with DESIGN_TOKENS_BASELINE=write:\n  ${
				fell.join("\n  ")
			}`,
		);
	}
	assertNone(
		rose,
		"a design-token count rose — use the token (or, for (d)/(e), a solid ramp tone / the neutral --tint step):",
	);
});

test("design tokens: rules (a) and (c) carry empty baselines", () => {
	const baseline = readBaseline();
	if (!baseline) return;
	for (const rule of ZERO_RULES) {
		assertEquals(baseline[rule], {}, `${rule} is held at zero — it takes no baseline entry`);
	}
});
// #endregion

// #region The detectors
/** A one-sheet fixture, comments blanked as the walk blanks them. */
function fixture(css: string): Sheet[] {
	return [{ name: "fixture/plant.css", css: stripComments(css) }];
}

test("design tokens: a planted undefined token fails (a); a fallback or a declared one does not", () => {
	const declared = new Set(["--declared"]);
	assertEquals(
		undefinedProperties(fixture(".plant {\n\tcolor: var(--nope);\n}"), declared),
		["fixture/plant.css:2  --nope"],
	);
	assertEquals(
		undefinedProperties(
			fixture(".plant { color: var(--hook, var(--declared)); inline-size: var(--declared); }"),
			declared,
		),
		[],
	);
	assertEquals(
		undefinedProperties(fixture(".plant { color: var(--hook, var(--nope)); }"), declared).length,
		1,
		"a fallback's own var() is still held",
	);
	assertEquals(
		[...declaredProperties(
			fixture(":root { --a: 1px; } @property --b { syntax: '*'; }"),
			[`el.style.setProperty("--c", v)`, "styleVars({ '--d': x })", "style={`--e:${n}`}"],
			["--f"],
		)].sort(),
		["--a", "--b", "--c", "--d", "--e", "--f"],
	);
});

test("design tokens: a planted literal radius, time and shadow fail (b); tokens and zeros do not", () => {
	const decls = declarationsOf(fixture(
		[
			".plant-a { border-radius: 12px; }",
			".plant-b { border-top-left-radius: 50%; }",
			".plant-c { transition: opacity 150ms var(--ease-standard); }",
			".plant-d { box-shadow: 0 0 0 2px var(--surface); }",
			".plant-e { box-shadow: inset 0 0 0 1px black; }",
			".plant-ok { border-radius: var(--radius-full); transition: opacity var(--dur-fast) 0s;",
			"  box-shadow: 0 0 0 var(--hairline-w) color-mix(in srgb, var(--on-primary) 60%, transparent);",
			"  animation: none; --plant-r: 12px; }",
		].join("\n"),
	));
	assertEquals(literalDeclarations(decls, "radius").length, 2);
	assertEquals(literalDeclarations(decls, "time").length, 1);
	assertEquals(literalDeclarations(decls, "shadow").length, 2);
});

test("design tokens: a planted card radius fails (c); the rhythm tokens and an alias of them do not", () => {
	const offences = (css: string) => cardGeometryOffences(declarationsOf(fixture(css)));
	assertEquals(offences(".plant-card { border-radius: 12px; }").length, 1);
	assertEquals(offences(".plant-card--wide { padding: var(--space-4); }").length, 1);
	assertEquals(offences(".plant-card__body { padding: 0 var(--space-3); }").length, 1);
	assertEquals(offences(".plant-card__media { aspect-ratio: 16 / 7; }").length, 1);
	assertEquals(
		offences(
			[
				".plant-card { --plant-r: var(--card-radius-media); padding: var(--card-pad);",
				"  border-radius: var(--plant-r); }",
				".plant-card__body { padding: 0 var(--card-pad-tight) var(--card-pad-tight); }",
				".plant-card__media { aspect-ratio: var(--card-media-ratio); border-radius: var(--radius-xs); }",
				".plant-card__avatar { border-radius: var(--radius-full); padding: var(--space-1); }",
				".plant-card::before { border-radius: 4px; }",
				".plant-list { border-radius: 4px; }",
			].join("\n"),
		),
		[],
	);
});

test("design tokens: a planted --primary wash on :hover fails (d); a neutral tint does not", () => {
	const washes = (css: string) => brandWashesOnState(declarationsOf(fixture(css)));
	assertEquals(
		washes(".plant:hover { background: color-mix(in srgb, var(--primary) 12%, transparent); }")
			.length,
		1,
	);
	assertEquals(
		washes(
			'.plant[aria-selected="true"] { background: color-mix(in srgb, var(--accent) var(--tint), transparent); }',
		).length,
		1,
	);
	assertEquals(
		washes(
			[
				".plant:hover { background: color-mix(in srgb, var(--on-surface) var(--tint), transparent); }",
				".plant { background: color-mix(in srgb, var(--primary) 12%, transparent); }",
				".plant:hover { background: color-mix(in srgb, var(--primary) 92%, var(--on-surface)); }",
			].join("\n"),
		),
		[],
	);
});

test("design tokens: a translucent resting fill fails (e); a state fill and a gradient fade do not", () => {
	const fills = (css: string) => translucentBackgrounds(declarationsOf(fixture(css)));
	assertEquals(
		fills(".plant { background: color-mix(in srgb, var(--surface) 80%, transparent); }").length,
		1,
	);
	assertEquals(
		fills(
			[
				".plant:hover { background: color-mix(in srgb, var(--on-surface) var(--tint), transparent); }",
				".plant { background: linear-gradient(var(--bg), color-mix(in srgb, var(--bg) 0%, transparent)); }",
				".plant { background: var(--surface-1); }",
			].join("\n"),
		),
		[],
	);
});
// #endregion
