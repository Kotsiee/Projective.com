/**
 * How a hint opens on a phone (DESIGN_SYSTEM.md §B.10.3). The rules are about what is under the thumb, so
 * each is asked of a small tree of elements; there is no DOM in a unit test, and `node` below answers the
 * few selectors the module uses.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { readFileSync } from "node:fs";
import { test } from "@projective/testing";
import { hintExplains, hintName, hintPress, hintTitle, onPhone } from "./hint-press.ts";

// #region A small tree
interface Fake {
	tag: string;
	attrs: Record<string, string>;
	text: string;
	kids: Fake[];
	up: Fake | null;
}

/** One compound selector: a tag, attribute tests and `:disabled`, which is all the module writes. */
function fits(el: Fake, selector: string): boolean {
	const parts = selector.trim().match(/^[a-z]+|\[[^\]]+\]|:disabled/g) ?? [];
	assert(parts.join("") === selector.trim(), `the fake cannot read "${selector}"`);
	return parts.every((part) => {
		if (part === ":disabled") return "disabled" in el.attrs;
		if (!part.startsWith("[")) return el.tag === part;
		const [, name, op, value] = part.match(/^\[([\w-]+)(?:(\^?=)'([^']*)')?\]$/)!;
		const has = el.attrs[name];
		if (has === undefined) return false;
		return op === undefined || (op === "=" ? has === value : has.startsWith(value));
	});
}

function node(tag: string, attrs: Record<string, string> = {}, ...kids: (Fake | string)[]) {
	const self = { tag, attrs, up: null as Fake | null } as Fake & Element;
	self.kids = kids.filter((kid): kid is Fake => typeof kid !== "string");
	self.text = kids.map((kid) => (typeof kid === "string" ? kid : kid.text)).join("");
	for (const kid of self.kids) kid.up = self;
	const matches = (el: Fake, list: string) => list.split(",").some((one) => fits(el, one));
	const under = (el: Fake): Fake[] => el.kids.flatMap((kid) => [kid, ...under(kid)]);
	return Object.assign(self, {
		textContent: self.text,
		firstElementChild: self.kids[0] ?? null,
		getAttribute: (name: string) => attrs[name] ?? null,
		matches: (list: string) => matches(self, list),
		closest: (list: string) => {
			for (let el: Fake | null = self; el; el = el.up) if (matches(el, list)) return el;
			return null;
		},
		querySelector: (list: string) => under(self).find((el) => matches(el, list)) ?? null,
	}) as unknown as Fake & Element;
}

const anchor = (...kids: (Fake | string)[]) => node("span", {}, ...kids);
// #endregion

// #region What a press does
test("hint-press: words, a badge or a figure open on a tap", () => {
	const badge = node("span", { role: "img", tabindex: "0" });
	assertEquals(hintPress(badge, anchor(badge), true), "tap");
	const words = anchor("Terms ref 4f2a");
	assertEquals(hintPress(words, words, true), "tap");
});

test("hint-press: a working button keeps its tap, and shows its label when held", () => {
	const glyph = node("svg");
	const button = node("button", { "aria-label": "Share" }, glyph);
	const around = anchor(button);
	assertEquals(hintPress(glyph, around, false), "hold");
	assertEquals(hintPress(button, around, true), "hold");
	// The press that lands on the anchor's own edge is still about the button in it.
	assertEquals(hintPress(around, around, true), "hold");
});

test("hint-press: a refusing button answers a tap with its reason, and only when it has one", () => {
	const refusals: Record<string, string>[] = [{ disabled: "" }, { "aria-disabled": "true" }];
	for (const attrs of refusals) {
		const button = node("button", attrs);
		assertEquals(hintPress(button, anchor(button), true), "tap");
		// A spent "Next" says nothing new by saying "Next".
		assertEquals(hintPress(button, anchor(button), false), "none");
	}
	const inert = anchor(node("button", { disabled: "" }));
	assertEquals(hintPress(inert, inert, true), "tap", "`pointer-events: none` hands over the press");
});

