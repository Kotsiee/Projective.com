import { assertMatch } from "@std/assert";
import { test } from "@projective/testing";
import { readFile } from "node:fs/promises";

// #region A row's reason
/**
 * A `role="menu"` may own only menu items, groups and separators. A disabled or locked row explains
 * itself through a Tooltip, whose anchor is a `<span>` around the row; were that span to carry the
 * tooltip's `aria-describedby` it would stop being a generic wrapper and become a child the menu may
 * not own (axe-core `aria-required-children`, critical). The row names its own reason instead, so the
 * menu's Tooltip leaves its anchor bare (`describes={false}`). Read from source: both files import
 * stylesheets, which a unit test leaves out.
 */
const TOOLTIP = new URL("../../feedback/islands/Tooltip.tsx", import.meta.url);
const ROWS = new URL("../components/ActionMenuRows.tsx", import.meta.url);

test("Tooltip — the anchor describes only when the caller lets it", async () => {
	const src = await readFile(TOOLTIP, "utf8");
	assertMatch(src, /describes\?: boolean;/);
	assertMatch(src, /describes = true,/);
	assertMatch(src, /aria-describedby=\{mounted && describes \? tipId : undefined\}/);
});

test("ActionMenuRows — the row carries its reason, and its Tooltip leaves the anchor bare", async () => {
	const src = await readFile(ROWS, "utf8");
	assertMatch(src, /"aria-describedby": reasonId,/);
	assertMatch(src, /\{reason && <span id=\{reasonId\} hidden>\{reason\}<\/span>\}/);
	assertMatch(
		src,
		/<Tooltip key=\{itemKey\(item, index\)\} content=\{reason\} describes=\{false\}>/,
	);
});
// #endregion

// #region A choice row
test("ActionMenuRows — a choice row says its role and whether it is ticked", async () => {
	const src = await readFile(ROWS, "utf8");
	assertMatch(
		src,
		/role: item\.choice \? \(`menuitem\$\{item\.choice\}` as const\) : \("menuitem" as const\),/,
	);
	assertMatch(src, /"aria-checked": item\.choice \? !!item\.checked : undefined,/);
	assertMatch(src, /\{item\.choice && \(\s*<span class="ui-action-menu__tick" aria-hidden="true">/);
});
// #endregion
