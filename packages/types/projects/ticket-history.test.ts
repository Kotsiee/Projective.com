/**
 * ticket-history.test — the TypeScript twin of `projects.fn_ticket_has_history` against the SAME truth
 * table the SQL function runs (Decision #338, ruling P2 (b); PM-WP4b). The rows live once, in
 * `supabase/probes/ticket_archive_and_removal.sql` (its parity block, P), which builds a ticket for each
 * row and asks the SQL rule; this file reads them from there and runs them through
 * {@link ticketHasHistory}, so neither side can change alone.
 */
import { assert, assertEquals } from "@std/assert";
import { cardHistoryFacts, ticketDeletable, ticketHasHistory, TicketStatus } from "./board.ts";
import { test } from "@projective/testing";
import { readFile } from "node:fs/promises";

const PROBE = new URL("../../../supabase/probes/ticket_archive_and_removal.sql", import.meta.url);

/** One row of the probe's truth table. */
interface TruthRow {
	name: string;
	claimed: boolean;
	escrow: boolean;
	submission: boolean;
	report: boolean;
	movedTo: TicketStatus | null;
	commerce: boolean;
	hasHistory: boolean;
}

// #region Reading the probe's table
const ROW_RE =
	/^\s*\('(\w+)', (true|false), (true|false), (true|false), (true|false), (NULL|'\w+'), (true|false), (true|false)\)[,;]\s*$/;

function truthTable(sql: string): TruthRow[] {
	const start = sql.indexOf("INSERT INTO history_truth VALUES");
	assert(start >= 0, "the probe's truth table is missing");
	const rows: TruthRow[] = [];
	for (const line of sql.slice(start).split(/\r?\n/).slice(1)) {
		const m = line.match(ROW_RE);
		if (!m) break;
		const flag = (s: string) => s === "true";
		rows.push({
			name: m[1],
			claimed: flag(m[2]),
			escrow: flag(m[3]),
			submission: flag(m[4]),
			report: flag(m[5]),
			movedTo: m[6] === "NULL" ? null : TicketStatus.parse(m[6].slice(1, -1)),
			commerce: flag(m[7]),
			hasHistory: flag(m[8]),
		});
	}
	return rows;
}
// #endregion

test("ticketHasHistory answers every row of the SQL rule's truth table", async () => {
	const rows = truthTable(await readFile(PROBE, "utf8"));
	assert(rows.length >= 10, `read only ${rows.length} rows from the probe`);
	for (const row of rows) {
		const got = ticketHasHistory({
			claimed: row.claimed,
			escrow: row.escrow,
			submission: row.submission,
			report: row.report,
			enteredStatuses: row.movedTo === null ? [] : [row.movedTo],
			commerce: row.commerce,
		});
		assertEquals(got, row.hasHistory, row.name);
	}
});

test("a client's move between New and Ready is not history; entering work is", () => {
	const none = { claimed: false, escrow: false, submission: false, report: false, commerce: false };
	assertEquals(ticketHasHistory({ ...none, enteredStatuses: ["backlog", "todo"] }), false);
	assertEquals(ticketHasHistory({ ...none, enteredStatuses: ["todo", "in_progress"] }), true);
});

test("ticketDeletable reads only the server's flag, and an unflagged card archives", () => {
	assertEquals(ticketDeletable({ deletable: true }), true);
	assertEquals(ticketDeletable({ deletable: false }), false);
	assertEquals(ticketDeletable({}), false);
});

test("cardHistoryFacts: what a board card carries counts as history the SQL rule counts", () => {
	const pristine = {
		claimed: false,
		claimedAt: null,
		escrowHeld: false,
		paymentScope: "unpaid" as const,
		payments: [],
		submissions: [],
		status: "backlog" as const,
		frozen: false,
		funding: null,
	};
	assertEquals(ticketHasHistory(cardHistoryFacts(pristine)), false);
	assertEquals(
		ticketHasHistory(cardHistoryFacts({ ...pristine, claimedAt: "2026-11-01T10:00:00Z" })),
		true,
	);
	assertEquals(ticketHasHistory(cardHistoryFacts({ ...pristine, escrowHeld: true })), true);
	assertEquals(ticketHasHistory(cardHistoryFacts({ ...pristine, paymentScope: "full" })), true);
	assertEquals(ticketHasHistory(cardHistoryFacts({ ...pristine, status: "completed" })), true);
	assertEquals(ticketHasHistory(cardHistoryFacts({ ...pristine, frozen: true })), true);
});
