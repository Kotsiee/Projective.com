import {
	CARD_SETUP_PAYMENT_METHOD_TYPES,
	currencyExponent,
	type InboundPayment,
	type PayoutAccount,
	type TransfersCapabilityStatus,
} from "@projective/types/finance";
import { type Stripe, stripeIdempotencyKey } from "../../core/stripe.ts";

/**
 * stripe-rails — every call this platform makes TO Stripe, as a pure request builder plus a thin call
 * on an injected client.
 *
 * The builders are pure so the request shape is testable without a network, and the calls take the
 * client as an argument so the SAME code can be pointed at `stripe-mock` (which validates every
 * request against Stripe's OpenAPI spec) without a second implementation or a widened environment
 * contract. Nothing here touches the database; `PaymentBackendService` orders the two.
 *
 * Three Stripe rules this module encodes (see `.agents/skills/stripe-best-practices`):
 *
 * - **No `payment_method_types`.** Omitting it enables dynamic payment methods, configured in the
 *   Dashboard rather than hard-coded here (and the API's `2026-08-26.preview` removes it as a writable
 *   parameter). The one narrowing is the card SetupIntent, which names
 *   `allowed_payment_method_types: ['card']` because its card-only form is mounted before the intent
 *   exists and the two must match ({@link setupIntentParams}).
 * - **Accounts v2, never `type: 'express'`.** An "Express" account is the v2 `dashboard: 'express'`
 *   with the RECIPIENT configuration (it receives transfers; the platform is merchant of record) and
 *   application-held fees and losses — the only combination Stripe accepts for an Express dashboard.
 * - **Every creating call carries an `Idempotency-Key`**, derived from the Projective row it serves,
 *   so a retry can never create a second object for one attempt.
 */

// #region Failure classification
/**
 * How a Stripe failure should be answered:
 * - `transient` — network, 5xx, rate limit: safe to retry under the same key; nothing is abandoned.
 * - `refused` — Stripe rejected THIS request (invalid parameters, an unsupported country or
 *   currency, a card error): retrying the same request cannot succeed, so the attempt is closed.
 * - `misconfigured` — the platform's key or Stripe account is wrong: no user can fix it; logged.
 */
export type StripeFailureKind = "transient" | "refused" | "misconfigured";

/** A classified Stripe failure. `message` is Stripe's own, for the log — never shown verbatim. */
export interface StripeFailure {
	kind: StripeFailureKind;
	code: string | null;
	message: string;
}

/**
 * Classify anything a Stripe call threw. Keyed on the error's `type` string rather than `instanceof`,
 * so it holds across duplicated module instances (a bundler can load the SDK twice).
 */
export function classifyStripeError(error: unknown): StripeFailure {
	const e = (error ?? {}) as { type?: unknown; code?: unknown; message?: unknown };
	const type = typeof e.type === "string" ? e.type : "";
	const code = typeof e.code === "string" ? e.code : null;
	const message = typeof e.message === "string" ? e.message : String(error);
	switch (type) {
		case "StripeInvalidRequestError":
		case "StripeCardError":
		case "StripeIdempotencyError":
			return { kind: "refused", code, message };
		case "StripeAuthenticationError":
		case "StripePermissionError":
			return { kind: "misconfigured", code, message };
		default:
			return { kind: "transient", code, message };
	}
}
// #endregion

// #region Amounts (Stripe's currency rules, FA C11)
/**
 * Currencies ISO 4217 gives no minor unit but Stripe's API still takes as two-decimal values "where
 * the decimal amount is always 00" (docs.stripe.com/currencies, Special cases: ISK and UGX).
 */
const TWO_DECIMAL_IN_STRIPE: ReadonlySet<string> = new Set(["ISK", "UGX"]);

/**
 * The `amount` Stripe takes for `minor` minor units of `currency`, the ONE place a stored amount
 * becomes a Stripe amount. `minor` is in the ISO-4217 exponent every column stores
 * (`currencyExponent`, `finance.fn_currency_exponent`):
 *
 * - a zero-decimal currency is sent as it is ("to charge 500 JPY, provide an amount value of 500");
 * - ISK and UGX are sent ×100 ("to charge 5 ISK, provide an amount value of 500");
 * - a three-decimal currency (KWD, BHD …) is floored to a multiple of 10, Stripe's partners taking no
 *   last digit (FA C11), so no request ever moves more than the ledger recorded;
 * - every other currency, each of the nine Projective settles in among them, is sent unchanged.
 *
 * A negative or fractional amount is a programming error and throws a `RangeError`.
 */
export function toStripeAmount(minor: number, currency: string): number {
	if (!Number.isSafeInteger(minor) || minor < 0) {
		throw new RangeError(`Not an amount in minor units: ${minor}`);
	}
	const code = currency.trim().toUpperCase();
	if (TWO_DECIMAL_IN_STRIPE.has(code)) return minor * 100;
	if (currencyExponent(code) === 3) return minor - (minor % 10);
	return minor;
}

/**
 * The minor units a Stripe `amount` of `currency` is, the inverse of {@link toStripeAmount} for what
 * Stripe reports (a balance transaction, a charge, a balance): ISK and UGX arrive ×100, so they are
 * divided back (truncated toward zero; their last two digits are always 00); every other currency is
 * already in the ISO-4217 exponent the ledger stores. Signed amounts keep their sign.
 */
export function fromStripeAmount(amount: number, currency: string): number {
	if (!Number.isSafeInteger(amount)) throw new RangeError(`Not a Stripe amount: ${amount}`);
	return TWO_DECIMAL_IN_STRIPE.has(currency.trim().toUpperCase())
		? Math.trunc(amount / 100)
		: amount;
}
// #endregion

// #region PaymentIntents (money in)
type PaymentIntentCreateParams = Parameters<Stripe["paymentIntents"]["create"]>[0];

/** What the browser needs back from a PaymentIntent, and nothing more. */
export interface IntentHandle {
	id: string;
	clientSecret: string | null;
	status: string;
}

