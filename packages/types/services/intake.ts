import { z } from "zod";

/**
 * services.intake — the **seller-defined requirements** a buyer answers before hiring: the field
 * vocabulary, the answer shape, and the ONE validation rule both ends of the wire call.
 *
 * A seller may ask a buyer for things the platform cannot know in advance — a word count, a target
 * platform, whether brand guidelines exist, which of three tiers they want. Those questions are DATA
 * the seller authored (on a listing, or on their profile for a project assignment), so the modal that
 * asks them is a RENDERER over this schema rather than a form somebody wrote by hand: the same field
 * list drives the controls, the client-side gate, the server-side refusal and the plain-text brief
 * the answers are folded into.
 *
 * # Why one rule, called twice
 *
 * {@link intakeRefusal} is called by the modal to gate its primary control and explain a refusal in
 * place, and again by the fat service on the way in. A form that lets something through is therefore
 * never a form that gets it accepted for a rule it did not know — and a seller who marks a field
 * required is guaranteed an answer whether or not the buyer's client honoured the mark.
 *
 * # Why the answers are a record, not an array
 *
 * Keyed by the field's own id so a payload survives the seller reordering their questions, and so an
 * answer to a field the seller has since removed is DROPPED ({@link normaliseIntakeAnswers}) rather
 * than failing the purchase: a stale form is the buyer's client being a page behind, not a refusal.
 *
 * Pure and client-safe: no DOM, no clock, no money math. A leaf module — it imports nothing but Zod
 * — so the explore, profile and services domains can all reach it without a cycle.
 */

// #region Vocabulary
/**
 * The ten control kinds a seller may ask with.
 *
 * Each maps onto exactly one `@projective/ui/fields` control in the renderer; the split keeps a
 * `select` (one of many, in a dropdown) apart from a `radio` (one of few, all visible) and `pills`
 * (one or many, as chips) because they are different affordances for different option counts, and a
 * renderer that collapsed them would pick wrong for one of the three. A `file` question takes one to
 * {@link INTAKE_FILES_MAX} of the buyer's own uploads (MARKETPLACE SC13, Decisions #639 (1), #648).
 */
export const IntakeFieldKind = z.enum([
	/** One line of text. */
	"text",
	/** A paragraph. */
	"textarea",
	/** A number, optionally with a slider when it has both bounds. */
	"number",
	/** A yes/no toggle. */
	"boolean",
	/** Exactly one option, from a dropdown. */
	"select",
	/** Any number of options, from a dropdown. */
	"multiselect",
	/** Exactly one option, all visible. */
	"radio",
	/** One or many options as chips — `multiple` decides which. */
	"pills",
	/** Any number of options, each a checkbox. */
	"checkboxes",
	/** One to five of the buyer's own files, uploaded to their library. */
	"file",
]);
export type IntakeFieldKind = z.infer<typeof IntakeFieldKind>;

/** The kinds whose answer is one of the field's options. */
export const SINGLE_CHOICE_KINDS: readonly IntakeFieldKind[] = ["select", "radio"];

/** The kinds whose answer is a list drawn from the field's options. */
export const MULTI_CHOICE_KINDS: readonly IntakeFieldKind[] = ["multiselect", "checkboxes"];

/** How many fields a seller may ask — a brief, not an application form. */
export const INTAKE_FIELDS_MAX = 12;

/** The ceiling on a free-text answer. */
export const INTAKE_TEXT_MAX = 2000;

/** The most files one `file` question may take (Decision #639 (1b)). A question takes one unless it says more. */
export const INTAKE_FILES_MAX = 5;

/** The largest file an answer may carry, 10 MB, sniffed size (Decision #639 (1b)). */
export const INTAKE_FILE_MAX_BYTES = 10 * 1024 * 1024;

/**
 * The declared types an answer's upload may carry (Decision #639 (1b)): pictures, PDF, plain text,
 * Office documents old and new, and ZIP. No SVG (it runs script), no HTML, no audio or video. The
 * declared type only narrows the picker and the first check: SN2's `intake` admission policy judges
 * the sniffed bytes, and the platform's own ClamAV and macro screens run on every upload.
 */
