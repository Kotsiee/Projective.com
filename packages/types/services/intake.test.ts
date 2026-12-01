import { assertEquals } from "@std/assert";
import {
	emptyIntakeAnswers,
	INTAKE_FILE_MAX_BYTES,
	INTAKE_FILES_MAX,
	intakeAnswerLines,
	IntakeFieldSchema,
	IntakeFieldsSchema,
	intakeFileAnswers,
	intakeFileMimeAllowed,
	intakeListRefusal,
	intakeLockRefusal,
	intakePriceAdjustment,
	intakeRefusal,
	normaliseIntakeAnswers,
	visibleIntakeIds,
} from "./intake.ts";

/**
 * The intake rule, pinned.
 *
 * Every assertion is a claim the split modal makes to a buyer — "this field is required", "that
 * choice is no longer offered" — and the failure mode of an unchecked rule here is a purchase
 * accepted with an answer the seller never asked for, or refused for one the buyer gave. Both are
 * invisible to a source-reading review, because the modal renders either way.
 */

const fields = [
	IntakeFieldSchema.parse({
		id: "words",
		kind: "number",
		label: "Word count",
		min: 100,
		max: 5000,
		unit: "words",
		required: true,
	}),
	IntakeFieldSchema.parse({ id: "brand", kind: "boolean", label: "Brand guidelines exist" }),
	IntakeFieldSchema.parse({
		id: "tier",
		kind: "radio",
		label: "Tier",
		required: true,
		options: [{ value: "lite", label: "Lite" }, { value: "full", label: "Full" }],
	}),
	IntakeFieldSchema.parse({
		id: "channels",
		kind: "checkboxes",
		label: "Channels",
		maxSelections: 2,
		options: [{ value: "web", label: "Web" }, { value: "print", label: "Print" }, {
			value: "social",
			label: "Social",
		}],
	}),
	IntakeFieldSchema.parse({ id: "notes", kind: "textarea", label: "Notes", maxLength: 20 }),
];

Deno.test("emptyIntakeAnswers: a toggle starts false, a multi-choice empty, everything else null", () => {
	assertEquals(emptyIntakeAnswers(fields), {
		words: null,
		brand: false,
		tier: null,
		channels: [],
		notes: null,
	});
});

Deno.test("intakeRefusal: the first required field without an answer refuses, in document order", () => {
	const refusal = intakeRefusal(fields, { ...emptyIntakeAnswers(fields), tier: "lite" });
	assertEquals(refusal?.fieldId, "words");
	assertEquals(refusal?.code, "required");
	// A declined toggle is an answer, never a missing one.
	assertEquals(
		intakeRefusal(fields, { words: 500, brand: false, tier: "full", channels: [], notes: null }),
		null,
	);
});

Deno.test("intakeRefusal: a number is held to its bounds", () => {
	const base = { brand: false, tier: "lite", channels: [], notes: null };
	assertEquals(intakeRefusal(fields, { ...base, words: 50 })?.code, "below_min");
	assertEquals(intakeRefusal(fields, { ...base, words: 9000 })?.code, "above_max");
	assertEquals(intakeRefusal(fields, { ...base, words: "lots" })?.code, "not_a_number");
});

Deno.test("intakeRefusal: a choice must be one the seller offers, and a cap is a cap", () => {
	const base = { words: 500, brand: true, notes: null };
	assertEquals(
		intakeRefusal(fields, { ...base, tier: "gold", channels: [] })?.code,
		"unknown_option",
	);
	assertEquals(
		intakeRefusal(fields, { ...base, tier: "lite", channels: ["web", "print", "social"] })?.code,
		"too_many",
	);
	assertEquals(
		intakeRefusal(fields, { ...base, tier: "lite", channels: ["web", "tv"] })?.code,
		"unknown_option",
	);
	assertEquals(intakeRefusal(fields, { ...base, tier: "lite", channels: ["web", "print"] }), null);
});

Deno.test("intakeRefusal: text is held to its ceiling, and an optional blank is fine", () => {
	const base = { words: 500, brand: true, tier: "lite", channels: [] };
	assertEquals(intakeRefusal(fields, { ...base, notes: "x".repeat(21) })?.code, "too_long");
	assertEquals(intakeRefusal(fields, { ...base, notes: "   " }), null);
});

Deno.test("normaliseIntakeAnswers: an answer to a field the seller removed is dropped, not refused", () => {
	const kept = normaliseIntakeAnswers(fields, { words: 500, gone: "stale", brand: true });
	assertEquals(Object.keys(kept), ["words", "brand"]);
});

