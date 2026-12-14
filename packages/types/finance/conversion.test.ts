/**
 * Converting between one's own wallets (FBP DB18): the TypeScript mirror of the database's arithmetic,
 * pinned to the figures `supabase/probes/wallet_conversion.sql` asserts against
 * `finance.fn_fx_own_conversion_minor`, so the amount a person is shown and the amount moved cannot drift.
 */
import { assertEquals } from "@std/assert";
import { ownConversionMinor, ownConversionPreviewOf, rateChangedDetailOf } from "./conversion.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

const PROBE = new URL("../../../supabase/probes/wallet_conversion.sql", import.meta.url);

test("ownConversionMinor: GBP → EUR at 1.17 with 150 bp matches the probe (147 · 9853 · 11528)", () => {
	const figures = ownConversionMinor({
		fromMinor: 10000,
		fromRate: "1",
		toRate: "1.1700000000",
		fromExponent: 2,
		toExponent: 2,
		spreadBp: 150,
	});
	assertEquals(figures, { spreadMinor: 147, principalMinor: 9853, toMinor: 11528 });
	const probe = readFileSync(PROBE, "utf8");
	assertEquals(probe.includes("10000, 11528, ''probe-db18-k1''"), true);
});

test("ownConversionMinor: a zero-exponent target floors in whole yen (18917)", () => {
	const figures = ownConversionMinor({
		fromMinor: 10000,
		fromRate: "1",
		toRate: "192.0000000000",
		fromExponent: 2,
		toExponent: 0,
		spreadBp: 150,
	});
	assertEquals(figures.toMinor, 18917);
	assertEquals(readFileSync(PROBE, "utf8").includes("10000, 18917, ''probe-db18-k6''"), true);
});

test("ownConversionMinor: the margin never exceeds its rate on the principal, and no margin converts all", () => {
	for (const sent of [1, 99, 101, 10150, 123457, 9_999_999]) {
		const f = ownConversionMinor({
			fromMinor: sent,
			fromRate: "1",
			toRate: "1",
			fromExponent: 2,
			toExponent: 2,
			spreadBp: 150,
		});
		assertEquals(f.spreadMinor + f.principalMinor, sent);
		assertEquals(f.spreadMinor * 10000 <= f.principalMinor * 150, true);
	}
	const none = ownConversionMinor({
		fromMinor: 5000,
		fromRate: "1.27",
		toRate: "1.17",
		fromExponent: 2,
		toExponent: 2,
		spreadBp: 0,
	});
	assertEquals(none.spreadMinor, 0);
	assertEquals(none.toMinor, 4606);
});

test("ownConversionPreviewOf maps the door's jsonb, and rateChangedDetailOf reads its DETAIL", () => {
	const preview = ownConversionPreviewOf({
		from_wallet_id: "f3758597-faf9-4591-9eca-f76aa68a6d0b",
		from_currency: "GBP",
		to_currency: "EUR",
		from_minor: 10000,
		principal_minor: 9853,
		spread_bp: 150,
		spread_minor: 147,
		to_minor: 11528,
		mid_rate: 1.17,
		rate_as_of: "2026-11-27T23:37:01.500173+00:00",
		rate_provider: "probe",
		available_minor: 100000,
	});
	assertEquals(preview.midRate, "1.1700000000");
	assertEquals(preview.toMinor, 11528);
	assertEquals(rateChangedDetailOf('{"to_minor": 11600, "to_currency": "EUR"}'), {
		toMinor: 11600,
		toCurrency: "EUR",
	});
	assertEquals(rateChangedDetailOf("not json"), null);
});
