/**
 * The wallet's totals are honest (FBP SV5): the hero total and every Available balance name the
 * currencies they could not convert (FA C13), and the personal "spent this month" sums each currency
 * and then converts once (FCA N33). Every figure folds the database's sums (`finance.ledger_totals`,
 * `finance.ledger_project_flow`), never the newest lines (audit D-03, O·WP11).
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { type FxRateTable, LEDGER_REASONS, TxnCategory } from "@projective/types/finance";
import { projectorFor } from "./commerce-money.ts";
import {
	accruingTotals,
	lifetimeOf,
	monthStartUTC,
	movedByProject,
	spentThisMonthOf,
} from "./live-wallet.ts";
import { categoryReasons, type LedgerTotalRow } from "./wallet-ledger.ts";
import {
	aggregateEarmarked,
	aggregateRef,
	availableOf,
	earmarkedOf,
	refOf,
	simulatedViewer,
	type WalletAccount,
	type WalletViewer,
} from "./wallet-scope.ts";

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

function account(
	scope: WalletAccount["scope"],
	rows: [string, number][],
	earmarks: Readonly<Record<string, number>> = {},
): WalletAccount {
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
			earmarked_cents: earmarks[currency] ?? 0,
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

// #region M6: Available less what the pots earmark (FBP UI3)
Deno.test("M6: Available is the balance less the pots, and Earmarked beside it adds back to the balance", () => {
	const saver = account("personal", [["GBP", 10_000], ["USD", 12_700]], { GBP: 2_500, USD: 1_270 });
	const available = availableOf(MONEY, saver);
	const earmarked = earmarkedOf(MONEY, saver);
	assertEquals(
		available.minor,
		7_500 + 9_000,
		"each currency nets its own pots, then converts once",
	);
	assertEquals(earmarked.minor, 2_500 + 1_000);
	assertEquals(
		MONEY.combine([available, earmarked]).minor,
		availableOf(MONEY, account("personal", [["GBP", 10_000], ["USD", 12_700]])).minor,
		"the two together are the wallet balance",
	);
	assertEquals(
		refOf(MONEY, saver).available.minor,
		available.minor,
		"the switcher reads the same Available",
	);
	const team = account("team", [["GBP", 4_000]], { GBP: 4_000 });
	assertEquals(
		aggregateRef(MONEY, [saver, team]).available.minor,
		available.minor,
		"a fully earmarked vault adds nothing spendable",
	);
	assertEquals(aggregateEarmarked(MONEY, [saver, team]).minor, earmarked.minor + 4_000);
	assertEquals(
		earmarkedOf(MONEY, account("personal", [["GBP", 900]])).minor,
		0,
		"no pots, nothing earmarked",
	);
});

const VIEWER: WalletViewer = {
	userId: "u1",
	isFreelancer: true,
	kycStatus: "verified",
	kycTier: 3,
	payoutReady: true,
	hasPayoutAccount: true,
};

Deno.test("R13: walletVerification draws the viewer at each step of the gate, and auto is the real one", () => {
	assertEquals(simulatedViewer(VIEWER, "auto"), VIEWER);
	const facts = (v: WalletViewer) => [v.kycStatus, v.kycTier, v.payoutReady, v.hasPayoutAccount];
	assertEquals(facts(simulatedViewer(VIEWER, "unverified")), ["unverified", null, false, false]);
	assertEquals(facts(simulatedViewer(VIEWER, "pending")), ["pending", null, false, false]);
	assertEquals(facts(simulatedViewer(VIEWER, "verified_not_ready")), ["verified", 3, false, false]);
	const unverified = {
		...VIEWER,
		kycStatus: null,
		kycTier: null,
		payoutReady: false,
		hasPayoutAccount: false,
	};
	assertEquals(facts(simulatedViewer(unverified, "ready")), ["verified", 2, true, true]);
	assertEquals(
		simulatedViewer(VIEWER, "pending").isFreelancer,
		true,
		"who sells is never simulated",
	);
});
// #endregion

// #region N33: spent this month
const NOW = Date.parse("2026-11-20T12:00:00.000Z");

/** A month-to-date `finance.ledger_totals` row: the database already summed and windowed it. */
function total(
	direction: "credit" | "debit",
	minor: number,
	currency: string,
	reason: string,
	lines = 1,
): LedgerTotalRow {
	return {
		currency,
		direction,
		reason,
		total_cents: minor,
		line_count: lines,
		first_at: "2026-11-02T09:00:00.000Z",
	};
}

Deno.test("N33: the month starts on the 1st, UTC", () => {
	assertEquals(monthStartUTC(NOW), "2026-11-01T00:00:00.000Z");
	assertEquals(monthStartUTC(Date.parse("2026-12-01T00:00:00.000Z")), "2026-12-01T00:00:00.000Z");
	assertEquals(monthStartUTC(Date.parse("2026-11-30T23:59:59.999Z")), "2026-11-01T00:00:00.000Z");
});

