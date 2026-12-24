/**
 * shell-tier.gate — two shell rules held over every stylesheet in `packages/ui` and `apps/web`
 * (DESIGN_SYSTEM.md §D.3, Decision #806).
 *
 * **The foot of the screen is one length.** `--shell-bottom-clearance` counts the bottom bar, the home
 * indicator and an open Ribbon. Its parts used to be added up wherever something had to clear them, and
 * pages inside the canvas added the bar a second time, over room the canvas had already kept. So the bar's
 * own height is read only where the bar is: by its token's home, by the bar, and by the shell that drops it.
 *
 * **Fold and hinge rules only add.** The lengths of a folded screen's segments exist while the screen is
 * folded, so a rule may read them only inside a query for the fold. Outside one, a flat screen would be
 * laid out by a fallback nobody chose.
 *
 * **A guest's Explore filters are a column from 1024px only.** The server cannot know the width and always
 * draws the column, so the stylesheet alone keeps a tablet's first paint closed.
 */
import { assert } from "@std/assert";
import { assertNone, closeBrace, lineOf, readTreeSheets } from "@web/utils/css-gate.testing.ts";
import { test } from "@projective/testing";

const SHEETS = readTreeSheets(new URL("../../../", import.meta.url), ["packages/ui", "apps/web"]);

const BAR_HEIGHT_READERS = [
	"packages/ui/styles/index.css",
	"packages/ui/navigation/styles/app-shell.css",
	"packages/ui/navigation/styles/bottom-nav.css",
];

/** The spans of `css` inside a media query that asks how many segments the viewport has. */
function foldQueries(css: string): { from: number; to: number }[] {
	return [...css.matchAll(/@media[^{]*viewport-segments[^{]*\{/g)].map((m) => {
		const open = m.index + m[0].length - 1;
		return { from: open, to: closeBrace(css, open) };
	});
}

test("bottom clearance: only the bar and its shell read the bar's height", () => {
	const found = SHEETS.filter((sheet) => !BAR_HEIGHT_READERS.includes(sheet.name)).flatMap((
		sheet,
	) =>
		[...sheet.css.matchAll(/--shell-bottomnav-h\b/g)].map((m) =>
			`${sheet.name}:${lineOf(sheet.css, m.index)}`
		)
	);
	assertNone(
		found,
		"clear the foot of the screen with var(--shell-bottom-clearance), and only outside the page canvas " +
			"and the footer band, which already keep it",
	);
});

test("folds: a segment's length is read only inside a query for the fold", () => {
	const found = SHEETS.flatMap((sheet) => {
		const spans = foldQueries(sheet.css);
		return [...sheet.css.matchAll(/env\(\s*viewport-segment-/g)]
			.filter((m) => !spans.some(({ from, to }) => m.index > from && m.index < to))
			.map((m) => `${sheet.name}:${lineOf(sheet.css, m.index)}`);
	});
	assertNone(found, "a fold rule belongs inside `@media (horizontal-viewport-segments: 2)`");
});

test("explore filters: the guest's column is not painted below the desktop width", () => {
	const css = SHEETS.find((sheet) => sheet.name.endsWith("/explore-results.css"))?.css ?? "";
	const queries = [...css.matchAll(/@media \(max-width: 1023\.98px\)\s*\{/g)].map((m) => {
		const open = m.index + m[0].length - 1;
		return css.slice(open, closeBrace(css, open));
	});
	assert(
		queries.some((rules) => /\.ex-dash__aside\s*\{\s*display:\s*none;/.test(rules)),
		"hide `.ex-dash__aside` below 1024px: the server draws it at every width",
	);
});
