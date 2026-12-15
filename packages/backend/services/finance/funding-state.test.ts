import { assertEquals } from "@std/assert";
import {
	FundingAskSchema,
	FundingRollupSchema,
	FundingStatusSchema,
} from "@projective/types/finance";
import {
	deriveFundingState,
	fundingAskOf,
	type FundingEscrowInput,
	type FundingPaymentInput,
	type FundingTicketInput,
	fundingTicketOf,
	holdMinorFor,
	paymentFundingState,
	rollupFundingState,
} from "./funding-state.ts";
import { test } from "@projective/testing";

// Every transition of PRODUCT_MANAGEMENT.md §3.6, one fact change at a time.

const ticket = (over: Partial<FundingTicketInput> = {}): FundingTicketInput => ({
	status: "backlog",
	paymentStatus: "unpaid",
	hasDescription: true,
	amountMinor: 45_000,
	currency: "usd",
	...over,
});
const escrow = (status: string): FundingEscrowInput => ({ status, amountMinor: 45_000, currency: "USD" });
const payment = (over: Partial<FundingPaymentInput> = {}): FundingPaymentInput => ({
	status: "processing",
	lockStatus: "pending",
	lockError: null,
	failureReason: null,
	...over,
});
const stateOf = (...args: Parameters<typeof deriveFundingState>) => deriveFundingState(...args).state;

test("#764: the client reads the whole hold, the seller the price", () => {
	// £400.00 and its 3.5% (£14.00); a £40.00 deadline bonus rides beside it without a fee of its own.
	assertEquals(holdMinorFor(40_000, "GBP", { side: "payer" }), 41_400);
	assertEquals(holdMinorFor(40_000, "GBP", { side: "payer", bonusMinor: 4_000 }), 45_400);
	assertEquals(holdMinorFor(40_000, "GBP", { side: "payee", bonusMinor: 4_000 }), 40_000);
	// The fee on £2,000.00 stops at the £50.00 cap.
	assertEquals(holdMinorFor(200_000, "GBP", { side: "payer" }), 205_000);
	assertEquals(holdMinorFor(null, "GBP", { side: "payer" }), null);
	assertEquals(holdMinorFor(0, "GBP", { side: "payer" }), 0);

	const row = { status: "backlog", payment_status: "unpaid", text_description: "A brief" };
	const asPayer = deriveFundingState(fundingTicketOf(row, "40000", "GBP", { side: "payer" }));
	const asPayee = deriveFundingState(fundingTicketOf(row, "40000", "GBP", { side: "payee" }));
	assertEquals([asPayer.amountMinor, asPayer.amountLabel], [41_400, "£414.00"]);
	assertEquals([asPayee.amountMinor, asPayee.amountLabel], [40_000, "£400.00"]);
	// What a board asks for is a sum of whole holds: each ticket's fee is capped on its own.
	const big = deriveFundingState(fundingTicketOf(row, 200_000, "GBP", { side: "payer" }));
	assertEquals(
		fundingAskOf([{ id: "a", funding: asPayer }, { id: "b", funding: big }]).totals,
		[{ currency: "GBP", amountMinor: 246_400 }],
	);
});

test("Draft: the next act is to describe, price or fund the ticket", () => {
	assertEquals(deriveFundingState(ticket({ hasDescription: false })).nextAction, "describe");
	assertEquals(deriveFundingState(ticket({ amountMinor: null })).nextAction, "set_price");
	assertEquals(deriveFundingState(ticket({ amountMinor: 0 })).nextAction, "set_price");
	const draft = deriveFundingState(ticket());
	assertEquals([draft.state, draft.nextAction, draft.canStart], ["draft", "fund", false]);
	assertEquals([draft.amountMinor, draft.currency, draft.amountLabel], [45_000, "USD", "US$450.00"]);
	FundingStatusSchema.parse(draft);
});

test("Draft → Funded: the lock trigger fired and the hold was made", () => {
	const funded = deriveFundingState(ticket({ status: "claimed", paymentStatus: "escrow_funded" }));
	assertEquals([funded.state, funded.canStart, funded.nextAction], ["funded", true, "start_work"]);
	assertEquals(stateOf(ticket({ status: "todo" }), escrow("held")), "funded");
});

test("Draft → Needs funding: the hold was refused", () => {
	const nf = deriveFundingState(ticket({ paymentStatus: "needs_funding" }));
	assertEquals([nf.state, nf.nextAction, nf.canStart], ["needs_funding", "fund", false]);
	assertEquals(deriveFundingState(ticket({ paymentStatus: "needs_funding", amountMinor: null })).nextAction, "set_price");
});

test("Needs funding → Funded (wallet hold) and → Payment processing (card Buy Now)", () => {
	assertEquals(stateOf(ticket({ status: "claimed", paymentStatus: "needs_funding" }), escrow("held")), "funded");
	const processing = deriveFundingState(ticket({ paymentStatus: "needs_funding" }), null, payment());
	assertEquals([processing.state, processing.nextAction], ["processing", "await_payment"]);
	assertEquals(stateOf(ticket(), null, payment({ status: "requires_payment" })), "processing");
});

