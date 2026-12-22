import { assertEquals } from "@std/assert";
import type { FundingStatus } from "@projective/types/finance";
import {
	draftStep,
	fundingAction,
	fundingAskSentence,
	fundingSentence,
	fundingTagState,
	prepaidPriceHint,
	prepaidRefundNotice,
	prepaidSentence,
	previewFunding,
	previewPrepaidStages,
} from "./funding-ui.ts";
import { test } from "@projective/testing";

/*
 * The funding line tells a client to pay and a freelancer whether to start. The copy and the one
 * control are the contract, so each state's sentence and action is pinned here.
 */

function f(over: Partial<FundingStatus> = {}): FundingStatus {
	return {
		state: "needs_funding",
		amountMinor: 45000,
		currency: "USD",
		amountLabel: "$450",
		canStart: false,
		nextAction: "fund",
		reason: null,
		...over,
	};
}

const line = (funding: FundingStatus, side: "client" | "provider" = "client", extra = {}) =>
	fundingSentence({ funding, side, freelancer: "Ana", dateLabel: null, ...extra });

test("client copy, one sentence per state", () => {
	assertEquals(
		line(f({ state: "draft", nextAction: "describe" })),
		"Add a description to make this payable.",
	);
	assertEquals(line(f()), "Fund $450, service fee included, so Ana can start.");
	assertEquals(
		line(f({ state: "draft", nextAction: "fund" }), "client", { freelancer: null }),
		"Fund $450, service fee included, so work can start.",
	);
	assertEquals(
		line(f({ amountMinor: null, amountLabel: null })),
		"Fund the full amount so Ana can start.",
	);
	assertEquals(
		line(f({ state: "processing", nextAction: "await_payment" })),
		"Payment processing…",
	);
	assertEquals(
		line(f({ state: "funded", nextAction: "start_work" })),
		"$450 held in escrow. Ana can start.",
	);
	assertEquals(
		line(f({ state: "in_progress", nextAction: "submit" }), "client", { dateLabel: "Oct 3" }),
		"Work started Oct 3. $450 held, released when you approve.",
	);
	assertEquals(
		line(f({ state: "in_review", nextAction: "review" })),
		"Review the delivery to release $450.",
	);
	assertEquals(
		line(f({ state: "released", nextAction: "none" }), "client", { dateLabel: "Oct 9" }),
		"Paid $450 on Oct 9.",
	);
	assertEquals(
		line(f({ state: "failed", nextAction: "retry_payment", reason: "Spending limit reached." })),
		"Payment didn't lock: Spending limit reached. The money is in your wallet.",
	);
});

test("a ticket paid ahead of its claim asks the client for nothing", () => {
	const ahead = f({
		state: "draft",
		nextAction: "none",
		reason: "Paid for — the escrow is held when a freelancer claims it.",
	});
	assertEquals(line(ahead), "Paid for — the escrow is held when a freelancer claims it.");
	assertEquals(fundingAction(ahead, "client"), null);
});

test("freelancer copy: wait until funded, then start", () => {
	assertEquals(line(f(), "provider"), "Waiting for the client to fund this. Don't start yet.");
	assertEquals(
		line(f({ state: "processing" }), "provider"),
		"Waiting for the client to fund this. Don't start yet.",
	);
	assertEquals(line(f({ state: "funded", canStart: true }), "provider"), "Funded. You can start.");
});

test("freelancer copy names the price less their commission, never the client's service fee (#764)", () => {
	assertEquals(
		line(f({ state: "in_review", nextAction: "none" }), "provider"),
		"Delivered. $450, less your commission, releases when the client approves.",
	);
	assertEquals(
		line(f({ state: "released", nextAction: "none" }), "provider", { dateLabel: "Oct 9" }),
		"Paid $450, less your commission, on Oct 9.",
	);
});

