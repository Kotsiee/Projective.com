import {
	inspectOutboundMessage,
	PII_CATEGORIES,
	type PiiCategory,
	type SurfacePhaseKind,
} from "@projective/types/comms";
import { detectPii } from "@projective/types/comms/pii-detect";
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
 * name. Tier 2 masks each of them in the database while the phase holds
 * (`comms.tg_mask_protected_surface`). {@link screenSurface} refuses the write first, so its author
 * can say it another way rather than find it stored masked:
 *  - it runs the in-process pre-filter (`detectPii`) on every field, and on a markup field's shown
 *    text too (`flattenRichText`), so a detail split across formatting runs is caught;
 *  - only when something is found does it ask the database whether Tier 2 would mask it
 *    (`comms.fn_write_is_protected`, which asks the triggers' own predicate; the phase is never
 *    derived here), so a clean write costs no round trip;
 *  - a refusal is a `422` naming the first field that carries a detail, in the send door's words,
 *    with nothing written; it is counted once (`ops.fn_count_refusal`: the person, the day, the
 *    surface, each category; never the text).
 * Unlike a message, a surface is refused only inside the phase, financial details included: Tier 2
 * masks nothing outside it, and Tier 1 runs only where Tier 2 would mask.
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
 * `comms.fn_write_is_protected` under the caller's JWT: whether text the caller writes about the
 * project (or into the conversation) `container` names would be masked by Tier 2. Throws on a failed
 * call, a refusal included; the screen fails open on it.
 */
export async function writeIsProtected(
	actor: ReadActor & { accessToken: string },
	kind: SurfacePhaseKind,
	container: string,
): Promise<boolean> {
	const { data, error } = await getUserClient(actor.accessToken).schema("comms").rpc(
		"fn_write_is_protected",
		{ p_kind: kind, p_container: container },
	);
	if (error) throw new Error(`comms.fn_write_is_protected failed: ${error.code ?? error.message}`);
	return data === true;
}
// #endregion

// #region The screen
/** One field a write stores, as its form names it. `markup` marks a rich-text (HTML) field. */
export interface SurfaceField {
	field: string;
	text: string | null | undefined;
	markup?: boolean;
}

/** How {@link screenSurface} learns the phase and records a refusal; a test passes its own. */
export interface SurfaceScreenPorts {
	/** Whether the surface is in its protected phase. May throw: the screen then fails open. */
	phase: () => Promise<boolean>;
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
		phase: () => writeIsProtected(actor, kind, container),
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

/**
 * The refusal of a protected-phase write whose `field` carries `categories`: a 422 in the send door's
 * words, nothing written. The categories ride in `details`; the text never does.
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
 * Tier 1: refuse a write whose fields carry a contact or payment detail while its surface is
 * protected; `null` lets it go on to its insert or update.
 */
export async function screenSurface(
	fields: readonly SurfaceField[],
	ports: SurfaceScreenPorts,
): Promise<WriteRefusal | null> {
	const found = fields.map((f) => ({ field: f.field, categories: categoriesOf(f) }))
		.filter((f) => f.categories.length > 0);
	if (found.length === 0) return null;
	let held: boolean;
	try {
		held = await ports.phase();
	} catch (error) {
		console.warn(`[surface-screen] phase lookup failed, Tier 2 holds: ${reasonOf(error)}`);
		return null;
	}
	if (!held) return null;
	const all = PII_CATEGORIES.filter((c) => found.some((f) => f.categories.includes(c)));
	await counted(ports, all);
	return surfaceRefusal(found[0].field, found[0].categories);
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
