import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import { blankStage } from "../types/projects-types.ts";
import type { ProjectSetup, StageSetup } from "../types/projects-types.ts";
import { projectPreviewOf } from "./project-preview-model.ts";

/** The live preview's three layouts (Decision #781), each empty, part-filled and complete. */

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
		rules: { visibility: "public", timelinePreset: "sequential" },
		liveVisibility: "unlisted",
		stages: [],
		onboardedCount: 0,
		...over,
	} as unknown as ProjectSetup;
}

const taskOf = (amountCents: number | null, over: Partial<ProjectSetup> = {}) =>
	setupOf({
		format: "one_off",
		structure: "single_task",
		budget: { budgetType: "fixed_price", amountCents, currency: "GBP" },
		stages: [stage("1", { name: "Delivery" })],
		...over,
	});

const oneOffOf = (stages: StageSetup[], over: Partial<ProjectSetup> = {}) =>
	setupOf({ format: "one_off", structure: "one_off", stages, ...over });
// #endregion

// #region Task
test("Task, empty: one deliverable, no price, no date", () => {
	const preview = projectPreviewOf(taskOf(null, { title: "  ", stages: [] }));
	assertEquals([preview.variant, preview.typeLabel, preview.title], ["task", "Task", ""]);
	assertEquals(preview.heading, "Deliverable");
	assertEquals(preview.cadence, { icon: "calendar", text: "No fixed date" });
	assertEquals([preview.totalCents, preview.feeCents], [null, null]);
	assertEquals(preview.rows, [{
		id: "root",
		position: 1,
		name: "Stage 1",
		unnamed: true,
		cents: null,
		personal: false,
		readiness: "unpriced",
		cue: null,
	}]);
});

test("Task, part-filled: a price too low to fund says so beside the dot, not in the cue", () => {
	const [row] = projectPreviewOf(taskOf(1)).rows;
	assertEquals([row.name, row.readiness, row.cue], ["Delivery", "too_low", null]);
});

test("Task, complete: the figure is the Budget with the service fee in it", () => {
	const preview = projectPreviewOf(taskOf(80_000, {
		stages: [stage("1", {
			name: "Delivery",
			deliveryDate: "2027-01-12",
			tasks: [{ id: "a", text: "Draft" }, { id: "b", text: "Final" }],
		})],
	}));
	assertEquals(preview.rows.map((r) => [r.cents, r.readiness]), [[82_800, "ready"]]);
	assertEquals([preview.totalCents, preview.feeCents], [82_800, 2_800]);
	assertEquals(preview.cadence.text, "Due 12 Jan 2027");
	assertEquals(preview.subtasks.map((t) => t.text), ["Draft", "Final"]);
});
// #endregion

// #region One-off
test("One-off, empty: no milestones, no figure", () => {
	const preview = projectPreviewOf(oneOffOf([]));
	assertEquals([preview.variant, preview.heading, preview.rows.length], [
		"one_off",
		"Milestones",
		0,
	]);
	assertEquals([preview.totalCents, preview.cadence.text], [null, "No fixed date"]);
});

test("One-off, part-filled: a milestone keeps its delivery hint while it has no price", () => {
	const [row] = projectPreviewOf(oneOffOf([
		stage("1", { name: "", milestone: " 2 weeks " }),
	])).rows;
	assertEquals([row.name, row.unnamed, row.cents], ["Milestone 1", true, null]);
	// One milestone's date is on the timeline line, so its row does not repeat it.
	assertEquals(row.cue, "2 weeks");
});

test("One-off, complete: one total, each milestone's own date, and the run's first to last", () => {
	const preview = projectPreviewOf(oneOffOf([
		stage("1", { unitPriceCents: 40_000, deliveryDate: "2027-01-12" }),
		stage("2", { unitPriceCents: 60_000, deliveryDate: "2027-03-03", milestone: "4 weeks" }),
	]));
	assertEquals([preview.totalCents, preview.feeCents, preview.perTicket], [103_500, 3_500, false]);
	assertEquals(preview.cadence.text, "Due 12 Jan – 3 Mar 2027");
	assertEquals(preview.rows.map((r) => r.cue), ["Due 12 Jan 2027", "4 weeks · Due 3 Mar 2027"]);
});

