/**
 * stage-status.test — the TypeScript twin of `projects.fn_stage_display_status` against the SAME truth
 * table the SQL function runs (Decision #338, ruling P5 (e)). The rows live once, in
 * `supabase/probes/stage_display_status.sql`, which runs them through the SQL rule; this file reads
 * them from there and runs them through {@link deriveStageDisplayStatus}, so neither side can change
 * alone.
 */
import { assert, assertEquals } from "@std/assert";
import { TicketStatus } from "./board.ts";
import { StageStatus } from "./rows.ts";
import {
	deriveStageDisplayStatus,
	STAGE_DISPLAY_LABEL,
	STAGE_DISPLAY_TONE,
	stageDisplayFromTickets,
	stageDisplayLine,
	StageDisplayStatus,
} from "./stage-status.ts";
import { test } from "@projective/testing";
import { readFile } from "node:fs/promises";

const PROBE = new URL("../../../supabase/probes/stage_display_status.sql", import.meta.url);

/** One row of the probe's truth table. */
interface TruthRow {
	name: string;
	settlement: StageStatus;
	children: TicketStatus[];
	unfunded: boolean[];
	disputed: boolean;
	status: StageDisplayStatus;
	blocked: boolean;
}

// #region Reading the probe's table
const ROW_RE =
	/^\s*\('([^']+)', '(\w+)', '\{([\w,]*)\}', '\{([\w,]*)\}', (true|false), '(\w+)', (true|false)\)[,;]\s*$/;

function list(raw: string): string[] {
	return raw === "" ? [] : raw.split(",");
}

async function truthTable(): Promise<TruthRow[]> {
	const sql = await readFile(PROBE, "utf8");
	const start = sql.indexOf("-- #region Truth table");
	const end = sql.indexOf("-- #endregion", start);
	assert(start >= 0 && end > start, "the probe carries its truth table region");
	const rows: TruthRow[] = [];
	for (const line of sql.slice(start, end).split(/\r?\n/)) {
		if (!line.trimStart().startsWith("('")) continue;
		const m = line.match(ROW_RE);
		assert(m, `every row of the table parses: ${line.trim()}`);
		const unfunded = list(m[4]).map((v) => {
			assert(v === "true" || v === "false", `a needs-funding flag is a boolean: ${v}`);
			return v === "true";
		});
		rows.push({
			name: m[1],
			settlement: StageStatus.parse(m[2]),
			children: list(m[3]).map((s) => TicketStatus.parse(s)),
			unfunded,
			disputed: m[5] === "true",
			status: StageDisplayStatus.parse(m[6]),
			blocked: m[7] === "true",
		});
	}
	return rows;
}
// #endregion

// #region Parity with the SQL rule
test("parity: every row of the probe's truth table derives the same in TypeScript", async () => {
	const rows = await truthTable();
	assert(rows.length >= 30, `the table is read whole (${rows.length} rows)`);
	for (const row of rows) {
		assertEquals(row.children.length, row.unfunded.length, `${row.name}: children and flags pair`);
		const got = deriveStageDisplayStatus({
			settlement: row.settlement,
			children: row.children.map((status, i) => ({ status, needsFunding: row.unfunded[i] })),
			disputed: row.disputed,
		});
		assertEquals(got, { status: row.status, blocked: row.blocked }, row.name);
	}
});

test("parity: the table reaches every display status and every stored settlement", async () => {
	const rows = await truthTable();
	assertEquals(new Set(rows.map((r) => r.status)), new Set(StageDisplayStatus.options));
	assertEquals(new Set(rows.map((r) => r.settlement)), new Set(StageStatus.options));
	assertEquals(new Set(rows.map((r) => r.name)).size, rows.length, "row names are unique");
});
// #endregion

// #region The words
test("every display status has a word and a tone", () => {
	for (const status of StageDisplayStatus.options) {
		assert(STAGE_DISPLAY_LABEL[status].length > 0, status);
		assert(STAGE_DISPLAY_TONE[status], status);
	}
	assertEquals(
		STAGE_DISPLAY_LABEL.backlog,
		"New",
		"the backlog reads New, as the board's column does",
	);
});

test("the blocked flag reads after the status as one line", () => {
	assertEquals(stageDisplayLine({ status: "in_progress", blocked: false }), "In progress");
	assertEquals(stageDisplayLine({ status: "in_progress", blocked: true }), "In progress · Blocked");
});

test("the visible-tickets fallback is the same rule, with nothing passed through and no dispute", () => {
	assertEquals(stageDisplayFromTickets("open", []), { status: "draft", blocked: false });
	assertEquals(
		stageDisplayFromTickets("in_progress", [{ status: "backlog" }, { status: "in_progress" }]),
		{
			status: "in_progress",
			blocked: false,
		},
	);
	assertEquals(stageDisplayFromTickets("assigned", [{ status: "claimed", needsFunding: true }]), {
		status: "claimed",
		blocked: true,
	});
	assertEquals(stageDisplayFromTickets("paid", [{ status: "backlog" }]), {
		status: "completed",
		blocked: false,
	});
});
// #endregion
