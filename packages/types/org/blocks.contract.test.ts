/**
 * Blocking between two people (Decision #749, PJ-78) against the SQL that enforces it: every column of
 * `org.person_blocks` has its Zod key and none is extra; `org.fn_refuse_if_blocked` raises the
 * SQLSTATE and the two hints the TypeScript maps, speaks the neutral sentence {@link
 * NEUTRAL_BLOCK_REFUSAL} holds for every action, and knows no action {@link BLOCKED_ACTIONS} lacks;
 * and every guarded door calls it.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { columnDrift, readRepoFile, tableColumns } from "../core/table-contract.ts";
import {
	BLOCK_REFUSAL_CODE,
	BLOCKED_ACTIONS,
	BlockRefusalKind,
	NEUTRAL_BLOCK_REFUSAL,
	PersonBlockRowSchema,
} from "./blocks.ts";
import { test } from "@projective/testing";

const ORG_SQL = readRepoFile("supabase/migrations/00000011_tables_org.sql");
const GATE_SQL = readRepoFile("supabase/migrations/00001043_functions_org_blocks.sql");

/** The body of one function in a migration file. */
function body(sql: string, name: string): string {
	const at = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}`);
	assert(at >= 0, `${name} is defined`);
	return sql.slice(at, sql.indexOf("$$;", sql.indexOf("AS $$", at)));
}

test("org.person_blocks ⇄ PersonBlockRowSchema: zero drift", () => {
	const drift = columnDrift(
		tableColumns(ORG_SQL, "org.person_blocks"),
		Object.keys(PersonBlockRowSchema.shape),
	);
	assertEquals(drift, { missingKeys: [], extraKeys: [], staleAllowlist: [] });
});

test("fn_refuse_if_blocked raises the mapped SQLSTATE and hints", () => {
	const gate = body(GATE_SQL, "org.fn_refuse_if_blocked");
	assertStringIncludes(gate, `ERRCODE = '${BLOCK_REFUSAL_CODE}'`);
	for (const hint of BlockRefusalKind.options) assertStringIncludes(gate, `'${hint}'`);
});

test("the neutral sentences are the SQL's own, one per action and no more", () => {
	const gate = body(GATE_SQL, "org.fn_refuse_if_blocked");
	for (const action of BLOCKED_ACTIONS) {
		const sentence = NEUTRAL_BLOCK_REFUSAL[action].replaceAll("'", "''");
		assertStringIncludes(gate, `WHEN '${action}' THEN '${sentence}'`);
	}
	const actions = new Set([...gate.matchAll(/WHEN '([a-z]+)' THEN/g)].map((m) => m[1]));
	assertEquals([...actions].sort(), [...BLOCKED_ACTIONS].sort());
	// The other side's sentence never says what happened.
	for (const sentence of Object.values(NEUTRAL_BLOCK_REFUSAL)) {
		assert(!/block/i.test(sentence), `"${sentence}" never says "block"`);
	}
});

test("every guarded door calls the one gate", () => {
	const doors: Array<[string, string]> = [
		["supabase/migrations/00001160_functions_files.sql", "files.set_item_access"],
		["supabase/migrations/00001300_functions_comms_channels.sql", "comms.get_or_create_dm_thread"],
		["supabase/migrations/00001300_functions_comms_channels.sql", "comms.trg_dm_block_shield"],
		["supabase/migrations/00001130_functions_projects_stages.sql", "projects.invite_to_project"],
		["supabase/migrations/00001130_functions_projects_stages.sql", "projects.apply_to_project"],
		["supabase/migrations/00001130_functions_projects_stages.sql", "projects.apply_to_seat"],
		["supabase/migrations/00001020_functions_org_entities.sql", "org.invite_workspace_member"],
		["supabase/migrations/00001177_functions_marketplace_quotes.sql", "marketplace.request_quote"],
		["supabase/migrations/00001043_functions_org_blocks.sql", "org.tg_refuse_blocked_follow"],
	];
	for (const [file, fn] of doors) {
		assertStringIncludes(body(readRepoFile(file), fn), "org.fn_refuse_if_blocked", fn);
	}
});
