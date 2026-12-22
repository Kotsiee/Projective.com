import { assert, assertEquals } from "@std/assert";
import { publishedFeeTerms } from "@projective/types/finance/fee";
import {
	commissionCoverOf,
	commissionCoverPlan,
	coverPatch,
	grossUpFor,
	lockedCoverIds,
	netAt,
	type QuotedPrice,
} from "./fee-cover-model.ts";
import { blankStage } from "../types/projects-types.ts";
import type { ProjectSetup } from "../types/projects-types.ts";
import { test } from "@projective/testing";

/**
 * The fee breakdown's "Cover seller commission" switch (Decisions #777, #794). What these pin is that covering the commission is
 * pricing it in, at `finance-model.md` §1.1's brackets: the covering price is the LOWEST that still
 * releases the price the owner set to a freelancer new to them, each stage starting where the one before
 * it left them, that a locked price is never rewritten, and that no price is ever raised twice.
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
	{ id: "a", position: 1, priceCents: 50_000 },
	{ id: "b", position: 2, priceCents: 80_000 },
	{ id: "c", position: 3, priceCents: null },
];

test("commissionCoverPlan takes the stages in order, each from where the last left off", () => {
	const plan = commissionCoverPlan(stages, "GBP", new Set());
	assertEquals(plan.stages.map((s) => s.id), ["a", "b"]);
	const [a, b] = plan.stages;
	assertEquals(a.coveredCents, grossUpFor(50_000, 0, GBP));
	assertEquals(b.coveredCents, grossUpFor(80_000, a.coveredCents, GBP));
	assert(netAt(a.coveredCents, 0, GBP) >= a.baseCents);
	assert(netAt(b.coveredCents, a.coveredCents, GBP) >= b.baseCents);
	assertEquals(plan.changes, true);
});

test("commissionCoverPlan keeps a locked price and still counts its release", () => {
	const plan = commissionCoverPlan(stages, "GBP", new Set(["a"]));
	const [a, b] = plan.stages;
	assertEquals(a.coveredCents, 50_000);
	assertEquals(a.locked, true);
	assertEquals(b.coveredCents, grossUpFor(80_000, 50_000, GBP));
});

test("commissionCoverPlan with nothing priced changes nothing", () => {
	const plan = commissionCoverPlan([stages[2]], "GBP", new Set());
	assertEquals(plan.stages, []);
	assertEquals(plan.changes, false);
});
// #endregion

// #region Switch
const NONE: ReadonlySet<string> = new Set();

function setupOf(prices: (number | null)[], over: Partial<ProjectSetup> = {}): ProjectSetup {
	return {
		structure: "standard",
		budget: { amountCents: null, currency: "GBP" },
		stages: prices.map((unitPriceCents, i) => ({
			...blankStage("abc"[i], "", i),
			unitPriceCents,
		})),
		onboardedCount: 0,
		...over,
	} as unknown as ProjectSetup;
}

/** What the form holds after a flip, as the switch reads it. */
function rowsOf(setup: ProjectSetup) {
	return setup.stages.map((s, i) => ({ id: s.id, position: i + 1, priceCents: s.unitPriceCents }));
}

function flip(setup: ProjectSetup, quotes: readonly QuotedPrice[], on: boolean) {
	const { plan } = commissionCoverOf(rowsOf(setup), "GBP", NONE, quotes);
	const next = { ...setup, ...coverPatch(setup, plan, on) } as ProjectSetup;
	return { setup: next, quotes: on ? plan.stages : [] };
}

const pricesOf = (setup: ProjectSetup) => setup.stages.map((s) => s.unitPriceCents);

test("the switch on writes the covering prices, and off puts the quoted ones back", () => {
	const quoted = setupOf([1_000, 500, null]);
	assertEquals(commissionCoverOf(rowsOf(quoted), "GBP", NONE, []).on, false);
	const on = flip(quoted, [], true);
	assertEquals(pricesOf(on.setup), [1_136, 600, null]);
	assertEquals(commissionCoverOf(rowsOf(on.setup), "GBP", NONE, on.quotes).on, true);
	assertEquals(pricesOf(flip(on.setup, on.quotes, false).setup), [1_000, 500, null]);
});

test("turning it on again never raises a price it already raised", () => {
	const on = flip(setupOf([1_000, 500]), [], true);
	assertEquals(pricesOf(flip(on.setup, on.quotes, true).setup), [1_136, 600]);
});

test("a price typed since is a new quote: the switch reads off, and on covers the new one alone", () => {
	const on = flip(setupOf([1_000, 500]), [], true);
	const edited = {
		...on.setup,
		stages: on.setup.stages.map((s, i) => i ? { ...s, unitPriceCents: 2_000 } : s),
	};
	assertEquals(commissionCoverOf(rowsOf(edited), "GBP", NONE, on.quotes).on, false);
	const again = flip(edited, on.quotes, true);
	assertEquals(pricesOf(again.setup), [1_136, grossUpFor(2_000, 1_136, GBP)]);
	assertEquals(pricesOf(flip(again.setup, again.quotes, false).setup), [1_000, 2_000]);
});

test("discarding the raised prices turns the switch off", () => {
	const quoted = setupOf([1_000, 500]);
	const { quotes } = flip(quoted, [], true);
	assertEquals(commissionCoverOf(rowsOf(quoted), "GBP", NONE, quotes).on, false);
});

test("a stage whose id changed when it was first saved keeps its quote", () => {
	const on = flip(setupOf([1_000, 500]), [], true);
	const saved = {
		...on.setup,
		stages: on.setup.stages.map((s) => ({ ...s, id: `saved-${s.id}` })),
	};
	assertEquals(commissionCoverOf(rowsOf(saved), "GBP", NONE, on.quotes).on, true);
	assertEquals(pricesOf(flip(saved, on.quotes, false).setup), [1_000, 500]);
});

test("a locked price is listed and never written", () => {
	const setup = setupOf([1_000, 500]);
	const { plan } = commissionCoverOf(rowsOf(setup), "GBP", new Set(["a"]), []);
	assertEquals(plan.stages.map((s) => s.locked), [true, false]);
	assertEquals(coverPatch(setup, plan, true).stages?.map((s) => s.unitPriceCents), [1_000, 600]);
});

test("a Task is repriced through its Budget, until somebody has taken it", () => {
	const task = setupOf([null], {
		structure: "single_task",
		budget: { amountCents: 1_000, currency: "GBP" } as ProjectSetup["budget"],
	});
	const rows = [{ id: "a", position: 1, priceCents: 1_000 }];
	const { plan } = commissionCoverOf(rows, "GBP", lockedCoverIds(task, rows), []);
	assertEquals(coverPatch(task, plan, true), { budget: { amountCents: 1_136 } });

	const taken = { ...task, onboardedCount: 1 };
	const locked = commissionCoverOf(rows, "GBP", lockedCoverIds(taken, rows), []);
	assertEquals([locked.on, locked.plan.changes], [false, false]);
	assertEquals(coverPatch(taken, locked.plan, true), {});
});
// #endregion
