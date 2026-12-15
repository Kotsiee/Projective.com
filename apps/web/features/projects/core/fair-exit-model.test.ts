import { assert, assertEquals, assertFalse } from "@std/assert";
import {
	FAIR_EXIT_TIERS,
	type FairExitFloor,
	type FairExitPreview,
	type FairExitQuote,
	type FairExitState,
	FairExitStateSchema,
	type FairExitTier,
	type TicketFairExitPreview,
} from "../types/projects-types.ts";
import {
	blockedText,
	canConfirmFairExit,
	canSendContest,
	contestInvitation,
	contestWindowSentence,
	defaultFairExitTier,
	devFairExitState,
	FAIR_EXIT_BASIS_TEXT,
	FAIR_EXIT_TIER_OPTIONS,
	fairExitConsequences,
	fairExitWindowFacts,
	offeredTierOptions,
	offeredTiers,
	parseFairExitTier,
	parseForcedFloor,
	parseForcedWindow,
	quoteFor,
	raisedMoreText,
	raisedTickets,
	ticketBlockedText,
	withForcedFloors,
	withForcedTicketFloor,
} from "./fair-exit-model.ts";
import { test } from "@projective/testing";

/*
 * The Fair Exit confirmations (Decisions #198, #594) render server figures and decide only which
 * tiers to offer, which quote to show, which tickets a floor holds up and when the confirm may fire.
 * A wrong answer here would offer a tier the floor already passes, show one tier's money under
 * another tier's label, or let a refused exit be sent.
 */

// #region Fixtures
/** A hold settled at `tier`, in round figures no fee rule is read from. */
function quote(tier: FairExitTier): FairExitQuote {
	return {
		tier,
		ticketCount: 2,
		raisedCount: 0,
		freelancerPaidCents: tier * 100,
		feeCents: tier,
		serviceFeeCents: tier,
		clientRefundedCents: 10000 - tier * 100,
		freelancerPaidLabel: `$${tier}.00`,
		feeLabel: `$0.${tier}`,
		serviceFeeLabel: `$0.${tier}`,
		clientRefundedLabel: `$${100 - tier}.00`,
	};
}

function preview(over: Partial<FairExitPreview> = {}): FairExitPreview {
	return {
		stageId: "stg-1",
		stageName: "Brand system",
		currency: "USD",
		exitable: true,
		blocked: null,
		heldCents: 10000,
		heldLabel: "$100.00",
		prepaidCents: 0,
		prepaidLabel: "$0.00",
		ticketsToCancel: 2,
		floors: [],
		lowestFloor: 0,
		contestHours: 48,
		tiers: FAIR_EXIT_TIERS.map(quote),
		...over,
	};
}

function floor(
	title: string,
	floorTier: 0 | 50 | 100,
	basis: FairExitFloor["basis"],
): FairExitFloor {
	return { ticketId: crypto.randomUUID(), ticketTitle: title, floorTier, basis };
}

function ticketPreview(over: Partial<TicketFairExitPreview> = {}): TicketFairExitPreview {
	return {
		ticketId: "tkt-1",
		ticketTitle: "Mobile companion screens",
		stageName: "Build",
		currency: "USD",
		exitable: true,
		blocked: null,
		heldCents: 10000,
		heldLabel: "$100.00",
		floorTier: 50,
		basis: "elapsed_mid",
		lowestFloor: 50,
		contestHours: 48,
		tiers: FAIR_EXIT_TIERS.map(quote),
		...over,
	};
}

const NOW = Date.parse("2026-11-28T12:00:00Z");

function state(over: Partial<FairExitState> = {}): FairExitState {
	return { ...devFairExitState("open", { side: "payee", currency: "USD", now: NOW }), ...over };
}
// #endregion

// #region Tiers
test("the switch can name all five tiers the doors accept", () => {
	assertEquals(FAIR_EXIT_TIER_OPTIONS.map((o) => parseFairExitTier(o.value)), [0, 25, 50, 75, 100]);
	assertEquals(FAIR_EXIT_TIER_OPTIONS.map((o) => o.label), ["0%", "25%", "50%", "75%", "100%"]);
});

test("offers only tiers at or above the floor", () => {
	assertEquals(offeredTiers(0), [0, 25, 50, 75, 100]);
	assertEquals(offeredTiers(50), [50, 75, 100]);
	assertEquals(offeredTiers(100), [100]);
	assertEquals(offeredTierOptions(50).map((o) => o.value), ["50", "75", "100"]);
	for (const lowest of [0, 50, 100] as const) {
		for (const tier of offeredTiers(lowest)) assert(tier >= lowest, `${tier} under ${lowest}`);
	}
});

test("the confirmation opens on the lowest tier it offers", () => {
	assertEquals(defaultFairExitTier(0), 0);
	assertEquals(defaultFairExitTier(50), 50);
	assertEquals(defaultFairExitTier(100), 100);
});

