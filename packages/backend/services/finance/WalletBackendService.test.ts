import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import type {
	AccessView,
	ActivityView,
	FundingView,
	FxRateTable,
	IncomeSourcesView,
	InvoicesView,
	MethodsView,
	PayoutsView,
	TransactionPage,
	WalletOverview,
	WalletQuery,
	WalletSwitcher,
} from "@projective/types/finance";
import type { ReadActor } from "../read-actor.ts";
import {
	WalletBackendService,
	type WalletHomeParams,
	type WalletReads,
} from "./WalletBackendService.ts";
import {
	contextOver,
	type WalletAccount,
	type WalletContext,
	type WalletReadBase,
} from "./wallet-scope.ts";
import { test } from "@projective/testing";

// #region Fixtures
const USER = "0b6f3c2a-1d4e-4f5a-8b9c-0d1e2f3a4b5c";
const BUSINESS = "1e2d3c4b-5a69-4788-9a0b-1c2d3e4f5a6b";
const ACTOR = {
	userId: USER,
	accessToken: "token",
	contextId: USER,
	contextType: "personal",
} as ReadActor;
const PARAMS: WalletHomeParams = { ledger: { limit: 40 }, range: "90d", flows: "all" };

const query = (wallet: string, currency: string | null = null): WalletQuery => ({
	wallet,
	currency,
	display: null,
	viewerCurrency: "USD",
	locale: null,
	timezone: null,
});

const row = (currency: string, balance: number) => ({
	id: `w-${currency}`,
	owner_type: "business",
	owner_id: BUSINESS,
	currency,
	balance_cents: balance,
	approval_threshold_cents: null,
	earmarked_cents: 0,
});

const account = (
	scope: WalletAccount["scope"],
	id: string,
	rows: WalletAccount["rows"],
): WalletAccount => ({
	scope,
	id,
	key: scope === "personal" ? "personal" : `${scope}:${id}`,
	owner: {} as WalletAccount["owner"],
	rows,
	role: scope === "personal" ? null : "owner",
	capabilities: ["view"],
});

const RATES: FxRateTable = {
	base: "GBP",
	rates: { GBP: 1, USD: 1.27, EUR: 1.17 },
	asOf: "2026-12-01T00:00:00.000Z",
	provider: "stripe",
	stale: false,
};

/** One resolution over a personal wallet and a business vault holding GBP and EUR. */
const BASE: WalletReadBase = {
	actor: ACTOR as WalletReadBase["actor"],
	viewer: {
		userId: USER,
		isFreelancer: false,
		kycStatus: null,
		kycTier: null,
		payoutReady: false,
		hasPayoutAccount: false,
	},
	accounts: [
		account("personal", "", []),
		account("business", BUSINESS, [row("GBP", 9_000), row("EUR", 4_000)]),
	],
	rates: RATES,
	profileZone: "Europe/London",
};

/** A context whose query is not narrowed to a currency: its own whole-account view. */
const PLAIN = { currency: null, target: "aggregate" } as unknown as WalletContext;

const OVERVIEW = { variant: "personal" } as unknown as WalletOverview;
const SWITCHER = { requested: "personal" } as unknown as WalletSwitcher;

type Part =
	| "overview"
	| "switcher"
	| "transactions"
	| "activity"
	| "income"
	| "funding"
	| "payouts"
	| "methods"
	| "invoices"
	| "access"
	| "ledgerCsv";

/**
 * Counting fake reads: how many contexts were resolved (and for which queries), and which context each
 * projection was handed. `resolve` answers the resolution; a part named in `failing` throws.
 */
function counting(resolve: (q: WalletQuery) => WalletContext | null | Error, failing: Part[] = []) {
	const queries: WalletQuery[] = [];
	const handed = new Map<Part, WalletContext>();
	const seen = <T>(part: Part, value: T) => (ctx: WalletContext) => {
		handed.set(part, ctx);
		if (failing.includes(part)) throw new Error(`${part} failed`);
		return value;
	};
	const later = <T>(part: Part, value: T) => (ctx: WalletContext) =>
		Promise.resolve().then(() => seen(part, value)(ctx));
	const reads: WalletReads = {
		context: (q) => {
			queries.push(q);
			const answer = resolve(q);
			return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
		},
		overview: later("overview", OVERVIEW),
		switcher: seen("switcher", SWITCHER),
		transactions: (ctx) => later("transactions", {} as TransactionPage)(ctx),
		activity: (ctx) => later("activity", {} as ActivityView)(ctx),
		income: later("income", {} as IncomeSourcesView),
		funding: later("funding", { rules: [] } as unknown as FundingView),
		payouts: later("payouts", {} as PayoutsView),
		methods: later("methods", {} as MethodsView),
		invoices: later("invoices", {} as InvoicesView),
		access: later("access", {} as AccessView),
		ledgerCsv: (ctx) => later("ledgerCsv", { filename: "x.csv", csv: "" })(ctx),
	};
	return { reads, queries, handed };
}

/** Run `fn` with `console.error` silenced: a failing part logs its label, by design. */
async function quietly<T>(fn: () => Promise<T>): Promise<T> {
	const real = console.error;
	console.error = () => {};
	try {
		return await fn();
	} finally {
		console.error = real;
	}
}
// #endregion

// #region home()
test("WP2: home() resolves the wallet context once and projects every part of the page over it", async () => {
	const fake = counting(() => PLAIN);
	const home = await WalletBackendService.home(
		query("personal"),
		"overview",
		PARAMS,
		ACTOR,
		fake.reads,
	);
	assert(home.ok && home.data);
	assertEquals(fake.queries.length, 1);
	assertEquals(
		[...fake.handed.keys()].sort(),
		["activity", "funding", "methods", "overview", "payouts", "switcher", "transactions"],
	);
	for (const ctx of fake.handed.values()) assertStrictEquals(ctx, PLAIN);
	assertEquals(home.data.overview.data, { overview: OVERVIEW, switcher: SWITCHER });
	assertEquals([home.data.access, home.data.invoices], [null, null]);
});

