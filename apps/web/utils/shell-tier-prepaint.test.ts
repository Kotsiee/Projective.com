import { assertEquals } from "@std/assert";
import { SIDE_BY_SIDE_QUERY, STACKED_QUERY } from "@ui/core/viewport-segments.ts";
import { PHONE_QUERY, TABLET_QUERY } from "@ui/navigation/core/shell-tier.ts";
import { test } from "@projective/testing";
import {
	GUEST_NAV_PREPAINT_SCRIPT,
	LANE_PREPAINT_SCRIPT,
	SIDEBAR_PREPAINT_SCRIPT,
} from "./shell-tier-prepaint.ts";
import { LocalKeys } from "./storage-keys.ts";

/** `matchMedia` in a window where only `queries` match. */
const media = (queries: readonly string[]) => (query: string) => ({
	matches: queries.includes(query),
});

const storage = (stored: string | null) => ({
	getItem: (key: string) => key === LocalKeys.SIDEBAR_COLLAPSED ? stored : "wrong key",
});

function sidebar(stored: string | null, ...queries: string[]): string | undefined {
	const root = { dataset: {} as Record<string, string> };
	new Function("document", "localStorage", "matchMedia", SIDEBAR_PREPAINT_SCRIPT)(
		{ documentElement: root },
		storage(stored),
		media(queries),
	);
	return root.dataset.sidebar;
}

function guestNav(stored: string | null, ...queries: string[]): string | undefined {
	const root = { dataset: {} as Record<string, string> };
	new Function("document", "localStorage", "matchMedia", GUEST_NAV_PREPAINT_SCRIPT)(
		{ documentElement: root },
		{ getItem: (key: string) => key === LocalKeys.GUEST_NAV_COLLAPSED ? stored : "wrong key" },
		media(queries),
	);
	return root.dataset.guestNav;
}

/** Runs the lane's script, and answers what it left `data-sidebar` at. */
function lane(splitter: unknown, queries: readonly string[], stored: string | null = null) {
	const root = { dataset: {} as Record<string, string> };
	const script = {
		parentElement: { querySelector: (s: string) => s === ".ui-splitter" ? splitter : null },
	};
	new Function("document", "localStorage", "matchMedia", LANE_PREPAINT_SCRIPT)(
		{ currentScript: script, documentElement: root },
		storage(stored),
		media(queries),
	);
	return root.dataset.sidebar;
}

const fakeSplitter = (laneMode = "resizable") => {
	const vars = new Map<string, string>();
	return {
		vars,
		dataset: { laneMode, laneState: "compact", mode: "compact" } as Record<string, string>,
		style: { setProperty: (name: string, value: string) => vars.set(name, value) },
	};
};

test("sidebar pre-paint: the remembered width, the slim rail by default and always on a tablet", () => {
	assertEquals(sidebar("0"), "expanded");
	assertEquals(sidebar("1"), "collapsed");
	assertEquals(sidebar(null), "collapsed");
	assertEquals(sidebar("0", TABLET_QUERY), "collapsed");
});

test("sidebar pre-paint: beside a fold the rail is open, whatever is remembered", () => {
	for (const fold of [SIDE_BY_SIDE_QUERY, STACKED_QUERY]) {
		assertEquals(sidebar("1", fold, PHONE_QUERY), "expanded");
		assertEquals(sidebar(null, fold, TABLET_QUERY), "expanded");
	}
});

test("guest panel pre-paint: the remembered width, open by default and always closed on a tablet", () => {
	assertEquals(guestNav("0"), "expanded");
	assertEquals(guestNav("1"), "collapsed");
	assertEquals(guestNav(null), "expanded");
	assertEquals(guestNav(null, TABLET_QUERY), "collapsed");
	assertEquals(guestNav("0", TABLET_QUERY), "collapsed");
});

test("lane pre-paint: a tablet's lane is its rail before the island revives", () => {
	const splitter = fakeSplitter();
	assertEquals(lane(splitter, [TABLET_QUERY]), undefined);
	assertEquals(splitter.dataset, {
		laneMode: "resizable",
		laneState: "rail",
		mode: "collapsed",
	});
	assertEquals([...splitter.vars], [["--lane-band-min", "56px"], ["--shell-lane-w", "56px"]]);
});

test("lane pre-paint: any other width keeps what the server drew", () => {
	const splitter = fakeSplitter();
	lane(splitter, []);
	assertEquals(splitter.dataset.laneState, "compact");
	assertEquals(splitter.vars.size, 0);
	lane(null, [TABLET_QUERY]);
});

test("lane pre-paint: beside a fold the lane is open and the rail goes back to its own width", () => {
	const splitter = fakeSplitter();
	assertEquals(lane(splitter, [SIDE_BY_SIDE_QUERY, TABLET_QUERY], "0"), "collapsed");
	assertEquals(splitter.dataset, { laneMode: "resizable", laneState: "open", mode: "full" });
	assertEquals([...splitter.vars], [["--lane-band-min", "260px"]]);
	assertEquals(lane(fakeSplitter(), [STACKED_QUERY], "0"), "expanded");
	assertEquals(lane(fakeSplitter(), [STACKED_QUERY], "1"), "collapsed");
});

test("lane pre-paint: beside a fold a phone's lane and an icon-rail lane leave the pane to the rail", () => {
	const phone = fakeSplitter();
	assertEquals(lane(phone, [SIDE_BY_SIDE_QUERY, PHONE_QUERY]), undefined);
	const wallet = fakeSplitter("fixed-rail");
	assertEquals(lane(wallet, [SIDE_BY_SIDE_QUERY, TABLET_QUERY]), undefined);
	for (const { dataset, vars } of [phone, wallet]) {
		assertEquals([dataset.laneState, vars.size], ["compact", 0]);
	}
});