const INTAKE_FILE_MIMES = new Set([
	"image/png",
	"image/jpeg",
	"image/gif",
	"image/webp",
	"image/heic",
	"image/avif",
	"application/pdf",
	"text/plain",
	"text/csv",
	"text/markdown",
	"application/rtf",
	"application/zip",
	"application/x-zip-compressed",
	"application/msword",
	"application/vnd.ms-excel",
	"application/vnd.ms-powerpoint",
	// Office files with macros are admitted and kept off Public (T&S SN2, AV-5).
	"application/vnd.ms-word.document.macroenabled.12",
	"application/vnd.ms-excel.sheet.macroenabled.12",
	"application/vnd.ms-powerpoint.presentation.macroenabled.12",
]);

/** The OOXML family prefix: `.docx`, `.xlsx`, `.pptx` and their kin. */
const OOXML_PREFIX = "application/vnd.openxmlformats-officedocument.";

/** The extensions of the same families, for a browser that declares no type (or a generic one). */
const INTAKE_FILE_EXTENSIONS = new Set([
	"png",
	"jpg",
	"jpeg",
	"gif",
	"webp",
	"heic",
	"avif",
	"pdf",
	"txt",
	"csv",
	"md",
	"rtf",
	"zip",
	"doc",
	"docx",
	"docm",
	"xls",
	"xlsx",
	"xlsm",
	"ppt",
	"pptx",
	"pptm",
]);

/** Whether a declared type is one an answer's upload may carry. */
export function intakeFileMimeAllowed(mimeType: string): boolean {
	const mime = mimeType.trim().toLowerCase().split(";")[0];
	return INTAKE_FILE_MIMES.has(mime) || mime.startsWith(OOXML_PREFIX);
}

/**
 * Whether a file a buyer picked may be offered as an answer: its declared type, or, when the browser
 * declares none it knows, its extension. Only the first check: the bytes are sniffed on admission.
 */
export function intakeFileAllowed(name: string, mimeType: string): boolean {
	if (intakeFileMimeAllowed(mimeType)) return true;
	const ext = /\.([a-z0-9]{1,8})$/i.exec(name.trim())?.[1]?.toLowerCase();
	return ext !== undefined && INTAKE_FILE_EXTENSIONS.has(ext);
}

/** The file picker's `accept` list, the same families as {@link intakeFileAllowed}. */
export const INTAKE_FILE_ACCEPT = [
	...INTAKE_FILE_MIMES,
	...[...INTAKE_FILE_EXTENSIONS].map((ext) => `.${ext}`),
].join(",");

const FILE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * One file a buyer gave as an answer: the library file's id and the name it had when they gave it.
 * The name is what the seller reads in the brief; the id is what the seller's grant opens.
 */
export const IntakeFileAnswerSchema = z.object({
	fileId: z.string().regex(FILE_ID_RE),
	name: z.string().min(1).max(200),
});
export type IntakeFileAnswer = z.infer<typeof IntakeFileAnswerSchema>;

/** The largest guide adjustment one answer may make, either way, in minor units. */
export const INTAKE_GUIDE_MINOR_MAX = 1_000_000_000;

/** A signed guide-price adjustment in the listing's minor units (Decisions #522, #780). */
const GuideMinorSchema = z.number().int().min(-INTAKE_GUIDE_MINOR_MAX).max(INTAKE_GUIDE_MINOR_MAX);

/** One option a choice field offers. */
export const IntakeOptionSchema = z.object({
	value: z.string().min(1).max(80),
	label: z.string().min(1, "Give every choice a name.").max(
		120,
		"Keep each choice to 120 characters or fewer.",
	),
	/** A one-line gloss under the label, for a choice that needs explaining. */
	hint: z.string().max(160).optional(),
	/**
	 * What choosing this option adds to (or takes off) the seller's guide price, in minor units
	 * (Decision #780). A guide for a quote like a number's `pricing`, never a checkout price.
	 */
	priceMinor: GuideMinorSchema.optional(),
});
export type IntakeOption = z.infer<typeof IntakeOptionSchema>;

/** What one rule of a follow-up matches on: answers, or a number's range. */
const ruleShape = {
	/** The earlier question the rule reads. */
	fieldId: z.string().min(1).max(60),
	anyOf: z.array(z.union([z.string().min(1).max(80), z.boolean()])).min(1).max(24).optional(),
	/** A number source's figure must be above this. */
	greaterThan: z.number().optional(),
	/** A number source's figure must be below this. */
	lessThan: z.number().optional(),
};

type RuleMatch = { anyOf?: unknown; greaterThan?: number; lessThan?: number };

const matchesOneWay = (c: RuleMatch) =>
	(c.anyOf !== undefined) !== (c.greaterThan !== undefined || c.lessThan !== undefined);