test("one control per state, and a blocked Start explains itself", () => {
	assertEquals(fundingAction(f(), "client"), "fund");
	assertEquals(fundingAction(f({ state: "in_review", nextAction: "review" }), "client"), "review");
	assertEquals(
		fundingAction(f({ state: "failed", nextAction: "retry_payment" }), "client"),
		"retry",
	);
	assertEquals(fundingAction(f({ state: "funded", nextAction: "start_work" }), "client"), null);
	assertEquals(fundingAction(f({ state: "funded", canStart: true }), "provider"), "start");
	assertEquals(fundingAction(f(), "provider"), "start-blocked");
	assertEquals(fundingAction(f({ state: "in_review" }), "provider"), null);
});

test("a priced ticket nobody has bought is tagged Needs funding; Draft keeps meaning not payable", () => {
	assertEquals(fundingTagState(f({ state: "draft", nextAction: "fund" })), "needs_funding");
	assertEquals(fundingTagState(f({ state: "draft", nextAction: "describe" })), "draft");
	assertEquals(fundingTagState(f({ state: "funded", nextAction: "start_work" })), "funded");
});

test("the dev preview forces a state but keeps the real amount", () => {
	const forced = previewFunding(f(), "funded");
	assertEquals([forced.state, forced.canStart, forced.amountLabel], ["funded", true, "$450"]);
	assertEquals(previewFunding(f(), "auto"), f());
});

test("O·WP6 L-08: the money sentence states the server's ask, each currency's total apart", () => {
	const fmt = (minor: number, currency: string) => `${currency} ${minor}`;
	assertEquals(fundingAskSentence(null, fmt), null);
	assertEquals(fundingAskSentence({ count: 0, ids: [], totals: [] }, fmt), null);
	assertEquals(
		fundingAskSentence(
			{ count: 1, ids: ["a"], totals: [{ currency: "GBP", amountMinor: 100 }] },
			fmt,
		),
		"1 ticket needs GBP 100, service fee included, to start.",
	);
	assertEquals(
		fundingAskSentence({
			count: 3,
			ids: ["a", "b", "c"],
			totals: [{ currency: "GBP", amountMinor: 100 }, { currency: "EUR", amountMinor: 50 }],
		}, fmt),
		"3 tickets need GBP 100 and EUR 50, service fees included, to start.",
	);
	assertEquals(
		fundingAskSentence({ count: 2, ids: ["a", "b"], totals: [] }, fmt, "work"),
		"2 tickets need funding before work can start.",
	);
});

test("business billing variants: auto-funded from wallet, and the invoice date on a release", () => {
	assertEquals(
		line(f({ state: "funded", nextAction: "start_work", autoFunded: true })),
		"Auto-funded from wallet: $450 held in escrow. Ana can start.",
	);
	assertEquals(
		line(f({ state: "released", nextAction: "none", invoiceOn: "Nov 15" }), "client", {
			dateLabel: "Oct 2",
		}),
		"Paid $450 on Oct 2. Will be invoiced on Nov 15.",
	);
	// The provider's line is about starting, not about how the client paid.
	assertEquals(
		line(f({ state: "funded", nextAction: "start_work", autoFunded: true }), "provider"),
		"Funded. You can start.",
	);
});

