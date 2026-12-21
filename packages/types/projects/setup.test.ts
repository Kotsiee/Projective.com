import { assert, assertEquals, assertFalse } from "@std/assert";
import {
	blankStage,
	columnsForProjectType,
	countsAsOnboarded,
	CREATED_PUBLISH_VISIBILITY,
	createFormatToColumns,
	createInputForType,
	DEFAULT_PROJECT_BUDGET,
	DEFAULT_PROJECT_RULES,
	hasStages,
	isFlatOneOff,
	isStageGuardCode,
	isTaskProject,
	liveVisibilityFor,
	lockedStagePriceIds,
	ONBOARDED_ASSIGNMENT_EXCLUDED,
	outstandingSteps,
	previewReady,
	pricedAtProjectLevel,
	pricedStages,
	priceLockReasonFor,
	pricingSatisfied,
	PROJECT_PRICE_LOCK_REASON,
	PROJECT_TYPE_HINT,
	PROJECT_TYPE_LABEL,
	projectOnboarded,
	projectPriceLocked,
	type ProjectSetupPatch,
	type ProjectSetupStep,
	type ProjectSetupStepsInput,
	ProjectTypeChoice,
	projectTypeOf,
	reconcileSetup,
	resolveStageStart,
	setupCompleteness,
	setupSteps,
	shapeLocked,
	STAGE_GUARD_CODES,
	STAGE_PRICE_LOCK_REASON,
	stagePredecessorOptions,
	stageTimingApplies,
	taskStagePriceCents,
	teamRolesRequired,
	timelinePresetApplies,
	wouldCycle,
} from "./setup.ts";
import { test } from "@projective/testing";

/**
 * The setup ladder's rules, pinned.
 *
 * Every assertion here is a CLAIM THE PRODUCT MAKES to a project owner — how far along they are, and
 * whether the thing they are about to publish is ready to be seen. Getting one wrong does not break a
 * layout; it prints a confident percentage beside a gate that disagrees with it, which is the class of
 * defect a type checker cannot see and a source-reading review reads straight past.
 */

const base: ProjectSetupStepsInput = {
	title: "",
	format: "pipeline",
	structure: "standard",
	description: "",
	budget: DEFAULT_PROJECT_BUDGET,
	stages: [],
	roles: [],
	rules: DEFAULT_PROJECT_RULES,
};

/**
 * A stage in its as-created state.
 *
 * Built from the SSOT's own {@link blankStage} rather than as a literal, so a field added to
 * {@link StageSetupSchema} cannot leave this fixture behind. A hand-written literal here would fail
 * to compile on every schema growth and tempt the next author to paste in a default the schema does
 * not actually use — which is how a test comes to pin a shape the product never produces.
 */
const stage = blankStage("stage-1", "Concepts", 0);

const role = {
	id: "role-1",
	name: "Illustrator",
	skills: [] as string[],
	description: "",
	budgetCents: null as number | null,
};

/** A priced stage, for the rules that count primary figures rather than the presence of a stage. */
const priced = (id: string, order: number, cents: number | null) => ({
	...blankStage(id, `Stage ${order + 1}`, order),
	unitPriceCents: cents,
});

const keys = (steps: readonly ProjectSetupStep[]) => steps.map((s) => s.key);
const requiredKeys = (steps: readonly ProjectSetupStep[]) =>
	steps.filter((s) => s.required).map((s) => s.key);
const step = (steps: readonly ProjectSetupStep[], key: string) => steps.find((s) => s.key === key);

// #region The ladder's shape

test("a staged structure asks for stages and never mentions roles", () => {
	const steps = setupSteps(base);
	assertEquals(keys(steps), [
		"title",
		"format",
		"description",
		"pricing",
		"stages",
		"rules",
		"publish",
	]);
	assertEquals(requiredKeys(steps), ["title", "format", "pricing", "stages"]);
});

test("a Direct Deliverable asks for ROLES instead of stages — and does not REQUIRE them", () => {
	const steps = setupSteps({ ...base, format: "one_off", structure: "single_task" });
	// A Direct Deliverable takes no stages at all, so a Stages row would be a requirement its owner
	// could never satisfy.
	assertFalse(keys(steps).includes("stages"));
	assert(keys(steps).includes("roles"), "the roles row is still ON the ladder");
	// It is a one-off without milestones, so the roles are OPTIONAL: one fixed deliverable may be
	// hired against with no team assembled. The row stays (a ladder whose length moved with the
	// shape would make its own percentage jump), but it no longer gates Preview.
	assertEquals(requiredKeys(steps), ["title", "format", "pricing"]);
	assertEquals(step(steps, "roles")?.required, false);
	assertEquals(step(steps, "roles")?.done, false, "no roles yet is still recorded as not done");
	assert(step(steps, "roles")?.hint.startsWith("Optional"), "the hint says so rather than asking");
});

test("a role-staffed row whose format is NOT a one-off keeps the roles requirement", () => {
	// The create path cannot produce this pairing; a legacy or hand-written row can. The conservative
	// answer for a shape nobody has reasoned about is to keep asking.
	const steps = setupSteps({ ...base, format: "pipeline", structure: "single_task" });
	assertEquals(step(steps, "roles")?.required, true);
	assertEquals(step(steps, "roles")?.hint, "Add at least one team role.");
	assert(teamRolesRequired("pipeline", "single_task"));
	assertFalse(teamRolesRequired("one_off", "single_task"));
});

test("isFlatOneOff names exactly the stage-less one-offs", () => {
	assert(isFlatOneOff("one_off", "single_task"));
	assert(isFlatOneOff("one_off", "single_stage"));
	assertFalse(isFlatOneOff("one_off", "one_off"), "a one-off WITH milestones runs a sequence");
	assertFalse(isFlatOneOff("pipeline", "single_stage"), "a flat pipeline is not a one-off");
	assertFalse(isFlatOneOff("pipeline", "standard"));
	assertFalse(isFlatOneOff("session", "single_stage"));
	// Read through the type mapping, not a literal list, so the selector and the predicate cannot
	// drift: whatever columns a type writes are the ones tested.
	assertFalse(isFlatOneOff("one_off", columnsForProjectType("one_off").structure));
	assert(isFlatOneOff("one_off", columnsForProjectType("task").structure));
});

