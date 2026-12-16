import { assertEquals } from "@std/assert";
import { readRepoFile } from "../core/table-contract.ts";
import {
	boardMoveTargets,
	moveTargetAllowed,
	ticketMoveAllowed,
	ticketMoveRefusal,
	type TicketMoveViewer,
	TicketStatus,
} from "./board.ts";
import { test } from "@projective/testing";

/**
 * board.matrix_test — the parity test of the ticket move rule (PM-WP6; Decision #338, ruling P5 (e);
 * ADC Q14 A). `supabase/probes/ticket_move_matrix.sql` holds the one truth table of who may move a
 * ticket and asserts every cell against `projects.fn_assert_ticket_move`; this test reads the same rows
 * and asserts every cell against {@link ticketMoveAllowed}. So the board's `canMove` flag and the
 * database refuse exactly the same moves, and a change to either side without the other fails one of
 * the two.
 */

/** Each probe role as the flags the SQL predicates answer for it (the probe checks these too). */
const ROLES: Record<string, TicketMoveViewer> = {
	owner: {
		isAdmin: false,
		isReviewer: true,
		isTicketManager: false,
		canManageProjects: true,
		isAssignee: false,
	},
	owner_assignee: {
		isAdmin: false,
		isReviewer: true,
		isTicketManager: false,
		canManageProjects: true,
		isAssignee: true,
	},
	member: {
		isAdmin: false,
		isReviewer: true,
		isTicketManager: false,
		canManageProjects: false,
		isAssignee: false,
	},
	ticket_manager: {
		isAdmin: false,
		isReviewer: false,
		isTicketManager: true,
		canManageProjects: false,
		isAssignee: false,
	},
	assignee: {
		isAdmin: false,
		isReviewer: false,
		isTicketManager: false,
		canManageProjects: false,
		isAssignee: true,
	},
	bystander: {
		isAdmin: false,
		isReviewer: false,
		isTicketManager: false,
		canManageProjects: false,
		isAssignee: false,
	},
	admin: {
		isAdmin: true,
		isReviewer: false,
		isTicketManager: false,
		canManageProjects: false,
		isAssignee: false,
	},
};

interface MatrixRow {
	role: string;
	assigned: boolean;
	stageChange: boolean;
	cells: string;
}

/** The rows between the probe's `@matrix-begin` and `@matrix-end` markers. */
function readMatrix(): MatrixRow[] {
	const sql = readRepoFile("supabase/probes/ticket_move_matrix.sql").replace(/\r\n/g, "\n");
	const block = sql.split("-- @matrix-begin")[1]?.split("-- @matrix-end")[0] ?? "";
	const rows: MatrixRow[] = [];
	for (
		const m of block.matchAll(/\('(\w+)',\s*(true|false)\s*,\s*(true|false)\s*,\s*'([Y.|]+)'\)/g)
	) {
		rows.push({
			role: m[1],
			assigned: m[2] === "true",
			stageChange: m[3] === "true",
			cells: m[4].replaceAll("|", ""),
		});
	}
	return rows;
}

const STATUSES = TicketStatus.options;

test("move matrix: the probe's table is whole — 24 rows of 49 cells, every role known", () => {
	const rows = readMatrix();
	assertEquals(rows.length, 24);
	for (const row of rows) {
		assertEquals(row.cells.length, 49, `${row.role} ${row.assigned} ${row.stageChange}`);
		assertEquals(row.role in ROLES, true, row.role);
	}
	assertEquals(STATUSES.length, 7);
});

test("move matrix: ticketMoveAllowed answers every cell as the database does", () => {
	const wrong: string[] = [];
	for (const row of readMatrix()) {
		STATUSES.forEach((from, i) => {
			STATUSES.forEach((to, j) => {
				const want = row.cells[i * STATUSES.length + j] === "Y";
				const got = ticketMoveAllowed({
					viewer: ROLES[row.role],
					ticket: { assigned: row.assigned, status: from },
					move: { toStatus: to, stageChange: row.stageChange },
				});
				if (got !== want) {
					wrong.push(
						`${row.role} assigned=${row.assigned} stage=${row.stageChange} ${from}->${to}: ${got}`,
					);
				}
			});
		});
	}
	assertEquals(wrong, []);
});

test("move matrix: a refusal is always worded, an allowed move never is", () => {
	for (const viewer of Object.values(ROLES)) {
		for (const assigned of [false, true]) {
			for (const from of STATUSES) {
				for (const to of STATUSES) {
					for (const stageChange of [false, true]) {
						const input = {
							viewer,
							ticket: { assigned, status: from },
							move: { toStatus: to, stageChange },
						};
						const refusal = ticketMoveRefusal(input);
						assertEquals(refusal === null, ticketMoveAllowed(input));
						if (refusal !== null) assertEquals(refusal.length > 0, true);
					}
				}
			}
		}
	}
});

test("move matrix: a card's targets are the matrix's row, and staying put is always allowed", () => {
	const targets = boardMoveTargets({ assigned: true, status: "in_review" }, ROLES.owner);
	assertEquals(targets.sameStage, ["backlog", "todo", "in_progress", "completed"]);
	assertEquals(targets.otherStage, ["backlog", "todo", "in_progress", "in_review", "completed"]);
	const card = { status: "in_review" as const, stageId: "s1" };
	assertEquals(moveTargetAllowed(card, targets, { status: "in_review", stageId: "s1" }), true);
	assertEquals(moveTargetAllowed(card, targets, { status: "claimed", stageId: "s1" }), false);
	assertEquals(moveTargetAllowed(card, targets, { status: "todo", stageId: "s2" }), true);

	const bystander = boardMoveTargets({ assigned: false, status: "backlog" }, ROLES.bystander);
	assertEquals(bystander, { sameStage: [], otherStage: [] });
});