test("only the five tier values parse", () => {
	assertEquals(parseFairExitTier("0"), 0);
	assertEquals(parseFairExitTier("25"), 25);
	assertEquals(parseFairExitTier(["75"]), 75);
	assertEquals(parseFairExitTier("100"), 100);
	for (const bad of ["", "40", "101", "50%", null, undefined, []]) {
		assertEquals(parseFairExitTier(bad as string | null), null, String(bad));
	}
});

test("the quote shown is the chosen tier's own, never a neighbour's", () => {
	const p = preview({ tiers: [quote(75), quote(25), quote(50), quote(100), quote(0)] });
	assertEquals(quoteFor(p, 25)?.freelancerPaidLabel, "$25.00");
	assertEquals(quoteFor(p, 75)?.clientRefundedLabel, "$25.00");
	assertEquals(quoteFor(p, 0)?.freelancerPaidLabel, "$0.00");
	assertEquals(quoteFor(null, 50), null);
	assertEquals(quoteFor(p, null), null);
	assertEquals(quoteFor(ticketPreview(), 100)?.clientRefundedLabel, "$0.00");
});

test("the confirm fires only on an exitable preview, a quoted tier at or above the floor, nothing in flight", () => {
	assertEquals(canConfirmFairExit(preview(), 50, false), true);
	assertEquals(canConfirmFairExit(preview(), 0, false), true);
	assertEquals(canConfirmFairExit(preview(), 50, true), false);
	assertEquals(canConfirmFairExit(preview(), null, false), false);
	assertEquals(canConfirmFairExit(null, 50, false), false);
	assertEquals(
		canConfirmFairExit(preview({ exitable: false, blocked: "settled" }), 50, false),
		false,
	);
	assertEquals(
		canConfirmFairExit(preview({ tiers: [quote(25), quote(75), quote(75)] }), 50, false),
		false,
	);
	assertEquals(
		canConfirmFairExit(preview({ lowestFloor: 50 }), 25, false),
		false,
		"under the floor",
	);
	assertEquals(canConfirmFairExit(ticketPreview(), 50, false), true);
	assertEquals(canConfirmFairExit(ticketPreview({ lowestFloor: 100 }), 75, false), false);
});
// #endregion

// #region Floors
test("raised tickets are listed only when their floor is above the tier", () => {
	const floors = [
		floor("Mobile companion screens", 100, "final_submission"),
		floor("Brand audit", 50, "elapsed_mid"),
		floor("Kickoff notes", 0, "nothing_delivered"),
	];
	assertEquals(raisedTickets(floors, 0).lines.map((l) => l.title), [
		"Mobile companion screens",
		"Brand audit",
	]);
	assertEquals(raisedTickets(floors, 50).lines, [{
		ticketId: floors[0].ticketId,
		title: "Mobile companion screens",
		settles: "settles at 100%",
		reason: "a submission is waiting for review",
	}]);
	assertEquals(raisedTickets(floors, 75).lines.length, 1);
	assertEquals(raisedTickets(floors, 100).lines, [], "nothing settles above 100%");
	assertEquals(raisedTickets(floors, null).lines, []);
});

test("an unclaimed prepaid ticket is never listed as raised, and a long list is capped", () => {
	assertEquals(raisedTickets([floor("Prepaid", 0, "unclaimed_prepaid")], 0).lines, []);
	const many = Array.from(
		{ length: 9 },
		(_, i) => floor(`Ticket ${i}`, 100, "accepted_submission"),
	);
	const raised = raisedTickets(many, 25);
	assertEquals(raised.lines.length, 6);
	assertEquals(raised.more, 3);
	assertEquals(raisedMoreText(raised.more), "3 more tickets settle higher");
	assertEquals(raisedMoreText(1), "1 more ticket settles higher");
	assertEquals(raisedMoreText(0), null);
});

test("every floor basis has a sentence for the client", () => {
	assertEquals(FAIR_EXIT_BASIS_TEXT.elapsed_mid, "half the time has passed");
	assertEquals(FAIR_EXIT_BASIS_TEXT.final_submission, "a submission is waiting for review");
	assertEquals(FAIR_EXIT_BASIS_TEXT.unclaimed_prepaid, "nobody claimed it — refunded whole");
	for (const text of Object.values(FAIR_EXIT_BASIS_TEXT)) assert(text.length > 0);
});

test("the contest window sentence names its length and when the refund arrives", () => {
	const text = contestWindowSentence(48);
	assert(text.includes("48 hours"));
	assert(text.includes("contest the tier"));
	assert(text.includes("refund arrives when that window closes"));
	assert(contestWindowSentence(1).includes("1 hour "));
	assert(contestWindowSentence(48, "the provider").includes("so the provider can contest"));
});

