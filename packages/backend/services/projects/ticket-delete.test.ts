import { assertEquals } from "@std/assert";
import { ProjectBackendService } from "./ProjectBackendService.ts";
import { deleteTicketResultOf } from "./live-ticket-delete.ts";
import { resetWriteStore } from "./write-store.ts";
import type { ReadActor } from "../read-actor.ts";
import { test } from "@projective/testing";

const ALICE: ReadActor = { userId: "u-alice", contextId: "", contextType: "personal" };
const PROJECT = "prj-8mzxqqn6w8";

test("deleteTicket (stub): a pristine ticket is deleted, leaves the board and stays gone on re-read", async () => {
	resetWriteStore();
	const ticketId = `${PROJECT}-t1`;
	const before = await ProjectBackendService.board({ projectId: PROJECT, view: "stages" }, ALICE);
	assertEquals(before.data?.page.cards.find((c) => c.id === ticketId)?.deletable, true);
	const res = await ProjectBackendService.deleteTicket({ projectId: PROJECT, ticketId }, ALICE);
	assertEquals([res.ok, res.data?.ticketId, res.data?.outcome], [true, ticketId, "deleted"]);
	const board = await ProjectBackendService.board({ projectId: PROJECT, view: "stages" }, ALICE);
	assertEquals(board.data?.page.cards.some((c) => c.id === ticketId), false);
	const again = await ProjectBackendService.deleteTicket({ projectId: PROJECT, ticketId }, ALICE);
	assertEquals(again.status, 404);
});

test("deleteTicket (stub): a claimed, funded or submitted-against ticket is archived, never refused", async () => {
	resetWriteStore();
	const ticketId = `${PROJECT}-t2`;
	const before = await ProjectBackendService.board({ projectId: PROJECT, view: "stages" }, ALICE);
	assertEquals(before.data?.page.cards.find((c) => c.id === ticketId)?.deletable, false);
	const res = await ProjectBackendService.deleteTicket({ projectId: PROJECT, ticketId }, ALICE);
	assertEquals([res.ok, res.data?.outcome], [true, "archived"]);
	const board = await ProjectBackendService.board({ projectId: PROJECT, view: "stages" }, ALICE);
	assertEquals(board.data?.page.cards.some((c) => c.id === ticketId), false);
});

test("deleteTicket: an anonymous caller is refused before any write", async () => {
	const res = await ProjectBackendService.deleteTicket(
		{ projectId: PROJECT, ticketId: `${PROJECT}-t1` },
		{ userId: "", contextId: "", contextType: "personal" },
	);
	assertEquals(res.ok, false);
});

test("deleteTicketResultOf carries the door's archive figures onto the wire shape", () => {
	assertEquals(
		deleteTicketResultOf({
			ticket_id: "t",
			outcome: "archived",
			settlement: "fair_exit",
			refunded_cents: "400000",
			paid_cents: 380000,
			currency: "usd",
			floor_tier: 50,
			ends_at: "2026-11-30T12:00:00Z",
		}),
		{
			ticketId: "t",
			outcome: "archived",
			settlement: "fair_exit",
			refundedMinor: 400000,
			paidMinor: 380000,
			currency: "USD",
			floorTier: 50,
			endsAt: "2026-11-30T12:00:00Z",
		},
	);
	assertEquals(
		deleteTicketResultOf({
			ticket_id: "t",
			outcome: "deleted",
			refunded_cents: 0,
			paid_cents: 0,
			currency: null,
		})
			.settlement,
		null,
	);
});
