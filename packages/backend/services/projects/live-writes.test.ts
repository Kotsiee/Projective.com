/**
 * Coverage of the two reconciliation RULES the live write path applies to a project's dependent
 * rows: the staffing roles hanging off each stage, and the reference files hanging off the project.
 *
 * Both were GATE 11 defects before these functions existed — the Stage-2 form rendered a full editor
 * for each, the stub path persisted both, and the live path wrote neither. That failure shape is the
 * dangerous one: the feature works with `PROJECTS_BACKEND_LIVE` off and silently discards the owner's
 * work with it on, so it passes every test anyone runs in development and loses data in production.
 *
 * Only the rules are asserted here, and deliberately so. Everything else in `reconcileStageRoles` and
 * `reconcileAttachments` is RLS-scoped PostgREST I/O, which this repository cannot execute (root
 * CLAUDE.md §8 Decision #67(a) — no Docker, no psql), so the half that CAN be pinned is pinned rather
 * than reasoned about, and the statements are reviewed at the site that issues them.
 */
import { assert, assertEquals } from "@std/assert";
import {
	type ProjectAttachment,
	type StageStaffingRole,
	StageStaffingRoleSchema,
} from "@projective/types/projects";
import {
	draftWriteBatch,
	type LockState,
	onboardingLockRefusal,
	planAttachments,
	planStageRoles,
	refusalFrom,
	seatRefusal,
	SEND_RATE_MESSAGE,
	SEND_RATE_SQLSTATE,
	sendRefusalFrom,
	stageStartPatch,
	stageTermsPatch,
	submissionRefusalFrom,
	taskRootStage,
	ticketDescriptionJson,
	touchesLockableFields,
} from "./live-writes.ts";
import { test } from "@projective/testing";

/** A stored role id, in the shape the column actually holds. */
function storedId(): string {
	return crypto.randomUUID();
}

/** A submitted role. Its bonus is optional, so the fixture carries none unless told otherwise. */
function role(id: string, overrides: Partial<StageStaffingRole> = {}): StageStaffingRole {
	return {
		id,
		name: "Illustrator",
		quantity: 1,
		description: "",
		budgetCents: null,
		...overrides,
	};
}

/** A submitted attachment. Only the id participates in the reconciliation. */
function attachment(id: string): ProjectAttachment {
	return { id, name: "brief.pdf", sizeBytes: 4096 };
}

/** The ids a plan names, in the order it named them. */
function ids(roles: readonly StageStaffingRole[]): string[] {
	return roles.map((r) => r.id);
}

// #region Stage staffing roles
test("a draft-prefixed id is a CREATE — the client minted it, so no row answers to it", () => {
	const plan = planStageRoles([], [role("role-draft-1"), role("role-draft-2")]);
	assertEquals(ids(plan.create), ["role-draft-1", "role-draft-2"]);
	assertEquals(plan.update, []);
	assertEquals(plan.remove, []);
});

test("an id that is not a uuid is a CREATE, never an UPDATE", () => {
	// The whole point of the shape test: `.eq("id", "role-7")` on a uuid column does not miss, it
	// raises `22P02` — a thrown save in the middle of a form submit, where the caller expected a
	// validation message. Fixture-shaped ids reach the live path exactly this way when the backend
	// gate is flipped mid-session.
	const plan = planStageRoles([], [role("role-7")]);
	assertEquals(ids(plan.create), ["role-7"]);
	assertEquals(plan.update, []);
});

test("a real uuid is an UPDATE and is kept, not re-created", () => {
	const kept = storedId();
	const plan = planStageRoles([kept], [role(kept, { name: "Art director" })]);
	assertEquals(plan.create, []);
	assertEquals(ids(plan.update), [kept]);
	assertEquals(plan.update[0].name, "Art director");
	assertEquals(plan.remove, []);
});

test("a stored id the payload no longer names is a REMOVE", () => {
	const kept = storedId();
	const dropped = storedId();
	const plan = planStageRoles([kept, dropped], [role(kept)]);
	assertEquals(ids(plan.update), [kept]);
	assertEquals(plan.remove, [dropped]);
});

test("an empty list removes every stored role — clearing the editor is a real intent", () => {
	const stored = [storedId(), storedId()];
	const plan = planStageRoles(stored, []);
	assertEquals(plan.create, []);
	assertEquals(plan.update, []);
	assertEquals(plan.remove, stored);
});