const runsLowToHigh = (c: RuleMatch) =>
	c.greaterThan === undefined || c.lessThan === undefined || c.greaterThan < c.lessThan;
const ONE_WAY = { message: "A follow-up matches answers or a range of figures, one or the other." };
const LOW_TO_HIGH = { message: "A follow-up's range runs from a lower figure to a higher one." };

/**
 * One more rule a follow-up is read against (Decision #780): any earlier yes/no, choice or number
 * question, matched on its answers or, for a number, a range, exactly as the first rule is.
 */
export const IntakeRuleSchema = z.object(ruleShape).refine(matchesOneWay, ONE_WAY).refine(
	runsLowToHigh,
	LOW_TO_HIGH,
);
export type IntakeRule = z.infer<typeof IntakeRuleSchema>;

/** The most rules a follow-up adds to its first one. */
export const INTAKE_EXTRA_RULES_MAX = 4;

/**
 * A follow-up rule (Decision #522): this question shows (or hides) according to the answer an EARLIER
 * question was given. `anyOf` lists the answers that trigger it — `true` / `false` for a yes/no,
 * option values for a choice. A multi-choice answer triggers it when it includes any of them. Two
 * follow-ups on one question with different `anyOf` are how a seller switches between branches.
 *
 * A number question is followed by a range instead (MARKETPLACE SC13, Decision #639 (2)):
 * `greaterThan` and / or `lessThan`, both strict, read against the buyer's figure or, when they left
 * it untouched, the seller's `defaultValue`, the reading the guide price uses. A rule is one or the
 * other, never both, and a range runs low to high.
 *
 * The first rule names the question the follow-up hangs under; `also` adds up to
 * {@link INTAKE_EXTRA_RULES_MAX} more on any earlier question, combined by `match`: every rule (the
 * default) or any one (Decision #780). The follow-up is never asked while the question it hangs under
 * is not, so a branch still closes as a whole.
 */
export const IntakeConditionSchema = z.object({
	...ruleShape,
	/** `show`: shown only on a match (the default). `hide`: hidden on a match. */
	effect: z.enum(["show", "hide"]).default("show"),
	/** How the rules combine: `all` (absent) or `any`. */
	match: z.enum(["all", "any"]).optional(),
	/** The rules beyond the first. */
	also: z.array(IntakeRuleSchema).max(INTAKE_EXTRA_RULES_MAX).optional(),
}).refine(matchesOneWay, ONE_WAY).refine(runsLowToHigh, LOW_TO_HIGH);
export type IntakeCondition = z.infer<typeof IntakeConditionSchema>;

/** Whether a follow-up's rule is drawn on a number's range rather than on answers. */
export function isRangeCondition(
	condition: Pick<IntakeRule, "greaterThan" | "lessThan">,
): boolean {
	return condition.greaterThan !== undefined || condition.lessThan !== undefined;
}

/** Every rule of a follow-up, its first one first. */
export function conditionRules(condition: IntakeCondition): IntakeRule[] {
	const { fieldId, anyOf, greaterThan, lessThan } = condition;
	return [{ fieldId, anyOf, greaterThan, lessThan }, ...(condition.also ?? [])];
}

/**
 * How a number question moves the seller's guide price (Decision #522). Only `linear` for now: each
 * unit past `includedUnits` adds `perUnitMinor` (in the listing's currency). It prices a GUIDE the
 * buyer reads before asking for a quote and the seller reads beside the request; a quote's price is
 * still the one the seller sends, and a fixed-price listing's checkout is unaffected.
 */
export const IntakePricingSchema = z.object({
	model: z.literal("linear"),
	perUnitMinor: GuideMinorSchema,
	includedUnits: z.number().min(0).default(0),
});
export type IntakePricing = z.infer<typeof IntakePricingSchema>;

/**
 * One question the seller asks.
 *
 * `min` / `max` / `step` / `unit` / `slider` / `defaultValue` / `pricing` apply to a `number`;
 * `options` and `multiple` to the choice kinds; `maxLength` and `placeholder` to the text kinds (and
 * to a number's empty field). A field may carry facets its kind ignores — the renderer reads only what
 * its control understands — so a seller switching a field's kind does not have to scrub the others
 * first. `condition` makes it a follow-up to an earlier question.
 */
