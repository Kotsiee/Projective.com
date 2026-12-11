import { assert, assertEquals } from "@std/assert";
import type {
	LedgerLine,
	MoneyAggregate,
	MoneyView,
	WalletAction,
	WalletOverview,
} from "@projective/types/finance";
import {
	FINANCE_RECENT,
	financeActions,
	financeCurrencies,
	financeHref,
	financeLinks,
	financePeriodOf,
	financeRows,
	financeTiles,
	financeWalletUrl,
} from "./finance-model.ts";

/**
 * The console's Finance module (Decision #722): the entity's wallet at `/wallet` parity — the hero's
 * figures as an unboxed strip, the overview's own movements with one fill, the window and currency
 * wallet on the console's address, and the hand-offs to the full wallet.
 */

const BIZ = "9b2f6c1e-5d4a-4f7b-8c3e-1a2b3c4d5e6f";

const money = (minor: number, currency = "GBP"): MoneyView => ({
	minor,
	currency,
	display: `£${(minor / 100).toFixed(2)}`,
	origin: null,
});

const aggregate = (minor: number, estimated = false): MoneyAggregate => ({
	...money(minor),
	estimated,
	asOf: null,
	stale: false,
	excluded: [],
});

function overview(patch: Partial<WalletOverview> = {}): WalletOverview {
	return {
		ref: {
			scope: "business",
			id: BIZ,
			handle: "helia",
			name: "Helia",
			avatar: null,
			role: "owner",
			available: money(0),
		},
		variant: "business",
		currencies: [],
		balances: {
			currency: "GBP",
			availableCents: 0,
			lockedCents: 0,
			pendingCents: 0,
			onHoldCents: 0,
			lifetimeCents: 0,
		},
		available: aggregate(10_000),
		locked: aggregate(40_000),
		pending: aggregate(2_500),
		onHold: aggregate(0),
		lifetime: aggregate(0),
		capital: aggregate(52_500),
		allocation: [],
		lockedStageCount: 0,
		heldCaseCount: 0,
		incoming: [],
		flow: [],
		flowRange: "90d",
		recent: [],
		quickActions: [],
		unavailable: [],
		locks: [],
		recurringActions: [],
		potActions: [],
		capabilities: ["view"],
		verification: {
			subject: "client",
			kycStatus: "verified",
			tier: 2,
			payoutReady: true,
			canWithdraw: true,
			canEarn: false,
			prompt: null,
			href: null,
		},
		payoutBankFailed: false,
		payoutDetailsHref: null,
		standing: null,
		personal: null,
		team: null,
		business: null,
		...patch,
	} as WalletOverview;
}

function line(id: string, patch: Partial<LedgerLine> = {}): LedgerLine {
	return {
		id,
		direction: "debit",
		reason: "escrow_fund",
		title: `Line ${id}`,
		counterparty: null,
		counterpartyHandle: null,
		counterpartyKind: null,
		counterpartyAvatar: null,
		amount: money(1_000),
		fundState: "locked",
		category: "escrow",
		kind: "escrow_fund",
		refKind: null,
		refId: null,
		href: null,
		subject: null,
		instrument: null,
		settlement: "cleared",
		receiptHref: null,
		at: "2026-12-09T10:00:00.000Z",
		dateLabel: "9 Dec",
		group: "Yesterday",
		...patch,
	} as LedgerLine;
}

const offered = (...actions: WalletAction[]) => actions;

// #region Balance strip
Deno.test("the strip states the hero's figures: Total, then Available · Clearing · In escrow", () => {
	const tiles = financeTiles(overview());
	assertEquals(tiles.map((t) => t.label), ["Total balance", "Available", "Clearing", "In escrow"]);
	assertEquals(tiles.map((t) => t.value.minor), [52_500, 10_000, 2_500, 40_000]);
	assertEquals(tiles[0].mark, null);
	assertEquals(tiles.slice(1).map((t) => t.mark), ["available", "pending", "locked"]);
});

