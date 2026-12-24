import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import type { ComponentChildren } from "preact";
import { signal } from "@preact/signals";
import { renderToString } from "preact-render-to-string";
import { test } from "@projective/testing";
import { LaneEmpty } from "./LaneChrome.tsx";
import { LaneFilterPopover } from "./LaneFilter.tsx";
import { LaneRow, MiddleLane } from "./MiddleLane.tsx";
import { MiddleNavSplitter, type MiddleNavSplitterProps } from "../islands/MiddleNavSplitter.tsx";

/**
 * MiddleLane, as the server sends it. One markup serves all four width states (the stylesheet lays it
 * out from the splitter's `data-lane-state`), so what is pinned here is what that depends on: the order
 * of the three zones and the footer, the names every folded control keeps, and the splitter's contract.
 */

const GLYPH = <svg />;
const noop = () => {};

/** Where each class first appears, in order; fails on one that is missing. */
function order(html: string, classes: string[]): number[] {
	return classes.map((name) => {
		const at = html.search(new RegExp(`class="(?:[^"]* )?${name}[ "]`));
		assert(at >= 0, `${name} is not in the markup`);
		return at;
	});
}

function assertInOrder(html: string, classes: string[]): void {
	const at = order(html, classes);
	assertEquals(at, [...at].sort((a, b) => a - b), classes.join(" → "));
}

const FULL = (
	<MiddleLane
		label="Projects"
		tabs={{
			label: "Project views",
			activeKey: "all",
			panelId: "projects-panel",
			onSelect: noop,
			items: [
				{ key: "all", label: "All projects", shortLabel: "All", icon: GLYPH },
				{ key: "saved", label: "Saved", icon: GLYPH, dot: true, hint: "3 new" },
			],
		}}
		context={<span class="x-context" />}
		search={<input class="x-search" />}
		tools={<button type="button" class="x-tool" />}
		filters={<button type="button" class="x-chip" />}
		footnote={<span class="x-meter" />}
		primary={{ label: "New project", shortLabel: "New", onClick: noop }}
		secondary={{ label: "Incoming requests", icon: GLYPH, count: 120, onClick: noop }}
		settings={{ href: "/settings" }}
		collapse={{ onToggle: noop, icon: GLYPH }}
	>
		<LaneRow label="Atlas" leading={GLYPH} href="/projects/prj-1" current />
	</MiddleLane>
);

// #region Anatomy
test("MiddleLane: tabs, context, search and chips lead, then the one body, then the footer", () => {
	assertInOrder(renderToString(FULL), [
		"ui-middle-lane__header",
		"ui-tabstrip",
		"ui-middle-lane__context",
		"ui-middle-lane__search",
		"ui-middle-lane__reopen",
		"ui-middle-lane__tools",
		"ui-middle-lane__filters",
		"ui-middle-lane__body",
		"ui-lane-row",
		"ui-middle-lane__footer",
		"ui-middle-lane__footnote",
		"ui-middle-lane__collapse",
		"ui-middle-lane__settings",
		"ui-middle-lane__secondary",
		"ui-middle-lane__primary",
	]);
});

test("MiddleLane: a zone with nothing in it is not drawn", () => {
	const html = renderToString(<MiddleLane label="Empty" />);
	assertStringIncludes(html, "ui-middle-lane__body");
	assertFalse(html.includes("ui-middle-lane__header"));
	assertFalse(html.includes("ui-middle-lane__footer"));
});

test("MiddleLane: the rail offers its search only where the lane can reopen on it", () => {
	const search = <input class="x-search" />;
	const reopens = renderToString(
		<MiddleLane label="Files" search={search} collapse={{ onToggle: noop, icon: GLYPH }} />,
	);
	assertStringIncludes(reopens, "ui-middle-lane__reopen");
	assertFalse(
		renderToString(<MiddleLane label="Files" search={search} />).includes("ui-middle-lane__reopen"),
	);
});

test("LaneFilterPopover: its trigger carries the number a narrow lane draws for the dot", () => {
	const html = (active: number) =>
		renderToString(<LaneFilterPopover open={signal(false)} active={active} icon={GLYPH} />);
	assertStringIncludes(html(3), '<span class="ui-lane-iconbtn__count" aria-hidden="true">3</span>');
	assertStringIncludes(html(3), 'aria-label="Filters (3 active)"');
	assertFalse(html(0).includes("ui-lane-iconbtn__count"));
});

