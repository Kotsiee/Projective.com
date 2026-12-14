import { assert, assertEquals, assertFalse } from "@std/assert";
import { renderToString } from "npm:preact-render-to-string@^6.7.0";
import { DrawerRegions } from "./DrawerRegions.tsx";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../styles/drawer.css", import.meta.url), "utf8");

/** The declarations of one top-level rule in drawer.css. */
function rule(selector: string): string {
	const at = css.indexOf(`${selector} {`);
	assert(at >= 0, `missing rule ${selector}`);
	return css.slice(at, css.indexOf("}", at));
}

test("footer renders after the scroll body, not inside it", () => {
	const html = renderToString(
		<DrawerRegions footer={<button type="button">Pay</button>}>
			<p>Line</p>
		</DrawerRegions>,
	);
	assertEquals(
		html,
		'<div class="ui-drawer__body"><p>Line</p></div>' +
			'<div class="ui-drawer__footer"><button type="button">Pay</button></div>',
	);
});

test("no footer region without a footer", () => {
	assertFalse(renderToString(<DrawerRegions>x</DrawerRegions>).includes("ui-drawer__footer"));
	assertFalse(
		renderToString(<DrawerRegions footer={false}>x</DrawerRegions>).includes("ui-drawer__footer"),
	);
});

test("only the body scrolls; the footer is pinned behind one hairline", () => {
	assert(rule(".ui-drawer__body").includes("overflow: auto"));
	const footer = rule(".ui-drawer__footer");
	assert(footer.includes("flex: none"));
	assert(footer.includes("border-block-start: var(--hairline)"));
	assert(footer.includes("env(safe-area-inset-bottom)"));
	assertFalse(footer.includes("overflow"));
});

test("header tools sit against the close button at its size, in its muted ink", () => {
	const tools = rule(".ui-drawer__tools");
	assert(tools.includes("flex: none"));
	assert(tools.includes("margin-inline-start: auto"));
	assert(rule(".ui-drawer__tools + .ui-drawer__close").includes("margin-inline-start: 0"));
	assert(rule(".ui-drawer__tools .ui-button--icon-only").includes("var(--overlay-action-size)"));
	assert(rule(".ui-drawer__tools .ui-button--text").includes("var(--on-surface-variant)"));
});
