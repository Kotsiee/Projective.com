import { assertEquals } from "@std/assert";
import { belowMinimumRefusal } from "./minimum-price.ts";
import { test } from "@projective/testing";

/*
 * The lowest price work can be funded at is £5.00 (€5.90, US$6.40); both families of door that refuse a
 * lower one reach the reader as the same sentence.
 */

const POUNDS = "Work starts at £5 a stage, and this is priced below that.";

test("the PC409 assert is read from its DETAIL", () => {
	const refusal = belowMinimumRefusal({
		message: "below_minimum: the lowest price that can be paid for is 5.00 GBP",
		details:
			'{"reason": "below_minimum", "minimum_minor": 500, "amount_minor": 499, "currency": "GBP"}',
	});
	assertEquals(refusal, {
		status: 409,
		message: POUNDS,
		details: { reason: "below_minimum", currency: "GBP" },
	});
});

test("the PF402 hold refusal is not mistaken for a wallet that is short", () => {
	const message = "Needs funding — the lowest price a stage can be funded at is 5.00 GBP.";
	assertEquals(
		belowMinimumRefusal({
			message,
			details:
				'{"state": "needs_funding", "reason": "below_minimum", "amount_minor": 480, "currency": "GBP"}',
		})?.message,
		POUNDS,
	);
	// A caller with only the message still gets the sentence, its currency read from the words.
	assertEquals(belowMinimumRefusal({ message })?.message, POUNDS);
	assertEquals(
		belowMinimumRefusal({
			message: "Needs funding — the client's wallet doesn't hold enough for this ticket's escrow.",
			details: '{"state": "needs_funding", "reason": "insufficient_funds", "currency": "GBP"}',
		}),
		null,
	);
});

test("anything else is not a below-minimum refusal", () => {
	assertEquals(belowMinimumRefusal(null), null);
	assertEquals(
		belowMinimumRefusal({ message: "price_changed: it moved", details: "not json" }),
		null,
	);
});