export const IntakeFieldSchema = z.object({
	/** Stable within the seller's field list — the key an answer is stored under. */
	id: z.string().min(1).max(60),
	kind: IntakeFieldKind,
	label: z.string().min(1, "Write the question.").max(
		120,
		"Keep each question to 120 characters or fewer.",
	),
	/** The one-line explanation under the label. */
	hint: z.string().max(240).optional(),
	required: z.boolean().default(false),
	placeholder: z.string().max(120).optional(),
	/** The choices, for a choice kind. Empty for every other kind. */
	options: z.array(IntakeOptionSchema).max(24).default([]),
	/** `pills` only — whether more than one chip may be chosen. */
	multiple: z.boolean().default(false),
	/** A multi-choice cap. Absent means any number. */
	maxSelections: z.number().int().min(1).max(24).optional(),
	/** Numeric bounds. A slider is offered only when BOTH are present. */
	min: z.number().optional(),
	max: z.number().optional(),
	step: z.number().positive().optional(),
	/** The unit a number is in (`words`, `pages`, `%`) — printed beside the control. */
	unit: z.string().max(24).optional(),
	/** Whether a bounded number ALSO offers a slider. */
	slider: z.boolean().default(false),
	/** A text ceiling below {@link INTAKE_TEXT_MAX}. */
	maxLength: z.number().int().min(1).max(INTAKE_TEXT_MAX).optional(),
	/** A `file` question's cap, 1 to {@link INTAKE_FILES_MAX}. Absent means one file. */
	maxFiles: z.number().int().min(1).max(INTAKE_FILES_MAX).optional(),
	/**
	 * A number's starting value, chosen by the seller (Decision #522): the form opens on it and the slider
	 * rests on it, so a buyer who agrees with it moves nothing. Absent, a number starts empty.
	 */
	defaultValue: z.number().optional(),
	/** A number's effect on the seller's guide price. */
	pricing: IntakePricingSchema.optional(),
	/**
	 * A yes/no's effect on the seller's guide price when answered Yes, in minor units (Decision
	 * #780). A choice prices each option instead (`IntakeOption.priceMinor`).
	 */
	yesPriceMinor: GuideMinorSchema.optional(),
	/** Show (or hide) this question on an earlier question's answer. */
	condition: IntakeConditionSchema.optional(),
});
export type IntakeField = z.infer<typeof IntakeFieldSchema>;

/** The seller's whole list. */
export const IntakeFieldsSchema = z.array(IntakeFieldSchema).max(INTAKE_FIELDS_MAX);

/**
 * One row of `marketplace.intake_revisions` (Decision #780): a version of a listing's questions that
 * buyers answered, kept as an edit replaced it. Written by a trigger and read by definers only, which
 * pair each answer with the version live when it was given. `fields` is kept as the seller wrote it, so
 * a reader parses it question by question.
 */
export const IntakeRevisionSchema = z.object({
	id: z.number().int().positive(),
	blueprint_id: z.string().uuid(),
	fields: z.array(z.unknown()).max(INTAKE_FIELDS_MAX),
	replaced_at: z.string(),
});
export type IntakeRevision = z.infer<typeof IntakeRevisionSchema>;

/**
 * The kinds a follow-up may follow: a yes/no or a choice with options to match on, or a number,
 * followed on a range (SC13, Decision #639 (2)).
 */
export const CONDITION_SOURCE_KINDS: readonly IntakeFieldKind[] = [
	"number",
	"boolean",
	"select",
	"radio",
	"pills",
	"multiselect",
	"checkboxes",
];

/**
 * Why a seller's question list cannot be saved as it stands, or `null` (Decision #522): ids are unique,
 * and every follow-up names an EARLIER question of a kind it can follow, with answers that question can
 * give. Checked by the Buyer questions builder before a save and by the catalogue service on the way
 * in, so a list that saved is a list every buyer can answer.
 */
export function intakeListRefusal(fields: readonly IntakeField[]): string | null {
	const seen = new Set<string>();
	for (let i = 0; i < fields.length; i++) {
		const field = fields[i];
		if (seen.has(field.id)) return `Two questions share the id "${field.id}".`;
		const refusal = intakeConditionRefusal(field, fields.slice(0, i));
		if (refusal) return refusal;
		seen.add(field.id);
	}
	return null;
}

/** The questions above that `field` could follow: a yes/no or a choice question. */
export function conditionSources(earlier: readonly IntakeField[]): IntakeField[] {
	return earlier.filter((f) => CONDITION_SOURCE_KINDS.includes(f.kind));
}

