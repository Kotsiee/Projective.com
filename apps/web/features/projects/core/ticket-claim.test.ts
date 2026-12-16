import { assertEquals, assertStrictEquals } from "@std/assert";
import { type BoardCard, BoardCardSchema, type BoardStageRef } from "@projective/types/projects";
import {
	CLAIM_PAUSED_LINE,
	claimOfferOf,
	providerSeatIds,
	readClaimOutcome,
	withClaimPause,
} from "./ticket-claim.ts";
import { test } from "@projective/testing";

/**
 * The one Claim rule every ticket surface asks (Decision #751 flag (c)): the board, the Timeline (a
 * One-Off's board) and the `?tkv=` standalone ticket. A bought One-Off's master ticket is the case
 * that motivated it — one ticket over every milestone, unclaimed at checkout (#466), seen only on a
 * timeline — so it is the fixture here.
 */

// #region Fixtures
function stage(id: string, order: number, over: Partial<BoardStageRef> = {}): BoardStageRef {
	return {
		id,
		slug: `stg-${id}`,
		name: `Milestone ${order + 1}`,
		order,
		status: "active",
		display: { status: "in_progress", blocked: false },
		locked: false,
		description: "",
		unitPriceCents: 80_000,
		members: [],
		ticketCount: 1,
		funding: null,
		assignmentMode: "open_pull",
		chainReaction: true,
		startAt: null,
		endAt: null,
		dependsOnStageId: null,
		waitingFor: null,
		opensAt: null,
		...over,
	};
}

/** A One-Off's three milestones: the first open, the next two waiting for it. */
const MILESTONES = [stage("m1", 0), stage("m2", 1), stage("m3", 2)];

/** The master ticket as checkout leaves it: on milestone 1, described, funded, nobody on it. */
function masterTicket(over: Partial<BoardCard> = {}): BoardCard {
	return BoardCardSchema.parse({
		id: "00000000-0000-4000-8000-000000000001",
		title: "Landing page in a week",
		description: "The buyer's brief",
		hasDescription: true,
		status: "todo",
		stageId: "m1",
		assignee: null,
		claimed: false,
		escrowHeld: true,
		priority: "normal",
		dueDate: null,
		dueLabel: null,
		budgetCents: 80_000,
		budgetLabel: null,
		commentCount: 0,
		attachmentCount: 0,
		checklistDone: 0,
		checklistTotal: 0,
		stages: [],
		updatedAt: "2026-12-11T00:00:00.000Z",
		dateLabel: "Dec 11",
		sortOrder: 0,
		...over,
	});
}

const SELLER = { isClient: false, simulated: false, stageAssigned: true };
const BUYER = { isClient: true, simulated: false, stageAssigned: true };
/** The seller's seat on every milestone, as `fn_buy_scoped_service` writes it (#427). */
const SEATS = ["m1", "m2", "m3"];

function offer(card: BoardCard, over: Partial<Parameters<typeof claimOfferOf>[1]> = {}) {
	return claimOfferOf(card, {
		...SELLER,
		stages: MILESTONES,
		seatedStageIds: SEATS,
		...over,
	});
}

/** The milestones with the seller's overdue, unsent work on the first. */
const PAUSED = [stage("m1", 0, { claimPaused: true }), stage("m2", 1), stage("m3", 2)];
// #endregion

// #region Seats
test("a provider's seats are the server's list; a client seat has none", () => {
	assertEquals(providerSeatIds(SELLER, MILESTONES, SEATS), SEATS);
	assertEquals(providerSeatIds(BUYER, MILESTONES, SEATS), []);
});

test("under persona preview the simulated assignment stands in for the server's list", () => {
	const preview = { isClient: false, simulated: true, stageAssigned: true };
	assertEquals(providerSeatIds(preview, MILESTONES, []), ["m1", "m2", "m3"]);
	assertEquals(providerSeatIds({ ...preview, stageAssigned: false }, MILESTONES, SEATS), []);
});
// #endregion

// #region The offer
test("#751 (c): a bought One-Off's seller is offered Claim on its unclaimed master ticket", () => {
	assertEquals(offer(masterTicket()), "open");
});

test("the buyer is never offered Claim, nor a provider with no seat on the milestone", () => {
	assertEquals(offer(masterTicket(), { ...BUYER }), "none");
	assertEquals(offer(masterTicket(), { seatedStageIds: ["m2", "m3"] }), "none");
});

test("once claimed or withdrawn by the server, Claim is gone", () => {
	assertEquals(offer(masterTicket({ claimed: true })), "none");
	assertEquals(offer(masterTicket({ claimable: false })), "none");
});
// #endregion