test("the pricing hint names what the shape actually prices", () => {
	// A flat engagement draws ONE price field, which its Details section labels `Budget` (one-off) or
	// `Ticket price` (pipeline) — a hint asking for "every milestone" there names a thing the shape
	// does not have. A staged run keeps the per-item wording; a role-staffed one keeps its own.
	const hint = (format: "one_off" | "pipeline", structure: typeof base.structure) =>
		step(setupSteps({ ...base, format, structure }), "pricing")?.hint;
	assertEquals(hint("one_off", "single_stage"), "Set the project's budget.");
	assertEquals(hint("pipeline", "single_stage"), "Set the ticket price.");
	assertEquals(hint("one_off", "one_off"), "Give every milestone a price.");
	assertEquals(hint("pipeline", "standard"), "Give every stage a price.");
	assertEquals(hint("one_off", "single_task"), "Set the engagement's budget.");
});

test("the Timeline preset applies only where there is a stage run to describe", () => {
	for (const structure of ["standard", "one_off", "single_stage", "single_task"] as const) {
		assertEquals(timelinePresetApplies(structure), hasStages(structure), structure);
	}
});

test("a session keeps the stage rule unchanged — a session IS the stage list", () => {
	const steps = setupSteps({ ...base, format: "session" });
	assertEquals(requiredKeys(steps), ["title", "format", "pricing", "stages"]);
	assertEquals(step(steps, "stages")?.label, "Sessions");
});

test("the staffing row is named for the format it belongs to", () => {
	assertEquals(step(setupSteps(base), "stages")?.label, "Stages");
	assertEquals(step(setupSteps({ ...base, format: "one_off" }), "stages")?.label, "Milestones");
	assertEquals(
		step(setupSteps({ ...base, format: "one_off", structure: "single_task" }), "roles")?.label,
		"Team roles",
	);
});

// #endregion

// #region What counts as done

test("format is satisfied from creation — the baseline the create modal pre-fills", () => {
	// It carries a default at the modal, so it is a fact about the project rather than an errand.
	assertEquals(step(setupSteps(base), "format")?.done, true);
	assertEquals(step(setupSteps(base), "format")?.required, true);
});

test("a title of whitespace is not a title", () => {
	assertEquals(step(setupSteps({ ...base, title: "   " }), "title")?.done, false);
	assertEquals(step(setupSteps({ ...base, title: "Rebrand" }), "title")?.done, true);
});

test("an emptied rich-text editor does not tick the description off", () => {
	// An emptied RichTextEditor emits markup, not "". Trimming alone would call this described.
	assertEquals(
		step(setupSteps({ ...base, description: "<p><br></p>" }), "description")?.done,
		false,
	);
	assertEquals(
		step(setupSteps({ ...base, description: "<p>&nbsp;</p>" }), "description")?.done,
		false,
	);
	assertEquals(
		step(setupSteps({ ...base, description: "<p>Scope</p>" }), "description")?.done,
		true,
	);
});

test("pricing counts a priced stage; the project amount answers only for a role-staffed shape", () => {
	assertEquals(step(setupSteps(base), "pricing")?.done, false);
	assertEquals(
		step(setupSteps({ ...base, stages: [priced("s1", 0, 120_00)] }), "pricing")?.done,
		true,
	);
	// A project amount on a STAGE-BEARING shape is not the primary figure and never satisfies the rung
	// — the Budget section is not even rendered there, so counting it would tick a rung off against a
	// field the owner cannot see.
	assertEquals(
		step(
			setupSteps({ ...base, budget: { ...DEFAULT_PROJECT_BUDGET, amountCents: 500_00 } }),
			"pricing",
		)?.done,
		false,
	);
	assertEquals(
		step(
			setupSteps({
				...base,
				format: "one_off",
				structure: "single_task",
				budget: { ...DEFAULT_PROJECT_BUDGET, amountCents: 500_00 },
			}),
			"pricing",
		)?.done,
		true,
	);
});

test("the Budget section's visibility and the pricing rung read ONE predicate", () => {
	// The invariant that keeps a project from being held back by a figure the form does not render:
	// `pricedAtProjectLevel` decides whether the section exists, and `pricingSatisfied` branches on the
	// same call. Wherever the section is absent, the rung must be measuring stages instead.
	const shapes = [
		{ format: "pipeline", structure: "standard" },
		{ format: "pipeline", structure: "single_stage" },
		{ format: "one_off", structure: "one_off" },
		{ format: "one_off", structure: "single_stage" },
		{ format: "one_off", structure: "single_task" },
		{ format: "session", structure: "standard" },
	] as const;

	for (const shape of shapes) {
		const withBudgetOnly = {
			...base,
			...shape,
			budget: { ...DEFAULT_PROJECT_BUDGET, amountCents: 500_00 },
			stages: [],
			roles: [],
		};
		assertEquals(
			pricingSatisfied(withBudgetOnly),
			pricedAtProjectLevel(shape.structure),
			`${shape.format}/${shape.structure}: a project amount satisfied pricing without a Budget section`,
		);

		// And every stage-priced shape is satisfied by its stages, with no project amount at all.
		if (!pricedAtProjectLevel(shape.structure)) {
			assert(
				pricingSatisfied({ ...base, ...shape, stages: [priced("s1", 0, 120_00)] }),
				`${shape.format}/${shape.structure}: a priced stage did not satisfy pricing`,
			);
		}
	}
});

test("a stage-bearing shape with no stages yet reads as unpriced, not as project-priced", () => {
	// It used to fall through to `budget.amountCents`. Once the Budget section became conditional that
	// was a requirement with no field behind it anywhere on the page — the `stages` rung is what tells
	// the owner to add one, and this rung measures it afterwards.
	const empty = { ...base, budget: { ...DEFAULT_PROJECT_BUDGET, amountCents: 900_00 }, stages: [] };
	assertEquals(pricingSatisfied(empty), false);
	assertEquals(step(setupSteps(empty), "stages")?.done, false);
});