test("a forced dev floor stands in for every ticket's floor; auto keeps the server's", () => {
	assertEquals(parseForcedFloor("auto"), null);
	assertEquals(parseForcedFloor(undefined), null);
	assertEquals(parseForcedFloor("50"), 50);
	assertEquals(parseForcedFloor("100"), 100);
	assertEquals(parseForcedFloor("75"), null);
	const p = preview({ floors: [floor("A", 0, "nothing_delivered")] });
	assertEquals(withForcedFloors(p, null), p);
	const forced = withForcedFloors(p, 100);
	assertEquals(forced.lowestFloor, 100);
	assertEquals(forced.floors[0].floorTier, 100);
	assertEquals(forced.tiers, p.tiers, "the figures stay the server's");
	const t = withForcedTicketFloor(ticketPreview(), 0);
	assertEquals([t.floorTier, t.lowestFloor, t.basis], [0, 0, "nothing_delivered"]);
});
// #endregion

// #region Blocked
test("a blocked stage says why in words, per reason", () => {
	assertEquals(blockedText("settled").includes("already settled"), true);
	assertEquals(blockedText("nothing_held").includes("Nothing is held"), true);
});

test("a blocked ticket says why in words, per reason", () => {
	assert(ticketBlockedText("settled").includes("already settled"));
	assert(ticketBlockedText("window_open").includes("contest window closes"));
	assert(ticketBlockedText("no_stage").includes("not on a stage"));
	assert(ticketBlockedText("nothing_held").includes("Nothing is held"));
	assert(ticketBlockedText("dispute").includes("dispute is open"));
});
// #endregion

// #region Contest window
test("an open window reads its tier, the freelancer's pay and when it settles", () => {
	const facts = fairExitWindowFacts(state());
	assertEquals(facts.map((f) => f.text), [
		"Ended under Fair Exit",
		"settles at 50%",
		"$880 to the freelancer",
		"on 30 Nov, 06:00 UTC",
	]);
	assert(facts.slice(1).every((f) => f.tabular), "every figure is tabular");
});

test("a contested window names who settles it; a settled one what it settled at", () => {
	assertEquals(fairExitWindowFacts(state({ status: "contested" })).map((f) => f.text), [
		"Ended under Fair Exit",
		"a Projective auditor or an offer you both accept settles it",
	]);
	assertEquals(fairExitWindowFacts(state({ status: "settled" }))[1].text, "settled at 50%");
	assertEquals(
		fairExitWindowFacts(state({ status: "settled", disputeId: crypto.randomUUID() }))[1].text,
		"settled through its dispute",
	);
});

test("only the payee inside the window is invited to contest", () => {
	assert(contestInvitation(state())?.includes("until 30 Nov, 06:00 UTC"));
	assertEquals(contestInvitation(state({ canContest: false })), null);
});

test("the dev window is a valid state on the reader's side; only an open payee's may be contested", () => {
	for (const kind of ["open", "contested", "settled"] as const) {
		for (const side of ["payer", "payee"] as const) {
			const s = devFairExitState(kind, { side, currency: "GBP", now: NOW });
			assert(FairExitStateSchema.safeParse(s).success, `${kind} ${side}`);
			assertEquals(s.status, kind);
			assertEquals(s.side, side);
			assertEquals(s.canContest, kind === "open" && side === "payee");
		}
	}
	assert(
		Date.parse(devFairExitState("settled", { side: "payer", currency: "GBP", now: NOW }).endsAt) <
			NOW,
	);
	// £2,000.00 at 50%: £1,000.00 earned less 12%, and half of the £50.00 service fee back with the rest.
	const gbp = devFairExitState("open", { side: "payee", currency: "GBP", now: NOW });
	assertEquals([gbp.freelancerPaidCents, gbp.feeCents, gbp.clientRefundedCents], [
		88_000,
		12_000,
		102_500,
	]);
	assertEquals(parseForcedWindow("none"), "none");
	assertEquals(parseForcedWindow("contested"), "contested");
	assertEquals(parseForcedWindow("auto"), null);
	assertEquals(parseForcedWindow("bogus"), null);
});

test("a contest needs a statement of 1 to 4,000 characters and nothing in flight", () => {
	assert(canSendContest("The screens were delivered.", false));
	assertFalse(canSendContest("   ", false));
	assertFalse(canSendContest("Delivered.", true));
	assertFalse(canSendContest("x".repeat(4001), false));
	assert(canSendContest("x".repeat(4000), false));
});
// #endregion

test("the consequences name the tickets that close and the prepaid money that returns", () => {
	assertEquals(fairExitConsequences(preview({ ticketsToCancel: 0 })), []);
	assertEquals(fairExitConsequences(preview({ ticketsToCancel: 1 })), [
		"1 open ticket on this stage will be cancelled",
	]);
	assertEquals(
		fairExitConsequences(preview({ ticketsToCancel: 3, prepaidCents: 500, prepaidLabel: "$5.00" })),
		[
			"3 open tickets on this stage will be cancelled",
			"$5.00 prepaid for unclaimed tickets comes back in full",
		],
	);
});
