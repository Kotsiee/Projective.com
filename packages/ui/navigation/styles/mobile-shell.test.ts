/**
 * The phone shell's stylesheet contracts (DESIGN_SYSTEM.md §D.3): the canvas flattens itself, and the
 * bars' glass never sits on the bar itself.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { readFileSync } from "node:fs";
import { test } from "@projective/testing";

const read = (name: string): string =>
	readFileSync(new URL(name, import.meta.url), "utf8")
		.replaceAll("\r\n", "\n")
		.replace(/\/\*[\s\S]*?\*\//g, "");

/** The body of the first rule in `css` whose selector is exactly `selector`. */
function rule(css: string, selector: string): string {
	const at = css.search(
		new RegExp(`(?:^|\\n)\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{`),
	);
	assert(at >= 0, `no rule ${selector}`);
	return css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
}

test("page-canvas: below --bp-md the canvas has no corner, seam or resize cue", () => {
	const css = read("page-canvas.css");
	const mobile = css.slice(css.indexOf("@media (max-width: 767px)"));
	// `0px`, not `0`: the cue arc reads the radius inside a `max()`, where a bare zero is invalid.
	assert(/--frame-radius: 0px;/.test(rule(mobile, ".ui-page-canvas")));
	assert(/--canvas-seam: 0;/.test(rule(mobile, ".ui-page-canvas")));
	assert(/display: none;/.test(rule(mobile, ".ui-page-canvas::after")));
	// Every canvas edge but the docked panel's (>= 1280px) must read the seam, or it survives the reset.
	const desktopOnly = css.indexOf("@media (min-width: 1280px)");
	assertEquals(
		[...css.slice(0, desktopOnly).matchAll(/border-[a-z-]+: var\(--hairline\)/g)].length,
		0,
	);
});

