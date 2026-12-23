import { assert, assertEquals, assertStrictEquals, assertThrows } from "@std/assert";
import {
	assertBalancedSplit,
	boundaryAt,
	canMoveHandle,
	dragHandleTo,
	dragStack,
	formatSplitPercent,
	handleLabel,
	handleRange,
	handleStackAt,
	handleValueText,
	keyToSplit,
	nudgeHandle,
	sameShares,
	setHandle,
	SPLIT_TOTAL_BP,
	type SplitSegment,
	splitTotal,
	stackedHandle,
} from "./split-bar-model.ts";
import { test } from "@projective/testing";

/**
 * The split model is the only place `SplitBar` decides what a share becomes, so the invariant is
 * protected here rather than in a pointer handler: every output is integer basis points summing to
 * exactly 10 000, a handle only ever trades between its two neighbours, held segments never move, and
 * floors hold.
 */

// #region Fixtures
const seg = (key: string, bp: number, extra: Partial<SplitSegment> = {}): SplitSegment => ({
	key,
	label: key.toUpperCase(),
	bp,
	...extra,
});

const three = (): SplitSegment[] => [seg("a", 4250), seg("b", 4000), seg("c", 1750)];

/** A deterministic PRNG (mulberry32) so a failing random run reproduces. */
function rng(seed: number): () => number {
	let t = seed >>> 0;
	return () => {
		t = (t + 0x6d2b79f5) >>> 0;
		let r = Math.imul(t ^ (t >>> 15), 1 | t);
		r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
		return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
	};
}
// #endregion

// #region Invariant
test("sum stays exactly 10 000 over 10k random drags, nudges and keys", () => {
	const rand = rng(0x5b17);
	let split: readonly SplitSegment[] = [
		seg("a", 2000),
		seg("b", 2000, { min: 500 }),
		seg("c", 1500, { held: true }),
		seg("d", 2500),
		seg("e", 2000, { min: 1000 }),
	];
	const keys = [
		"ArrowLeft",
		"ArrowRight",
		"ArrowUp",
		"ArrowDown",
		"PageUp",
		"PageDown",
		"Home",
		"End",
	];
	for (let n = 0; n < 10_000; n++) {
		const index = Math.floor(rand() * (split.length - 1));
		const roll = rand();
		if (roll < 0.5) {
			split = dragHandleTo(split, index, rand() * 12_000 - 1_000);
		} else if (roll < 0.75) {
			split = nudgeHandle(split, index, Math.round(rand() * 6_000 - 3_000));
		} else {
			const key = keys[Math.floor(rand() * keys.length)];
			split = keyToSplit(split, index, { key, shiftKey: rand() < 0.3, rtl: rand() < 0.2 }) ?? split;
		}
		assertEquals(splitTotal(split), SPLIT_TOTAL_BP);
		for (const s of split) assert(Number.isInteger(s.bp) && s.bp >= (s.min ?? 0));
		assertEquals(split[2].bp, 1500, "held segment moved");
	}
});

test("assertBalancedSplit rejects drift, fractions and negatives", () => {
	assertBalancedSplit(three());
	assertThrows(() => assertBalancedSplit([seg("a", 5000), seg("b", 4999)]));
	assertThrows(() => assertBalancedSplit([seg("a", 5000.5), seg("b", 4999.5)]));
	assertThrows(() => assertBalancedSplit([seg("a", 10_100), seg("b", -100)]));
	assertThrows(() => assertBalancedSplit([]));
});

test("an unbalanced input (server drift) locks every handle rather than compounding it", () => {
	const drifted = [seg("a", 5000), seg("b", 4000)];
	assert(handleRange(drifted, 0).locked);
	assertStrictEquals(nudgeHandle(drifted, 0, 100), drifted);
});
// #endregion

// #region Neighbour-only moves
test("a handle trades only between its two neighbours", () => {
	const out = setHandle(three(), 0, 5000);
	assertEquals(out.map((s) => s.bp), [5000, 3250, 1750]);
	const out2 = setHandle(three(), 1, 1000);
	assertEquals(out2.map((s) => s.bp), [4250, 1000, 4750]);
});

test("dragHandleTo places the boundary absolutely and is idempotent", () => {
	const once = dragHandleTo(three(), 1, 9000);
	assertEquals(once.map((s) => s.bp), [4250, 4750, 1000]);
	assertEquals(boundaryAt(once, 1), 9000);
	const twice = dragHandleTo(once, 1, 9000);
	assertStrictEquals(twice, once);
	// Fractional pointer positions round to whole basis points.
	assertEquals(dragHandleTo(three(), 0, 3333.6).map((s) => s.bp), [3334, 4916, 1750]);
});

