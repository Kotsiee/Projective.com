import {
	inspectOutboundMessage,
	maskProfanity,
	maskProfanityMatches,
	type PiiCategory,
	type ProfanityMatch,
	respellRuns,
} from "@projective/types/comms";
import { detectPii } from "@projective/types/comms/pii-detect";
import type { RefusalSurface } from "@projective/types/ops";
import { serverEnv } from "../../core/env.ts";
import { getUserClient } from "../../core/supabase.ts";
import {
	checkProfanity,
	preEngagementChat,
	type SightengineConfig,
	sightengineConfig,
	type SightengineFetch,
} from "../moderation/sightengine.ts";
import type { ReadActor } from "../read-actor.ts";
import type { WriteRefusal } from "../projects/live-writes.ts";

/**
 * send-screen — Tier 1 of the leakage pipeline at the send doors, and the pre-engagement profanity
 * mask (PRODUCT_SPEC §Messaging 1.A, 1.C; Decision #147; Decision #340, rulings T2.1 and T4;
 * Decision #683; SEC §2.3, T&S P1d).
 *
 * {@link screenSend} runs the in-process pre-filter (`detectPii`) on a message's text and hands its
 * categories to the shared verdict (`inspectOutboundMessage`, the composer's own pre-flight):
 *  - a **financial** detail (a sort code and account number, an IBAN, a card, a payment link or handle,
 *    a crypto address) is refused in every phase, with no lookup: chat never unlocks one;
 *  - a **contact** detail is refused only when the database says the conversation is in its protected
 *    phase (`comms.fn_send_is_protected`, the one predicate the mask triggers read; never derived
 *    here), so a clean message costs no round trip.
 * A refusal is a `422` naming what was found in plain words; nothing is written, and it is counted
 * (`ops.fn_count_refusal`: the person, the day, the surface, the category; never the text).
 *
 * {@link maskSendProfanity} then masks the profanity in a message sent while the conversation is
 * pre-engagement (`comms.fn_send_is_pre_engagement`): with the word list, and, while
 * `HOSTED_MODERATION_LIVE` is on with usable credentials, with Sightengine's rules-mode matches too
 * (slang, obfuscation, other languages). The message is stored masked, its formatting respelt over
 * the mask.
 *
 * Fail directions: both fail OPEN to the database. A phase lookup that throws lets the message through
 * to the insert, where Tier 2 (`comms.mask_pii` in the BEFORE triggers) masks it; a pre-engagement
 * lookup that throws sends the words as written, and the triggers' own list masks them; Sightengine
 * unanswered or refusing leaves the list's mask. A count that fails is logged and the refusal still
 * stands. No log line carries the text.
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

/**
 * `comms.fn_send_is_pre_engagement` under the caller's JWT: whether a message the caller sends into
 * the room or thread `container` names has its profanity masked (no funded escrow yet between the
 * caller and someone there). Throws on a failed call.
 */