Deno.test("Reserved joins the strip only while something is reserved, in the violet state", () => {
	const none = financeTiles(overview());
	assert(!none.some((t) => t.key === "on_hold"));
	const held = financeTiles(overview({ onHold: aggregate(900), heldCaseCount: 2 }));
	const reserved = held.find((t) => t.key === "on_hold");
	assertEquals(reserved?.label, "Reserved");
	assertEquals(reserved?.mark, "on_hold");
	assertEquals(reserved?.caption, "While 2 cases are reviewed");
});

Deno.test("each state says what it means for this wallet: stages in escrow, the 7-day window", () => {
	const tiles = financeTiles(overview({ lockedStageCount: 1 }));
	assertEquals(tiles.find((t) => t.key === "locked")?.caption, "On 1 active stage");
	assertEquals(tiles.find((t) => t.key === "pending")?.caption, "In the 7-day safety window");
	assertEquals(tiles.find((t) => t.key === "available")?.caption, "Spendable now");
	assertEquals(
		financeTiles(overview()).find((t) => t.key === "locked")?.caption,
		"Until work is approved",
	);
});

Deno.test("the total says it is an estimate only when a part was converted", () => {
	assertEquals(financeTiles(overview())[0].caption, null);
	assertEquals(
		financeTiles(overview({ capital: aggregate(52_500, true) }))[0].caption,
		"Estimated at today's rates",
	);
});
// #endregion

// #region Currency wallets
Deno.test("the currency picker shows only for an account holding more than one currency wallet", () => {
	assertEquals(financeCurrencies(overview()), null);
	assertEquals(
		financeCurrencies(overview({
			currencies: [{ currency: "GBP", available: money(10_000), selected: false }],
		})),
		null,
	);
	const two = financeCurrencies(overview({
		currencies: [
			{ currency: "GBP", available: money(10_000), selected: false },
			{ currency: "EUR", available: money(5_000, "EUR"), selected: true },
		],
	}));
	assertEquals(two?.choices.map((c) => c.code), ["GBP", "EUR"]);
	assertEquals(two?.selected, "EUR");
	assertEquals(two?.choices[1].country, "EU");
});

Deno.test("an account narrowed to its one currency keeps the picker, so it can return to all", () => {
	const narrowed = financeCurrencies(overview({
		currencies: [{ currency: "USD", available: money(100, "USD"), selected: true }],
	}));
	assertEquals(narrowed?.selected, "USD");
});
// #endregion

// #region Actions
Deno.test("a business leads with Add money as the one fill; Transfer is tier 4", () => {
	const { movements, note } = financeActions(
		"business",
		overview({ quickActions: offered("transfer", "top_up", "new_recurring") }),
	);
	assertEquals(movements.map((m) => [m.action, m.label, m.tier]), [
		["top_up", "Add money", 1],
		["transfer", "Transfer", 4],
	]);
	assertEquals(note, null);
});

Deno.test("a team leads with Split & disburse, then Withdraw at tier 4", () => {
	const { movements } = financeActions(
		"team",
		overview({ quickActions: offered("withdraw", "distribute") }),
	);
	assertEquals(movements.map((m) => [m.label, m.tier]), [["Split & disburse", 1], ["Withdraw", 4]]);
});

Deno.test("a team offered only Withdraw makes it the fill", () => {
	const { movements } = financeActions("team", overview({ quickActions: offered("withdraw") }));
	assertEquals(movements.map((m) => [m.label, m.tier]), [["Withdraw", 1]]);
});

Deno.test("a locked movement keeps its reason and never takes the fill", () => {
	const { movements } = financeActions(
		"business",
		overview({
			quickActions: offered("top_up", "transfer"),
			unavailable: [{ action: "top_up", reason: "Card payments are not set up here." }],
		}),
	);
	assertEquals(movements.map((m) => [m.action, m.locked, m.tier]), [
		["top_up", true, 4],
		["transfer", false, 1],
	]);
	assertEquals(movements[0].reason, "Card payments are not set up here.");
});

