import { assertEquals } from "@std/assert";
import {
	DisputeCaseSchema,
	disputeOfferSplit,
	DisputeQueueSchema,
} from "@projective/types/finance";
import {
	type RawDispute,
	type RawQueueItem,
	toDisputeCase,
	toDisputeQueue,
	toDisputeVaultRead,
	vaultFilesOf,
} from "./dispute-model.ts";
import { test } from "@projective/testing";

/*
 * finance.get_dispute → DisputeCase (Decision #212). A wrong mapping here would show a reader the wrong
 * side of a case, money in the wrong currency, or offer an action the database will refuse.
 */

// #region Fixtures
const ID = "11111111-1111-4111-8111-111111111111";
const FILE = "22222222-2222-4222-8222-222222222222";

function raw(over: Partial<RawDispute> = {}): RawDispute {
	return {
		id: ID,
		kind: "no_show",
		status: "resolved_split",
		role: "claimant",
		reason: "The provider did not join the session.",
		opened_at: "2026-10-13T10:00:00.000Z",
		respond_by: null,
		responded_at: "2026-10-13T11:00:00.000Z",
		escalated_at: "2026-10-13T11:00:00.000Z",
		resolved_at: "2026-10-13T12:00:00.000Z",
		resolution_notes: "Both accounts are credible.",
		resolved_by_operator: true,
		payee_share_bp: 2500,
		settlement: { payee_minor: 2375, fee_minor: 125, refund_minor: 7500, currency: "GBP" },
		audit: {
			verdict: "ambiguous",
			presence_outcome: "untracked",
			tracked: false,
			host_presence_pct: 0,
			claimant_presence_pct: 140,
			host_seconds: 120,
			claimant_seconds: -5,
			reconnects: 1,
			threshold_pct: 80,
			audited_at: "2026-10-13T10:30:00.000Z",
			timeline: [
				{ party: "host", action: "joined", at: "2026-10-13T10:00:00.000Z", how: "host_account" },
				{ party: "claimant", action: "left", at: "2026-10-13T10:20:00.000Z", how: "email" },
				{ party: "host", action: "teleported", at: "2026-10-13T10:21:00.000Z", how: "registrant" },
			],
		},
		amount_minor: 10000,
		currency: "GBP",
		project: { id: ID, slug: "prj-abcdefghjk" },
		sitting: {
			id: ID,
			slug: "ssn-abcdefghjk",
			title: "Kick-off",
			starts_at: "2026-10-13T08:00:00.000Z",
			ends_at: "2026-10-13T09:00:00.000Z",
		},
		messages: [
			{
				id: ID,
				party: "respondent",
				body: "I was there.",
				created_at: "2026-10-13T11:00:00.000Z",
				mine: false,
				files: [{ id: FILE, name: "shot.png", mime_type: "image/png", size_bytes: 10 }],
			},
			{
				id: FILE,
				party: "stranger",
				body: "?",
				created_at: "2026-10-13T11:00:00.000Z",
				mine: false,
				files: null,
			},
		],
		can_respond: false,
		can_escalate: false,
		can_resolve: false,
		...over,
	};
}
// #endregion

test("a ruling maps with its settlement, labels and the reader's side", () => {
	const d = toDisputeCase(raw());
	if (!d) throw new Error("expected a case");
	assertEquals(DisputeCaseSchema.safeParse(d).success, true);
	assertEquals(d.status, "resolved_split");
	assertEquals(d.role, "claimant");
	assertEquals(d.payeeShareBp, 2500);
	assertEquals(d.settlement?.payeeMinor, 2375);
	assertEquals(d.settlement?.refundMinor, 7500);
	assertEquals(d.settlement?.deferred, false);
	assertEquals(typeof d.settlement?.payeeLabel, "string");
	assertEquals(d.amountLabel.includes("100"), true);
	assertEquals(d.projectSlug, "prj-abcdefghjk");
});

test("the room's log keeps what it can read and marks an email match as weak", () => {
	const audit = toDisputeCase(raw())!.audit!;
	assertEquals(audit.timeline, [
		{ party: "host", action: "joined", at: "2026-10-13T10:00:00.000Z", weak: false },
		{ party: "claimant", action: "left", at: "2026-10-13T10:20:00.000Z", weak: true },
	]);
});

