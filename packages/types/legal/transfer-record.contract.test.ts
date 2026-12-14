/**
 * The transfer record's row schema against its table (LEGAL_COMPLIANCE LG4, Decision #643): every
 * column of `projects.ip_transfer_deeds` is a key of `IpTransferDeedRowSchema` and nothing else is,
 * and the state CHECK lists exactly the lifecycle the types name.
 */
import { assertEquals } from "@std/assert";
import { columnDrift, readRepoFile, tableColumns } from "../core/table-contract.ts";
import { IpTransferDeedRowSchema, TRANSFER_RECORD_STATES } from "./transfer-record.ts";
import { test } from "@projective/testing";

const FINANCE_SQL = readRepoFile("supabase/migrations/00000017_tables_finance.sql");

test("projects.ip_transfer_deeds ⇄ IpTransferDeedRowSchema: zero drift", () => {
	const drift = columnDrift(
		tableColumns(FINANCE_SQL, "projects.ip_transfer_deeds"),
		Object.keys(IpTransferDeedRowSchema.shape),
		{ rename: { payloadSha256: "payload_sha256" } },
	);
	assertEquals(drift, { missingKeys: [], extraKeys: [], staleAllowlist: [] });
});

test("the state CHECK is the record's lifecycle", () => {
	const at = FINANCE_SQL.indexOf("CREATE TABLE projects.ip_transfer_deeds");
	const check = FINANCE_SQL.slice(at).match(
		/state text NOT NULL DEFAULT 'requested' CHECK \(state IN \(([^)]*)\)\)/,
	);
	if (!check) throw new Error("no state CHECK on projects.ip_transfer_deeds");
	assertEquals([...check[1].matchAll(/'([^']*)'/g)].map((m) => m[1]), [...TRANSFER_RECORD_STATES]);
});
