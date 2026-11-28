/**
 * The money projector's honesty (FBP SV5): an aggregate says when it is an estimate, how old its
 * oldest rate is, whether any rate is stale, and which currencies it could not convert (FA C13); a
 * converted price carries its rate's age, provider and staleness (FA C6); every origin's rate is stated
 * at four significant figures (FA C9); every string is written in the viewer's locale (FA C12).
 */
import { assert, assertEquals } from "@std/assert";
import type { FxRateTable } from "@projective/types/finance";
import { projectorFor } from "./commerce-money.ts";

const FEED = "openexchangerates";
const NOW = "2026-11-27T12:00:00.000Z";
const HOUR_AGO = "2026-11-27T11:00:00.000Z";
const SEEDED = "2026-08-01T00:00:00.000Z";

/** GBP-based, as the feed writes it; no JPY rate; NGN still on its stale seed floor. */
const TABLE: FxRateTable = {
	base: "GBP",
	rates: { GBP: 1, USD: 1.27, EUR: 1.17, NGN: 1980 },
	asOf: NOW,
	provider: FEED,
	stale: false,
	observed: {
		USD: { asOf: NOW, provider: FEED, stale: false },
		EUR: { asOf: HOUR_AGO, provider: FEED, stale: false },
		NGN: { asOf: SEEDED, provider: "seed", stale: true },
	},
};

const gbp = projectorFor("GBP", TABLE);

// #region C13: aggregates
Deno.test("C13: a currency with no rate is named in excluded, never added and never dropped", () => {
	const total = gbp.aggregate([
		{ minor: 1_000, currency: "GBP" },
		{ minor: 1_270, currency: "USD" },
		{ minor: 5_000, currency: "JPY" },
	]);
	assertEquals(total.minor, 2_000, "£10.00 + $12.70 at 1.27; the ¥5,000 is not added");
	assertEquals(total.currency, "GBP");
	assertEquals(total.excluded, ["JPY"]);
	assertEquals([total.estimated, total.asOf, total.stale], [true, NOW, false]);
	assertEquals(total.origin, null, "a sum of several currencies has no origin");
});

Deno.test("C13: a sum held only in the display currency is exact, not an estimate", () => {
	const total = gbp.aggregate([{ minor: 1_000, currency: "GBP" }, { minor: 250, currency: "gbp" }]);
	assertEquals(
		[total.minor, total.estimated, total.asOf, total.stale, total.excluded, total.origin],
		[1_250, false, null, false, [], null],
	);
	assertEquals(gbp.aggregate([]).minor, 0);
	assertEquals(gbp.aggregate([]).estimated, false);
});

Deno.test("C13: each currency is summed where it is held and converted once", () => {
	// Three one-cent lines: converted one by one each rounds to 1p (3p); summed first, 3¢ is 2p.
	const total = gbp.aggregate([1, 1, 1].map((minor) => ({ minor, currency: "USD" })));
	assertEquals(total.minor, 2);
	// One currency other than the display's is a price in it: it keeps its origin and the rate's facts.
	assertEquals(total.origin?.minor, 3);
	assertEquals(total.origin?.currency, "USD");
	assertEquals([total.origin?.asOf, total.origin?.provider, total.origin?.stale], [
		NOW,
		FEED,
		false,
	]);
});

Deno.test("C13: a stale rate marks the total stale, and asOf is the oldest rate used", () => {
	const total = gbp.aggregate([
		{ minor: 1_270, currency: "USD" },
		{ minor: 1_170, currency: "EUR" },
		{ minor: 198_000, currency: "NGN" },
	]);
	assertEquals(total.minor, 1_000 + 1_000 + 100);
	assertEquals([total.estimated, total.stale, total.asOf], [true, true, SEEDED]);
	const fresh = gbp.aggregate([{ minor: 1_270, currency: "USD" }, {
		minor: 1_170,
		currency: "EUR",
	}]);
	assertEquals([fresh.stale, fresh.asOf], [false, HOUR_AGO], "the older of two fresh rates");
});

Deno.test("C13: a combined figure carries every part's marks; a part in another currency is never added", () => {
	const held = gbp.aggregate([{ minor: 1_270, currency: "USD" }, { minor: 9, currency: "JPY" }]);
	const exact = gbp.aggregate([{ minor: 500, currency: "GBP" }]);
	const capital = gbp.combine([held, exact]);
	assertEquals([capital.minor, capital.estimated, capital.asOf, capital.excluded], [
		1_500,
		true,
		NOW,
		["JPY"],
	]);
	assertEquals(gbp.combine([held, exact], held.minor - exact.minor).minor, 500, "a net figure");
	const foreign = { ...exact, currency: "EUR" };
	const mixed = gbp.combine([exact, foreign]);
	assertEquals([mixed.minor, mixed.excluded], [500, ["EUR"]]);
	assertEquals(gbp.combine([exact, exact]).estimated, false);
});
// #endregion