test("all three cases resolve in one pass without interfering", () => {
	const kept = storedId();
	const dropped = storedId();
	const plan = planStageRoles([kept, dropped], [role(kept), role("role-draft-new")]);
	assertEquals(ids(plan.create), ["role-draft-new"]);
	assertEquals(ids(plan.update), [kept]);
	assertEquals(plan.remove, [dropped]);
});

test("a uuid the stage does not store is still an UPDATE, so a stale client is refused", () => {
	// It affects zero rows and is reported through `notWritten`, which refuses the save. Classifying
	// it as a create instead would answer a stale editor by silently duplicating the role it thought
	// it was editing — and a duplicate staffing role is a second seat somebody can be hired into.
	const stranger = storedId();
	const plan = planStageRoles([], [role(stranger)]);
	assertEquals(plan.create, []);
	assertEquals(ids(plan.update), [stranger]);
});

test("a repeated id is folded to ONE update rather than two racing statements", () => {
	const twice = storedId();
	const plan = planStageRoles([twice], [
		role(twice, { name: "First" }),
		role(twice, {
			name: "Second",
		}),
	]);
	assertEquals(ids(plan.update), [twice]);
	assertEquals(plan.update[0].name, "First");
	// And the fold must not then read as "unnamed", which would delete the row it just updated.
	assertEquals(plan.remove, []);
});

test("a role's bonus is optional, and zero stays distinguishable from absent", () => {
	// This used to pin the OPPOSITE rule: the write refused an unpriced role, on the reasoning that
	// the column could not express one. The column is nullable and the figure is a BONUS on top of the
	// stage's ticket price, so no bonus is the ordinary case — the refusal is gone, and what has to
	// hold instead is that the schema accepts `null` and does not fold it onto `0`.
	const absent = StageStaffingRoleSchema.safeParse(role("role-draft-1", { budgetCents: null }));
	assert(absent.success, "an unpriced role must remain expressible — most roles carry no bonus");
	assertEquals(absent.success && absent.data.budgetCents, null);

	// Zero is a bonus somebody deliberately set to nothing, which is a different fact from not setting
	// one. Both must survive the round trip as themselves.
	const zero = StageStaffingRoleSchema.safeParse(role("role-draft-2", { budgetCents: 0 }));
	assert(zero.success);
	assertEquals(zero.success && zero.data.budgetCents, 0);
});

test("a role's additional instructions reach the write", () => {
	// The gate-11 check for the field this pass added: a control that renders, accepts input and is
	// discarded by the write is invisible to a type checker and to a source-reading review.
	const parsed = StageStaffingRoleSchema.safeParse(
		role("role-draft-1", { description: "Owns the component library." }),
	);
	assert(parsed.success);
	assertEquals(parsed.success && parsed.data.description, "Owns the component library.");
});
// #endregion

// #region Project attachments
test("an id with no link row is ATTACHED", () => {
	const added = storedId();
	const plan = planAttachments([], [attachment(added)]);
	assertEquals(plan.attach, [added]);
	assertEquals(plan.detach, []);
});

test("a linked id the desired set no longer names is DETACHED", () => {
	const kept = storedId();
	const dropped = storedId();
	const plan = planAttachments([kept, dropped], [attachment(kept)]);
	assertEquals(plan.attach, []);
	assertEquals(plan.detach, [dropped]);
});

test("an unchanged list writes NOTHING", () => {
	// Load-bearing rather than an optimisation: every statement here is a chance for a policy to
	// refuse and leave the save half-committed, so a save that touched no attachment must issue none.
	const stored = [storedId(), storedId()];
	const plan = planAttachments(stored, stored.map(attachment));
	assertEquals(plan.attach, []);
	assertEquals(plan.detach, []);
});

test("an empty list detaches everything", () => {
	const stored = [storedId(), storedId()];
	const plan = planAttachments(stored, []);
	assertEquals(plan.attach, []);
	assertEquals(plan.detach, stored);
});

test("a repeated id is ONE link, not a duplicate-key error mid-save", () => {
	// The primary key is `(project_id, attachment_id)`, so inserting the same file twice aborts the
	// statement — and the owner has no way to correct a payload the form generated.
	const twice = storedId();
	const plan = planAttachments([], [attachment(twice), attachment(twice)]);
	assertEquals(plan.attach, [twice]);
});