Deno.test("intakeAnswerLines: answered fields only, choices by their label, numbers with their unit", () => {
	assertEquals(
		intakeAnswerLines(fields, {
			words: 1200,
			brand: true,
			tier: "full",
			channels: ["web", "social"],
			notes: null,
		}),
		[
			"Word count: 1200 words",
			"Brand guidelines exist: Yes",
			"Tier: Full",
			"Channels: Web, Social",
		],
	);
});

Deno.test("follow-ups — a question shows only while the answer it follows matches", () => {
	const fields = IntakeFieldsSchema.parse([
		{ id: "brand", kind: "boolean", label: "Do you have brand guidelines?" },
		{
			id: "files",
			kind: "text",
			label: "Link to them",
			required: true,
			condition: { fieldId: "brand", anyOf: [true] },
		},
		{
			id: "style",
			kind: "radio",
			label: "Preferred style",
			options: [{ value: "bold", label: "Bold" }, { value: "calm", label: "Calm" }],
			condition: { fieldId: "brand", anyOf: [true], effect: "hide" },
		},
		{
			id: "why",
			kind: "text",
			label: "Why bold?",
			required: true,
			condition: { fieldId: "style", anyOf: ["bold"] },
		},
	]);
	const no = { brand: false, files: null, style: "bold", why: null };
	assertEquals([...visibleIntakeIds(fields, no)], ["brand", "style", "why"]);
	assertEquals(intakeRefusal(fields, no)?.fieldId, "why");
	const yes = { brand: true, files: null, style: "bold", why: null };
	assertEquals([...visibleIntakeIds(fields, yes)], ["brand", "files"]);
	assertEquals(intakeRefusal(fields, yes)?.fieldId, "files");
	assertEquals(normaliseIntakeAnswers(fields, { ...yes, files: "https://x.test" }), {
		brand: true,
		files: "https://x.test",
	});
	assertEquals(intakeAnswerLines(fields, { ...yes, files: "https://x.test" }), [
		"Do you have brand guidelines?: Yes",
		"Link to them: https://x.test",
	]);
});

Deno.test("intakeListRefusal — a follow-up names an earlier yes/no or choice, and answers it offers", () => {
	const base = { id: "a", kind: "boolean", label: "A" } as const;
	assertEquals(intakeListRefusal(IntakeFieldsSchema.parse([base])), null);
	assertEquals(
		typeof intakeListRefusal(IntakeFieldsSchema.parse([
			{ id: "b", kind: "text", label: "B", condition: { fieldId: "a", anyOf: [true] } },
			base,
		])),
		"string",
	);
	assertEquals(
		typeof intakeListRefusal(IntakeFieldsSchema.parse([
			{ id: "t", kind: "text", label: "T" },
			{ id: "b", kind: "text", label: "B", condition: { fieldId: "t", anyOf: ["x"] } },
		])),
		"string",
	);
	assertEquals(
		typeof intakeListRefusal(IntakeFieldsSchema.parse([
			{ id: "c", kind: "select", label: "C", options: [{ value: "x", label: "X" }] },
			{ id: "b", kind: "text", label: "B", condition: { fieldId: "c", anyOf: ["gone"] } },
		])),
		"string",
	);
});

Deno.test("the guide price — linear per unit past the included amount, from the starting value when unanswered", () => {
	const fields = IntakeFieldsSchema.parse([
		{
			id: "pages",
			kind: "number",
			label: "Screens or pages",
			min: 1,
			max: 20,
			defaultValue: 5,
			pricing: { model: "linear", perUnitMinor: 4000, includedUnits: 3 },
		},
		{ id: "note", kind: "text", label: "Anything else" },
	]);
	assertEquals(emptyIntakeAnswers(fields).pages, 5);
	assertEquals(intakePriceAdjustment(fields, { pages: 8 }), 20000);
	assertEquals(intakePriceAdjustment(fields, { pages: 2 }), 0);
	assertEquals(intakePriceAdjustment(fields, {}), 8000);
	assertEquals(intakePriceAdjustment(IntakeFieldsSchema.parse([{ id: "n", kind: "number", label: "N" }]), { n: 3 }), null);
});