test("dragging past the pair clamps at the pair's ends", () => {
	assertEquals(dragHandleTo(three(), 0, -500).map((s) => s.bp), [0, 8250, 1750]);
	assertEquals(dragHandleTo(three(), 0, 99_999).map((s) => s.bp), [8250, 0, 1750]);
});
// #endregion

// #region Held + min
test("a held neighbour locks the handle on both sides and is never changed", () => {
	const split = [seg("a", 3000), seg("b", 3000, { held: true }), seg("c", 4000)];
	assert(handleRange(split, 0).locked);
	assert(handleRange(split, 1).locked);
	assertStrictEquals(setHandle(split, 0, 100), split);
	assertStrictEquals(dragHandleTo(split, 1, 9000), split);
	assertStrictEquals(keyToSplit(split, 0, { key: "End" }), split);
});

test("min floors clamp both neighbours", () => {
	const split = [seg("a", 5000, { min: 1000 }), seg("b", 5000, { min: 2500 })];
	const range = handleRange(split, 0);
	assertEquals([range.min, range.max, range.locked], [1000, 7500, false]);
	assertEquals(setHandle(split, 0, 0).map((s) => s.bp), [1000, 9000]);
	assertEquals(setHandle(split, 0, 10_000).map((s) => s.bp), [7500, 2500]);
});

test("floors that leave no room lock the handle", () => {
	const split = [seg("a", 5000, { min: 5000 }), seg("b", 5000, { min: 5000 })];
	assert(handleRange(split, 0).locked);
});
// #endregion

// #region Stacked handles
/** Shares in order, as segments a, b, c… */
const of = (...bps: number[]): SplitSegment[] =>
	bps.map((bp, i) => seg(String.fromCharCode(97 + i), bp));
const bps = (segments: readonly SplitSegment[]): number[] => segments.map((s) => s.bp);
/** Press at a boundary with a reach of 2% and move by `delta`. */
const dragFrom = (segments: readonly SplitSegment[], at: number, delta: number) => {
	const stack = handleStackAt(segments, { at, reach: 200 });
	return stack ? dragStack(segments, stack, delta) : { segments, index: null };
};

test("trailing 0% stages: the stack at the end opens towards the start", () => {
	// The topmost handle sits between two 0% stages and has no room at all: this is what used to stick.
	const split = of(10_000, 0, 0, 0);
	assert(handleRange(split, 2).locked);
	assertEquals(handleStackAt(split, { at: 10_000, reach: 200 }), { first: 0, last: 2 });
	const out = dragFrom(split, 10_000, -2500);
	assertEquals([bps(out.segments), out.index], [[7500, 2500, 0, 0], 0]);
	// Nothing lies past the end, so the same press dragged outwards moves nothing.
	assertStrictEquals(dragFrom(split, 10_000, 500).segments, split);
});

test("leading 0% stages: the stack at the start opens towards the end", () => {
	const out = dragFrom(of(0, 0, 0, 10_000), 0, 1200);
	assertEquals([bps(out.segments), out.index], [[0, 0, 1200, 8800], 2]);
});

test("0% stages in the middle: left takes the leftmost handle, right the rightmost", () => {
	const split = of(5000, 0, 0, 5000);
	const left = dragFrom(split, 5000, -1000);
	assertEquals([bps(left.segments), left.index], [[4000, 1000, 0, 5000], 0]);
	const right = dragFrom(split, 5000, 1000);
	assertEquals([bps(right.segments), right.index], [[5000, 0, 1000, 4000], 2]);
});

test("crossing back over the starting point hands over to the other side's handle", () => {
	const split = of(5000, 0, 0, 5000);
	const stack = handleStackAt(split, { at: 5000, reach: 200 });
	assert(stack);
	for (const [delta, want] of [[-900, 0], [-1, 0], [0, null], [1, 2], [900, 2]] as const) {
		const out = dragStack(split, stack, delta);
		assertEquals(out.index, want, String(delta));
		assertEquals(splitTotal(out.segments), SPLIT_TOTAL_BP);
	}
	assertStrictEquals(dragStack(split, stack, 0).segments, split);
});

test("every 0% stage can be dragged open one after another", () => {
	let split: readonly SplitSegment[] = of(10_000, 0, 0, 0);
	split = dragFrom(split, 10_000, -6000).segments;
	split = dragFrom(split, 10_000, -4000).segments;
	split = dragFrom(split, 10_000, -2000).segments;
	assertEquals(bps(split), [4000, 2000, 2000, 2000]);
});

test("a stage dragged shut to 0% can be dragged open again", () => {
	const shut = dragFrom(of(3000, 3000, 4000), 3000, 9000).segments;
	assertEquals(bps(shut), [6000, 0, 4000]);
	assertEquals(bps(dragFrom(shut, 6000, -3000).segments), [3000, 3000, 4000]);
});