test("a repeated id that is already linked is neither attached nor detached", () => {
	const twice = storedId();
	const plan = planAttachments([twice], [attachment(twice), attachment(twice)]);
	assertEquals(plan.attach, []);
	assertEquals(plan.detach, []);
});

test("attach and detach resolve together in one pass", () => {
	const kept = storedId();
	const dropped = storedId();
	const added = storedId();
	const plan = planAttachments([kept, dropped], [attachment(kept), attachment(added)]);
	assertEquals(plan.attach, [added]);
	assertEquals(plan.detach, [dropped]);
});
// #endregion

// #region Stage terms reach a column
test("every stage term the form edits reaches a column", () => {
	// The gate-11 check, as an assertion. Each of these is a real control on the setup surface, and a
	// term missing here renders, accepts input, reports "Saved" and is discarded — while the STUB
	// branch persists it through `reconcileSetup`, so it works in dev and vanishes in production.
	// `skills` and `milestone` shipped exactly that way and are why this test exists.
	const patch = stageTermsPatch({
		id: "stage-1",
		tasks: [{ id: "t1", text: "Wireframes" }],
		skills: ["Figma", "Copywriting"],
		milestone: "Concepts signed off",
		dependency: "sequential",
		startsWithId: "stage-0",
		delayDays: -3,
		deliveryDate: "2026-11-20",
		allowedFileKinds: ["image", "pdf"],
		ndaRequired: true,
		capacity: "limited",
		seatCount: 3,
	});

	assertEquals(patch.default_tasks, [{ id: "t1", text: "Wireframes" }]);
	assertEquals(patch.skills, ["Figma", "Copywriting"]);
	assertEquals(patch.milestone, "Concepts signed off");
	assertEquals(patch.start_dependency_stage_id, "stage-0");
	// Signed, and NOT clamped to zero: a negative lag is the overlap a real schedule has, where the
	// next stage picks up before the previous one is signed off.
	assertEquals(patch.start_dependency_lag_days, -3);
	// A calendar date becomes the instant the `timestamptz` column holds, named as UTC so the stored
	// day cannot drift with whichever machine wrote it.
	assertEquals(patch.file_due_date, "2026-11-20T00:00:00Z");
	assertEquals(patch.allowed_file_kinds, ["image", "pdf"]);
	assertEquals(patch.nda_required, true);
	assertEquals(patch.capacity, "limited");
	assertEquals(patch.seat_count, 3);
	assert("start_trigger_type" in patch, "the dependency mode must reach a column");
});

test("an absent term is not restated, so a PATCH cannot blank an untouched field", () => {
	const patch = stageTermsPatch({ id: "stage-1", skills: ["Figma"] });
	assertEquals(Object.keys(patch).sort(), ["skills"]);
});

test("an emptied milestone is the empty string, never null", () => {
	// `project_stages.milestone` is `NOT NULL DEFAULT ''`, so writing null aborts the statement — and
	// the read already treats `''` as "no milestone named", so the two agree.
	assertEquals(stageTermsPatch({ id: "s", milestone: "" }).milestone, "");
});

test("a blank skill is dropped rather than stored", () => {
	// A `Chips` control yields whatever was typed. A whitespace skill is a row nothing can match
	// against, and it would still occupy one of the ten slots the brief caps this at.
	assertEquals(
		stageTermsPatch({ id: "s", skills: ["Figma", "   ", "", "Copywriting"] }).skills,
		["Figma", "Copywriting"],
	);
});

test("the seat pair is written together or not at all", () => {
	// `ck_project_stages_seat_count` is bidirectional: writing one half aborts the statement.
	const onlyCount = stageTermsPatch({ id: "s", seatCount: 4 });
	assertEquals(onlyCount.capacity, "limited");
	assertEquals(onlyCount.seat_count, 4);

	const unlimited = stageTermsPatch({ id: "s", capacity: "unlimited", seatCount: 9 });
	assertEquals(unlimited.capacity, "unlimited");
	assertEquals(unlimited.seat_count, null);
});
// #endregion

// #region Post-onboarding immutability — the server half
/**
 * The write path's refusal of a term somebody has already been hired against.
 *
 * These are the half that actually holds. The form disables the same controls, but a disabled input
 * is a courtesy to the person using the form and says nothing about the endpoint behind it — and this
 * endpoint accepts a hand-rolled `PATCH` from anyone who can read the project.
 *
 * The case that carries the most weight is the UNCHANGED one. This surface's `toPayload` sends the
 * whole form on every save, so `format`, `structure` and every stage price ride along on a request
 * that only renamed the project; a guard that refused on presence rather than on CHANGE would make a
 * staffed engagement unsavable in any respect the moment its first freelancer joined.
 */