/**
 * The PaymentIntent for one inbound payment. Charged on the PLATFORM account — no `transfer_data`, no
 * `on_behalf_of`, no `application_fee_amount` — so the money stays in the platform balance until the
 * ledger releases it, and `transfer_group` ties the eventual payout transfers back to this charge
 * (Separate Charges & Transfers, Decision #125). The metadata carries only Projective ids.
 */
export function paymentIntentParams(payment: InboundPayment): PaymentIntentCreateParams {
	return {
		amount: toStripeAmount(payment.amountCents, payment.currency),
		currency: payment.currency.toLowerCase(),
		description: payment.purpose === "escrow_lock"
			? "Projective escrow — stage funding"
			: "Projective wallet top-up",
		transfer_group: `projective_payment_${payment.id}`,
		metadata: {
			projective_payment_id: payment.id,
			projective_purpose: payment.purpose,
			projective_wallet_id: payment.walletId,
			...(payment.projectStageId ? { projective_stage_id: payment.projectStageId } : {}),
		},
	};
}

/** Create the PaymentIntent for a started payment. Idempotent on the payment's own id. */
export async function createPaymentIntent(
	stripe: Stripe,
	payment: InboundPayment,
): Promise<IntentHandle> {
	const intent = await stripe.paymentIntents.create(paymentIntentParams(payment), {
		idempotencyKey: stripeIdempotencyKey("payment_intent", payment.id),
	});
	return { id: intent.id, clientSecret: intent.client_secret, status: intent.status };
}

// #region Refunds (money back to the card, FBP MR3)
type RefundCreateParams = Parameters<Stripe["refunds"]["create"]>[0];

/** One card refund an operator asked for, as `finance.begin_card_refund` recorded it. */
export interface CardRefundRequest {
	/** The `finance.card_refunds` row: the idempotency key and the metadata are derived from it. */
	cardRefundId: string;
	paymentId: string;
	/** The PaymentIntent the payment was charged on (`pi_…`). */
	paymentIntent: string;
	/** In the minor units of the currency the processor received, which it refunds in. */
	amountMinor: number;
}

/** The `Idempotency-Key` a card refund is created under: the row's own id, so a retry asks once. */
export function cardRefundIdempotencyKey(cardRefundId: string): string {
	return stripeIdempotencyKey("card_refund", cardRefundId);
}

/**
 * The Refund for one card refund: on the payment's PaymentIntent, for the amount the door recorded. No
 * `reason`: Stripe's three values do not describe an operator's case, which is recorded on the row,
 * never sent (it may name a person). The metadata carries only Projective ids:
 * `projective_card_refund_id` is what `refund.*` binds back to the row (docs.stripe.com/api/refunds/create).
 */
export function refundParams(refund: CardRefundRequest): RefundCreateParams {
	return {
		payment_intent: refund.paymentIntent,
		amount: refund.amountMinor,
		metadata: {
			projective_card_refund_id: refund.cardRefundId,
			projective_payment_id: refund.paymentId,
		},
	};
}

/** Create the Refund for a recorded card refund. Idempotent on the row's id. */
export async function createRefund(
	stripe: Stripe,
	refund: CardRefundRequest,
): Promise<{ id: string; status: string | null }> {
	const created = await stripe.refunds.create(refundParams(refund), {
		idempotencyKey: cardRefundIdempotencyKey(refund.cardRefundId),
	});
	return { id: created.id, status: created.status ?? null };
}
// #endregion

/** The Customer a saved PaymentMethod is attached to — `null` when it is attached to none. */
export async function customerOfPaymentMethod(
	stripe: Stripe,
	paymentMethodId: string,
): Promise<string | null> {
	const method = await stripe.paymentMethods.retrieve(paymentMethodId);
	const customer = method.customer;
	return typeof customer === "string" ? customer : customer?.id ?? null;
}

/**
 * Charge a SAVED card for a started payment while its holder is on the page. Confirmed server-side, so
 * nothing is typed again; a bank that wants 3-D Secure leaves the intent in `requires_action`, which the
 * browser answers with Stripe.js — redirects are switched off, so nothing depends on a return URL this
 * server would have to catch. Idempotent on the payment's own id, like every other intent here.
 */
export async function createSavedCardPaymentIntent(
	stripe: Stripe,
	payment: InboundPayment,
	customerId: string,
	paymentMethodId: string,
): Promise<IntentHandle> {
	const intent = await stripe.paymentIntents.create({
		...paymentIntentParams(payment),
		customer: customerId,
		payment_method: paymentMethodId,
		confirm: true,
		automatic_payment_methods: { enabled: true, allow_redirects: "never" },
	}, { idempotencyKey: stripeIdempotencyKey("saved_card_payment", payment.id) });
	return { id: intent.id, clientSecret: intent.client_secret, status: intent.status };
}

/**
 * Re-read a PaymentIntent a payment is already bound to — the replay path, so a retried request gets
 * the SAME intent's client secret back instead of creating a second intent once Stripe's own
 * idempotency window (24 h) has passed.
 */
export async function retrievePaymentIntent(stripe: Stripe, id: string): Promise<IntentHandle> {
	const intent = await stripe.paymentIntents.retrieve(id);
	return { id: intent.id, clientSecret: intent.client_secret, status: intent.status };
}

/** A PaymentIntent Stripe reports as succeeded, with the figures `settle_card_payment` credits. */
export interface SucceededIntent {
	id: string;
	amountReceived: number;
	currency: string;
	livemode: boolean;
}

/** A PaymentIntent as the recovery sweep decides on it: its status, and when Stripe created it. */
export interface SweptIntent extends SucceededIntent {
	status: string;
	/** When Stripe created the intent, in epoch milliseconds. */
	createdMs: number;
}

/** What the recovery sweep does with one payment: settle an intent, cancel one, or leave it. */
export type CardSweepPlan =
	| { kind: "settle"; intent: SweptIntent }
	| { kind: "cancel"; intent: SweptIntent }
	| { kind: "wait" };