test("bottom clearance: one length, for the bar, the home indicator and an open Ribbon", () => {
	const tokens = read("../../styles/index.css");
	const value = /--shell-bottom-clearance:\s*calc\(([\s\S]*?)\);/.exec(tokens)?.[1] ?? "";
	assertEquals(
		value.replace(/\s+/g, " ").trim(),
		"var(--shell-bottomnav-h) + env(safe-area-inset-bottom, 0px) + var(--ribbon-inset)",
	);
	// No bar from 768px up, so the length is true at every width and nothing has to ask which it is.
	assert(/@media \(min-width: 768px\) \{\s*:root \{\s*--shell-bottomnav-h: 0px;/.test(tokens));

	const frame = read("middle-nav.css");
	const phone = frame.slice(frame.lastIndexOf("@media (max-width: 767px)"));
	assert(
		/\.ui-middle-nav__footer \{\s*inset-block-end: var\(--shell-bottom-clearance\);/.test(phone),
	);
	const canvas = read("page-canvas.css");
	assertEquals(
		[...canvas.matchAll(/padding-block-end: var\(--shell-bottom-clearance\);/g)].length,
		2,
	);
	// The Ribbon stands on the bar, and the clearance counts the Ribbon.
	assert(
		read("../../feedback/styles/ribbon.css")
			.includes("inset-block-end: calc(var(--shell-bottom-clearance) - var(--ribbon-inset));"),
	);
});

test("bottom-nav: the blur rides the ::before underlay, so the bar is no containing block", () => {
	const css = read("bottom-nav.css");
	assertFalse(/backdrop-filter|background|filter|transform/.test(rule(css, ".ui-bottom-nav")));
	const plate = rule(css, ".ui-bottom-nav::before");
	assert(/position: absolute;/.test(plate) && /z-index: -1;/.test(plate));
});

test("shell bars: glass is the token layers alone, so one switch turns every bar solid", () => {
	for (const name of ["bottom-nav", "top-bar"]) {
		const css = read(`${name}.css`);
		const filters = [...css.matchAll(/(?<!-webkit-)backdrop-filter: ([^;]+);/g)].map((m) => m[1]);
		assert(filters.length > 0, name);
		assertEquals(filters.filter((f) => f !== "var(--glass-filter)"), [], name);
		assert(css.includes("background: var(--glass-chrome-bg);"), name);
		assert(css.includes("var(--glass-edge)"), name);
	}
});

test("top-bar: on a phone a long title shortens instead of widening the page", () => {
	const css = read("top-bar.css");
	const phone = css.slice(css.indexOf("@media (max-width: 767px)"));
	assert(/min-inline-size: 0;/.test(rule(phone, ".ui-app-shell--user .ui-shell-topbar")));
	assert(/min-inline-size: 0;/.test(rule(phone, ".ui-shell-topbar__phone")));
	for (const part of ["actions", "context"]) {
		const fixed = new RegExp(`\\.ui-shell-topbar__${part} \\{[^}]*flex: none;`);
		assert(fixed.test(phone), `${part}: controls never shrink for it`);
	}
});

test("bottom-nav: the current item is said by glyph and bar, never by ink alone", () => {
	const css = read("bottom-nav.css");
	const active = ".ui-bottom-nav__item--active";
	assertFalse(css.includes("ui-bottom-nav__label"), "the bar is icons alone");
	assert(/background: var\(--primary-ink\);/.test(rule(css, `${active}::before`)));
	assert(/color: var\(--primary-ink\);/.test(rule(css, active)));
	const forced = css.slice(css.indexOf("@media (forced-colors: active)"));
	assert(/background: Highlight;/.test(rule(forced, `${active}::before`)));
});

test("bottom-nav: a thumb's target, and still under reduced motion", () => {
	const css = read("bottom-nav.css");
	assert(/min-inline-size: 2\.75rem;/.test(rule(css, ".ui-bottom-nav__item")));
	assert(/animation: none;/.test(rule(css, ':root[data-motion="reduced"] .ui-bottom-nav__dot')));
});

test("scroll-away: the bar and all that hangs from it move on one clock", () => {
	const shell = read("app-shell.css");
	const phone = shell.slice(shell.indexOf("@media (max-width: 767px)"));
	// One value moves, and every pinned part is placed by it: nothing can stack or part.
	assert(/--shell-topbar-h: 0px;/.test(rule(phone, ".ui-app-shell[data-topbar-away]")));
	assert(
		/transition: var\(--transition-pinned\);/.test(
			rule(phone, ".ui-app-shell :is(.ui-shell-topbar, .ui-middle-nav__header)"),
		),
	);
	// The bar's row keeps its height while the bar is away, or the page would jump and scroll itself.
	assert(/grid-template-rows: var\(--shell-topbar-row-h\)/.test(shell));
	const bar = rule(read("top-bar.css"), ".ui-shell-topbar");
	assert(/block-size: var\(--shell-topbar-row-h\);/.test(bar));
	assert(/calc\(var\(--shell-topbar-h\) - var\(--shell-topbar-row-h\)\)/.test(bar));

	const tokens = read("../../styles/index.css");
	const pinned = /--transition-pinned:([^;]+);/.exec(tokens)?.[1] ?? "";
	assert(/inset-block-start var\(--dur-fast\)/.test(pinned), "a token both motion switches zero");
	assert(/background-color var\(--dur-slow\)/.test(pinned), "the theme change keeps its clock");
	for (
		const sheet of [
			"dock-tabs.css",
			"../../display/styles/data-table.css",
			"../../display/styles/reading-progress.css",
		]
	) {
		assert(read(sheet).includes("var(--transition-pinned)"), sheet);
	}
});

test("press feedback: a scale alone, and none under either reduced-motion switch", () => {
	const css = read("bottom-nav.css");
	const press = ".ui-bottom-nav__item:active .ui-bottom-nav__icon";
	assert(/transform: scale\(/.test(rule(css, press)));
	assertFalse(/padding|margin|inset|border-width|-size/.test(rule(css, press)));
	const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
	assert(/transform: none;/.test(rule(reduced, press)));
	assert(/transform: none;/.test(rule(css, `:root[data-motion="reduced"] ${press}`)));
});

test("shell frame: viewport units are logical, floors are small, pinned heights are dynamic", () => {
	const frame = ["app-shell", "bottom-nav", "middle-nav", "page-canvas", "shell-frame", "top-bar"];
	for (const name of frame) {
		const css = read(`${name}.css`);
		assertEquals(css.match(/\d[dsl]?v[wh]\b/g), null, `${name}.css: use vi / svb / dvb`);
		// An in-flow floor on the dynamic viewport lengthens the document as the browser bars move.
		assertFalse(/min-block-size:[^;]*\ddvb/.test(css), `${name}.css: a floor is svb`);
	}
	const tokens = read("../../styles/index.css");
	const sizes = [...tokens.matchAll(/--(?:overlay-[wh]|drawer)-?[a-z]*: (min\([^;]+);/g)];
	assertEquals(sizes.length, 9);
	assertEquals(sizes.filter((m) => /\d[dsl]?v[wh]\b/.test(m[1])).map((m) => m[0]), []);
});
