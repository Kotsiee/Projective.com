import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import { blankStage } from "../types/projects-types.ts";
import type { ProjectSetup, StageSetup } from "../types/projects-types.ts";
import { escrowPreviewOf } from "./escrow-preview-model.ts";
import { commissionCoverOf, coverPatch } from "./fee-cover-model.ts";
import { feeBreakdownOf, invoiceSummaryOf } from "./invoice-model.ts";

/** What the Invoices section and its fee breakdown say (Decisions #793, #794). */

// #region Fixtures
function stage(id: string, over: Partial<StageSetup> = {}): StageSetup {
	return { ...blankStage(id, `Stage ${id}`, 0), dependency: "sequential", ...over };
}

function setupOf(over: Partial<ProjectSetup> = {}): ProjectSetup {
	return {
		title: "Brand refresh",
		format: "pipeline",
		structure: "standard",
		status: "draft",
		viewerIsClient: true,
		budget: { budgetType: "fixed_price", amountCents: null, currency: "GBP" },
		rules: { visibility: "public", timelinePreset: "sequential" },
		liveVisibility: "unlisted",
		stages: [],
		onboardedCount: 0,
		...over,
	} as unknown as ProjectSetup;
}

const summaryOf = (setup: ProjectSetup) => invoiceSummaryOf(setup, escrowPreviewOf(setup));
const coverOf = (setup: ProjectSetup, quotes: Parameters<typeof commissionCoverOf>[3] = []) =>
	commissionCoverOf(escrowPreviewOf(setup).stages, "GBP", new Set(), quotes);
const breakdownOf = (setup: ProjectSetup, quotes?: Parameters<typeof commissionCoverOf>[3]) =>
	feeBreakdownOf(setup, escrowPreviewOf(setup), coverOf(setup, quotes));
// #endregion

// #region Summary
test("one priced stage: the rate is the price typed, and the first payment is the whole bill", () => {
	assertEquals(summaryOf(setupOf({ stages: [stage("1", { unitPriceCents: 1_031 })] })), {
		cadence: ["Per ticket", "Nothing due yet"],
		rateCents: 1_031,
		rateSpan: null,
		schedule: "Before work starts",
		firstCents: 1_067,
		serviceFeeCents: 36,
		totalCents: null,
		unpriced: null,
	});
});

test("a run of stages is billed as each opens, and says its total and what is unpriced", () => {
	const summary = summaryOf(setupOf({
		status: "active",
		stages: [
			stage("1", { unitPriceCents: 10_000 }),
			stage("2", { unitPriceCents: 20_000 }),
			stage("3"),
			stage("4", { personal: true }),
		],
	}));
	assertEquals(summary.cadence, ["Per ticket"]);
	assertEquals([summary.rateCents, summary.rateSpan], [30_000, "over 3 stages"]);
	assertEquals(summary.schedule, "As each stage opens");
	assertEquals([summary.firstCents, summary.serviceFeeCents, summary.totalCents], [
		10_350,
		1_050,
		31_050,
	]);
	assertEquals(summary.unpriced, "1 stage not priced yet");
});

test("a Task is one fixed payment, and nothing priced leaves every figure empty", () => {
	const summary = summaryOf(setupOf({
		format: "one_off",
		structure: "single_task",
		stages: [stage("1")],
	}));
	assertEquals([summary.cadence[0], summary.rateSpan], ["One payment", null]);
	assertEquals(
		[summary.rateCents, summary.firstCents, summary.serviceFeeCents, summary.unpriced],
		[null, null, null, null],
	);
});
// #endregion

// #region Breakdown
const TWO = setupOf({
	stages: [
		stage("1", { name: "Testarosa", unitPriceCents: 1_000 }),
		stage("2", { name: "", unitPriceCents: 500 }),
	],
});

test("the breakdown with the commission on the seller", () => {
	assertEquals(breakdownOf(TWO), {
		stages: [
			{ id: "1", name: "Testarosa", cents: 1_000, quotedCents: null, locked: false },
			{ id: "2", name: "Untitled stage 2", cents: 500, quotedCents: null, locked: false },
		],
		commissionCents: 220,
		netCents: 1_280,
		baseCents: 1_500,
		serviceFeeCents: 52,
		totalCents: 1_552,
		totalScope: "Across all stages, per ticket",
		first: { cents: 1_035, label: "Testarosa" },
	});
});

test("covering it shows quoted and raised prices, and the seller is released what was quoted", () => {
	const { plan } = coverOf(TWO);
	const covered = { ...TWO, ...coverPatch(TWO, plan, true) } as ProjectSetup;
	const sums = breakdownOf(covered, plan.stages);
	assertEquals(sums.stages.map((s) => [s.quotedCents, s.cents]), [[1_000, 1_136], [500, 600]]);
	assertEquals([sums.commissionCents, sums.netCents], [236, 1_500]);
	assertEquals([sums.baseCents, sums.serviceFeeCents, sums.totalCents], [1_736, 60, 1_796]);
	assertEquals(sums.first, { cents: 1_175, label: "Testarosa" });
});

test("the total and the first payment say what they cover", () => {
	const one = breakdownOf(setupOf({ stages: [stage("1", { unitPriceCents: 1_000 })] }));
	assertEquals([one.totalScope, one.first?.label], ["Per ticket", "Stage 1"]);

	const partly = breakdownOf(setupOf({
		format: "one_off",
		stages: [
			stage("1", { unitPriceCents: 1_000 }),
			stage("2", { unitPriceCents: 1_000, dependency: "parallel" }),
			stage("3"),
		],
	}));
	assertEquals([partly.totalScope, partly.first?.label], [
		"Across 2 priced milestones",
		"2 milestones",
	]);

	const task = breakdownOf(setupOf({
		format: "one_off",
		structure: "single_task",
		budget: { budgetType: "fixed_price", amountCents: 1_000, currency: "GBP" },
		stages: [stage("1", { name: "" })],
	} as Partial<ProjectSetup>));
	assertEquals([task.totalScope, task.first?.label], [null, "Brand refresh"]);
});
// #endregion
