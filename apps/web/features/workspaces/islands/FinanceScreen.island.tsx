import type { JSX } from "preact";
import { effect, useSignal } from "@preact/signals";
import { useEffect, useMemo } from "preact/hooks";
import "../styles/workspace.css";
import "@features/wallet/styles/wallet-tokens.css";
import "@features/wallet/styles/wallet-sheet.css";
import "@features/wallet/styles/wallet-ledger.css";
import "@features/wallet/styles/wallet-popovers.css";
import "@features/wallet/styles/wallet-dialogs.css";
import { type DataColumn, DataTable, StatTile, StatTileRow } from "@projective/ui/display";
import { displayCurrency as storeCurrency, MoneyView } from "@projective/ui/display/money";
import { Button, CurrencySelect } from "@projective/ui/fields";
import { InlineNotice } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import type { WorkspaceKind } from "@projective/types/workspace";
import type {
	ActivityView,
	FundState,
	LedgerLine,
	PaymentMethodView,
	PayoutDestination,
	PayoutScheduleView,
	SpendApprovalView,
	WalletAction,
	WalletOverview,
	WalletSwitcher,
} from "@projective/types/finance";
// Types only: `wallet-ssr` reaches the fat service, which must never enter the client bundle.
import type { WalletHomeData, WalletRead } from "@features/wallet/core/wallet-ssr.ts";
import { type WalletContext, WalletService } from "@features/wallet/core/WalletService.ts";
import { invalidateWalletCache } from "@features/wallet/core/wallet-cache.ts";
import { openWalletDialog } from "@features/wallet/core/wallet-state.ts";
import { actionName, resolveAction } from "@features/wallet/core/wallet-home.ts";
import {
	browserTimeZone,
	type FlowPeriod,
	isElsewhere,
	periodRange,
} from "@features/wallet/core/wallet-model.ts";
import { WalletCashFlow } from "@features/wallet/components/CashFlow.tsx";
import { WalletDialogs } from "@features/wallet/components/WalletDialogs.tsx";
import { PayoutBankNotice } from "@features/wallet/components/PayoutBankNotice.tsx";
import { ActionIcon, FundStateIcon } from "@features/wallet/components/wallet-glyphs.tsx";
import {
	FINANCE_RECENT,
	type FinanceAction,
	financeActions,
	financeCurrencies,
	financeHref,
	financeLinks,
	type FinanceRow,
	financeRows,
	financeTiles,
} from "../core/finance-model.ts";

/**
 * FinanceScreen — a team's or a business's Finance module: the entity's wallet on the console canvas
 * (Decision #722), at parity with `/wallet`'s overview and without its hero.
 *
 * - **A failed bank payout** — while the bank has refused a payout and nothing has re-paid it, the
 *   wallet's `PayoutBankNotice` heads the band with its link to the payout details (FBP SV8).
 * - **Balance** — an unboxed `StatTileRow`: Total balance, then Available · Clearing · In escrow
 *   (Reserved while something is reserved), each a server `MoneyView` led by the wallet's own fund
 *   mark and a line saying what the state means here. While the account holds more than one currency
 *   wallet, the Available figure carries a bare `CurrencySelect` that narrows every figure on the tab
 *   to one of them (`?currency=`), as the hero's currency tabs do.
 * - **Actions** — the money movements the overview offers this viewer, the first that can run as the
 *   ONE tier-1 fill (`accent`, rounded), every other movement tier 4 (a locked one keeps its lock and
 *   its reason), then the tier-4 hand-off to the full wallet. A movement opens the wallet's own dialog
 *   in place: the same review, the same refusals, the same write.
 * - **Cash flow** — the wallet's `WalletCashFlow` (the shared `CashFlowChart`), its window switch
 *   writing `?flow=` on the console's own address.
 * - **Recent transactions** — the latest {@link FINANCE_RECENT} ledger lines in a `DataTable`; a row
 *   opens the line's detail dialog, and a tier-5 link hands off to the wallet's ledger.
 *
 * It reads and writes through the wallet's thin client (`WalletService` → `/api/wallet/*`), never the
 * database; the first paint is the server's read of the same wallet (`consoleFinance`).
 */

// #region Props
/** Props for {@link FinanceScreen}. */
export interface FinanceScreenProps {
	kind: WorkspaceKind;
	/** The entity's id — its wallet is `?w=<kind>:<id>`. */
	id: string;
	handle: string;
	name: string;
	/** The server's read of the entity's wallet, or why it could not be read. */
	finance: WalletRead<WalletHomeData>;
}
// #endregion

