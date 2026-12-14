import { assert, assertEquals } from "@std/assert";
import {
	HOME_BODY_PARTIAL,
	HOME_NAV_EVENT,
	HOME_NAV_START_EVENT,
	homeIslandKey,
	homeStamp,
	homeTabLabel,
	homeTabOf,
} from "./home-nav.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

/**
 * home-nav.test — `/home`'s in-place tab swap (Decision #704): the addresses the swap host owns, the
 * per-request island keys, the channel's event names, and a source gate that every island the tab
 * views render inside the swapped body takes the request's key (Decision #51).
 */

// #region Addresses
test("home-nav: the three tab addresses are Home's to swap, and nothing else", () => {
	assertEquals(homeTabOf("/home"), "overview");
	assertEquals(homeTabOf("/home/"), "overview");
	assertEquals(homeTabOf("/home/activity"), "activity");
	assertEquals(homeTabOf("/home/analytics/"), "analytics");
	for (const path of ["/", "/homes", "/home/settings", "/settings", "/wallet", "/notifications"]) {
		assertEquals(homeTabOf(path), null, path);
	}
});

test("home-nav: an arrival is announced by the tab's own name", () => {
	assertEquals(homeTabLabel("overview"), "Overview");
	assertEquals(homeTabLabel("activity"), "Activity");
	assertEquals(homeTabLabel("analytics"), "Analytics");
});
// #endregion

// #region Keys and channel
test("home-nav: each render takes a fresh stamp, and an island's key carries it and its part", () => {
	const a = homeStamp();
	const b = homeStamp();
	assert(a !== b);
	assertEquals(homeIslandKey(a, "nav"), `${a}:nav`);
	assert(homeIslandKey(a, "nav") !== homeIslandKey(a, "readiness"), "siblings never share a key");
	assertEquals(homeIslandKey(null, "nav"), undefined);
});

test("home-nav: one partial, and the channel's two events", () => {
	assertEquals(HOME_BODY_PARTIAL, "home-body");
	assertEquals(HOME_NAV_EVENT, "pj:home-nav");
	assertEquals(HOME_NAV_START_EVENT, "pj:home-nav-start");
});
// #endregion

// #region Source gate
/** The islands a tab view renders inside the body: Home's own, Discovery's strip, and the ui islands. */
const ISLAND_TAGS = [
	"MoneyView",
	"ScrollRail",
	"HomeSeriesChart",
	"HomeMoneyChart",
	"HomeReachChart",
	"HomeTabStrip",
	"HomeSetupStrip",
	"DiscoveryScoreStrip",
];

const VIEWS = [
	"HomeOverviewView.tsx",
	"HomeActivityView.tsx",
	"HomeAnalyticsView.tsx",
	"HomeReadinessSlot.tsx",
];

test("home-nav: every island inside the swapped body takes the request's key (Decision #51)", () => {
	const misses: string[] = [];
	let found = 0;
	for (const view of VIEWS) {
		const src = readFileSync(new URL(`../components/${view}`, import.meta.url), "utf8");
		for (const tag of ISLAND_TAGS) {
			for (const match of src.matchAll(new RegExp(`<${tag}\\b([^>]*?)/?>`, "gs"))) {
				found++;
				if (!/\bkey=\{homeIslandKey\(/.test(match[1]) && !/\bkey=\{key\}/.test(match[1])) {
					misses.push(`${view}: <${tag}> at offset ${match.index}`);
				}
			}
		}
	}
	assert(found >= 12, `the gate read the views' islands (found ${found})`);
	assertEquals(misses, [], "an island in the body without the stamp's key");
});
// #endregion