export async function sendIsPreEngagement(
	actor: ReadActor & { accessToken: string },
	kind: "room" | "thread",
	container: string,
): Promise<boolean> {
	const { data, error } = await getUserClient(actor.accessToken).schema("comms").rpc(
		"fn_send_is_pre_engagement",
		{ p_kind: kind, p_container: container },
	);
	if (error) {
		throw new Error(`comms.fn_send_is_pre_engagement failed: ${error.code ?? error.message}`);
	}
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

/** A refusal in the shared verdict's words: 422, nothing kept, the categories named. */
function refusalOf(
	verdict: { message: string; error: string; categories: readonly PiiCategory[] },
): WriteRefusal {
	return {
		status: 422,
		message: verdict.message,
		errors: { text: verdict.error },
		details: { categories: verdict.categories.join(",") },
	};
}

/**
 * Tier 1: refuse `text` when it carries a financial detail, or a contact detail while the conversation
 * is protected; `null` lets the send go on to its insert.
 */
export async function screenSend(
	text: string,
	ports: SendScreenPorts,
): Promise<WriteRefusal | null> {
	if (text.trim().length === 0) return null;
	const { refused, categories } = detectPii(text);
	if (!refused) return null;
	let verdict = inspectOutboundMessage(
		text,
		{ contactProtected: false, preEngagement: false },
		categories,
	);
	if (verdict.action === "allow") {
		let held: boolean;
		try {
			held = await ports.phase();
		} catch (error) {
			console.warn(`[send-screen] phase lookup failed, Tier 2 holds: ${reasonOf(error)}`);
			return null;
		}
		if (!held) return null;
		verdict = inspectOutboundMessage(
			text,
			{ contactProtected: true, preEngagement: false },
			categories,
		);
		if (verdict.action === "allow") return null;
	}
	try {
		await ports.count(verdict.categories);
	} catch (error) {
		console.warn(`[send-screen] refusal not counted: ${reasonOf(error)}`);
	}
	return refusalOf(verdict);
}

/** An error's own words, never the message being screened. */
function reasonOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
// #endregion

// #region The profanity mask
/** How {@link maskSendProfanity} learns whether to mask, and asks the hosted detector. */
export interface ProfanityPorts {
	/**
	 * Whether the conversation is pre-engagement. May throw: the words are then sent as written and the
	 * database's list masks them.
	 */
	preEngagement: () => Promise<boolean>;
	/**
	 * The hosted detector's matches for a pre-engagement message, `null` when it gave none usable.
	 * Absent while hosted moderation is off: the word list masks alone.
	 */
	hosted?: (text: string, preEngagement: true) => Promise<readonly ProfanityMatch[] | null>;
}

/** The ports of a send whose words are never masked (a fixture conversation). */
export const NO_PROFANITY_MASK: ProfanityPorts = { preEngagement: () => Promise.resolve(false) };

/** What the mask reads and rewrites: the text, and the formatting runs that spell it. */
interface MaskableMessage {
	text: string;
	delta: { ops: { insert: string }[] } | null;
}

/** Sightengine's intensities that are masked; a `low` word ("damn", "crap") is not. */
const MASKED_INTENSITIES = new Set(["medium", "high"]);

/** What the hosted check reads besides the text; a test supplies each. */
export interface HostedProfanityDeps {
	/** `HOSTED_MODERATION_LIVE`. */
	gate?: boolean;
	/** Sightengine's credentials, `null` when they are not usable. */
	config?: SightengineConfig | null;
	fetch?: SightengineFetch;
}

/**
 * The hosted port, or `undefined` while `HOSTED_MODERATION_LIVE` is off or the credentials are not
 * usable. It masks every `medium` or `high` match, and every `discriminatory` one at any intensity.
 */
export function hostedProfanity(deps: HostedProfanityDeps = {}): ProfanityPorts["hosted"] {
	const gate = deps.gate ?? serverEnv().hostedModerationLive;
	const config = deps.config === undefined ? sightengineConfig() : deps.config;
	if (!gate || !config) return undefined;
	return async (text, preEngagement) => {
		const answer = await checkProfanity(preEngagementChat(preEngagement), text, config, deps.fetch);
		if (answer.kind !== "scores") return null;
		return answer.body.profanity.matches
			.filter((m) => MASKED_INTENSITIES.has(m.intensity) || m.type === "discriminatory")
			.map((m) => ({ start: m.start, end: m.end, match: m.match }));
	};
}

/** The live ports for a room or thread the caller sends into. */
export function profanityPorts(
	actor: ReadActor & { accessToken: string },
	kind: "room" | "thread",
	container: string,
): ProfanityPorts {
	const hosted = hostedProfanity();
	return {
		preEngagement: () => sendIsPreEngagement(actor, kind, container),
		...(hosted ? { hosted } : {}),
	};
}

/**
 * Mask the profanity in a pre-engagement message before it is stored: the hosted detector's matches
 * (when it is on and answers), then the word list. The text keeps every code-point length, so its
 * formatting runs are respelt over the mask; runs that do not spell the text are dropped (the message
 * sends plain). A message that needs no mask comes back as given, the same object.
 *
 * While hosted moderation is off, a message the list finds nothing in costs no round trip. While it is
 * on, every non-empty message asks the database once, and only a pre-engagement one is sent out.
 */
export async function maskSendProfanity<T extends MaskableMessage>(
	input: T,
	ports: ProfanityPorts,
): Promise<T> {
	if (input.text.trim().length === 0) return input;
	if (!ports.hosted && maskProfanity(input.text).words === 0) return input;
	let pre: boolean;
	try {
		pre = await ports.preEngagement();
	} catch (error) {
		console.warn(
			`[send-screen] pre-engagement lookup failed, Tier 2's list holds: ${reasonOf(error)}`,
		);
		return input;
	}
	if (!pre) return input;
	let text = input.text;
	if (ports.hosted) {
		try {
			const matches = await ports.hosted(text, true);
			if (matches && matches.length > 0) text = maskProfanityMatches(text, matches).masked;
		} catch (error) {
			console.warn(
				`[send-screen] hosted profanity check failed, the list masks: ${reasonOf(error)}`,
			);
		}
	}
	text = maskProfanity(text).masked;
	if (text === input.text) return input;
	const ops = input.delta ? respellRuns(input.delta.ops, text) : null;
	return { ...input, text, delta: ops ? { ...input.delta, ops } : null };
}
// #endregion
