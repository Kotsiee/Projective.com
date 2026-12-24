/**
 * viewport-segments.gate — a rule for a folded screen can only ever add to a browser that knows folds
 * (DESIGN_SYSTEM.md §D.16), held over every stylesheet in `packages/ui` and `apps/web`.
 *
 * Safari and Firefox know neither the segments nor the posture. A media query with a feature the browser
 * does not know does not match, and neither does its negation, so a layout that is right there is one that
 * needs neither to have an answer.
 */
import { assert, assertEquals } from "@std/assert";
import { readFileSync } from "node:fs";
import { test } from "@projective/testing";
import { assertNone, lineOf, readTreeSheets } from "@web/utils/css-gate.testing.ts";

const ROOT = new URL("../../../", import.meta.url);
const sheets = readTreeSheets(ROOT, ["packages/ui", "apps/web"]);

const SEGMENTS = String.raw`\((?:horizontal|vertical)-viewport-segments: 2\)`;
/** A media condition each of whose alternatives asks for two segments. */
const FOLDED_ONLY = new RegExp(`^@media [^,]*${SEGMENTS}(?:,[^,]*${SEGMENTS})*$`);

/** The conditions of every top-level block in a sheet, with the ones that are not blocks of rules. */
function topLevel(css: string): { prelude: string; at: number }[] {
	const found: { prelude: string; at: number }[] = [];
	let depth = 0;
	let from = 0;
	for (let i = 0; i < css.length; i++) {
		if (css[i] === "{" && depth++ === 0) {
			found.push({ prelude: css.slice(from, i).trim().replace(/\s+/g, " "), at: i });
		}
		if (css[i] === "}" && --depth === 0) from = i + 1;
	}
	return found;
}

/** The sheets that hold the folded layouts. */
const FOLD_SHEETS = sheets.filter(({ name }) => /[\\/]fold(?:able)?\.css$/.test(name));

test("segments: the two fold sheets hold nothing outside a query for two segments", () => {
	assertEquals(FOLD_SHEETS.length, 2);
	assertNone(
		FOLD_SHEETS.flatMap(({ name, css }) =>
			topLevel(css)
				.filter(({ prelude }) => !FOLDED_ONLY.test(prelude))
				.map(({ prelude, at }) => `${name}:${lineOf(css, at)} ${prelude}`)
		),
		"wrap it in `@media (horizontal-viewport-segments: 2)` or its vertical twin",
	);
});

test("segments: no sheet negates a feature Safari and Firefox do not know", () => {
	assertNone(
		sheets.flatMap(({ name, css }) =>
			[...css.matchAll(/not\s*\(\s*(?:[a-z]+-viewport-segments|device-posture)/g)]
				.map((m) => `${name}:${lineOf(css, m.index)}`)
		),
		"`not` of an unknown feature never matches either: write the flat layout with no query",
	);
});

test("segments: only the fold sheets read where a segment is, so the panes have one geometry", () => {
	assertNone(
		sheets.filter((sheet) => !FOLD_SHEETS.includes(sheet)).flatMap(({ name, css }) =>
			[...css.matchAll(/env\(\s*viewport-segment|device-posture/g)]
				.map((m) => `${name}:${lineOf(css, m.index)}`)
		),
		"read `--fold-lead`, `--fold-trail`, `--fold-far` and `--fold-clearance` in a fold sheet",
	);
});

test("segments: a fold draws no glass and moves nothing, so neither reduced setting has work to do", () => {
	assertNone(
		FOLD_SHEETS.flatMap(({ name, css }) =>
			[
				...css.matchAll(
					/backdrop-filter|color-mix|rgba|opacity|animation(?!: none)|transition(?!: none)|--glass/g,
				),
			].map((m) => `${name}:${lineOf(css, m.index)} ${m[0]}`)
		),
		"a pane is a solid tone and stands still",
	);
});

test("segments: both sheets reach every page", () => {
	const read = (path: string) => readFileSync(new URL(path, ROOT), "utf8");
	assert(read("packages/ui/styles/index.css").includes('@import "./fold.css";'));
	assert(read("packages/ui/navigation/styles/index.css").includes('@import "./foldable.css";'));
	const client = read("apps/web/client.ts");
	assert(client.includes("@projective/ui/styles"));
	assert(/@projective\/ui\/navigation\/styles|navigation\/styles\/index\.css/.test(client));
});