test("a FLAT project is priced by its ROOT stage, not by the rows the toggle left behind", () => {
	// Turning stages off does not delete them — their tickets, submissions and escrow hang off those
	// rows — so a flat project can carry several while its Details section renders one. Measuring the
	// hidden remainder held publishing back from behind a section that does not show it, which is the
	// same defect as a rung asking for a Budget field the form no longer renders.
	const flat = {
		...base,
		structure: "single_stage" as const,
		stages: [priced("root", 0, 250_00), priced("left", 1, null), priced("over", 2, null)],
	};
	assertEquals(pricedStages(flat.structure, flat.stages).map((s) => s.id), ["root"]);
	assert(pricingSatisfied(flat));
	assertEquals(step(setupSteps(flat), "pricing")?.done, true);

	// An unpriced ROOT is still unpriced: the one stage the form does show has to carry a figure.
	const noRoot = { ...flat, stages: [priced("root", 0, null), priced("left", 1, 999_00)] };
	assertFalse(pricingSatisfied(noRoot));
});

test("a STAGED run is still measured in full — every stage is on the page", () => {
	const staged = {
		...base,
		structure: "standard" as const,
		stages: [priced("a", 0, 120_00), priced("b", 1, null)],
	};
	assertEquals(pricedStages(staged.structure, staged.stages).length, 2);
	assertFalse(pricingSatisfied(staged));
});

test("a flat one-off's rolled-up budget ignores the stages it no longer shows", () => {
	// Otherwise the listing would advertise a total made partly of prices nobody can see or change.
	const setup = reconcileSetup(patchOf({
		format: "one_off",
		structure: "single_stage",
		stages: [priced("root", 0, 250_00), priced("left", 1, 800_00)],
	}));
	assertEquals(setup.budget.amountCents, 250_00);
});

test("only a Direct Deliverable is priced at the project level", () => {
	assert(pricedAtProjectLevel("single_task"));
	// A FLAT engagement prices its ROOT stage through the Details section, because
	// `finance.fn_hold_ticket_escrow` reads `unit_price_cents` and can see no figure stored elsewhere.
	assertFalse(pricedAtProjectLevel("single_stage"));
	assertFalse(pricedAtProjectLevel("standard"));
	assertFalse(pricedAtProjectLevel("one_off"));
});

test("EVERY stage must be priced, not merely one of them", () => {
	// The rule this replaced was `.some(...)`, which ticked pricing off for a run whose second
	// milestone still cost nothing — and the escrow hold on that stage's first ticket would then be
	// taken against a NULL.
	const partly = [priced("s1", 0, 120_00), priced("s2", 1, null)];
	assertEquals(step(setupSteps({ ...base, stages: partly }), "pricing")?.done, false);

	const fully = [priced("s1", 0, 120_00), priced("s2", 1, 80_00)];
	assertEquals(step(setupSteps({ ...base, stages: fully }), "pricing")?.done, true);
});

test("a rolled-up project budget cannot stand in for an unpriced stage", () => {
	// `reconcileSetup` writes the running total of the PRICED stages into `budget.amountCents`, so a
	// half-priced run carries a non-null project amount. A rule that consulted it first would read
	// that partial sum as a finished answer.
	const half = reconcileSetup(patchOf({
		format: "one_off",
		structure: "one_off",
		stages: [priced("s1", 0, 120_00), priced("s2", 1, null)],
	}));
	assertEquals(half.budget.amountCents, 120_00);
	assertEquals(step(half.steps, "pricing")?.done, false);
});

test("a named role's bonus is NOT a primary figure", () => {
	// It is an amount on top of the ticket price, so a project whose only number is a role bonus has
	// priced nothing — and must not read as priced.
	assertEquals(
		step(
			setupSteps({
				...base,
				structure: "single_task",
				roles: [{ ...role, budgetCents: 400_00 }],
			}),
			"pricing",
		)?.done,
		false,
	);
	// The role-staffed engagement's primary figure is the project's own budget.
	assertEquals(
		step(
			setupSteps({
				...base,
				structure: "single_task",
				budget: { ...DEFAULT_PROJECT_BUDGET, amountCents: 400_00 },
				roles: [role],
			}),
			"pricing",
		)?.done,
		true,
	);
});

test("an unpriced stage does not satisfy pricing — null is not zero", () => {
	// A stage silently defaulted to 0 would tick pricing off with a number nobody typed.
	assertEquals(step(setupSteps({ ...base, stages: [stage] }), "pricing")?.done, false);
});

test("publish reads the lifecycle status, and an absent status is a draft", () => {
	assertEquals(step(setupSteps(base), "publish")?.done, false);
	assertEquals(step(setupSteps({ ...base, status: "draft" }), "publish")?.done, false);
	assertEquals(step(setupSteps({ ...base, status: "active" }), "publish")?.done, true);
});

// #endregion

// #region Completeness

test("completeness is an integer in 0..100", () => {
	const cases: ProjectSetupStepsInput[] = [
		base,
		{ ...base, title: "Rebrand" },
		{ ...base, title: "Rebrand", description: "<p>Scope</p>" },
		{
			...base,
			title: "Rebrand",
			description: "<p>Scope</p>",
			status: "active",
			budget: { ...DEFAULT_PROJECT_BUDGET, amountCents: 1_000_00 },
			stages: [stage],
		},
	];
	for (const input of cases) {
		const value = setupCompleteness(setupSteps(input));
		assertEquals(Number.isInteger(value), true, `not an integer: ${value}`);
		assert(value >= 0 && value <= 100, `out of range: ${value}`);
	}
});

test("an empty ladder is 0%, not NaN", () => {
	assertEquals(setupCompleteness([]), 0);
});

test("a fully configured project reads 100%", () => {
	const steps = setupSteps({
		...base,
		title: "Rebrand",
		description: "<p>Scope</p>",
		budget: { ...DEFAULT_PROJECT_BUDGET, amountCents: 1_000_00 },
		// PRICED, and that is not incidental. A project-level amount no longer stands in for a stage
		// that costs nothing: the pricing rung asks every stage for its own figure, because that is the
		// one `finance.fn_hold_ticket_escrow` reads when a ticket on it is claimed.
		// Scoped as well: every stage says what it delivers before the run can publish (Decision #779).
		stages: [{ ...priced("stage-1", 0, 1_000_00), description: "<p>Logo and guidelines</p>" }],
		status: "active",
	});
	assertEquals(setupCompleteness(steps), 100);
});

