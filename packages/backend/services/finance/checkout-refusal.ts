import type {
	CheckoutBlocker,
	CheckoutBusinessGate,
	PurchaseOwnerType,
} from "@projective/types/finance";
import { SpendApprovalRefSchema } from "@projective/types/finance";
import {
	BUSINESS_NOT_ACTIVE_REASON,
	type BusinessAuthorityReason,
} from "@projective/types/workspace";
import { AGE_RESTRICTED, isAgeRestricted } from "../../core/age-gate.ts";
import { isPayoutNotReady, payoutNotReadyRefusal } from "../../core/payout-gate.ts";
import { spendGateReason } from "../../core/spend-gate.ts";

/**
 * checkout-refusal — how a database refusal at Pay becomes a checkout blocker, so the surface explains
 * a refusal the same way whether the app's pre-flight or the database caught it.
 *
 * A business refusal carries its `gate` (Decision #243): the business screens word it from their one
 * refusal map and offer its way forward — "Request approval" bound to the basket for `needs_approval`
 * / `over_limit`, the verification path for `kyb_required`, nothing for a draft or archived business.
 *
 * The earning gate's refusal (`payout_not_ready:`, Decision #196) says who has to act in its HINT
 * ({@link payoutNotReadyBlocker}): a seller who can't be paid yet is `seller_unavailable`, never the
 * buyer's own `verification_required` (audits/finance.md N12; Decision #337, ruling M4).
 * Pure: no I/O, so every mapping is unit-tested.
 */

// #region SQLSTATE map
/**
 * The blocker a wallet-order refusal maps to, by the SQLSTATE `finance.place_wallet_order` /
 * `finance.place_on_account_order` raise. `55000` is deliberately absent: only its
 * `business_not_active:` form is a checkout refusal ({@link refusalBlocker}); any other `55000` is a
 * fault, not a sentence for a buyer. A `PK403` that is the earning gate's (`payout_not_ready:`) never
 * reaches this map: {@link payoutNotReadyBlocker} reads who has to act first.
 */
export const BLOCKER_FOR_SQLSTATE: Readonly<Record<string, CheckoutBlocker["code"]>> = {
	"42501": "not_authorised",
	PK403: "verification_required",
	PC409: "price_changed",
	PB404: "price_changed",
	PD422: "missing_email",
	PU422: "unavailable_item",
	PS501: "no_provider",
	PF402: "insufficient_funds",
	PA403: "spend_limit",
	PM403: "not_authorised",
};

/** The SQLSTATE a draft or archived business's door refuses with (`org.fn_assert_business_active`). */
const NOT_ACTIVE_SQLSTATE = "55000";
// #endregion

// #region PC409 sub-codes
/**
 * The PC409 refusals whose prefix says what happened, each its own blocker code (audits/finance.md CO8,
 * CO11; DB7): `price_changed` — the order's net is not the total the buyer was shown
 * (`place_wallet_order`'s `p_expected_minor`); `promo_exhausted` — the code reached its redemption cap
 * while they paid; `promo_already_used` — this account has already used the code as often as it allows
 * (FBP DB19); `payment_in_progress` — another live card payment already pays for these lines
 * (`attach_checkout_order`). Any other PC409 stays `price_changed` with the database's own sentence.
 */
export type Pc409Refusal =
	| "price_changed"
	| "promo_exhausted"
	| "promo_already_used"
	| "payment_in_progress";

/** What a buyer reads for each {@link Pc409Refusal} — the checkout's words, whatever the door said. */
const PC409_COPY: Readonly<Record<Pc409Refusal, string>> = {
	price_changed: "The total changed while you were paying. Review the new total and try again.",
	promo_exhausted: "Your promo code has been used up. Remove it to pay the full price.",
	promo_already_used: "You've already used this promo code. Remove it to pay the full price.",
	payment_in_progress:
		"A payment for these items is already in progress. Finish it, or wait for it to end, before paying again.",
};

