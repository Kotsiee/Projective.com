import { assert, assertEquals } from "@std/assert";
import { ticketDeleteCopy, ticketDeleteLabel, ticketDeleteMode } from "./ticket-delete-model.ts";
import { REMOVAL_RECOURSE, removalLineOf, removalLines } from "./removal-preview-model.ts";
import type { RemovalTicketOutcome } from "../types/projects-types.ts";
import { test } from "@projective/testing";

test("Delete or Archive follows the server's flag, and the dev axis forces it", () => {
	assertEquals(ticketDeleteMode({ deletable: true }), "delete");
	assertEquals(ticketDeleteMode({ deletable: false }), "archive");
	assertEquals(ticketDeleteMode({}), "archive");
	assertEquals(ticketDeleteMode({ deletable: false }, "untouched"), "delete");
	assertEquals(ticketDeleteMode({ deletable: true }, "has_history"), "archive");
	assertEquals(ticketDeleteMode({ deletable: true }, "auto"), "delete");
	assertEquals([ticketDeleteLabel("delete"), ticketDeleteLabel("archive")], [
		"Delete ticket",
		"Archive ticket",
	]);
});

test("an archive's confirmation states the money rule; a delete's says no money moves", () => {
	const del = ticketDeleteCopy("delete", "Logo pass");
	assertEquals([del.header, del.accept, del.money.length], [
		"Delete this ticket?",
		"Delete ticket",
		0,
	]);
	assert(del.lead.includes("no money moves"));
	const arch = ticketDeleteCopy("archive", "Logo pass");
	assertEquals([arch.header, arch.accept], ["Archive this ticket?", "Archive ticket"]);
	assert(arch.money.some((l) => l.includes("refunded to you in full")));
	assert(arch.money.some((l) => l.includes("Fair Exit at its floor")));
	assert(arch.money.some((l) => l.includes("end it under Fair Exit first")));
});

const outcome = (over: Partial<RemovalTicketOutcome>): RemovalTicketOutcome => ({
	ticketId: "t1",
	slug: "tkt-aaaaaaaaaa",
	title: "Research synthesis",
	status: "in_progress",
	outcome: "fair_exit",
	floorTier: 50,
	basis: "elapsed_mid",
	refundedMinor: 400_000,
	paidMinor: 380_000,
	currency: "USD",
	...over,
});

test("each ticket's removal line says what its money does, in the server's figures", () => {
	const fair = removalLineOf(outcome({}), 48);
	assert(fair.detail.includes("50% floor") && fair.detail.includes("48-hour"), fair.detail);
	assert(!fair.blocks);
	const refund = removalLineOf(
		outcome({ status: "claimed", outcome: "refund", floorTier: null, paidMinor: 0 }),
		48,
	);
	assert(refund.detail.startsWith("Work had not started"), refund.detail);
	assertEquals(removalLineOf(outcome({ outcome: "dispute" }), 48).blocks, true);
	assertEquals(removalLines(null), []);
	assertEquals(
		removalLines({
			memberId: "m",
			removedFrom: "project",
			tickets: [outcome({})],
			refundedMinor: 400_000,
			paidMinor: 380_000,
			currency: "USD",
			contestHours: 48,
			blocked: false,
		}).length,
		1,
	);
	assert(REMOVAL_RECOURSE.includes("Fair Exit") && REMOVAL_RECOURSE.includes("dispute"));
});