test("a stage without a scope holds the stages rung; a personal stage asks for no price", () => {
	const scoped = { ...priced("paid", 0, 500_00), description: "<p>Build it</p>" };
	const own = {
		...blankStage("own", "Sign-off", 1),
		personal: true,
		description: "<p>We review it</p>",
	};
	const unscoped = setupSteps({
		...base,
		title: "Rebrand",
		stages: [scoped, { ...own, description: "" }],
	});
	assertEquals(unscoped.find((s) => s.key === "stages")?.done, false);
	assertEquals(unscoped.find((s) => s.key === "pricing")?.done, true);

	const ready = setupSteps({ ...base, title: "Rebrand", stages: [scoped, own] });
	assertEquals(ready.find((s) => s.key === "stages")?.done, true);
	assertEquals(pricedStages(base.structure, [scoped, own]).map((s) => s.id), ["paid"]);
});

// #endregion

// #region The Preview gate

test("previewReady is EXACTLY every required step done", () => {
	const ready: ProjectSetupStep[] = [
		{ key: "title", label: "Title", done: true, required: true, hint: "" },
		{ key: "description", label: "Description", done: false, required: false, hint: "" },
	];
	assertEquals(previewReady(ready), true);

	const blocked: ProjectSetupStep[] = [
		{ key: "title", label: "Title", done: false, required: true, hint: "" },
		{ key: "description", label: "Description", done: true, required: false, hint: "" },
	];
	assertEquals(previewReady(blocked), false);
});

test("an incomplete project can still be previewable — the bar is not the gate", () => {
	// Description, Rules and Publish are optional, so a previewable project reads well short of 100%.
	const steps = setupSteps({
		...base,
		title: "Rebrand",
		stages: [{ ...stage, unitPriceCents: 120_00, description: "<p>Concepts</p>" }],
	});
	assertEquals(previewReady(steps), true);
	assert(setupCompleteness(steps) < 100);
});

test("a titled, priced Direct Deliverable with no roles IS previewable", () => {
	// A one-off without milestones: the roles are optional, so the gate waits only on the title and
	// the price. The bar still reads short of 100% — the row is on the ladder and not done.
	const steps = setupSteps({
		...base,
		format: "one_off",
		structure: "single_task",
		title: "Poster",
		budget: { ...DEFAULT_PROJECT_BUDGET, amountCents: 200_00 },
	});
	assertEquals(previewReady(steps), true);
	assert(setupCompleteness(steps) < 100);
});

test("an UNPRICED Direct Deliverable is still not previewable — relaxing roles did not relax pricing", () => {
	const steps = setupSteps({
		...base,
		format: "one_off",
		structure: "single_task",
		title: "Poster",
	});
	assertEquals(previewReady(steps), false);
	assertEquals(outstandingSteps(steps).map((s) => s.key), ["pricing"]);
});

// #endregion

// #region reconcileSetup

test("reconcileSetup RE-DERIVES the trio and never believes the caller", () => {
	// A client that posts completeness: 100 over an empty project must be overruled, not trusted.
	const forged = {
		slug: "rebrand",
		title: "",
		steps: [],
		completeness: 100,
		previewReady: true,
	} as unknown as ProjectSetupPatch;

	const setup = reconcileSetup(forged);
	assert(setup.completeness < 100);
	assertEquals(setup.previewReady, false);
	assert(setup.steps.length > 0);
	assertEquals(setup.completeness, setupCompleteness(setup.steps));
	assertEquals(setup.previewReady, previewReady(setup.steps));
});

test("reconcileSetup carries the screening questions, a patch's list over the stored one (#779)", () => {
	const stored = [{ id: "q1", kind: "text" as const, label: "Portfolio link", required: true }];
	const saved = [{ id: "q2", kind: "boolean" as const, label: "Can you start this week?" }];
	const base = { screeningQuestions: stored } as unknown as ProjectSetupPatch;
	assertEquals(reconcileSetup(base).screeningQuestions?.map((q) => q.id), ["q1"]);
	assertEquals(
		reconcileSetup(base, { screeningQuestions: saved } as unknown as ProjectSetupPatch)
			.screeningQuestions?.map((q) => q.id),
		["q2"],
	);
	assertEquals(reconcileSetup({}).screeningQuestions, []);
});

test("reconcileSetup fills a defaulted, coherent setup from nothing", () => {
	const setup = reconcileSetup({});
	assertEquals(setup.format, "pipeline");
	assertEquals(setup.structure, "standard");
	assertEquals(setup.sessionKind, "none");
	assertEquals(setup.status, "draft");
	assertEquals(setup.viewerIsClient, false);
	// A draft nobody has configured must not default to discoverable.
	assertEquals(setup.rules.visibility, "invite_only");
	assertEquals(setup.rules.ndaSource, "platform");
	assertEquals(setup.rules.ndaRequired, false);
	assertEquals(setup.rules.ndaDocumentId, null);
	assertEquals(setup.budget.amountCents, null);
});

test("a patch carrying one rule does not blank the others", () => {
	const setup = reconcileSetup(
		{
			slug: "rebrand",
			title: "Rebrand",
			rules: { ...DEFAULT_PROJECT_RULES, ndaRequired: true, ndaSource: "platform" },
		},
		{ rules: { visibility: "public" } },
	);
	assertEquals(setup.rules.visibility, "public");
	assertEquals(setup.rules.ndaRequired, true);
	assertEquals(setup.rules.ndaSource, "platform");
	assertEquals(setup.rules.ndaRequired, true);
	assertEquals(setup.rules.timelinePreset, "sequential");
});

test("a patch replaces the stage array wholesale", () => {
	// Create/update/remove reconciliation is an identity question answered against the database; two
	// arrays cannot express it, so the fold must not pretend to merge them.
	const setup = reconcileSetup(
		{ stages: [stage, { ...stage, id: "stage-2", name: "Build", order: 1 }] },
		{ stages: [{ ...stage, id: "stage-2", name: "Build", order: 0 }] },
	);
	assertEquals(setup.stages.length, 1);
	assertEquals(setup.stages[0].id, "stage-2");
});

test("reconcileSetup agrees with the standalone helpers on the same input", () => {
	const input: ProjectSetupPatch = {
		slug: "rebrand",
		title: "Rebrand",
		format: "session",
		description: "<p>Six weekly sittings.</p>",
		stages: [{
			...stage,
			name: "Session 1",
			unitPriceCents: 80_00,
			description: "<p>A sitting</p>",
		}],
		status: "active",
	};
	const setup = reconcileSetup(input);
	assertEquals(setup.steps, setupSteps(setup));
	assertEquals(setup.completeness, 100);
	assertEquals(setup.previewReady, true);
});