/** The answers a follow-up may match on its source: yes and no, or the source's options. */
export function conditionAnswers(source: IntakeField): { value: string | boolean; label: string }[] {
	return source.kind === "boolean"
		? [{ value: true, label: "Yes" }, { value: false, label: "No" }]
		: source.options.map((o) => ({ value: o.value, label: o.label }));
}

/** Why one rule of a follow-up is wrong against the questions above it, or `null`. */
function ruleRefusal(
	rule: IntakeRule,
	earlier: readonly IntakeField[],
	name: string,
): string | null {
	const source = earlier.find((f) => f.id === rule.fieldId);
	if (!source) return `${name} can only follow a question above it.`;
	if (!CONDITION_SOURCE_KINDS.includes(source.kind)) {
		return `${name} can follow a yes/no, a choice or a number question.`;
	}
	if (source.kind === "number") {
		return isRangeCondition(rule)
			? null
			: `${name} follows a number by a figure: above it, below it, or between two.`;
	}
	if (!rule.anyOf || isRangeCondition(rule)) {
		return `${name} follows this question's answers, not a figure.`;
	}
	const allowed = conditionAnswers(source).map((a) => a.value);
	if (rule.anyOf.some((v) => !allowed.includes(v))) {
		return `${name} follows an answer the question above no longer offers.`;
	}
	return null;
}

/**
 * Why one question's follow-up rules are wrong against the questions above it, or `null`: each rule,
 * the first and every one in `also`, must read an earlier question it can follow.
 */
export function intakeConditionRefusal(
	field: IntakeField,
	earlier: readonly IntakeField[],
): string | null {
	const c = field.condition;
	if (!c) return null;
	const name = field.label.trim() ? `"${field.label.trim()}"` : "This question";
	for (const rule of conditionRules(c)) {
		const refusal = ruleRefusal(rule, earlier, name);
		if (refusal) return refusal;
	}
	return null;
}
// #endregion

// #region Follow-ups
/**
 * Whether one answer meets a follow-up: its `anyOf`, or its range. A range reads the buyer's figure,
 * else the seller's starting value (Decision #639 (2)), as {@link intakePriceAdjustment} does, so the
 * guide price and the branch never disagree; with neither, nothing is in range.
 */
function ruleMet(
	condition: Pick<IntakeRule, "anyOf" | "greaterThan" | "lessThan">,
	answer: IntakeAnswer | undefined,
	source: IntakeField | undefined,
): boolean {
	if (isRangeCondition(condition)) {
		const value = typeof answer === "number" && Number.isFinite(answer)
			? answer
			: source?.defaultValue;
		if (value === undefined) return false;
		if (condition.greaterThan !== undefined && !(value > condition.greaterThan)) return false;
		if (condition.lessThan !== undefined && !(value < condition.lessThan)) return false;
		return true;
	}
	const anyOf = condition.anyOf ?? [];
	if (answer === undefined || answer === null) return false;
	if (Array.isArray(answer)) return answer.some((v) => typeof v === "string" && anyOf.includes(v));
	if (typeof answer === "boolean" || typeof answer === "string") return anyOf.includes(answer);
	return false;
}

/**
 * The ids of the questions a buyer is asked now, in order (Decision #522): a question with no
 * condition always; a follow-up only while the question it follows is itself shown and its rules are
 * met (or, for `hide`, are not). A follow-up of a hidden question is hidden, so a branch closes as a
 * whole. Rules beyond the first (Decision #780) combine by `match`, all of them or any one, and a
 * rule on a question the buyer is not asked is not met.
 */
export function visibleIntakeIds(fields: readonly IntakeField[], answers: IntakeAnswers): Set<string> {
	const shown = new Set<string>();
	const byId = new Map(fields.map((f) => [f.id, f]));
	for (const field of fields) {
		const c = field.condition;
		if (!c) {
			shown.add(field.id);
			continue;
		}
		if (!shown.has(c.fieldId)) continue;
		const results = conditionRules(c).map((rule) =>
			shown.has(rule.fieldId) && ruleMet(rule, answers[rule.fieldId], byId.get(rule.fieldId))
		);
		const met = c.match === "any" ? results.some(Boolean) : results.every(Boolean);
		if (c.effect === "hide" ? !met : met) shown.add(field.id);
	}
	return shown;
}

/** The questions a buyer is asked now, in order. */
export function visibleIntakeFields(
	fields: readonly IntakeField[],
	answers: IntakeAnswers,
): IntakeField[] {
	const shown = visibleIntakeIds(fields, answers);
	return fields.filter((f) => shown.has(f.id));
}
// #endregion

