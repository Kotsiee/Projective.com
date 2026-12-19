import { assert, assertEquals } from "@std/assert";
import {
	type IntakeCondition,
	type IntakeField,
	IntakeFieldsSchema,
	intakeRefusal,
} from "@projective/types/services";
import {
	addFollowUp,
	canBeFollowed,
	insertQuestion,
	INTAKE_KIND_LABELS,
	intakeNodes,
	intakeProblems,
	intakeSummary,
	moveBranch,
	newIntakeField,
	newRule,
	nextFieldId,
	optionValue,
	PALETTE_KINDS,
	removeBranch,
	ruleSources,
	sameIntake,
	siblingStep,
	stepBranch,
	toBranchOrder,
	withKind,
	withOptionAdded,
	withOptionLabel,
	withOptionRemoved,
	withRangeFigure,
	withRangeMode,
	withRuleAdded,
	withRuleChanged,
	withRuleRemoved,
} from "./intake-model.ts";
import { test } from "@projective/testing";

function question(id: string, patch: Partial<IntakeField> = {}): IntakeField {
	return {
		id,
		kind: "text",
		label: `Question ${id}`,
		required: false,
		options: [],
		multiple: false,
		slider: false,
		...patch,
	};
}

test("ids are generated, unique within the list, and never reuse a taken one", () => {
	assertEquals(nextFieldId([]), "q1");
	assertEquals(nextFieldId([{ id: "q2" }]), "q3");
	assertEquals(nextFieldId([{ id: "q1" }, { id: "q3" }]), "q4");
	assertEquals(nextFieldId([{ id: "brief" }]), "q2");
});

test("option values derive from labels and stay unique", () => {
	assertEquals(optionValue("Brand guidelines", []), "brand-guidelines");
	assertEquals(
		optionValue("Brand guidelines", [{ value: "brand-guidelines" }]),
		"brand-guidelines-2",
	);
	assertEquals(optionValue("!!!", []), "option");
});

test("a fresh choice question is answerable as it stands", () => {
	const field = { ...newIntakeField("radio", []), label: "Tier" };
	assertEquals(field.options.length, 1);
	assertEquals(intakeProblems([field]), []);
	assert(IntakeFieldsSchema.safeParse([field]).success);
	assertEquals(intakeRefusal([field], { [field.id]: field.options[0].value }), null);
});

test("switching kind keeps facets and gives a choice kind an option", () => {
	const text = question("q1", { placeholder: "e.g. 500" });
	const select = withKind(text, "select");
	assertEquals(select.options.length, 1);
	assertEquals(select.placeholder, "e.g. 500");
	assertEquals(withKind(select, "text").options, select.options);
});

test("option edits keep values stable", () => {
	let field = withKind(question("q1"), "checkboxes");
	field = withOptionAdded(field, "Logo");
	field = withOptionAdded(field, "Logo");
	assertEquals(field.options.map((o) => o.value), ["option-1", "logo", "logo-2"]);
	field = withOptionLabel(field, 1, "Wordmark");
	assertEquals(field.options[1], { value: "logo", label: "Wordmark" });
	assertEquals(withOptionRemoved(field, 0).options.length, 2);
});

test("intakeProblems is the seller-side inverse of intakeRefusal", () => {
	assertEquals(intakeProblems([question("q1", { label: " " })])[0].message, "Write question 1.");
	assertEquals(
		intakeProblems([question("q1", { kind: "select", options: [] })])[0].message,
		'"Question q1" needs at least one option.',
	);
	assertEquals(
		intakeProblems([question("q1", { kind: "number", slider: true, min: 0 })])[0].message,
		'"Question q1" needs a lowest and highest value for its slider.',
	);
	assertEquals(
		intakeProblems([question("q1", { kind: "number", min: 10, max: 2 })])[0].message,
		'"Question q1"\'s lowest value is above its highest.',
	);
	assertEquals(
		intakeProblems([question("q1"), question("q1")])[0].message,
		"Two questions share the id q1.",
	);
	assertEquals(
		intakeProblems([
			question("q1", {
				kind: "checkboxes",
				options: [{ value: "a", label: "A" }],
				maxSelections: 3,
			}),
		])[0].message,
		'"Question q1" allows more choices than it offers.',
	);
	assertEquals(intakeProblems([question("q1"), question("q2", { kind: "boolean" })]), []);
});