// #endregion

/** `base` as a mutable patch — its arrays are `readonly` for `setupSteps`, which only reads them. */
function patchOf(over: Partial<ProjectSetupPatch> = {}): ProjectSetupPatch {
	return {
		title: base.title,
		format: base.format,
		structure: base.structure,
		description: base.description,
		budget: base.budget,
		rules: base.rules,
		stages: [...base.stages],
		roles: [...base.roles],
		...over,
	};
}

// #region Publish intent versus live visibility
test("a draft is unlisted whatever its owner intends", () => {
	// The safety property, and the reason there are two fields at all. `liveVisibilityFor` does not
	// consult the intent on a draft, does not consult readiness, and cannot be talked out of it by a
	// payload — so no sequence of saves can put a half-written engagement on Explore.
	for (const intent of ["public", "unlisted", "invite_only"] as const) {
		assertEquals(liveVisibilityFor("draft", intent), "unlisted");
	}
});

test("publishing promotes the intent verbatim", () => {
	assertEquals(liveVisibilityFor("active", "public"), "public");
	assertEquals(liveVisibilityFor("active", "invite_only"), "invite_only");
	// And a project pulled back to draft re-hides, rather than staying on Explore under a status that
	// says it is no longer live.
	assertEquals(liveVisibilityFor("draft", "public"), "unlisted");
});

test("reconcileSetup re-derives liveVisibility and never folds it from a patch", () => {
	const draft = reconcileSetup(patchOf({
		status: "draft",
		rules: { ...DEFAULT_PROJECT_RULES, visibility: "public" },
	}));
	assertEquals(draft.rules.visibility, "public");
	assertEquals(draft.liveVisibility, "unlisted");

	// A client asserting the row is already public is overruled, exactly as `completeness` is: the
	// field is a function of the status and the intent, so a payload cannot make it disagree with the
	// status sitting beside it in the same object.
	const forged = reconcileSetup(
		patchOf({ status: "draft" }),
		{ liveVisibility: "public" } as never,
	);
	assertEquals(forged.liveVisibility, "unlisted");

	// The same intent, once the status moves, is in effect.
	const live = reconcileSetup(patchOf({
		status: "active",
		rules: { ...DEFAULT_PROJECT_RULES, visibility: "public" },
	}));
	assertEquals(live.liveVisibility, "public");
});

test("a created project's intent is public and is not DEFAULT_PROJECT_RULES", () => {
	// Two different defaults for two different situations. `invite_only` is the fallback where nobody
	// chose anything; `public` expresses the evident intent of someone who just created a project in
	// order to hire against it. Collapsing them would either hide every new project from the people
	// meant to bid on it, or make the conservative fallback stop being conservative.
	assertEquals(CREATED_PUBLISH_VISIBILITY, "public");
	assertEquals(DEFAULT_PROJECT_RULES.visibility, "invite_only");
});
// #endregion

// #region The three project types
/**
 * The three types the product offers, and the two columns each one stores.
 *
 * These pin a rule that was WRONG in the shipped code for as long as both surfaces existed: the
 * create wizard's Task card minted `single_task` while the setup form's has-stages toggle minted
 * `single_stage`, so the same product arrived in two shapes depending on which surface a client
 * happened to use — and the two render different sections, because one is staffed by roles and the
 * other prices its root stage. Nothing could see it: each half was individually correct.
 *
 * Every assertion here is therefore about AGREEMENT between the two directions, not about either one
 * in isolation.
 */
test("each type round-trips through its stored columns", () => {
	for (const type of ProjectTypeChoice.options) {
		const { format, structure } = columnsForProjectType(type);
		assertEquals(
			projectTypeOf(format, structure),
			type,
			`${type} stored as ${format}/${structure} and read back as something else`,
		);
	}
});

test("a Task is a one-off with milestones off, and the ONLY one", () => {
	assertEquals(columnsForProjectType("task"), { format: "one_off", structure: "single_task" });
	assertFalse(hasStages(columnsForProjectType("task").structure));
	// The other two both carry a stage run. A type that lost its stages would silently take its
	// engagement's whole stage section off the page.
	assert(hasStages(columnsForProjectType("one_off").structure));
	assert(hasStages(columnsForProjectType("pipeline").structure));
});

test("the type control writes the same columns the create payload does", () => {
	// One mapping, reached two ways: the settings selector goes through `columnsForProjectType` and
	// the create write through `createFormatToColumns`. They must not be two implementations.
	for (const type of ProjectTypeChoice.options) {
		const [format, staged] = createInputForType(type);
		assertEquals(
			createFormatToColumns(format, staged),
			columnsForProjectType(type),
			`${type} is minted and converted into different shapes`,
		);
	}
});

test("no type writes the orphaned single_stage shape", () => {
	// `single_stage` was what the retired toggle wrote for a stage-less engagement of either format,
	// and nothing in the product has a word for a pipeline with no stages. Rows already holding it
	// still render; nothing may CREATE another.
	for (const type of ProjectTypeChoice.options) {
		assertEquals(
			columnsForProjectType(type).structure === "single_stage",
			false,
			`${type} wrote single_stage`,
		);
	}
});

test("a stored shape the selector cannot write still reads as a type", () => {
	// Total over every legacy pair, because the selector renders whatever this returns: a stage-less
	// one-off is a Task however it was recorded, and a stage-less PIPELINE is still a pipeline —
	// calling it a Task would state a decision its owner never made.
	assertEquals(projectTypeOf("one_off", "single_stage"), "task");
	assertEquals(projectTypeOf("pipeline", "single_stage"), "pipeline");
	// A session is the one shape with no type. It is described by the form and never offered by it,
	// so the caller has to handle the absence rather than being handed a wrong word.
	assertEquals(projectTypeOf("session", "single_stage"), null);
	assertEquals(projectTypeOf("session", "standard"), null);
});

