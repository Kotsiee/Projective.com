/**
 * stage-own-price.test — {@link stageCostCents}, the TypeScript twin of `projects.fn_ticket_stage_price`,
 * against the SAME truth table the SQL function runs (Decision #338, ruling P5 (e)). Every stage of a
 * ticket's chain holds escrow at that stage's own price, and a ticket carries no price of its own
 * (Decision #338, ruling P6; Decision #598, Option B). The rows live once, in
 * `supabase/probes/stage_own_price.sql`, which runs each through the SQL rule WITH the ticket's own
 * price; this file runs them through `stageCostCents`, which takes no ticket price at all, so neither
 * side can change alone and the ticket's price cannot creep back into either.
 */
import { assert, assertEquals } from "@std/assert";
import { stageCostCents, TicketIntensity } from "./board.ts";
import { test } from "@projective/testing";
import { readFile } from "node:fs/promises";

const PROBE = new URL("../../../supabase/probes/stage_own_price.sql", import.meta.url);

/** One row of the probe's truth table. */
interface PriceRow {
	name: string;
	/** The ticket's own `unit_price_cents`: fed to the SQL rule, which must ignore it. */
	ticketPrice: number | null;
	unit: number | null;
	low: number | null;
	high: number | null;
	locked: boolean;
	intensity: TicketIntensity;
	expected: number | null;
}

// #region Reading the probe's table
const NUM = "(NULL|\\d+)";
const ROW_RE = new RegExp(
	`^\\s*\\('((?:[^']|'')+)', ${NUM}, ${NUM}, ${NUM}, ${NUM}, (true|false), '(\\w+)', ${NUM}\\),?\\s*$`,
);

function num(raw: string): number | null {
	return raw === "NULL" ? null : Number(raw);
}

async function truthTable(): Promise<PriceRow[]> {
	const sql = await readFile(PROBE, "utf8");
	const start = sql.indexOf("-- #region Truth table");
	const end = sql.indexOf("-- #endregion", start);
	assert(start >= 0 && end > start, "the probe carries its truth table region");
	const rows: PriceRow[] = [];
	for (const line of sql.slice(start, end).split(/\r?\n/)) {
		if (line.trim() === "" || line.trim().startsWith("--")) continue;
		const m = ROW_RE.exec(line);
		assert(m, `an unreadable truth-table row: ${line}`);
		rows.push({
			name: m[1].replaceAll("''", "'"),
			ticketPrice: num(m[2]),
			unit: num(m[3]),
			low: num(m[4]),
			high: num(m[5]),
			locked: m[6] === "true",
			intensity: TicketIntensity.parse(m[7]),
			expected: num(m[8]),
		});
	}
	return rows;
}
// #endregion

test("parity: every row of the probe's truth table prices the same in TypeScript", async () => {
	const rows = await truthTable();
	assert(rows.length >= 10, `the truth table has ${rows.length} rows`);
	for (const row of rows) {
		assertEquals(
			stageCostCents(row.unit, row.intensity, {
				intensityLocked: row.locked,
				lowPriceCents: row.low,
				highPriceCents: row.high,
			}),
			row.expected,
			row.name,
		);
	}
});

test("parity: the table proves the ticket's own price is ignored, not merely absent", async () => {
	const rows = await truthTable();
	const overriding = rows.filter((r) =>
		r.ticketPrice !== null && r.expected !== null && r.ticketPrice !== r.expected
	);
	assert(overriding.length >= 3, "rows where a ticket's own price would have changed the answer");
	assert(
		rows.some((r) => r.ticketPrice !== null && r.unit === null && r.expected === null),
		"a row where the ticket's price would have priced an unpriced stage",
	);
});