test("hint-press: a link, a field and a row keep both gestures", () => {
	const link = node("a", { href: "/files" });
	assertEquals(hintPress(link, anchor(link), true), "none");
	const name = node("span", {}, "A long file name");
	const inLink = anchor(name);
	node("a", { href: "/files/one" }, inLink);
	assertEquals(hintPress(name, inLink, true), "none", "the hint sits inside the link");
	for (const field of [node("input"), node("textarea"), node("label"), node("select")]) {
		assertEquals(hintPress(field, anchor(field), true), "none");
	}
	const cell = anchor("Invoice 0042");
	node("div", { role: "row" }, cell);
	assertEquals(hintPress(cell, cell, true), "none", "a table's row opens its record");
});

test("hint-press: a page nothing has measured is not a phone", () => {
	assertFalse(onPhone());
});
// #endregion

// #region What it says
test("hint-press: a hint is titled by what it is about, once", () => {
	assertEquals(hintTitle("Spendable now", "Available"), "Available");
	assertEquals(hintTitle("Add a price before you can publish", "Publish"), "Publish");
	// The label again, longer or shorter than the name: one line and no title.
	assertEquals(hintTitle("Search files", "Search files in this folder"), null);
	assertEquals(hintTitle("Undo the last change", "Undo"), null);
	assertEquals(hintTitle("Close", " close "), null);
	// A paragraph under a paragraph is not a title.
	assertEquals(hintTitle("The full text", "word ".repeat(40)), null);
	assertEquals(hintTitle({ type: "p" }, ""), "More information");
	assertEquals(hintTitle({ type: "p" }, "Clearing"), "Clearing");
});

test("hint-press: a hint explains only what the name does not say", () => {
	assertFalse(hintExplains("Next", "Next slide"));
	assert(hintExplains("There is nothing to undo", "Undo"));
	assert(hintExplains({ type: "p" }, "Anything"));
});

test("hint-press: the name is the control's own, then the words", () => {
	assertEquals(hintName(anchor(node("button", { "aria-label": "Share" }, "↗"))), "Share");
	assertEquals(hintName(anchor(node("span", {}, "  Clearing\n "))), "Clearing");
	assertEquals(
		hintName(
			anchor(node("p", {}, node("span", { role: "img", "aria-label": "Note" }), "3 invited")),
		),
		"3 invited",
	);
});
// #endregion

// #region Every hint goes this way
const source = (path: string) =>
	readFileSync(new URL(path, import.meta.url), "utf8").replaceAll("\r\n", "\n");

test("hint-press: neither a tooltip nor a ? hint floats on a phone", () => {
	const tooltip = source("../islands/Tooltip.tsx");
	assert(/if \(content === "" \|\| pressed\.current \|\| onPhone\(\)\) return;/.test(tooltip));
	assert(tooltip.includes("<HintSheet open={sheetOpen}"));
	const hint = source("../islands/HintPopover.tsx");
	assert(hint.includes("<HintSheet open={sheetOpen} title={label}>"));
	assertEquals(hint.match(/onPhone\(\)/g)?.length, 3, "hover, focus and press each ask");
});

test("hint-press: the sheet is the shell's own small sheet", () => {
	assert(/position="bottom"\n\s+size="auto"\n\s+sheet\n/.test(source("../islands/HintSheet.tsx")));
	const css = source("../styles/drawer.css");
	const rule = (selector: string) => css.split(`\n${selector} {`)[1]?.split("\n}")[0] ?? "";
	assert(rule(".ui-drawer--sheet").includes("max-block-size: 85dvb;"));
	assert(rule(".ui-drawer--sheet::before").includes("backdrop-filter: var(--glass-filter);"));
	assertFalse(rule(".ui-drawer--sheet").includes("backdrop-filter"), "glass stays on the underlay");
	assert(rule(".ui-drawer--sheet .ui-drawer__close").includes("inline-size: 44px;"));
	assert(rule(".ui-drawer--sheet .ui-drawer__body").includes("env(safe-area-inset-bottom, 0px)"));
});
// #endregion