/**
 * How long an intent may wait on its payer before the recovery sweep cancels it (audits/finance.md CO15) —
 * the life of a checkout attempt, past which nobody is coming back to it.
 */
export const STALE_INTENT_MS = 24 * 60 * 60 * 1000;

/** The statuses in which an intent still waits on its payer: nothing has been charged or authorised. */
const AWAITING_PAYER: ReadonlySet<string> = new Set([
	"requires_payment_method",
	"requires_confirmation",
	"requires_action",
]);

/** The PaymentIntent fields the sweep reads. */
interface IntentFields {
	id: string;
	status: string;
	/** Unix seconds. */
	created: number;
	amount_received: number;
	currency: string;
	livemode: boolean;
}

function sweptOf(intent: IntentFields): SweptIntent {
	return {
		id: intent.id,
		status: intent.status,
		createdMs: intent.created * 1000,
		amountReceived: intent.amount_received,
		currency: intent.currency.toUpperCase(),
		livemode: intent.livemode,
	};
}

/** Whether an intent still waits on its payer, created more than {@link STALE_INTENT_MS} before `nowMs`. */
function isStale(intent: SweptIntent, nowMs: number): boolean {
	return AWAITING_PAYER.has(intent.status) && nowMs - intent.createdMs > STALE_INTENT_MS;
}

/**
 * The PaymentIntents for one inbound payment — the recovery sweep's read (audits/finance.md N1). A
 * bound payment is read by its intent id; an unbound one (its bind was lost after Stripe
 * charged it) is found by the `projective_payment_id` every intent here carries
 * ({@link paymentIntentParams}). Search is eventually consistent, which the sweep's grace period
 * absorbs. Read-only: it never creates, confirms or cancels anything.
 */
export async function findPaymentIntents(
	stripe: Stripe,
	payment: { paymentId: string; providerRef: string | null },
): Promise<SweptIntent[]> {
	const candidates = payment.providerRef
		? [await stripe.paymentIntents.retrieve(payment.providerRef)]
		: (await stripe.paymentIntents.search({
			query: `metadata['projective_payment_id']:'${payment.paymentId}'`,
			limit: 10,
		})).data;
	return candidates
		.filter((pi) => pi.metadata?.projective_payment_id === payment.paymentId)
		.map(sweptOf);
}

/**
 * The recovery sweep's decision for one payment's intents — pure. A succeeded intent is settled. Else
 * one still waiting on its payer 24 hours after Stripe created it is canceled: an attempt abandoned at
 * the card step, which would otherwise keep its basket lines from a second tab's payment
 * (`attach_checkout_order`'s `payment_in_progress`) until its 30-day lease ran out (audits/finance.md CO15).
 * Anything else — processing, younger, already canceled — waits for the next sweep.
 */
export function planCardSweep(intents: readonly SweptIntent[], nowMs: number): CardSweepPlan {
	const succeeded = intents.find((intent) => intent.status === "succeeded");
	if (succeeded) return { kind: "settle", intent: succeeded };
	const stale = intents.find((intent) => isStale(intent, nowMs));
	return stale ? { kind: "cancel", intent: stale } : { kind: "wait" };
}

/**
 * Cancel an intent the sweep found stale. It is re-read first, so one that moved since — the payer
 * came back, the bank answered — is left alone; and canceled under an idempotency key derived from
 * the intent itself, so two sweeps that both reach it cancel it once. Stripe's
 * `payment_intent.canceled` webhook then marks the payment: this writes nothing to the ledger.
 * Answers with the status the intent was left in.
 */
export async function cancelStaleIntent(
	stripe: Stripe,
	intentId: string,
	nowMs: number,
): Promise<{ canceled: boolean; status: string }> {
	const fresh = await stripe.paymentIntents.retrieve(intentId);
	if (!isStale(sweptOf(fresh), nowMs)) return { canceled: false, status: fresh.status };
	const canceled = await stripe.paymentIntents.cancel(intentId, {
		cancellation_reason: "abandoned",
	}, {
		idempotencyKey: stripeIdempotencyKey("cancel_stale_intent", intentId),
	});
	return { canceled: canceled.status === "canceled", status: canceled.status };
}

/** The intent states nobody has paid from yet, which a newer attempt may cancel. */
const UNPAID_INTENT_STATES: ReadonlySet<string> = new Set([
	"requires_payment_method",
	"requires_confirmation",
	"requires_action",
]);

/**
 * Cancel an intent a newer attempt supersedes — the buyer changed the currency they pay in, or the
 * quote behind it was replaced (Decision #435). Re-read first: an intent the bank is already
 * processing, or that succeeded, is left alone and reported, so nobody is charged twice. Stripe's
 * `payment_intent.canceled` webhook then marks the payment.
 */
export async function cancelSupersededIntent(
	stripe: Stripe,
	intentId: string,
): Promise<{ canceled: boolean; status: string }> {
	const fresh = await stripe.paymentIntents.retrieve(intentId);
	if (!UNPAID_INTENT_STATES.has(fresh.status)) return { canceled: false, status: fresh.status };
	const canceled = await stripe.paymentIntents.cancel(intentId, {
		cancellation_reason: "abandoned",
	}, {
		idempotencyKey: stripeIdempotencyKey("cancel_superseded_intent", intentId),
	});
	return { canceled: canceled.status === "canceled", status: canceled.status };
}
// #endregion

// #region Connect (payout accounts)
type AccountCreateParams = Parameters<Stripe["v2"]["core"]["accounts"]["create"]>[0];
type AccountLinkCreateParams = Parameters<Stripe["v2"]["core"]["accountLinks"]["create"]>[0];