test("a Task is exactly the stored pairs that read as one", () => {
	// Every surface that simplifies itself for a Task asks this one question, so it must agree with
	// `projectTypeOf` on every pair — including the legacy `single_stage` one-off, which reads as a Task
	// in the settings selector and would otherwise keep a Task's lane on one screen and not the next.
	assert(isTaskProject("one_off", "single_task"));
	assert(isTaskProject("one_off", "single_stage"));
	assertFalse(isTaskProject("one_off", "one_off"), "a one-off WITH milestones has a timeline");
	assertFalse(isTaskProject("pipeline", "single_stage"), "a flat pipeline is still a pipeline");
	assertFalse(isTaskProject("pipeline", "standard"));
	assertFalse(isTaskProject("session", "single_stage"), "a session is never a Task");
	for (const type of ProjectTypeChoice.options) {
		const { format, structure } = columnsForProjectType(type);
		assertEquals(isTaskProject(format, structure), type === "task", `${type} round trip`);
	}
});

test("every type has a label and a hint", () => {
	// The maps are what three surfaces render. A member added to the enum without an entry here would
	// type-check and then paint an empty segment.
	for (const type of ProjectTypeChoice.options) {
		assert(PROJECT_TYPE_LABEL[type].trim().length > 0, `${type} has no label`);
		assert(PROJECT_TYPE_HINT[type].trim().length > 0, `${type} has no hint`);
	}
});
// #endregion

// #region Stage sequencing

test("a stage may never wait for itself", () => {
	const stages = [priced("a", 0, 100), priced("b", 1, 100)];
	assert(wouldCycle(stages, "a", "a"));
	assertFalse(wouldCycle(stages, "b", "a"));
});

test("a cycle is detected however long the chain", () => {
	// a <- b <- c. Pointing `a` at `c` closes the loop, and nothing on the row itself says so.
	const stages = [
		{ ...priced("a", 0, 100), startsWithId: null },
		{ ...priced("b", 1, 100), startsWithId: "a" },
		{ ...priced("c", 2, 100), startsWithId: "b" },
	];
	assert(wouldCycle(stages, "a", "c"));
	assert(wouldCycle(stages, "a", "b"));
	assertFalse(wouldCycle(stages, "c", "a"));
});

test("a graph that ALREADY contains a cycle terminates", () => {
	// Not an optimisation — it is what makes the function total. A legacy row, a concurrent edit or a
	// hand-written database change can produce this, and a validator that hangs on bad data is worse
	// than one that rejects it.
	const stages = [
		{ ...priced("a", 0, 100), startsWithId: "b" },
		{ ...priced("b", 1, 100), startsWithId: "a" },
	];
	assertFalse(wouldCycle(stages, "c", "a"));
});

test("the predecessor dropdown offers no choice that would close a loop", () => {
	const stages = [
		{ ...priced("a", 0, 100), startsWithId: null },
		{ ...priced("b", 1, 100), startsWithId: "a" },
		{ ...priced("c", 2, 100), startsWithId: "b" },
	];
	// `a` may wait for nothing here: `b` and `c` both lead back to it.
	assertEquals(stagePredecessorOptions(stages, "a").map((x) => x.id), []);
	// `c` may wait for either of the two above it.
	assertEquals(stagePredecessorOptions(stages, "c").map((x) => x.id), ["a", "b"]);
	// And never for itself.
	for (const id of ["a", "b", "c"]) {
		assertFalse(
			stagePredecessorOptions(stages, id).some((x) => x.id === id),
			`${id} was offered itself`,
		);
	}
});

test("a sequential stage left at the stage above is stored waiting for it, by id (#593)", () => {
	assertEquals(resolveStageStart("sequential", null, "a"), {
		dependency: "sequential",
		startsWithId: "a",
	});
});

test("a sequential stage with nothing above it starts with the project (#593)", () => {
	assertEquals(resolveStageStart("sequential", null, null), {
		dependency: "parallel",
		startsWithId: null,
	});
});

test("a named predecessor and a parallel stage are stored as they are (#593)", () => {
	assertEquals(resolveStageStart("sequential", "b", "a"), {
		dependency: "sequential",
		startsWithId: "b",
	});
	assertEquals(resolveStageStart("parallel", null, "a"), {
		dependency: "parallel",
		startsWithId: null,
	});
});

test("the stage guards' codes are the three the database raises, and nothing else (#593)", () => {
	assertEquals([...STAGE_GUARD_CODES], ["dependency_cycle", "dependency_foreign", "route_foreign"]);
	for (const code of STAGE_GUARD_CODES) assert(isStageGuardCode(code));
	for (const other of ["not_allowed", "self_dependency", "", null, undefined, 3]) {
		assertFalse(isStageGuardCode(other));
	}
});
// #endregion

// #region The budget roll-up

test("a one-off's project budget is the sum of its milestone fees", () => {
	const setup = reconcileSetup(patchOf({
		format: "one_off",
		structure: "one_off",
		stages: [priced("s1", 0, 120_00), priced("s2", 1, 80_00), priced("s3", 2, 50_00)],
	}));
	assertEquals(setup.budget.amountCents, 250_00);
});

test("a PIPELINE's budget is never the sum of its stage prices", () => {
	// A pipeline stage's price is a per-TICKET rate over a stage that may run fifty tickets, so the
	// sum is the cost of nothing — and `budget_amount_cents` is what the feed card and the public
	// listing read. Rolling it up here would advertise a figure nobody is being charged.
	const setup = reconcileSetup(patchOf({
		format: "pipeline",
		structure: "standard",
		stages: [priced("s1", 0, 120_00), priced("s2", 1, 80_00)],
	}));
	assertEquals(setup.budget.amountCents, null);
});

test("a session's budget is not rolled up either — its price is one sitting's rate", () => {
	const setup = reconcileSetup(patchOf({
		format: "session",
		stages: [priced("s1", 0, 60_00)],
	}));
	assertEquals(setup.budget.amountCents, null);
});

test("an unpriced run keeps whatever budget it had rather than being blanked", () => {
	// Clearing it would discard a figure the create modal legitimately collected before any stage
	// existed, on the way to storing nothing in its place.
	const setup = reconcileSetup(patchOf({
		format: "one_off",
		structure: "one_off",
		budget: { ...DEFAULT_PROJECT_BUDGET, amountCents: 900_00 },
		stages: [priced("s1", 0, null)],
	}));
	assertEquals(setup.budget.amountCents, 900_00);
});

test("a role-staffed engagement keeps its typed amount — it has no stages to sum", () => {
	const setup = reconcileSetup(patchOf({
		structure: "single_task",
		budget: { ...DEFAULT_PROJECT_BUDGET, amountCents: 400_00 },
		roles: [role],
		stages: [],
	}));
	assertEquals(setup.budget.amountCents, 400_00);
});

