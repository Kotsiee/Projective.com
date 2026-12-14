import { assert, assertMatch } from "@std/assert";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

// #region The ledger row's links
/**
 * A ledger row is one stretched open control, and its counterparty and subject links sit above it
 * (WCAG 2.2 AA 2.5.8). Sitting inside another target, a link meets the floor only by its own size:
 * the spacing exception cannot hold. Block-end padding on the inline link grows its box and its hit
 * area to `--fld-hit` without moving the line, downward into the row's own padding: block-start
 * padding would reach into the title above, the row's open control, and take its clicks. The meta
 * line (a `MetaLine`) and its items clip on the inline axis alone (`overflow-x: clip`), so the
 * ellipsis holds and the padding is not clipped away below the text.
 */
const css = readFileSync(new URL("../styles/wallet-ledger.css", import.meta.url), "utf8")
	.replace(/\r\n/g, "\n");

/** The declarations of the one top-level rule whose selector is exactly `selector`. */
function rule(selector: string): string {
	const at = css.indexOf(`\n${selector} {`);
	assert(at >= 0, `missing rule ${selector}`);
	assert(css.indexOf(`\n${selector} {`, at + 1) < 0, `${selector} is declared twice`);
	return css.slice(at, css.indexOf("}", at));
}

test("ledger link — its padding lifts it to the 24px target floor, downward only", () => {
	const body = rule(".wlt-lrow__link");
	assertMatch(body, /padding-block-end: max\(0px, calc\(var\(--fld-hit\) - 1em\)\);/);
	assert(
		!/padding-block(-start)?: /.test(body),
		"the link's target reaches up into the title, the row's open control",
	);
});

test("ledger meta line and its items — clip the inline axis only", () => {
	const item = ".wlt-lrow__meta > .ui-meta-line__item";
	for (const selector of [".wlt-lrow__meta", item]) {
		const body = rule(selector);
		assertMatch(body, /overflow-x: clip;/, `${selector} must clip only its inline axis`);
		assert(
			!/\n\s*overflow(-y)?: /.test(body),
			`${selector} clips its block axis, cutting the link's target`,
		);
	}
	assertMatch(rule(item), /text-overflow: ellipsis;/);
});
// #endregion
