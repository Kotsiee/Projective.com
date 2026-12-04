import type { UserContext } from "@projective/types/auth";
import {
	toDisplayCurrency,
	toWalletFlowFilter,
	type WalletFlowFilter,
	walletPageRedirect,
} from "@projective/types/finance";
import type { ReadActor } from "@server/services/read-actor.ts";
import type { ServiceResult } from "@server/services/ServiceResult.ts";
import { WalletBackendService } from "@server/services/finance/WalletBackendService.ts";
import { FeeTaxBackendService } from "@server/services/finance/FeeTaxBackendService.ts";
import { type FeeStatementLink, feeStatementLinks } from "./fee-statements.ts";
import {
	defaultPeriodFor,
	type FlowPeriod,
	LEDGER_PAGE,
	type LedgerFilters,
	ledgerFiltersFrom,
	ledgerParamsOf,
	periodRange,
	toFlowPeriod,
	type WalletView,
	walletParam,
	walletQueryFrom,
} from "./wallet-model.ts";
import type {
	ActivityView,
	FundingView,
	InvoicesView,
	MethodsView,
	PayoutsView,
	SpendApprovalView,
	TransactionPage,
	WalletOverview,
	WalletSwitcher,
} from "../types/wallet-types.ts";

/** A read's projection, or the reason it could not be produced. */
export type WalletRead<T> = { ok: true; data: T } | { ok: false; message: string };

/** What a wallet page answers: its first paint, or the address it redirects to (303) instead. */
export type WalletPage = WalletRead<WalletHomeData> | { redirect: string };

/**
 * Everything a wallet page paints in its first byte. The overview is required; each other part is its
 * own read that can fail alone, and is `null` where it does not apply (the read-only rollup has no
 * methods, payouts or funding; only a vault has spend approvals; only the invoices page reads invoices).
 */
export interface WalletHomeData {
	/** The page these reads were resolved for. */
	view: WalletView;
	overview: WalletOverview;
	switcher: WalletSwitcher;
	ledger: WalletRead<TransactionPage>;
	activity: WalletRead<ActivityView>;
	period: FlowPeriod;
	/** Which lines the analytics cash flow sums (`?source=`, Decision #681); `all` on every other page. */
	flows: WalletFlowFilter;
	/** The Transactions page's filter bar as its URL set it; `null` on every other page. */
	filters: LedgerFilters | null;
	funding: WalletRead<FundingView> | null;
	payouts: WalletRead<PayoutsView> | null;
	methods: WalletRead<MethodsView> | null;
	approvals: WalletRead<SpendApprovalView[]> | null;
	invoices: WalletRead<InvoicesView> | null;
	/**
	 * The monthly platform fee statements of a personal or team wallet (LEGAL LG8, Decision #649): on the
	 * invoices page, and only while `platform_fee_tax_enabled` is on; `null` otherwise.
	 */
	feeStatements: FeeStatementLink[] | null;
	/** The `?w=` param of the wallet the server resolved. */
	wallet: string;
	/** The currency wallet the page is narrowed to (`?currency=`, Decision #435); `null` for all of them. */
	currency: string | null;
	/** The currency the figures were drawn in. */
	display: string;
}

const FALLBACK = "We couldn't reach your wallet just now. Try again in a moment.";

function toRead<T, U>(res: ServiceResult<T>, pick: (data: T) => U): WalletRead<U> {
	if (res.ok && res.data) return { ok: true, data: pick(res.data) };
	return { ok: false, message: res.message ?? FALLBACK };
}

function vaultScope(param: string | null | undefined): boolean {
	return !!param && /^(team|business|enterprise):/.test(param);
}

/** The page's own path carrying a redirect's query. */
function pageAt(url: URL, search: string): string {
	return `${url.pathname}${search ? `?${search}` : ""}`;
}

/**
 * Resolves a wallet page's first paint as the signed-in viewer, running every read in parallel. Every
 * page reads the payment data its dialogs need, because the lane's actions open those dialogs on any
 * wallet page. Fails as a whole only when the overview itself cannot be read.
 *
 * The address is honest before anything paints ({@link walletPageRedirect}): a query the page must
 * correct redirects to its canonical form before any read (Audit R3), and a `?w=` the viewer cannot
 * open redirects to the wallet the read resolved, with no `do` or `back` (Audit R5).
 */
export async function resolveWalletHome(
	context: UserContext,
	url: URL,
	actor: ReadActor,
	view: WalletView = "overview",
): Promise<WalletPage> {
	const canonical = walletPageRedirect(url.searchParams);
	if (canonical !== null) return { redirect: pageAt(url, canonical) };
	const query = walletQueryFrom(url.searchParams, context);
	const filters = view === "transactions" ? ledgerFiltersFrom(url.searchParams) : null;
	const period = filters?.period ??
		toFlowPeriod(url.searchParams.get("flow"), defaultPeriodFor(view));
	const flows = view === "analytics" ? toWalletFlowFilter(url.searchParams.get("source")) : "all";
	const ledgerParams = filters
		? { ...ledgerParamsOf(filters), limit: LEDGER_PAGE }
		: { limit: LEDGER_PAGE };
	const aggregate = query.wallet === "aggregate";
	const vault = vaultScope(query.wallet);

	const [main, ledger, activity, funding, payouts, methods, access, invoices, feeTax] = await Promise.all([
		WalletBackendService.overviewWithSwitcher(query, actor),
		WalletBackendService.transactions(query, ledgerParams, actor),
		WalletBackendService.activity(query, periodRange(period), actor, flows),
		aggregate ? null : WalletBackendService.funding(query, actor),
		aggregate ? null : WalletBackendService.payouts(query, actor),
		aggregate ? null : WalletBackendService.methods(query, actor),
		vault ? WalletBackendService.access(query, actor) : null,
		view === "invoices" && !aggregate ? WalletBackendService.invoices(query, actor) : null,
		view === "invoices" && !aggregate ? FeeTaxBackendService.enabled(actor) : false,
	]);

	if (!main.ok || !main.data) return { ok: false, message: main.message ?? FALLBACK };
	const { overview, switcher } = main.data;
	const currency = overview.currencies.find((entry) => entry.selected)?.currency ?? null;
	const moved = walletPageRedirect(url.searchParams, { ...switcher, currency });
	if (moved !== null) return { redirect: pageAt(url, moved) };
	const active = switcher.active;

	return {
		ok: true,
		data: {
			view,
			overview,
			switcher,
			ledger: toRead(ledger, (d) => d.page),
			activity: toRead(activity, (d) => d.activity),
			period,
			flows,
			filters,
			funding: funding ? toRead(funding, (d) => d.funding) : null,
			payouts: payouts ? toRead(payouts, (d) => d.payouts) : null,
			methods: methods ? toRead(methods, (d) => d.methods) : null,
			approvals: access && active.scope !== "personal"
				? toRead(access, (d) => d.access.approvals)
				: null,
			invoices: invoices ? toRead(invoices, (d) => d.invoices) : null,
			feeStatements: feeTax ? feeStatementLinks(walletParam(active.scope, active.id), new Date()) : null,
			wallet: walletParam(active.scope, active.id),
			currency,
			display: active.available.currency ||
				toDisplayCurrency(query.display ?? context.displayCurrency),
		},
	};
}