test("the audit is clamped and a statement from an unknown party is dropped", () => {
	const d = toDisputeCase(raw())!;
	assertEquals(d.audit?.claimantPresencePct, 100);
	assertEquals(d.audit?.verdict, "ambiguous");
	assertEquals(d.audit?.hostSeconds, 120);
	assertEquals(d.audit?.claimantSeconds, 0);
	assertEquals(d.audit?.reconnects, 1);
	assertEquals(d.messages.length, 1);
	assertEquals(d.messages[0].files[0], {
		id: FILE,
		name: "shot.png",
		mimeType: "image/png",
		sizeBytes: 10,
	});
});

test("a deferred or by-fact settlement keeps its flags", () => {
	const deferred = toDisputeCase(raw({
		status: "resolved_release",
		payee_share_bp: null,
		settlement: { deferred: true, payee_minor: 0, fee_minor: 0, refund_minor: 0, currency: "GBP" },
	}))!;
	assertEquals(deferred.settlement?.deferred, true);
	const byFact = toDisputeCase(raw({
		status: "resolved_refund",
		payee_share_bp: null,
		settlement: { by_fact: true, escrow_status: "refunded", currency: "GBP" },
	}))!;
	assertEquals(byFact.settlement?.byFact, true);
	assertEquals(byFact.settlement?.refundMinor, 0);
});

test("an unknown status or role, or no row, is not a case", () => {
	assertEquals(toDisputeCase(null), null);
	assertEquals(toDisputeCase(raw({ status: "resolved" })), null);
	assertEquals(toDisputeCase(raw({ role: "stranger" })), null);
});

test("a live case carries the actions the database offers", () => {
	const d = toDisputeCase(raw({
		status: "awaiting_response",
		role: "respondent",
		respond_by: "2026-10-15T10:00:00.000Z",
		resolved_at: null,
		resolution_notes: null,
		resolved_by_operator: false,
		payee_share_bp: null,
		settlement: null,
		can_respond: true,
		can_escalate: true,
	}))!;
	assertEquals(d.settlement, null);
	assertEquals([d.canRespond, d.canEscalate, d.canResolve], [true, true, false]);
});

test("a ticket case maps its ticket, its window and its offers (PROJECTS EX2)", () => {
	const OFFER = "33333333-3333-4333-8333-333333333333";
	const d = toDisputeCase(raw({
		kind: "ticket",
		status: "awaiting_response",
		role: "respondent",
		respond_by: "2026-11-26T10:00:00.000Z",
		resolved_at: null,
		resolution_notes: null,
		resolved_by_operator: false,
		payee_share_bp: null,
		settlement: null,
		audit: null,
		sitting: null,
		ticket: {
			id: ID,
			slug: "tkt-abcdefghjk",
			title: "Checkout redesign",
			stage_id: FILE,
			stage_name: "Design",
			claimant_side: "payer",
			window: "pending",
			fee_terms: {
				negotiated: false,
				min_minor: 100,
				tiers: [[100_000, 1200], [400_000, 1000], [null, 800]],
			},
			escrows: [
				// A release that came after £1,000.00 had already been released to this seller.
				{
					amount_minor: "40000",
					client_fee_minor: 1_400,
					position_minor: 100_000,
					charged_fee_minor: 4_000,
				},
				{
					amount_minor: 20_000,
					client_fee_minor: 700,
					position_minor: null,
					charged_fee_minor: null,
				},
			],
		},
		offers: [
			{
				id: OFFER,
				party: "claimant",
				payee_share_bp: 4000,
				note: null,
				created_at: "2026-11-24T10:00:00.000Z",
				accepted_at: null,
				mine: false,
				standing: true,
				can_accept: true,
				// 40% of each: £160.00 at 10% and £80.00 at 12%; the rest goes back with 60% of £21.00.
				payee_minor: 21_440,
				fee_minor: 2_560,
				refund_minor: 37_260,
			},
			{ ...({} as Record<string, never>), id: OFFER, party: "operator" } as never,
		],
		can_respond: true,
		can_escalate: true,
		can_offer: true,
	}))!;
	assertEquals(d.kind, "ticket");
	assertEquals(d.ticket?.claimantSide, "payer");
	assertEquals(d.ticket?.window, "pending");
	assertEquals(d.ticket?.feeTerms, {
		negotiated: false,
		minMinor: 100,
		tiers: [[100_000, 1200], [400_000, 1000], [null, 800]],
	});
	assertEquals(d.ticket?.escrows, [
		{ amountMinor: 40_000, clientFeeMinor: 1_400, positionMinor: 100_000, chargedFeeMinor: 4_000 },
		{ amountMinor: 20_000, clientFeeMinor: 700, positionMinor: null, chargedFeeMinor: null },
	]);
	// The browser's preview of the standing offer is the figure the database put beside it.
	const offer = d.offers![0];
	assertEquals(disputeOfferSplit(d.ticket!.escrows, offer.payeeShareBp, d.ticket!.feeTerms), {
		payeeMinor: offer.payeeMinor,
		feeMinor: offer.feeMinor,
		refundMinor: offer.refundMinor,
	});
	assertEquals(d.offers?.length, 1);
	assertEquals([d.offers?.[0].standing, d.offers?.[0].canAccept, d.canOffer], [true, true, true]);
	assertEquals(DisputeCaseSchema.safeParse(d).success, true);
});

