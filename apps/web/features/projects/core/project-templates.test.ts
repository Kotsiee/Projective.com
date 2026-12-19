import { assert, assertEquals } from "@std/assert";
import { blankStage } from "../types/projects-types.ts";
import type { ProjectSetup, StageSetup } from "../types/projects-types.ts";
import { applyProjectTemplate, type ProjectTemplate, templatesFor } from "./project-templates.ts";
import { test } from "@projective/testing";

/**
 * The full-project template hook (Decision #779). What these pin: a template seeds only a project
 * with no saved stage, its paid stages share the total exactly, and a personal stage is never priced.
 */

// #region Fixtures
const TEMPLATE: ProjectTemplate = {
	key: "launch",
	title: "Launch",
	description: "A product launch in three stages.",
	formats: ["pipeline"],
	stages: [
		{ name: "Discovery", scope: "<p>Research.</p>", bp: 3_000 },
		{ name: "Client review", scope: "<p>Your own sign-off.</p>", bp: 0, personal: true },
		{ name: "Build", scope: "<p>Ship it.</p>", bp: 7_000 },
	],
};

function setupOf(stages: StageSetup[]): ProjectSetup {
	return { format: "pipeline", structure: "standard", stages } as unknown as ProjectSetup;
}

let seq = 0;
const newId = () => `stage-draft-t${++seq}`;
// #endregion

test("the registry offers nothing until a template is published", () => {
	assertEquals(templatesFor("pipeline"), []);
});

test("a template seeds a fresh project; paid stages share the total, personal ones stay unpriced", () => {
	const outcome = applyProjectTemplate(setupOf([]), TEMPLATE, 100_001, newId);
	assert(outcome.ok);
	assertEquals(outcome.stages.map((s) => s.name), ["Discovery", "Client review", "Build"]);
	assertEquals(outcome.stages.map((s) => s.unitPriceCents), [30_000, null, 70_001]);
	assertEquals(outcome.stages.map((s) => s.personal === true), [false, true, false]);
	assertEquals(outcome.stages[2].description, "<p>Ship it.</p>");
});

test("without a total the stages are left unpriced", () => {
	const outcome = applyProjectTemplate(setupOf([]), TEMPLATE, null, newId);
	assert(outcome.ok);
	assertEquals(outcome.stages.map((s) => s.unitPriceCents), [null, null, null]);
});

test("a project with a saved stage is refused, and so is the wrong format", () => {
	const saved = { ...blankStage("a", "Stage 1", 0), slug: "stg-a" };
	assert(!applyProjectTemplate(setupOf([saved]), TEMPLATE, null, newId).ok);
	const oneOff = { ...setupOf([]), format: "one_off" } as ProjectSetup;
	assert(!applyProjectTemplate(oneOff, TEMPLATE, null, newId).ok);
});
