/**
 * The phone header's two openers and what they reach (DESIGN_SYSTEM.md §D.3): Search uncovers the one
 * search form the desktop draws, and Create lists the same options as the desktop's menu, each of which
 * the page's create host answers.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { readFileSync } from "node:fs";
import { renderToString } from "preact-render-to-string";
import { PERSONAL_MEMBER_CONTEXT, type UserContext } from "@projective/types/auth";
import { test } from "@projective/testing";
import { createMenuOptions } from "@web/features/shell/core/actions-model.ts";
import { createClickRequest } from "@web/features/shell/core/create-request.ts";
import NavSearchBar from "./NavSearchBar.island.tsx";

const source = (path: string): string =>
	readFileSync(new URL(path, import.meta.url), "utf8").replaceAll("\r\n", "\n");

const seller: UserContext = {
	...PERSONAL_MEMBER_CONTEXT,
	isClient: false,
	isFreelancer: true,
	belongsToTeam: false,
	belongsToBusiness: false,
	businessHeadroom: true,
};

test("search: one form at every width, closed on arrival, with its opener and its way back", () => {
	const html = renderToString(<NavSearchBar />);
	assertEquals(html.split('role="search"').length - 1, 1);
	assert(
		/<button[^>]*shell-search__trigger[^>]*aria-label="Search"[^>]*aria-expanded="false"/.test(
			html,
		),
	);
	assert(/<button[^>]*shell-search__back[^>]*aria-label="Close search"/.test(html));
	assertFalse(html.includes("data-expanded"));
});

test("header: it scrolls away exactly where the bottom bar stays, so a way out is always on screen", () => {
	const shell = source("../components/UserShell.tsx");
	assert(/const bottomBar = !focus && header\.bottomBar;/.test(shell));
	assert(/phone=\{\{ [^}]*scrollAway: bottomBar \}\}/.test(shell));
	assert(/\{bottomBar \? <MobileNav /.test(shell));
	assertEquals(source("./ShellHost.island.tsx").match(/bindScrollAwayBar\(\)/g)?.length, 1);
});

/*
 * A sideways drag over the bar or a top-level page belongs to the browser's own back gesture, to a
 * carousel or to a sheet. The bar's tabs therefore change by tap and nothing in the chrome listens for a
 * drag; a control that already steps by swipe (`TabStrip`, a gallery, a wallet card) keeps it to itself.
 */
test("bottom bar: tabs change by tap; nothing in the shell's chrome listens for a drag", () => {
	const chrome = [
		"../../../../../packages/ui/navigation/components/BottomNav.tsx",
		"../../../../../packages/ui/navigation/components/ShellTopBar.tsx",
		"../../../../../packages/ui/navigation/components/AppShell.tsx",
		"../../../../../packages/ui/navigation/core/scroll-away.ts",
		"../components/UserShell.tsx",
		"../components/ShellSheet.tsx",
		"./MobileNav.island.tsx",
		"./ShellHost.island.tsx",
	];
	const drag =
		/on(?:Touch|Pointer|Mouse|Drag)[A-Z]|["'](?:touch|pointer|mouse|drag)[a-z]+["']|swipe/i;
	for (const path of chrome) {
		const code = source(path).replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "");
		assertEquals(drag.exec(code)?.[0], undefined, path);
	}
});

test("create: a plain press on any option is answered in place, never by a page load", () => {
	const options = createMenuOptions(seller);
	assertEquals(options.map((o) => o.key), ["project", "team", "business", "service", "product"]);
	const origin = "https://projective.test";
	const press = (href: string) =>
		createClickRequest({
			href: new URL(href, origin).href,
			origin,
			target: "",
			download: false,
			button: 0,
			modified: false,
			defaultPrevented: false,
		});
	assertEquals(
		options.map((o) => press(o.href)?.entity),
		["project", "team", "business", "listing", "listing"],
	);
});

test("create: the menu and the sheet draw the same options", () => {
	const tray = source("./HeaderTray.island.tsx");
	assertEquals(tray.match(/createMenuOptions\(/g)?.length, 1);
	assertEquals(tray.match(/createOptions\.map\(/g)?.length, 2);
	assert(/<ShellSheet\s+open=\{createOpen\}\s+title="Create"/.test(tray));
});

test("create: the host waits for the sheet to close, so focus returns to the header and not to a gone row", () => {
	assert(source("./CreateHost.island.tsx").includes(`closest('[role="menu"], .shell-sheet')`));
	assert(/class="[^"]*\bshell-sheet\b/.test(source("../components/ShellSheet.tsx")));
});
