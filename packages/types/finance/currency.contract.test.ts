/**
 * The minor-unit exponent is ONE list (FA C10, Decision #435): `currencyExponent` in `format.ts`
 * (re-exported by `wallet.ts` and by `@projective/ui`'s currency store) and
 * `finance.fn_currency_exponent` in `00001200`. They decide where the decimal point goes in every
 * stored amount, every formatted figure and every conversion, so this test holds the TS list, the name
 * the UI store exports and SQL to the same answer for EVERY three-letter code, on a laptop with no
 * database.
 */
import { assertEquals } from "@std/assert";
import { currencyExponent as uiExponent } from "@ui/display/core/currency-store.ts";
import { currencyExponent } from "./wallet.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

const CORE = new URL(
	"../../../supabase/migrations/00001200_functions_finance_core.sql",
	import.meta.url,
);

/** `fn_currency_exponent`'s listed codes and their exponents, parsed from the migration. */
function sqlExponents(): Map<string, number> {
	const sql = readFileSync(CORE, "utf8").replace(/\r\n/g, "\n");
	const start = sql.indexOf("CREATE OR REPLACE FUNCTION finance.fn_currency_exponent");
	const end = sql.indexOf("\n$$;", start);
	if (start < 0 || end < 0) throw new Error("finance.fn_currency_exponent not found in 00001200");
	const body = sql.slice(start, end);
	if (!/ELSE 2\b/.test(body)) {
		throw new Error("finance.fn_currency_exponent no longer defaults to 2");
	}
	const out = new Map<string, number>();
	for (const m of body.matchAll(/ARRAY\[([^\]]+)\]\) THEN (\d)/g)) {
		for (const code of m[1].matchAll(/'([A-Z]{3})'/g)) out.set(code[1], Number(m[2]));
	}
	return out;
}

/** Every code `[A-Z]{3}` admits: the space every currency column's CHECK allows (DB8, #538). */
function* everyCode(): Generator<string> {
	const A = "A".charCodeAt(0);
	for (let i = 0; i < 26; i++) {
		for (let j = 0; j < 26; j++) {
			for (let k = 0; k < 26; k++) yield String.fromCharCode(A + i, A + j, A + k);
		}
	}
}

test("C10: the TS, UI and SQL exponents agree on every three-letter code", () => {
	const sql = sqlExponents();
	let listed = 0;
	for (const code of everyCode()) {
		const expected = sql.get(code) ?? 2;
		if (expected !== 2) listed++;
		assertEquals(currencyExponent(code), expected, `${code}: packages/types`);
		assertEquals(uiExponent(code), expected, `${code}: packages/ui`);
	}
	// The list itself: 17 zero-decimal and 7 three-decimal codes (ISO 4217).
	assertEquals(listed, 24);
	assertEquals([...sql.values()].filter((e) => e === 0).length, 17);
	assertEquals([...sql.values()].filter((e) => e === 3).length, 7);
});

test("C10: every side reads a code as SQL does, case-blind and trimmed", () => {
	for (const raw of ["kwd", " KWD ", "jpy", "\tisk", "gbp "]) {
		const sql = sqlExponents().get(raw.trim().toUpperCase()) ?? 2;
		assertEquals([currencyExponent(raw), uiExponent(raw)], [sql, sql], JSON.stringify(raw));
	}
});
