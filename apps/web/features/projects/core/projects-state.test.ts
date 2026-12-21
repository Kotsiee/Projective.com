import { assertEquals } from "@std/assert";
import {
	DEFAULT_PROJECT_PARAMS,
	isFeedNarrowed,
	laneFilterCount,
	parseProjectParams,
	popoverActiveCount,
	toSearchParams,
} from "./projects-state.ts";
import { test } from "@projective/testing";

test("projects-state: a bare query reads the default sort in its natural direction", () => {
	const p = parseProjectParams("");
	assertEquals(p.sort, "recent");
	assertEquals(p.dir, "desc");
	assertEquals(toSearchParams(p).toString(), "");
});

test("projects-state: a sort with no dir opens in that sort's natural direction", () => {
	assertEquals(parseProjectParams("sort=alphabetical").dir, "asc");
	assertEquals(parseProjectParams("sort=priority").dir, "desc");
});

test("projects-state: dir is serialised only when it departs from the natural direction", () => {
	assertEquals(toSearchParams({ ...DEFAULT_PROJECT_PARAMS, dir: "desc" }).toString(), "");
	assertEquals(toSearchParams({ ...DEFAULT_PROJECT_PARAMS, dir: "asc" }).toString(), "dir=asc");
	assertEquals(
		toSearchParams({ ...DEFAULT_PROJECT_PARAMS, sort: "alphabetical", dir: "asc" }).toString(),
		"sort=alphabetical",
	);
});

test("projects-state: sort and dir round-trip through the URL", () => {
	for (const qs of ["sort=alphabetical&dir=desc", "dir=asc", "sort=priority&dir=asc"]) {
		const p = parseProjectParams(qs);
		assertEquals(parseProjectParams(toSearchParams(p)), p);
	}
});

test("projects-state: an unknown dir falls back to the natural direction", () => {
	assertEquals(parseProjectParams("sort=alphabetical&dir=sideways").dir, "asc");
});

test("projects-state: a reversed sort counts as one active popover filter", () => {
	assertEquals(popoverActiveCount(DEFAULT_PROJECT_PARAMS), 0);
	assertEquals(popoverActiveCount({ ...DEFAULT_PROJECT_PARAMS, dir: "asc" }), 1);
	assertEquals(
		popoverActiveCount({ ...DEFAULT_PROJECT_PARAMS, sort: "alphabetical", dir: "desc" }),
		2,
	);
});

test("projects-state: the lane's filter count takes in the chips a narrow lane folds away", () => {
	assertEquals(laneFilterCount(DEFAULT_PROJECT_PARAMS), 0);
	assertEquals(
		laneFilterCount({
			...DEFAULT_PROJECT_PARAMS,
			statuses: ["active"],
			quick: ["starred", "unread"],
			involvement: "worker",
		}),
		4,
	);
});

test("projects-state: only what leaves projects out counts as narrowing", () => {
	assertEquals(isFeedNarrowed(DEFAULT_PROJECT_PARAMS), false);
	assertEquals(
		isFeedNarrowed({ ...DEFAULT_PROJECT_PARAMS, view: "engagements", sort: "alphabetical" }),
		false,
	);
	assertEquals(isFeedNarrowed({ ...DEFAULT_PROJECT_PARAMS, q: "atlas" }), true);
	assertEquals(isFeedNarrowed({ ...DEFAULT_PROJECT_PARAMS, involvement: "owner" }), true);
	assertEquals(isFeedNarrowed({ ...DEFAULT_PROJECT_PARAMS, quick: ["starred"] }), true);
});
