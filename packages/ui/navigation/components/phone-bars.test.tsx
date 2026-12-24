/**
 * The phone's two bars, rendered (DESIGN_SYSTEM.md §D.3): how the bottom bar says where the reader is,
 * and what the top bar holds in each of its modes.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { renderToString } from "preact-render-to-string";
import { test } from "@projective/testing";
import { BottomNav } from "./BottomNav.tsx";
import { PHONE_ACTIONS_ID, ShellTopBar } from "./ShellTopBar.tsx";

// #region Bottom bar
const outline = (name: string) => <svg data-glyph={`${name}-outline`} />;
const solid = (name: string) => <svg data-glyph={`${name}-solid`} />;

const bar = renderToString(
	<BottomNav
		items={[
			{
				label: "Home",
				href: "/home",
				icon: outline("home"),
				activeIcon: solid("home"),
				active: true,
			},
			{
				label: "Explore",
				href: "/explore",
				icon: outline("explore"),
				activeIcon: solid("explore"),
			},
			{
				label: "Menu",
				onPress: () => {},
				expanded: false,
				icon: outline("menu"),
				active: true,
				dot: true,
				dotLabel: "has new items",
			},
		]}
	/>,
);

test("BottomNav: only the current item is filled in, and it says so to assistive tech too", () => {
	assert(bar.includes("home-solid"));
	assertFalse(bar.includes("home-outline"));
	assert(bar.includes("explore-outline"));
	assertFalse(bar.includes("explore-solid"));
	assert(/<a href="\/home"[^>]*aria-current="page"/.test(bar));
	assertFalse(/<a href="\/explore"[^>]*aria-current/.test(bar));
});

test("BottomNav: an item with no filled glyph keeps its outline and its other signs", () => {
	assert(bar.includes("menu-outline"));
	assert(/<button[^>]*ui-bottom-nav__item--active[^>]*aria-haspopup="dialog"[^>]*>/.test(bar));
});

test("BottomNav: icons alone to look at, and every item still has its name", () => {
	const items = bar.match(/<(a|button)[^>]*>.*?<\/\1>/g) ?? [];
	assertEquals(items.length, 3);
	const names = items.map((item) => /ui-visually-hidden">([^<]*)</.exec(item)?.[1]);
	assertEquals(names, ["Home", "Explore", "Menu — has new items"]);
	const seen = bar.replace(/<span class="ui-visually-hidden">[^<]*<\/span>/g, "");
	assertEquals(seen.replace(/<[^>]+>/g, "").trim(), "");
});

test("BottomNav: a dot is spoken, and never a number", () => {
	assert(bar.includes("has new items"));
	assertFalse(/\d/.test(bar.replace(/<[^>]+>/g, "")));
});
// #endregion

// #region Top bar
test("ShellTopBar: a top-level page keeps the bar's actions and has no slot for the page's", () => {
	const html = renderToString(
		<ShellTopBar brand="Brand" phone={{ mode: "top", lead: <b>Workspace</b> }}>Tray</ShellTopBar>,
	);
	assert(html.includes('data-phone="top"') && html.includes("data-phone-lead"));
	assert(html.includes("Workspace") && html.includes("Tray"));
	assertFalse(html.includes(PHONE_ACTIONS_ID));
});

test("ShellTopBar: a drill-down opens one empty slot for the page's own actions", () => {
	const html = renderToString(
		<ShellTopBar brand="Brand" phone={{ mode: "drill", lead: <b>Files</b> }}>Tray</ShellTopBar>,
	);
	assert(html.includes('data-phone="drill"'));
	assertEquals(html.split(`id="${PHONE_ACTIONS_ID}"`).length - 1, 1);
	assert(new RegExp(`id="${PHONE_ACTIONS_ID}"></div>`).test(html));
});

test("ShellTopBar: the bar scrolls away only where the page asks for it", () => {
	const draw = (scrollAway?: boolean) =>
		renderToString(
			<ShellTopBar brand="Brand" phone={{ mode: "drill", lead: <b>Files</b>, scrollAway }}>
				Tray
			</ShellTopBar>,
		);
	assert(draw(true).includes("data-scroll-away"));
	assertFalse(draw(false).includes("data-scroll-away"));
	assertFalse(draw().includes("data-scroll-away"));
});

test("ShellTopBar: with no phone arrangement the bar is the desktop's at every width", () => {
	const html = renderToString(<ShellTopBar brand="Brand">Tray</ShellTopBar>);
	assertFalse(/data-phone|ui-shell-topbar__(?:phone|context)/.test(html));
});
// #endregion
