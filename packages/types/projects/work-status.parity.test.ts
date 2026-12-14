/**
 * work-status.parity_test — the parity test of the named ticket-status sets (O·WP5b; Decision #338,
 * ruling P5 (e) = Decision #341 flag (n); ADC Q14 A; audit L-09). `supabase/probes/work_status_parity.sql`
 * holds the ONE truth table of the three sets and asserts every row against the SQL predicates
 * `projects.fn_is_work_status`, `fn_is_work_locked_status` and `fn_is_held_status`; this test reads the
 * same rows and asserts every one against {@link WORK_STATUSES}, {@link WORK_LOCKED_STATUSES} (and
 * {@link ticketWorkLocked}) and {@link HELD_TICKET_STATUSES}. One matrix, two runners: a status added to
 * one side only fails one of them.
 */
import { assert, assertEquals } from "@std/assert";
import { readRepoFile } from "../core/table-contract.ts";
import { HELD_TICKET_STATUSES, TicketStatus, ticketWorkLocked } from "./board.ts";
import {
	isWorkLockedStatus,
	isWorkStatus,
	WORK_LOCKED_STATUSES,
	WORK_STATUSES,
} from "./work-status.ts";
import { test } from "@projective/testing";

// #region The matrix
interface MatrixRow {
	status: string;
	inWork: boolean;
	workLocked: boolean;
	held: boolean;
}

/** The TypeScript side of the three sets, as the comparison reads them. */
interface Sets {
	work: ReadonlySet<string>;
	locked: ReadonlySet<string>;
	held: ReadonlySet<string>;
}

const PROBE = "supabase/probes/work_status_parity.sql";

/** The rows between the probe's `@matrix-begin` and `@matrix-end` markers. */
function readMatrix(): MatrixRow[] {
	const sql = readRepoFile(PROBE).replace(/\r\n/g, "\n");
	const block = sql.split("-- @matrix-begin")[1]?.split("-- @matrix-end")[0] ?? "";
	const rows: MatrixRow[] = [];
	for (
		const m of block.matchAll(
			/\('(\w+)',\s*(true|false)\s*,\s*(true|false)\s*,\s*(true|false)\s*\)/g,
		)
	) {
		rows.push({
			status: m[1],
			inWork: m[2] === "true",
			workLocked: m[3] === "true",
			held: m[4] === "true",
		});
	}
	return rows;
}

/** Every cell where `sets` answers differently from the probe's table, worded. */
function mismatches(rows: MatrixRow[], sets: Sets): string[] {
	const wrong: string[] = [];
	for (const row of rows) {
		if (sets.work.has(row.status) !== row.inWork) wrong.push(`${row.status}: in work`);
		if (sets.locked.has(row.status) !== row.workLocked) wrong.push(`${row.status}: work-locked`);
		if (sets.held.has(row.status) !== row.held) wrong.push(`${row.status}: held`);
	}
	return wrong;
}

const SETS: Sets = {
	work: WORK_STATUSES,
	locked: WORK_LOCKED_STATUSES,
	held: HELD_TICKET_STATUSES,
};
// #endregion

// #region Parity
test("work-status parity: the probe's table names every ticket status once", () => {
	const rows = readMatrix();
	assertEquals(rows.map((r) => r.status), [...TicketStatus.options]);
});

test("work-status parity: the TypeScript sets answer every row as the SQL predicates do", () => {
	assertEquals(mismatches(readMatrix(), SETS), []);
});

for (const row of readMatrix()) {
	const status = row.status as TicketStatus;
	test(`work-status parity: ${status} — the predicates and the card rule agree`, () => {
		assertEquals(isWorkStatus(status), row.inWork);
		assertEquals(isWorkLockedStatus(status), row.workLocked);
		assertEquals(ticketWorkLocked({ claimed: true, status }), row.workLocked);
		assertEquals(
			ticketWorkLocked({ claimed: false, status }),
			false,
			"an unclaimed ticket is free",
		);
	});
}

test("work-status parity: a status added to one side only is caught", () => {
	const rows = readMatrix();
	const plus = (set: ReadonlySet<string>, status: string) => new Set([...set, status]);
	assertEquals(mismatches(rows, { ...SETS, work: plus(SETS.work, "completed") }), [
		"completed: in work",
	]);
	assertEquals(mismatches(rows, { ...SETS, locked: plus(SETS.locked, "in_review") }), [
		"in_review: work-locked",
	]);
	assertEquals(mismatches(rows, { ...SETS, held: plus(SETS.held, "todo") }), ["todo: held"]);
	const flipped = rows.map((r) => r.status === "cancelled" ? { ...r, held: true } : r);
	assertEquals(mismatches(flipped, SETS), ["cancelled: held"]);
});
// #endregion

// #region The SQL side names each set once
test("work-status parity: 00001140 restates none of the three sets inline", () => {
	const sql = readRepoFile(
		"supabase/migrations/00001140_functions_projects_automation_workload.sql",
	)
		.replace(/\r\n/g, "\n");
	const STATUSES: ReadonlySet<string> = new Set(TicketStatus.options);
	const lists = [...sql.matchAll(/\bIN\s*\(([^)]*)\)/g)]
		.map((m) =>
			[...m[1].matchAll(/'(\w+)'(?:::(?:public\.)?ticket_status)?/g)].map((v) => v[1]).sort()
		)
		.filter((values) => values.length > 0 && values.every((v) => STATUSES.has(v)))
		.map((values) => values.join(","));
	const named = [WORK_STATUSES, WORK_LOCKED_STATUSES, HELD_TICKET_STATUSES]
		.map((set) => [...set].sort().join(","));
	const restated = lists.filter((list) => named.includes(list));
	assertEquals(
		restated,
		[],
		"use projects.fn_is_work_status / fn_is_work_locked_status / fn_is_held_status",
	);
	assert(sql.includes("projects.fn_is_held_status("), "the W_i sums read the held predicate");
});
// #endregion
