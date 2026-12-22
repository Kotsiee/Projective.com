import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import {
	DEFAULT_SESSION_TERMS,
	type SeatCancelTerms,
	type SessionWorkspace,
} from "@projective/types/projects";
import { previewSeatCancel, seatCancelCopy } from "./seat-cancel-view.ts";
import { test } from "@projective/testing";

/**
 * The seat's Cancel states its outcome before the press (audit S-22; Decision #343, ruling C2 (b)).
 * The outcome is the server's (`fn_cancel_preview`); these pin that each one is worded as the prompt
 * names it, in the session's own terms, and that the dev preview only ever replaces what is stated.
 */

const NOW = Date.parse("2026-11-27T12:00:00Z");

function workspace(
	kind: "normal" | "group",
	terms: SeatCancelTerms | null,
	graceEndsAt: string | null = null,
): SessionWorkspace {
	return {
		projectId: "33333333-3333-4333-8333-333333333333",
		slug: "prj-abcdefghjk",
		kind,
		role: "attendee",
		terms: DEFAULT_SESSION_TERMS,
		cohorts: [],
		next: null,
		sittings: [],
		join: null,
		curriculum: [],
		funding: null,
		vote: null,
		proposal: null,
		presetEnded: false,
		claimable: null,
		reviewable: null,
		roomWanted: null,
		disputes: [],
		forfeits: [],
		bookings: [],
		membership: {
			id: "11111111-1111-4111-8111-111111111111",
			cohortId: "22222222-2222-4222-8222-222222222222",
			status: "active",
			seats: 1,
			cancel: terms ? { terms, graceEndsAt } : null,
			claimOpen: false,
		},
	};
}

test("seatCancelCopy — each outcome is stated before the press, in the session's terms", () => {
	assertEquals(seatCancelCopy(workspace("group", "refund"))?.outcome, "Full refund");
	const grace = seatCancelCopy(workspace("group", "grace", "2026-11-27T12:30:00.000Z"))!;
	assertEquals(grace.outcome, "Full refund: inside your hour's grace");
	assert(grace.detail.includes("Fri 27 Nov · 12:30 UTC"), grace.detail);
	assertEquals(
		seatCancelCopy(workspace("group", "forfeit"))?.outcome,
		"The provider keeps the payment",
	);
	assertEquals(
		seatCancelCopy(workspace("normal", "provider_moved"))?.outcome,
		"Full refund: the provider moved it",
	);
	assertEquals(seatCancelCopy(workspace("normal", "partial"))?.outcome, "Part refund");
	// A started cohort's dissenter (Decision #344 (f), Option A): the sessions still to come come back.
	const exit = seatCancelCopy(workspace("group", "dissent_exit"))!;
	assertEquals(exit.outcome, "Part refund: the provider moved a session");
	assert(exit.detail.includes("sessions still to come are refunded"), exit.detail);
	assertStrictEquals(exit.refunds, false);
	// A seat claimed through a link (Decision #522 (e)): nothing was paid, so nothing comes back.
	const returned = seatCancelCopy(workspace("group", "returned"))!;
	assertEquals(returned.outcome, "Nothing to refund: the seat goes back");
	assert(returned.detail.includes("hands it back to the person who shared it"), returned.detail);
	assertStrictEquals(returned.refunds, false);
	// A group seat and a 1-1 booking name themselves.
	assertEquals(seatCancelCopy(workspace("group", "refund"))?.action, "Cancel my seat");
	assertEquals(seatCancelCopy(workspace("normal", "refund"))?.action, "Cancel my booking");
});

test("seatCancelCopy — the figures are the platform's, never literals", () => {
	const ws = workspace("group", "grace");
	const longer = {
		...ws,
		terms: { ...DEFAULT_SESSION_TERMS, cancelNoticeHours: 36, lateBookingGraceMinutes: 90 },
	};
	const copy = seatCancelCopy(longer)!;
	assertEquals(copy.outcome, "Full refund: inside your 90-minute grace");
	assert(copy.detail.includes("36-hour notice"), copy.detail);
});

test("seatCancelCopy — nothing to cancel offers no control", () => {
	assertStrictEquals(seatCancelCopy(workspace("normal", "nothing")), null);
	assertStrictEquals(seatCancelCopy(workspace("group", null)), null);
	// The provider's own cancel of a started cohort's seat (Decision #795 (c)): never the attendee's.
	assertStrictEquals(seatCancelCopy(workspace("group", "provider_exit")), null);
	const cancelled = workspace("group", "refund");
	assertStrictEquals(
		seatCancelCopy({ ...cancelled, membership: { ...cancelled.membership!, status: "cancelled" } }),
		null,
	);
});

test("previewSeatCancel — the switcher replaces the stated outcome only, on an active seat", () => {
	const ws = workspace("group", "refund");
	assertStrictEquals(previewSeatCancel(ws, "auto", NOW), ws);
	assertEquals(previewSeatCancel(ws, "forfeit", NOW).membership?.cancel, {
		terms: "forfeit",
		graceEndsAt: null,
	});
	assertEquals(previewSeatCancel(ws, "refundable", NOW).membership?.cancel?.terms, "refund");
	assertEquals(
		previewSeatCancel(ws, "provider_moved", NOW).membership?.cancel?.terms,
		"provider_moved",
	);
	assertEquals(
		previewSeatCancel(ws, "dissent_exit", NOW).membership?.cancel?.terms,
		"dissent_exit",
	);
	assertEquals(
		previewSeatCancel(ws, "grace", NOW).membership?.cancel,
		{ terms: "grace", graceEndsAt: "2026-11-27T12:30:00.000Z" },
	);
	// The seat itself is the server's: its id and status never change.
	assertEquals(previewSeatCancel(ws, "forfeit", NOW).membership?.id, ws.membership?.id);
	const none = { ...ws, membership: null };
	assertStrictEquals(previewSeatCancel(none, "forfeit", NOW), none);
});