// #region The overdue pause (Decision #769)
test("overdue work on the stage pauses Claim there, and only there", () => {
	assertEquals(offer(masterTicket(), { stages: PAUSED }), "paused");
	assertEquals(offer(masterTicket({ stageId: "m2" }), { stages: PAUSED }), "open");
});

test("the server leaves a paused stage's tickets out of claimable, and the pause still says why", () => {
	assertEquals(offer(masterTicket({ claimable: false }), { stages: PAUSED }), "paused");
});

test("a ticket the client pinned to the viewer keeps its Accept through the pause", () => {
	const manual = PAUSED.map((s) => ({ ...s, assignmentMode: "manual" as const }));
	assertEquals(offer(masterTicket({ pinnedToViewer: true }), { stages: manual }), "open");
	assertEquals(offer(masterTicket(), { stages: manual }), "none");
});

test("the pause is said only where Claim would have stood", () => {
	const at = { stages: PAUSED };
	assertEquals(offer(masterTicket(), { ...at, ...BUYER }), "none");
	assertEquals(offer(masterTicket(), { ...at, seatedStageIds: [] }), "none");
	assertEquals(offer(masterTicket({ claimed: true }), at), "none");
	assertEquals(offer(masterTicket({ status: "backlog" }), at), "none");
	assertEquals(offer(masterTicket({ claimable: false, disputed: true }), at), "none");
});

test("the dev axis lays the pause over every stage, and auto hands back the same list", () => {
	assertStrictEquals(withClaimPause(PAUSED, "auto"), PAUSED);
	assertStrictEquals(withClaimPause(PAUSED, undefined), PAUSED);
	assertEquals(withClaimPause(MILESTONES, "on").map((s) => s.claimPaused), [true, true, true]);
	assertEquals(withClaimPause(PAUSED, "off").map((s) => s.claimPaused), [false, false, false]);
});

test("the line names what to do, in plain words", () => {
	assertEquals(
		CLAIM_PAUSED_LINE,
		"You have overdue work on this stage. Send it, then you can claim more here.",
	);
});
// #endregion

// #region The answer
const CLAIMED = masterTicket({ claimed: true, status: "todo" });

test("a claim that landed hands back the server's card and its sentence", () => {
	const outcome = readClaimOutcome({ ok: true, message: "Claimed.", data: { card: CLAIMED } });
	assertEquals(outcome, { kind: "claimed", card: CLAIMED, message: "Claimed." });
	assertEquals(readClaimOutcome({ ok: true, data: { card: CLAIMED } }), {
		kind: "claimed",
		card: CLAIMED,
		message: "Ticket claimed.",
	});
});

test("a first paid claim's deed ask is read before anything else", () => {
	const outcome = readClaimOutcome({
		ok: false,
		message: "Accept the IP Transfer Deed to claim paid work.",
		details: { reason: "legal_acceptance_required", document: "ip-transfer-deed", version: "1.0" },
	});
	assertEquals(outcome, {
		kind: "deed",
		ask: { reason: "legal_acceptance_required", document: "ip-transfer-deed", version: "1.0" },
	});
});

test("the earning gate keeps its fix link; one with no link is an ordinary refusal", () => {
	const gate = {
		reason: "payout_not_ready",
		actor: "self",
		href: "/settings?settings=payouts",
		members: null,
	};
	assertEquals(readClaimOutcome({ ok: false, details: gate }), {
		kind: "payout_gate",
		message: "Set up payouts to claim paid work.",
		href: "/settings?settings=payouts",
	});
	assertEquals(readClaimOutcome({ ok: false, message: "No.", details: { ...gate, href: null } }), {
		kind: "refused",
		message: "No.",
		needsFunding: false,
	});
});

test("a refused hold is flagged so the host re-reads the card it moved", () => {
	assertEquals(
		readClaimOutcome({ ok: false, message: "Needs funding.", errors: { ticket: "needs_funding" } }),
		{ kind: "refused", message: "Needs funding.", needsFunding: true },
	);
	assertEquals(readClaimOutcome({ ok: false }), {
		kind: "refused",
		message: "That ticket couldn't be claimed.",
		needsFunding: false,
	});
});

test("the door's own overdue refusal is shown in its own words", () => {
	const message =
		"You have overdue work on this stage. Send it before you claim another ticket here.";
	assertEquals(readClaimOutcome({ ok: false, message }), {
		kind: "refused",
		message,
		needsFunding: false,
	});
});
// #endregion
