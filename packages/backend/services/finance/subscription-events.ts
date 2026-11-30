import { PLAN_CHECKOUT_METADATA } from "@projective/types/finance";
import { getStripe, type Stripe } from "../../core/stripe.ts";
import { getServiceClient } from "../../core/supabase.ts";
import type { EventOutcome } from "./live-payments.ts";
import type { StripePlan } from "./stripe-webhook.ts";

/**
 * subscription-events — what a verified plan event does (SBP S4; Decision #252 (f), #618).
 *
 * The webhook planner names only ids. This module re-reads the subscription (and, for an invoice event,
 * the invoice) from Stripe, reduces each to plain facts with two pure functions, and hands them to the
 * one service-role door, `finance.apply_subscription_event` (`00001230`), which claims the event id and
 * does the rest in one transaction: the subscription row, its event, the paid invoice's journal entry and
 * reconciliation record, and the analytics event. Re-reading means a replayed or out-of-order delivery
 * applies the subscription as Stripe holds it now, and metadata is read from Stripe's own copy.
 */

// #region Facts
/** One item of a subscription: the base Price, or the seat Price with the billed seat count. */
export interface SubscriptionItemFacts {
	price: string;
	quantity: number;
	currentPeriodStart: number | null;
	currentPeriodEnd: number | null;
}

/** A subscription as the door reads it. Unix seconds, as Stripe reports them. */
export interface SubscriptionFacts {
	id: string;
	customer: string | null;
	status: string;
	cancelAtPeriodEnd: boolean;
	canceledAt: number | null;
	endedAt: number | null;
	trialEnd: number | null;
	subjectType: string | null;
	subjectId: string | null;
	items: SubscriptionItemFacts[];
}

/** A subscription invoice as the door reads it. */
export interface InvoiceFacts {
	id: string;
	status: string | null;
	amountPaid: number;
	/** What it asked for: a failed invoice's amount. */
	amountDue: number;
	currency: string;
	billingReason: string | null;
	/** The PaymentIntent that paid it, matched by the Stripe reconciliation (#600). */
	paymentIntent: string | null;
}

function idOf(ref: unknown): string | null {
	if (typeof ref === "string") return ref;
	if (ref && typeof ref === "object" && typeof (ref as { id?: unknown }).id === "string") {
		return (ref as { id: string }).id;
	}
	return null;
}

function seconds(value: unknown): number | null {
	return typeof value === "number" && Number.isInteger(value) ? value : null;
}

/** A Stripe subscription → its facts. Pure. */
export function subscriptionFactsOf(subscription: Stripe.Subscription): SubscriptionFacts {
	const metadata = subscription.metadata ?? {};
	return {
		id: subscription.id,
		customer: idOf(subscription.customer),
		status: subscription.status,
		cancelAtPeriodEnd: subscription.cancel_at_period_end === true,
		canceledAt: seconds(subscription.canceled_at),
		endedAt: seconds(subscription.ended_at),
		trialEnd: seconds(subscription.trial_end),
		subjectType: metadata[PLAN_CHECKOUT_METADATA.subjectType] ?? null,
		subjectId: metadata[PLAN_CHECKOUT_METADATA.subjectId] ?? null,
		items: (subscription.items?.data ?? []).flatMap((item) => {
			const price = idOf(item.price);
			return price
				? [{
					price,
					quantity: Number.isInteger(item.quantity) ? item.quantity as number : 1,
					currentPeriodStart: seconds(item.current_period_start),
					currentPeriodEnd: seconds(item.current_period_end),
				}]
				: [];
		}),
	};
}

/** A Stripe invoice (with `payments` expanded) → its facts. Pure. */
export function invoiceFactsOf(invoice: Stripe.Invoice): InvoiceFacts {
	const paid = (invoice.payments?.data ?? []).find((payment) => payment.status === "paid") ??
		invoice.payments?.data?.[0];
	return {
		id: invoice.id ?? "",
		status: invoice.status ?? null,
		amountPaid: Number.isInteger(invoice.amount_paid) ? invoice.amount_paid : 0,
		amountDue: Number.isInteger(invoice.amount_due) ? invoice.amount_due : 0,
		currency: (invoice.currency ?? "").toUpperCase(),
		billingReason: invoice.billing_reason ?? null,
		paymentIntent: idOf(paid?.payment?.payment_intent),
	};
}

/** The facts as the door's jsonb: snake_case, nothing else. */
function subscriptionJson(facts: SubscriptionFacts): Record<string, unknown> {
	return {
		id: facts.id,
		customer: facts.customer,
		status: facts.status,
		cancel_at_period_end: facts.cancelAtPeriodEnd,
		canceled_at: facts.canceledAt,
		ended_at: facts.endedAt,
		trial_end: facts.trialEnd,
		subject_type: facts.subjectType,
		subject_id: facts.subjectId,
		items: facts.items.map((item) => ({
			price: item.price,
			quantity: item.quantity,
			current_period_start: item.currentPeriodStart,
			current_period_end: item.currentPeriodEnd,
		})),
	};
}

function invoiceJson(facts: InvoiceFacts): Record<string, unknown> {
	return {
		id: facts.id,
		status: facts.status,
		amount_paid: facts.amountPaid,
		amount_due: facts.amountDue,
		currency: facts.currency,
		billing_reason: facts.billingReason,
		payment_intent: facts.paymentIntent,
	};
}
// #endregion

// #region Applying
type PlanEventPlan = Extract<
	StripePlan,
	{ kind: "subscription_checkout" | "subscription_changed" | "subscription_invoice" }
>;

/** The event type the door records for a plan (its claim key's type). */
function eventTypeOf(plan: PlanEventPlan): string {
	return plan.kind === "subscription_checkout" ? "checkout.session.completed" : plan.eventType;
}

/**
 * Re-read the plan's Stripe objects and apply them through `finance.apply_subscription_event`. Throws
 * when Stripe or the database cannot be reached, so the webhook answers 5xx and Stripe redelivers; the
 * door's event claim makes a redelivery safe.
 */
export async function applySubscriptionPlan(
	eventId: string,
	plan: PlanEventPlan,
	livemode: boolean,
): Promise<EventOutcome> {
	const stripe = getStripe();
	const subscription = await stripe.subscriptions.retrieve(plan.subscription, {
		expand: ["items.data.price"],
	});
	const invoice = plan.kind === "subscription_invoice"
		? await stripe.invoices.retrieve(plan.invoice, { expand: ["payments"] })
		: null;
	const { data, error } = await getServiceClient().schema("finance").rpc(
		"apply_subscription_event",
		{
			p_event_id: eventId,
			p_event_type: eventTypeOf(plan),
			p_subscription: subscriptionJson(subscriptionFactsOf(subscription)),
			p_invoice: invoice ? invoiceJson(invoiceFactsOf(invoice)) : null,
			p_livemode: livemode,
		},
	);
	if (error) throw new Error(`apply_subscription_event: ${error.message}`);
	const row = (data ?? {}) as Record<string, unknown>;
	const outcome = row.outcome;
	if (
		outcome !== "applied" && outcome !== "replayed" && outcome !== "unmatched" &&
		outcome !== "ignored"
	) {
		throw new Error(`unexpected webhook outcome: ${String(outcome)}`);
	}
	return { outcome, detail: typeof row.detail === "string" ? row.detail : null, raw: row };
}
// #endregion