/** A staffed engagement: three stages, the second of them priced and staffed. */
function lockState(over: Partial<LockState> = {}): LockState {
	return {
		format: "pipeline",
		structure: "standard",
		onboardedCount: 2,
		budgetAmountCents: null,
		priceById: new Map([["s1", 100_00], ["s2", 250_00], ["s3", null]]),
		lockedStageIds: new Set(["s2"]),
		...over,
	};
}

test("a payload that could not touch a frozen field is not even checked", () => {
	// The pre-test that keeps an ordinary title save at the one read it always cost.
	assertEquals(touchesLockableFields({ title: "Renamed" }), false);
	assertEquals(touchesLockableFields({ rules: { visibility: "public" } }), false);
	assertEquals(touchesLockableFields({ format: "one_off" }), true);
	assertEquals(touchesLockableFields({ structure: "single_stage" }), true);
	assertEquals(touchesLockableFields({ budget: { amountCents: 1 } }), true);
	assertEquals(
		touchesLockableFields({ stages: [{ id: "s1", unitPriceCents: 5 }] }),
		true,
	);
	// A stage edit that touches no price is not a price change.
	assertEquals(touchesLockableFields({ stages: [{ id: "s1", name: "Renamed" }] }), false);
});

test("the whole form re-sent unchanged is not a refusal", () => {
	// The case a presence-based guard gets wrong, and the one every single save on this surface hits.
	const refusal = onboardingLockRefusal({
		title: "Anything",
		format: "pipeline",
		structure: "standard",
		stages: [
			{ id: "s1", unitPriceCents: 100_00 },
			{ id: "s2", unitPriceCents: 250_00 },
			{ id: "s3", unitPriceCents: null },
		],
	}, lockState());
	assertEquals(refusal, null);
});

test("changing the project type on a staffed engagement is refused", () => {
	const refusal = onboardingLockRefusal({ format: "one_off" }, lockState());
	assert(refusal);
	assertEquals(refusal.status, 422);
	assertEquals(refusal.errors?.format, "field_locked_post_onboarding");
});

test("turning stages off on a staffed engagement is refused too", () => {
	// The half a guard on `format` alone would miss. The has-stages toggle writes `structure`, and
	// flipping it strands every provider hired onto stages 2..n — so a lock on the type alone is one
	// a caller could simply walk around.
	const refusal = onboardingLockRefusal({ structure: "single_stage" }, lockState());
	assert(refusal);
	assertEquals(refusal.status, 422);
	assertEquals(refusal.errors?.structure, "field_locked_post_onboarding");
});

test("an unstaffed engagement may still change shape freely", () => {
	const open = lockState({ onboardedCount: 0, lockedStageIds: new Set() });
	assertEquals(onboardingLockRefusal({ format: "one_off" }, open), null);
	assertEquals(onboardingLockRefusal({ structure: "single_stage" }, open), null);
});

test("only the STAFFED stage's price is refused", () => {
	// The rule that makes the lock usable at all: staffing one stage must not freeze the commercials
	// of every other stage in the run.
	const stored = lockState();
	assert(onboardingLockRefusal({ stages: [{ id: "s2", unitPriceCents: 999_00 }] }, stored));
	assertEquals(
		onboardingLockRefusal({ stages: [{ id: "s1", unitPriceCents: 999_00 }] }, stored),
		null,
	);
	assertEquals(
		onboardingLockRefusal({ stages: [{ id: "s3", unitPriceCents: 999_00 }] }, stored),
		null,
	);
});

test("a locked stage may still have everything BUT its price edited", () => {
	// The lock freezes one term, not the stage. Scope, tasks and skills stay the client's to correct —
	// and a freelancer working the stage benefits from a clarified brief.
	assertEquals(
		onboardingLockRefusal({
			stages: [{ id: "s2", name: "Renamed", milestone: "2 weeks", skills: ["Figma"] }],
		}, lockState()),
		null,
	);
});

