import { assertEquals } from "@std/assert";
import { benchRehire, joinWindowAt, percentDone } from "./metrics.ts";
import { test } from "@projective/testing";

/** The command center's own derived figures. */

const START = Date.parse("2026-11-30T15:00:00.000Z");
const END = START + 60 * 60_000;
const MIN = 60_000;

// #region Join window
test("the join opens the lead minutes before the start and closes at the end", () => {
	assertEquals(joinWindowAt(START, END, 10, START - 11 * MIN), {
		opensAt: START - 10 * MIN,
		isWithin: false,
	});
	assertEquals(joinWindowAt(START, END, 10, START - 10 * MIN).isWithin, true);
	assertEquals(joinWindowAt(START, END, 10, START + 30 * MIN).isWithin, true);
	assertEquals(joinWindowAt(START, END, 10, END).isWithin, false);
});

test("a lead of zero opens at the start; a negative lead reads as zero", () => {
	assertEquals(joinWindowAt(START, END, 0, START - 1).isWithin, false);
	assertEquals(joinWindowAt(START, END, -5, START).opensAt, START);
});
// #endregion

// #region Bench
test("re-hire counts who was engaged twice or more, as a whole percentage", () => {
	assertEquals(benchRehire([{ engagements: 1 }, { engagements: 2 }, { engagements: 5 }]), {
		size: 3,
		rehired: 2,
		rehireRatePct: 67,
	});
});

test("an empty bench reads 0%, never a division by nothing", () => {
	assertEquals(benchRehire([]), { size: 0, rehired: 0, rehireRatePct: 0 });
});
// #endregion

// #region Completeness
test("a percentage of nothing is null; otherwise rounded and clamped", () => {
	assertEquals(percentDone(0, 0), null);
	assertEquals(percentDone(2, 3), 67);
	assertEquals(percentDone(5, 5), 100);
	assertEquals(percentDone(7, 5), 100);
});
// #endregion