// #region C6: a converted price states its rate's age
Deno.test("C6: a converted price carries the age, provider and staleness of the rate it used", () => {
	const fresh = gbp.price(1_270, "USD");
	assertEquals(fresh.minor, 1_000);
	assertEquals(fresh.origin, {
		minor: 1_270,
		currency: "USD",
		display: "US$12.70",
		fxRate: 1 / 1.27,
		asOf: NOW,
		stale: false,
		provider: FEED,
	});
	const seeded = gbp.price(198_000, "NGN").origin;
	assertEquals([seeded?.asOf, seeded?.stale, seeded?.provider], [SEEDED, true, "seed"]);
	// Triangulated: USD → NGN reads both quotes, so it is as old (and as stale) as the older one.
	const ngn = projectorFor("NGN", TABLE).price(1_270, "USD").origin;
	assertEquals([ngn?.asOf, ngn?.stale, ngn?.provider], [SEEDED, true, "seed"]);
	assertEquals(gbp.price(500, "GBP").origin, null, "nothing converted, nothing disclosed");
});
// #endregion

// #region C9: every origin's rate, at four significant figures
Deno.test("C9: NGN's rate label keeps four significant figures, not four decimal places", () => {
	const s = gbp.settlementFor([gbp.price(198_000, "NGN")]);
	assertEquals(s.rateLabel, "1 NGN = 0.0005051 GBP");
	assertEquals(s.rates, [{ currency: "NGN", rate: 1 / 1980, label: "1 NGN = 0.0005051 GBP" }]);
	assertEquals(s.fxRate, 1 / 1980, "the snapshot keeps the exact multiplier");
	assertEquals([s.stale, s.provider, s.fxAsOf, s.originCurrency], [true, "seed", SEEDED, "NGN"]);
	assertEquals(s.asOfLabel, "1 Aug 2026 00:00 UTC");
});

Deno.test("C9: every origin currency gets its own rate; the oldest observation is the one stated", () => {
	const s = gbp.settlementFor([
		gbp.price(1_270, "USD"),
		gbp.price(198_000, "NGN"),
		gbp.price(2_540, "USD"),
		gbp.price(100, "GBP"),
	]);
	assertEquals(s.rates.map((r) => r.label), ["1 USD = 0.7874 GBP", "1 NGN = 0.0005051 GBP"]);
	assertEquals([s.rateLabel, s.originCurrency], ["1 USD = 0.7874 GBP", "USD"]);
	assertEquals([s.fxAsOf, s.stale, s.provider], [SEEDED, true, "seed"]);
});

Deno.test("C9: a same-currency checkout quotes no rate at all", () => {
	const s = gbp.settlementFor([gbp.price(100, "GBP"), gbp.derived(300)]);
	assertEquals(
		[s.fxRate, s.rateLabel, s.asOfLabel, s.originCurrency, s.rates, s.stale, s.provider],
		[null, null, null, null, [], false, null],
	);
});
// #endregion

// #region C12: the viewer's locale
Deno.test("C12: every figure and rate is written in the viewer's locale", () => {
	const de = projectorFor("GBP", TABLE, "de-DE");
	assertEquals(de.locale, "de-DE");
	assertEquals(
		de.derived(123_456).display,
		new Intl.NumberFormat("de-DE", { style: "currency", currency: "GBP" }).format(1_234.56),
	);
	assertEquals(
		de.price(1_270, "USD").origin?.display,
		new Intl.NumberFormat("de-DE", {
			style: "currency",
			currency: "USD",
		}).format(12.7),
	);
	assertEquals(de.settlementFor([de.price(198_000, "NGN")]).rateLabel, "1 NGN = 0,0005051 GBP");
	assert(de.aggregate([{ minor: 1_270, currency: "USD" }]).display.includes("10,00"));
});

Deno.test("C12: an absent or unknown locale writes in en-GB", () => {
	for (const locale of [undefined, null, "", "xx-YY", "not a locale"]) {
		const p = projectorFor("GBP", TABLE, locale);
		assertEquals([p.locale, p.derived(123_456).display], ["en-GB", "£1,234.56"], String(locale));
	}
	assertEquals(projectorFor("GBP", TABLE, "en_us").locale, "en-US");
});
// #endregion
