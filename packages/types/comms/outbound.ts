/**
 * comms.outbound — what may leave a composer (Decision #683; PRODUCT_SPEC §Messaging 1.A, 1.C).
 * Pure and isomorphic: the composer runs it before a send (where it knows nothing of the phase, so
 * only a financial detail can be refused there) and the send door runs it with the phase the
 * database answered. The database floor (`comms.tg_mask_message_pii` / `comms.tg_mask_dm_message_pii`)
 * enforces the same three steps on every write, so this is never the only line.
 *
 * 1. **Financial details** ({@link PII_FINANCIAL_CATEGORIES}): refused in every phase. Chat never
 *    unlocks them; every payment goes through escrow.
 * 2. **Contact details** ({@link PII_CONTACT_CATEGORIES}): refused while the conversation is in its
 *    protected phase (`comms.fn_send_is_protected`).
 * 3. **Profanity**: never refused; masked while the conversation is pre-engagement
 *    (`comms.fn_is_pre_engagement`: no funded escrow between its people yet).
 */
import {
	FINANCIAL_REFUSAL_ERROR,
	FINANCIAL_REFUSAL_MESSAGE,
	isFinancialCategory,
	PII_REFUSAL_ERROR,
	piiCategories,
	type PiiCategory,
	piiRefusalMessage,
} from "./pii.ts";
import { maskProfanity } from "./profanity.ts";

/** What the send knows about the conversation it goes into. */
export interface OutboundContext {
	/** The conversation is in its protected phase: contact details are refused. */
	contactProtected: boolean;
	/** No funded escrow between the conversation's people yet: profanity is masked. */
	preEngagement: boolean;
}

/** Why a message was refused: a bank or payment detail, or a contact detail in the protected phase. */
export type OutboundRefusalReason = "bank_details" | "off_platform_contact";

/** The answer: refuse with a sentence, or send these words (masked when `masked` is true). */
export type OutboundVerdict =
	| {
		action: "block";
		reason: OutboundRefusalReason;
		/** The sentence the composer shows. */
		message: string;
		/** The field error the send door answers on `errors.text`. */
		error: typeof FINANCIAL_REFUSAL_ERROR | typeof PII_REFUSAL_ERROR;
		/** The categories that refused it, in pass order: counted, never the text. */
		categories: PiiCategory[];
	}
	| { action: "allow"; text: string; masked: boolean };

/** The context a composer sends with: it knows no phase, so only a financial detail is refused. */
export const PREFLIGHT_CONTEXT: OutboundContext = { contactProtected: false, preEngagement: false };

/**
 * Inspect an outbound message. `found` is the categories the text carries; the send door passes Tier
 * 1's link-aware answer (`detectPii`), a composer lets it default to the categoriser.
 */
export function inspectOutboundMessage(
	text: string,
	context: OutboundContext,
	found: readonly PiiCategory[] = piiCategories(text),
): OutboundVerdict {
	const financial = found.filter(isFinancialCategory);
	if (financial.length > 0) {
		return {
			action: "block",
			reason: "bank_details",
			message: FINANCIAL_REFUSAL_MESSAGE,
			error: FINANCIAL_REFUSAL_ERROR,
			categories: financial,
		};
	}
	const contact = found.filter((c) => !isFinancialCategory(c));
	if (contact.length > 0 && context.contactProtected) {
		return {
			action: "block",
			reason: "off_platform_contact",
			message: piiRefusalMessage(contact),
			error: PII_REFUSAL_ERROR,
			categories: contact,
		};
	}
	if (!context.preEngagement) return { action: "allow", text, masked: false };
	const { masked, words } = maskProfanity(text);
	return { action: "allow", text: masked, masked: words > 0 };
}

/**
 * A rich message's runs respelt over `text`, a masking of the words they spell that keeps every
 * code-point length (the profanity masks do): each run keeps its marks and takes the next as many
 * code points of `text` as its own insert holds. `null` when the runs do not spell a text of that
 * length; the caller then sends the message plain. The SQL twin is `comms.fn_delta_respell`, which
 * counts in code points too (Postgres `length`).
 */
export function respellRuns<T extends { insert: string }>(
	runs: readonly T[],
	text: string,
): T[] | null {
	const chars = [...text];
	let at = 0;
	const out: T[] = [];
	for (const run of runs) {
		const length = [...run.insert].length;
		out.push({ ...run, insert: chars.slice(at, at + length).join("") });
		at += length;
	}
	return at === chars.length ? out : null;
}