// #region The guide price
/** Whether a question moves the guide price: a priced number, a priced Yes, or a priced option. */
export function intakeFieldPriced(field: IntakeField): boolean {
	if (field.kind === "number") return field.pricing !== undefined;
	if (field.kind === "boolean") return field.yesPriceMinor !== undefined;
	return isChoiceKind(field.kind) && field.options.some((o) => o.priceMinor !== undefined);
}

function isChoiceKind(kind: IntakeFieldKind): boolean {
	return SINGLE_CHOICE_KINDS.includes(kind) || MULTI_CHOICE_KINDS.includes(kind) ||
		kind === "pills";
}

/**
 * What the buyer's answers add to (or take off) the seller's guide price, in minor units (Decisions
 * #522, #780), over every shown, priced question: a number's every unit past its `includedUnits` at
 * `perUnitMinor` (linear only); a yes/no's `yesPriceMinor` when answered Yes; each chosen option's
 * `priceMinor`. `null` when no shown question is priced, so a surface states no guide the seller never
 * set. A guide for a quote; never a checkout price.
 */
export function intakePriceAdjustment(
	fields: readonly IntakeField[],
	answers: IntakeAnswers,
): number | null {
	let priced = false;
	let total = 0;
	for (const field of visibleIntakeFields(fields, answers)) {
		if (!intakeFieldPriced(field)) continue;
		priced = true;
		const raw = answers[field.id];
		if (field.kind === "number" && field.pricing) {
			const value = typeof raw === "number" && Number.isFinite(raw) ? raw : field.defaultValue;
			if (value === undefined) continue;
			const units = Math.max(0, value - field.pricing.includedUnits);
			total += Math.round(units * field.pricing.perUnitMinor);
		} else if (field.kind === "boolean") {
			if (raw === true) total += field.yesPriceMinor ?? 0;
		} else {
			const chosen = Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : [];
			for (const value of chosen) {
				if (typeof value !== "string") continue;
				total += field.options.find((o) => o.value === value)?.priceMinor ?? 0;
			}
		}
	}
	return priced ? total : null;
}
// #endregion

// #region Answers
/**
 * One answer. `null` is "unanswered" — distinct from `""`, `false` and `[]`, which are answers a
 * buyer gave (an empty optional text, a declined toggle, no chips chosen). A `file` question's answer
 * is a list of {@link IntakeFileAnswerSchema}; `[]` is no file given.
 */
export const IntakeAnswerSchema = z.union([
	z.string().max(INTAKE_TEXT_MAX),
	z.number(),
	z.boolean(),
	z.array(z.string().max(80)).max(24),
	z.array(IntakeFileAnswerSchema).max(INTAKE_FILES_MAX),
	z.null(),
]);
export type IntakeAnswer = z.infer<typeof IntakeAnswerSchema>;

/** Every answer, keyed by field id. */
export const IntakeAnswersSchema = z.record(z.string().max(60), IntakeAnswerSchema);
export type IntakeAnswers = z.infer<typeof IntakeAnswersSchema>;

/**
 * The resting answers for a field list — what a fresh form starts from.
 *
 * A toggle starts `false` (an unanswered yes/no is a no), a multi-choice starts empty, and everything
 * else starts `null`. A `number` deliberately does NOT start at its minimum: a bound is a constraint
 * on an answer, not an answer, and seeding it would satisfy a required field with a figure nobody
 * typed. It starts at the seller's `defaultValue` when they chose one: that is an answer the seller
 * proposed on purpose, and the buyer sees it in the field.
 */
export function emptyIntakeAnswers(fields: readonly IntakeField[]): IntakeAnswers {
	const answers: IntakeAnswers = {};
	for (const field of fields) {
		if (field.kind === "boolean") answers[field.id] = false;
		else if (isMultiChoice(field) || field.kind === "file") answers[field.id] = [];
		else if (field.kind === "number" && field.defaultValue !== undefined) {
			answers[field.id] = field.defaultValue;
		} else answers[field.id] = null;
	}
	return answers;
}

/** Whether a field's answer is a list of option values. */
export function isMultiChoice(field: Pick<IntakeField, "kind" | "multiple">): boolean {
	return MULTI_CHOICE_KINDS.includes(field.kind) || (field.kind === "pills" && field.multiple);
}

/** Whether a field's answer is exactly one option value. */
export function isSingleChoice(field: Pick<IntakeField, "kind" | "multiple">): boolean {
	return SINGLE_CHOICE_KINDS.includes(field.kind) || (field.kind === "pills" && !field.multiple);
}