test("a stage the project does not own is left to the reconciler to refuse", () => {
	// Not this guard's question, and answering it here would give the caller a lock message about a
	// stage that is not theirs instead of the sentence that names the real problem.
	assertEquals(
		onboardingLockRefusal({ stages: [{ id: "elsewhere", unitPriceCents: 1 }] }, lockState()),
		null,
	);
	// A stage with no id is a CREATE, and nobody can have been onboarded onto a row that does not
	// exist yet.
	assertEquals(onboardingLockRefusal({ stages: [{ unitPriceCents: 1 }] }, lockState()), null);
});

test("a role-staffed engagement refuses its project amount, not a stage", () => {
	const stored = lockState({
		format: "one_off",
		structure: "single_task",
		budgetAmountCents: 400_00,
		lockedStageIds: new Set(),
	});
	const refusal = onboardingLockRefusal({ budget: { amountCents: 900_00 } }, stored);
	assert(refusal);
	assertEquals(refusal.status, 422);
	assertEquals(refusal.errors?.budget, "field_locked_post_onboarding");
	// Re-sending the stored figure is not a change.
	assertEquals(onboardingLockRefusal({ budget: { amountCents: 400_00 } }, stored), null);
	// And a currency change is not a price change.
	assertEquals(onboardingLockRefusal({ budget: { currency: "EUR" } }, stored), null);
});

test("taskRootStage: the stage a Task's price lands on is the one the save leaves it", () => {
	// Nothing in the payload, or a stored stage named: a PATCH moves nothing, so the first stored stays.
	assertEquals(taskRootStage(["s1", "s2"], null, false), "s1");
	assertEquals(taskRootStage(["s1", "s2"], ["s1", "s2"], false), "s1");
	assertEquals(taskRootStage(["s1", "s2"], ["s2", "s1"], false), "s1");
	// A stage this save creates is placed first, before it has an id of its own.
	assertEquals(taskRootStage([], [{ $ref: "stage-1" }], false), { $ref: "stage-1" });
	assertEquals(taskRootStage(["s1"], [{ $ref: "stage-1" }, "s1"], false), { $ref: "stage-1" });
	// A PUT removes what it leaves out, so the one it names is the one that is left.
	assertEquals(taskRootStage(["s1", "s2"], ["s2"], true), "s2");
	assertEquals(taskRootStage([], [], false), null);
});

test("a STAGED engagement's project amount is never refused", () => {
	// It is derived from the stage fees by the roll-up, so refusing a client's copy of it would fail
	// the save that is about to overwrite that number anyway.
	assertEquals(
		onboardingLockRefusal({ budget: { amountCents: 900_00 } }, lockState()),
		null,
	);
});
// #endregion

// #region Submission refusals
test("submissionRefusalFrom: a draft that is gone, sent or not the caller's is one 409", () => {
	const refusal = submissionRefusalFrom("That draft can no longer be submitted.");
	assertEquals(refusal.status, 409);
	assertEquals(refusal.errors, { title: "not_draft" });
});

test("submissionRefusalFrom: a caller who is not the ticket's assignee is a 403 on the ticket", () => {
	for (
		const message of [
			"Only the ticket's assignee can submit work on it.",
			"You do not have access to submit on this project.",
		]
	) {
		const refusal = submissionRefusalFrom(message);
		assertEquals(refusal.status, 403);
		assertEquals(refusal.message, message);
		assertEquals(refusal.errors, { ticketId: "not_permitted" });
	}
});

test("submissionRefusalFrom: a ticket outside the stage is a 422 on the ticket", () => {
	const refusal = submissionRefusalFrom("That ticket is not part of this stage.");
	assertEquals(refusal.status, 422);
	assertEquals(refusal.errors, { ticketId: "ticket_not_in_stage" });
});

test("submissionRefusalFrom: an unknown file is a 422 on fileIds, from the door or the link table", () => {
	for (
		const message of [
			"One of the attached files no longer exists — remove it and submit again.",
			'insert or update on table "submission_files" violates foreign key constraint "fk_sub_file_item"',
		]
	) {
		const refusal = submissionRefusalFrom(message);
		assertEquals(refusal.status, 422);
		assertEquals(refusal.errors, { fileIds: "file_unknown" });
		assert(!refusal.message.includes("submission_files"));
	}
});

test("submissionRefusalFrom: somebody else's file is a 422 that names it", () => {
	const refusal = submissionRefusalFrom('"brief.pdf" is not your file to submit.');
	assertEquals(refusal.status, 422);
	assertEquals(refusal.message, '"brief.pdf" is not your file to submit.');
	assertEquals(refusal.errors, { fileIds: "file_foreign" });
});

