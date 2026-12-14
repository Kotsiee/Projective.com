import { assert, assertEquals } from "@std/assert";
import { segmentKey } from "./segment-keys.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";

// #region The keyboard model
/**
 * `SelectButton`'s radiogroup model (WAI-ARIA radio group): arrows move AND select, wrapping, over the
 * enabled segments; Home and End jump to the first and last enabled one; every other key — Tab above
 * all — is left alone, so the one roving tab stop lets Tab leave the group.
 */
const ALL = [true, true, true];

test("segmentKey — arrows step forward and back, wrapping", () => {
	assertEquals(segmentKey("ArrowRight", 0, ALL), 1);
	assertEquals(segmentKey("ArrowDown", 2, ALL), 0);
	assertEquals(segmentKey("ArrowLeft", 0, ALL), 2);
	assertEquals(segmentKey("ArrowUp", 1, ALL), 0);
});

test("segmentKey — Home and End jump to the edges", () => {
	assertEquals(segmentKey("Home", 2, ALL), 0);
	assertEquals(segmentKey("End", 0, ALL), 2);
});

test("segmentKey — a disabled segment is stepped over, at the edges too", () => {
	const middleOff = [true, false, true];
	assertEquals(segmentKey("ArrowRight", 0, middleOff), 2);
	assertEquals(segmentKey("ArrowLeft", 2, middleOff), 0);
	const edgesOff = [false, true, true, false];
	assertEquals(segmentKey("Home", 2, edgesOff), 1);
	assertEquals(segmentKey("End", 1, edgesOff), 2);
});

test("segmentKey — Tab, Enter and letters are not the group's", () => {
	assertEquals(segmentKey("Tab", 0, ALL), undefined);
	assertEquals(segmentKey("Enter", 0, ALL), undefined);
	assertEquals(segmentKey("a", 0, ALL), undefined);
});

test("segmentKey — nothing enabled, nowhere to go", () => {
	assertEquals(segmentKey("ArrowRight", 0, [false, false]), undefined);
	assertEquals(segmentKey("Home", 0, []), undefined);
});
// #endregion

// #region The status paint (§A.7.5, audit U-26)
/** Flat `selector { body }` pairs of a sheet with its comments removed. */
function rulesIn(css: string): { selector: string; body: string }[] {
	const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
	return [...plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
		selector: m[1].trim(),
		body: m[2],
	}));
}

const sheet = rulesIn(
	await readFile(new URL("../styles/select-button.css", import.meta.url), "utf8"),
);

for (const status of ["invalid", "success", "warning"] as const) {
	const mentions = (rule: { selector: string }) =>
		rule.selector.includes(`.ui-select-button--${status}`);

	test(`select-button.css — \`${status}\` paints no box-shadow`, () => {
		for (const rule of sheet.filter(mentions)) {
			assert(
				!rule.body.includes("box-shadow"),
				`\`${rule.selector}\` declares a \`box-shadow\`: a status rides the --fld-* border and fill.`,
			);
		}
	});

	test(`select-button.css — \`${status}\` stands down while the group holds focus`, () => {
		const painting = sheet.filter((r) => mentions(r) && /--sb-status-(bd|bg)|color:/.test(r.body));
		assert(painting.length > 0, `nothing paints \`.ui-select-button--${status}\``);
		for (const rule of painting) {
			assert(
				rule.selector.includes(":not(:focus-within)"),
				`\`${rule.selector}\` paints without \`:not(:focus-within)\`, so focus never clears it.`,
			);
		}
	});
}

test("select-button.css — the track reserves its status border, so a status never moves it", () => {
	const root = sheet.find((r) => r.selector === ".ui-select-button");
	assert(root, "no `.ui-select-button` rule");
	assert(/border:\s*var\(--fld-bw\)\s+solid\s+var\(--sb-status-bd\)/.test(root.body));
});
// #endregion

test("SelectButton — an option's ariaLabel names its segment, link or button", () => {
	const src = readFileSync(new URL("../islands/SelectButton.tsx", import.meta.url), "utf8");
	assertEquals(src.match(/aria-label=\{opt\.ariaLabel\}/g)?.length, 2);
	const types = readFileSync(new URL("../types/mod.ts", import.meta.url), "utf8");
	assert(/\n\tariaLabel\?: string;/.test(types.slice(types.indexOf("export interface Option<"))));
});
