import { assert, assertEquals } from "@std/assert";
import { blankStage } from "../types/projects-types.ts";
import type { ProjectSetup, StageSetup } from "../types/projects-types.ts";
import {
	amountsFromShares,
	distribute,
	retotal,
	sharesOf,
	SPLIT_BP,
	type SplitStage,
	splitStages,
	splitTotal,
	withSplitAmounts,
} from "./stage-split.ts";
import { test } from "@projective/testing";

/**
 * The Total-per-ticket split (Decision #779). What these pin: the parts always sum back to the total,
 * a held or locked stage keeps its amount, a personal stage is never in the split, and only amounts
 * are written, never shares.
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
