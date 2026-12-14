import { assertEquals } from "@std/assert";
import type { Stripe } from "../../core/stripe.ts";
import { invoiceFactsOf, subscriptionFactsOf } from "./subscription-events.ts";
import { test } from "@projective/testing";

/**
 * The facts a plan event's door reads (SBP S4), taken from the subscription and invoice the webhook
 * re-read from Stripe: ids, statuses, items and amounts, nothing else.
 */

test("subscriptionFactsOf: the subject from metadata, each item's Price, quantity and period", () => {
	const facts = subscriptionFactsOf({
		id: "sub_1",
		customer: { id: "cus_1", object: "customer" },
		status: "active",
		cancel_at_period_end: true,
		canceled_at: null,
		ended_at: null,
		trial_end: null,
		metadata: {
			projective_subject_type: "team",
			projective_subject_id: "213dc9f8-3ad7-4f35-ac4b-baa674bf48b3",
		},
		items: {
			data: [
				{
					price: { id: "price_base" },
					quantity: 1,
					current_period_start: 100,
					current_period_end: 200,
				},
				{ price: "price_seat", quantity: 3, current_period_start: 100, current_period_end: 200 },
			],
		},
	} as unknown as Stripe.Subscription);
	assertEquals(facts, {
		id: "sub_1",
		customer: "cus_1",
		status: "active",
		cancelAtPeriodEnd: true,
		canceledAt: null,
		endedAt: null,
		trialEnd: null,
		subjectType: "team",
		subjectId: "213dc9f8-3ad7-4f35-ac4b-baa674bf48b3",
		items: [
			{ price: "price_base", quantity: 1, currentPeriodStart: 100, currentPeriodEnd: 200 },
			{ price: "price_seat", quantity: 3, currentPeriodStart: 100, currentPeriodEnd: 200 },
		],
	});
});

test("invoiceFactsOf: the paid payment's PaymentIntent, the amount, upper-case currency", () => {
	assertEquals(
		invoiceFactsOf({
			id: "in_1",
			status: "paid",
			amount_paid: 8900,
			amount_due: 8900,
			currency: "gbp",
			billing_reason: "subscription_cycle",
			payments: {
				data: [
					{ status: "canceled", payment: { payment_intent: "pi_old" } },
					{ status: "paid", payment: { payment_intent: { id: "pi_paid" } } },
				],
			},
		} as unknown as Stripe.Invoice),
		{
			id: "in_1",
			status: "paid",
			amountPaid: 8900,
			amountDue: 8900,
			currency: "GBP",
			billingReason: "subscription_cycle",
			paymentIntent: "pi_paid",
		},
	);
});

test("invoiceFactsOf: a failed invoice keeps what was due and names no payment", () => {
	assertEquals(
		invoiceFactsOf({
			id: "in_2",
			status: "open",
			amount_paid: 0,
			amount_due: 3950,
			currency: "gbp",
			billing_reason: "subscription_cycle",
		} as unknown as Stripe.Invoice),
		{
			id: "in_2",
			status: "open",
			amountPaid: 0,
			amountDue: 3950,
			currency: "GBP",
			billingReason: "subscription_cycle",
			paymentIntent: null,
		},
	);
});
