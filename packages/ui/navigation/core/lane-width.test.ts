import { assert, assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import {
	LANE_BANDS,
	LANE_DEFAULT_WIDTH,
	LANE_STATES,
	LANE_WIDTH_RANGE,
	laneDensityOf,
	laneDrawerWidth,
	laneStateOf,
	snapLaneWidth,
	stepLaneWidth,
} from "./lane-width.ts";

test("lane width — the four bands and the hard cap", () => {
	assertEquals(LANE_BANDS, {
		rail: { min: 56, max: 56 },
		compact: { min: 180, max: 239 },
		open: { min: 260, max: 300 },
		expanded: { min: 320, max: 420 },
	});
	assertEquals(LANE_WIDTH_RANGE, { min: 56, max: 420 });
	assertEquals(laneStateOf(LANE_DEFAULT_WIDTH), "open");
});

test("lane width — a width inside a band is kept", () => {
	for (const width of [56, 180, 200, 239, 260, 280, 300, 320, 400, 420]) {
		assertEquals(snapLaneWidth(width), width);
	}
});

test("lane width — between 56 and 180 the lane shuts or goes compact, never anything between", () => {
	for (let raw = 57; raw < 180; raw++) {
		assertEquals(snapLaneWidth(raw), raw < 118 ? 56 : 180, String(raw));
	}
});

test("lane width — the other gaps snap to the nearer edge, a tie to the wider", () => {
	assertEquals([240, 249, 250, 259].map(snapLaneWidth), [239, 239, 260, 260]);
	assertEquals([301, 309, 310, 319].map(snapLaneWidth), [300, 300, 320, 320]);
});

test("lane width — anything past the ends is clamped, and fractions round first", () => {
	assertEquals([-40, 0, 55].map(snapLaneWidth), [56, 56, 56]);
	assertEquals([421, 560, 9000].map(snapLaneWidth), [420, 420, 420]);
	assertEquals([239.4, 312.6, 319.5].map(snapLaneWidth), [239, 320, 320]);
});

test("lane width — every number has one state, and snapping never changes it", () => {
	for (let raw = 0; raw <= 700; raw++) {
		const width = snapLaneWidth(raw);
		const state = laneStateOf(raw);
		assertEquals(state, laneStateOf(width), String(raw));
		assert(width >= LANE_BANDS[state].min && width <= LANE_BANDS[state].max, String(raw));
		assertEquals(snapLaneWidth(width), width, String(raw));
	}
});

test("lane width — the arrow keys cross every gap in both directions", () => {
	const walk = (from: number, delta: number): number[] => {
		const seen = [from];
		for (let at = from; seen.length < 100;) {
			const next = stepLaneWidth(at, delta);
			if (next === at) break;
			seen.push(at = next);
		}
		return seen;
	};
	const up = walk(LANE_WIDTH_RANGE.min, 16);
	const down = walk(LANE_WIDTH_RANGE.max, -16);
	assertEquals(up.at(-1), LANE_WIDTH_RANGE.max);
	assertEquals(down.at(-1), LANE_WIDTH_RANGE.min);
	for (const path of [up, down]) {
		assertEquals([...new Set(path.map(laneStateOf))].sort(), [...LANE_STATES].sort());
	}
});

test("lane width — a drawer opens at the reader's own width, or the default over a rail or compact lane", () => {
	for (const width of [56, 180, 239]) assertEquals(laneDrawerWidth(width), LANE_DEFAULT_WIDTH);
	for (const width of [260, 300, 320, 420]) assertEquals(laneDrawerWidth(width), width);
});

test("lane width — the density an unmigrated lane reads", () => {
	assertEquals(LANE_STATES.map(laneDensityOf), ["collapsed", "compact", "full", "full"]);
});
