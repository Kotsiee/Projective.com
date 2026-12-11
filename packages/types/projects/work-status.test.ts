/**
 * work-status — the named work sets (`work-status.ts`) held to one matrix over every ticket status:
 * "in work" and "work-locked" (Decision #338, ruling P5 (e)). The SQL predicates get their own
 * parity test against the same matrix when WP5b lands them.
 */
import { assert, assertEquals } from "@std/assert";
import { HELD_TICKET_STATUSES, TicketStatus, ticketWorkLocked } from "./board.ts";
import {
	isWorkLockedStatus,
	isWorkStatus,
	WORK_LOCKED_STATUSES,
	WORK_STATUSES,
} from "./work-status.ts";

// #region The matrix
/** Every ticket status: is it work, and does a claimed ticket in it lock the client's drag? */
const MATRIX: Readonly<Record<TicketStatus, { work: boolean; locked: boolean }>> = {
	backlog: { work: false, locked: false },
	todo: { work: false, locked: false },
	claimed: { work: true, locked: true },
	in_progress: { work: true, locked: true },
	in_review: { work: true, locked: false },
	completed: { work: false, locked: false },
	cancelled: { work: false, locked: false },
	reported_hidden: { work: false, locked: false },
};

Deno.test("the matrix names every ticket status", () => {
	assertEquals(Object.keys(MATRIX).sort(), [...TicketStatus.options].sort());
});

for (const status of TicketStatus.options) {
	const row = MATRIX[status];
	Deno.test(`${status}: in work ${row.work}, work-locked ${row.locked}`, () => {
		assertEquals(WORK_STATUSES.has(status), row.work);
		assertEquals(isWorkStatus(status), row.work);
		assertEquals(WORK_LOCKED_STATUSES.has(status), row.locked);
		assertEquals(isWorkLockedStatus(status), row.locked);
		assertEquals(ticketWorkLocked({ claimed: true, status }), row.locked);
		assertEquals(
			ticketWorkLocked({ claimed: false, status }),
			false,
			"an unclaimed ticket is free",
		);
	});
}
// #endregion

// #region The sets' relations
Deno.test("work-locked is a subset of in work, and in work of the capacity-held set", () => {
	for (const status of WORK_LOCKED_STATUSES) assert(WORK_STATUSES.has(status), status);
	for (const status of WORK_STATUSES) assert(HELD_TICKET_STATUSES.has(status), status);
	assert(HELD_TICKET_STATUSES.has("reported_hidden"), "capacity also holds a frozen ticket");
	assertEquals(WORK_STATUSES.has("reported_hidden"), false, "a frozen ticket is not work");
});

Deno.test("the predicates read any string, as a row or a move names it", () => {
	for (const value of ["", "CLAIMED", "claimed ", "unknown", null, undefined]) {
		assertEquals(isWorkStatus(value), false, String(value));
		assertEquals(isWorkLockedStatus(value), false, String(value));
	}
});
// #endregion