test("a session seat speaks its own lifecycle: reserved → confirmed → released after the session", () => {
	const seat = (funding: FundingStatus, side: "client" | "provider" = "client") =>
		fundingSentence({
			funding,
			side,
			freelancer: null,
			dateLabel: null,
			kind: "session",
			sessionTerms: { joinLeadMinutes: 10, payoutHours: 24 },
		});
	assertEquals(seat(f()), "Seat reserved, pay to confirm.");
	assertEquals(
		seat(f({ state: "funded", nextAction: "none" })),
		"Confirmed, join link opens 10 min before.",
	);
	// The 24 hours after a session are its review window, then the pending days (Decision #343, C2 (c)).
	assertEquals(
		seat(f({ state: "in_review", nextAction: "none" })),
		"Session ended. $450 is in its 24-hour review window: report a no-show before it closes.",
	);
	assertEquals(
		seat(f({ state: "released", nextAction: "none" })),
		"Released to the provider after its 24-hour review window.",
	);
	assertEquals(
		seat(f({ state: "in_review", nextAction: "none" }), "provider"),
		"Session ended. $450 is in its 24-hour review window, then 7 days pending.",
	);
	assertEquals(
		seat(f({ state: "released", nextAction: "none" }), "provider"),
		"Released after its 24-hour review window, less your commission. Now 7 days pending before it's available.",
	);
	assertEquals(
		seat(f({ state: "funded", nextAction: "none" }), "provider"),
		"Confirmed. $450 held until 24h after the session.",
	);
	assertEquals(seat(f(), "provider"), "Seat reserved. Waiting for the attendee to pay.");
	// The terms are the platform's figures, not hard-coded copy.
	assertEquals(
		fundingSentence({
			funding: f({ state: "funded", nextAction: "none" }),
			side: "client",
			freelancer: null,
			dateLabel: null,
			kind: "session",
			sessionTerms: { joinLeadMinutes: 5, payoutHours: 48 },
		}),
		"Confirmed, join link opens 5 min before.",
	);
});

test("a Draft ticket offers its next step; a payable, prepaid or later one offers none", () => {
	assertEquals(draftStep(f({ state: "draft", nextAction: "describe" })), "describe");
	assertEquals(draftStep(f({ state: "draft", nextAction: "set_price" })), "price");
	assertEquals(draftStep(f({ state: "draft", nextAction: "fund" })), null);
	assertEquals(draftStep(f({ state: "draft", nextAction: "none" })), null);
	assertEquals(draftStep(f({ state: "needs_funding", nextAction: "fund" })), null);
});

test("prepaid later stages are named in one sentence (Decision #430)", () => {
	assertEquals(prepaidSentence([]), null);
	assertEquals(prepaidSentence(["Design"]), "Design is prepaid.");
	assertEquals(prepaidSentence(["Design", "Build"]), "Design and Build are prepaid.");
	assertEquals(prepaidSentence(["Design", "Build", "QA"]), "Design, Build and QA are prepaid.");
});

test("the prepaid-stage preview replaces the real ids only when forced", () => {
	assertEquals(previewPrepaidStages(["b"], "auto", ["b", "c"]), ["b"]);
	assertEquals(previewPrepaidStages(undefined, undefined, ["b"]), []);
	assertEquals(previewPrepaidStages(["b"], "none", ["b", "c"]), []);
	assertEquals(previewPrepaidStages([], "later", ["b", "c"]), ["b", "c"]);
	assertEquals(previewPrepaidStages([], "some", ["b", "c"]), ["b"]);
	assertEquals(previewPrepaidStages(["c"], "some", []), []);
});

test("a refunded prepaid stage is named with what came back, or the refusal (Decision #556)", () => {
	const card = { stages: [{ stageId: "b", name: "Build" }] } as Parameters<
		typeof prepaidRefundNotice
	>[0];
	assertEquals(
		prepaidRefundNotice(card, "b", {
			ok: true,
			data: { refund: { amount: { display: "US$600.00" } } },
		}),
		"US$600.00 for Build is back in your wallet.",
	);
	assertEquals(
		prepaidRefundNotice(card, "b", { ok: false, message: "This stage isn't prepaid." }),
		"This stage isn't prepaid.",
	);
	assertEquals(
		prepaidRefundNotice(card, "x", { ok: false }),
		"The prepayment for that stage couldn't be refunded. Nothing moved.",
	);
});

test("the stage editor says how many tickets keep the price they prepaid at (Decision #556)", () => {
	assertEquals(prepaidPriceHint(undefined), null);
	assertEquals(prepaidPriceHint(0), null);
	assertEquals(prepaidPriceHint(1), "1 ticket prepaid here keeps the price it was bought at.");
	assertEquals(prepaidPriceHint(3), "3 tickets prepaid here keep the price they were bought at.");
});