/** The owner a connected account is created for, as `finance.payout_account_for` resolved it. */
export interface ConnectOwner {
	ownerType: PayoutAccount["ownerType"];
	ownerId: string;
	displayName: string;
	/**
	 * The onboarding person's own sign-in address. Stripe REQUIRES a contact email on any v2 account
	 * carrying the recipient configuration (`invalid_fields` without one). Passed to Stripe only —
	 * Projective never stores it in `finance.*`. `null` when the caller has none on file.
	 */
	contactEmail: string | null;
	/** ISO 3166-1 alpha-2. Fixed by Stripe at creation and never changeable afterwards. */
	country: string;
}

/**
 * The v2 account for a marketplace recipient (docs.stripe.com/connect/marketplace/tasks/create):
 * Express dashboard, the recipient configuration requesting `stripe_balance.stripe_transfers`, and
 * `fees_collector`/`losses_collector: 'application'` — the platform prices and owns negative-balance
 * liability, which is also what lets it reverse transfers when a dispute lands. No merchant
 * configuration: the freelancer is paid by transfer, never charges a card, and requesting card
 * payments would only lengthen their onboarding.
 */
export function connectAccountParams(owner: ConnectOwner): AccountCreateParams {
	return {
		...(owner.displayName ? { display_name: owner.displayName.slice(0, 120) } : {}),
		...(owner.contactEmail ? { contact_email: owner.contactEmail } : {}),
		dashboard: "express",
		identity: { country: owner.country.toLowerCase() },
		configuration: {
			recipient: {
				capabilities: { stripe_balance: { stripe_transfers: { requested: true } } },
			},
		},
		defaults: {
			responsibilities: { fees_collector: "application", losses_collector: "application" },
		},
		include: ["configuration.recipient", "requirements"],
		metadata: { projective_owner_type: owner.ownerType, projective_owner_id: owner.ownerId },
	};
}

/** The recipient transfers capability a v2 account reports, or `null` when it reports none yet. */
export function transfersCapabilityOf(account: unknown): TransfersCapabilityStatus | null {
	const status = (account as {
		configuration?: {
			recipient?: {
				capabilities?: { stripe_balance?: { stripe_transfers?: { status?: unknown } } };
			};
		};
	})?.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status;
	return status === "active" || status === "pending" || status === "restricted" ||
			status === "unsupported"
		? status
		: null;
}

/**
 * Create the connected account for an owner. The idempotency key names the owner AND the country: a
 * retry of the same request replays the same account, while a corrected country (after Stripe refused
 * the first one) is a genuinely different request rather than an idempotency conflict.
 */
export async function createConnectAccount(
	stripe: Stripe,
	owner: ConnectOwner,
): Promise<{ id: string; capability: TransfersCapabilityStatus | null }> {
	const account = await stripe.v2.core.accounts.create(connectAccountParams(owner), {
		idempotencyKey: stripeIdempotencyKey(
			"connect_account",
			`${owner.ownerType}:${owner.ownerId}:${owner.country.toLowerCase()}`,
		),
	});
	return { id: account.id, capability: transfersCapabilityOf(account) };
}

/** Where Stripe-hosted onboarding sends the person back to. */
export interface OnboardingUrls {
	/** Hit when the link is expired or reused — must mint a fresh link and redirect to it. */
	refreshUrl: string;
	/** Hit when the person leaves the flow — must re-read the account, never assume completion. */
	returnUrl: string;
}

/**
 * The account-link request. An account that is already payable gets an `account_update` link (to
 * change bank details); anything else resumes `account_onboarding`.
 */
export function onboardingLinkParams(
	accountId: string,
	urls: OnboardingUrls,
	alreadyVerified: boolean,
): AccountLinkCreateParams {
	return alreadyVerified
		? {
			account: accountId,
			use_case: {
				type: "account_update",
				account_update: {
					configurations: ["recipient"],
					refresh_url: urls.refreshUrl,
					return_url: urls.returnUrl,
				},
			},
		}
		: {
			account: accountId,
			use_case: {
				type: "account_onboarding",
				account_onboarding: {
					configurations: ["recipient"],
					refresh_url: urls.refreshUrl,
					return_url: urls.returnUrl,
				},
			},
		};
}

/** Mint a single-use, short-lived Stripe-hosted onboarding link. */
export async function createOnboardingLink(
	stripe: Stripe,
	accountId: string,
	urls: OnboardingUrls,
	alreadyVerified: boolean,
): Promise<{ url: string; expiresAt: string }> {
	const link = await stripe.v2.core.accountLinks.create(
		onboardingLinkParams(accountId, urls, alreadyVerified),
	);
	return { url: link.url, expiresAt: link.expires_at };
}

/** Read a connected account's recipient transfers capability straight from Stripe. */
export async function retrieveTransfersCapability(
	stripe: Stripe,
	accountId: string,
): Promise<TransfersCapabilityStatus | null> {
	const account = await stripe.v2.core.accounts.retrieve(accountId, {
		include: ["configuration.recipient"],
	});
	return transfersCapabilityOf(account);
}
// #endregion

// #region Identity (KYC)
type VerificationSessionCreateParams = Parameters<
	Stripe["identity"]["verificationSessions"]["create"]
>[0];

/**
 * The Level-2 check (PRODUCT_SPEC §Identity): a government ID captured LIVE plus a matching selfie.
 * `client_reference_id` and the metadata are Projective ids only; nothing about the person is sent
 * from here, and nothing Stripe extracts from the document is ever read back (only the decision and,
 * on a failure, its error CODE).
 */
export function identitySessionParams(
	caseId: string,
	userId: string,
	returnUrl: string,
): VerificationSessionCreateParams {
	return {
		type: "document",
		options: { document: { require_live_capture: true, require_matching_selfie: true } },
		client_reference_id: caseId,
		metadata: { projective_case_id: caseId, projective_user_id: userId },
		return_url: returnUrl,
	};
}

/** What the browser needs to run a verification session. */
export interface SessionHandle {
	id: string;
	url: string | null;
	clientSecret: string | null;
	status: string;
}

