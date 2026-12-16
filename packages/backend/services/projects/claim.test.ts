import { assertEquals } from "@std/assert";
import { AGE_RESTRICTED_REASON } from "@projective/types/auth";
import { PAYOUT_NOT_READY_REASON, PAYOUT_SETUP_HREF } from "@projective/types/finance";
import { ProjectBackendService } from "./ProjectBackendService.ts";
import {
	CLAIM_REFUSAL,
	claimRefusal,
	claimTicketRow,
	PIN_REFUSAL,
	pinRefusal,
} from "./live-claim.ts";
import { resetWriteStore } from "./write-store.ts";
import type { ReadActor } from "../read-actor.ts";
import { test } from "@projective/testing";
import process from "node:process";

const ALICE: ReadActor = { userId: "u-alice", contextId: "", contextType: "personal" };
const PROJECT = "prj-8mzxqqn6w8";

// #region Refusal mapping
test("claimRefusal: the earning gate keeps the viewer's fix link", () => {
	const refusal = claimRefusal({
		code: "PK403",
		message:
			"payout_not_ready: verify your identity and add a payout account before you take on paid work or join a team",
		hint: "self",
		details: null,
	});
	assertEquals(refusal.status, 403);
	assertEquals(refusal.errors, { ticket: PAYOUT_NOT_READY_REASON });
	assertEquals(refusal.details?.href, PAYOUT_SETUP_HREF);
	assertEquals(refusal.message.startsWith("Verify your identity"), true);
});

test("claimRefusal: a PK403 that is not the earning gate is not given its link", () => {
	const refusal = claimRefusal({ code: "PK403", message: "kyb_required: verify the business" });
	assertEquals(refusal.details, undefined);
});

test("claimRefusal: an under-18 claimant gets the age gate's answer", () => {
	const refusal = claimRefusal({
		code: "PM403",
		message: "age: buying and selling unlock on the account holder's 18th birthday",
	});
	assertEquals([refusal.status, refusal.errors?.ticket], [403, AGE_RESTRICTED_REASON]);
});

/** `projects.claim_ticket`'s refusal while the caller holds overdue work on the ticket's stage. */
const OVERDUE =
	"You have overdue work on this stage. Send it before you claim another ticket here.";

test("claimRefusal: overdue work on the stage passes the database's sentence through (#769)", () => {
	assertEquals(claimRefusal({ code: "23514", message: OVERDUE }), {
		status: 409,
		message: OVERDUE,
		errors: { ticket: "overdue_work" },
	});
});

