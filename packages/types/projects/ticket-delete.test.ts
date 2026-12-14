import { assertEquals } from "@std/assert";
import { type BoardCard, cardHistoryFacts, ticketHasHistory } from "./board.ts";
import { test } from "@projective/testing";

/**
 * What Delete does to a stub card (PM-WP4b): the card's own facts through the TS mirror of
 * `projects.fn_ticket_has_history`. A card without history is deleted; any other is archived.
 */
type CardFacts = Parameters<typeof cardHistoryFacts>[0];

const pristine = (over: Partial<CardFacts> = {}): CardFacts => ({
	claimed: false,
	claimedAt: null,
	escrowHeld: false,
	paymentScope: "unpaid",
	payments: [],
	submissions: [],
	status: "backlog",
	frozen: false,
	funding: null,
	...over,
});

const deletes = (over: Partial<CardFacts> = {}) =>
	!ticketHasHistory(cardHistoryFacts(pristine(over)));

const funding = (
	state: NonNullable<BoardCard["funding"]>["state"],
	nextAction: NonNullable<BoardCard["funding"]>["nextAction"],
): BoardCard["funding"] => ({
	state,
	nextAction,
	amountMinor: 45_000,
	currency: "USD",
	amountLabel: "$450.00",
	canStart: false,
	reason: null,
});

test("a ticket nothing has happened to is deleted", () => {
	assertEquals(deletes(), true);
	assertEquals(deletes({ funding: funding("draft", "describe") }), true);
	assertEquals(deletes({ funding: funding("needs_funding", "fund") }), true);
});

test("a claimed, held, paid or submitted-against ticket is archived, never deleted", () => {
	assertEquals(deletes({ claimed: true }), false);
	assertEquals(deletes({ claimedAt: "2026-11-01T10:00:00Z" }), false);
	assertEquals(deletes({ escrowHeld: true }), false);
	assertEquals(deletes({ paymentScope: "full" }), false);
	assertEquals(deletes({ status: "completed" }), false);
	assertEquals(deletes({ frozen: true }), false);
});

test("a ticket paid ahead or with a purchase in flight has history", () => {
	assertEquals(deletes({ funding: funding("draft", "none") }), false);
	assertEquals(deletes({ funding: funding("processing", "await_payment") }), false);
	assertEquals(deletes({ funding: funding("funded", "start_work") }), false);
	assertEquals(deletes({ funding: funding("failed", "retry_payment") }), false);
});
