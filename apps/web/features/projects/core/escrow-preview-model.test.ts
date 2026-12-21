import { assertEquals } from "@std/assert";
import { blankStage } from "../types/projects-types.ts";
import type { ProjectSetup, StageSetup } from "../types/projects-types.ts";
import {
	commissionLabel,
	commissionWords,
	escrowPreviewOf,
	fundingLine,
	stageMoney,
} from "./escrow-preview-model.ts";
import { test } from "@projective/testing";

/**
 * The live escrow panel's arithmetic. What these pin is finance-model.md, not a display choice: the
 * buyer funds the price with their service fee on it, the payee is released the price less the
 * commission a freelancer new to the client pays (Decision #764), and the first execution band is what
 * must be held before work starts.
 */

// #region Fixtures
function stage(id: string, over: Partial<StageSetup> = {}): StageSetup {
	return { ...blankStage(id, `Stage ${id}`, 0), ...over };
}

function setupOf(over: Partial<ProjectSetup> = {}): ProjectSetup {
	return {
		title: "Brand refresh",
		format: "pipeline",
		structure: "standard",
		status: "draft",
		budget: { budgetType: "fixed_price", amountCents: null, currency: "GBP" },
		rules: { visibility: "public" },
		liveVisibility: "unlisted",
		stages: [stage("1")],
		onboardedCount: 0,
		...over,
	} as unknown as ProjectSetup;
}
// #endregion

test("stageMoney: the client's side carries the service fee, the payee's only the commission (#764)", () => {
	// £10.55: 3.5% is 36.9p, so 36p; 12% is £1.266, so £1.26.
	assertEquals(stageMoney(1_055, "GBP"), {
		clientFeeCents: 36,
		buyerCents: 1_091,
		feeCents: 126,
		feeBp: 1_200,
		netCents: 929,
	});
	// £2,000.00: the service fee stops at £50; 12% of the first £1,000 and 10% of the second.
	assertEquals(stageMoney(200_000, "GBP"), {
		clientFeeCents: 5_000,
		buyerCents: 205_000,
		feeCents: 22_000,
		feeBp: null,
		netCents: 178_000,
	});
	// The same £1,000 once the client has released £4,000 to them: 8%.
	assertEquals(stageMoney(100_000, "GBP", 400_000).feeCents, 8_000);
	assertEquals(stageMoney(null, "GBP"), {
		clientFeeCents: null,
		buyerCents: null,
		feeCents: null,
		feeBp: null,
		netCents: null,
	});
	assertEquals([commissionLabel(1_200), commissionLabel(null)], ["12% commission", "commission"]);
	assertEquals(
		commissionWords("USD", "the same client releases"),
		"12% on the first $1,300 the same client releases, 10% from there to $5,200 and 8% above that",
	);
});

test("the buyer total is the whole of what they fund, with the service fees inside it", () => {
	const preview = escrowPreviewOf(setupOf({
		stages: [
			stage("1", { unitPriceCents: 30_000 }),
			stage("2", { unitPriceCents: 40_000 }),
			stage("3", { unitPriceCents: 30_000 }),
		],
	}));
	// £300, £400 and £300, with fees of £10.50, £14.00 and £10.50.
	assertEquals([preview.totalCents, preview.clientFeeTotalCents], [103_500, 3_500]);
	// All £1,000 is inside one freelancer's first bracket, so 12% of it.
	assertEquals(preview.netTotalCents, 88_000);
	assertEquals([preview.startCents, preview.startClientFeeCents], [31_050, 1_050]);
	assertEquals(preview.startNetCents, 26_400);
	assertEquals(preview.perTicket, true);
	assertEquals(preview.typeLabel, "Pipeline");
});

test("pay now and pay later split the total, and the base and the fees make it (#777)", () => {
	const preview = escrowPreviewOf(setupOf({
		stages: [
			stage("1", { unitPriceCents: 30_000 }),
			stage("2", { unitPriceCents: 200_000 }),
			stage("3", { unitPriceCents: 30_000, chainReaction: false }),
		],
	}));
	// Now: £300 + £10.50. Later: £2,000 + £50 (capped, not £70) and £300 + £10.50.
	assertEquals([preview.startCents, preview.laterCents], [31_050, 236_050]);
	assertEquals(preview.laterClientFeeCents, 6_050);
	assertEquals(preview.startCents! + preview.laterCents!, preview.totalCents);
	assertEquals(preview.baseTotalCents, 260_000);
	assertEquals(preview.baseTotalCents! + preview.clientFeeTotalCents!, preview.totalCents);
	assertEquals(preview.cappedFeeCount, 1);
});

test("with one band there is nothing to pay later, and nothing priced has no base", () => {
	const single = escrowPreviewOf(setupOf({ stages: [stage("1", { unitPriceCents: 10_000 })] }));
	assertEquals([single.laterCents, single.laterClientFeeCents], [null, null]);
	assertEquals(single.cappedFeeCount, 0);
	assertEquals(escrowPreviewOf(setupOf()).baseTotalCents, null);
});

test("a personal stage keeps its place on the timeline and enters no figure (#777, #779)", () => {
	const preview = escrowPreviewOf(setupOf({
		stages: [
			stage("1", { personal: true }),
			stage("2", { unitPriceCents: 100_000 }),
			stage("3", { personal: true }),
			stage("4", { unitPriceCents: 100_000 }),
		],
	}));
	assertEquals(
		preview.stages.map((s) => [s.position, s.funding]),
		[[1, "personal"], [2, "before_start"], [3, "personal"], [4, "on_arrival"]],
	);
	const personal = preview.stages[0];
	assertEquals(
		[personal.priceCents, personal.buyerCents, personal.clientFeeCents, personal.netCents],
		[null, null, null, null],
	);
	assertEquals(fundingLine(personal), "Personal · no payment");
	// Only the two paid stages count: £1,000 + £35 now and the same later, and nothing is unpriced.
	assertEquals([preview.startCents, preview.laterCents, preview.totalCents], [
		103_500,
		103_500,
		207_000,
	]);
	assertEquals([preview.baseTotalCents, preview.unpricedCount], [200_000, 0]);
});

