import {
	type BankPayoutStatus,
	type HandledStripeEvent,
	payoutAccountStatusFor,
	PLAN_CHECKOUT_METADATA,
} from "@projective/types/finance";
import { getStripe, type Stripe } from "../../core/stripe.ts";
import {
	applyIdentityEvent,
	type EventOutcome,
	recordBankPayout,
	recordCardPaymentFailure,
	recordChargeRefunded,
	recordDisputeClosed,
	recordDisputeOpened,
	recordDisputeUpdated,
	recordRefundEvent,
	recordSavedCard,
	recordTransferCreated,
	recordTransferReversed,
	settleCardPayment,
	syncPayoutAccount,
} from "./live-payments.ts";
import {
	bankPayoutContents,
	type ConfirmedCard,
	confirmedCardOf,
	retrieveTransfersCapability,
} from "./stripe-rails.ts";
import { applySubscriptionPlan } from "./subscription-events.ts";

/**
 * stripe-webhook — what a VERIFIED Stripe event means for the ledger, as a pure plan, and the one
 * function that carries a plan out through the processor doors.
 *
 * Splitting the two is the point: {@link planStripeEvent} is a total, side-effect-free reading of an
 * event object (testable with a literal), and {@link applyStripePlan} is nothing but a dispatch onto
 * `finance.*` definer functions that do the real work — atomically, and idempotently on the event id.
 * Nothing here decides whether money moves; the database does, from the facts this module extracts.
 *
 * Only facts are read off an event: ids, amounts, currencies, statuses and error CODES. A payment's
 * card details, a dispute's evidence and — above all — anything Stripe Identity extracted from a
 * document are never read, so they can never be stored (no PII in domain tables).
 */

// #region The plan
/** What one verified event asks the ledger to do. */
export type StripePlan =
	| {
		kind: "payment_succeeded";
		paymentIntent: string;
		/** `metadata.projective_payment_id` — binds the intent when the browser's bind was lost (N1). */
		paymentId: string;
		amountReceived: number;
		currency: string;
	}
	| {
		kind: "payment_failed";
		paymentIntent: string;
		status: "failed" | "canceled";
		reason: string | null;
	}
	| {
		kind: "identity";
		eventType: Extract<HandledStripeEvent, `identity.${string}`>;
		session: string;
		errorCode: string | null;
	}
	| {
		kind: "transfer_created";
		transfer: string;
		destination: string | null;
		amount: number;
		currency: string;
		payoutId: string | null;
	}
	| {
		kind: "transfer_reversed";
		transfer: string;
		destination: string | null;
		amount: number;
		/** The transfer's CUMULATIVE reversed amount at the time of the event. */
		amountReversed: number;
		currency: string;
		payoutId: string | null;
	}
	| {
		kind: "bank_payout";
		eventType: "payout.paid" | "payout.failed" | "payout.canceled";
		/** The connected account the payout ran on (`event.account`). */
		account: string;
		payout: string;
		status: BankPayoutStatus;
		failureCode: string | null;
	}
	| ({ kind: "dispute_created" } & DisputeFacts)
	| ({
		kind: "dispute_updated";
		eventType: Extract<
			HandledStripeEvent,
			| "charge.dispute.updated"
			| "charge.dispute.funds_withdrawn"
			| "charge.dispute.funds_reinstated"
		>;
		/** Stripe's dispute status (`needs_response`, `under_review`, `won`, …) as the event reports it. */
		status: string;
	} & DisputeFacts)
	| {
		kind: "dispute_closed";
		dispute: string;
		status: string;
		/** The dispute's own facts, so a close that beats `.created` can still record the case. */
		paymentIntent: string | null;
		amount: number | null;
		currency: string | null;
		reason: string | null;
	}
	| {
		kind: "charge_refunded";
		charge: string;
		paymentIntent: string;
		/** The charge's CUMULATIVE refunded amount at the time of the event. */
		amountRefunded: number;
		currency: string;
		/** The newest refund (`re_…`) when Stripe included the list; `null` otherwise. */
		refund: string | null;
	}
	| {
		kind: "refund_event";
		eventType: Extract<HandledStripeEvent, `refund.${string}`>;
		refund: string;
		paymentIntent: string;
		amount: number;
		currency: string;
		/** Stripe's refund status: `pending` · `requires_action` · `succeeded` · `failed` · `canceled`. */
		status: string;
		failureReason: string | null;
		/** `metadata.projective_card_refund_id` — the row an operator started (FBP MR3); `null` otherwise. */
		cardRefundId: string | null;
	}
	| { kind: "account_updated"; account: string }
	| { kind: "card_saved"; card: ConfirmedCard }
	| {
		/** A plan's Billing Checkout finished (SBP S4): the subscription it made is re-read, never trusted. */
		kind: "subscription_checkout";
		session: string;
		subscription: string;
	}
	| {
		kind: "subscription_changed";
		eventType: Extract<HandledStripeEvent, `customer.subscription.${string}`>;
		subscription: string;
	}
	| {
		kind: "subscription_invoice";
		eventType: Extract<HandledStripeEvent, `invoice.${string}`>;
		invoice: string;
		subscription: string;
	}
	| { kind: "ignore"; reason: string };