// #region Pieces
function FundMark({ state }: { state: FundState }): JSX.Element {
	return (
		<span class="wsp-finance__mark" data-state={state} aria-hidden="true">
			{state === "available"
				? <span class="wsp-finance__dot" />
				: <FundStateIcon state={state} size="xs" />}
		</span>
	);
}

/** One money movement. A locked movement still opens its dialog, which says why and how to fix it. */
function Movement(
	{ item, onPress }: { item: FinanceAction; onPress: (action: WalletAction) => void },
): JSX.Element {
	const icon = item.locked ? <Icon name="lock" /> : <ActionIcon action={item.action} />;
	return item.tier === 1
		? (
			<Button
				severity="accent"
				variant="filled"
				rounded
				icon={icon}
				label={item.label}
				aria-label={actionName(item) ?? undefined}
				onClick={() => onPress(item.action)}
			/>
		)
		: (
			<Button
				severity="neutral"
				variant="outlined"
				icon={icon}
				label={item.label}
				aria-label={actionName(item) ?? undefined}
				onClick={() => onPress(item.action)}
			/>
		);
}

/**
 * The recent-transactions columns, in the order a statement reads: Date · Description · Project / stage ·
 * Amount · Status. Description and Amount never hide; as the table narrows the date gives way first,
 * then the subject, then the status.
 */
function recentColumns(): DataColumn<FinanceRow>[] {
	return [
		{
			id: "date",
			header: "Date",
			type: "custom",
			render: (r) => <time class="wsp-finance__num" dateTime={r.at}>{r.date}</time>,
			sortKey: null,
			width: 112,
			priority: 1,
		},
		{
			id: "title",
			header: "Description",
			type: "text",
			value: (r) => r.title,
			sortKey: null,
			fill: true,
			minWidth: 160,
		},
		{
			id: "subject",
			header: "Project / stage",
			type: "custom",
			render: (r) =>
				r.subject
					? isElsewhere(r.subject.href)
						? (
							<a class="wsp-finance__subject ui-hit-line" href={r.subject.href}>
								{r.subject.label}
							</a>
						)
						: r.subject.label
					: "",
			sortKey: null,
			width: 200,
			priority: 2,
		},
		{
			id: "amount",
			header: "Amount",
			type: "custom",
			render: (r) => (
				<MoneyView
					value={r.amount}
					size="body"
					sign={r.credit ? "+" : "−"}
					tone={r.credit ? "credit" : "default"}
					hideOrigin
				/>
			),
			sortKey: null,
			align: "end",
			width: 128,
		},
		{
			id: "status",
			header: "Status",
			type: "status",
			value: (r) => r.status,
			sortKey: null,
			width: 112,
			priority: 3,
		},
	];
}
// #endregion