test("a date range names both years when they differ, and one date once", () => {
	const across = projectPreviewOf(oneOffOf([
		stage("1", { deliveryDate: "2026-12-20" }),
		stage("2", { deliveryDate: "2027-01-05" }),
	]));
	assertEquals(across.cadence.text, "Due 20 Dec 2026 – 5 Jan 2027");
	const same = projectPreviewOf(oneOffOf([
		stage("1", { deliveryDate: "2027-01-05" }),
		stage("2", { deliveryDate: "2027-01-05T00:00:00Z" }),
	]));
	assertEquals(same.cadence.text, "Due 5 Jan 2027");
});
// #endregion

// #region Pipeline
test("Pipeline, empty: ongoing, no stages", () => {
	const preview = projectPreviewOf(setupOf());
	assertEquals([preview.variant, preview.heading], ["pipeline", "Stages"]);
	assertEquals([preview.rows.length, preview.totalCents], [0, null]);
	assertEquals(preview.cadence, { icon: "repeat", text: "Ongoing" });
});

test("Pipeline, part-filled: priced and unpriced stages keep their order and only priced ones total", () => {
	const preview = projectPreviewOf(setupOf({
		stages: [stage("1", { unitPriceCents: 10_000 }), stage("2"), stage("3", { unitPriceCents: 1 })],
	}));
	assertEquals(preview.rows.map((r) => [r.position, r.readiness, r.cue]), [
		[1, "ready", null],
		[2, "unpriced", null],
		[3, "too_low", "Priced too low to fund"],
	]);
	assertEquals([preview.rows[0].cents, preview.rows[1].cents], [10_350, null]);
	assertEquals([preview.perTicket, preview.cadence.text], [true, "Ongoing · Sequential"]);
});

test("Pipeline, complete: each row says how long it takes and what it does not start straight after", () => {
	const preview = projectPreviewOf(setupOf({
		rules: { visibility: "public", timelinePreset: "staggered" } as ProjectSetup["rules"],
		stages: [
			stage("1", { unitPriceCents: 10_000, milestone: "2 weeks" }),
			stage("2", { unitPriceCents: 10_000, dependency: "parallel" }),
			stage("3", { unitPriceCents: 10_000, dependency: "sequential", delayDays: 3 }),
			stage("4", { unitPriceCents: 10_000, dependency: "sequential", delayDays: -1 }),
			stage("5", { unitPriceCents: 10_000, dependency: "sequential", startsWithId: "2" }),
			stage("6", { personal: true, dependency: "sequential", milestone: "1 day" }),
		],
	}));
	assertEquals(preview.rows.map((r) => r.cue), [
		"2 weeks",
		"Alongside stage 1",
		"Starts 3 days after stage 2",
		"Starts 1 day before stage 3 ends",
		"After stage 2",
		"Personal · no payment · 1 day",
	]);
	assertEquals([preview.rows[5].personal, preview.rows[5].cents], [true, null]);
	assertEquals(preview.cadence.text, "Ongoing · Staggered");
});
// #endregion

// #region Shared
test("the state line reads a draft's intent and a live project's own visibility", () => {
	const of = (visibility: string, over: Partial<ProjectSetup> = {}) =>
		projectPreviewOf(setupOf({
			rules: { visibility, timelinePreset: "sequential" } as ProjectSetup["rules"],
			...over,
		})).state;
	assertEquals(of("unlisted"), "Draft · Unlisted");
	assertEquals(of("public"), "Draft · Public on Explore once published");
	assertEquals(of("invite_only"), "Draft · Invite only once published");
	assertEquals(of("unlisted", { status: "active", liveVisibility: "public" }), "Public on Explore");
});

test("a session lists its sittings and counts them", () => {
	const preview = projectPreviewOf(setupOf({
		format: "session",
		stages: [stage("1", { milestone: "60 minutes", unitPriceCents: 5_000 })],
	}));
	assertEquals([preview.variant, preview.typeLabel, preview.heading], [
		"session",
		"Sessions",
		"Sessions",
	]);
	assertEquals([preview.cadence.text, preview.rows[0].cue], ["1 session", "60 minutes"]);
});
// #endregion