test("MiddleLane: tabs that switch the body make it the tab panel the active tab names", () => {
	const html = renderToString(FULL);
	const body = html.match(/<div[^>]*ui-middle-lane__body[^>]*>/)?.[0] ?? "";
	assertStringIncludes(body, 'role="tabpanel"');
	assertStringIncludes(body, 'id="projects-panel"');
	assertStringIncludes(body, 'aria-labelledby="projects-panel-tab-all"');
	assertStringIncludes(html, 'id="projects-panel-tab-all"');
});

test("MiddleLane: tabs that switch the page beside the lane name that region, not the body", () => {
	const html = renderToString(
		<MiddleLane
			label="Catalogue"
			tabs={{
				label: "Views",
				activeKey: "listings",
				items: [
					{ key: "listings", label: "Listings", icon: GLYPH },
					{ key: "clients", label: "Clients", icon: GLYPH },
				],
				onSelect: noop,
				controls: "canvas",
			}}
		/>,
	);
	assertStringIncludes(html, 'aria-controls="canvas"');
	assertFalse(html.includes('role="tabpanel"'));
	assertFalse(html.includes('id="canvas"'));
});

test("MiddleLane: past three tabs the lane says so, for the open state to draw glyphs", () => {
	const lane = (count: number) =>
		renderToString(
			<MiddleLane
				label="Catalogue"
				tabs={{
					label: "Views",
					activeKey: "0",
					items: Array.from(
						{ length: count },
						(_, i) => ({ key: String(i), label: `View ${i}`, icon: GLYPH }),
					),
					onSelect: noop,
				}}
			/>,
		);
	assertFalse(lane(3).includes("data-many-tabs"));
	assertStringIncludes(lane(4), 'data-many-tabs="true"');
});

test("MiddleLane: link tabs are links, and the page's own tab says so", () => {
	const html = renderToString(
		<MiddleLane
			label="Files"
			tabs={{
				label: "File views",
				activeKey: "all",
				items: [
					{ key: "all", label: "Browse", icon: GLYPH, href: "/files" },
					{ key: "bought", label: "Bought", icon: GLYPH, href: "/files/bought" },
				],
			}}
		/>,
	);
	assert(/<a[^>]*href="\/files"[^>]*aria-current="page"/.test(html), html);
	assertFalse(html.includes('role="tabpanel"'));
});
// #endregion

// #region Footer
/** The opening tag of the footer button in `part`. */
function button(html: string, part: "primary" | "secondary" | "settings"): string {
	const from = html.indexOf(`class="ui-middle-lane__${part}"`);
	assert(from >= 0, `no ${part} action`);
	return html.slice(from).match(/<(?:a|button)[^>]*>/)?.[0] ?? "";
}

test("MiddleLane: each footer action wears its tier and keeps its full name in every state", () => {
	const html = renderToString(FULL);
	const [primary, secondary, settings] = (["primary", "secondary", "settings"] as const)
		.map((part) => button(html, part));

	assertStringIncludes(primary, "ui-button--primary ui-button--filled");
	assertStringIncludes(primary, 'aria-label="New project"');
	assertStringIncludes(secondary, "ui-button--structural");
	assertStringIncludes(secondary, "ui-button--icon-only");
	assertStringIncludes(secondary, 'aria-label="Incoming requests, 120"');
	assertStringIncludes(settings, "ui-button--text");
	assertStringIncludes(settings, 'href="/settings"');
	assertStringIncludes(settings, 'aria-label="Settings"');
	for (const tag of [primary, secondary, settings]) {
		assertStringIncludes(tag, "ui-button--rounded");
		assertStringIncludes(tag, "ui-middle-lane__action");
	}
	assertStringIncludes(html, '<span class="ui-button__badge">99+</span>');
});

test("MiddleLane: a locked action stays in place, disabled", () => {
	const locked = { onClick: noop, lockedReason: "This location is read-only" };
	const html = renderToString(
		<MiddleLane
			label="Files"
			primary={{ label: "Upload", ...locked }}
			secondary={{ label: "New folder", icon: GLYPH, ...locked }}
		/>,
	);
	assertEquals(html.match(/<button[^>]*\sdisabled/g)?.length, 2, html);
});

