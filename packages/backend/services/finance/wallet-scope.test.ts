import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import type { FxRateTable, WalletQuery } from "@projective/types/finance";
import { currenciesOf } from "./live-wallet.ts";
import {
	contextOver,
	narrowToCurrency,
	resolveTarget,
	type WalletAccount,
	type WalletContext,
	type WalletReadBase,
	wholeAccountOf,
} from "./wallet-scope.ts";

const TEAM_ID = "0b5e3a52-3d0c-4c2e-9f61-2a7c1d9e8f00";
const FOREIGN_ID = "7c2d9e8f-1a2b-4c3d-8e9f-0a1b2c3d4e5f";

function account(scope: WalletAccount["scope"], id = ""): WalletAccount {
	return {
		scope,
		id,
		key: scope === "personal" ? "personal" : `${scope}:${id}`,
		owner: {} as WalletAccount["owner"],
		rows: [],
		role: null,
		capabilities: ["view"],
	};
}

const PERSONAL = account("personal");
const TEAM = account("team", TEAM_ID);
const ACCOUNTS = [PERSONAL, TEAM];

Deno.test("a wallet the viewer can open resolves to itself, its id read case-blind", () => {
	const r = resolveTarget(ACCOUNTS, `team:${TEAM_ID.toUpperCase()}`);
	assertEquals([r.target, r.requested, r.resolved], [TEAM, `team:${TEAM_ID}`, `team:${TEAM_ID}`]);
});

Deno.test("a wallet the viewer cannot open falls back to personal, and the read says so", () => {
	const r = resolveTarget(ACCOUNTS, `business:${FOREIGN_ID}`);
	assertEquals([r.target, r.requested, r.resolved], [
		PERSONAL,
		`business:${FOREIGN_ID}`,
		"personal",
	]);
});

Deno.test("a param that names no wallet is a mismatch too; personal and the rollup are themselves", () => {
	const garbled = resolveTarget(ACCOUNTS, "wallet");
	assertEquals([garbled.target, garbled.requested, garbled.resolved], [
		PERSONAL,
		"wallet",
		"personal",
	]);
	const personal = resolveTarget(ACCOUNTS, "personal");
	assertEquals([personal.requested, personal.resolved], ["personal", "personal"]);
	const all = resolveTarget(ACCOUNTS, "aggregate");
	assertEquals([all.target, all.requested, all.resolved], ["aggregate", "aggregate", "aggregate"]);
});

Deno.test("with no personal wallet to fall back to there is no target", () => {
	assertEquals(resolveTarget([TEAM], `business:${FOREIGN_ID}`).target, null);
});

const row = (currency: string, balance: number) => ({
	id: `w-${currency}`,
	owner_type: "user",
	owner_id: "u1",
	currency,
	balance_cents: balance,
	approval_threshold_cents: null,
	earmarked_cents: 0,
});

const HOLDING: WalletAccount = { ...PERSONAL, rows: [row("GBP", 12_000), row("EUR", 4_000)] };

Deno.test("#435: ?currency= narrows an account to that currency's wallet, read case-blind", () => {
	assertEquals(narrowToCurrency(HOLDING, "eur")?.rows.map((r) => r.id), ["w-EUR"]);
	assertEquals(narrowToCurrency(HOLDING, " GBP ")?.rows.map((r) => r.id), ["w-GBP"]);
	assertEquals(narrowToCurrency(HOLDING, "JPY"), null);
	assertEquals(narrowToCurrency(HOLDING, null), null);
	assertEquals(narrowToCurrency(HOLDING, ""), null);
});

Deno.test("#435: every currency wallet is listed in its own currency, the narrowed one marked", () => {
	const narrowed = narrowToCurrency(HOLDING, "EUR");
	if (!narrowed) throw new Error("EUR wallet expected");
	const listed = currenciesOf({ accounts: [HOLDING], currency: "EUR" }, narrowed);
	assertEquals(
		listed.map((c) => [c.currency, c.available.minor, c.available.currency, c.selected]),
		[
			["EUR", 4_000, "EUR", true],
			["GBP", 12_000, "GBP", false],
		],
	);
	assertEquals(listed.every((c) => c.available.origin === null), true);
	assertEquals(
		currenciesOf({ accounts: [HOLDING], currency: null }, HOLDING).some((c) => c.selected),
		false,
	);
});

// #region One resolution, every view of it (WP2)
const RATES: FxRateTable = {
	base: "GBP",
	rates: { GBP: 1, USD: 1.27, EUR: 1.17 },
	asOf: "2026-12-01T00:00:00.000Z",
	provider: "stripe",
	stale: false,
};

const ACTOR = {
	userId: "u1",
	accessToken: "token",
	contextType: "personal",
	contextId: "u1",
} as WalletReadBase["actor"];

function baseOf(accounts: WalletAccount[]): WalletReadBase {
	return {
		actor: ACTOR,
		viewer: {
			userId: "u1",
			isFreelancer: true,
			kycStatus: null,
			kycTier: null,
			payoutReady: false,
			hasPayoutAccount: false,
		},
		accounts,
		rates: RATES,
		profileZone: "Europe/London",
	};
}

const IN_EUR: WalletQuery = {
	wallet: "personal",
	currency: "EUR",
	display: null,
	viewerCurrency: "USD",
	locale: null,
	timezone: null,
};

/** What a projection reads off a context, with the projector reduced to what it draws. */
function viewOf(ctx: WalletContext) {
	return {
		target: ctx.target,
		currency: ctx.currency,
		requested: ctx.requested,
		resolved: ctx.resolved,
		timezone: ctx.timezone,
		accounts: ctx.accounts,
		viewer: ctx.viewer,
		display: ctx.money.display,
		locale: ctx.money.locale,
		figure: ctx.money.price(12_345, "EUR"),
	};
}

Deno.test("WP2: a narrowed context's whole-account view is exactly what resolving the whole account gives", () => {
	const base = baseOf([HOLDING, TEAM]);
	const narrowed = contextOver(base, IN_EUR);
	assert(narrowed);
	assertEquals([narrowed.currency, narrowed.money.display], ["EUR", "EUR"]);
	const whole = wholeAccountOf(narrowed);
	const alone = contextOver(base, { ...IN_EUR, currency: null });
	assert(alone);
	assertEquals(viewOf(whole), viewOf(alone));
	// The whole account is drawn in the viewer's currency, not the narrowed wallet's.
	assertEquals([whole.currency, whole.money.display, whole.target], [null, "USD", HOLDING]);
	assertStrictEquals(whole.base, narrowed.base);
});

Deno.test("WP2: a context no currency narrows is its own whole-account view", () => {
	const plain = contextOver(baseOf([HOLDING]), { ...IN_EUR, currency: null });
	assert(plain);
	assertStrictEquals(wholeAccountOf(plain), plain);
	// A currency the account holds no wallet in narrows nothing (#435): the page shows them all.
	const unheld = contextOver(baseOf([HOLDING]), { ...IN_EUR, currency: "JPY" });
	assert(unheld);
	assertStrictEquals(wholeAccountOf(unheld), unheld);
});

Deno.test("WP2: pointing a resolution reads the request's zone first, then the profile's, then UTC", () => {
	const base = baseOf([HOLDING]);
	assertEquals(contextOver(base, { ...IN_EUR, timezone: "Asia/Tokyo" })?.timezone, "Asia/Tokyo");
	assertEquals(contextOver(base, IN_EUR)?.timezone, "Europe/London");
	assertEquals(contextOver({ ...base, profileZone: "Not/AZone" }, IN_EUR)?.timezone, "UTC");
});
// #endregion