/** Create the verification session for an open case. Idempotent on the case id. */
export async function createIdentitySession(
	stripe: Stripe,
	caseId: string,
	userId: string,
	returnUrl: string,
): Promise<SessionHandle> {
	const session = await stripe.identity.verificationSessions.create(
		identitySessionParams(caseId, userId, returnUrl),
		{ idempotencyKey: stripeIdempotencyKey("identity_session", caseId) },
	);
	return {
		id: session.id,
		url: session.url,
		clientSecret: session.client_secret,
		status: session.status,
	};
}

/** A decision Stripe has reached on a verification session, in the webhook's own vocabulary. */
export interface IdentityDecision {
	eventType:
		| "identity.verification_session.verified"
		| "identity.verification_session.requires_input"
		| "identity.verification_session.canceled";
	/** Stripe's error CODE on a failed check (never its message or anything it extracted). */
	errorCode: string | null;
	livemode: boolean;
}

/**
 * The decision a retrieved verification session carries, or `null` while there is none to apply.
 *
 * `requires_input` is ALSO the state of a session nobody has submitted yet — the person opened the
 * hosted flow and left. Only a `last_error` makes it a failed check (exactly when Stripe sends the
 * `requires_input` webhook), so a session without one is still waiting on the person, not decided.
 * `processing` is Stripe still checking. Pure, so every state is testable without Stripe.
 */
export function identityDecisionOf(session: unknown): IdentityDecision | null {
	const s = session as {
		status?: unknown;
		last_error?: { code?: unknown } | null;
		livemode?: unknown;
	};
	const livemode = s?.livemode === true;
	switch (s?.status) {
		case "verified":
			return { eventType: "identity.verification_session.verified", errorCode: null, livemode };
		case "canceled":
			return { eventType: "identity.verification_session.canceled", errorCode: null, livemode };
		case "requires_input": {
			const code = s.last_error?.code;
			if (typeof code !== "string" || code.length === 0) return null;
			return {
				eventType: "identity.verification_session.requires_input",
				errorCode: code,
				livemode,
			};
		}
		default:
			return null;
	}
}

/**
 * The event id a PULLED decision is applied under (`finance.apply_identity_event` claims it once).
 * Deterministic per session and outcome, so re-reading the same decision replays instead of applying
 * twice, and shaped to the door's `^evt_[A-Za-z0-9_]{1,250}$` — a real webhook for the same decision
 * still arrives under Stripe's own id and finds the case already decided.
 */
export function identityPullEventId(sessionId: string, decision: IdentityDecision): string {
	const outcome = decision.eventType.slice("identity.verification_session.".length);
	const raw = `pull_${sessionId}_${outcome}${decision.errorCode ? `_${decision.errorCode}` : ""}`;
	return `evt_${raw.replace(/[^A-Za-z0-9_]/g, "_").slice(0, 250)}`;
}

/** Re-read a verification session from Stripe: the decision it carries, if any. */
export async function retrieveIdentityDecision(
	stripe: Stripe,
	sessionId: string,
): Promise<{ status: string; decision: IdentityDecision | null }> {
	const session = await stripe.identity.verificationSessions.retrieve(sessionId);
	return { status: session.status, decision: identityDecisionOf(session) };
}
// #endregion

// #region Transfers (money out, Decision #126)
type TransferCreateParams = Parameters<Stripe["transfers"]["create"]>[0];

/** The withdrawal a transfer carries out, as `finance.begin_payout` recorded it. */
export interface PayoutTransfer {
	payoutId: string;
	amountMinor: number;
	currency: string;
	/** The owner's VERIFIED Connect account (`acct_…`). */
	destination: string;
	walletId: string;
	/** The payout method the owner chose (`finance.payment_methods`), when they named one. */
	destinationMethodId?: string | null;
}

/** The transfer group one withdrawal's transfer carries — an exact key the stale-payout sweep lists by. */
export function payoutTransferGroup(payoutId: string): string {
	return `projective_payout_${payoutId}`;
}

/**
 * The Transfer for one withdrawal: from the platform balance to the owner's connected account, which
 * pays their bank on Stripe's own schedule (Separate Charges & Transfers). The metadata's
 * `projective_payout_id` is what `transfer.created` binds back to the payout; the transfer group lets
 * the sweep find it without scanning (Decision #202).
 */
export function transferParams(payout: PayoutTransfer): TransferCreateParams {
	return {
		amount: toStripeAmount(payout.amountMinor, payout.currency),
		currency: payout.currency.toLowerCase(),
		destination: payout.destination,
		description: "Projective withdrawal",
		transfer_group: payoutTransferGroup(payout.payoutId),
		metadata: {
			projective_payout_id: payout.payoutId,
			projective_wallet_id: payout.walletId,
			...(payout.destinationMethodId
				? { projective_destination_method_id: payout.destinationMethodId }
				: {}),
		},
	};
}

/** Create the Transfer for a withdrawal. Idempotent on the payout id. */
export async function createTransfer(
	stripe: Stripe,
	payout: PayoutTransfer,
): Promise<{ id: string }> {
	const transfer = await stripe.transfers.create(transferParams(payout), {
		idempotencyKey: stripeIdempotencyKey("payout_transfer", payout.payoutId),
	});
	return { id: transfer.id };
}

/** A transfer found for a payout, as the sweep needs it. */
export interface FoundTransfer {
	id: string;
	amount: number;
	currency: string;
	destination: string | null;
}

/** How far back from a payout's start the destination scan looks, and how many transfers it reads. */
const SCAN_SLACK_SECONDS = 3600;
const SCAN_LIMIT = 500;

function foundOf(transfer: Stripe.Transfer): FoundTransfer {
	const destination = transfer.destination;
	return {
		id: transfer.id,
		amount: transfer.amount,
		currency: transfer.currency.toUpperCase(),
		destination: typeof destination === "string" ? destination : destination?.id ?? null,
	};
}

/**
 * Find the transfer Stripe made for a payout, by the metadata Projective stamped on it: first by its
 * transfer group (exact), then — for a transfer created before groups were set — by scanning the
 * destination's transfers from shortly before the payout began. `null` when none exists.
 */
