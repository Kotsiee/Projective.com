import { assert, assertEquals } from "@std/assert";
import {
	type BoardCard,
	BoardCardSchema,
	type BoardStageRef,
	type WorkloadCapacity,
} from "@projective/types/projects";
import { claimOfferOf, providerSeatIds, readClaimOutcome } from "./ticket-claim.ts";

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
		maxConcurrentIntensity: null,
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
		intensity: "standard",
		workload: 1,
		dueDate: null,
		dueLabel: null,
		budgetCents: 80_000,
		budgetLabel: null,
		frozen: false,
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
		workload: null,
		...over,
	});
}

const LOAD: WorkloadCapacity = { current: 0, cap: 2, ticketCount: 0, stages: [] };
// #endregion

// #region Seats
Deno.test("a provider's seats are the server's list; a client seat has none", () => {
	assertEquals(providerSeatIds(SELLER, MILESTONES, SEATS), SEATS);
	assertEquals(providerSeatIds(BUYER, MILESTONES, SEATS), []);
});

Deno.test("under persona preview the simulated assignment stands in for the server's list", () => {
	const preview = { isClient: false, simulated: true, stageAssigned: true };
	assertEquals(providerSeatIds(preview, MILESTONES, []), ["m1", "m2", "m3"]);
	assertEquals(providerSeatIds({ ...preview, stageAssigned: false }, MILESTONES, SEATS), []);
});
// #endregion

// #region The offer
Deno.test("#751 (c): a bought One-Off's seller is offered Claim on its unclaimed master ticket", () => {
	assert(offer(masterTicket()).offered);
});

Deno.test("the buyer is never offered Claim, nor a provider with no seat on the milestone", () => {
	assert(!offer(masterTicket(), { ...BUYER }).offered);
	assert(!offer(masterTicket(), { seatedStageIds: ["m2", "m3"] }).offered);
});

Deno.test("once claimed, frozen or withdrawn by the server, Claim is gone", () => {
	assert(!offer(masterTicket({ claimed: true })).offered);
	assert(!offer(masterTicket({ frozen: true })).offered);
	assert(!offer(masterTicket({ claimable: false })).offered);
});

Deno.test("the load line rides the offer, and a cap the viewer's own gauge explains keeps Claim", () => {
	const roomy = offer(masterTicket(), { workload: LOAD });
	assert(roomy.offered);
	assert(roomy.load?.verdict.allowed);
	const full = offer(masterTicket({ claimable: false }), {
		workload: { ...LOAD, current: 2, ticketCount: 2 },
	});
	assert(full.offered, "Claim stays beside the cap's sentence (#550)");
	assertEquals(full.load?.verdict.allowed, false);
	assertEquals(offer(masterTicket(), { ...BUYER, workload: LOAD }).load, null);
});
// #endregion

// #region The answer
const CLAIMED = masterTicket({ claimed: true, status: "todo" });

Deno.test("a claim that landed hands back the server's card and its sentence", () => {
	const outcome = readClaimOutcome({ ok: true, message: "Claimed.", data: { card: CLAIMED } });
	assertEquals(outcome, { kind: "claimed", card: CLAIMED, message: "Claimed." });
	assertEquals(readClaimOutcome({ ok: true, data: { card: CLAIMED } }), {
		kind: "claimed",
		card: CLAIMED,
		message: "Ticket claimed.",
	});
});

Deno.test("a first paid claim's deed ask is read before anything else", () => {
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

Deno.test("the earning gate keeps its fix link; one with no link is an ordinary refusal", () => {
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

Deno.test("a refused hold is flagged so the host re-reads the card it moved", () => {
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
// #endregion