test("a ticket case with an unreadable side or window carries no ticket, and no offers by default", () => {
	const d = toDisputeCase(raw({
		kind: "ticket",
		ticket: {
			id: ID,
			slug: "tkt-abcdefghjk",
			title: "Checkout redesign",
			stage_id: FILE,
			stage_name: null,
			claimant_side: "arbiter",
			window: "held",
			fee_terms: { negotiated: true, min_minor: 0, tiers: [[null, 500]] },
			escrows: [{
				amount_minor: 100,
				client_fee_minor: 3,
				position_minor: 0,
				charged_fee_minor: null,
			}],
		},
	}))!;
	assertEquals(d.ticket, null);
	assertEquals(d.offers, []);
	assertEquals(d.canOffer, false);
});

test("a ticket case whose commission terms or escrows can't be read carries no ticket", () => {
	const ticket = {
		id: ID,
		slug: "tkt-abcdefghjk",
		title: "Checkout redesign",
		stage_id: FILE,
		stage_name: "Design",
		claimant_side: "payer",
		window: "held",
		fee_terms: { negotiated: false, min_minor: 100, tiers: [[null, 1200]] },
		escrows: [{
			amount_minor: 40_000,
			client_fee_minor: 1_400,
			position_minor: 0,
			charged_fee_minor: null,
		}],
	};
	const read = (over: Record<string, unknown>) =>
		toDisputeCase(raw({ kind: "ticket", ticket: { ...ticket, ...over } as never }))!.ticket;
	assertEquals(read({})?.escrows.length, 1);
	assertEquals(read({ fee_terms: null }), null);
	assertEquals(read({ escrows: [] }), null);
	assertEquals(read({ escrows: [{ ...ticket.escrows[0], amount_minor: -4 }] }), null);
});

test("who could reach the room maps for an operator, and a party's read has none", () => {
	assertEquals(toDisputeCase(raw({ room: { guarded: true, unmatched: 2 } }))!.room, {
		guarded: true,
		unmatched: 2,
	});
	assertEquals(toDisputeCase(raw({ room: { guarded: false, unmatched: -1 } }))!.room, {
		guarded: false,
		unmatched: 0,
	});
	assertEquals(toDisputeCase(raw({ room: null }))!.room, null);
	assertEquals(toDisputeCase(raw())!.room, null);
});

test("the review SLA maps when present and reads null on an older row", () => {
	assertEquals(
		toDisputeCase(raw({ review_by: "2026-10-16T11:00:00.000Z" }))!.reviewBy,
		"2026-10-16T11:00:00.000Z",
	);
	assertEquals(toDisputeCase(raw())!.reviewBy, null);
});