// #region Screen
function Finance(props: FinanceScreenProps & { data: WalletHomeData }): JSX.Element {
	const { kind, id, handle, name, data } = props;
	const overview = useSignal<WalletOverview>(data.overview);
	const switcher = useSignal<WalletSwitcher>(data.switcher);
	const display = useSignal(data.display);
	const currency = useSignal<string | null>(data.currency);
	/** The currency picker's bound value: a currency wallet's code, or `""` for all of them. */
	const picker = useSignal(data.currency ?? "");
	const timezone = useSignal<string | null>(null);

	const period = useSignal<FlowPeriod>(data.period);
	const windows = useSignal<Record<string, ActivityView>>(
		data.activity.ok ? { [data.period]: data.activity.data } : {},
	);
	const flowBusy = useSignal(false);
	const flowError = useSignal<string | null>(data.activity.ok ? null : data.activity.message);

	const lines = useSignal<LedgerLine[]>(data.ledger.ok ? data.ledger.data.items : []);
	const ledgerError = useSignal<string | null>(data.ledger.ok ? null : data.ledger.message);
	const refreshing = useSignal(false);

	const methods = useSignal<PaymentMethodView[]>(
		data.methods?.ok ? data.methods.data.methods : [],
	);
	const destinations = useSignal<PayoutDestination[]>(
		data.payouts?.ok ? data.payouts.data.destinations : [],
	);
	const schedule = useSignal<PayoutScheduleView | null>(
		data.payouts?.ok ? data.payouts.data.schedule : null,
	);
	const approvals = useSignal<SpendApprovalView[]>(
		data.approvals?.ok ? data.approvals.data : [],
	);

	const query = (): WalletContext => ({
		wallet: data.wallet,
		currency: currency.peek(),
		display: display.peek(),
		timezone: timezone.peek(),
	});

	// #region Reads
	/** Read one cash-flow window; a slower answer for a window already left only fills the cache. */
	const loadActivity = async (next: FlowPeriod) => {
		flowBusy.value = true;
		const res = await WalletService.activity(query(), periodRange(next));
		if (res.ok && res.data) windows.value = { ...windows.peek(), [next]: res.data.activity };
		if (period.peek() !== next) return;
		flowBusy.value = false;
		flowError.value = res.ok && res.data
			? null
			: res.message ?? "The cash flow couldn't be loaded.";
	};

	const loadLedger = async () => {
		const res = await WalletService.transactions(query(), { limit: FINANCE_RECENT, cursor: null });
		if (res.ok && res.data) {
			lines.value = res.data.page.items;
			ledgerError.value = null;
			return;
		}
		lines.value = [];
		ledgerError.value = res.message ?? "Recent transactions couldn't be loaded.";
	};

	/** Read the payment data the dialogs open on, after a movement may have changed it. */
	const loadSide = async () => {
		const ctx = query();
		const [m, p, a] = await Promise.all([
			WalletService.methods(ctx),
			WalletService.payouts(ctx),
			WalletService.access(ctx),
		]);
		if (m.ok && m.data) methods.value = m.data.methods.methods;
		if (p.ok && p.data) {
			destinations.value = p.data.payouts.destinations;
			schedule.value = p.data.payouts.schedule;
		}
		if (a.ok && a.data) approvals.value = a.data.access.approvals;
	};

	/** Read everything on the tab again — after a movement, or for another currency. */
	const refresh = async (fresh: WalletOverview | null, side = false) => {
		if (fresh) overview.value = fresh;
		refreshing.value = true;
		windows.value = {};
		const [main] = await Promise.all([
			WalletService.overview(query()),
			loadLedger(),
			loadActivity(period.peek()),
			side ? loadSide() : null,
		]);
		refreshing.value = false;
		if (main.ok && main.data) {
			overview.value = main.data.overview;
			switcher.value = main.data.switcher;
		}
	};
	// #endregion

	// #region Effects
	useEffect(() => {
		// The server drew the days on the viewer's profile zone (or UTC); a browser on another calendar
		// reads the window and the ledger again on its own.
		const zone = browserTimeZone();
		timezone.value = zone;
		const drawnIn = data.activity.ok ? data.activity.data.timezone ?? null : null;
		if (zone && drawnIn && zone !== drawnIn) {
			windows.value = {};
			void loadActivity(period.peek());
			void loadLedger();
		}
	}, []);

	// The display currency is the viewer's (the header's picker, Settings): a change reads the tab again.
	useEffect(() => {
		let first = true;
		return effect(() => {
			const code = storeCurrency.value;
			if (first) {
				first = false;
				return;
			}
			if (code && code !== display.peek()) {
				display.value = code;
				void refresh(null);
			}
		});
	}, []);
	// #endregion

	// #region Handlers
	/** Keep the console's own address in step, so a reload or a shared link reopens this view. */
	function writeAddress() {
		history.replaceState(
			history.state,
			"",
			financeHref(kind, handle, period.peek(), currency.peek()),
		);
	}

	function choosePeriod(next: FlowPeriod) {
		period.value = next;
		flowError.value = null;
		flowBusy.value = false;
		writeAddress();
		if (!windows.peek()[next]) void loadActivity(next);
	}

	function chooseCurrency(next: string | null) {
		const code = next ? next.toUpperCase() : null;
		if (code === currency.peek()) return;
		currency.value = code;
		picker.value = code ?? "";
		writeAddress();
		void refresh(null);
	}

	const openAction = (action: WalletAction) => openWalletDialog({ kind: "action", action });
	const openLine = (row: FinanceRow) => openWalletDialog({ kind: "line", line: row.line });
	// #endregion

	const o = overview.value;
	const tiles = financeTiles(o);
	const currencies = financeCurrencies(o);
	const actions = financeActions(kind, o);
	const links = financeLinks(kind, id, currency.value);
	const rows = financeRows(lines.value);
	const columns = useMemo(recentColumns, []);
	const current = windows.value[period.value] ?? null;

	return (
		<div class="wsp wsp-finance" data-kind={kind}>
			<div class="wsp__stack">
				<section
					class="wsp-band wsp-band--head wsp-finance__summary"
					aria-label="Balance"
				>
					<div class="wsp-band__inner">
						<PayoutBankNotice overview={o} />
						<StatTileRow label={`${name}'s balance`} class="wsp-finance__tiles">
							{tiles.map((tile) => (
								<StatTile
									key={tile.key}
									label={tile.label}
									icon={tile.mark ? <FundMark state={tile.mark} /> : undefined}
									value={
										<MoneyView value={tile.value} size="body" hideOrigin={tile.key !== "total"} />
									}
									caption={tile.caption ?? undefined}
									control={tile.key === "available" && currencies
										? (
											<CurrencySelect
												class="ui-field--bare wsp-finance__currency"
												size="sm"
												aria-label="Currency wallet"
												placeholder="All currencies"
												showClear
												value={picker}
												currencies={currencies.choices}
												disabled={refreshing.value}
												onValueChange={(next) => chooseCurrency(next || null)}
											/>
										)
										: undefined}
								/>
							))}
						</StatTileRow>

						<div class="wsp-finance__actions" role="group" aria-label="Money actions">
							{actions.movements.map((item) => (
								<Movement key={item.action} item={item} onPress={openAction} />
							))}
							<a
								class="ui-button ui-button--neutral ui-button--outlined ui-button--size-md wsp-finance__open"
								href={links.wallet}
							>
								<span class="ui-button__label">Open full wallet</span>
							</a>
						</div>
						{actions.note && <p class="wsp-finance__note">{actions.note}</p>}
					</div>
				</section>

				<section class="wsp-band wsp-finance__flow">
					<div class="wsp-band__inner">
						<WalletCashFlow
							id="cash-flow"
							period={period.value}
							activity={current}
							display={display.value}
							loading={flowBusy.value}
							error={flowError.value}
							onRetry={() => void loadActivity(period.value)}
							onPeriodChange={choosePeriod}
							hrefFor={(p) => financeHref(kind, handle, p, currency.value)}
						/>
					</div>
				</section>

				<section
					class="wsp-band wsp-band--ledger wsp-band--tail wsp-finance__recent"
					aria-labelledby="wsp-finance-recent"
				>
					<div class="wsp-band__inner">
						<div class="wsp-band__head">
							<h2 class="wsp-band__title" id="wsp-finance-recent">Recent transactions</h2>
							<a
								class="ui-button ui-button--secondary ui-button--text ui-button--size-sm wsp-finance__all"
								href={links.transactions}
							>
								<span class="ui-button__label">View all in Wallet</span>
								<Icon name="chevron-right" size="xs" class="wlt-mirror" />
							</a>
						</div>
						{ledgerError.value
							? (
								<InlineNotice
									align="start"
									icon={<Icon name="warning" />}
									text={ledgerError.value}
									actionLabel="Try again"
									onAction={() => void loadLedger()}
								/>
							)
							: rows.length === 0
							? <p class="wsp-finance__empty">No money has moved in this wallet yet.</p>
							: (
								<DataTable
									rows={rows}
									rowKey={(r) => r.id}
									rowLabel={(r) => r.title}
									columns={columns}
									aria-label={`Recent transactions for ${name}`}
									multiSort={false}
									onRowActivate={(row) => openLine(row)}
									virtualize={false}
									columnChooser={false}
								/>
							)}
					</div>
				</section>
			</div>

			<WalletDialogs
				overview={o}
				switcher={switcher.value}
				methods={methods.value}
				destinations={destinations.value}
				schedule={schedule.value}
				approvals={approvals.value}
				query={query()}
				resolve={(action) => resolveAction(action, o.unavailable, o.verification)}
				returnTo={null}
				onChanged={(fresh) => {
					// A money write: what this tab cached about the wallet is dropped before it is read again.
					invalidateWalletCache();
					void refresh(fresh, true);
				}}
			/>
		</div>
	);
}

/** The tab when the wallet could not be read: the reason, and the way to the wallet itself. */
function Unreadable(
	{ kind, id, message }: { kind: WorkspaceKind; id: string; message: string },
): JSX.Element {
	return (
		<div class="wsp wsp-finance" data-kind={kind}>
			<div class="wsp__stack">
				<section
					class="wsp-band wsp-band--head wsp-band--tail wsp-finance__summary"
					aria-label="Balance"
				>
					<div class="wsp-band__inner">
						<InlineNotice align="start" icon={<Icon name="warning" />} text={message} />
						<div class="wsp-finance__actions">
							<a
								class="ui-button ui-button--neutral ui-button--outlined ui-button--size-md wsp-finance__open"
								href={financeLinks(kind, id, null).wallet}
							>
								<span class="ui-button__label">Open full wallet</span>
							</a>
						</div>
					</div>
				</section>
			</div>
		</div>
	);
}

/** The Finance module's body. */
export default function FinanceScreen(props: FinanceScreenProps): JSX.Element {
	return props.finance.ok
		? <Finance {...props} data={props.finance.data} />
		: <Unreadable kind={props.kind} id={props.id} message={props.finance.message} />;
}
// #endregion