test("MiddleLane: an action opens a menu, or an overlay of the consumer's own", () => {
	const html = renderToString(
		<MiddleLane
			label="Files"
			primary={{ label: "Upload", menu: { open: signal(false), items: [] } }}
			secondary={{
				label: "New folder",
				icon: GLYPH,
				popup: { triggerRef: { current: null }, kind: "dialog", expanded: false, controls: "nf" },
			}}
		/>,
	);
	assertStringIncludes(button(html, "primary"), 'aria-haspopup="menu"');
	assertStringIncludes(button(html, "primary"), 'aria-expanded="false"');
	assertStringIncludes(button(html, "secondary"), 'aria-haspopup="dialog"');
	assertStringIncludes(button(html, "secondary"), 'aria-controls="nf"');
});

test("MiddleLane: a count of zero draws no badge, and a pressed toggle says it is on", () => {
	const html = renderToString(
		<MiddleLane
			label="Projects"
			secondary={{ label: "Requests", icon: GLYPH, count: 0, pressed: true, onClick: noop }}
		/>,
	);
	assertFalse(html.includes("ui-button__badge"));
	assertStringIncludes(button(html, "secondary"), 'aria-label="Requests"');
	assertStringIncludes(button(html, "secondary"), 'aria-pressed="true"');
});
// #endregion

// #region Row and empty state
test("LaneRow: a row keeps its avatar in the compact state only when asked to", () => {
	const row = (compactLeading?: boolean) =>
		renderToString(
			<LaneRow label="Atlas" leading={GLYPH} href="/teams/atlas" compactLeading={compactLeading} />,
		);
	assertStringIncludes(row(true), 'data-compact-leading="true"');
	assert(!row().includes("data-compact-leading"));
});

test("LaneRow: a row is one press target, with its controls beside it and never inside", () => {
	const html = renderToString(
		<LaneRow
			label="Atlas"
			leading={GLYPH}
			subtitle="Discovery"
			count={4}
			hint="4 unread"
			onClick={noop}
			pressed
			actions={<button type="button" class="x-menu" />}
		/>,
	);
	assert(
		html.indexOf("x-menu") > html.indexOf("</button>"),
		"the row's controls nest in its button",
	);
	assertStringIncludes(html, 'aria-pressed="true"');
	assertStringIncludes(html, 'role="img" aria-label="4 unread"');
});

test("LaneEmpty is the shared empty state at its lane size", () => {
	const html = renderToString(<LaneEmpty title="No projects" note="Start one." icon={GLYPH} />);
	assertStringIncludes(html, 'class="ui-empty ui-empty--xs ui-lane-empty" role="status"');
	assertStringIncludes(html, '<p class="ui-empty__description">Start one.</p>');
});
// #endregion

// #region Splitter
const splitter = (props: MiddleNavSplitterProps & { children?: ComponentChildren }): string =>
	renderToString(<MiddleNavSplitter {...props} />).match(/^<div[^>]*>/)?.[0] ?? "";

test("MiddleNavSplitter: the first byte names the width state and the legacy density", () => {
	for (
		const [initial, width, state, mode] of [
			[56, 56, "rail", "collapsed"],
			[200, 200, "compact", "compact"],
			[280, 280, "open", "full"],
			[328, 328, "expanded", "full"],
			[560, 420, "expanded", "full"],
			[120, 180, "compact", "compact"],
		] as const
	) {
		const root = splitter({ initial });
		assertStringIncludes(root, `data-lane-state="${state}"`);
		assertStringIncludes(root, `data-mode="${mode}"`);
		assertStringIncludes(root, `--shell-lane-w:${width}px`);
	}
});

test("MiddleNavSplitter: the server draws no drawer, which only a tablet's browser can ask for", () => {
	const html = renderToString(<MiddleNavSplitter initial={280} collapseEventName="lane" />);
	assertFalse(html.includes("data-lane-drawer"));
	assertFalse(html.includes("ui-splitter__scrim"));
});

test("MiddleNavSplitter: a fixed rail is 56px whatever was stored, with nothing to drag", () => {
	const html = renderToString(<MiddleNavSplitter mode="fixed-rail" initial={300} />);
	assertStringIncludes(html, 'data-lane-state="rail"');
	assertStringIncludes(html, 'data-lane-mode="fixed-rail"');
	assertStringIncludes(html, "--shell-lane-w:56px");
	assertFalse(html.includes('role="separator"'));
});
// #endregion
