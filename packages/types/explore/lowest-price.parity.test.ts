/**
 * lowest-price.parity — the ONE fenced "From" floor (`lowestActivePrice`, Decision #338 ruling
 * P5 (e)) held to a fixture: the explore card prints it and the price sort and filter rank on it, so
 * a freelancer is never listed at one floor and sorted at another.
 */
import { assertEquals } from "@std/assert";
import { lowestActivePrice } from "./items.ts";
import { test } from "@projective/testing";

/** Prices → the floor, worked by hand. */
const ROWS: readonly [readonly number[], number | null][] = [
	// No prices, no floor.
	[[], null],
	// Fewer than four: the spread is unreliable, so the raw minimum.
	[[0], 0],
	[[5], 5],
	[[9, 3], 3],
	[[10, 12, 11], 10],
	[[1, 900, 950], 1],
	// Four or more: Q1 − 1.5·IQR fences off a low outlier.
	[[40, 41, 42, 43], 40],
	[[1, 100, 101, 102, 103], 100],
	[[5, 5, 5, 5], 5],
	[[2, 1_000, 1_010, 1_020, 1_030, 1_040], 1_000],
	// Nothing below the fence: the minimum stands.
	[[10, 20, 30, 40], 10],
];

for (const [prices, floor] of ROWS) {
	test(`lowestActivePrice([${prices}]) is ${floor}`, () => {
		assertEquals(lowestActivePrice(prices), floor);
	});
}

test("the floor never reorders its input", () => {
	const prices = [103, 1, 101, 100, 102];
	lowestActivePrice(prices);
	assertEquals(prices, [103, 1, 101, 100, 102]);
});