/** The blocker a PC409 sub-code becomes — also how the card path says `payment_in_progress`. */
export function pc409Blocker(refusal: Pc409Refusal): CheckoutBlocker {
	return { code: refusal, message: PC409_COPY[refusal], itemId: null };
}

/**
 * The PC409 refusals of a conversion quote (Decision #435) — expired, already used, or not this order's
 * — each the `quote_expired` blocker, on which the page re-quotes and the buyer confirms the new total.
 */
const QUOTE_REFUSALS: ReadonlySet<string> = new Set([
	"quote_expired",
	"quote_used",
	"quote_invalid",
]);
const QUOTE_COPY =
	"The exchange rate for this payment has been refreshed. Review the new total, then pay.";
// #endregion

// #region Mapping
/** The parts of a PostgREST error a checkout refusal reads. */
export interface CheckoutRefusalError {
	code?: string;
	message: string;
	details?: string | null;
	/** Who has to act, on the earning gate's refusal (`self` · `other` · `team` · `seller`). */
	hint?: string | null;
}

// `kyb_required: …` · `over_limit: …` · `needs_approval: …` · `business_not_active: …` — always lower
// case, so a sentence that merely opens with a capitalised word and a colon keeps it.
const PREFIX = /^(?:ERROR:\s*)?([a-z_]+):\s*/;

function prefixOf(message: string): string | null {
	return PREFIX.exec(message)?.[1] ?? null;
}

/** The refusal's own sentence, its sub-code prefix removed and its first letter raised. */
function sentenceOf(message: string): string {
	const sentence = message.replace(PREFIX, "").replace(/\s+/g, " ").trim();
	return sentence
		? `${sentence[0].toUpperCase()}${sentence.slice(1)}`.slice(0, 200)
		: "That didn't go through.";
}

/**
 * The business gate behind a refusal, or `undefined`. A PA403 names its gate in its prefix (a team's
 * un-prefixed PA403 is not the business gate). A PK403 is KYB when it says so, and — on a business
 * basket — when it says nothing, because `place_wallet_order` raises its early KYB refusal un-prefixed;
 * a PK403 with any other prefix (`missing_permission:`) is the authority check's, not KYB.
 */
function gateOf(
	error: CheckoutRefusalError,
	ownerType: PurchaseOwnerType,
): CheckoutBusinessGate | undefined {
	if (error.code === "PA403") return spendGateReason(error) ?? undefined;
	if (error.code === "PK403") {
		const prefix = prefixOf(error.message);
		if (prefix === "kyb_required") return "kyb_required";
		if (prefix === null && ownerType === "business") return "kyb_required";
	}
	return undefined;
}

/**
 * The blocker a wallet-order refusal becomes, under the code the caller mapped it to. The spend gate
 * raises `<sub_code>: <sentence>`; the reader sees the sentence. A `spend_limit` refusal carries the
 * ref an approval must be filed against — the one the redeemer named in its DETAIL, else this basket —
 * so the surface can offer "Request approval" bound to this charge.
 */
export function orderRefusal(
	code: CheckoutBlocker["code"],
	error: CheckoutRefusalError,
	basketId: string,
	ownerType: PurchaseOwnerType,
): CheckoutBlocker {
	if (isAgeRestricted(error)) return { code, message: AGE_RESTRICTED.message, itemId: null };
	const message = sentenceOf(error.message);
	const gate = gateOf(error, ownerType);
	if (code !== "spend_limit") return { code, message, itemId: null, ...(gate ? { gate } : {}) };
	let detail: unknown = null;
	try {
		detail = error.details ? JSON.parse(error.details) : null;
	} catch {
		detail = null;
	}
	const named = SpendApprovalRefSchema.safeParse({
		refTable: (detail as { ref_table?: unknown } | null)?.ref_table,
		refId: (detail as { ref_id?: unknown } | null)?.ref_id,
	});
	return {
		code,
		message,
		itemId: null,
		approvalRef: named.success ? named.data : { refTable: "baskets", refId: basketId },
		...(gate ? { gate } : {}),
	};
}

