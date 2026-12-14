import { assertEquals } from "@std/assert";
import { hasMyReaction, withMyReaction } from "./message-reactions.ts";
import { test } from "@projective/testing";

/**
 * The reaction bucket a press draws (COMMS MS5): the viewer joins or leaves a bucket, an empty bucket
 * goes, and a press that changes nothing returns the same buckets — so the rollback of a refused press
 * draws exactly what was there before it.
 */

const BOTH = [{ emoji: "👍", count: 2, mine: true }, { emoji: "🎉", count: 1, mine: false }];

test("withMyReaction: joining a bucket, or opening one", () => {
	assertEquals(withMyReaction(BOTH, "🎉", true), [
		{ emoji: "👍", count: 2, mine: true },
		{ emoji: "🎉", count: 2, mine: true },
	]);
	assertEquals(withMyReaction([], "✅", true), [{ emoji: "✅", count: 1, mine: true }]);
});

test("withMyReaction: leaving a bucket, and an empty bucket goes", () => {
	assertEquals(withMyReaction(BOTH, "👍", false), [
		{ emoji: "👍", count: 1, mine: false },
		{ emoji: "🎉", count: 1, mine: false },
	]);
	assertEquals(withMyReaction([{ emoji: "👀", count: 1, mine: true }], "👀", false), []);
});

test("withMyReaction: a press that changes nothing changes nothing", () => {
	assertEquals(withMyReaction(BOTH, "👍", true), BOTH);
	assertEquals(withMyReaction(BOTH, "🎉", false), BOTH);
	assertEquals(withMyReaction(BOTH, "😂", false), BOTH);
});

test("withMyReaction: a press and its rollback draw what was there", () => {
	for (const emoji of ["👍", "🎉", "😂"]) {
		const next = !hasMyReaction(BOTH, emoji);
		assertEquals(withMyReaction(withMyReaction(BOTH, emoji, next), emoji, !next), BOTH, emoji);
	}
});
