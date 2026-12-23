import { assert, assertEquals } from "@std/assert";
import { blankStage } from "../types/projects-types.ts";
import type { ProjectSetup, StageSetup } from "../types/projects-types.ts";
import {
	amountsFromShares,
	distribute,
	priceStage,
	retotal,
	sharesOf,
	shareStage,
	shownShares,
	SPLIT_BP,
	type SplitStage,
	splitStages,
	splitTotal,
	withSplitAmounts,
} from "./stage-split.ts";
import { test } from "@projective/testing";

/**
 * The Total-per-ticket split (Decision #779). What these pin: the parts always sum back to the total,
 * a held or locked stage keeps its amount, a personal stage is never in the split, only amounts are
 * written, never shares, and a stage at £0.00 stays there until something gives it a price.
 */

// #region Fixtures
function stage(id: string, over: Partial<StageSetup> = {}): StageSetup {
	return { ...blankStage(id, `Stage ${id}`, 0), ...over };
}

function setupOf(stages: StageSetup[]): ProjectSetup {
	return {
		format: "pipeline",
		structure: "standard",
		onboardedCount: 0,
		stages,
	} as unknown as ProjectSetup;
}

function split(amounts: number[], held: boolean[] = []): SplitStage[] {
	return amounts.map((amount, i) => ({
		id: `s${i}`,
		name: `Stage ${i}`,
		amount,
		held: held[i] ?? false,
		locked: false,
	}));
}

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
// #endregion

test("distribute: parts truncate and the remainder lands on the last", () => {
	assertEquals(distribute(100_001, [3_000, 4_000, 3_000]), [30_000, 40_000, 30_001]);
	assertEquals(distribute(10, [0, 0, 0]), [3, 3, 4]);
	assertEquals(distribute(0, [1, 2]), [0, 0]);
});

test("distribute: a stage with no share never collects the odd penny", () => {
	assertEquals(distribute(101, [1, 1, 0, 0]), [50, 51, 0, 0]);
	assertEquals(distribute(101, [0, 1, 0]), [0, 101, 0]);
});

test("shownShares: nothing while there is no total, never an even split", () => {
	assertEquals(shownShares(split([0, 0, 0])), [0, 0, 0]);
	assertEquals(shownShares(split([1_673, 8_327, 0])), [1_673, 8_327, 0]);
});

test("sharesOf: always sums to 100.00%, even for awkward thirds", () => {
	for (const amounts of [[1, 1, 1], [333, 333, 334], [7, 0, 0], [0, 0, 0], [1, 2, 3, 4, 5, 6, 7]]) {
		assertEquals(sum(sharesOf(amounts)), SPLIT_BP, amounts.join(","));
	}
	assertEquals(sharesOf([0, 0]), [5_000, 5_000]);
	assertEquals(sharesOf([25, 75]), [2_500, 7_500]);
});

test("retotal: scales the stages that move and sums to the total", () => {
	const outcome = retotal(split([30_000, 40_000, 30_000]), 200_000);
	assert(outcome.ok);
	assertEquals(outcome.amounts, [60_000, 80_000, 60_000]);
	const odd = retotal(split([1, 1, 1]), 100_001);
	assert(odd.ok);
	assertEquals(sum(odd.amounts), 100_001);
});

test("retotal: an unpriced run splits evenly", () => {
	const outcome = retotal(split([0, 0, 0]), 90_000);
	assert(outcome.ok);
	assertEquals(outcome.amounts, [30_000, 30_000, 30_000]);
});

test("retotal: a held stage keeps its amount; the rest share what is left", () => {
	const outcome = retotal(split([50_000, 25_000, 25_000], [true]), 150_000);
	assert(outcome.ok);
	assertEquals(outcome.amounts, [50_000, 50_000, 50_000]);
});

test("retotal: refuses a total below the held stages, and a run with nothing to move", () => {
	assert(!retotal(split([50_000, 10_000], [true]), 40_000).ok);
	assert(!retotal(split([50_000, 10_000], [true, true]), 90_000).ok);
});

test("amountsFromShares: the bar's points become fixed amounts that sum to the total", () => {
	const stages = split([50_000, 50_000, 50_000], [false, true, false]);
	const amounts = amountsFromShares(stages, [2_000, 3_333, 4_667], 150_000);
	assertEquals(amounts[1], 50_000);
	assertEquals(sum(amounts), 150_000);
	assert(amounts[2] > amounts[0]);
});

test("amountsFromShares: a drag reprices the two stages it trades between and no other", () => {
	// 3,333.37 is not a whole number of basis points of the total: rounding it again would move it.
	const stages = split([333_337, 333_331, 333_332]);
	const from = sharesOf(stages.map((s) => s.amount));
	const amounts = amountsFromShares(stages, [from[0], from[1] - 500, from[2] + 500], 1_000_000);
	assertEquals(amounts[0], 333_337);
	assertEquals(sum(amounts), 1_000_000);
	assertEquals(amountsFromShares(stages, from, 1_000_000), [333_337, 333_331, 333_332]);
});

