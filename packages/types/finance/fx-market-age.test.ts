/**
 * A rate's age in market time (Decision #539 (a), ruled B + C; Decision #577): `fxMarketAgeMs` against
 * the vectors `supabase/probes/fx_market_age.sql` runs `finance.fn_fx_market_hours` on, read from that
 * file, so the stale mark FxService shows and the quote door's `fx_rate_stale` refusal cannot drift
 * apart without a failure here, on a laptop with no database.
 */
import { assert, assertEquals } from "@std/assert";
import { FX_RATE_MAX_AGE_HOURS, fxMarketAgeMs } from "./fx.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

const PROBE = new URL("../../../supabase/probes/fx_market_age.sql", import.meta.url);
const HOUR_MS = 60 * 60 * 1000;

/** The probe's `(from, to, market hours)` rows. */
function vectors(): { from: string; to: string; hours: number }[] {
	const text = readFileSync(PROBE, "utf8").replace(/\r\n/g, "\n");
	const rows = [...text.matchAll(/^\s*\('(\S+?)', '(\S+?)', ([0-9.]+)\),?$/gm)].map((m) => ({
		from: m[1],
		to: m[2],
		hours: Number(m[3]),
	}));
	if (rows.length < 10) throw new Error(`fx_market_age.sql: only ${rows.length} vectors parsed`);
	return rows;
}

test("fxMarketAgeMs: matches finance.fn_fx_market_hours on every probe vector", () => {
	for (const v of vectors()) {
		assertEquals(
			fxMarketAgeMs(Date.parse(v.from), Date.parse(v.to)),
			v.hours * HOUR_MS,
			`${v.from} → ${v.to}`,
		);
	}
});

test("fxMarketAgeMs: a Friday-afternoon rate is still fresh on Monday morning", () => {
	const friday = Date.parse("2026-11-27T16:00:00Z");
	const monday = Date.parse("2026-11-30T09:00:00Z");
	assert(monday - friday > FX_RATE_MAX_AGE_HOURS * HOUR_MS);
	assertEquals(fxMarketAgeMs(friday, monday), 17 * HOUR_MS);
	assert(
		fxMarketAgeMs(friday, Date.parse("2026-11-30T17:00:00Z")) > FX_RATE_MAX_AGE_HOURS * HOUR_MS,
	);
});

test("fxMarketAgeMs: 0 for a reversed, equal or non-finite pair", () => {
	assertEquals(fxMarketAgeMs(2, 1), 0);
	assertEquals(fxMarketAgeMs(1, 1), 0);
	assertEquals(fxMarketAgeMs(Number.NaN, 1), 0);
	assertEquals(fxMarketAgeMs(0, Number.POSITIVE_INFINITY), 0);
});