/** What every dispute event carries about its dispute: enough to record the case whichever comes first. */
export interface DisputeFacts {
	dispute: string;
	paymentIntent: string | null;
	amount: number;
	currency: string;
	reason: string | null;
}

/** A connected account's bank payout events, and the outcome each records. */
const BANK_PAYOUT_STATUS: Readonly<
	Record<"payout.paid" | "payout.failed" | "payout.canceled", BankPayoutStatus>
> = {
	"payout.paid": "paid",
	"payout.failed": "failed",
	"payout.canceled": "canceled",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An expandable Stripe reference (`"pi_…"` or the expanded object) as its id. */
function idOf(ref: unknown): string | null {
	if (typeof ref === "string") return ref;
	if (ref && typeof ref === "object" && typeof (ref as { id?: unknown }).id === "string") {
		return (ref as { id: string }).id;
	}
	return null;
}

function text(value: unknown, max = 200): string | null {
	return typeof value === "string" && value.trim().length > 0 ? value.trim().slice(0, max) : null;
}

/** A dispute object's facts, or `null` when it lacks its id, amount or currency. */
function disputeFactsOf(dispute: Stripe.Dispute | null | undefined): DisputeFacts | null {
	if (!dispute?.id || !Number.isInteger(dispute.amount) || typeof dispute.currency !== "string") {
		return null;
	}
	return {
		dispute: dispute.id,
		paymentIntent: idOf(dispute.payment_intent),
		amount: dispute.amount,
		currency: dispute.currency.toUpperCase(),
		reason: text(dispute.reason, 120),
	};
}

/**
 * Whether Stripe metadata names a plan Projective sold: every Billing Checkout this platform starts
 * stamps the subject on the session and its subscription (`PLAN_CHECKOUT_METADATA`, SBP S4). Anything
 * else on the account (a subscription made by hand in the Dashboard) is acknowledged and ignored.
 */
function isPlanCheckout(metadata: Stripe.Metadata | null | undefined): boolean {
	const subjectType = text(metadata?.[PLAN_CHECKOUT_METADATA.subjectType], 20);
	const subjectId = text(metadata?.[PLAN_CHECKOUT_METADATA.subjectId], 64);
	return subjectType !== null && subjectId !== null && UUID_RE.test(subjectId);
}

/**
 * Read a verified event into a plan. Total: an event whose object lacks the facts its type promises is
 * planned as `ignore` with the reason, never as a half-filled action.
 */
export function planStripeEvent(event: Stripe.Event): StripePlan {
	switch (event.type) {
		case "payment_intent.succeeded": {
			const intent = event.data.object;
			if (!intent.id || !Number.isInteger(intent.amount_received) || !intent.currency) {
				return { kind: "ignore", reason: "the PaymentIntent is missing its amount or currency" };
			}
			// Every intent Projective creates names its payment (stripe-rails `paymentIntentParams`); one
			// that does not was charged by something else on the account, and retrying it cannot credit it.
			const paymentId = text(intent.metadata?.projective_payment_id, 64);
			if (!paymentId || !UUID_RE.test(paymentId)) {
				return { kind: "ignore", reason: "the PaymentIntent is not one Projective created" };
			}
			return {
				kind: "payment_succeeded",
				paymentIntent: intent.id,
				paymentId,
				amountReceived: intent.amount_received,
				currency: intent.currency.toUpperCase(),
			};
		}
		case "payment_intent.payment_failed": {
			const intent = event.data.object;
			const error = intent.last_payment_error;
			return {
				kind: "payment_failed",
				paymentIntent: intent.id,
				status: "failed",
				// The decline CODE, not the processor's prose: codes are stable and carry nothing personal.
				reason: text(error?.decline_code) ?? text(error?.code),
			};
		}
		case "payment_intent.canceled": {
			const intent = event.data.object;
			return {
				kind: "payment_failed",
				paymentIntent: intent.id,
				status: "canceled",
				reason: text(intent.cancellation_reason),
			};
		}
		case "identity.verification_session.verified":
		case "identity.verification_session.requires_input":
		case "identity.verification_session.canceled": {
			const session = event.data.object;
			return {
				kind: "identity",
				eventType: event.type,
				session: session.id,
				errorCode: text(session.last_error?.code, 80),
			};
		}
		case "transfer.created": {
			const transfer = event.data.object;
			const payoutId = text(transfer.metadata?.projective_payout_id, 64);
			return {
				kind: "transfer_created",
				transfer: transfer.id,
				destination: idOf(transfer.destination),
				amount: transfer.amount,
				currency: transfer.currency.toUpperCase(),
				payoutId: payoutId && UUID_RE.test(payoutId) ? payoutId : null,
			};
		}
		case "transfer.reversed": {
			const transfer = event.data.object;
			if (
				!transfer.id || !Number.isInteger(transfer.amount) ||
				!Number.isInteger(transfer.amount_reversed) ||
				!transfer.currency
			) {
				return {
					kind: "ignore",
					reason: "the reversed transfer is missing its amounts or currency",
				};
			}
			const payoutId = text(transfer.metadata?.projective_payout_id, 64);
			return {
				kind: "transfer_reversed",
				transfer: transfer.id,
				destination: idOf(transfer.destination),
				amount: transfer.amount,
				amountReversed: transfer.amount_reversed,
				currency: transfer.currency.toUpperCase(),
				payoutId: payoutId && UUID_RE.test(payoutId) ? payoutId : null,
			};
		}
		case "payout.paid":
		case "payout.failed":
		case "payout.canceled": {
			// A payout without `event.account` is the PLATFORM's own payout to its bank, not a withdrawal.
			const account = text(event.account, 255);
			if (!account || !account.startsWith("acct_")) {
				return { kind: "ignore", reason: "a platform payout, not a connected account's" };
			}
			const payout = event.data.object;
			if (!payout?.id) return { kind: "ignore", reason: "the payout event carries no payout id" };
			return {
				kind: "bank_payout",
				eventType: event.type,
				account,
				payout: payout.id,
				status: BANK_PAYOUT_STATUS[event.type],
				failureCode: event.type === "payout.failed" ? text(payout.failure_code, 80) : null,
			};
		}
		case "charge.dispute.created": {
			const facts = disputeFactsOf(event.data.object);
			return facts
				? { kind: "dispute_created", ...facts }
				: { kind: "ignore", reason: "the dispute is missing its id, amount or currency" };
		}
		case "charge.dispute.updated":
		case "charge.dispute.funds_withdrawn":
		case "charge.dispute.funds_reinstated": {
			const facts = disputeFactsOf(event.data.object);
			if (!facts) {
				return { kind: "ignore", reason: "the dispute is missing its id, amount or currency" };
			}
			return {
				kind: "dispute_updated",
				eventType: event.type,
				status: String(event.data.object.status),
				...facts,
			};
		}
		case "charge.dispute.closed": {
			const dispute = event.data.object;
			if (!dispute?.id) {
				return { kind: "ignore", reason: "the dispute event carries no dispute id" };
			}
			const facts = disputeFactsOf(dispute);
			return {
				kind: "dispute_closed",
				dispute: dispute.id,
				status: String(dispute.status),
				paymentIntent: idOf(dispute.payment_intent),
				amount: facts?.amount ?? null,
				currency: facts?.currency ?? null,
				reason: text(dispute.reason, 120),
			};
		}
		case "charge.refunded": {
			const charge = event.data.object;
			const paymentIntent = idOf(charge.payment_intent);
			// Every charge Projective makes comes from a PaymentIntent it created; one without is not ours.
			if (!paymentIntent) {
				return { kind: "ignore", reason: "the refunded charge has no PaymentIntent" };
			}
			if (!charge.id || !Number.isInteger(charge.amount_refunded) || !charge.currency) {
				return { kind: "ignore", reason: "the refunded charge is missing its amount or currency" };
			}
			return {
				kind: "charge_refunded",
				charge: charge.id,
				paymentIntent,
				amountRefunded: charge.amount_refunded,
				currency: charge.currency.toUpperCase(),
				refund: text(charge.refunds?.data?.[0]?.id, 255),
			};
		}
		case "refund.created":
		case "refund.updated":
		case "refund.failed": {
			const refund = event.data.object;
			const paymentIntent = idOf(refund.payment_intent);
			if (!refund.id || !paymentIntent) {
				return { kind: "ignore", reason: "the refund names no PaymentIntent" };
			}
			if (!Number.isInteger(refund.amount) || !refund.currency || !refund.status) {
				return { kind: "ignore", reason: "the refund is missing its amount, currency or status" };
			}
			const cardRefundId = text(refund.metadata?.projective_card_refund_id, 64);
			return {
				kind: "refund_event",
				eventType: event.type,
				refund: refund.id,
				paymentIntent,
				amount: refund.amount,
				currency: refund.currency.toUpperCase(),
				status: refund.status,
				failureReason: text(refund.failure_reason, 120),
				cardRefundId: cardRefundId && UUID_RE.test(cardRefundId) ? cardRefundId : null,
			};
		}
		case "account.updated": {
			// Only the id is taken from the event: the account's state is re-read from Stripe before
			// anything is applied, so an out-of-order or replayed delivery can never regress a status.
			const account = event.data.object;
			return account?.id
				? { kind: "account_updated", account: account.id }
				: { kind: "ignore", reason: "the account event carries no account id" };
		}
		case "setup_intent.succeeded": {
			const card = confirmedCardOf(event.data.object);
			if (!card.paymentMethodId || !card.ownerType || !card.ownerId) {
				return { kind: "ignore", reason: "the SetupIntent is not one Projective started" };
			}
			return { kind: "card_saved", card };
		}
		// SBP S4: only ids are taken from a subscription event. The door's facts come from the objects
		// re-read from Stripe (subscription-events.ts), so a replayed or out-of-order delivery applies the
		// subscription as it is now, and nothing a browser could touch is trusted.
		case "checkout.session.completed": {
			const session = event.data.object;
			if (session.mode !== "subscription") {
				return { kind: "ignore", reason: "the Checkout Session is not a plan purchase" };
			}
			const subscription = idOf(session.subscription);
			if (!session.id || !subscription || !isPlanCheckout(session.metadata)) {
				return { kind: "ignore", reason: "the Checkout Session is not a plan Projective started" };
			}
			return { kind: "subscription_checkout", session: session.id, subscription };
		}
		case "customer.subscription.created":
		case "customer.subscription.updated":
		case "customer.subscription.deleted": {
			const subscription = event.data.object;
			if (!subscription.id || !isPlanCheckout(subscription.metadata)) {
				return { kind: "ignore", reason: "the subscription is not a plan Projective sold" };
			}
			return { kind: "subscription_changed", eventType: event.type, subscription: subscription.id };
		}
		case "invoice.paid":
		case "invoice.payment_failed": {
			const invoice = event.data.object;
			const details = invoice.parent?.subscription_details ?? null;
			const subscription = idOf(details?.subscription);
			if (!invoice.id || !subscription) {
				return { kind: "ignore", reason: "the invoice is not a subscription's" };
			}
			if (!isPlanCheckout(details?.metadata)) {
				return {
					kind: "ignore",
					reason: "the invoice's subscription is not a plan Projective sold",
				};
			}
			return {
				kind: "subscription_invoice",
				eventType: event.type,
				invoice: invoice.id,
				subscription,
			};
		}
		default:
			return { kind: "ignore", reason: `event type ${event.type} is not handled` };
	}
}
// #endregion

// #region Carrying a plan out
/** The marker `settle_card_payment` puts on a settlement it handed to a human instead of crediting. */
export const SETTLEMENT_MISMATCH = "settlement_mismatch";

/**
 * The marker `settle_card_payment` puts on a card captured for a business that was archived by the
 * time it settled: an archived business takes no money in (Decision #248 (k)), so nothing is credited
 * and a human refunds it, or settles it by hand once the business is restored.
 */
export const BUSINESS_ARCHIVED = "business_archived";

/** Every reconciliation marker the database acknowledges a settlement under without a ledger row. */
const HELD_FOR_RECONCILIATION: ReadonlySet<unknown> = new Set([
	SETTLEMENT_MISMATCH,
	BUSINESS_ARCHIVED,
]);

/**
 * A settlement is acknowledged only once its ledger row exists (Decision #200): `settle_card_payment`
 * reports the `transaction_id` on every outcome it completes, and releases its event claim on the
 * ones it cannot credit YET. Anything without one throws, so the webhook answers 5xx and Stripe
 * redelivers the event instead of it being dropped.
 *
 * The acknowledged outcomes without a ledger row are the settlements the database handed to a human
 * (first delivery `unmatched`, redeliveries `replayed`): one whose amount / currency can NEVER match
 * its payment (`reconciliation: "settlement_mismatch"`) — every redelivery carries the same figures,
 * so retrying for Stripe's three-day window changes nothing — and one for a business that is archived
 * (`"business_archived"`), which a retry could only credit into a wallet nothing can spend from. The
 * database kept its event claim and wrote one ops row; the webhook answers 2xx.
 */
export function requireLedgerRow(outcome: EventOutcome): EventOutcome {
	const tx = outcome.raw.transaction_id;
	const acknowledged = outcome.outcome === "applied" || outcome.outcome === "replayed";
	if (acknowledged && typeof tx === "string" && tx.length > 0) return outcome;
	if (
		(outcome.outcome === "unmatched" || outcome.outcome === "replayed") &&
		HELD_FOR_RECONCILIATION.has(outcome.raw.reconciliation)
	) {
		console.warn(
			"[payments:webhook] settlement held for reconciliation:",
			outcome.detail ??
				(outcome.raw.reconciliation === BUSINESS_ARCHIVED
					? "the business is archived"
					: "amount or currency mismatch"),
		);
		return outcome;
	}
	const detail = outcome.detail ?? "no detail";
	throw new Error(`no ledger row yet (${outcome.outcome}: ${detail}); Stripe will retry`);
}

/**
 * A door that gave its event claim back (`retry` — a refund of a payment that has not settled yet)
 * did not process the event, so it is not acknowledged: this throws, the webhook answers 5xx, and
 * Stripe redelivers the event once the settlement it depends on has landed. Any other outcome passes.
 */
export function requireClaimKept(outcome: EventOutcome): EventOutcome {
	if (outcome.raw.retry !== true) return outcome;
	throw new Error(
		`not processed yet (${outcome.detail ?? "the door released its claim"}); Stripe will retry`,
	);
}

/**
 * Apply a plan through its processor door. Throws when the database could not be reached or refused
 * the call — the webhook must then answer 5xx so Stripe redelivers the event, which the door's event
 * claim makes safe.
 */
export function applyStripePlan(
	eventId: string,
	plan: Exclude<StripePlan, { kind: "ignore" }>,
	livemode: boolean,
): Promise<EventOutcome> {
	switch (plan.kind) {
		case "payment_succeeded":
			return settleCardPayment({
				eventId,
				paymentIntent: plan.paymentIntent,
				paymentId: plan.paymentId,
				amountReceived: plan.amountReceived,
				currency: plan.currency,
				livemode,
			}).then(requireLedgerRow);
		case "payment_failed":
			return recordCardPaymentFailure({
				eventId,
				paymentIntent: plan.paymentIntent,
				status: plan.status,
				reason: plan.reason,
				livemode,
			});
		case "identity":
			return applyIdentityEvent({
				eventId,
				eventType: plan.eventType,
				session: plan.session,
				errorCode: plan.errorCode,
				livemode,
			});
		case "transfer_created":
			return recordTransferCreated({
				eventId,
				transfer: plan.transfer,
				destination: plan.destination,
				amount: plan.amount,
				currency: plan.currency,
				payoutId: plan.payoutId,
				livemode,
			});
		case "transfer_reversed":
			return recordTransferReversed({
				eventId,
				transfer: plan.transfer,
				destination: plan.destination,
				amount: plan.amount,
				amountReversed: plan.amountReversed,
				currency: plan.currency,
				payoutId: plan.payoutId,
				livemode,
			});
		case "bank_payout":
			return applyBankPayout(eventId, plan, livemode);
		case "dispute_created":
			return recordDisputeOpened({
				eventId,
				dispute: plan.dispute,
				paymentIntent: plan.paymentIntent,
				amount: plan.amount,
				currency: plan.currency,
				reason: plan.reason,
				livemode,
			});
		case "dispute_updated":
			return recordDisputeUpdated({
				eventId,
				eventType: plan.eventType,
				dispute: plan.dispute,
				paymentIntent: plan.paymentIntent,
				amount: plan.amount,
				currency: plan.currency,
				reason: plan.reason,
				status: plan.status,
				livemode,
			});
		case "dispute_closed":
			return recordDisputeClosed({
				eventId,
				dispute: plan.dispute,
				status: plan.status,
				paymentIntent: plan.paymentIntent,
				amount: plan.amount,
				currency: plan.currency,
				reason: plan.reason,
				livemode,
			});
		case "charge_refunded":
			return recordChargeRefunded({
				eventId,
				paymentIntent: plan.paymentIntent,
				amountRefunded: plan.amountRefunded,
				currency: plan.currency,
				refund: plan.refund,
				livemode,
			}).then(requireClaimKept);
		case "refund_event":
			return recordRefundEvent({
				eventId,
				eventType: plan.eventType,
				refund: plan.refund,
				paymentIntent: plan.paymentIntent,
				amount: plan.amount,
				currency: plan.currency,
				status: plan.status,
				failureReason: plan.failureReason,
				cardRefundId: plan.cardRefundId,
				livemode,
			});
		case "account_updated":
			return syncConnectAccount(plan.account);
		case "card_saved":
			return saveCardFromEvent(plan.card);
		case "subscription_checkout":
		case "subscription_changed":
		case "subscription_invoice":
			return applySubscriptionPlan(eventId, plan, livemode);
	}
}

/**
 * Re-read a Connect account's recipient transfers capability from Stripe and apply it — the shared
 * body of the v1 `account.updated` snapshot event and the v2 thin capability events. Idempotent by
 * VALUE (`finance.sync_payout_account` sets the status Stripe reports now), so it needs no event
 * claim: a replayed or out-of-order delivery re-applies the current truth. An account Projective did
 * not record is acknowledged as unmatched.
 */
export async function syncConnectAccount(accountId: string): Promise<EventOutcome> {
	const capability = await retrieveTransfersCapability(getStripe(), accountId);
	const status = payoutAccountStatusFor(capability);
	try {
		const synced = await syncPayoutAccount(accountId, status);
		return {
			outcome: "applied",
			detail: `payout account ${status}${synced.payoutReady ? " (payable)" : ""}`,
			raw: { status, payout_ready: synced.payoutReady },
		};
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		if (/P0002|no payout account is recorded/.test(message)) {
			return {
				outcome: "unmatched",
				detail: "no payout account is recorded for that account",
				raw: {},
			};
		}
		throw error;
	}
}

/**
 * Record a connected account's bank payout outcome on the withdrawals it carried. Which transfers it
 * carried is read from Stripe (the payout's balance transactions, on the connected account), so a
 * Stripe outage throws and the event is redelivered; the door is idempotent on the event id.
 */
async function applyBankPayout(
	eventId: string,
	plan: Extract<StripePlan, { kind: "bank_payout" }>,
	livemode: boolean,
): Promise<EventOutcome> {
	const contents = await bankPayoutContents(getStripe(), plan.account, plan.payout);
	return recordBankPayout({
		eventId,
		eventType: plan.eventType,
		account: plan.account,
		bankPayout: plan.payout,
		status: plan.status,
		failureCode: plan.failureCode,
		transfers: contents.transfers,
		priorPayouts: contents.priorPayouts,
		livemode,
	});
}

/**
 * Record the card a `setup_intent.succeeded` event reports — the backstop for a browser that confirmed
 * the SetupIntent and then never called back. The owner comes from the metadata Projective stamped
 * when it created the SetupIntent; the door is idempotent on (owner, payment method).
 */
async function saveCardFromEvent(card: ConfirmedCard): Promise<EventOutcome> {
	const saved = await recordSavedCard({
		ownerType: card.ownerType!,
		ownerId: card.ownerId!,
		paymentMethodRef: card.paymentMethodId!,
		brand: card.brand,
		last4: card.last4,
		expMonth: card.expMonth,
		expYear: card.expYear,
		createdBy: card.createdBy,
		makeDefault: false,
	});
	return {
		outcome: "applied",
		detail: `card saved (${saved.brand} ${saved.last4 ?? ""})`,
		raw: {},
	};
}
// #endregion
