import {
	inspectOutboundMessage,
	isFinancialCategory,
	PII_CATEGORIES,
	type PiiCategory,
	type SurfaceMaskScope,
	SurfaceMaskScopeSchema,
	type SurfacePhaseKind,
} from "@projective/types/comms";
import { detectPii } from "@projective/types/comms/pii-detect";
import type { IntakeAnswers } from "@projective/types/services";
import type { RefusalSurface } from "@projective/types/ops";
import { flattenRichText } from "@projective/types/richtext";
import { getUserClient } from "../../core/supabase.ts";
import type { ReadActor } from "../read-actor.ts";
import type { WriteRefusal } from "../projects/live-writes.ts";
import { countRefusal } from "./send-screen.ts";

/**
 * surface-screen — Tier 1 of the leakage pipeline at every protected surface's write service (T&S
 * P2c step 5; SEC L7; Decision #340, rulings T2 and T4; PRODUCT_SPEC §Messaging 1.A).
 *
 * Beside messages, one side of a protected engagement writes text the other side reads: a ticket's
 * title, description, checklist and due-date note; a submission's title, notes and description and
 * its review feedback; a revision request's reason; a cohort sitting's title; a group conversation's
 * name. Tier 2 masks each of them in the database: every contact and financial detail while the phase
 * holds, and the financial ones in every phase (`comms.tg_mask_protected_surface`; Decision #742 (a)).
 * {@link screenSurface} refuses the write first, so its author can say it another way rather than find
 * it stored masked:
 *  - it runs the in-process pre-filter (`detectPii`) on every field, and on a markup field's shown
 *    text too (`flattenRichText`), so a detail split across formatting runs is caught;
 *  - only when something is found does it ask the database what Tier 2 masks there
 *    (`comms.fn_write_mask_scope`, the triggers' own question; the phase is never derived here), so
 *    a clean write costs no round trip;
 *  - a refusal is a `422` naming the first field that carries a detail, in the send door's words,
 *    with nothing written; it is counted once (`ops.fn_count_refusal`: the person, the day, the
 *    surface, each category; never the text).
 * As in chat (Decision #683), a financial detail is refused in every phase, the Unlock included, and a
 * contact detail only inside the phase. Tier 1 refuses only what Tier 2 would mask, so a personal
 * project's text and an entity channel's name are never refused: nobody else reads them.
 *
 * A group's name is the one surface asked inside its door: whether a new group is protected depends on
 * the people it seats, so `comms.create_group_thread` refuses a name the mask changed (22023, HINT
 * `protected_copy`, the categories in DETAIL) and {@link protectedCopyRefusal} words and counts it.
 *
 * Fail direction: open. A phase lookup that throws lets the write through, and Tier 2 masks it; a
 * count that fails is logged and the refusal stands. No log line carries the text.
 */

// #region The door
/**
 * `comms.fn_write_mask_scope` under the caller's JWT: what Tier 2 masks in text the caller writes about
 * the project (or into the conversation) `container` names. Throws on a failed call, a refusal
 * included, and on an answer outside {@link SurfaceMaskScope}; the screen fails open on it.
 */
export async function writeMaskScope(
	actor: ReadActor & { accessToken: string },
	kind: SurfacePhaseKind,
	container: string,
): Promise<SurfaceMaskScope> {
	const { data, error } = await getUserClient(actor.accessToken).schema("comms").rpc(
		"fn_write_mask_scope",
		{ p_kind: kind, p_container: container },
	);
	if (error) throw new Error(`comms.fn_write_mask_scope failed: ${error.code ?? error.message}`);
	const scope = SurfaceMaskScopeSchema.safeParse(data);
	if (!scope.success) throw new Error("comms.fn_write_mask_scope answered outside its contract");
	return scope.data;
}
// #endregion

// #region The screen
/** One field a write stores, as its form names it. `markup` marks a rich-text (HTML) field. */
export interface SurfaceField {
	field: string;
	text: string | null | undefined;
	markup?: boolean;
}

/**
 * The text of each intake answer as its form names it (`answers.<fieldId>`): a text or choice answer,
 * and each value of a list answer. Numbers, toggles and file answers carry no text the writer wrote.
 */
export function intakeAnswerFields(answers: IntakeAnswers | null | undefined): SurfaceField[] {
	return Object.entries(answers ?? {}).flatMap(([id, answer]) => {
		const texts = typeof answer === "string"
			? [answer]
			: Array.isArray(answer)
			? answer.filter((value): value is string => typeof value === "string")
			: [];
		return texts.map((text) => ({ field: `answers.${id}`, text }));
	});
}

