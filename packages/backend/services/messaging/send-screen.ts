import { PII_REFUSAL_ERROR, type PiiCategory, piiRefusalMessage } from "@projective/types/comms";
import { detectPii } from "@projective/types/comms/pii-detect";
import type { RefusalSurface } from "@projective/types/ops";
import { getUserClient } from "../../core/supabase.ts";
import type { ReadActor } from "../read-actor.ts";
import type { WriteRefusal } from "../projects/live-writes.ts";

/**
 * send-screen — Tier 1 of the leakage pipeline at the send doors (PRODUCT_SPEC §Messaging 1.A;
 * Decision #147; Decision #340, rulings T2.1 and T4; SEC §2.3, T&S P1d).
 *
 * {@link screenSend} runs the in-process pre-filter (`detectPii`) on a message's text. Only when it
 * finds a contact detail does it ask the database whether the conversation is in its protected phase
 * (`comms.fn_send_is_protected`, the one predicate the mask triggers read; the phase is never derived
 * here), so a clean message costs no round trip. Inside the phase the send is refused with a `422`
 * that names the categories in plain words, nothing is written, and the refusal is counted
 * (`ops.fn_count_refusal`: the person, the day, the surface, the category; never the text).
 *
 * Fail directions: Tier 1 fails OPEN. A phase lookup that throws lets the message through to the
 * insert, where Tier 2 (`comms.mask_pii` in the BEFORE triggers) masks it; a count that fails is
 * logged and the refusal still stands. Neither log line carries the text.
 */

// #region Database doors
/** What the phase door is asked about: a project room, a DM thread, or a request's project. */
export type SendPhaseKind = "room" | "thread" | "request";

/**
 * `comms.fn_send_is_protected` under the caller's JWT: whether a message the caller sends into the
 * room, thread or request `container` names would be masked by Tier 2. A thread may name the project
 * the message is stamped with. Throws on a failed call; the caller decides what that costs.
 */
export async function sendIsProtected(
	actor: ReadActor & { accessToken: string },
	kind: SendPhaseKind,
	container: string,
	project: string | null = null,
): Promise<boolean> {
	const { data, error } = await getUserClient(actor.accessToken).schema("comms").rpc(
		"fn_send_is_protected",
		{ p_kind: kind, p_container: container, p_project: project },
	);
	if (error) throw new Error(`comms.fn_send_is_protected failed: ${error.code ?? error.message}`);
	return data === true;
}

/** `ops.fn_count_refusal` under the caller's JWT: one more refusal today for each category. */
export async function countRefusal(
	actor: ReadActor & { accessToken: string },
	surface: RefusalSurface,
	categories: readonly PiiCategory[],
): Promise<void> {
	const { error } = await getUserClient(actor.accessToken).schema("ops").rpc("fn_count_refusal", {
		p_surface: surface,
		p_categories: [...categories],
	});
	if (error) throw new Error(`ops.fn_count_refusal failed: ${error.code ?? error.message}`);
}
// #endregion

// #region The screen
/** How {@link screenSend} learns the phase and records a refusal; the stub store passes its own. */
export interface SendScreenPorts {
	/** Whether the conversation is in its protected phase. May throw: the screen then fails open. */
	phase: () => Promise<boolean>;
	/** Count one refusal per category. May throw: the refusal stands, the failure is logged. */
	count: (categories: readonly PiiCategory[]) => Promise<void>;
}

/** The ports of a send with no protected phase to ask about (a fixture room). */
export const UNPROTECTED: SendScreenPorts = {
	phase: () => Promise.resolve(false),
	count: () => Promise.resolve(),
};

/** The refusal a protected-phase message with contact details answers with: 422, nothing kept. */
export function piiRefusal(categories: readonly PiiCategory[]): WriteRefusal {
	return {
		status: 422,
		message: piiRefusalMessage(categories),
		errors: { text: PII_REFUSAL_ERROR },
		details: { categories: categories.join(",") },
	};
}

/**
 * Tier 1: refuse `text` when it carries a contact detail and the conversation is protected; `null`
 * lets the send go on to its insert.
 */
export async function screenSend(
	text: string,
	ports: SendScreenPorts,
): Promise<WriteRefusal | null> {
	if (text.trim().length === 0) return null;
	const { refused, categories } = detectPii(text);
	if (!refused) return null;
	let held: boolean;
	try {
		held = await ports.phase();
	} catch (error) {
		console.warn(`[send-screen] phase lookup failed, Tier 2 holds: ${reasonOf(error)}`);
		return null;
	}
	if (!held) return null;
	try {
		await ports.count(categories);
	} catch (error) {
		console.warn(`[send-screen] refusal not counted: ${reasonOf(error)}`);
	}
	return piiRefusal(categories);
}

/** An error's own words, never the message being screened. */
function reasonOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
// #endregion