test("submissionRefusalFrom: a file the stage does not take is a 422 that names it", () => {
	const refusal = submissionRefusalFrom('"brief.docx" is not a type of file this stage accepts.');
	assertEquals(refusal.status, 422);
	assertEquals(refusal.message, '"brief.docx" is not a type of file this stage accepts.');
	assertEquals(refusal.errors, { fileIds: "file_type" });
});

test("submissionRefusalFrom: the funding gate and stale sessions keep refusalFrom's mapping", () => {
	assertEquals(
		submissionRefusalFrom("Needs funding — fund this ticket before work can start.").status,
		402,
	);
	assertEquals(submissionRefusalFrom("JWT expired").status, 401);
});

test("refusalFrom: work priced below the lowest price names that price, not the funding it lacks", () => {
	const refusal = refusalFrom(
		"Needs funding — the lowest price a stage can be funded at is 5.00 GBP.",
		"status",
		'{"state":"needs_funding","reason":"below_minimum","amount_minor":300,"currency":"GBP"}',
	);
	assertEquals([refusal.status, refusal.errors], [409, { status: "below_minimum" }]);
	assertEquals(refusal.details, { reason: "below_minimum", currency: "GBP" });
	assert(refusal.message.includes("£5"), refusal.message);
});
// #endregion

// #region Ticket move refusals (Decision #293)
test("refusalFrom: who may move a claimed ticket is a 403 in the database's words", () => {
	const sentences = [
		"Only the client or the freelancer working this ticket may move it.",
		"A freelancer is working this ticket — it can be moved once the work is handed back.",
		"A ticket enters that state by a claim or its stage's cancellation, never by a move.",
		"You move your ticket between To do, In progress and In review; any other move is the client's.",
	];
	for (const message of sentences) {
		const refusal = refusalFrom(message, "status");
		assertEquals(refusal.status, 403);
		assertEquals(refusal.message, message);
		assertEquals(refusal.errors, { status: "not_permitted" });
	}
});
// #endregion

// #region Ticket description column
test("ticketDescriptionJson: an empty body is the NOT NULL column's own {}, never null", () => {
	for (const html of ["", "<p></p>", "<p><br></p>", "   "]) {
		assertEquals(ticketDescriptionJson(html), {});
	}
});

test("ticketDescriptionJson: a body with text keeps its html", () => {
	assertEquals(ticketDescriptionJson("<p>Ship the logo.</p>"), { html: "<p>Ship the logo.</p>" });
});
// #endregion

// #region Stage dependency and route guards (Decision #593)
test("refusalFrom: each stage guard's DETAIL is its own 422 code", () => {
	const cases = [
		["A stage cannot wait for itself, directly or through another stage.", "dependency_cycle"],
		["That stage is not part of this project.", "dependency_foreign"],
		["That stage is not part of this project.", "route_foreign"],
	] as const;
	for (const [message, code] of cases) {
		const refusal = refusalFrom(message, "stages", code);
		assertEquals(refusal.status, 422);
		assertEquals(refusal.message, message);
		assertEquals(refusal.errors, { stages: code });
	}
});

test("refusalFrom: a guard refusal with no field is filed under stages", () => {
	assertEquals(
		refusalFrom("That stage is not part of this project.", undefined, "route_foreign").errors,
		{
			stages: "route_foreign",
		},
	);
});

test("refusalFrom: the same sentence with no guard DETAIL keeps its not_allowed mapping", () => {
	for (const detail of [undefined, null, "Failing row contains (…)."]) {
		const refusal = refusalFrom("That stage is not part of this project.", "stageId", detail);
		assertEquals(refusal.status, 422);
		assertEquals(refusal.errors, { stageId: "not_allowed" });
	}
});

test("refusalFrom: work on a waiting stage is a 409 in the stage's own words (PM-D7b)", () => {
	const message = "This stage starts when Design completes.";
	for (const detail of ["stage_waiting", undefined, null]) {
		const refusal = refusalFrom(message, "status", detail);
		assertEquals(refusal.status, 409);
		assertEquals(refusal.message, message);
		assertEquals(refusal.errors, { status: "stage_waiting" });
	}
	assertEquals(refusalFrom(message, undefined, "stage_waiting").errors, { stage: "stage_waiting" });
});

