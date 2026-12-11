import { workspaceHref, type WorkspaceKind } from "@projective/types/workspace";
import {
	DISPLAY_CURRENCIES,
	type FundState,
	type LedgerLine,
	type LedgerSettlement,
	type MoneyView,
	type WalletAction,
	type WalletOverview,
} from "@projective/types/finance";
import { resolveAction, type ResolvedAction } from "@features/wallet/core/wallet-home.ts";
import {
	ACTION_LABEL,
	defaultPeriodFor,
	type FlowPeriod,
	fundStateLabel,
	settlementLabel,
	toFlowPeriod,
	walletPageHref,
	walletParam,
} from "@features/wallet/core/wallet-model.ts";

/**
 * finance-model — the console's Finance module as pure functions of the wallet's own reads (Decision
 * #722).
 *
 * The Finance tab IS the entity's wallet seen from its console: the same overview, cash-flow window and
 * ledger `/wallet?w=<kind>:<id>` reads, through the same fat service, drawn on the console canvas under
 * the header band. It never draws `.wlt-hero` — the hero is `/wallet`'s alone, a page with no header
 * band (DESIGN_SYSTEM §B.9, Decision #681) — so the balance is an unboxed `StatTileRow`, the money
 * actions a row of Buttons, then the shared cash-flow chart and the latest ledger lines.
 *
 * Every figure is the server's `MoneyView`; nothing here sums, converts or formats money. The actions
 * are the overview's own `quickActions`, resolved exactly as the hero resolves them, so the console can
 * never offer a movement the wallet would not.
 *
 * Pure: no signals, no DOM. `deno test` loads it directly.
 */

// #region Balance strip
/** One tile of the balance strip. */
export interface FinanceTile {
	key: "total" | FundState;
	/** The tile's micro-label: the wallet's own fund-state words. */
	label: string;
	value: MoneyView;
	/** The short line under the figure: what the state means for this wallet. */
	caption: string | null;
	/** The fund state whose wallet mark leads the figure; `null` for the total. */
	mark: FundState | null;
}

function plural(n: number, one: string, many: string): string {
	return `${n} ${n === 1 ? one : many}`;
}

/** What each fund state means, in a line short enough to sit under a figure in a quarter column. */
function captionOf(state: FundState, o: WalletOverview): string {
	switch (state) {
		case "available":
			return "Spendable now";
		case "pending":
			return "In the 7-day safety window";
		case "locked":
			return o.lockedStageCount > 0
				? `On ${plural(o.lockedStageCount, "active stage", "active stages")}`
				: "Until work is approved";
		case "on_hold":
			return o.heldCaseCount > 0
				? `While ${plural(o.heldCaseCount, "case is", "cases are")} reviewed`
				: "Until a review closes";
	}
}

/**
 * The balance strip, in the hero's order: the total, then Available · Clearing · In escrow, and
 * Reserved only while something is reserved — exactly the figures `/wallet`'s hero states, so one
 * balance reads the same on both pages.
 */
export function financeTiles(o: WalletOverview): FinanceTile[] {
	const states: FundState[] = ["available", "pending", "locked"];
	if (o.onHold.minor > 0) states.push("on_hold");
	const values: Record<FundState, MoneyView> = {
		available: o.available,
		pending: o.pending,
		locked: o.locked,
		on_hold: o.onHold,
	};
	return [
		{
			key: "total",
			label: "Total balance",
			value: o.capital,
			caption: o.capital.estimated ? "Estimated at today's rates" : null,
			mark: null,
		},
		...states.map((state) => ({
			key: state,
			label: fundStateLabel(state),
			value: values[state],
			caption: captionOf(state, o),
			mark: state,
		})),
	];
}
// #endregion

// #region Currency wallets
/** A currency the Available tile's picker offers. */
export interface FinanceCurrencyChoice {
	code: string;
	symbol: string;
	label: string;
	country: string;
	countryName: string;
}

/** The currency wallets the Available tile can narrow to, and which one it is narrowed to. */
export interface FinanceCurrencies {
	choices: FinanceCurrencyChoice[];
	/** The currency the page is narrowed to (`?currency=`); `null` for all of them. */
	selected: string | null;
}

/**
 * The Available tile's currency picker — the console's twin of the hero's currency tabs (Decision
 * #435): offered only while the account holds more than one currency wallet, or is narrowed to one.
 * Each choice is a currency the account holds; clearing the picker returns to all of them. `null`
 * when the account holds a single currency.
 */
export function financeCurrencies(o: WalletOverview): FinanceCurrencies | null {
	const rows = o.currencies;
	const selected = rows.find((row) => row.selected)?.currency.toUpperCase() ?? null;
	if (rows.length < 2 && !selected) return null;
	const choices = rows.map((row) => {
		const code = row.currency.toUpperCase();
		const known = DISPLAY_CURRENCIES.find((c) => c.code === code);
		return known
			? {
				code,
				symbol: known.symbol,
				label: known.label,
				country: known.country,
				countryName: known.countryName,
			}
			: { code, symbol: code, label: code, country: "", countryName: "" };
	});
	return { choices, selected };
}
// #endregion

// #region Actions
/** One money action of the Finance tab's action row. */
export interface FinanceAction extends ResolvedAction {
	/**
	 * §B.8: tier 1 (`accent`, rounded) is the ONE movement this viewer can start here; every other
	 * movement, a locked one included, is tier 4.
	 */
	tier: 1 | 4;
}

/** The action row: the money movements, in the kind's order, and what to say when there are none. */
export interface FinanceActions {
	movements: FinanceAction[];
	/** Why the row holds no movement — a viewer who may see the wallet but not move its money. */
	note: string | null;
}

