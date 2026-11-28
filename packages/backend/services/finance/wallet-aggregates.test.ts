/**
 * The wallet's totals are honest (FBP SV5): the hero total and every Available balance name the
 * currencies they could not convert (FA C13), and the personal "spent this month" sums each currency
 * and then converts once (FCA N33).
 */
import { assertEquals } from "@std/assert";
import type { FxRateTable } from "@projective/types/finance";
import { projectorFor } from "./commerce-money.ts";
import { spentThisMonthOf } from "./live-wallet.ts";
import type { TxnRow } from "./wallet-ledger.ts";
import { aggregateRef, availableOf, refOf, type WalletAccount } from "./wallet-scope.ts";

const AS_OF = "2026-11-27T11:00:00.000Z";
const TABLE: FxRateTable = {
	base: "GBP",
	rates: { GBP: 1, USD: 1.27, EUR: 1.17 },
	asOf: AS_OF,
	provider: "openexchangerates",
	stale: false,
	observed: {
		USD: { asOf: AS_OF, provider: "openexchangerates", stale: false },
		EUR: { asOf: AS_OF, provider: "openexchangerates", stale: false },
	},
};
const MONEY = projectorFor("GBP", TABLE);

function account(scope: WalletAccount["scope"], rows: [string, number][]): WalletAccount {
	return {
		scope,
		id: scope === "personal" ? "" : "0b5e3a52-3d0c-4c2e-9f61-2a7c1d9e8f00",
		key: scope === "personal" ? "personal" : "team:0b5e3a52-3d0c-4c2e-9f61-2a7c1d9e8f00",
		owner: { name: scope, handle: null, avatar: null } as unknown as WalletAccount["owner"],
		rows: rows.map(([currency, balance]) => ({
			id: `w-${scope}-${currency}`,
			owner_type: scope === "personal" ? "user" : scope,
			owner_id: "u1",
			currency,
			balance_cents: balance,
			approval_threshold_cents: null,
		})),
		role: null,
		capabilities: ["view"],
	};
}

// #region C13: the hero total and Available
Deno.test("C13: a wallet in a currency with no rate stays in the hero total's excluded list", () => {
	const personal = account("personal", [["GBP", 10_000], ["USD", 12_700]]);
	const team = account("team", [["JPY", 50_000], ["USD", 1_270]]);
	const hero = aggregateRef(MONEY, [personal, team]).available;
	assertEquals(
		hero.minor,
		10_000 + 11_000,
		"USD is summed across both wallets, then converted once",
	);
	assertEquals([hero.estimated, hero.asOf, hero.stale, hero.excluded], [true, AS_OF, false, [
		"JPY",
	]]);
	// The team's own Available says the same about itself; the personal one is an estimate too.
	assertEquals(availableOf(MONEY, team).excluded, ["JPY"]);
	assertEquals(refOf(MONEY, personal).available.excluded, []);
	assertEquals(refOf(MONEY, personal).available.estimated, true);
});

Deno.test("C13: a wallet held only in the display currency is exact", () => {
	const available = availableOf(MONEY, account("personal", [["GBP", 4_200]]));
	assertEquals([available.minor, available.estimated, available.asOf, available.excluded], [
		4_200,
		false,
		null,
		[],
	]);
	assertEquals(availableOf(MONEY, account("personal", [])).minor, 0);
});
// #endregion

// #region N33: spent this month
const NOW = Date.parse("2026-11-20T12:00:00.000Z");

function debit(id: string, minor: number, currency: string, reason: string, at: string): TxnRow {
	return {
		id,
		wallet_id: "w1",
		direction: "debit",
		amount_cents: minor,
		currency,
		reason,
		ref_table: null,
		ref_id: null,
		fund_state: null,
		created_at: at,
	};
}

Deno.test("N33: spent this month sums each currency first, then converts once", () => {
	const rows: TxnRow[] = [
		// Three one-cent payments: converted one by one they are 1p each (3p); summed first, 3¢ is 2p.
		debit("a", 1, "USD", "order_payment", "2026-11-02T09:00:00.000Z"),
		debit("b", 1, "USD", "order_payment", "2026-11-10T09:00:00.000Z"),
		debit("c", 1, "USD", "escrow_hold", "2026-11-18T09:00:00.000Z"),
		debit("d", 500, "GBP", "escrow_hold", "2026-11-03T09:00:00.000Z"),
		// Before the month, a credit and a payout are not spending.
		debit("e", 9_999, "GBP", "order_payment", "2026-10-31T23:59:59.000Z"),
		{
			...debit("f", 7_000, "GBP", "order_payment", "2026-11-05T09:00:00.000Z"),
			direction: "credit",
		},
		debit("g", 3_000, "GBP", "payout", "2026-11-06T09:00:00.000Z"),
	];
	const spent = spentThisMonthOf(MONEY, rows, NOW);
	assertEquals(spent.minor, 500 + 2);
	assertEquals([spent.estimated, spent.asOf, spent.excluded], [true, AS_OF, []]);
});

Deno.test("N33: a month's spend in a currency with no rate is named, not dropped", () => {
	const spent = spentThisMonthOf(MONEY, [
		debit("a", 500, "GBP", "order_payment", "2026-11-02T09:00:00.000Z"),
		debit("b", 9_000, "JPY", "order_payment", "2026-11-03T09:00:00.000Z"),
	], NOW);
	assertEquals([spent.minor, spent.estimated, spent.excluded], [500, false, ["JPY"]]);
});
// #endregion