test("stageStartPatch: a sequential stage left at the stage above is stored waiting for it, by id", () => {
	const patch = stageStartPatch(
		{ start_trigger_type: "dependent_on_stage", start_dependency_stage_id: null },
		undefined,
		"stage-above",
	);
	assertEquals(patch, {
		start_trigger_type: "dependent_on_stage",
		start_dependency_stage_id: "stage-above",
	});
});

test("seatRefusal: a patch that moves one half is held to the stored other half", () => {
	const id = storedId();
	const stored = new Map([[id, { capacity: "limited", seat_count: 3, is_personal: false }]]);
	const roles = new Map([[id, [{ quantity: 2 }, { quantity: 1 }]]]);
	const refuse = (stage: Parameters<typeof seatRefusal>[0][number]) =>
		seatRefusal([{ id, ...stage }], stored, roles)?.status ?? null;

	assertEquals(refuse({ capacity: "limited", seatCount: 2 }), 422, "seats below the stored roles");
	assertEquals(
		refuse({ roles: [role(storedId(), { quantity: 4 })] }),
		422,
		"roles past the stored seats",
	);
	assertEquals(refuse({ capacity: "limited", seatCount: 3 }), null);
	assertEquals(refuse({ capacity: "unlimited", seatCount: null }), null);
	assertEquals(
		refuse({ capacity: "limited", seatCount: 5, roles: [role(storedId(), { quantity: 5 })] }),
		null,
		"both halves together replace both stored ones",
	);
	assertEquals(refuse({ capacity: "limited", seatCount: 1, personal: true }), null);
});

test("seatRefusal: a save that leaves the seats alone is never judged on them", () => {
	const id = storedId();
	const stored = new Map([[id, { capacity: "limited", seat_count: 1, is_personal: false }]]);
	const roles = new Map([[id, [{ quantity: 4 }]]]);
	assertEquals(seatRefusal([{ id, name: "Renamed" }], stored, roles), null);
	assertEquals(seatRefusal([{ name: "New stage", roles: [] }], stored, roles), null);
});

test("stageStartPatch: the form's blank sequential stage resolves through stageTermsPatch", () => {
	const terms = stageTermsPatch({ name: "Two", dependency: "sequential", startsWithId: null });
	const patch = stageStartPatch(terms, undefined, { $ref: "r1" });
	assertEquals(patch.start_trigger_type, "dependent_on_stage");
	assertEquals(patch.start_dependency_stage_id, { $ref: "r1" });
});

test("stageStartPatch: with nothing above, a sequential stage starts with the project", () => {
	const patch = stageStartPatch(
		{ start_trigger_type: "dependent_on_stage", start_dependency_stage_id: null },
		undefined,
		null,
	);
	assertEquals(patch, { start_trigger_type: "on_project_start", start_dependency_stage_id: null });
});

test("stageStartPatch: a named predecessor is kept, never replaced by the stage above", () => {
	const patch = stageStartPatch(
		{ start_trigger_type: "dependent_on_stage", start_dependency_stage_id: "chosen" },
		undefined,
		"stage-above",
	);
	assertEquals(patch.start_dependency_stage_id, "chosen");
});

test("stageStartPatch: a patch that does not write the start is untouched, so a reorder never rewrites it", () => {
	const patch = { name: "Renamed" };
	assertEquals(
		stageStartPatch(patch, {
			start_trigger_type: "dependent_on_stage",
			start_dependency_stage_id: "x",
		}, "y"),
		patch,
	);
});

test("stageStartPatch: leaving the predecessor out keeps the stored one", () => {
	const patch = stageStartPatch(
		{ start_trigger_type: "dependent_on_stage" },
		{ start_trigger_type: "dependent_on_stage", start_dependency_stage_id: "stored" },
		"stage-above",
	);
	assertEquals(patch, { start_trigger_type: "dependent_on_stage" });
});

test("stageStartPatch: clearing a stored waiting stage's predecessor waits for the stage above", () => {
	const patch = stageStartPatch(
		{ start_dependency_stage_id: null },
		{ start_trigger_type: "dependent_on_stage", start_dependency_stage_id: "stored" },
		"stage-above",
	);
	assertEquals(patch.start_dependency_stage_id, "stage-above");
});

test("stageStartPatch: a stage that starts with the project is given no predecessor", () => {
	const patch = { start_trigger_type: "on_project_start", start_dependency_stage_id: null };
	assertEquals(stageStartPatch(patch, undefined, "stage-above"), patch);
});