/**
 * Drop answers to fields that no longer exist.
 *
 * Called on the way IN by the fat service: a buyer whose page is one edit behind the seller's field
 * list is not attempting anything, and a purchase refused for "unknown field" would be a refusal the
 * buyer cannot act on. An answer to a follow-up the buyer's other answers hide is dropped too
 * (Decision #522): it was given to a question they are no longer asked. Nothing is coerced.
 */
export function normaliseIntakeAnswers(
	fields: readonly IntakeField[],
	answers: IntakeAnswers,
): IntakeAnswers {
	const known = visibleIntakeIds(fields, answers);
	const kept: IntakeAnswers = {};
	for (const [id, answer] of Object.entries(answers)) {
		if (known.has(id)) kept[id] = answer;
	}
	return kept;
}
// #endregion

// #region The rule
/**
 * Why a set of answers cannot be accepted, or `null`.
 *
 * Field-keyed so a form can pin the sentence to the control that refused it. The FIRST refusal is
 * returned rather than every one: a buyer fixes them one at a time in document order, and a modal
 * that lit up seven controls at once has told them nothing about where to start. Only the questions
 * the buyer is asked count: a hidden follow-up is never required (Decision #522).
 */
export const IntakeRefusalCode = z.enum([
	"required",
	"too_long",
	"not_a_number",
	"below_min",
	"above_max",
	"unknown_option",
	"too_many",
	"wrong_shape",
	/** A file answer names a file the buyer cannot send (SC13): not theirs, unfinished, or not an answer's kind. */
	"file_unavailable",
]);
export type IntakeRefusalCode = z.infer<typeof IntakeRefusalCode>;

export interface IntakeRefusal {
	/** The field that refused. */
	fieldId: string;
	code: IntakeRefusalCode;
	/** The sentence the surface shows beside the control. */
	message: string;
}

/**
 * Whether an answer counts as GIVEN for a required check.
 *
 * "Given" means the buyer supplied something — a non-empty string, a non-empty list, a finite number,
 * or a yes/no either way. It is deliberately NOT a shape check: a string in a number field is an
 * attempt at an answer and is refused as `not_a_number` by {@link intakeRefusal}, where treating it
 * as "unanswered" would tell a buyer who typed "lots" that the field is empty.
 *
 * A toggle is always answered — `false` is the answer "no". A seller who needs a yes asks for it in
 * the label; the platform does not decide that "no" is a missing answer.
 */
export function intakeAnswered(_field: IntakeField, answer: IntakeAnswer | undefined): boolean {
	if (answer === undefined || answer === null) return false;
	if (typeof answer === "string") return answer.trim().length > 0;
	if (Array.isArray(answer)) return answer.length > 0;
	if (typeof answer === "number") return Number.isFinite(answer);
	return true;
}

export function intakeRefusal(
	fields: readonly IntakeField[],
	answers: IntakeAnswers,
): IntakeRefusal | null {
	for (const field of visibleIntakeFields(fields, answers)) {
		const answer = answers[field.id];
		const given = intakeAnswered(field, answer);

		if (!given) {
			if (field.required) {
				return { fieldId: field.id, code: "required", message: `${field.label} is required.` };
			}
			continue;
		}

		switch (field.kind) {
			case "text":
			case "textarea": {
				const cap = Math.min(field.maxLength ?? INTAKE_TEXT_MAX, INTAKE_TEXT_MAX);
				if (typeof answer !== "string") {
					return wrongShape(field);
				}
				if (answer.length > cap) {
					return {
						fieldId: field.id,
						code: "too_long",
						message: `${field.label} is over ${cap} characters.`,
					};
				}
				break;
			}
			case "number": {
				if (typeof answer !== "number" || !Number.isFinite(answer)) {
					return {
						fieldId: field.id,
						code: "not_a_number",
						message: `${field.label} needs a number.`,
					};
				}
				if (field.min !== undefined && answer < field.min) {
					return {
						fieldId: field.id,
						code: "below_min",
						message: `${field.label} must be at least ${field.min}${unitSuffix(field)}.`,
					};
				}
				if (field.max !== undefined && answer > field.max) {
					return {
						fieldId: field.id,
						code: "above_max",
						message: `${field.label} must be at most ${field.max}${unitSuffix(field)}.`,
					};
				}
				break;
			}
			case "boolean":
				if (typeof answer !== "boolean") return wrongShape(field);
				break;
			case "file": {
				if (!Array.isArray(answer)) return wrongShape(field);
				if (!answer.every((a) => IntakeFileAnswerSchema.safeParse(a).success)) {
					return wrongShape(field);
				}
				const cap = Math.min(field.maxFiles ?? 1, INTAKE_FILES_MAX);
				if (answer.length > cap) {
					return {
						fieldId: field.id,
						code: "too_many",
						message: cap === 1
							? `${field.label} takes one file.`
							: `${field.label} takes up to ${cap} files.`,
					};
				}
				break;
			}
			default: {
				const allowed = new Set(field.options.map((o) => o.value));
				if (isMultiChoice(field)) {
					if (!Array.isArray(answer)) return wrongShape(field);
					for (const value of answer) {
						if (typeof value !== "string") return wrongShape(field);
						if (!allowed.has(value)) {
							return {
								fieldId: field.id,
								code: "unknown_option",
								message: `${field.label} has a choice that is no longer offered.`,
							};
						}
					}
					if (field.maxSelections !== undefined && answer.length > field.maxSelections) {
						return {
							fieldId: field.id,
							code: "too_many",
							message: `${field.label} takes up to ${field.maxSelections}.`,
						};
					}
				} else {
					if (typeof answer !== "string") return wrongShape(field);
					if (!allowed.has(answer)) {
						return {
							fieldId: field.id,
							code: "unknown_option",
							message: `${field.label} has a choice that is no longer offered.`,
						};
					}
				}
			}
		}
	}
	return null;
}