test("Payment processing → Funded once the webhook settled and the lock held", () => {
	const settled = payment({ status: "succeeded", lockStatus: "locked" });
	assertEquals(stateOf(ticket({ status: "claimed", paymentStatus: "escrow_funded" }), null, settled), "funded");
	assertEquals(stateOf(ticket(), null, payment({ status: "succeeded", lockStatus: "pending" })), "processing");
});

test("Payment processing → Failed: the card failed, or the lock was refused after settling", () => {
	const declined = deriveFundingState(ticket(), null, payment({ status: "failed", failureReason: "Card declined" }));
	assertEquals([declined.state, declined.nextAction, declined.reason], ["failed", "retry_payment", "Card declined"]);
	const lockFailed = deriveFundingState(
		ticket(),
		null,
		payment({ status: "succeeded", lockStatus: "failed", lockError: "Less arrived than the stage needs." }),
	);
	assertEquals([lockFailed.state, lockFailed.reason], ["failed", "Less arrived than the stage needs."]);
});

test("Payment processing → Needs funding when the payer abandons", () => {
	assertEquals(stateOf(ticket({ paymentStatus: "needs_funding" }), null, payment({ status: "canceled" })), "needs_funding");
	assertEquals(stateOf(ticket(), null, payment({ status: "canceled" })), "draft");
});

test("Failed → Payment processing (retry) and → Funded (wallet hold)", () => {
	assertEquals(stateOf(ticket(), null, payment({ status: "processing" })), "processing");
	assertEquals(stateOf(ticket({ status: "claimed" }), escrow("held"), payment({ status: "failed" })), "funded");
});

test("Funded → In progress → In review ⇄ In progress → Released", () => {
	const held = { paymentStatus: "escrow_funded" };
	const working = deriveFundingState(ticket({ ...held, status: "in_progress" }));
	assertEquals([working.state, working.nextAction, working.canStart], ["in_progress", "submit", false]);
	assertEquals(deriveFundingState(ticket({ ...held, status: "in_review" })).nextAction, "review");
	assertEquals(stateOf(ticket({ status: "in_progress" }), escrow("held")), "in_progress");
	assertEquals(stateOf(ticket({ status: "completed", paymentStatus: "released" })), "released");
	assertEquals(stateOf(ticket({ status: "completed" }), escrow("released")), "released");
	// A disputed escrow is still held — the dispute is a fund state, not a funding state.
	assertEquals(stateOf(ticket({ status: "in_review" }), escrow("disputed")), "in_review");
});

test("→ Refunded is terminal per escrow; a re-pooled ticket reads Draft again", () => {
	assertEquals(stateOf(ticket({ status: "cancelled", paymentStatus: "refunded" })), "refunded");
	assertEquals(stateOf(ticket({ status: "cancelled" }), escrow("refunded")), "refunded");
	// fn_release_expired_claims refunds, clears the assignee and resets the ticket to backlog / refunded.
	assertEquals(stateOf(ticket({ status: "backlog" }), escrow("refunded")), "draft");
});

test("a refunded ticket that is open again is a Draft its client funds again (PM-WP4b, S13)", () => {
	// A removal before work started refunds and re-pools the ticket: payment_status reads 'refunded'.
	const repooled = deriveFundingState(ticket({ status: "backlog", paymentStatus: "refunded" }));
	assertEquals([repooled.state, repooled.nextAction], ["draft", "fund"]);
	assertEquals(stateOf(ticket({ status: "todo", paymentStatus: "refunded" })), "draft");
	// Re-pooled after its Fair Exit window paid part of it out, with nothing held on its stage.
	assertEquals(
		deriveFundingState(ticket({ status: "backlog", paymentStatus: "partially_released" }))
			.nextAction,
		"fund",
	);
	// Funded again, it reads Funded.
	assertEquals(stateOf(ticket({ status: "todo", paymentStatus: "escrow_funded" })), "funded");
});

test("a cancelled or archived ticket that was refunded reads Refunded (PM-WP4b)", () => {
	// Deleting a ticket with history archives it cancelled; its refund is its last word.
	const archived = deriveFundingState(ticket({ status: "cancelled", paymentStatus: "refunded" }));
	assertEquals([archived.state, archived.nextAction, archived.canStart], [
		"refunded",
		"none",
		false,
	]);
	assertEquals(
		stateOf(ticket({ status: "cancelled", paymentStatus: "partially_released" })),
		"draft",
	);
});

test("Work without a held escrow (predates the gate) needs funding", () => {
	assertEquals(stateOf(ticket({ status: "in_progress" })), "needs_funding");
	assertEquals(stateOf(ticket({ status: "claimed", paymentStatus: "partially_released" })), "needs_funding");
	assertEquals(deriveFundingState(ticket({ status: "cancelled" })).nextAction, "none");
});