test("a lone handle still trades both ways, and a press out of reach takes nothing", () => {
	assertEquals(bps(dragFrom(three(), 4300, 750).segments), [5000, 3250, 1750]);
	assertEquals(bps(dragFrom(three(), 4300, -250).segments), [4000, 4250, 1750]);
	assertEquals(handleStackAt(three(), { at: 6000, reach: 200 }), null);
	assertEquals(handleStackAt([seg("a", 10_000)], { at: 10_000, reach: 200 }), null);
});

test("grips within the tolerance are one stack; the nearest wins outside it", () => {
	const split = of(5000, 80, 4920);
	assertEquals(handleStackAt(split, { at: 5070, reach: 200, tolerance: 100 }), {
		first: 0,
		last: 1,
	});
	assertEquals(handleStackAt(split, { at: 5070, reach: 200 }), { first: 1, last: 1 });
	assertEquals(handleStackAt(split, { at: 5010, reach: 200 }), { first: 0, last: 0 });
});

test("a held stage in a stack never moves, and the free handles beside it still do", () => {
	const split = [seg("a", 5000), seg("b", 0), seg("c", 0, { held: true }), seg("d", 5000)];
	const stack = handleStackAt(split, { at: 5000, reach: 200 });
	assert(stack);
	assertEquals(bps(dragStack(split, stack, -700).segments), [4300, 700, 0, 5000]);
	// Towards the end only the held stage's handles remain, so nothing moves.
	assertEquals(stackedHandle(split, stack, 1), null);
	assertStrictEquals(dragStack(split, stack, 700).segments, split);
	const frozen = [seg("a", 5000, { held: true }), seg("b", 5000)];
	assertEquals(handleStackAt(frozen, { at: 5000, reach: 200 }), null);
	assert(!canMoveHandle(frozen, 0, -1));
});

test("the whole survives 5k random stacked drags over mostly 0% stages", () => {
	const rand = rng(0x57ac);
	let split: readonly SplitSegment[] = of(0, 0, 10_000, 0, 0, 0);
	for (let n = 0; n < 5000; n++) {
		const at = boundaryAt(split, Math.floor(rand() * (split.length - 1)));
		const next = dragFrom(split, at, Math.round(rand() * 20_000 - 10_000)).segments;
		assertEquals(splitTotal(next), SPLIT_TOTAL_BP);
		assert(next.every((s) => Number.isInteger(s.bp) && s.bp >= 0));
		split = next;
	}
});

test("sameShares compares the shares, not the arrays", () => {
	assert(sameShares(three(), three()));
	assert(!sameShares(three(), setHandle(three(), 0, 5000)));
	assert(!sameShares(three(), three().slice(1)));
});
// #endregion

// #region Keyboard
test("arrows step 1%, Shift 0.1%, Page 10%, Home/End to the floor/ceiling", () => {
	const k = (key: string, shiftKey = false, rtl = false) =>
		keyToSplit(three(), 0, { key, shiftKey, rtl })?.map((s) => s.bp);
	assertEquals(k("ArrowRight"), [4350, 3900, 1750]);
	assertEquals(k("ArrowUp"), [4350, 3900, 1750]);
	assertEquals(k("ArrowLeft"), [4150, 4100, 1750]);
	assertEquals(k("ArrowDown"), [4150, 4100, 1750]);
	assertEquals(k("ArrowRight", true), [4260, 3990, 1750]);
	assertEquals(k("PageUp"), [5250, 3000, 1750]);
	assertEquals(k("PageDown"), [3250, 5000, 1750]);
	assertEquals(k("Home"), [0, 8250, 1750]);
	assertEquals(k("End"), [8250, 0, 1750]);
	assertEquals(keyToSplit(three(), 0, { key: "Tab" }), null);
});

test("horizontal arrows follow the reading direction under RTL; vertical ones do not", () => {
	const k = (key: string) => keyToSplit(three(), 0, { key, rtl: true })?.map((s) => s.bp);
	assertEquals(k("ArrowRight"), [4150, 4100, 1750]);
	assertEquals(k("ArrowLeft"), [4350, 3900, 1750]);
	assertEquals(k("ArrowUp"), [4350, 3900, 1750]);
});
// #endregion

// #region Text
test("value text and label name both neighbours with two-decimal percentages", () => {
	assertEquals(formatSplitPercent(4250), "42.50%");
	assertEquals(formatSplitPercent(1), "0.01%");
	assertEquals(handleValueText(three(), 1), "B 40.00% · C 17.50%");
	assertEquals(handleLabel(three(), 0), "Split between A and B");
	assertEquals(handleValueText(three(), 2), "");
});
// #endregion
