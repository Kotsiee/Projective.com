import { assertEquals, assertStringIncludes } from "@std/assert";
import {
	cardChargeFor,
	clientFeeNoteFor,
	formatMoney,
	type FundingCharge,
	type StageFundingQuote,
} from "@projective/types/finance";
import { belowMinimumNote, belowMinimumPrice } from "./service-fee.ts";
import { stageFundingPlan, stageLockSentence } from "./stage-funding.ts";
import { test } from "@projective/testing";

/** Three $400.00 tickets, each with its 3.5% service fee of $14.00: $1,242.00 to hold. */
function quote(over: Partial<StageFundingQuote> = {}): StageFundingQuote {
	return {
		projectId: "00000000-0000-4000-8000-000000000001",
		stageId: "00000000-0000-4000-8000-000000000002",
		stageName: "Discovery",
		stageStatus: "open",
		fundable: true,
		ticketCount: 3,
		unpricedCount: 0,
		clientFeeMinor: 4_200,
		amountMinor: 124_200,
		currency: "USD",
		payer: { scope: "business", id: "00000000-0000-4000-8000-000000000003" },
		walletBalanceMinor: 500_000,
		...over,
	};
}

/** The server's charge for a quote in its own currency: `walletCovers` is its answer (O·WP6, L-20). */
function charge(q: StageFundingQuote, walletCovers: boolean): FundingCharge {
	const amount = {
		minor: q.amountMinor,
		currency: q.currency,
		display: formatMoney(q.amountMinor, q.currency),
		origin: null,
	};
	const exact = (minor: number) => ({ ...amount, minor, display: formatMoney(minor, q.currency) });
	const card = cardChargeFor(q.amountMinor, q.currency);
	return {
		charge: { ...amount, quote: null },
		listed: amount,
		clientFee: exact(q.clientFeeMinor),
		clientFeeNote: clientFeeNoteFor(q.clientFeeMinor, q.currency),
		cardCharge: exact(card),
		cardRemainder: card > q.amountMinor ? exact(card - q.amountMinor) : null,
		payIn: {
			selected: q.currency,
			billing: q.currency,
			order: q.currency,
			conversion: false,
			reason: null,
		},
		walletAvailableMinor: q.walletBalanceMinor,
		walletCovers,
	};
}

test("a wallet that covers the stage is offered first, the card always", () => {
	const plan = stageFundingPlan(quote(), charge(quote(), true));
	assertEquals(plan.blocked, null);
	assertEquals(plan.methods, ["wallet", "card"]);
	assertEquals(plan.ticketsLine, "3 tickets at their agreed prices");
	assertStringIncludes(plan.walletLabel, "Business wallet");
});

test("a wallet short of the stage leaves only the card — fund_stage is all or nothing", () => {
	const short = quote({ walletBalanceMinor: 124_199 });
	assertEquals(stageFundingPlan(short, charge(short, false)).methods, ["card"]);
	const exact = quote({ walletBalanceMinor: 124_200 });
	assertEquals(stageFundingPlan(exact, charge(exact, true)).methods, ["wallet", "card"]);
});

test("O·WP6 L-20: the wallet is offered on the server's walletCovers, never on a client comparison", () => {
	// A balance that reads as enough beside the amount is not offered when the server says it is short —
	// the charge is judged in its own currency, which the island cannot see.
	const rich = quote({ currency: "GBP", amountMinor: 10_000, walletBalanceMinor: 12_000 });
	assertEquals(stageFundingPlan(rich, charge(rich, false)).methods, ["card"]);
	// With no charge read the wallet is not offered at all; the card tops the wallet up.
	assertEquals(stageFundingPlan(rich, null).methods, ["card"]);
	assertStringIncludes(
		stageFundingPlan(rich, charge(rich, false)).walletLabel,
		formatMoney(12_000, "GBP"),
	);
});