test("claimTicketRow: a claim refused for overdue work answers with that sentence (#769)", async () => {
	const realFetch = globalThis.fetch;
	const keys = ["SUPABASE_URL", "SUPABASE_ANON_KEY"] as const;
	const saved = keys.map((key) => [key, process.env[key]] as const);
	process.env.SUPABASE_URL = "http://postgrest.fake";
	process.env.SUPABASE_ANON_KEY = "XXXX-XXXX";
	globalThis.fetch = () =>
		Promise.resolve(
			new Response(
				JSON.stringify({ code: "23514", message: OVERDUE, details: null, hint: null }),
				{ status: 400, headers: { "content-type": "application/json" } },
			),
		);
	try {
		const outcome = await claimTicketRow({ ...ALICE, accessToken: "XXXX-XXXX" }, {
			projectId: PROJECT,
			ticketId: "55555555-5555-4555-8555-555555555551",
		});
		assertEquals(outcome, {
			refusal: { status: 409, message: OVERDUE, errors: { ticket: "overdue_work" } },
		});
	} finally {
		globalThis.fetch = realFetch;
		for (const [key, value] of saved) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
});

test("claimRefusal: routing, races, the purchasing gate and the self-only rule are worded", () => {
	assertEquals(
		claimRefusal({
			code: "23514",
			message:
				"This stage uses round robin assignment; tickets here are routed by the project owner, not self-claimed.",
		}),
		CLAIM_REFUSAL.notOpenPull,
	);
	assertEquals(
		claimRefusal({ code: "P0001", message: "Ticket has already been claimed." }),
		CLAIM_REFUSAL.alreadyClaimed,
	);
	assertEquals(
		claimRefusal({
			code: "P0001",
			message: "A comprehensive description is required before a ticket can be claimed/funded.",
		}),
		CLAIM_REFUSAL.undescribed,
	);
	const self =
		"You can only claim a ticket for yourself; the project owner assigns it to anyone else.";
	assertEquals(claimRefusal({ code: "42501", message: self }), {
		status: 403,
		message: self,
		errors: { ticket: "not_permitted" },
	});
});

test("claimRefusal: an unrecognised failure is not reported as the caller's fault", () => {
	const original = console.error;
	console.error = () => {};
	try {
		assertEquals(claimRefusal({ code: "XX000", message: "something internal" }).status, 502);
	} finally {
		console.error = original;
	}
});
// #endregion

// #region Stub service
test("claimTicket (stub): a funded open-pull ticket is claimed and stays claimed on re-read", async () => {
	resetWriteStore();
	const claimed = await ProjectBackendService.claimTicket(
		{ projectId: PROJECT, ticketId: `${PROJECT}-t25` },
		ALICE,
	);
	assertEquals(claimed.ok, true, claimed.message);
	assertEquals([claimed.data?.card.status, claimed.data?.card.claimed], ["claimed", true]);

	const board = await ProjectBackendService.board({ projectId: PROJECT, view: "stages" }, ALICE);
	const reread = board.data?.page.cards.find((c) => c.id === `${PROJECT}-t25`);
	assertEquals(reread?.status, "claimed");

	const again = await ProjectBackendService.claimTicket(
		{ projectId: PROJECT, ticketId: `${PROJECT}-t25` },
		ALICE,
	);
	assertEquals([again.status, again.errors?.ticket], [409, "already_claimed"]);
});

test("claimTicket (stub): an unfunded ticket is refused as needs funding", async () => {
	resetWriteStore();
	const res = await ProjectBackendService.claimTicket(
		{ projectId: PROJECT, ticketId: `${PROJECT}-t29` },
		ALICE,
	);
	assertEquals([res.ok, res.status, res.errors?.ticket], [false, 402, "needs_funding"]);
});

test("claimTicket (stub): a ticket on a routed stage is refused as not open pull", async () => {
	resetWriteStore();
	const res = await ProjectBackendService.claimTicket(
		{ projectId: "prj-tm2bjk9mdq", ticketId: "prj-tm2bjk9mdq-t5" },
		ALICE,
	);
	assertEquals([res.ok, res.errors?.ticket], [false, "not_open_pull"]);
});

test("claimTicket: an anonymous caller is refused before any write", async () => {
	const res = await ProjectBackendService.claimTicket(
		{ projectId: PROJECT, ticketId: `${PROJECT}-t25` },
		{ userId: "", contextId: "", contextType: "personal" },
	);
	assertEquals([res.ok, res.status], [false, 401]);
});
// #endregion

// #region Manual assignment (Decision #547)
test("pinRefusal: each door's sentence keeps its own status", () => {
	assertEquals(
		pinRefusal({ code: "0A000", message: "Round robin routing is planned and not available yet." })
			.errors,
		{ mode: "planned" },
	);
	assertEquals(pinRefusal({ code: "23514", message: PIN_REFUSAL.noSeat.message }).status, 409);
	assertEquals(pinRefusal({ code: "42501", message: PIN_REFUSAL.notYours.message }).status, 403);
	const payout = pinRefusal({
		code: "PK403",
		message: "payout_not_ready: verify your identity",
		hint: "self",
	});
	assertEquals([payout.status, payout.errors?.ticket], [409, "payout_not_ready"]);
});

test("assignTicket (stub): a pin needs a manual stage and a seat holder, and holds nothing", async () => {
	resetWriteStore();
	const ticketId = `${PROJECT}-t25`;
	const openPull = await ProjectBackendService.assignTicket(
		{ projectId: PROJECT, ticketId, assigneeId: "fx-ravi" },
		ALICE,
	);
	assertEquals([openPull.status, openPull.message], [409, PIN_REFUSAL.notManual.message]);

	const routed = await ProjectBackendService.setStageAssignmentMode(
		{ projectId: PROJECT, stageId: "stage-5", mode: "manual" },
		ALICE,
	);
	assertEquals(routed.ok, true);
	const stranger = await ProjectBackendService.assignTicket(
		{ projectId: PROJECT, ticketId, assigneeId: "fx-nobody" },
		ALICE,
	);
	assertEquals([stranger.status, stranger.message], [409, PIN_REFUSAL.noSeat.message]);

	const pinned = await ProjectBackendService.assignTicket(
		{ projectId: PROJECT, ticketId, assigneeId: "fx-ravi" },
		ALICE,
	);
	assertEquals(pinned.ok, true, pinned.message);
	assertEquals([pinned.data?.card.pinnedToViewer, pinned.data?.card.claimed], [false, false]);
	const claim = await ProjectBackendService.claimTicket({ projectId: PROJECT, ticketId }, ALICE);
	assertEquals(claim.errors?.ticket, "not_open_pull");
	const decline = await ProjectBackendService.declineTicketPin(
		{ projectId: PROJECT, ticketId },
		ALICE,
	);
	assertEquals([decline.status, decline.message], [403, PIN_REFUSAL.notYours.message]);

	await ProjectBackendService.setStageAssignmentMode(
		{ projectId: PROJECT, stageId: "stage-5", mode: "open_pull" },
		ALICE,
	);
	const board = await ProjectBackendService.board({ projectId: PROJECT, view: "stages" }, ALICE);
	assertEquals(board.data?.page.cards.find((c) => c.id === ticketId)?.pinnedTo ?? null, null);
});
// #endregion