Deno.test("N33: spent this month sums each currency first, then converts once", () => {
	const rows: LedgerTotalRow[] = [
		// Three one-cent USD lines: converted one by one they are 1p each (3p); summed first, 3¢ is 2p.
		total("debit", 2, "USD", "order_payment", 2),
		total("debit", 1, "USD", "escrow_hold"),
		total("debit", 500, "GBP", "escrow_hold"),
		// A credit and a payout are not spending.
		total("credit", 7_000, "GBP", "order_payment"),
		total("debit", 3_000, "GBP", "payout"),
	];
	const spent = spentThisMonthOf(MONEY, rows);
	assertEquals(spent.minor, 500 + 2);
	assertEquals([spent.estimated, spent.asOf, spent.excluded], [true, AS_OF, []]);
});

Deno.test("N33: a month's spend in a currency with no rate is named, not dropped", () => {
	const spent = spentThisMonthOf(MONEY, [
		total("debit", 500, "GBP", "order_payment"),
		total("debit", 9_000, "JPY", "order_payment"),
	]);
	assertEquals([spent.minor, spent.estimated, spent.excluded], [500, false, ["JPY"]]);
});
// #endregion

// #region D-03: every figure from the database's sums (O·WP11)
Deno.test("D-20: a category resolves to each direction's reason codes, over every code the CHECK admits", () => {
	const covered = { credit: [] as string[], debit: [] as string[] };
	for (const category of TxnCategory.options) {
		const reasons = categoryReasons(category);
		covered.credit.push(...reasons.credit);
		covered.debit.push(...reasons.debit);
	}
	// Each direction files every code in exactly one category, the simulator's too.
	assertEquals([...covered.credit].sort(), [...LEDGER_REASONS].sort());
	assertEquals([...covered.debit].sort(), [...LEDGER_REASONS].sort());
	// A code that reads differently by direction lands in a different category for each.
	assert(categoryReasons("earning").credit.includes("team_distribution"));
	assertFalse(categoryReasons("earning").debit.includes("team_distribution"));
	assert(categoryReasons("transfer").debit.includes("team_distribution"));
	assert(categoryReasons("deposit").credit.includes("simulated_top_up"));
	assert(categoryReasons("spend").debit.includes("simulated_top_up"));
	assertEquals(categoryReasons("withdrawal"), { credit: [], debit: [] });
});

Deno.test("D-03: lifetime is a seller's earnings, or a buyer's spend and escrow funding", () => {
	const totals = [
		total("credit", 120_000, "GBP", "escrow_release", 1_200),
		total("credit", 5_000, "GBP", "topup"),
		total("debit", 700, "GBP", "order_payment"),
		total("debit", 300, "GBP", "escrow_hold"),
		total("debit", 50, "GBP", "fx_spread"),
	];
	assertEquals(lifetimeOf(MONEY, totals, true).minor, 120_000);
	assertEquals(lifetimeOf(MONEY, totals, false).minor, 1_000);
});

Deno.test("D-03: the accruing statement splits money out from fees, each currency converted once", () => {
	const current = accruingTotals(MONEY, [
		total("credit", 9_000, "GBP", "topup"),
		total("debit", 2_000, "GBP", "order_payment"),
		total("debit", 40, "GBP", "fx_spread"),
		total("debit", 2, "USD", "platform_fee", 2),
		total("debit", 1, "USD", "instant_payout_fee"),
	]);
	assertEquals([current.totalIn.minor, current.totalOut.minor], [9_000, 2_000]);
	// 3¢ summed first is 2p; converted one line at a time it would be 3p.
	assertEquals(current.totalFees.minor, 40 + 2);
});

Deno.test("D-03: what each project moved is summed per currency and narrowed by the flow filter", () => {
	const row = (slug: string, currency: string, reason: string, minor: number) => ({
		project_slug: slug,
		project_title: `Project ${slug}`,
		currency,
		reason,
		total_cents: minor,
	});
	const rows = [
		row("prj-a", "GBP", "escrow_release", 600_000),
		row("prj-a", "USD", "escrow_release", 2),
		row("prj-a", "USD", "escrow_hold", 1),
		row("prj-b", "GBP", "escrow_refund", 500),
	];
	const all = movedByProject(MONEY, rows, "all");
	assertEquals([...all.keys()], ["prj-a", "prj-b"]);
	assertEquals(all.get("prj-a")?.value.minor, 600_000 + 2);
	assertEquals([all.get("prj-a")?.title, all.get("prj-a")?.href], [
		"Project prj-a",
		"/projects/prj-a",
	]);
	const escrow = movedByProject(MONEY, rows, "escrow");
	assertEquals([...escrow.keys()], ["prj-a"]);
	assertEquals(movedByProject(MONEY, rows, "direct").size, 0);
});
// #endregion