// #region The operator queue
function queueItem(over: Partial<RawQueueItem> = {}): RawQueueItem {
	return {
		id: ID,
		status: "under_review",
		kind: "no_show",
		reason: "The provider did not join the session.",
		opened_at: "2026-10-13T10:00:00.000Z",
		respond_by: "2026-10-15T10:00:00.000Z",
		escalated_at: "2026-10-13T11:00:00.000Z",
		review_by: "2026-10-16T11:00:00.000Z",
		overdue: true,
		amount_minor: 10000,
		currency: "GBP",
		project: { slug: "prj-abcdefghjk", title: "Coaching" },
		sitting: {
			title: "Kick-off",
			starts_at: "2026-10-13T08:00:00.000Z",
			ends_at: "2026-10-13T09:00:00.000Z",
		},
		claimant: { name: "  Ada Lovelace ", handle: "ada" },
		respondent: { name: null, handle: null },
		statements: 2,
		evidence: 1,
		...over,
	};
}

test("a queue row maps with its money, parties, deadline and counts", () => {
	const q = toDisputeQueue({
		items: [queueItem()],
		counts: { open: 1, awaiting_response: 2, under_review: 3, overdue: 1 },
	});
	assertEquals(DisputeQueueSchema.safeParse(q).success, true);
	const item = q.items[0];
	assertEquals(item.overdue, true);
	assertEquals(item.reviewBy, "2026-10-16T11:00:00.000Z");
	assertEquals(item.amountLabel.includes("100"), true);
	assertEquals(item.claimant, { name: "Ada Lovelace", handle: "ada" });
	assertEquals(item.respondent, { name: null, handle: null });
	assertEquals([item.statementCount, item.evidenceCount], [2, 1]);
	assertEquals(q.counts, { open: 1, awaitingResponse: 2, underReview: 3, overdue: 1 });
});

test("a queue drops a status it does not list and only an under-review case is overdue", () => {
	const q = toDisputeQueue({
		items: [
			queueItem({ status: "resolved_refund" }),
			queueItem({ status: "awaiting_response", overdue: true }),
		],
		counts: null,
	});
	assertEquals(q.items.length, 1);
	assertEquals(q.items[0].overdue, false);
	assertEquals(q.counts, { open: 0, awaitingResponse: 0, underReview: 0, overdue: 0 });
	assertEquals(toDisputeQueue(null).items, []);
});
// #endregion

// #region The Evidence Vault (PROJECTS EX3)
test("a ticket case carries its vault's state and hash; a malformed hash carries none", () => {
	const HASH = "a".repeat(64);
	const vault = { status: "ready", sha256: HASH, created_at: "2026-11-24T10:00:00.000Z" };
	const d = toDisputeCase(raw({ kind: "ticket", vault }))!;
	assertEquals(d.vault, { status: "ready", sha256: HASH, createdAt: "2026-11-24T10:00:00.000Z" });
	assertEquals(DisputeCaseSchema.safeParse(d).success, true);
	assertEquals(toDisputeCase(raw({ vault: { ...vault, sha256: "XYZ" } }))!.vault, null);
	assertEquals(toDisputeCase(raw())!.vault, null);
});

test("a vault read maps for its reader, and the copy list is every distinct, complete file", () => {
	const manifest = {
		submissions: [
			{
				files: [{ file_id: FILE, bucket: "project-files", path: "a/b" }, {
					file_id: ID,
					bucket: "x",
				}],
			},
			{ files: [{ file_id: FILE, bucket: "project-files", path: "a/b" }] },
			{ files: null },
		],
	};
	const read = toDisputeVaultRead({
		dispute_id: ID,
		role: "operator",
		status: "pending",
		sha256: "0".repeat(64),
		created_at: "2026-11-24T10:00:00.000Z",
		manifest,
		object_prefix: `vault/${ID}/`,
	});
	assertEquals([read?.role, read?.objectPrefix], ["operator", `vault/${ID}/`]);
	assertEquals(toDisputeVaultRead(null), null);
	assertEquals(toDisputeVaultRead({ dispute_id: ID, role: "stranger" }), null);
	assertEquals(vaultFilesOf(manifest), [{ file_id: FILE, bucket: "project-files", path: "a/b" }]);
	assertEquals(vaultFilesOf({}), []);
});
// #endregion