test("stageStartPatch: a draft predecessor becomes the reference of the stage this save creates", () => {
	const drafts = new Map([["stage-draft-1", { $ref: "r1" }]]);
	const patch = stageStartPatch(
		{ start_trigger_type: "dependent_on_stage", start_dependency_stage_id: "stage-draft-1" },
		undefined,
		"stage-above",
		drafts,
	);
	assertEquals(patch.start_dependency_stage_id, { $ref: "r1" });
});

test("stageStartPatch: a draft this save has not created yet reads as the stage above", () => {
	const patch = stageStartPatch(
		{ start_trigger_type: "dependent_on_stage", start_dependency_stage_id: "stage-draft-9" },
		undefined,
		"stage-above",
	);
	assertEquals(patch.start_dependency_stage_id, "stage-above");
});
// #endregion

// #region A draft and its files are one write (PM-WP9)
test("draftWriteBatch: the draft is kept, and every file link names it by reference", () => {
	const { batch, draft } = draftWriteBatch(
		{ stageId: "s-1", ticketId: "t-1", checkedItemIds: ["task-1"] },
		"u-fern",
		"Concepts",
		"<p>Two directions</p>",
		["f-1", "f-2"],
	);
	assertEquals(batch.ops.map((op) => [op.kind, "table" in op ? op.table : null]), [
		["insert", "stage_submissions"],
		["insert", "submission_files"],
		["insert", "submission_files"],
	]);
	const [row, ...links] = batch.ops;
	assert(row.kind === "insert" && row.ref === draft.$ref, "the draft is kept under its reference");
	assertEquals(row.row, {
		project_stage_id: "s-1",
		ticket_id: "t-1",
		submitted_by: "u-fern",
		title: "Concepts",
		description: { html: "<p>Two directions</p>" },
		checked_item_ids: ["task-1"],
		status: "draft",
	}, "no number: the database assigns it at insert");
	for (const link of links) {
		assert(link.kind === "insert");
		assertEquals(link.row.submission_id, draft);
		assertEquals(link.field, "fileIds");
	}
});

test("draftWriteBatch: a draft with no files is one insert", () => {
	const { batch } = draftWriteBatch(
		{ stageId: "s-1", ticketId: "t-1", checkedItemIds: [] },
		"u",
		"x",
		"",
		[],
	);
	assertEquals(batch.ops.length, 1);
});

test("submissionRefusalFrom: the draft's INSERT policy is a 403 that names no table", () => {
	const refusal = submissionRefusalFrom(
		'new row violates row-level security policy for table "stage_submissions"',
	);
	assertEquals([refusal.status, refusal.errors], [403, { ticketId: "not_permitted" }]);
	assert(!refusal.message.includes("stage_submissions"));
});
// #endregion

// #region The send throttle (T&S P2d, SEC G6)
test("sendRefusalFrom: the database's send throttle is the send door's 429, with when to retry", () => {
	const refusal = sendRefusalFrom({
		code: SEND_RATE_SQLSTATE,
		message: SEND_RATE_MESSAGE,
		details: "2026-11-30T16:31:05.250Z",
	});
	assertEquals(refusal, {
		status: 429,
		message: SEND_RATE_MESSAGE,
		details: { retryAt: "2026-11-30T16:31:05.250Z" },
	});
});

test("sendRefusalFrom: a throttle refusal with no readable instant names no retryAt", () => {
	const refusal = sendRefusalFrom({
		code: SEND_RATE_SQLSTATE,
		message: SEND_RATE_MESSAGE,
		details: "soon",
	});
	assertEquals([refusal.status, refusal.details], [429, undefined]);
});

test("sendRefusalFrom: any other failure keeps its own refusal", () => {
	const refusal = sendRefusalFrom({
		code: "42501",
		message: "new row violates row-level security policy",
	});
	assert(refusal.status !== 429);
	assert(refusal.message !== SEND_RATE_MESSAGE);
});
// #endregion

// #region Public copy (T&S P2a, #634)
test("refusalFrom: public copy in a brief is a 422 on its field, even re-raised by the write batch", () => {
	const refusal = refusalFrom(
		"description_text: Public text can't include phone numbers.",
		"basics",
		"basics",
	);
	assertEquals(
		[refusal.status, refusal.message, refusal.errors],
		[422, "Public text can't include phone numbers.", { description: "contact_details" }],
	);
});
// #endregion