test("the roll-up leaves the currency and the type alone", () => {
	const setup = reconcileSetup(patchOf({
		format: "one_off",
		structure: "one_off",
		budget: { budgetType: "fixed_price", amountCents: null, currency: "EUR" },
		stages: [priced("s1", 0, 120_00)],
	}));
	assertEquals(setup.budget.currency, "EUR");
	assertEquals(setup.budget.budgetType, "fixed_price");
	assertEquals(setup.budget.amountCents, 120_00);
});
// #endregion

// #region Post-onboarding immutability
/**
 * The immutability rules, pinned.
 *
 * Each of these decides whether a client may rewrite a term somebody has already agreed to work
 * under. The failure is silent in the direction that matters: a rule that under-locks reprices a
 * freelancer's stage with nothing on any screen to say so, which is why the cases below check the
 * SHAPE of the answer rather than sampling one convenient project.
 */

/** A stage carrying providers, for the rules that count them. */
const staffed = (id: string, order: number, count: number) => ({
	...blankStage(id, `Stage ${order + 1}`, order),
	onboardedCount: count,
});

test("nobody onboarded leaves every term editable", () => {
	const stages = [staffed("s1", 0, 0), staffed("s2", 1, 0)];
	const input = { structure: "standard" as const, onboardedCount: 0 };
	assertFalse(projectOnboarded(input));
	assertFalse(shapeLocked(input));
	assertFalse(projectPriceLocked(input));
	assertEquals(lockedStagePriceIds(input, stages).size, 0);
});

test("the price lock is PER STAGE, not per project", () => {
	// The whole reason it returns a set. A run whose second milestone has been staffed must still be
	// priceable at its fourth, or staffing one stage freezes the engagement's remaining commercials.
	const stages = [staffed("s1", 0, 2), staffed("s2", 1, 0), staffed("s3", 2, 1)];
	const locked = lockedStagePriceIds({ structure: "standard", onboardedCount: 3 }, stages);
	assertEquals([...locked].sort(), ["s1", "s3"]);
});

test("the SHAPE locks on the project total, even when one stage is empty", () => {
	// Distinct from the rule above and deliberately coarser: turning a staffed pipeline flat, or
	// switching its format, strands every provider hired onto any stage — so it is the project's
	// count that decides, never an individual stage's.
	assert(shapeLocked({ onboardedCount: 1 }));
});

test("a FLAT engagement locks its root stage on the PROJECT's count", () => {
	// A flat project's root stage IS the engagement — `pricedStages` collects only that one and
	// `fn_hold_ticket_escrow` reads its price — so anybody hired anywhere was hired against it, even
	// though the stage row itself carries no assignment of its own.
	const stages = [staffed("root", 0, 0), staffed("leftover", 1, 0)];
	const locked = lockedStagePriceIds({ structure: "single_stage", onboardedCount: 1 }, stages);
	assertEquals([...locked], ["root"]);
});

test("a FLAT engagement still locks a hidden stage that has its own providers", () => {
	// Turning stages off does not delete the rows a staged run left behind — their tickets and escrow
	// hang off them — so a stage the Details section never renders can still be staffed, and the write
	// path must refuse a price change on it rather than let it be repriced out of sight.
	const stages = [staffed("root", 0, 0), staffed("hidden", 1, 2)];
	const locked = lockedStagePriceIds({ structure: "single_stage", onboardedCount: 2 }, stages);
	assertEquals([...locked].sort(), ["hidden", "root"]);
});

test("a role-staffed engagement locks its project amount and no stage", () => {
	// Its figure lives on the project row, because `single_task` is the one structure with no stage to
	// carry a price. Locking a stage there would freeze a control the form does not render.
	const input = { structure: "single_task" as const, onboardedCount: 1 };
	assert(projectPriceLocked(input));
	assertEquals(lockedStagePriceIds(input, [staffed("s1", 0, 3)]).size, 0);
});

test("a staged engagement never locks the project amount", () => {
	// The Budget section does not render for it, and on a milestone run the amount is DERIVED from the
	// stage fees — so a lock there would freeze a number nobody types and fight the roll-up.
	assertFalse(projectPriceLocked({ structure: "standard", onboardedCount: 5 }));
	assertFalse(projectPriceLocked({ structure: "one_off", onboardedCount: 5 }));
	assertFalse(projectPriceLocked({ structure: "single_stage", onboardedCount: 5 }));
});

test("a Task's stage is saved at its Budget, the price escrow charges", () => {
	// The money doors read the stage's price and the form asks for the Budget, so a save that moved one
	// of them alone would show one figure and charge another (Decision #783).
	const task = { structure: "single_task" as const, onboardedCount: 0, bought: false };
	assertEquals(taskStagePriceCents({ ...task, amountCents: 2_500_00 }), 2_500_00);
	// Zero is a price, and an emptied Budget is no price: neither leaves the old one behind.
	assertEquals(taskStagePriceCents({ ...task, amountCents: 0 }), 0);
	assertEquals(taskStagePriceCents({ ...task, amountCents: null }), null);
});

test("a hired Task, a bought Task with no Budget and every other shape keep their stage's price", () => {
	// Hired: the price is theirs, and the database refuses to move it, so a save must not try.
	assertEquals(
		taskStagePriceCents({
			structure: "single_task",
			onboardedCount: 1,
			bought: false,
			amountCents: 900_00,
		}),
		undefined,
	);
	// Bought: an empty Budget says nothing, but one somebody set still counts.
	const bought = { structure: "single_task" as const, onboardedCount: 0, bought: true };
	assertEquals(taskStagePriceCents({ ...bought, amountCents: null }), undefined);
	assertEquals(taskStagePriceCents({ ...bought, amountCents: 900_00 }), 900_00);
	// Everywhere else the stages carry the prices and the Budget is at most their total.
	for (const structure of ["standard", "one_off", "single_stage"] as const) {
		assertEquals(
			taskStagePriceCents({ structure, onboardedCount: 0, bought: false, amountCents: 900_00 }),
			undefined,
			structure,
		);
	}
});

