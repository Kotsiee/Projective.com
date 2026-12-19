import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import { type RunStage, stageRunFacts } from "./live-view.ts";

/**
 * The project view's run reads a stage's start the way the setup form writes it (Decision #593):
 * `on_project_start` runs alongside, every other trigger waits, and the `parallel` column is not read.
 * Its "later" money band is the owner's rail's own (Decision #777), over paid stages only (#779).
 */

// #region Fixtures
function stage(id: string, over: Partial<RunStage> = {}): RunStage {
	return {
		id,
		name: `Stage ${id}`,
		start_trigger_type: "dependent_on_stage",
		start_dependency_stage_id: null,
		is_personal: false,
		...over,
	};
}
// #endregion

test("a stage that starts with the project runs alongside the band above it (#777)", () => {
	const facts = stageRunFacts([
		stage("1", { start_trigger_type: "on_project_start" }),
		stage("2", { start_trigger_type: "on_project_start" }),
		stage("3", { start_dependency_stage_id: "2" }),
		stage("4", { start_trigger_type: "on_project_start" }),
	]);
	assertEquals(facts.map((f) => f.dependency), [
		undefined,
		"Runs alongside Stage 1",
		"After Stage 2",
		"Runs alongside Stage 3",
	]);
	// Stages 1 and 2 are held before work starts; 3 and 4 as their band opens, as the rail funds them.
	assertEquals(facts.map((f) => f.laterPaidBand), [false, false, true, true]);
});

test("a waiting stage names the stage it waits for, else the one above it (#593)", () => {
	const facts = stageRunFacts([
		stage("1", { start_trigger_type: "on_project_start" }),
		stage("2"),
		stage("3", { start_dependency_stage_id: "1" }),
		stage("4", { start_trigger_type: "fixed_date" }),
	]);
	assertEquals(facts.map((f) => f.dependency), [
		undefined,
		"After Stage 1",
		"After Stage 1",
		"After Stage 3",
	]);
});

test("a personal stage opens no money band, so the paid stage after it is held up front (#779)", () => {
	const facts = stageRunFacts([
		stage("1", { start_trigger_type: "on_project_start", is_personal: true }),
		stage("2", { start_dependency_stage_id: "1" }),
		stage("3", { start_dependency_stage_id: "2" }),
	]);
	assertEquals(facts.map((f) => f.dependency), [undefined, "After Stage 1", "After Stage 2"]);
	assertEquals(facts.map((f) => f.laterPaidBand), [false, false, true]);
});
