import { assert, assertEquals } from "@std/assert";
import { publishedFeeTerms } from "@projective/types/finance/fee";
import {
	applyCoverPlan,
	commissionCoverPlan,
	grossUpFor,
	netAt,
	revertCoverPlan,
} from "./fee-cover-model.ts";
import { test } from "@projective/testing";

/**
 * The live panel's commission aid (Decision #777). What these pin is that covering the commission is
 * pricing it in, at `finance-model.md` §1.1's brackets: the covering price is the LOWEST that still
 * releases the price the owner set to a freelancer new to them, each stage starting where the one before
 * it left them, and a locked price is never rewritten.
 */

const GBP = publishedFeeTerms("GBP");

// #region Gross-up
test("grossUpFor is the lowest price that releases the base, in the first bracket", () => {
	// £100 at 12%: £113.63 releases £100.00 (fee £13.63); a penny less releases £99.99.
	assertEquals(grossUpFor(10_000, 0, GBP), 11_363);
	assertEquals(netAt(11_363, 0, GBP), 10_000);
	assertEquals(netAt(11_362, 0, GBP), 9_999);
});

test("grossUpFor honours the £1 minimum on a small stage", () => {
	// 12% of £6 is 72p, so the £1 minimum applies: £6.00 releases £5.00.
	assertEquals(grossUpFor(500, 0, GBP), 600);
	assertEquals(netAt(599, 0, GBP), 499);
});

test("grossUpFor splits a price that crosses a bracket at the boundary", () => {
	// £1,000 net: 12% of the first £1,000 and 10% of the rest, truncated once.
	assertEquals(grossUpFor(100_000, 0, GBP), 113_333);
	assertEquals(netAt(113_333, 0, GBP), 100_000);
	assertEquals(netAt(113_332, 0, GBP), 99_999);
});

test("grossUpFor starts from what this client has already released", () => {
	// Past £4,000 released, the rate is 8%.
	const price = grossUpFor(10_000, 400_000, GBP);
	assertEquals(netAt(price, 400_000, GBP), 10_000);
	assert(netAt(price - 1, 400_000, GBP) < 10_000);
	assert(price < grossUpFor(10_000, 0, GBP));
});

test("grossUpFor of nothing is nothing", () => {
	assertEquals(grossUpFor(0, 0, GBP), 0);
});
// #endregion

// #region Plan
const stages = [
	{ id: "a", position: 1, name: "Discovery", priceCents: 50_000 },
	{ id: "b", position: 2, name: "Build", priceCents: 80_000 },
	{ id: "c", position: 3, name: "Unpriced", priceCents: null },
];

test("commissionCoverPlan takes the stages in order, each from where the last left off", () => {
	const plan = commissionCoverPlan(stages, "GBP", new Set());
	assertEquals(plan.stages.map((s) => s.id), ["a", "b"]);
	const [a, b] = plan.stages;
	assertEquals(a.coveredCents, grossUpFor(50_000, 0, GBP));
	assertEquals(b.coveredCents, grossUpFor(80_000, a.coveredCents, GBP));
	for (const s of plan.stages) assert(s.netCents >= s.baseCents, s.id);
	assertEquals(plan.baseTotalCents, 130_000);
	assertEquals(plan.coveredTotalCents, a.coveredCents + b.coveredCents);
	assertEquals(plan.extraCents, plan.coveredTotalCents - 130_000);
	assertEquals(plan.changes, true);
	assertEquals(plan.lockedCount, 0);
	// £500 and £800 with 3.5% each; the covering prices carry their own, larger, service fee.
	assertEquals(plan.baseBuyerCents, 134_550);
	assert(plan.coveredBuyerCents > plan.coveredTotalCents);
});

test("commissionCoverPlan keeps a locked price and still counts its release", () => {
	const plan = commissionCoverPlan(stages, "GBP", new Set(["a"]));
	const [a, b] = plan.stages;
	assertEquals(a.coveredCents, 50_000);
	assertEquals(a.locked, true);
	assert(a.netCents < a.baseCents);
	assertEquals(b.coveredCents, grossUpFor(80_000, 50_000, GBP));
	assertEquals(plan.lockedCount, 1);
});

test("commissionCoverPlan with nothing priced changes nothing", () => {
	const plan = commissionCoverPlan([stages[2]], "GBP", new Set());
	assertEquals(plan.stages, []);
	assertEquals(plan.changes, false);
	assertEquals(plan.extraCents, 0);
	assertEquals(plan.baseNetTotalCents, 0);
});

test("commissionCoverPlan states what the prices as set release, brackets climbing on them", () => {
	// Two £1,000 stages: 12% of the first (£880 released), then 10% once £1,000 is released (£900).
	const plan = commissionCoverPlan(
		[
			{ id: "a", position: 1, name: "Kickoff", priceCents: 100_000 },
			{ id: "b", position: 2, name: "Delivery", priceCents: 100_000 },
		],
		"GBP",
		new Set(),
	);
	assertEquals(plan.baseNetTotalCents, 178_000);
	// The covering prices release at least the base on every stage, so their sum does too.
	assert(plan.netTotalCents >= plan.baseTotalCents);
});
// #endregion

// #region Apply and undo
const setupStages = [
	{ id: "a", unitPriceCents: 50_000 },
	{ id: "b", unitPriceCents: 80_000 },
	{ id: "c", unitPriceCents: null },
];

test("applyCoverPlan writes the covering prices, and revertCoverPlan puts them back", () => {
	const plan = commissionCoverPlan(stages, "GBP", new Set());
	const applied = applyCoverPlan(setupStages, plan);
	assertEquals(applied.map((s) => s.unitPriceCents), [
		plan.stages[0].coveredCents,
		plan.stages[1].coveredCents,
		null,
	]);
	assertEquals(revertCoverPlan(applied, plan), setupStages);
});

test("applyCoverPlan never overwrites a price changed since the plan, nor a locked one", () => {
	const plan = commissionCoverPlan(stages, "GBP", new Set(["b"]));
	const edited = [{ id: "a", unitPriceCents: 55_000 }, setupStages[1], setupStages[2]];
	assertEquals(applyCoverPlan(edited, plan), edited);
});

test("revertCoverPlan keeps an edit made after applying", () => {
	const plan = commissionCoverPlan(stages, "GBP", new Set());
	const applied = applyCoverPlan(setupStages, plan);
	const edited = [{ ...applied[0], unitPriceCents: 70_000 }, applied[1], applied[2]];
	const reverted = revertCoverPlan(edited, plan);
	assertEquals(reverted[0].unitPriceCents, 70_000);
	assertEquals(reverted[1].unitPriceCents, 80_000);
});
// #endregion