export async function findPayoutTransfer(
	stripe: Stripe,
	payout: { payoutId: string; destination: string; initiatedAt: string },
): Promise<FoundTransfer | null> {
	const ours = (t: Stripe.Transfer) => t.metadata?.projective_payout_id === payout.payoutId;
	const grouped = await stripe.transfers.list({
		transfer_group: payoutTransferGroup(payout.payoutId),
		limit: 10,
	});
	const hit = grouped.data.find(ours);
	if (hit) return foundOf(hit);

	const since = Math.floor(Date.parse(payout.initiatedAt) / 1000) - SCAN_SLACK_SECONDS;
	let read = 0;
	for await (
		const transfer of stripe.transfers.list({
			destination: payout.destination,
			created: { gte: Number.isFinite(since) ? since : 0 },
			limit: 100,
		})
	) {
		if (ours(transfer)) return foundOf(transfer);
		if (++read >= SCAN_LIMIT) break;
	}
	return null;
}

/**
 * What a connected account's bank payout carried: Projective transfers, and earlier failed or
 * cancelled bank payouts it re-pays.
 */
export interface BankPayoutContents {
	transfers: string[];
	priorPayouts: string[];
}

/** The balance-transaction types that return an earlier bank payout's money to be paid again. */
const RETURNED_PAYOUT_TYPES: ReadonlySet<string> = new Set(["payout_failure", "payout_cancel"]);

/**
 * Read a connected account's bank payout back into the transfers it carried, through its balance
 * transactions (`payout` filter, on the connected account): an incoming transfer is a `payment` whose
 * source charge names its `source_transfer`; a `payout_failure` or `payout_cancel` is an earlier bank
 * payout's money coming back to be paid again. Stripe lists balance transactions by payout for
 * AUTOMATIC payouts only.
 */
export async function bankPayoutContents(
	stripe: Stripe,
	account: string,
	payoutId: string,
): Promise<BankPayoutContents> {
	const transfers = new Set<string>();
	const priorPayouts = new Set<string>();
	for await (
		const txn of stripe.balanceTransactions.list(
			{ payout: payoutId, limit: 100, expand: ["data.source"] },
			{ stripeAccount: account },
		)
	) {
		const source = txn.source as unknown;
		const sourceId = typeof source === "string" ? source : (source as { id?: unknown } | null)?.id;
		if (typeof sourceId === "string" && sourceId.startsWith("tr_")) transfers.add(sourceId);
		if (
			RETURNED_PAYOUT_TYPES.has(txn.type) && typeof sourceId === "string" &&
			sourceId.startsWith("po_")
		) {
			priorPayouts.add(sourceId);
		}
		const sourceTransfer = (source as { source_transfer?: unknown } | null)?.source_transfer;
		const transferId = typeof sourceTransfer === "string"
			? sourceTransfer
			: (sourceTransfer as { id?: unknown } | null)?.id;
		if (typeof transferId === "string" && transferId.startsWith("tr_")) transfers.add(transferId);
	}
	return { transfers: [...transfers], priorPayouts: [...priorPayouts] };
}
// #endregion

// #region Customers + saved cards (Decision #126)
type CustomerCreateParams = Parameters<Stripe["customers"]["create"]>[0];
type SetupIntentCreateParams = Parameters<Stripe["setupIntents"]["create"]>[0];

/** The finance owner a Customer is created for, as `finance.card_owner_for` resolved it. */
export interface CardOwner {
	ownerType: string;
	ownerId: string;
	displayName: string;
	/** The caller's own sign-in address, handed to Stripe for receipts. Never stored. */
	contactEmail: string | null;
	/** Who is saving the card — stamped on the SetupIntent so the webhook backstop can credit them. */
	createdBy: string | null;
}

/** The Customer an owner's saved cards attach to. Metadata carries Projective ids only. */
export function customerParams(owner: CardOwner): CustomerCreateParams {
	return {
		...(owner.displayName ? { name: owner.displayName.slice(0, 120) } : {}),
		...(owner.contactEmail ? { email: owner.contactEmail } : {}),
		metadata: { projective_owner_type: owner.ownerType, projective_owner_id: owner.ownerId },
	};
}

/** Create an owner's Customer. Idempotent on the owner, so two racing requests share one Customer. */
export async function createCustomer(stripe: Stripe, owner: CardOwner): Promise<{ id: string }> {
	const customer = await stripe.customers.create(customerParams(owner), {
		idempotencyKey: stripeIdempotencyKey("customer", `${owner.ownerType}:${owner.ownerId}`),
	});
	return { id: customer.id };
}

/**
 * A SetupIntent that saves a card for later, OFF-SESSION use (a recurring deposit charges it with
 * nobody at the keyboard, so the bank's mandate has to be collected now).
 *
 * It is created only when the person presses Save, AFTER the browser's card form has collected the
 * card — Stripe's deferred-intent flow — and Stripe requires the intent to match the Elements options
 * that form was mounted with. The form is card-only (`allowedPaymentMethodTypes`), so the intent names
 * the same list as `allowed_payment_method_types`, read from the one shared constant. That parameter
 * is mutually exclusive with `automatic_payment_methods` (and with `payment_method_types`, which the
 * API is retiring), so neither is sent. `usage: 'off_session'` is also SetupIntent's default; it is
 * stated because the recurring deposit depends on it.
 */
export function setupIntentParams(customerId: string, owner: CardOwner): SetupIntentCreateParams {
	return {
		customer: customerId,
		usage: "off_session",
		allowed_payment_method_types: [...CARD_SETUP_PAYMENT_METHOD_TYPES],
		metadata: {
			projective_owner_type: owner.ownerType,
			projective_owner_id: owner.ownerId,
			...(owner.createdBy ? { projective_created_by: owner.createdBy } : {}),
		},
	};
}