function wrongShape(field: IntakeField): IntakeRefusal {
	return { fieldId: field.id, code: "wrong_shape", message: `${field.label} could not be read.` };
}

function unitSuffix(field: IntakeField): string {
	return field.unit ? ` ${field.unit}` : "";
}
// #endregion

// #region Rendering the answers as prose
/**
 * The answers as `Label: value` lines — what a brief, an invitation message or a basket line's
 * metadata carries so the seller reads the buyer's answers wherever the engagement is opened.
 *
 * Unanswered optional fields are OMITTED rather than printed as "—": a seller reads the brief for what
 * the buyer said, and eleven blank rows bury the four that matter. A choice value is printed by its
 * LABEL, because the value is the seller's own key and means nothing to anybody reading the thread.
 */
export function intakeAnswerLines(
	fields: readonly IntakeField[],
	answers: IntakeAnswers,
): string[] {
	const lines: string[] = [];
	for (const field of visibleIntakeFields(fields, answers)) {
		const answer = answers[field.id];
		if (!intakeAnswered(field, answer)) continue;
		lines.push(`${field.label}: ${intakeAnswerText(field, answer as IntakeAnswer)}`);
	}
	return lines;
}

/** One answer as the words a reader would use for it. */
export function intakeAnswerText(field: IntakeField, answer: IntakeAnswer): string {
	if (answer === null) return "";
	if (typeof answer === "boolean") return answer ? "Yes" : "No";
	if (typeof answer === "number") return `${answer}${unitSuffix(field)}`;
	const labelOf = (value: string) => field.options.find((o) => o.value === value)?.label ?? value;
	if (Array.isArray(answer)) {
		return answer.map((v) => typeof v === "string" ? labelOf(v) : v.name).join(", ");
	}
	if (field.kind === "text" || field.kind === "textarea") return answer.trim();
	return labelOf(answer);
}
// #endregion

// #region File answers
/** One file a buyer gave, with the question it answers. */
export interface IntakeFileGiven extends IntakeFileAnswer {
	fieldId: string;
}

/**
 * The files a buyer's answers carry to the seller (Decisions #639 (1a), #648): every well-formed file
 * of every `file` question they are asked now, in question order. A file given to a follow-up their
 * other answers hide is not sent, as its answer is dropped ({@link normaliseIntakeAnswers}). The fat
 * service checks each id is the buyer's own upload; the database grants the seller each one.
 */
export function intakeFileAnswers(
	fields: readonly IntakeField[],
	answers: IntakeAnswers,
): IntakeFileGiven[] {
	const given: IntakeFileGiven[] = [];
	for (const field of visibleIntakeFields(fields, answers)) {
		if (field.kind !== "file") continue;
		const answer = answers[field.id];
		if (!Array.isArray(answer)) continue;
		for (const entry of answer) {
			const parsed = IntakeFileAnswerSchema.safeParse(entry);
			if (parsed.success) given.push({ fieldId: field.id, ...parsed.data });
		}
	}
	return given;
}
// #endregion