test("unsaved changes ignore the key order jsonb stores a question in (#780)", () => {
	const stored = [question("q1", { hint: "A date is fine" })];
	const reordered = stored.map((f) =>
		Object.fromEntries(Object.entries(f).reverse()) as unknown as IntakeField
	);
	assertEquals(sameIntake(stored, reordered), true);
	assertEquals(sameIntake(stored, [{ ...reordered[0], placeholder: undefined }]), true);
	assertEquals(sameIntake(stored, [{ ...reordered[0], hint: "Any date" }]), false);
	assertEquals(sameIntake(stored, [...stored, question("q2")]), false);
	assertEquals(
		sameIntake([question("q1"), question("q2")], [question("q2"), question("q1")]),
		false,
	);
});

// #region Branches
const yesNo = (id: string) => question(id, { kind: "boolean" });
const after = (id: string, source: string) =>
	question(id, { condition: { fieldId: source, anyOf: [true], effect: "show" } });
const ids = (fields: readonly IntakeField[]) => fields.map((f) => f.id);

test("nodes carry the depth and the question each follow-up hangs under", () => {
	const fields = [yesNo("a"), after("b", "a"), question("c"), after("d", "z")];
	assertEquals(
		intakeNodes(fields).map((n) => [n.field.id, n.depth, n.parentId]),
		[["a", 0, null], ["b", 1, "a"], ["c", 0, null], ["d", 0, null]],
	);
});

test("branch order puts each follow-up straight after its question, and stays valid", () => {
	const fields = [yesNo("a"), question("c"), after("b", "a")];
	const ordered = toBranchOrder(fields);
	assertEquals(ids(ordered), ["a", "b", "c"]);
	assertEquals(intakeProblems(ordered), []);
	assertEquals(toBranchOrder(ordered), ordered);
});

test("a branch moves whole, only past a sibling, never above what it follows", () => {
	const fields = [yesNo("a"), after("b", "a"), yesNo("c"), after("d", "c"), after("e", "c")];
	assertEquals(ids(moveBranch(fields, "c", "a")), ["c", "d", "e", "a", "b"]);
	assertEquals(ids(moveBranch(fields, "a", "c")), ["c", "d", "e", "a", "b"]);
	assertEquals(ids(moveBranch(fields, "e", "d")), ["a", "b", "c", "e", "d"]);
	assertEquals(ids(moveBranch(fields, "d", "a")), ids(fields));
	assertEquals(intakeProblems(moveBranch(fields, "c", "a")), []);
});

test("removing a question removes its follow-ups with it", () => {
	const fields = [yesNo("a"), after("b", "a"), after("c", "b"), question("d")];
	assertEquals(ids(removeBranch(fields, "a")), ["d"]);
	assertEquals(ids(removeBranch(fields, "b")), ["a", "d"]);
});

test("a palette drop lands before the branch it was dropped on, or at the end", () => {
	const fields = [yesNo("a"), after("b", "a"), question("c")];
	const fresh = newIntakeField("number", fields);
	assertEquals(ids(insertQuestion(fields, fresh, "b")), [fresh.id, "a", "b", "c"]);
	assertEquals(ids(insertQuestion(fields, fresh, "c")), ["a", "b", fresh.id, "c"]);
	assertEquals(ids(insertQuestion(fields, fresh, null)), ["a", "b", "c", fresh.id]);
	assertEquals(insertQuestion(fields, fresh, "b")[0].condition, undefined);
});

test("a follow-up joins the end of its question's branch, asked on its first answer", () => {
	const fields = [yesNo("a"), after("b", "a"), question("c")];
	const added = addFollowUp(fields, "a", "text");
	assert(added);
	assertEquals(added.map((f) => f.condition?.fieldId ?? "-"), ["-", "a", "a", "-"]);
	assertEquals(added[2].condition?.anyOf, [true]);
	assertEquals(intakeProblems(added).map((p) => p.message), ["Write question 3."]);
	assertEquals(intakeProblems(added.map((f) => ({ ...f, label: f.label || "Which?" }))), []);
	assertEquals(addFollowUp(fields, "c", "text"), null);
	assertEquals(canBeFollowed(fields[0]), true);
	assertEquals(canBeFollowed(fields[2]), false);
});

test("the summary counts questions, required ones and follow-ups", () => {
	assertEquals(intakeSummary([]), []);
	assertEquals(intakeSummary([yesNo("a"), { ...after("b", "a"), required: true }]), [
		"2 questions",
		"1 required",
		"1 follow-up",
	]);
});
// #endregion