test("a later stage's commission starts where the stages before it left the same freelancer", () => {
	const preview = escrowPreviewOf(setupOf({
		stages: [
			stage("1", { unitPriceCents: 80_000 }),
			stage("2", { unitPriceCents: 40_000 }),
			stage("3", { unitPriceCents: 300_000 }),
		],
	}));
	// £800 at 12%; £200 at 12% and £200 at 10%; £2,800 at 10% and £200 at 8%.
	assertEquals(preview.stages.map((s) => s.feeCents), [9_600, 4_400, 29_600]);
	assertEquals(preview.stages.map((s) => s.feeBp), [1_200, null, null]);
});

test("a price below the lowest one work can be funded at is named where it is set", () => {
	const notes = (over: Partial<ProjectSetup>) =>
		escrowPreviewOf(setupOf({
			stages: [stage("1", { unitPriceCents: 499 }), stage("2", { unitPriceCents: 500 })],
			...over,
		})).stages.map((s) => s.belowMinimum);
	assertEquals(notes({}), ["The lowest price a ticket can be funded at is £5.", null]);
	assertEquals(notes({ format: "one_off" })[0], "The lowest price a stage can be funded at is £5.");
});

test("a stage running alongside stage 1 is held before work starts too", () => {
	const preview = escrowPreviewOf(setupOf({
		stages: [
			stage("1", { unitPriceCents: 10_000 }),
			stage("2", { unitPriceCents: 5_000, dependency: "parallel" }),
			stage("3", { unitPriceCents: 20_000, chainReaction: false }),
		],
	}));
	assertEquals(preview.stages.map((s) => s.funding), [
		"before_start",
		"before_start",
		"client_funds",
	]);
	assertEquals(preview.stages[1].alongside, 1);
	// £100 and £50, with fees of £3.50 and £1.75.
	assertEquals(preview.startCents, 15_525);
	assertEquals(
		fundingLine(preview.stages[2]),
		"You fund it when it opens. Nothing is locked up front",
	);
});

test("later stages with Fund on arrival are held when they open", () => {
	const preview = escrowPreviewOf(setupOf({
		stages: [stage("1", { unitPriceCents: 1 }), stage("2", { unitPriceCents: 1 })],
	}));
	assertEquals(preview.stages[1].funding, "on_arrival");
});

test("unpriced stages stay null, never zero", () => {
	const preview = escrowPreviewOf(setupOf({
		stages: [stage("1"), stage("2", { unitPriceCents: 2_000 })],
	}));
	assertEquals(preview.unpricedCount, 1);
	assertEquals(preview.totalCents, 2_070);
	assertEquals(preview.startCents, null);

	const none = escrowPreviewOf(setupOf());
	assertEquals(none.totalCents, null);
	assertEquals(none.netTotalCents, null);
});

test("a Task previews its one root stage", () => {
	const preview = escrowPreviewOf(setupOf({
		format: "one_off",
		structure: "single_task",
		budget: { budgetType: "fixed_price", amountCents: 50_000, currency: "GBP" },
		stages: [stage("root", { unitPriceCents: 50_000 }), stage("leftover", { unitPriceCents: 9 })],
	}));
	assertEquals(preview.typeLabel, "Task");
	assertEquals(preview.staged, false);
	assertEquals(preview.stages.length, 1);
	assertEquals(preview.totalCents, 51_750);
	assertEquals(preview.perTicket, false);
});

test("visibility reads the intent on a draft and the live row once published", () => {
	assertEquals(escrowPreviewOf(setupOf()).visibility, { draft: true, target: "public" });
	const live = escrowPreviewOf(
		setupOf({ status: "active", rules: { visibility: "public" } as ProjectSetup["rules"] }),
	);
	assertEquals(live.visibility, { draft: false, target: "unlisted" });
});

test("a Task is priced by its Budget, not by the price its root stage was created with (#781)", () => {
	const task = (amountCents: number | null) =>
		escrowPreviewOf(setupOf({
			format: "one_off",
			structure: "single_task",
			budget: { budgetType: "fixed_price", amountCents, currency: "GBP" },
			stages: [stage("1", { unitPriceCents: 50_000 })],
		}));
	assertEquals([task(80_000).totalCents, task(80_000).stages.length], [82_800, 1]);
	assertEquals([task(null).totalCents, task(null).unpricedCount], [null, 1]);
	// A bought service can carry its price on the stage alone.
	const bought = escrowPreviewOf(setupOf({
		kind: "service",
		format: "one_off",
		structure: "single_task",
		stages: [stage("1", { unitPriceCents: 50_000 })],
	}));
	assertEquals(bought.totalCents, 51_750);
	// A Task whose stage row is missing still has its one deliverable to show.
	const bare = escrowPreviewOf(setupOf({
		format: "one_off",
		structure: "single_task",
		budget: { budgetType: "fixed_price", amountCents: 80_000, currency: "GBP" },
		stages: [],
	}));
	assertEquals(bare.stages.map((s) => [s.position, s.buyerCents]), [[1, 82_800]]);
});