Deno.test("the publish lock — a starting value and pricing may change, a follow-up rule may not", () => {
	const before = IntakeFieldsSchema.parse([
		{ id: "a", kind: "boolean", label: "A" },
		{ id: "n", kind: "number", label: "N", defaultValue: 2 },
	]);
	const repriced = IntakeFieldsSchema.parse([
		{ id: "a", kind: "boolean", label: "A" },
		{ id: "n", kind: "number", label: "N", defaultValue: 4, pricing: { model: "linear", perUnitMinor: 100 } },
	]);
	assertEquals(intakeLockRefusal(before, repriced), null);
	const followed = IntakeFieldsSchema.parse([
		{ id: "a", kind: "boolean", label: "A" },
		{ id: "n", kind: "number", label: "N", defaultValue: 2, condition: { fieldId: "a", anyOf: [true] } },
	]);
	assertEquals(typeof intakeLockRefusal(before, followed), "string");
});

// #region Numeric follow-ups (MARKETPLACE SC13, Decision #639 (2))
Deno.test("numeric follow-ups — a figure above or below the seller's line opens the branch", () => {
	const fields = IntakeFieldsSchema.parse([
		{ id: "pages", kind: "number", label: "Pages", min: 1, max: 200, defaultValue: 8 },
		{
			id: "index",
			kind: "text",
			label: "Do you need an index?",
			required: true,
			condition: { fieldId: "pages", greaterThan: 10 },
		},
		{
			id: "rush",
			kind: "boolean",
			label: "Is it a short rush job?",
			condition: { fieldId: "pages", lessThan: 5 },
		},
		{
			id: "mid",
			kind: "text",
			label: "Which chapters?",
			condition: { fieldId: "pages", greaterThan: 5, lessThan: 20, effect: "hide" },
		},
	]);
	assertEquals([...visibleIntakeIds(fields, { pages: 12 })], ["pages", "index"]);
	assertEquals(intakeRefusal(fields, { pages: 12, index: null })?.fieldId, "index");
	assertEquals([...visibleIntakeIds(fields, { pages: 3 })], ["pages", "rush", "mid"]);
	assertEquals([...visibleIntakeIds(fields, { pages: 10 })], ["pages"]);
	assertEquals([...visibleIntakeIds(fields, { pages: 25 })], ["pages", "index", "mid"]);
});

Deno.test("numeric follow-ups — an untouched number reads the seller's starting value, as the guide price does", () => {
	const fields = IntakeFieldsSchema.parse([
		{ id: "pages", kind: "number", label: "Pages", defaultValue: 12 },
		{
			id: "index",
			kind: "text",
			label: "Index?",
			condition: { fieldId: "pages", greaterThan: 10 },
		},
	]);
	assertEquals([...visibleIntakeIds(fields, {})], ["pages", "index"]);
	assertEquals([...visibleIntakeIds(fields, { pages: null })], ["pages", "index"]);
	assertEquals([...visibleIntakeIds(fields, { pages: 4 })], ["pages"]);
	const noStart = IntakeFieldsSchema.parse([
		{ id: "pages", kind: "number", label: "Pages" },
		{
			id: "index",
			kind: "text",
			label: "Index?",
			condition: { fieldId: "pages", greaterThan: 10 },
		},
	]);
	assertEquals([...visibleIntakeIds(noStart, {})], ["pages"]);
});

Deno.test("numeric follow-ups — a number follows a range, a choice follows answers, never the other way", () => {
	const num = { id: "n", kind: "number", label: "N" } as const;
	const yes = { id: "y", kind: "boolean", label: "Y" } as const;
	assertEquals(
		intakeListRefusal(IntakeFieldsSchema.parse([num, {
			id: "b",
			kind: "text",
			label: "B",
			condition: { fieldId: "n", greaterThan: 3 },
		}])),
		null,
	);
	assertEquals(
		typeof intakeListRefusal(IntakeFieldsSchema.parse([num, {
			id: "b",
			kind: "text",
			label: "B",
			condition: { fieldId: "n", anyOf: ["3"] },
		}])),
		"string",
	);
	assertEquals(
		typeof intakeListRefusal(IntakeFieldsSchema.parse([yes, {
			id: "b",
			kind: "text",
			label: "B",
			condition: { fieldId: "y", greaterThan: 3 },
		}])),
		"string",
	);
	assertEquals(
		IntakeFieldSchema.safeParse({
			id: "b",
			kind: "text",
			label: "B",
			condition: { fieldId: "n", greaterThan: 9, lessThan: 3 },
		}).success,
		false,
	);
	assertEquals(
		IntakeFieldSchema.safeParse({
			id: "b",
			kind: "text",
			label: "B",
			condition: { fieldId: "n", anyOf: [true], greaterThan: 3 },
		}).success,
		false,
	);
	assertEquals(
		IntakeFieldSchema.safeParse({ id: "b", kind: "text", label: "B", condition: { fieldId: "n" } })
			.success,
		false,
	);
});