/**
 * Each kind leads with the movement its wallet exists for. A business wallet is funded by its
 * members, so Add money leads; a team wallet is paid into by released stages, so splitting the money
 * out leads, then withdrawing it.
 */
const MOVEMENT_ORDER: Readonly<Record<WorkspaceKind, readonly WalletAction[]>> = {
	business: ["top_up", "transfer", "withdraw", "distribute"],
	team: ["distribute", "withdraw", "transfer", "top_up"],
};

/** The console's words where they differ from the wallet's pill labels. */
const MOVEMENT_LABEL: Readonly<Partial<Record<WalletAction, string>>> = {
	top_up: "Add money",
	distribute: "Split & disburse",
};

/**
 * The money movements this viewer may start from the console — the overview's `quickActions`, never
 * more, each resolved against the same two gates the hero applies (the server's unavailability and a
 * payout-ready identity), so a locked movement is drawn with its reason rather than removed. The first
 * movement that can run is the row's one fill; when none can, no control is filled.
 */
export function financeActions(kind: WorkspaceKind, o: WalletOverview): FinanceActions {
	const offered = MOVEMENT_ORDER[kind].filter((action) => o.quickActions.includes(action));
	const resolved = offered.map((action) => {
		const item = resolveAction(action, o.unavailable, o.verification);
		return { ...item, label: MOVEMENT_LABEL[action] ?? ACTION_LABEL[action] };
	});
	const lead = resolved.findIndex((item) => !item.locked);
	const movements = resolved.map((item, i): FinanceAction => ({
		...item,
		tier: i === lead ? 1 : 4,
	}));
	const noun = kind === "team" ? "team" : "business";
	return {
		movements,
		note: movements.length === 0
			? `You can see this ${noun}'s wallet. Moving its money belongs to the people who manage it.`
			: null,
	};
}
// #endregion

// #region Recent transactions
/** How many ledger lines the Finance tab lists before handing off to the wallet's ledger. */
export const FINANCE_RECENT = 10;

/** One row of the recent-transactions table. */
export interface FinanceRow {
	id: string;
	at: string;
	date: string;
	title: string;
	/** The project, stage, order or invoice the line belongs to, linked where it can be opened. */
	subject: { label: string; href: string | null } | null;
	amount: MoneyView;
	credit: boolean;
	settlement: LedgerSettlement;
	status: { label: string; tone: "success" | "warning" | "danger" };
	line: LedgerLine;
}

const SETTLEMENT_TONE: Readonly<Record<LedgerSettlement, FinanceRow["status"]["tone"]>> = {
	cleared: "success",
	pending: "warning",
	disputed: "danger",
};

/** The latest {@link FINANCE_RECENT} ledger lines as table rows, in the order the server sent them. */
export function financeRows(lines: readonly LedgerLine[]): FinanceRow[] {
	return lines.slice(0, FINANCE_RECENT).map((line) => ({
		id: line.id,
		at: line.at,
		date: line.dateLabel,
		title: line.title,
		subject: line.subject ? { label: line.subject.label, href: line.subject.href } : null,
		amount: line.amount,
		credit: line.direction === "credit",
		settlement: line.settlement,
		status: { label: settlementLabel(line.settlement), tone: SETTLEMENT_TONE[line.settlement] },
		line,
	}));
}
// #endregion

// #region Addresses
/** The query keys the Finance tab reads from its own address and hands to the wallet read. */
export const FINANCE_QUERY_KEYS = ["flow", "currency"] as const;

/** The `?w=` param of the entity's wallet. */
export function financeWalletParam(kind: WorkspaceKind, id: string): string {
	return walletParam(kind, id);
}

/** The cash-flow window the Finance tab opens on: its own `?flow=`, else the overview's default. */
export function financePeriodOf(sp: URLSearchParams): FlowPeriod {
	return toFlowPeriod(sp.get("flow"), defaultPeriodFor("overview"));
}

/**
 * The `/wallet` address the console reads the entity's wallet through: the entity's `?w=`, plus the
 * window and currency wallet the Finance tab's own address names. Anything else on the console's
 * address is the console's, never the wallet's.
 */
export function financeWalletUrl(consoleUrl: URL, kind: WorkspaceKind, id: string): URL {
	const url = new URL("/wallet", consoleUrl.origin);
	url.searchParams.set("w", financeWalletParam(kind, id));
	const period = financePeriodOf(consoleUrl.searchParams);
	if (period !== defaultPeriodFor("overview")) url.searchParams.set("flow", period);
	const currency = consoleUrl.searchParams.get("currency");
	if (currency) url.searchParams.set("currency", currency.toUpperCase());
	return url;
}

/**
 * The Finance tab's own address for a window and a currency wallet — the chart's window links and the
 * currency picker write it, so a reload, a shared link and Back all reopen what was on screen.
 */
export function financeHref(
	kind: WorkspaceKind,
	handle: string,
	period: FlowPeriod,
	currency: string | null,
): string {
	const params = new URLSearchParams();
	if (period !== defaultPeriodFor("overview")) params.set("flow", period);
	if (currency) params.set("currency", currency);
	const qs = params.toString();
	return `${workspaceHref(kind, handle, "finance")}${qs ? `?${qs}` : ""}`;
}

/** Where the Finance tab hands off: the full wallet and its ledger, on the same currency wallet. */
export function financeLinks(
	kind: WorkspaceKind,
	id: string,
	currency: string | null,
): { wallet: string; transactions: string } {
	const w = financeWalletParam(kind, id);
	return {
		wallet: walletPageHref("overview", w, null, null, currency),
		transactions: walletPageHref("transactions", w, null, null, currency),
	};
}
// #endregion
