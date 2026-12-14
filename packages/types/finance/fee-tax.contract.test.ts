/**
 * The fee tax row schema against its table (LEGAL_COMPLIANCE LG8, Decision #649): every column of
 * `finance.fee_taxes` is a key of `FeeTaxRowSchema` and nothing else is, and the kind, source and
 * state CHECKs list exactly the vocabularies the types name.
 */
import { assertEquals } from "@std/assert";
import { columnDrift, readRepoFile, tableColumns } from "../core/table-contract.ts";
import { FEE_TAX_KINDS, FEE_TAX_SOURCES, FEE_TAX_STATES, FeeTaxRowSchema } from "./fee-tax.ts";
import { test } from "@projective/testing";

const FINANCE_SQL = readRepoFile("supabase/migrations/00000017_tables_finance.sql");
const TABLE = FINANCE_SQL.slice(FINANCE_SQL.indexOf("CREATE TABLE finance.fee_taxes"));

function checkValues(pattern: RegExp): string[] {
	const match = TABLE.match(pattern);
	if (!match) throw new Error(`no CHECK matching ${pattern} on finance.fee_taxes`);
	return [...match[1].matchAll(/'([^']*)'/g)].map((m) => m[1]);
}

test("finance.fee_taxes ⇄ FeeTaxRowSchema: zero drift", () => {
	const drift = columnDrift(tableColumns(FINANCE_SQL, "finance.fee_taxes"), Object.keys(FeeTaxRowSchema.shape));
	assertEquals(drift, { missingKeys: [], extraKeys: [], staleAllowlist: [] });
});

test("the kind, source and state CHECKs are the types' vocabularies", () => {
	assertEquals(checkValues(/kind text NOT NULL CHECK \(kind IN \(([^)]*)\)\)/), [...FEE_TAX_KINDS]);
	assertEquals(checkValues(/source text NOT NULL CHECK \(source IN \(([^)]*)\)\)/), [...FEE_TAX_SOURCES]);
	assertEquals(checkValues(/CHECK \(state IN \(([^)]*)\)\)/), [...FEE_TAX_STATES]);
});
