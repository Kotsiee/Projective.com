/**
 * work-status — how the named work sets (`work-status.ts`) relate, and what their predicates read.
 * Every status's answer is held to ONE truth table, `supabase/probes/work_status_parity.sql`, which
 * the SQL predicates share (`work-status.parity.test.ts`, O·WP5b).
 */
import { assert, assertEquals } from "@std/assert";
import { HELD_TICKET_STATUSES } from "./board.ts";
import {
	isWorkLockedStatus,
	isWorkStatus,
	WORK_LOCKED_STATUSES,
	WORK_STATUSES,
} from "./work-status.ts";
import { test } from "@projective/testing";

// #region The sets' relations
test("work-locked is a subset of in work, and in work of the capacity-held set", () => {
	for (const status of WORK_LOCKED_STATUSES) assert(WORK_STATUSES.has(status), status);
	for (const status of WORK_STATUSES) assert(HELD_TICKET_STATUSES.has(status), status);
	assert(HELD_TICKET_STATUSES.has("reported_hidden"), "capacity also holds a frozen ticket");
	assertEquals(WORK_STATUSES.has("reported_hidden"), false, "a frozen ticket is not work");
});

test("the predicates read any string, as a row or a move names it", () => {
	for (const value of ["", "CLAIMED", "claimed ", "unknown", null, undefined]) {
		assertEquals(isWorkStatus(value), false, String(value));
		assertEquals(isWorkLockedStatus(value), false, String(value));
	}
});
// #endregion
