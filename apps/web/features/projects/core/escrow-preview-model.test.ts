import { assertEquals } from "@std/assert";
import { blankStage } from "../types/projects-types.ts";
import type { ProjectSetup, StageSetup } from "../types/projects-types.ts";
import {
	escrowPreviewOf,
	feeRateLabel,
	fundingLine,
	stageMoney,
	visibilityLabel,
} from "./escrow-preview-model.ts";
import { test } from "@projective/testing";

/**
 * The live escrow panel's arithmetic. What these pin is finance-model.md, not a display choice: the
 * buyer funds the price with nothing added, the payee is released the price less a truncated 5%
 * (Decision #187), and the first execution band is what must be held before work starts.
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

test("stageMoney truncates the 5% fee and nets the rest (Decision #187)", () => {
	assertEquals(stageMoney(1_050), { feeCents: 52, netCents: 998 });
	assertEquals(stageMoney(100_000), { feeCents: 5_000, netCents: 95_000 });
	assertEquals(stageMoney(null), { feeCents: null, netCents: null });
	assertEquals(stageMoney(0), { feeCents: 0, netCents: 0 });
});

test("a negotiated rate is honoured when passed", () => {
	assertEquals(stageMoney(1_055, 650), { feeCents: 68, netCents: 987 });
	assertEquals(feeRateLabel(500), "5%");
	assertEquals(feeRateLabel(450), "4.5%");
});

test("the buyer total is the stage prices with nothing added", () => {
	const preview = escrowPreviewOf(setupOf({
		stages: [
			stage("1", { unitPriceCents: 30_000 }),
			stage("2", { unitPriceCents: 40_000 }),
			stage("3", { unitPriceCents: 30_000 }),
		],
	}));
	assertEquals(preview.totalCents, 100_000);
	assertEquals(preview.netTotalCents, 95_000);
	assertEquals(preview.startCents, 30_000);
	assertEquals(preview.startNetCents, 28_500);
	assertEquals(preview.perTicket, true);
	assertEquals(preview.typeLabel, "Pipeline");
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
	assertEquals(preview.startCents, 15_000);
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
	assertEquals(preview.totalCents, 2_000);
	assertEquals(preview.startCents, null);

	const none = escrowPreviewOf(setupOf());
	assertEquals(none.totalCents, null);
	assertEquals(none.netTotalCents, null);
});

test("a Task previews its one root stage", () => {
	const preview = escrowPreviewOf(setupOf({
		format: "one_off",
		structure: "single_task",
		stages: [stage("root", { unitPriceCents: 50_000 }), stage("leftover", { unitPriceCents: 9 })],
	}));
	assertEquals(preview.typeLabel, "Task");
	assertEquals(preview.staged, false);
	assertEquals(preview.stages.length, 1);
	assertEquals(preview.totalCents, 50_000);
	assertEquals(preview.perTicket, false);
});

test("visibility reads the intent on a draft and the live row once published", () => {
	const draft = escrowPreviewOf(setupOf());
	assertEquals(
		visibilityLabel(draft.visibility),
		"Unlisted draft · Public on Explore once published",
	);
	const live = escrowPreviewOf(
		setupOf({ status: "open" as ProjectSetup["status"], liveVisibility: "public" }),
	);
	assertEquals(visibilityLabel(live.visibility), "Public on Explore");
});