/** Create a SetupIntent. Each call is a new attempt, so it carries no idempotency key of its own. */
export async function createSetupIntent(
	stripe: Stripe,
	customerId: string,
	owner: CardOwner,
): Promise<{ id: string; clientSecret: string | null }> {
	const intent = await stripe.setupIntents.create(setupIntentParams(customerId, owner));
	return { id: intent.id, clientSecret: intent.client_secret };
}

/** What a confirmed SetupIntent saved — the display facts Stripe returns, and whose it is. */
export interface ConfirmedCard {
	setupIntentId: string;
	status: string;
	customerId: string | null;
	paymentMethodId: string | null;
	brand: string | null;
	last4: string | null;
	expMonth: number | null;
	expYear: number | null;
	ownerType: string | null;
	ownerId: string | null;
	createdBy: string | null;
}

/** Read a Stripe SetupIntent object (expanded or webhook-delivered) into {@link ConfirmedCard}. */
export function confirmedCardOf(intent: unknown): ConfirmedCard {
	const i = intent as {
		id: string;
		status: string;
		customer?: unknown;
		payment_method?: unknown;
		metadata?: Record<string, string> | null;
	};
	const pm = i.payment_method && typeof i.payment_method === "object"
		? i.payment_method as {
			id?: string;
			card?: { brand?: string; last4?: string; exp_month?: number; exp_year?: number };
		}
		: null;
	const idOf = (ref: unknown): string | null =>
		typeof ref === "string"
			? ref
			: ref && typeof ref === "object" && typeof (ref as { id?: unknown }).id === "string"
			? (ref as { id: string }).id
			: null;
	return {
		setupIntentId: i.id,
		status: i.status,
		customerId: idOf(i.customer),
		paymentMethodId: idOf(i.payment_method),
		brand: pm?.card?.brand ?? null,
		last4: pm?.card?.last4 ?? null,
		expMonth: typeof pm?.card?.exp_month === "number" ? pm.card.exp_month : null,
		expYear: typeof pm?.card?.exp_year === "number" ? pm.card.exp_year : null,
		ownerType: i.metadata?.projective_owner_type ?? null,
		ownerId: i.metadata?.projective_owner_id ?? null,
		createdBy: i.metadata?.projective_created_by ?? null,
	};
}

/** Re-read a SetupIntent with its payment method expanded — the fact the browser's word is checked against. */
export async function retrieveConfirmedCard(
	stripe: Stripe,
	setupIntentId: string,
): Promise<ConfirmedCard> {
	const intent = await stripe.setupIntents.retrieve(setupIntentId, { expand: ["payment_method"] });
	return confirmedCardOf(intent);
}

/**
 * Charge a saved card OFF-SESSION for one scheduled deposit: confirmed at creation with the saved
 * payment method, on the platform account, settled like any top-up by `payment_intent.succeeded`.
 * Idempotent on the scheduled payment's id, so a scheduler that runs twice creates one charge.
 */
export async function createOffSessionPaymentIntent(
	stripe: Stripe,
	payment: InboundPayment,
	customerId: string,
	paymentMethodId: string,
): Promise<IntentHandle> {
	const intent = await stripe.paymentIntents.create({
		...paymentIntentParams(payment),
		customer: customerId,
		payment_method: paymentMethodId,
		off_session: true,
		confirm: true,
		description: "Projective recurring deposit",
	}, { idempotencyKey: stripeIdempotencyKey("scheduled_deposit", payment.id) });
	return { id: intent.id, clientSecret: intent.client_secret, status: intent.status };
}
// #endregion

// #region Reconciliation reads (FBP MR5, Decision #460; READ-ONLY)
/** An amount in one currency, in that currency's minor units, the currency upper-cased. */
export interface BalanceAmount {
	currency: string;
	minor: number;
}

/** What `balance.retrieve` says a balance holds (the payments balance), per currency. */
export interface StripeBalanceRead {
	livemode: boolean;
	available: BalanceAmount[];
	pending: BalanceAmount[];
}

/**
 * A balance transaction's source, reduced to what the matcher needs: its id and object kind, its own
 * amount and currency (a charge's, a refund's, a dispute's, a transfer's), and the ids it names (the
 * PaymentIntent of a charge, refund or dispute; the charge of a refund or dispute; the transfer of a
 * reversal).
 */
export interface StripeSourceRead {
	id: string;
	object: string;
	amountMinor: number | null;
	currency: string | null;
	paymentIntent: string | null;
	charge: string | null;
	transfer: string | null;
}

/** One balance transaction (`txn_…`), in minor units of its own `currency`. */
export interface BalanceTxnRead {
	id: string;
	type: string;
	reportingCategory: string | null;
	/** `payments` for the payments balance; NULL when Stripe does not say (treated as payments). */
	balanceType: string | null;
	amountMinor: number;
	feeMinor: number;
	netMinor: number;
	currency: string;
	/** Source amount × rate = this amount, both in their smallest units; NULL when nothing converted. */
	exchangeRate: number | null;
	/** Unix seconds. */
	created: number;
	source: StripeSourceRead | null;
}

/** Whether a Stripe object the ledger names exists, and the balance transaction it moved, if any. */
export interface StripeCounterpart {
	found: boolean;
	balanceTransactionId: string | null;
}

/**
 * The reconciliation's view of Stripe: READ-ONLY by construction. It has no method that creates,
 * updates or deletes anything, so the external check can never move money or change an account.
 * {@link stripeReadPort} is the SDK adapter; tests and the smoke use a fixture adapter.
 */
export interface StripeReadPort {
	/** `balance.retrieve`, on the platform or (with `account`) on a connected account. */
	balance(account?: string): Promise<StripeBalanceRead>;
	/** `balanceTransactions.list` over `[createdGte, createdLt)` (Unix seconds), every page, sources expanded. */
	balanceTransactions(
		range: { createdGte: number; createdLt?: number },
	): AsyncIterable<BalanceTxnRead>;
	/** Retrieve the object a ledger fact names (`pi_`, `re_`, `du_`, `tr_`) and the balance transaction it moved. */
	counterpart(objectId: string): Promise<StripeCounterpart>;
	/** A connected account's own bank payouts still pending or in transit, per currency. */
	payoutsInTransit(account: string): Promise<BalanceAmount[]>;
}

