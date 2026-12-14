import { assertEquals, assertStringIncludes } from "@std/assert";
import { formatMoney, type FundingCharge, type StageFundingQuote } from "@projective/types/finance";
import { stageFundingPlan, stageLockSentence } from "./stage-funding.ts";
import { test } from "@projective/testing";

function quote(over: Partial<StageFundingQuote> = {}): StageFundingQuote {
	return {
		projectId: "00000000-0000-4000-8000-000000000001",
		stageId: "00000000-0000-4000-8000-000000000002",
		stageName: "Discovery",
		stageStatus: "open",
		fundable: true,
		ticketCount: 3,
		unpricedCount: 0,
		amountMinor: 120_000,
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
	return {
		charge: { ...amount, quote: null },
		listed: amount,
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
	const short = quote({ walletBalanceMinor: 119_999 });
	assertEquals(stageFundingPlan(short, charge(short, false)).methods, ["card"]);
	const exact = quote({ walletBalanceMinor: 120_000 });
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
		minor: 120_000,
		currency: "USD",
		display: formatMoney(120_000, "USD"),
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
