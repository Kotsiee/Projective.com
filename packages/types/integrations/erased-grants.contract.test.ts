/**
 * The erased-grant outbox against the migrations it mirrors (PRD-C38, Decision #741).
 *
 * Reads the consolidated migrations, never a live database: `integrations.erased_grants` is compared
 * column for key with {@link ErasedGrantRowSchema}; the claim door's result columns are the keys of
 * {@link ErasedGrantSchema}, which the erasure sweep parses each claimed row with; and the outbox holds
 * no person, so an erased account leaves nothing here that names them.
 */
import { assert, assertEquals } from "@std/assert";
import { columnDrift, readRepoFile, tableColumns } from "../core/table-contract.ts";
import { ErasedGrantSchema } from "../org/account-lifecycle.ts";
import { ErasedGrantRowSchema } from "./secrets.ts";
import { test } from "@projective/testing";

const TABLES = readRepoFile("supabase/migrations/00000020_tables_integrations.sql").replace(
	/\r\n/g,
	"\n",
);
const DOORS = readRepoFile("supabase/migrations/00001060_functions_org_account_lifecycle.sql")
	.replace(
		/\r\n/g,
		"\n",
	);

test("integrations.erased_grants: every column has a key and every key a column", () => {
	const drift = columnDrift(
		tableColumns(TABLES, "integrations.erased_grants"),
		Object.keys(ErasedGrantRowSchema.shape),
	);
	assertEquals(drift, { missingKeys: [], extraKeys: [], staleAllowlist: [] });
});

test("integrations.erased_grants holds no person and no API secret", () => {
	const columns = tableColumns(TABLES, "integrations.erased_grants");
	for (const column of columns) {
		assert(
			!/user|person|owner|email|label|api_secret/.test(column),
			`${column} names a person or a secret`,
		);
	}
});

test("security.claim_erased_grants returns exactly the keys the sweep parses", () => {
	const start = DOORS.indexOf("CREATE OR REPLACE FUNCTION security.claim_erased_grants(");
	assert(start >= 0, "security.claim_erased_grants is gone");
	const table = DOORS.slice(DOORS.indexOf("RETURNS TABLE (", start), DOORS.indexOf("\n)\n", start));
	const columns = [...table.matchAll(/^\s+([a-z_]+) [a-z]+,?$/gm)].map((m) => m[1]);
	assertEquals(columns.sort(), Object.keys(ErasedGrantSchema.shape).sort());
});