Deno.test("numeric follow-ups — the publish lock holds the line a follow-up is drawn at", () => {
	const before = IntakeFieldsSchema.parse([
		{ id: "pages", kind: "number", label: "Pages" },
		{
			id: "index",
			kind: "text",
			label: "Index?",
			condition: { fieldId: "pages", greaterThan: 10 },
		},
	]);
	const moved = IntakeFieldsSchema.parse([
		before[0],
		{ ...before[1], condition: { fieldId: "pages", greaterThan: 20 } },
	]);
	assertEquals(typeof intakeLockRefusal(before, moved), "string");
});
// #endregion

// #region File answers (MARKETPLACE SC13, Decisions #639 (1a), (1b), #648)
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";

Deno.test("file answers — a question may take one to five of the buyer's files", () => {
	const fields = IntakeFieldsSchema.parse([
		{ id: "brief", kind: "file", label: "Your brief", required: true, maxFiles: 2 },
		{ id: "one", kind: "file", label: "A sample" },
	]);
	assertEquals(emptyIntakeAnswers(fields), { brief: [], one: [] });
	assertEquals(intakeRefusal(fields, emptyIntakeAnswers(fields))?.code, "required");
	const two = [{ fileId: A, name: "brief.pdf" }, { fileId: B, name: "notes.docx" }];
	assertEquals(intakeRefusal(fields, { brief: two, one: [] }), null);
	assertEquals(
		intakeRefusal(fields, { brief: [...two, { fileId: C, name: "x.zip" }] })?.code,
		"too_many",
	);
	assertEquals(intakeRefusal(fields, { brief: two, one: two })?.code, "too_many");
	assertEquals(intakeRefusal(fields, { brief: ["brief.pdf"] })?.code, "wrong_shape");
	assertEquals(
		intakeRefusal(fields, { brief: [{ fileId: "not-a-file", name: "x" }] })?.code,
		"wrong_shape",
	);
	assertEquals(intakeAnswerLines(fields, { brief: two, one: [] }), [
		"Your brief: brief.pdf, notes.docx",
	]);
	assertEquals(
		IntakeFieldSchema.safeParse({ id: "f", kind: "file", label: "F", maxFiles: 6 }).success,
		false,
	);
});

Deno.test("file answers — the files a seller is sent are the ones the buyer is asked for", () => {
	const fields = IntakeFieldsSchema.parse([
		{ id: "has", kind: "boolean", label: "Do you have a brief?" },
		{ id: "brief", kind: "file", label: "Upload it", condition: { fieldId: "has", anyOf: [true] } },
	]);
	const answers = { has: false, brief: [{ fileId: A, name: "brief.pdf" }] };
	assertEquals(intakeFileAnswers(fields, answers), []);
	assertEquals(intakeFileAnswers(fields, { ...answers, has: true }), [{
		fieldId: "brief",
		fileId: A,
		name: "brief.pdf",
	}]);
});

Deno.test("file answers — the publish lock refuses turning a question into a file question", () => {
	const before = IntakeFieldsSchema.parse([{ id: "q", kind: "text", label: "Brief" }]);
	const after = IntakeFieldsSchema.parse([{ id: "q", kind: "file", label: "Brief" }]);
	assertEquals(typeof intakeLockRefusal(before, after), "string");
	const fewer = IntakeFieldsSchema.parse([{ id: "q", kind: "file", label: "Brief", maxFiles: 3 }]);
	assertEquals(typeof intakeLockRefusal(after, fewer), "string");
});

Deno.test("file answers — what an answer's upload may be: pictures, PDF, text, Office and ZIP, 10 MB", () => {
	for (
		const ok of [
			"image/png",
			"image/jpeg",
			"application/pdf",
			"text/plain",
			"application/zip",
			"application/msword",
			"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
			"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
			"application/vnd.ms-powerpoint",
		]
	) {
		assertEquals(intakeFileMimeAllowed(ok), true, ok);
	}
	for (
		const no of [
			"image/svg+xml",
			"text/html",
			"application/x-msdownload",
			"video/mp4",
			"audio/mpeg",
		]
	) {
		assertEquals(intakeFileMimeAllowed(no), false, no);
	}
	assertEquals(INTAKE_FILE_MAX_BYTES, 10 * 1024 * 1024);
	assertEquals(INTAKE_FILES_MAX, 5);
});
// #endregion
