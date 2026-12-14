/**
 * `toStripeAmount` (FA C11): the one place a stored minor-unit amount becomes a Stripe `amount`,
 * following Stripe's currency rules (docs.stripe.com/currencies: zero-decimal currencies, and the
 * Special cases ISK and UGX).
 */
import { assertEquals, assertThrows } from "@std/assert";
import type { InboundPayment } from "@projective/types/finance";
import { paymentIntentParams, toStripeAmount, transferParams } from "./stripe-rails.ts";
import { test } from "@projective/testing";

test("C11: a two-decimal currency, GBP, is sent as it is stored", () => {
	assertEquals(toStripeAmount(1_099, "GBP"), 1_099);
	assertEquals(toStripeAmount(0, "gbp"), 0);
});

test("C11: a zero-decimal currency, JPY, is sent as it is stored", () => {
	assertEquals(toStripeAmount(500, "JPY"), 500);
});

test("C11: ISK and UGX are sent as two-decimal values whose decimals are 00", () => {
	assertEquals(toStripeAmount(5, "ISK"), 500);
	assertEquals(toStripeAmount(5, " ugx "), 500);
});

test("C11: a three-decimal currency, KWD, is floored to a multiple of 10", () => {
	assertEquals(toStripeAmount(5_124, "KWD"), 5_120);
	assertEquals(toStripeAmount(5_120, "KWD"), 5_120);
	assertEquals(toStripeAmount(9, "BHD"), 0);
});

test("C11: every settlement currency is sent unchanged", () => {
	for (const currency of ["GBP", "USD", "EUR", "CAD", "AUD", "JPY", "SGD", "CHF", "ZAR"]) {
		assertEquals(toStripeAmount(123_457, currency), 123_457, currency);
	}
});

test("C11: a negative or fractional amount is refused", () => {
	assertThrows(() => toStripeAmount(-1, "GBP"), RangeError);
	assertThrows(() => toStripeAmount(10.5, "GBP"), RangeError);
});

test("C11: the PaymentIntent and the payout Transfer both send the Stripe amount", () => {
	const payment = {
		id: "c3f1a2b4-5d6e-4f70-8a9b-0c1d2e3f4a5b",
		purpose: "topup",
		amountCents: 5,
		currency: "ISK",
		walletId: "d4e5f6a7-b8c9-4d0e-9f1a-2b3c4d5e6f70",
		projectStageId: null,
	} as unknown as InboundPayment;
	assertEquals(paymentIntentParams(payment).amount, 500);
	assertEquals(
		transferParams({
			payoutId: "e5f6a7b8-c9d0-4e1f-8a2b-3c4d5e6f7a8b",
			amountMinor: 1_234,
			currency: "KWD",
			destination: "acct_XXXX",
			walletId: "f6a7b8c9-d0e1-4f2a-9b3c-4d5e6f7a8b9c",
		}).amount,
		1_230,
	);
});