test("the amount is the whole hold, with the service fee inside it stated beside it (#764)", () => {
	const plan = stageFundingPlan(quote(), charge(quote(), true));
	assertEquals([plan.amount.minor, plan.serviceFee?.minor], [124_200, 4_200]);
	assertEquals(plan.serviceFeeNote, "3.5% of each stage's price, up to $64 a stage");
	assertEquals(plan.cardLine, null);
	// The quote's own fee while no charge has been read.
	assertEquals(stageFundingPlan(quote()).serviceFee?.minor, 4_200);
	const none = quote({ amountMinor: 0, clientFeeMinor: 0, ticketCount: 0 });
	assertEquals([stageFundingPlan(none).serviceFee, stageFundingPlan(none).serviceFeeNote], [
		null,
		null,
	]);
});

test("a stage below the smallest card payment says what the card is charged (#764)", () => {
	// $10.00 and its 35¢ fee: $10.35 due, $25.00 charged, $14.65 left in the wallet.
	const small = quote({ ticketCount: 1, amountMinor: 1_035, clientFeeMinor: 35 });
	assertEquals(
		stageFundingPlan(small, charge(small, false)).cardLine,
		`${
			formatMoney(2_500, "USD")
		} is the smallest card payment, so that is what your card is charged. ` +
			`The other ${formatMoney(1_465, "USD")} stays in your wallet.`,
	);
});

test("a ticket below the lowest fundable price blocks the stage in the server's words (#764)", () => {
	const reason = "Work starts at $6.40 a stage, and this is priced below that.";
	const plan = stageFundingPlan(quote(), charge(quote(), true), reason);
	assertEquals([plan.blocked, plan.methods], [reason, []]);
});

test("the lowest-price note speaks only for a price that is set and too low (#764)", () => {
	assertEquals(
		belowMinimumNote(639, "USD", "ticket"),
		"The lowest price a ticket can be funded at is $6.40.",
	);
	assertEquals([640, 0, null, undefined].map((p) => belowMinimumNote(p, "USD")), [
		null,
		null,
		null,
		null,
	]);
	assertEquals([belowMinimumPrice(499, "GBP"), belowMinimumPrice(500, "GBP")], [true, false]);
});

test("an individual payer's wallet is named as their own", () => {
	const plan = stageFundingPlan(
		quote({ payer: { scope: "personal", id: "00000000-0000-4000-8000-000000000004" } }),
	);
	assertStringIncludes(plan.walletLabel, "Your wallet");
});

test("unpriced tickets block both methods before anything is charged", () => {
	const one = stageFundingPlan(quote({ unpricedCount: 1 }));
	assertEquals(one.methods, []);
	assertStringIncludes(one.blocked ?? "", "A ticket in this stage has no price yet");
	assertStringIncludes(stageFundingPlan(quote({ unpricedCount: 2 })).blocked ?? "", "2 tickets");
});

test("a finished stage, or one with nothing waiting, cannot be funded", () => {
	assertStringIncludes(
		stageFundingPlan(quote({ fundable: false, stageStatus: "paid" })).blocked ?? "",
		"finished",
	);
	assertStringIncludes(
		stageFundingPlan(quote({ amountMinor: 0, ticketCount: 0 })).blocked ?? "",
		"Nothing",
	);
});

test("each outcome says where the money is", () => {
	assertStringIncludes(stageLockSentence("locked"), "held");
	assertStringIncludes(stageLockSentence("declined"), "Nothing was charged");
	assertStringIncludes(
		stageLockSentence("lock_failed", "A ticket has no price yet."),
		"The money is in your wallet",
	);
	assertStringIncludes(stageLockSentence("timeout"), "as soon as it clears");
});

test("the plan's figures are exact MoneyView values: the charge and the wallet's Available", () => {
	const plan = stageFundingPlan(quote(), charge(quote(), true));
	assertEquals(plan.amount, {
		minor: 124_200,
		currency: "USD",
		display: formatMoney(124_200, "USD"),
		origin: null,
	});
	assertEquals(plan.amountLabel, plan.amount.display);
	assertEquals(plan.walletName, "Business wallet");
	assertEquals(plan.walletAvailable, {
		minor: 500_000,
		currency: "USD",
		display: formatMoney(500_000, "USD"),
		origin: null,
	});
	assertEquals(plan.walletLabel, `Business wallet · ${formatMoney(500_000, "USD")} available`);
	// An overdrawn wallet reads as nothing available, never a negative figure.
	const short = stageFundingPlan(quote({ walletBalanceMinor: -2_500 }));
	assertEquals(short.walletAvailable.minor, 0);
});