test("amountsFromShares: a new stage opens out of the one beside it", () => {
	const stages = split([6_001, 4_000, 0, 0]);
	const from = sharesOf(stages.map((s) => s.amount));
	const amounts = amountsFromShares(stages, [from[0], from[1] - 1_000, 1_000, 0], 10_001);
	assertEquals([amounts[0], amounts[3], sum(amounts)], [6_001, 0, 10_001]);
	assert(amounts[2] > 0);
});

/** The amounts of an outcome that must have been accepted. */
function amountsOf(outcome: ReturnType<typeof priceStage>): number[] {
	assert(outcome.ok, outcome.ok ? "" : outcome.reason);
	return outcome.amounts;
}

test("priceStage: the total stays and the other stages share the difference", () => {
	assertEquals(amountsOf(priceStage(split([5_000, 3_000, 2_000]), 0, 7_500)), [
		7_500,
		1_500,
		1_000,
	]);
	assertEquals(amountsOf(priceStage(split([5_000, 5_000, 0]), 2, 1_000)), [4_500, 4_500, 1_000]);
	assertEquals(amountsOf(priceStage(split([5_000, 5_000]), 0, 10_000)), [10_000, 0]);
});

test("priceStage: with nothing to take from, the total follows the typed amount", () => {
	assertEquals(amountsOf(priceStage(split([0, 0, 0]), 1, 5_000)), [0, 5_000, 0]);
	assertEquals(amountsOf(priceStage(split([5_000, 0, 0]), 0, 6_000)), [6_000, 0, 0]);
	assertEquals(amountsOf(priceStage(split([5_000, 5_000], [false, true]), 0, 9_000)), [
		9_000,
		5_000,
	]);
});

test("priceStage: lowering the only priced stage shares the rest evenly", () => {
	assertEquals(amountsOf(priceStage(split([9_000, 0, 0]), 0, 3_000)), [3_000, 3_000, 3_000]);
});

test("priceStage: a held stage is never taken from, and an amount that cannot fit is refused", () => {
	const stages = split([4_000, 4_000, 2_000], [false, true, false]);
	assertEquals(amountsOf(priceStage(stages, 0, 5_000)), [5_000, 4_000, 1_000]);
	assert(!priceStage(stages, 0, 6_001).ok);
	// A held stage's own amount is still the owner's to retype.
	assertEquals(amountsOf(priceStage(stages, 1, 7_000)), [2_000, 7_000, 1_000]);
});

test("priceStage: a staffed stage refuses", () => {
	const stages = split([4_000, 6_000], [true]).map((s, i) => ({ ...s, locked: i === 0 }));
	assert(!priceStage(stages, 0, 5_000).ok);
	assert(!shareStage(stages, 0, 5_000).ok);
});

test("shareStage: a typed share is that much of the total, and the total stays", () => {
	assertEquals(amountsOf(shareStage(split([10_000, 0, 0]), 0, 8_000)), [8_000, 1_000, 1_000]);
	assertEquals(amountsOf(shareStage(split([5_000, 5_000]), 0, 1_673)), [1_673, 8_327]);
	assertEquals(amountsOf(shareStage(split([5_000, 5_000]), 0, 10_000)), [10_000, 0]);
	const thirds = amountsOf(shareStage(split([10_001, 20_002, 30_003]), 1, 3_333));
	assertEquals(sum(thirds), 60_006);
});

test("shareStage: refuses without a total, with nobody to trade with, or over the held stages", () => {
	assert(!shareStage(split([0, 0]), 0, 5_000).ok);
	assert(!shareStage(split([5_000, 5_000], [false, true]), 0, 4_000).ok);
	assert(!shareStage(split([2_000, 6_000, 2_000], [false, true, false]), 0, 5_000).ok);
});

test("splitStages: a personal stage is not in the split, and a staffed stage is locked", () => {
	const setup = setupOf([
		stage("a", { unitPriceCents: 10_000 }),
		stage("b", { personal: true, unitPriceCents: null }),
		stage("c", { unitPriceCents: 20_000, onboardedCount: 1 }),
	]);
	const stages = splitStages(setup, new Set(["a"]));
	assertEquals(stages.map((s) => s.id), ["a", "c"]);
	assertEquals(stages.map((s) => [s.held, s.locked]), [[true, false], [true, true]]);
	assertEquals(splitTotal(stages), 30_000);
});

test("withSplitAmounts: writes amounts onto the paid stages and leaves the rest untouched", () => {
	const stages = [stage("a"), stage("b", { personal: true }), stage("c")];
	const setup = setupOf(stages);
	const parts = splitStages(setup, new Set());
	const next = withSplitAmounts(stages, parts, [7_000, 3_000]);
	assertEquals(next.map((s) => s.unitPriceCents), [7_000, null, 3_000]);
	assertEquals(next[1], stages[1]);
});

test("withSplitAmounts: an unpriced stage left at zero stays unpriced", () => {
	const stages = [stage("a", { unitPriceCents: 9_000 }), stage("b"), stage("c")];
	const parts = splitStages(setupOf(stages), new Set());
	const next = withSplitAmounts(stages, parts, [6_000, 3_000, 0]);
	assertEquals(next.map((s) => s.unitPriceCents), [6_000, 3_000, null]);
	// A stage that had a price and is dragged to zero says so.
	const shut = withSplitAmounts(stages, parts, [0, 9_000, 0]);
	assertEquals(shut.map((s) => s.unitPriceCents), [0, 9_000, null]);
});
