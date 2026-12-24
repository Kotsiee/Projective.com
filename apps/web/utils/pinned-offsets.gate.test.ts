/**
 * pinned-offsets.gate — an anchor lands clear of the top bar whether or not a phone's bar has scrolled
 * away (DESIGN_SYSTEM.md §D.3).
 *
 * While the bar is away nothing of it is pinned, so an offset that reads the pinned height is short by the
 * bar the jump may bring back. The page itself never reserves that room: a browser then takes a pinned
 * bar's own controls for hidden ones, and focusing one scrolls the page to where the bar began.
 */
import { assertEquals } from "@std/assert";
import { assertNone, lineOf, readTreeSheets } from "@web/utils/css-gate.testing.ts";
import { test } from "@projective/testing";

const ROOT = new URL("../../../", import.meta.url);
const sheets = readTreeSheets(ROOT, ["packages/ui", "apps/web"]);

/** The names a stylesheet knows the bottom of the pinned top bar by. */
const PINNED =
	/--shell-topbar-h|--shell-frame-inset-block|--fx-chrome|--doc-sticky-top|--doc-chrome-h/;

test("scroll margins: one that clears the pinned bar also clears a bar that comes back", () => {
	const reads = sheets.flatMap(({ name, css }) =>
		[...css.matchAll(/scroll-margin(?:-block(?:-start)?|-top)?:([^;]+);/g)]
			.filter((m) => PINNED.test(m[1]))
			.map((m) => ({ at: `${name}:${lineOf(css, m.index)}`, value: m[1] }))
	);
	assertEquals(reads.length > 10, true, "the scan found the app's anchors");
	assertNone(
		reads.filter((m) => !m.value.includes("--shell-topbar-away-h")).map((m) => m.at),
		"add var(--shell-topbar-away-h) to the margin",
	);
});

test("scroll padding: never on the page", () => {
	const found = sheets.flatMap(({ name, css }) =>
		[...css.matchAll(/([^{}]*)\{[^{}]*scroll-padding[^{}]*\}/g)]
			.filter((m) => /(?:^|[\s,])(?:html|:root|body)(?![\w-])[^\s,]*\s*$/m.test(m[1].trim()))
			.map((m) => `${name}:${lineOf(css, m.index)}`)
	);
	assertNone(found, "give the target a scroll margin instead");
});
