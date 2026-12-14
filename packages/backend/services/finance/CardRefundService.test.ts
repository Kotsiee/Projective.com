import { assert, assertEquals } from "@std/assert";
import { cardRefundEffect } from "@projective/types/finance";
import { cardRefundIdempotencyKey, refundParams } from "./stripe-rails.ts";
import { refusalOf, toCardRefundQuote, toUnledgeredPayments } from "./CardRefundService.ts";
import { test } from "@projective/testing";

/**
 * CardRefundService_test — the pure halves of an operator's card refund (FBP MR3): the Stripe request
 * and its idempotency key, the door's refusals as results, the quote's mapping, and the wallet effect
 * the dialog shows before the commit.
 */

const ROW = "3f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a090";
const PAYMENT = "8b0c7d3e-4f5a-4b6c-9d7e-1f2a3b4c5d6e";

test("the idempotency key is derived from the card refund row, so a retry asks once", () => {
	assertEquals(cardRefundIdempotencyKey(ROW), `projective:card_refund:${ROW}`);
	assertEquals(cardRefundIdempotencyKey(ROW), cardRefundIdempotencyKey(ROW));
	assert(cardRefundIdempotencyKey(ROW) !== cardRefundIdempotencyKey(PAYMENT));
});

test("refundParams: the PaymentIntent, the recorded amount and Projective ids only", () => {
	const params = refundParams({
		cardRefundId: ROW,
		paymentId: PAYMENT,
		paymentIntent: "pi_123",
		amountMinor: 2500,
	});
	assertEquals(params, {
		payment_intent: "pi_123",
		amount: 2500,
		metadata: { projective_card_refund_id: ROW, projective_payment_id: PAYMENT },
	});
	assertEquals("reason" in params!, false);
});

test("refusals: a non-operator and an unknown payment are both a 404", () => {
	assertEquals(
		refusalOf({
			code: "42501",
			message: "auth: only a platform operator can refund a card payment",
		}).status,
		404,
	);
	assertEquals(
		refusalOf({ code: "P0002", message: "payment: that payment was not found" }).status,
		404,
	);
});

test("refusals: a stale sign-in asks to sign in again; an amount names the field and the refundable figure", () => {
	const reauth = refusalOf({ code: "P0001", message: "reauth_required" });
	assertEquals(reauth.status, 403);
	assertEquals(reauth.details?.code, "reauth_required");
	const amount = refusalOf({
		code: "22023",
		message: "amountMinor: that is more than is left to refund",
		details: "7000",
	});
	assertEquals(amount.status, 422);
	assertEquals(amount.errors?.amountMinor, "That is more than is left to refund.");
	assertEquals(amount.details?.refundableMinor, 7000);
	const chargeback = refusalOf({
		code: "PC409",
		message: "payment: a chargeback is open on this payment; its outcome settles it",
	});
	assertEquals(chargeback.status, 409);
});

const QUOTE = {
	payment_id: PAYMENT,
	provider_ref: "pi_123",
	purpose: "wallet_topup",
	status: "succeeded",
	livemode: false,
	succeeded_at: "2026-11-27T10:00:00Z",
	refund_case: "topup_return",
	problem: null,
	ledgered: true,
	received_minor: 10000,
	currency: "GBP",
	refunded_minor: 0,
	requested_minor: 3000,
	refundable_minor: 7000,
	chargeback_open: false,
	sign_in_fresh: true,
	wallet: {
		id: ROW,
		owner_type: "user",
		owner_id: ROW,
		currency: "GBP",
		balance_minor: 4500,
		label: "ada",
	},
	refunds: [{
		id: ROW,
		payment_id: PAYMENT,
		origin: "operator",
		refund_case: "topup_return",
		amount_minor: 3000,
		currency: "GBP",
		reason: "Support agreed",
		requested_by: ROW,
		requested_by_username: "op",
		provider_ref: "re_1",
		status: "requested",
		failure_reason: null,
		applied_minor: 0,
		debited_minor: 0,
		unrecovered_minor: 0,
		reversed_at: null,
		requested_at: "2026-11-27T10:05:00Z",
		bound_at: "2026-11-27T10:05:01Z",
		settled_at: null,
	}],
};

test("the quote maps onto its schema, wallet and refunds included", () => {
	const quote = toCardRefundQuote(QUOTE);
	assertEquals(quote.refundableMinor, 7000);
	assertEquals(quote.wallet.balanceMinor, 4500);
	assertEquals(quote.wallet.label, "ada");
	assertEquals(quote.refunds[0].requestedByUsername, "op");
	assertEquals(quote.refundCase, "topup_return");
});

test("the unledgered list maps each payment; an empty answer is an empty list", () => {
	const { refunds: _r, sign_in_fresh: _s, ...facts } = QUOTE;
	const read = toUnledgeredPayments({
		as_of: "2026-11-27T11:00:00Z",
		payments: [{
			...facts,
			refund_case: "unledgered",
			problem: "settlement_mismatch",
			ledgered: false,
			amount_minor: 5000,
			payment_currency: "GBP",
			stripe_event_id: "evt_1",
		}],
	});
	assertEquals(read.payments[0].problem, "settlement_mismatch");
	assertEquals(read.payments[0].amountMinor, 5000);
	assertEquals(toUnledgeredPayments(null).payments, []);
});

test("the wallet effect: a credited payment takes back what the wallet holds, the rest is a loss", () => {
	const quote = toCardRefundQuote(QUOTE);
	assertEquals(cardRefundEffect(quote, 4000), { takesMinor: 4000, lossMinor: 0 });
	assertEquals(cardRefundEffect(quote, 7000), { takesMinor: 4500, lossMinor: 2500 });
	assertEquals(cardRefundEffect({ ...quote, ledgered: false }, 7000), {
		takesMinor: 0,
		lossMinor: 0,
	});
	assertEquals(
		cardRefundEffect({ ...quote, wallet: { ...quote.wallet, balanceMinor: -50 } }, 100),
		{
			takesMinor: 0,
			lossMinor: 100,
		},
	);
});