test("WP2: a vault reads its access, the invoices page its invoices, and the rollup no payment data", async () => {
	const vault = counting(() => PLAIN);
	const business = await WalletBackendService.home(
		query(`business:${BUSINESS}`),
		"invoices",
		PARAMS,
		ACTOR,
		vault.reads,
	);
	assert(business.ok && business.data);
	assertEquals(vault.queries.length, 1);
	assertEquals([business.data.access?.ok, business.data.invoices?.ok], [true, true]);

	const rollup = counting(() => PLAIN);
	const all = await WalletBackendService.home(
		query("aggregate"),
		"invoices",
		PARAMS,
		ACTOR,
		rollup.reads,
	);
	assert(all.ok && all.data);
	assertEquals(rollup.queries.length, 1);
	assertEquals(
		[all.data.funding, all.data.payouts, all.data.methods, all.data.access, all.data.invoices],
		[null, null, null, null, null],
	);
	assertEquals([all.data.overview.ok, all.data.ledger.ok, all.data.activity.ok], [
		true,
		true,
		true,
	]);
});

test("WP2: in a one-currency view the money of the account is read whole, from the same resolution", async () => {
	const narrowedQuery = query(`business:${BUSINESS}`, "EUR");
	const fake = counting((q) => contextOver(BASE, q));
	const home = await WalletBackendService.home(
		narrowedQuery,
		"invoices",
		PARAMS,
		ACTOR,
		fake.reads,
	);
	assert(home.ok);
	assertEquals(fake.queries, [narrowedQuery]);
	const currencyOf = (part: Part) => fake.handed.get(part)?.currency;
	for (const part of ["overview", "switcher", "transactions", "activity"] as const) {
		assertEquals(currencyOf(part), "EUR", part);
	}
	for (const part of ["funding", "payouts", "methods", "access", "invoices"] as const) {
		assertEquals(currencyOf(part), null, part);
	}
	// Exactly what each of those reads resolved for itself before: the query without its currency.
	const whole = fake.handed.get("payouts");
	const alone = contextOver(BASE, { ...narrowedQuery, currency: null });
	assert(whole && alone);
	assertEquals(
		[whole.target, whole.money.display, whole.money.price(1_000, "EUR")],
		[alone.target, alone.money.display, alone.money.price(1_000, "EUR")],
	);
});

test("WP2: a part that fails is that part's 503; the rest of the page stands", async () => {
	const fake = counting(() => PLAIN, ["payouts", "activity"]);
	const home = await quietly(() =>
		WalletBackendService.home(query("personal"), "overview", PARAMS, ACTOR, fake.reads)
	);
	assert(home.ok && home.data);
	assertEquals([home.data.payouts?.status, home.data.activity.status], [503, 503]);
	assertEquals([home.data.overview.ok, home.data.ledger.ok, home.data.funding?.ok], [
		true,
		true,
		true,
	]);
	assertEquals(fake.queries.length, 1);
});

test("WP2: a context that cannot be resolved fails the whole read once, and projects nothing", async () => {
	const signedOut = counting(() => null);
	const out = await WalletBackendService.home(
		query("personal"),
		"overview",
		PARAMS,
		ACTOR,
		signedOut.reads,
	);
	assertEquals([out.ok, out.status, out.message], [false, 401, "Sign in to see your wallet."]);
	assertEquals([signedOut.queries.length, signedOut.handed.size], [1, 0]);

	const down = counting(() => new Error("offline"));
	const failed = await quietly(() =>
		WalletBackendService.home(query("personal"), "overview", PARAMS, ACTOR, down.reads)
	);
	assertEquals([failed.ok, failed.status], [false, 503]);
	assertEquals([down.queries.length, down.handed.size], [1, 0]);
});
// #endregion

// #region The thin wrappers
test("WP2: each single-projection read still resolves once, the whole-account ones without the currency", async () => {
	const narrowed = query("personal", "EUR");
	const cases: [string, (reads: WalletReads) => Promise<{ ok: boolean }>, string | null][] = [
		["overview", (r) => WalletBackendService.overviewWithSwitcher(narrowed, ACTOR, r), "EUR"],
		[
			"transactions",
			(r) => WalletBackendService.transactions(narrowed, { limit: 40 }, ACTOR, r),
			"EUR",
		],
		["activity", (r) => WalletBackendService.activity(narrowed, "30d", ACTOR, "all", r), "EUR"],
		["income", (r) => WalletBackendService.incomeSources(narrowed, ACTOR, r), "EUR"],
		["export", (r) => WalletBackendService.exportLedger(narrowed, {}, ACTOR, r), "EUR"],
		["funding", (r) => WalletBackendService.funding(narrowed, ACTOR, r), null],
		["payouts", (r) => WalletBackendService.payouts(narrowed, ACTOR, r), null],
		["methods", (r) => WalletBackendService.methods(narrowed, ACTOR, r), null],
		["invoices", (r) => WalletBackendService.invoices(narrowed, ACTOR, r), null],
		["access", (r) => WalletBackendService.access(narrowed, ACTOR, r), null],
	];
	for (const [label, run, currency] of cases) {
		const fake = counting(() => PLAIN);
		const out = await run(fake.reads);
		assertEquals(out.ok, true, label);
		assertEquals(fake.queries.map((q) => q.currency), [currency], label);
	}
});
// #endregion