Deno.test("with every movement locked nothing is filled", () => {
	const { movements } = financeActions(
		"team",
		overview({
			quickActions: offered("withdraw"),
			verification: {
				subject: "freelancer",
				kycStatus: "pending",
				tier: 1,
				payoutReady: false,
				canWithdraw: false,
				canEarn: true,
				prompt: null,
				href: "/settings?settings=verification",
			},
		}),
	);
	assertEquals(movements.map((m) => [m.locked, m.tier]), [[true, 4]]);
	assertEquals(movements[0].fixHref, "/settings?settings=verification");
});

Deno.test("a viewer offered no movement is told why instead of shown nothing", () => {
	const { movements, note } = financeActions("business", overview());
	assertEquals(movements, []);
	assert(note?.includes("business's wallet"));
});
// #endregion

// #region Recent transactions
Deno.test("recent transactions list the latest ten lines with their settlement as a status", () => {
	const lines = Array.from({ length: 14 }, (_, i) => line(`l${i}`));
	const rows = financeRows(lines);
	assertEquals(rows.length, FINANCE_RECENT);
	assertEquals(rows[0].id, "l0");
	const statuses = financeRows([
		line("a"),
		line("b", { settlement: "pending", direction: "credit" }),
		line("c", { settlement: "disputed" }),
	]).map((r) => [r.status.label, r.status.tone, r.credit]);
	assertEquals(statuses, [
		["Cleared", "success", false],
		["Pending", "warning", true],
		["Disputed", "danger", false],
	]);
});

Deno.test("a line's project or stage is its subject, linked where it can be opened", () => {
	const [row] = financeRows([
		line("s", {
			subject: { kind: "stage", label: "Helia redesign · Discovery", href: "/projects/prj-1" },
		}),
	]);
	assertEquals(row.subject, { label: "Helia redesign · Discovery", href: "/projects/prj-1" });
});
// #endregion

// #region Addresses
Deno.test("the wallet read takes the entity's wallet plus the console's window and currency only", () => {
	const url = financeWalletUrl(
		new URL(`https://app.test/businesses/helia/finance?flow=3m&currency=eur&view=x&w=personal`),
		"business",
		BIZ,
	);
	assertEquals(url.pathname, "/wallet");
	assertEquals(url.searchParams.get("w"), `business:${BIZ}`);
	assertEquals(url.searchParams.get("flow"), "3m");
	assertEquals(url.searchParams.get("currency"), "EUR");
	assertEquals(url.searchParams.get("view"), null);
});

Deno.test("the default window and a retired window name read as the wallet reads them", () => {
	const plain = financeWalletUrl(new URL("https://app.test/teams/atlas/finance"), "team", "t1");
	assertEquals(plain.search, "?w=team%3At1");
	assertEquals(financePeriodOf(new URLSearchParams("flow=week")), "7d");
	assertEquals(financePeriodOf(new URLSearchParams("flow=nonsense")), "1m");
});

Deno.test("the tab's own address carries a window and a currency only when they are not the default", () => {
	assertEquals(financeHref("team", "atlas", "1m", null), "/teams/atlas/finance");
	assertEquals(
		financeHref("team", "atlas", "1y", "EUR"),
		"/teams/atlas/finance?flow=1y&currency=EUR",
	);
	assertEquals(
		financeHref("business", "helia", "1m", "USD"),
		"/businesses/helia/finance?currency=USD",
	);
});

Deno.test("the hand-offs open the same wallet and currency wallet on /wallet", () => {
	assertEquals(financeLinks("business", BIZ, null), {
		wallet: `/wallet?w=business%3A${BIZ}`,
		transactions: `/wallet/transactions?w=business%3A${BIZ}`,
	});
	assertEquals(
		financeLinks("team", "t1", "EUR").transactions,
		"/wallet/transactions?w=team%3At1&currency=EUR",
	);
});
// #endregion
