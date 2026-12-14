import { assert, assertEquals } from "@std/assert";
import { blankStage } from "../types/projects-types.ts";
import type { ProjectSetup, StageSetup } from "../types/projects-types.ts";
import {
	applyStagePreset,
	isDefaultStageName,
	splitByShares,
	splitEvenly,
	splitStagesEvenly,
	STAGE_PRESETS,
} from "./stage-presets.ts";
import { test } from "@projective/testing";

/**
 * The one-press stage structures. What these pin: a split always sums back to the total typed, a
 * preset never removes a stage and never reprices a frozen one, and an owner's own stage name survives.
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

const preset = (key: string) => STAGE_PRESETS.find((p) => p.key === key)!;
let seq = 0;
const newId = () => `new-${++seq}`;
// #endregion

test("every preset's shares sum to 100%", () => {
	for (const p of STAGE_PRESETS) {
		assertEquals(p.bp.reduce((a, b) => a + b, 0), 10_000, p.key);
		assertEquals(p.bp.length, p.names.length, p.key);
	}
});

test("splits truncate and put the remainder on the last stage", () => {
	assertEquals(splitByShares(100_001, [3_000, 4_000, 3_000]), [30_000, 40_000, 30_001]);
	assertEquals(splitEvenly(1_000, 3), [333, 333, 334]);
	assertEquals(splitEvenly(0, 2), [0, 0]);
	for (const total of [1, 7, 99_999, 123_457]) {
		assertEquals(splitByShares(total, [3_000, 4_000, 3_000]).reduce((a, b) => a + b, 0), total);
		assertEquals(splitEvenly(total, 4).reduce((a, b) => a + b, 0), total);
	}
});

test("a 30/40/30 preset grows a one-stage pipeline and prices it", () => {
	const result = applyStagePreset(
		setupOf([stage("1", { name: "Stage 1" })]),
		preset("three_stage"),
		300_000,
		"stage",
		newId,
	);
	assert(result.ok);
	assertEquals(result.stages.map((s) => s.name), [
		"Discovery and architecture",
		"Core build",
		"QA and launch",
	]);
	assertEquals(result.stages.map((s) => s.unitPriceCents), [90_000, 120_000, 90_000]);
	assertEquals(result.stages[0].id, "1");
	assertEquals(result.stages.map((s) => s.order), [0, 1, 2]);
});

test("an owner's own stage name survives a preset", () => {
	const result = applyStagePreset(
		setupOf([stage("1", { name: "Brand audit" })]),
		preset("two_stage"),
		null,
		"stage",
		newId,
	);
	assert(result.ok);
	assertEquals(result.stages[0].name, "Brand audit");
	assertEquals(result.stages[1].name, "Final polish and handoff");
	// Without a total, prices are left as they were.
	assertEquals(result.stages.map((s) => s.unitPriceCents), [null, null]);
});

test("a preset never removes a stage", () => {
	const result = applyStagePreset(
		setupOf([stage("1"), stage("2"), stage("3")]),
		preset("two_stage"),
		1_000,
		"stage",
		newId,
	);
	assert(!result.ok);
	assertEquals(result.reason, "This project has 3 stages. Remove 1 to use kickoff and delivery.");
});

test("a frozen price refuses a reprice but not a rename", () => {
	const onboarded = setupOf([stage("1", { name: "Stage 1", onboardedCount: 2 })]);
	const priced = applyStagePreset(onboarded, preset("two_stage"), 1_000, "stage", newId);
	assert(!priced.ok);
	const renamed = applyStagePreset(onboarded, preset("two_stage"), null, "stage", newId);
	assert(renamed.ok);

	const split = splitStagesEvenly(setupOf([stage("1", { onboardedCount: 1 }), stage("2")]), 10);
	assert(!split.ok);
});

test("Split evenly needs two stages", () => {
	assert(!splitStagesEvenly(setupOf([stage("1")]), 1_000).ok);
	const result = splitStagesEvenly(setupOf([stage("1"), stage("2"), stage("3")]), 1_000);
	assert(result.ok);
	assertEquals(result.stages.map((s) => s.unitPriceCents), [333, 333, 334]);
});

test("default names are the form's own", () => {
	assert(isDefaultStageName("Stage 4", "stage"));
	assert(isDefaultStageName("milestone 1", "milestone"));
	assert(isDefaultStageName("  ", "stage"));
	assert(!isDefaultStageName("Stage four", "stage"));
});