test("rollupFundingState leads with the most urgent state and sums its tickets", () => {
	assertEquals(rollupFundingState([]), null);
	const rollup = rollupFundingState([
		deriveFundingState(ticket({ status: "in_progress", paymentStatus: "escrow_funded" })),
		deriveFundingState(ticket({ paymentStatus: "needs_funding", amountMinor: 10_000 })),
		deriveFundingState(ticket({ paymentStatus: "needs_funding", amountMinor: 5_000 })),
		deriveFundingState(ticket({ paymentStatus: "needs_funding", amountMinor: null })),
	]);
	assertEquals(rollup && [rollup.state, rollup.tickets, rollup.amountMinor, rollup.amountLabel], [
		"needs_funding",
		3,
		15_000,
		"US$150.00",
	]);
	FundingRollupSchema.parse(rollup);
	assertEquals(rollupFundingState([deriveFundingState(ticket({ amountMinor: null }))])?.amountMinor, null);
});

test("O·WP6 L-08: a roll-up never adds one currency to another", () => {
	const rollup = rollupFundingState([
		deriveFundingState(
			ticket({ paymentStatus: "needs_funding", amountMinor: 10_000, currency: "gbp" }),
		),
		deriveFundingState(
			ticket({ paymentStatus: "needs_funding", amountMinor: 5_000, currency: "eur" }),
		),
	]);
	assertEquals(rollup && [rollup.tickets, rollup.amountMinor, rollup.amountLabel], [2, null, null]);
	FundingRollupSchema.parse(rollup);
});

test("O·WP6 L-08: fundingAskOf counts what asks to be paid and sums each currency apart", () => {
	const f = (over: Partial<FundingTicketInput>) => deriveFundingState(ticket(over));
	const ask = fundingAskOf([
		{
			id: "a",
			funding: f({ paymentStatus: "needs_funding", amountMinor: 10_000, currency: "gbp" }),
		},
		{
			id: "b",
			funding: f({ paymentStatus: "needs_funding", amountMinor: 5_000, currency: "eur" }),
		},
		{ id: "c", funding: f({ amountMinor: 2_500, currency: "gbp" }) },
		{ id: "d", funding: f({ paymentStatus: "needs_funding", amountMinor: null }) },
		{ id: "e", funding: f({ status: "in_progress", paymentStatus: "escrow_funded" }) },
		{ id: "f", funding: f({ hasDescription: false }) },
		{ id: "g", funding: null },
	]);
	assertEquals(ask, {
		count: 4,
		ids: ["a", "b", "c", "d"],
		totals: [{ currency: "GBP", amountMinor: 12_500 }, { currency: "EUR", amountMinor: 5_000 }],
	});
	FundingAskSchema.parse(ask);
	assertEquals(fundingAskOf([]), { count: 0, ids: [], totals: [] });
	// Paid for ahead of any claim (#165's `draft` + `none`): nothing asked.
	const ahead = { ...f({}), state: "draft" as const, nextAction: "none" as const };
	assertEquals(fundingAskOf([{ id: "h", funding: ahead }]).count, 0);
});

test("paymentFundingState: the poll's answer from the payment alone", () => {
	const p = (over: Partial<FundingPaymentInput>) => ({
		...payment(over),
		amountCents: 45_000,
		currency: "GBP",
	});
	assertEquals(paymentFundingState(p({ status: "requires_payment" })).state, "processing");
	assertEquals(paymentFundingState(p({ status: "succeeded", lockStatus: "pending" })).state, "processing");
	const funded = paymentFundingState(p({ status: "succeeded", lockStatus: "locked" }));
	assertEquals([funded.state, funded.canStart, funded.amountMinor, funded.currency], [
		"funded",
		true,
		45_000,
		"GBP",
	]);
	// A £10.35 hold paid by a £20.00 card payment: £9.65 stayed in the wallet.
	const small = paymentFundingState({
		...p({ status: "succeeded", lockStatus: "locked" }),
		amountCents: 2_000,
		topupRemainderCents: 965,
	});
	assertEquals(small.amountMinor, 1_035);
	assertEquals(paymentFundingState(p({ status: "failed" })).state, "failed");
	assertEquals(paymentFundingState(p({ status: "succeeded", lockStatus: "failed" })).state, "failed");
	// Decision #200: a lock refused after the credit settles as settled_unapplied — the same Failed state.
	const unapplied = paymentFundingState(
		p({ status: "settled_unapplied", lockStatus: "failed", lockError: "The stage moved on." }),
	);
	assertEquals(
		[unapplied.state, unapplied.nextAction, unapplied.reason],
		["failed", "retry_payment", "The stage moved on."],
	);
	assertEquals(paymentFundingState(p({ status: "canceled", lockStatus: "failed" })).state, "needs_funding");
});

test("Funded, paid ahead of any claim: the prepaid escrow is held and the claim binds it (#197)", () => {
	const ahead = deriveFundingState(ticket({ paidAhead: true }));
	assertEquals([ahead.state, ahead.nextAction, ahead.canStart], ["funded", "start_work", true]);
	// Live reads carry no flag: a prepaid ticket is simply `escrow_funded` with nobody on it.
	assertEquals(stateOf(ticket({ status: "todo", paymentStatus: "escrow_funded" })), "funded");
	// The money is held, so a claim never re-asks for it.
	assertEquals(stateOf(ticket({ paidAhead: true, status: "claimed", paymentStatus: "escrow_funded" })), "funded");
});