/**
 * The blocker any refusal from a payment function becomes, or `null` when it is not a refusal a
 * buyer can act on (the caller then throws, and the route answers 503). A draft or archived business's
 * `55000 business_not_active:` is `not_authorised` with the `business_not_active` gate (Decision #236
 * flag (e), #243); any other `55000` stays a fault. A PC409 naming a {@link Pc409Refusal} is that
 * refusal's own blocker.
 */
export function refusalBlocker(
	error: CheckoutRefusalError,
	basketId: string,
	ownerType: PurchaseOwnerType,
	fallback?: CheckoutBlocker["code"],
): CheckoutBlocker | null {
	if (error.code === NOT_ACTIVE_SQLSTATE) {
		if (prefixOf(error.message) !== BUSINESS_NOT_ACTIVE_REASON) return null;
		return businessNotActiveBlocker(sentenceOf(error.message));
	}
	if (isPayoutNotReady(error)) return payoutNotReadyBlocker(error);
	const prefix = error.code === "PC409" ? prefixOf(error.message) : null;
	if (prefix !== null && Object.hasOwn(PC409_COPY, prefix)) {
		return pc409Blocker(prefix as Pc409Refusal);
	}
	if (prefix !== null && QUOTE_REFUSALS.has(prefix)) {
		return { code: "quote_expired", message: QUOTE_COPY, itemId: null };
	}
	const code = BLOCKER_FOR_SQLSTATE[error.code ?? ""] ?? fallback;
	return code ? orderRefusal(code, error, basketId, ownerType) : null;
}

/** What a buyer reads when the seller can't be paid yet: the seller has to act, and nothing is lost. */
export const SELLER_UNAVAILABLE_COPY =
	"This seller can't take payments yet, so this can't be booked right now. It's still in your basket.";

/**
 * The earning gate's refusal at Pay as a blocker, read through the gate's one mapping
 * ({@link payoutNotReadyRefusal}) so a checkout says who has to act exactly as every other door does:
 *
 *  - `seller` — a session, consultation or seat booked from a seller who can't be paid yet
 *    (`finance.fn_assert_seller_payout_ready`). The buyer can do nothing about it, so it is
 *    `seller_unavailable`, never their own verification; the line stays in the basket. `other` (a
 *    named freelancer who is not the caller) is the same seller-side refusal.
 *  - `self` — the caller is the one to verify: `verification_required`, in the gate's own sentence.
 *  - `team` — other shareholders of the caller's team: `verification_required`, naming their handles
 *    when the database gave them (to a team lead only).
 */
export function payoutNotReadyBlocker(error: CheckoutRefusalError): CheckoutBlocker {
	const { message, details } = payoutNotReadyRefusal(error);
	if (details.actor === "seller" || details.actor === "other") {
		return { code: "seller_unavailable", message: SELLER_UNAVAILABLE_COPY, itemId: null };
	}
	const named = details.actor === "team" && details.members
		? `${message} Still to verify: ${details.members}.`
		: message;
	return { code: "verification_required", message: named.slice(0, 200), itemId: null };
}

/**
 * A draft or archived business's refusal as a blocker: `not_authorised` with the `business_not_active`
 * gate, whichever door raised it — the wallet order, or the card top-up a card checkout starts with,
 * which an archived business refuses before anyone is charged (Decision #248 (k)).
 */
export function businessNotActiveBlocker(message: string): CheckoutBlocker {
	return {
		code: "not_authorised",
		message: message.slice(0, 200),
		itemId: null,
		gate: "business_not_active",
	};
}

/**
 * A business-authority refusal (BB2) as a blocker: `not_authorised`, and the `purchase` gate when the
 * missing right is the purchasing one — the only authority a checkout asks for.
 */
export function authorityBlocker(
	reason: BusinessAuthorityReason,
	message: string,
): CheckoutBlocker {
	return {
		code: "not_authorised",
		message: message.slice(0, 200),
		itemId: null,
		...(reason === "purchase" ? { gate: "purchase" as const } : {}),
	};
}
// #endregion