type Raw = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const idOf = (v: unknown): string | null =>
	typeof v === "string" ? v : v && typeof v === "object" ? str((v as Raw).id) : null;
const upper = (v: unknown): string | null => (typeof v === "string" ? v.toUpperCase() : null);

/** `balance.retrieve`'s answer, reduced (pure; pinned by `stripe-reconcile.test.ts`). */
export function balanceReadOf(raw: unknown): StripeBalanceRead {
	const b = (raw ?? {}) as Raw;
	const amounts = (rows: unknown): BalanceAmount[] =>
		(Array.isArray(rows) ? rows : []).map((r) => {
			const row = r as Raw;
			const currency = upper(row.currency) ?? "";
			return { currency, minor: fromStripeAmount(Number(row.amount ?? 0), currency) };
		});
	return {
		livemode: b.livemode === true,
		available: amounts(b.available),
		pending: amounts(b.pending),
	};
}

/** A balance transaction with its source expanded, reduced (pure; pinned by `stripe-reconcile.test.ts`). */
export function balanceTxnOf(raw: unknown): BalanceTxnRead {
	const t = (raw ?? {}) as Raw;
	const currency = upper(t.currency) ?? "";
	const s = t.source && typeof t.source === "object" ? (t.source as Raw) : null;
	const sourceCurrency = s ? upper(s.currency) : null;
	const source: StripeSourceRead | null = s
		? {
			id: str(s.id) ?? "",
			object: str(s.object) ?? "",
			amountMinor: typeof s.amount === "number" && sourceCurrency
				? fromStripeAmount(s.amount, sourceCurrency)
				: null,
			currency: sourceCurrency,
			paymentIntent: idOf(s.payment_intent),
			charge: idOf(s.charge),
			transfer: idOf(s.transfer),
		}
		: typeof t.source === "string"
		? {
			id: t.source,
			object: "",
			amountMinor: null,
			currency: null,
			paymentIntent: null,
			charge: null,
			transfer: null,
		}
		: null;
	return {
		id: str(t.id) ?? "",
		type: str(t.type) ?? "",
		reportingCategory: str(t.reporting_category),
		balanceType: str(t.balance_type),
		amountMinor: fromStripeAmount(Number(t.amount ?? 0), currency),
		feeMinor: fromStripeAmount(Number(t.fee ?? 0), currency),
		netMinor: fromStripeAmount(Number(t.net ?? 0), currency),
		currency,
		exchangeRate: typeof t.exchange_rate === "number" ? t.exchange_rate : null,
		created: Number(t.created ?? 0),
		source,
	};
}

/** A Stripe "no such object" (404) is an answer here, not a failure. */
function isMissing(error: unknown): boolean {
	const e = (error ?? {}) as { statusCode?: unknown; code?: unknown };
	return e.statusCode === 404 || e.code === "resource_missing";
}

/**
 * The SDK adapter of {@link StripeReadPort}: only `retrieve` and `list` calls, on the platform or with
 * the `Stripe-Account` header for a connected account. The SDK's auto-pagination walks every page.
 */
export function stripeReadPort(stripe: Stripe): StripeReadPort {
	return {
		async balance(account) {
			const raw = await stripe.balance.retrieve(
				undefined,
				account ? { stripeAccount: account } : undefined,
			);
			return balanceReadOf(raw);
		},
		async *balanceTransactions(range) {
			const created: { gte: number; lt?: number } = { gte: range.createdGte };
			if (range.createdLt !== undefined) created.lt = range.createdLt;
			for await (
				const txn of stripe.balanceTransactions.list({
					created,
					limit: 100,
					expand: ["data.source"],
				})
			) {
				yield balanceTxnOf(txn);
			}
		},
		async counterpart(objectId) {
			try {
				if (objectId.startsWith("pi_")) {
					const pi = await stripe.paymentIntents.retrieve(objectId, { expand: ["latest_charge"] });
					const charge = pi.latest_charge as unknown;
					const txn = charge && typeof charge === "object"
						? idOf((charge as Raw).balance_transaction)
						: null;
					return { found: txn !== null, balanceTransactionId: txn };
				}
				if (objectId.startsWith("re_")) {
					const refund = await stripe.refunds.retrieve(objectId);
					const txn = idOf(refund.balance_transaction);
					return { found: txn !== null, balanceTransactionId: txn };
				}
				if (objectId.startsWith("du_")) {
					const dispute = await stripe.disputes.retrieve(objectId);
					const txn = idOf(dispute.balance_transactions?.[0]);
					return { found: txn !== null, balanceTransactionId: txn };
				}
				if (objectId.startsWith("tr_")) {
					const transfer = await stripe.transfers.retrieve(objectId);
					const txn = idOf(transfer.balance_transaction);
					return { found: txn !== null, balanceTransactionId: txn };
				}
				return { found: false, balanceTransactionId: null };
			} catch (error) {
				if (isMissing(error)) return { found: false, balanceTransactionId: null };
				throw error;
			}
		},
		async payoutsInTransit(account) {
			// The list filters by pending, paid, failed or canceled only, so the last 30 days are read and
			// each payout's own status decides (a bank payout settles in days, never weeks).
			const out = new Map<string, number>();
			const since = Math.floor(Date.now() / 1000) - 30 * 24 * 60 * 60;
			for await (
				const p of stripe.payouts.list({ created: { gte: since }, limit: 100 }, {
					stripeAccount: account,
				})
			) {
				if (p.status !== "pending" && p.status !== "in_transit") continue;
				const currency = p.currency.toUpperCase();
				out.set(currency, (out.get(currency) ?? 0) + fromStripeAmount(p.amount, currency));
			}
			return [...out].map(([currency, minor]) => ({ currency, minor }));
		},
	};
}
// #endregion
