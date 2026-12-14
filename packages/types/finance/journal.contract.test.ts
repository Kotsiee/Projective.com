/**
 * The journal's chart in TypeScript against the SQL that enforces it (FBP MR8a, Decision #463): the
 * account codes and kinds of `ck_journal_accounts_chart` (00000017) and `finance.fn_journal_account_kind`
 * (00001200) are exactly `JOURNAL_ACCOUNT_KIND`, and the ties `finance.v_journal_ties` (00003004) names
 * are exactly `JournalTie`. A code or tie added on one side only fails here.
 */
import { assertEquals } from "@std/assert";
import { readRepoFile } from "../core/table-contract.ts";
import { JOURNAL_ACCOUNT_KIND, JournalAccountCode, JournalTie } from "./journal.ts";
import { test } from "@projective/testing";

const TABLES = readRepoFile("supabase/migrations/00000017_tables_finance.sql");
const CORE = readRepoFile("supabase/migrations/00001200_functions_finance_core.sql");
const VIEWS = readRepoFile("supabase/migrations/00003004_views_finance_integrations_analytics.sql");

const sorted = (pairs: Array<[string, string]>) => pairs.sort(([a], [b]) => a.localeCompare(b));
const expected = sorted(Object.entries(JOURNAL_ACCOUNT_KIND));

test("the chart CHECK holds exactly JOURNAL_ACCOUNT_KIND", () => {
	const check = TABLES.slice(
		TABLES.indexOf("ck_journal_accounts_chart"),
		TABLES.indexOf("ck_journal_accounts_system"),
	);
	const pairs = [...check.matchAll(/\('([a-z_]+)', '([a-z]+)'\)/g)].map((
		m,
	): [string, string] => [m[1], m[2]]);
	assertEquals(sorted(pairs), expected);
	assertEquals([...JournalAccountCode.options].sort(), expected.map(([code]) => code).sort());
});

test("finance.fn_journal_account_kind answers JOURNAL_ACCOUNT_KIND", () => {
	const fn = CORE.slice(
		CORE.indexOf("FUNCTION finance.fn_journal_account_kind"),
		CORE.indexOf("FUNCTION finance.fn_journal_refuse"),
	);
	const pairs = [...fn.matchAll(/WHEN '([a-z_]+)' THEN '([a-z]+)'/g)].map((
		m,
	): [string, string] => [m[1], m[2]]);
	assertEquals(sorted(pairs), expected);
});

test("finance.v_journal_ties ties exactly JournalTie", () => {
	const view = VIEWS.slice(VIEWS.indexOf("VIEW finance.v_journal_ties"));
	const values = view.slice(
		view.indexOf("CROSS JOIN LATERAL (VALUES"),
		view.indexOf(") AS x (tie"),
	);
	const ties = [...values.matchAll(/\('([a-z_]+)',/g)].map((m) => m[1]);
	assertEquals(ties.sort(), [...JournalTie.options].sort());
});