test("the lock reason names what the reader can actually see", () => {
	// A flat project has its stage list switched off, so explaining its frozen price by naming a stage
	// points at something absent from the page.
	assertEquals(priceLockReasonFor("standard"), STAGE_PRICE_LOCK_REASON);
	assertEquals(priceLockReasonFor("one_off"), STAGE_PRICE_LOCK_REASON);
	assertEquals(priceLockReasonFor("single_stage"), PROJECT_PRICE_LOCK_REASON);
	assertEquals(priceLockReasonFor("single_task"), PROJECT_PRICE_LOCK_REASON);
});

test("an assignment status nobody recognised counts as onboarded", () => {
	// The deny-list's whole direction. `stage_assignments.status` is free text with no CHECK, so a
	// value added tomorrow must LOCK: over-locking withholds an edit somebody can ask about, and
	// under-locking reprices agreed work with nothing on screen to reveal it.
	assert(countsAsOnboarded("some_state_invented_next_year"));
	assert(countsAsOnboarded("assigned"));
	assert(countsAsOnboarded("accepted"));
	// An agreement survives the person leaving, and escrow may already have moved against it.
	assert(countsAsOnboarded("released"));
	assert(countsAsOnboarded("cancelled"));
	assert(countsAsOnboarded("completed"));
});

test("the two states where no agreement was ever reached do not lock", () => {
	assertFalse(countsAsOnboarded("declined"));
	// Decision #80 parks a blueprint-instantiated row here and documents it as the state where nobody
	// is committed to anything — counting it would price-lock a draft from birth.
	assertFalse(countsAsOnboarded("pending_funding"));
	assertEquals([...ONBOARDED_ASSIGNMENT_EXCLUDED].sort(), ["declined", "pending_funding"]);
});

test("reconcileSetup re-grafts stage counts from the base and ignores the patch", () => {
	// The un-forgeability property. A payload that asserted `onboardedCount: 0` would be unlocking the
	// very field it is trying to change, in the one function every surface derives its locks from.
	const setup = reconcileSetup(
		patchOf({ stages: [staffed("s1", 0, 4)], onboardedCount: 4 }),
		{ stages: [{ ...staffed("s1", 0, 0), unitPriceCents: 1 }], onboardedCount: 0 },
	);
	assertEquals(setup.stages[0].onboardedCount, 4);
	assertEquals(setup.onboardedCount, 4);
	// The edit itself still lands — the guard freezes a figure, it does not freeze the fold.
	assertEquals(setup.stages[0].unitPriceCents, 1);
});

test("a stage the base does not know has onboarded nobody", () => {
	// A stage added a moment ago cannot be carrying providers, and reading `undefined` as anything but
	// zero would lock a brand new row on its first render.
	const setup = reconcileSetup(
		patchOf({ stages: [staffed("s1", 0, 2)] }),
		{ stages: [staffed("s1", 0, 2), staffed("stage-draft-9", 1, 7)] },
	);
	assertEquals(setup.stages[1].onboardedCount, 0);
});
// #endregion

// #region Stage timing
/**
 * When the timing group is worth asking about.
 *
 * Every control it holds is relative — where this stage sits among the others — so on a run with no
 * others the whole group is an affordance nothing reads. The two ways to get there are independent,
 * and each of these pins one of them, because a fix written against either alone leaves the other
 * shipping a dead control.
 */
test("a run with two or more stages asks about timing", () => {
	assert(stageTimingApplies("standard", [priced("a", 0, 1), priced("b", 1, 1)]));
	assert(stageTimingApplies("one_off", [priced("a", 0, 1), priced("b", 1, 1)]));
});

test("one stage has nothing to be sequenced against", () => {
	assertFalse(stageTimingApplies("standard", [priced("only", 0, 1)]));
	assertFalse(stageTimingApplies("standard", []));
});

test("a structure that does not use stages never asks, however many rows it kept", () => {
	// The case a row count alone gets wrong. Turning stages OFF leaves the old rows in place — deleting
	// them would destroy their tickets and submissions — so this shape routinely carries several while
	// the surface speaks about one, and it has no sequence for any of them to sit in.
	const leftovers = [priced("root", 0, 250_00), priced("left", 1, null), priced("over", 2, null)];
	assertFalse(stageTimingApplies("single_stage", leftovers));
	assertFalse(stageTimingApplies("single_task", leftovers));
});

test("stage timing tracks the project type in both directions", () => {
	// Read through the type mapping rather than against literals, so the predicate and the selector
	// that drives it cannot drift apart: whatever structure a type produces is the one tested.
	const stages = [priced("a", 0, 1), priced("b", 1, 1)];
	assert(stageTimingApplies(columnsForProjectType("pipeline").structure, stages));
	assert(stageTimingApplies(columnsForProjectType("one_off").structure, stages));
	assertFalse(stageTimingApplies(columnsForProjectType("task").structure, stages));
	// The orphaned shape keeps its answer: a stored stage-less pipeline has no sequence either.
	assertFalse(stageTimingApplies("single_stage", stages));
});

test("stage timing agrees with hasStages wherever hasStages has an opinion", () => {
	// Not a restatement: it pins that the count is the ONLY thing this adds. If the two ever disagree
	// on a multi-stage run, one of them has grown a rule the other does not know about.
	const many = [priced("a", 0, 1), priced("b", 1, 1)];
	for (const structure of ["standard", "one_off", "single_stage", "single_task"] as const) {
		assertEquals(stageTimingApplies(structure, many), hasStages(structure));
	}
});
// #endregion

// #region Personal projects (Decision #192)
test("setupSteps: a personal project's ladder has no pricing, roles, terms or publish rung", () => {
	const keys = setupSteps({ ...base, personal: true }).map((s) => s.key);
	for (const dropped of ["pricing", "roles", "rules", "publish"]) {
		assertFalse(keys.includes(dropped as ProjectSetupStep["key"]), dropped);
	}
	assert(keys.includes("title"));
	assert(setupSteps(base).some((s) => s.key === "pricing"), "an ordinary project keeps its pricing rung");
});

test("reconcileSetup: personal comes from the base alone — a patch cannot switch it", () => {
	const personal = reconcileSetup({ ...patchOf(), personal: true });
	assertEquals(personal.personal, true);
	assertEquals(reconcileSetup(patchOf(), { personal: true }).personal, false);
	assertEquals(reconcileSetup({ ...patchOf(), personal: true }, { personal: false }).personal, true);
	assert(personal.steps.every((s) => s.key !== "pricing"));
});
// #endregion