/** How {@link screenSurface} learns what Tier 2 masks and records a refusal; a test passes its own. */
export interface SurfaceScreenPorts {
	/** What Tier 2 masks on the surface. May throw: the screen then fails open. */
	scope: () => Promise<SurfaceMaskScope>;
	/** Count one refusal per category. May throw: the refusal stands, the failure is logged. */
	count: (categories: readonly PiiCategory[]) => Promise<void>;
}

/** The live ports for a write about `container`, counted under `surface`. */
export function surfacePorts(
	actor: ReadActor & { accessToken: string },
	surface: RefusalSurface,
	kind: SurfacePhaseKind,
	container: string,
): SurfaceScreenPorts {
	return {
		scope: () => writeMaskScope(actor, kind, container),
		count: (categories) => countRefusal(actor, surface, categories),
	};
}

/** What the pre-filter finds in one field: its raw string and, for markup, the text it shows. */
function categoriesOf(field: SurfaceField): PiiCategory[] {
	const raw = field.text ?? "";
	if (raw.trim().length === 0) return [];
	const found = new Set(detectPii(raw).categories);
	if (field.markup) { for (const c of detectPii(flattenRichText(raw)).categories) found.add(c); }
	return PII_CATEGORIES.filter((c) => found.has(c));
}

/** Whether Tier 2 masks `category` under `scope`, so Tier 1 refuses it. */
function masks(scope: SurfaceMaskScope, category: PiiCategory): boolean {
	return scope === "all" || (scope === "financial" && isFinancialCategory(category));
}

/**
 * The refusal of a write whose `field` carries `categories` Tier 2 would mask: a 422 in the send door's
 * words (a financial detail answers `bank_details` first), nothing written. The categories ride in
 * `details`; the text never does.
 */
export function surfaceRefusal(field: string, categories: readonly PiiCategory[]): WriteRefusal {
	const verdict = inspectOutboundMessage(
		"",
		{ contactProtected: true, preEngagement: false },
		categories,
	);
	const words = verdict.action === "block"
		? { message: verdict.message, error: verdict.error }
		: { message: "Contact and payment details can't be shared here yet.", error: "pii_detected" };
	return {
		status: 422,
		message: words.message,
		errors: { [field]: words.error },
		details: { categories: categories.join(",") },
	};
}

/**
 * Tier 1: refuse a write whose fields carry a detail Tier 2 would mask there (a financial detail in
 * every phase, a contact detail while its surface is protected); `null` lets it go on to its insert or
 * update.
 */
export async function screenSurface(
	fields: readonly SurfaceField[],
	ports: SurfaceScreenPorts,
): Promise<WriteRefusal | null> {
	const found = fields.map((f) => ({ field: f.field, categories: categoriesOf(f) }))
		.filter((f) => f.categories.length > 0);
	if (found.length === 0) return null;
	let scope: SurfaceMaskScope;
	try {
		scope = await ports.scope();
	} catch (error) {
		console.warn(`[surface-screen] scope lookup failed, Tier 2 holds: ${reasonOf(error)}`);
		return null;
	}
	const refused = found
		.map((f) => ({ field: f.field, categories: f.categories.filter((c) => masks(scope, c)) }))
		.filter((f) => f.categories.length > 0);
	if (refused.length === 0) return null;
	const all = PII_CATEGORIES.filter((c) => refused.some((f) => f.categories.includes(c)));
	await counted(ports, all);
	return surfaceRefusal(refused[0].field, refused[0].categories);
}

/**
 * A door's own refusal of protected copy (22023, HINT `protected_copy`, the categories in DETAIL, as
 * `comms.create_group_thread` raises it), worded and counted as {@link screenSurface} would; `null`
 * for any other error.
 */
export async function protectedCopyRefusal(
	error: { code?: string; hint?: string | null; details?: string | null },
	field: string,
	count: SurfaceScreenPorts["count"],
): Promise<WriteRefusal | null> {
	if (error.code !== "22023" || error.hint !== "protected_copy") return null;
	const named = new Set((error.details ?? "").split(",").map((c) => c.trim()));
	const categories = PII_CATEGORIES.filter((c) => named.has(c));
	await counted({ count }, categories);
	return surfaceRefusal(field, categories);
}

/** Count a refusal; a failure is logged and never undoes it. */
async function counted(
	ports: Pick<SurfaceScreenPorts, "count">,
	categories: readonly PiiCategory[],
): Promise<void> {
	if (categories.length === 0) return;
	try {
		await ports.count(categories);
	} catch (error) {
		console.warn(`[surface-screen] refusal not counted: ${reasonOf(error)}`);
	}
}

/** An error's own words, never the text being screened. */
function reasonOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
// #endregion