// #region Number follow-ups (MARKETPLACE SC13, Decision #639 (2))
test("a number can be followed: the follow-up starts above its starting value", () => {
	const fields = IntakeFieldsSchema.parse([
		{ id: "pages", kind: "number", label: "Pages", min: 1, defaultValue: 8 },
	]);
	assert(canBeFollowed(fields[0]));
	const next = addFollowUp(fields, "pages", "text");
	assert(next);
	assertEquals(next[1].condition, { fieldId: "pages", greaterThan: 8, effect: "show" });
	assertEquals(intakeRefusal(next, { pages: 9 })?.fieldId ?? null, null);
});

test("a number range changes mode and figures, and never turns around", () => {
	const parent = { defaultValue: 8, min: 1, step: 2 };
	const above: IntakeCondition = { fieldId: "pages", greaterThan: 8, effect: "show" };
	assertEquals(withRangeMode(above, "below", parent), {
		fieldId: "pages",
		effect: "show",
		lessThan: 8,
	});
	const between = withRangeMode(above, "between", parent);
	assertEquals(between, { fieldId: "pages", effect: "show", greaterThan: 8, lessThan: 10 });
	assertEquals(withRangeMode(between, "above", parent), {
		fieldId: "pages",
		effect: "show",
		greaterThan: 8,
	});
	assertEquals(withRangeFigure(between, "lessThan", 20).lessThan, 20);
	assertEquals(withRangeFigure(between, "greaterThan", 12), between);
});
// #endregion

test("file questions — the palette's seventh tile; never followed (SC13)", () => {
	assertEquals(PALETTE_KINDS.length, 7);
	assertEquals(PALETTE_KINDS[6], "file");
	assertEquals(INTAKE_KIND_LABELS.file, "File upload");
	const field = newIntakeField("file", []);
	assertEquals([field.kind, field.options], ["file", []]);
	assertEquals(canBeFollowed(field), false);
});

test("a question steps one place among its siblings, its branch with it (#780)", () => {
	const fields = [yesNo("a"), after("a1", "a"), after("a2", "a"), question("b"), question("c")];
	assertEquals(siblingStep(fields, "b", "up"), "a");
	assertEquals(siblingStep(fields, "a", "up"), null);
	assertEquals(siblingStep(fields, "a2", "up"), "a1");
	assertEquals(siblingStep(fields, "a2", "down"), null);
	assertEquals(ids(stepBranch(fields, "a", "down")), ["b", "a", "a1", "a2", "c"]);
	assertEquals(ids(stepBranch(fields, "a2", "up")), ["a", "a2", "a1", "b", "c"]);
	assertEquals(ids(stepBranch(fields, "c", "down")), ids(fields));
});

test("a follow-up gains, changes and drops rules on any earlier question (#780)", () => {
	const pages = question("p", { kind: "number", defaultValue: 6 });
	const tier = question("t", {
		kind: "radio",
		options: [{ value: "basic", label: "Basic" }, { value: "pro", label: "Pro" }],
	});
	const rush = yesNo("r");
	const follow = after("f", "r");
	const fields = [yesNo("a"), pages, tier, rush, follow, question("z")];
	// Branch order: a rule reads what a buyer meets first, so never a later root.
	assertEquals(ids(ruleSources(fields, "f")), ["a", "p", "t", "r"]);
	assertEquals(ids(ruleSources([yesNo("a"), after("f", "a"), pages], "f")), ["a"]);
	assertEquals(ruleSources(fields, "a"), []);
	assertEquals(newRule(pages), { fieldId: "p", greaterThan: 6 });
	assertEquals(newRule(tier), { fieldId: "t", anyOf: ["basic"] });
	const condition = follow.condition!;
	const two = withRuleAdded(withRuleAdded(condition, pages), tier);
	assertEquals(two.also?.length, 2);
	const changed = withRuleChanged(two, 1, { fieldId: "t", anyOf: ["pro"] });
	assertEquals(changed.also?.[1].anyOf, ["pro"]);
	const one = withRuleRemoved({ ...changed, match: "any" }, 0);
	assertEquals([one.also?.length, one.match], [1, "any"]);
	const none = withRuleRemoved(one, 0);
	assertEquals([none.also, none.match], [undefined, undefined]);
	let full = condition;
	for (let i = 0; i < 6; i++) full = withRuleAdded(full, pages);
	assertEquals(full.also?.length, 4);
	assertEquals(
		intakeProblems([yesNo("a"), pages, tier, rush, { ...follow, condition: changed }]),
		[],
	);
});
