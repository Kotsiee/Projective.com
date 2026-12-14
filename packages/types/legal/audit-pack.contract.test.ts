/**
 * The audit pack's row schema against its table (LEGAL_COMPLIANCE LG5, Decision #646): every column
 * of `projects.audit_packs` is a key of `AuditPackRowSchema` and nothing else is, and the status,
 * side and failure CHECKs list exactly the vocabularies the types name.
 */
import { assertEquals } from "@std/assert";
import { columnDrift, readRepoFile, tableColumns } from "../core/table-contract.ts";
import {
	AUDIT_PACK_FAILURES,
	AUDIT_PACK_SIDES,
	AUDIT_PACK_STATUSES,
	AuditPackRowSchema,
} from "./audit-pack.ts";
import { test } from "@projective/testing";

const FINANCE_SQL = readRepoFile("supabase/migrations/00000017_tables_finance.sql");
const TABLE = FINANCE_SQL.slice(FINANCE_SQL.indexOf("CREATE TABLE projects.audit_packs"));

/** The quoted values of the first CHECK matching `pattern` in the table. */
function checkValues(pattern: RegExp): string[] {
	const match = TABLE.match(pattern);
	if (!match) throw new Error(`no CHECK matching ${pattern} on projects.audit_packs`);
	return [...match[1].matchAll(/'([^']*)'/g)].map((m) => m[1]);
}

test("projects.audit_packs ⇄ AuditPackRowSchema: zero drift", () => {
	const drift = columnDrift(
		tableColumns(FINANCE_SQL, "projects.audit_packs"),
		Object.keys(AuditPackRowSchema.shape),
		{ rename: { manifestSha256: "manifest_sha256" } },
	);
	assertEquals(drift, { missingKeys: [], extraKeys: [], staleAllowlist: [] });
});

test("the status, side and failure CHECKs are the types' vocabularies", () => {
	assertEquals(checkValues(/CHECK \(status IN \(([^)]*)\)\)/), [...AUDIT_PACK_STATUSES]);
	assertEquals(checkValues(/side text NOT NULL CHECK \(side IN \(([^)]*)\)\)/), [
		...AUDIT_PACK_SIDES,
	]);
	assertEquals(checkValues(/failure_reason IN \(([^)]*)\)/), [...AUDIT_PACK_FAILURES]);
});
