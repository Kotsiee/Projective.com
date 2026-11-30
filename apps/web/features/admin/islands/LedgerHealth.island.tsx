import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import "../styles/ledger-health.css";
import type {
	AmlSignalsRead,
	AmlSignalView,
	ConservationCurrency,
	ConservationNight,
	ConversionDrift,
	EscrowAge,
	EscrowAgeRow,
	JournalNight,
	JournalSubledgerDrift,
	JournalTieRow,
	LedgerConservation,
	LedgerConversions,
	LedgerDrift,
	LedgerJournal,
	OwnConversionNet,
	StripeBalanceSnapshotView,
	StripeReconciliationIdentity,
	StripeReconciliationItem,
	StripeReconciliationRead,
	StripeReconciliationRunView,
	TrialBalanceRow,
	UnledgeredPayment,
	UnledgeredPaymentsRead,
	WalletDrift,
} from "@projective/types/finance";
import type { AlertDeliveryView, AlertsRead } from "@projective/types/ops";
import { type DataColumn, DataTable, MetaLine, Tag } from "@projective/ui/display";
import { MoneyView } from "@projective/ui/display/money";
import { Message } from "@projective/ui/feedback";
import { Button, InputText } from "@projective/ui/fields";
import { CardRefundDialog } from "../components/CardRefundDialog.tsx";
import { ResolveItemDialog } from "../components/ResolveItemDialog.tsx";
import {
	alertChannelLabel,
	alertGroup,
	alertStatus,
	AML_KIND_LABEL,
	amlFactsText,
	amlSubject,
	canRefund,
	conservationGroups,
	conservationStatus,
	daysText,
	ESCROW_AGE_KIND_COPY,
	identityStatus,
	imbalancedNights,
	JOURNAL_ACCOUNT_LABEL,
	JOURNAL_TIE_LABEL,
	journalCurrencies,
	journalNightStatus,
	LEDGER_SECTION_COPY,
	type LedgerSectionResult,
	RECONCILIATION_KIND_LABEL,
	reconciliationDetail,
	reconciliationIds,
	reconciliationStatus,
	shortId,
	tieStatus,
	unledgeredProblem,
	untiedCurrencies,
	walletLabel,
} from "../core/ledger-health.ts";

/** Props for {@link LedgerHealth}. */
export interface LedgerHealthProps {
	/** Every section in page order, each as its own read returned it. */
	sections: LedgerSectionResult[];
}

// #region Figures
/** An exact figure in its own currency: the ledger is never converted for display. */
function Money(props: { minor: number; currency: string; signed?: boolean }): JSX.Element {
	const { minor, currency, signed } = props;
	const sign = signed ? (minor > 0 ? "+" : minor < 0 ? "−" : null) : null;
	return <MoneyView minor={Math.abs(minor)} currency={currency} sign={sign} size="micro" exact />;
}

const money = <T,>(
	id: string,
	header: string,
	value: (row: T) => { minor: number; currency: string },
	signed = false,
	priority?: number,
): DataColumn<T> => ({
	id,
	header,
	type: "custom",
	align: "end",
	width: 152,
	priority,
	render: (row) => {
		const v = value(row);
		return <Money minor={v.minor} currency={v.currency} signed={signed} />;
	},
	sortValue: (row) => value(row).minor,
});

const figure = <T,>(
	id: string,
	header: string,
	value: (row: T) => string,
	width = 96,
	priority?: number,
): DataColumn<T> => ({
	id,
	header,
	type: "custom",
	align: "end",
	width,
	priority,
	render: (row) => <span class="ui-dt__num">{value(row)}</span>,
});

/** "1 currency", "3 currencies". */
function plural(n: number, one: string, many: string): string {
	return `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
}

const walletId = <T,>(
	id: string,
	header: string,
	value: (row: T) => string | null,
): DataColumn<T> => ({
	id,
	header,
	type: "custom",
	width: 112,
	render: (row) => (
		<span class="ledger__id" title={value(row) ?? undefined}>{shortId(value(row))}</span>
	),
});
// #endregion

// #region Columns
const CURRENCY_COLUMNS: readonly DataColumn<ConservationCurrency>[] = [
	{ id: "currency", header: "Currency", type: "text", width: 88, value: (r) => r.currency },
	{
		id: "status",
		header: "Status",
		type: "status",
		width: 144,
		value: (r) => conservationStatus(r),
	},
	money("external", "In − out", (r) => ({ minor: r.externalMinor, currency: r.currency }), true, 1),
	money(
		"accounted",
		"Accounted for",
		(r) => ({ minor: r.accountedMinor, currency: r.currency }),
		true,
		1,
	),
	// The one figure that must stay in view: it takes the width the hidden columns leave.
	{
		...money(
			"imbalance",
			"Imbalance",
			(r) => ({ minor: r.imbalanceMinor, currency: r.currency }),
			true,
		),
		width: undefined,
		fill: true,
		minWidth: 120,
	},
];

const NIGHT_COLUMNS: readonly DataColumn<ConservationNight>[] = [
	{
		id: "checked",
		header: "Checked",
		type: "date",
		format: "datetime",
		fill: true,
		minWidth: 144,
		value: (r) => r.checkedAt,
	},
	{ id: "currency", header: "Currency", type: "text", width: 88, value: (r) => r.currency },
	{
		id: "status",
		header: "Status",
		type: "status",
		width: 144,
		value: (r) => conservationStatus(r),
	},
	money("imbalance", "Imbalance", (r) => ({ minor: r.imbalanceMinor, currency: r.currency }), true),
];

const WALLET_DRIFT_COLUMNS: readonly DataColumn<WalletDrift>[] = [
	walletId("wallet", "Wallet", (r) => r.walletId),
	{ id: "owner", header: "Owner", type: "text", width: 112, value: (r) => r.ownerType },
	money("balance", "Cached balance", (r) => ({ minor: r.balanceMinor, currency: r.currency })),
	money("ledger", "Ledger sum", (r) => ({ minor: r.ledgerSumMinor, currency: r.currency }), true),
	money(
		"latest",
		"Newest running balance",
		(r) => ({ minor: r.latestBalanceAfterMinor ?? 0, currency: r.currency }),
		false,
		2,
	),
	money(
		"earmarked",
		"In pots",
		(r) => ({ minor: r.earmarkedMinor, currency: r.currency }),
		false,
		1,
	),
	money("pots", "Pot drift", (r) => ({ minor: r.potDriftMinor, currency: r.currency }), true, 1),
];

const CONVERSION_DRIFT_COLUMNS: readonly DataColumn<ConversionDrift>[] = [
	walletId("conversion", "Conversion", (r) => r.conversionId),
	walletId("escrow", "Escrow", (r) => r.escrowId),
	{
		id: "problem",
		header: "What disagrees",
		type: "text",
		fill: true,
		minWidth: 160,
		value: (r) => `${r.kind} · ${r.problem}`,
	},
	figure("expected", "Expected", (r) => r.expectedMinor.toLocaleString("en-GB"), 120),
	figure("ledger", "In the ledger", (r) => r.ledgerMinor.toLocaleString("en-GB"), 120),
];

const overColumn = (index: number, days: number, priority: number): DataColumn<EscrowAgeRow> => ({
	id: `over_${days}`,
	header: `Over ${days} d`,
	type: "custom",
	align: "end",
	width: 152,
	priority,
	render: (row) => {
		const over = row.over[index];
		if (!over || over.count === 0) return <span class="ui-dt__num">0</span>;
		return (
			<MetaLine
				as="span"
				size="xs"
				items={[
					{ text: String(over.count), tabular: true },
					{
						text: String(over.totalMinor),
						node: <Money minor={over.totalMinor} currency={row.currency} />,
					},
				]}
			/>
		);
	},
	sortValue: (row) => row.over[index]?.totalMinor ?? 0,
});

const ALERT_COLUMNS: readonly DataColumn<AlertDeliveryView>[] = [
	{
		id: "scope",
		header: "Alert",
		type: "text",
		fill: true,
		minWidth: 200,
		value: (r) => r.scope,
		secondary: (r) => `${alertGroup(r)} · ${alertChannelLabel(r.channel)} · ${r.level}`,
	},
	{ id: "status", header: "Status", type: "status", width: 120, value: (r) => alertStatus(r) },
	figure("count", "Rows", (r) => String(r.count), 72),
	{
		id: "first",
		header: "First seen",
		type: "date",
		format: "datetime",
		width: 168,
		priority: 2,
		value: (r) => r.firstSeen,
	},
	{
		id: "last",
		header: "Last seen",
		type: "date",
		format: "datetime",
		width: 168,
		priority: 3,
		value: (r) => r.lastSeen,
	},
	{
		id: "attempts",
		header: "Sends",
		type: "custom",
		align: "end",
		width: 128,
		priority: 1,
		render: (r) => (
			<MetaLine
				as="span"
				size="xs"
				items={[
					{ text: `${r.attempts} ${r.attempts === 1 ? "try" : "tries"}`, tabular: true },
					r.lastError ? { text: r.lastError, tabular: true } : null,
				]}
			/>
		),
		sortValue: (r) => r.attempts,
	},
];

// The journal (MR8b, Decision #463): each tie, the trial balance, the subledger drift and the nights.
// On a narrow screen the currency goes first (each figure names it), the journal and book figures
// next, and the tie's words truncate, so the status, the tie and its gap stay in view.
const TIE_COLUMNS: readonly DataColumn<JournalTieRow>[] = [
	{
		id: "currency",
		header: "Currency",
		type: "text",
		width: 88,
		priority: 3,
		value: (r) => r.currency,
	},
	{ id: "status", header: "Status", type: "status", width: 88, value: (r) => tieStatus(r) },
	{
		id: "tie",
		header: "Tie",
		type: "text",
		fill: true,
		minWidth: 132,
		value: (r) => JOURNAL_TIE_LABEL[r.tie],
	},
	money("journal", "Journal", (r) => ({ minor: r.journalMinor, currency: r.currency }), true, 1),
	money("books", "Books", (r) => ({ minor: r.ledgerMinor, currency: r.currency }), true, 1),
	// The one figure that must stay in view, narrow enough to fit beside the tie on a phone.
	{
		...money("gap", "Gap", (r) => ({ minor: r.gapMinor, currency: r.currency }), true),
		width: 120,
	},
];

const TRIAL_BALANCE_COLUMNS: readonly DataColumn<TrialBalanceRow>[] = [
	{
		id: "account",
		header: "Account",
		type: "text",
		fill: true,
		minWidth: 140,
		value: (r) => JOURNAL_ACCOUNT_LABEL[r.code],
	},
	{ id: "kind", header: "Kind", type: "text", width: 104, priority: 2, value: (r) => r.kind },
	money("debit", "Debits", (r) => ({ minor: r.debitMinor, currency: r.currency }), false, 1),
	money("credit", "Credits", (r) => ({ minor: r.creditMinor, currency: r.currency }), false, 1),
	money("balance", "Balance", (r) => ({ minor: r.balanceMinor, currency: r.currency }), true),
];

const SUBLEDGER_DRIFT_COLUMNS: readonly DataColumn<JournalSubledgerDrift>[] = [
	walletId("wallet", "Wallet", (r) => r.walletId),
	{ id: "owner", header: "Owner", type: "text", width: 112, value: (r) => r.ownerType },
	money("balance", "Balance", (r) => ({ minor: r.balanceMinor, currency: r.currency })),
	money(
		"journal",
		"Journal says",
		(r) => ({ minor: r.journalWalletMinor, currency: r.currency }),
		true,
	),
	money("pending", "Clearing", (r) => ({ minor: r.pendingMinor, currency: r.currency }), false, 1),
	money(
		"journal_pending",
		"Journal clearing",
		(r) => ({ minor: r.journalPendingMinor, currency: r.currency }),
		true,
		1,
	),
];

const JOURNAL_NIGHT_COLUMNS: readonly DataColumn<JournalNight>[] = [
	{
		id: "checked",
		header: "Checked",
		type: "date",
		format: "datetime",
		fill: true,
		minWidth: 144,
		value: (r) => r.checkedAt,
	},
	{ id: "currency", header: "Currency", type: "text", width: 88, value: (r) => r.currency },
	{
		id: "status",
		header: "Status",
		type: "status",
		width: 144,
		value: (r) => journalNightStatus(r),
	},
	figure("gaps", "Ties with a gap", (r) => r.gaps.toLocaleString("en-GB"), 128),
	figure("drift", "Wallets drifting", (r) => r.driftedWallets.toLocaleString("en-GB"), 128, 1),
];
// Own-wallet conversions (DB18 step 4, Decision #586): as the table narrows the date goes first, then
// the margin, then what went in and out, so the currency and its net always stay in view.
const CONVERSION_NET_COLUMNS: readonly DataColumn<OwnConversionNet>[] = [
	{
		id: "currency",
		header: "Currency",
		type: "text",
		fill: true,
		minWidth: 88,
		value: (r) => r.currency,
	},
	money(
		"in",
		"Converted in",
		(r) => ({ minor: r.convertedInMinor, currency: r.currency }),
		false,
		3,
	),
	money(
		"out",
		"Converted out",
		(r) => ({ minor: r.convertedOutMinor, currency: r.currency }),
		false,
		3,
	),
	money("margin", "Margin kept", (r) => ({ minor: r.marginMinor, currency: r.currency }), false, 2),
	{
		...money("net", "Net", (r) => ({ minor: r.netMinor, currency: r.currency }), true),
		width: 120,
	},
	{
		id: "last",
		header: "Last converted",
		type: "date",
		format: "datetime",
		width: 168,
		priority: 1,
		value: (r) => r.lastConvertedAt,
	},
];

const ESCROW_AGE_COLUMNS: readonly DataColumn<EscrowAgeRow>[] = [
	{
		id: "kind",
		header: "Held as",
		type: "text",
		fill: true,
		minWidth: 220,
		value: (r) => ESCROW_AGE_KIND_COPY[r.kind].label,
		secondary: (r) => ESCROW_AGE_KIND_COPY[r.kind].clock,
	},
	{ id: "currency", header: "Currency", type: "text", width: 104, value: (r) => r.currency },
	figure("count", "Count", (r) => String(r.count), 88),
	money("total", "Total", (r) => ({ minor: r.totalMinor, currency: r.currency })),
	{
		id: "oldest",
		header: "Since",
		type: "date",
		format: "date",
		width: 128,
		priority: 4,
		value: (r) => r.oldestAt,
	},
	figure("p50", "p50", (r) => daysText(r.p50Days), 96, 3),
	figure("p90", "p90", (r) => daysText(r.p90Days), 96, 3),
	figure("max", "Max", (r) => daysText(r.maxDays), 96, 5),
	overColumn(0, 30, 6),
	overColumn(1, 60, 2),
	overColumn(2, 90, 1),
];

const AML_COLUMNS: readonly DataColumn<AmlSignalView>[] = [
	{
		id: "kind",
		header: "Signal",
		type: "text",
		fill: true,
		minWidth: 240,
		value: (r) => AML_KIND_LABEL[r.kind],
		secondary: (r) => amlFactsText(r),
	},
	{
		id: "subject",
		header: "Person",
		type: "custom",
		width: 160,
		render: (r) => <span class="ledger__id" title={r.subjectUserId}>{amlSubject(r)}</span>,
	},
	money("amount", "Amount", (r) => ({ minor: r.amountMinor, currency: r.currency })),
	{
		id: "seen",
		header: "Seen",
		type: "date",
		format: "datetime",
		width: 168,
		priority: 2,
		value: (r) => r.createdAt,
	},
];
// #endregion

// #region Unledgered payments (MR3, Decision #464)
/** The section's columns; the last one opens the refund dialog for its row. */
function unledgeredColumns(
	openRefund: (paymentId: string) => void,
): DataColumn<UnledgeredPayment>[] {
	return [
		{
			id: "problem",
			header: "Payment",
			type: "text",
			fill: true,
			minWidth: 220,
			value: (r) => unledgeredProblem(r.problem),
			secondary: (r) =>
				`${shortId(r.paymentId)} · ${r.purpose === "wallet_topup" ? "top-up" : "escrow lock"} · ${
					walletLabel(r.wallet)
				}`,
		},
		money("received", "Received", (r) => ({ minor: r.receivedMinor, currency: r.currency })),
		money(
			"refunded",
			"Refunded or asked",
			(r) => ({ minor: r.refundedMinor + r.requestedMinor, currency: r.currency }),
			false,
			2,
		),
		money(
			"refundable",
			"Left to refund",
			(r) => ({ minor: r.refundableMinor, currency: r.currency }),
			false,
			1,
		),
		{
			id: "action",
			header: "",
			type: "custom",
			width: 160,
			align: "end",
			render: (r) =>
				canRefund(r)
					? (
						<Button
							label="Refund to card"
							severity="neutral"
							variant="outlined"
							size="sm"
							onClick={() => openRefund(r.paymentId)}
						/>
					)
					: (
						<span class="ledger-section__empty">
							{r.chargebackOpen ? "Chargeback open" : "Nothing left"}
						</span>
					),
		},
	];
}

/**
 * Unledgered payments: every settled card payment without the ledger credit it should be, each
 * refundable to card from here, and a lookup for a top-up support agrees to return. One refund dialog
 * at a time, replaced in place.
 */
function UnledgeredPaymentsSection({ data }: { data: UnledgeredPaymentsRead }): JSX.Element {
	const open = useSignal(false);
	const target = useSignal<string | null>(null);
	const lookup = useSignal("");
	const notice = useSignal<string | null>(null);
	const openRefund = (payment: string) => {
		notice.value = null;
		target.value = payment;
		open.value = true;
	};
	const ref = lookup.value.trim();
	const lookable = /^pi_[A-Za-z0-9_]{1,250}$/.test(ref) ||
		/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ref);
	return (
		<>
			<MetaLine
				items={[
					{
						text: plural(data.payments.length, "payment", "payments") + " awaiting reconciliation",
						tabular: true,
					},
					{
						text: `${
							plural(data.payments.filter(canRefund).length, "payment", "payments")
						} refundable to card`,
						tabular: true,
					},
				]}
			/>
			{notice.value
				? (
					<Message
						severity="success"
						variant="subtle"
						size="sm"
						closable
						onClose={() => (notice.value = null)}
					>
						{notice.value}
					</Message>
				)
				: null}
			{data.payments.length === 0
				? <p class="ledger-section__empty">Every settled card payment has its ledger credit.</p>
				: (
					<DataTable
						rows={data.payments}
						rowKey={(r) => r.paymentId}
						columns={unledgeredColumns(openRefund)}
						aria-label="Card payments that settled without their ledger credit"
						virtualize={false}
						columnChooser={false}
						reorderable={false}
					/>
				)}
			<form
				class="ledger-lookup"
				onSubmit={(e) => {
					e.preventDefault();
					if (lookable) openRefund(ref);
				}}
			>
				<label class="ledger-lookup__label" for="ledger-lookup">Return a top-up</label>
				<div class="ledger-lookup__row">
					<InputText
						id="ledger-lookup"
						value={lookup}
						placeholder="Payment id or pi_…"
						size="sm"
						autoComplete="off"
					/>
					<Button
						type="submit"
						label="Find payment"
						severity="neutral"
						variant="outlined"
						size="sm"
						disabled={!lookable}
					/>
				</div>
			</form>
			<CardRefundDialog
				open={open}
				payment={target.value}
				onRefunded={(message) => {
					open.value = false;
					notice.value = message;
				}}
			/>
		</>
	);
}
// #endregion

// #region Stripe reconciliation (MR5, Decision #460)
const IDENTITY_COLUMNS: readonly DataColumn<StripeReconciliationIdentity>[] = [
	{ id: "currency", header: "Currency", type: "text", width: 88, value: (r) => r.currency },
	{ id: "status", header: "Status", type: "status", width: 144, value: (r) => identityStatus(r) },
	money("now", "Stripe holds", (r) => ({ minor: r.stripeNowMinor, currency: r.currency }), true, 3),
	money("expected", "Expected", (r) => ({ minor: r.expectedMinor, currency: r.currency }), true, 2),
	money(
		"completeness",
		"Unlisted activity",
		(r) => ({ minor: r.completenessGapMinor, currency: r.currency }),
		true,
		1,
	),
	// The one figure that must stay in view: it takes the width the hidden columns leave.
	{
		...money("gap", "Gap", (r) => ({ minor: r.expectedGapMinor, currency: r.currency }), true),
		width: undefined,
		fill: true,
		minWidth: 120,
	},
];

const RUN_COLUMNS: readonly DataColumn<StripeReconciliationRunView>[] = [
	{
		id: "window",
		header: "Window ended",
		type: "date",
		format: "datetime",
		fill: true,
		minWidth: 144,
		value: (r) => r.windowEnd,
	},
	{
		id: "mode",
		header: "Mode",
		type: "text",
		width: 72,
		value: (r) => (r.livemode ? "live" : "test"),
	},
	{
		id: "status",
		header: "Status",
		type: "status",
		width: 144,
		value: (r) => reconciliationStatus(r.status),
	},
	figure("activity", "Lines", (r) => r.activityCount.toLocaleString("en-GB"), 88, 1),
	figure("items", "Itemised", (r) => r.itemCount.toLocaleString("en-GB"), 96),
];

const CONNECTED_COLUMNS: readonly DataColumn<StripeBalanceSnapshotView>[] = [
	{
		id: "account",
		header: "Account",
		type: "text",
		fill: true,
		minWidth: 160,
		value: (r) => r.account ?? "",
	},
	money("available", "Available", (r) => ({ minor: r.availableMinor, currency: r.currency })),
	money("pending", "Pending", (r) => ({ minor: r.pendingMinor, currency: r.currency }), false, 1),
	money(
		"transit",
		"Paying out",
		(r) => ({ minor: r.inTransitMinor, currency: r.currency }),
		false,
		1,
	),
];

/** The open lines' columns; the last one opens the resolve dialog for its row. */
function itemColumns(
	openResolve: (item: StripeReconciliationItem) => void,
): DataColumn<StripeReconciliationItem>[] {
	const side = (minor: number | null, currency: string | null) =>
		minor !== null && currency
			? <Money minor={minor} currency={currency} signed />
			: <span class="ledger-section__empty">—</span>;
	return [
		{
			id: "line",
			header: "Line",
			type: "text",
			fill: true,
			minWidth: 200,
			value: (r) => RECONCILIATION_KIND_LABEL[r.kind],
			secondary: (r) =>
				[reconciliationDetail(r.detail), reconciliationIds(r)].filter(Boolean).join(" · "),
		},
		{
			id: "stripe",
			header: "Stripe says",
			type: "custom",
			align: "end",
			width: 152,
			priority: 2,
			render: (r) => side(r.stripeAmountMinor, r.stripeCurrency),
		},
		{
			id: "ledger",
			header: "The ledger says",
			type: "custom",
			align: "end",
			width: 152,
			priority: 1,
			render: (r) => side(r.ledgerAmountMinor, r.ledgerCurrency),
		},
		{
			id: "action",
			header: "",
			type: "custom",
			width: 120,
			align: "end",
			render: (r) => (
				<Button
					label="Resolve"
					severity="neutral"
					variant="outlined"
					size="sm"
					onClick={() => openResolve(r)}
				/>
			),
		},
	];
}

/**
 * Stripe: the latest external reconciliation per balance currency (what Stripe holds against what the
 * ledger says it should), every open line, the connected accounts it checked and the last 30 runs. An
 * operator resolves a line with a note; nothing here moves money. One resolve dialog at a time,
 * replaced in place.
 */
function StripeSection({ data }: { data: StripeReconciliationRead }): JSX.Element {
	const items = useSignal(data.items);
	const open = useSignal(false);
	const target = useSignal<StripeReconciliationItem | null>(null);
	const notice = useSignal<string | null>(null);
	const latest = data.latest;
	const connected = data.snapshots.filter((s) => s.account !== null);
	const openResolve = (item: StripeReconciliationItem) => {
		notice.value = null;
		target.value = item;
		open.value = true;
	};
	const status = latest ? reconciliationStatus(latest.status) : null;
	return (
		<>
			{latest && status
				? (
					<div class="ledger-stripe__head">
						<Tag value={status.label} severity={status.tone} variant="subtle" rounded />
						<MetaLine
							items={[
								{ text: `${latest.livemode ? "Live" : "Test"} mode` },
								{
									text: `to ${
										new Date(latest.windowEnd).toLocaleString("en-GB", { timeZone: "UTC" })
									} UTC`,
									tabular: true,
								},
								{ text: plural(latest.activityCount, "line", "lines") + " listed", tabular: true },
								{
									text: `${plural(latest.matchedCount, "line", "lines")} matched to the ledger`,
									tabular: true,
								},
								{ text: `${plural(data.openCount, "line", "lines")} open`, tabular: true },
							]}
						/>
					</div>
				)
				: <p class="ledger-section__empty">No reconciliation has run yet.</p>}
			{notice.value
				? (
					<Message
						severity="success"
						variant="subtle"
						size="sm"
						closable
						onClose={() => (notice.value = null)}
					>
						{notice.value}
					</Message>
				)
				: null}
			{latest && latest.identities.length > 0
				? (
					<>
						<DataTable
							rows={latest.identities}
							rowKey={(r) => r.currency}
							columns={IDENTITY_COLUMNS}
							aria-label="What Stripe holds against what the ledger says, per balance currency"
							virtualize={false}
							columnChooser={false}
							reorderable={false}
						/>
						<ul class="ledger-terms" aria-label="Each balance currency's terms">
							{latest.identities.map((c) => (
								<li key={c.currency} class="ledger-terms__currency">
									<p class="ledger-terms__name">{c.currency}</p>
									<div class="ledger-terms__row">
										<span class="ledger-terms__label">Terms</span>
										<MetaLine
											as="span"
											items={[
												{
													text: `Stripe holds ${c.stripeNowMinor}`,
													node: (
														<span>
															Stripe holds <Money minor={c.stripeNowMinor} currency={c.currency} />
														</span>
													),
												},
												{
													text: `expected ${c.expectedMinor}`,
													node: (
														<span>
															expected{" "}
															<Money minor={c.expectedMinor} currency={c.currency} signed />
														</span>
													),
												},
												{
													text: `ledger cash ${c.ledgerMinor}`,
													node: (
														<span>
															ledger cash <Money minor={c.ledgerMinor} currency={c.currency} />
														</span>
													),
												},
												{
													text: `Stripe fees ${c.feesMinor}`,
													node: (
														<span>
															Stripe fees <Money minor={c.feesMinor} currency={c.currency} signed />
														</span>
													),
												},
												{
													text: `own payouts ${c.ownPayoutsMinor}`,
													node: (
														<span>
															own payouts{" "}
															<Money minor={c.ownPayoutsMinor} currency={c.currency} signed />
														</span>
													),
												},
												{
													text: `adjustments ${c.adjustmentsMinor}`,
													node: (
														<span>
															adjustments{" "}
															<Money minor={c.adjustmentsMinor} currency={c.currency} signed />
														</span>
													),
												},
												...c.rates.map((r) => ({
													text: `${r.from} settled at ${r.rate}`,
													tabular: true,
												})),
												...c.unconverted.map((u) => ({
													text: `${u.currency} ${u.minor} at no rate yet`,
													node: (
														<span>
															<Money minor={u.minor} currency={u.currency} /> at no rate yet
														</span>
													),
												})),
											]}
										/>
									</div>
								</li>
							))}
						</ul>
					</>
				)
				: null}
			<h3 class="ledger-section__subhead">Open lines</h3>
			{items.value.length === 0
				? <p class="ledger-section__empty">Every line of every run is accounted for or resolved.</p>
				: (
					<DataTable
						rows={items.value}
						rowKey={(r) => r.id}
						columns={itemColumns(openResolve)}
						aria-label="Reconciliation lines no ledger fact explains, newest first"
						virtualize={false}
						columnChooser={false}
						reorderable={false}
					/>
				)}
			{connected.length > 0
				? (
					<>
						<h3 class="ledger-section__subhead">Connected accounts checked</h3>
						<DataTable
							rows={connected}
							rowKey={(r) => `${r.account}:${r.currency}`}
							columns={CONNECTED_COLUMNS}
							aria-label="Connected accounts with money waiting, as Stripe holds it"
							virtualize={false}
							columnChooser={false}
							reorderable={false}
						/>
					</>
				)
				: null}
			{data.runs.length > 0
				? (
					<>
						<h3 class="ledger-section__subhead">The last 30 runs</h3>
						<DataTable
							rows={data.runs}
							rowKey={(r) => r.id}
							columns={RUN_COLUMNS}
							aria-label="Reconciliation runs, newest first"
							virtualize={false}
							columnChooser={false}
							reorderable={false}
						/>
					</>
				)
				: null}
			<ResolveItemDialog
				open={open}
				item={target.value}
				onResolved={(resolved, message) => {
					open.value = false;
					items.value = items.value.filter((i) => i.id !== resolved.id);
					notice.value = message;
				}}
			/>
		</>
	);
}
// #endregion

// #region Sections
function ConservationSection({ data }: { data: LedgerConservation }): JSX.Element {
	const bad = data.currencies.filter((c) => c.imbalanceMinor !== 0).length;
	return (
		<>
			<MetaLine
				items={[
					{ text: plural(data.currencies.length, "currency", "currencies"), tabular: true },
					bad === 0 ? "every one balanced" : { text: `${bad} out of balance`, tabular: true },
					{
						text: `${
							plural(imbalancedNights(data), "imbalanced check", "imbalanced checks")
						} in 30 nights`,
						tabular: true,
					},
				]}
			/>
			{data.currencies.length === 0
				? <p class="ledger-section__empty">No money has moved yet, in any currency.</p>
				: (
					<DataTable
						rows={data.currencies}
						rowKey={(r) => r.currency}
						columns={CURRENCY_COLUMNS}
						aria-label="The conservation identity per currency"
						virtualize={false}
						columnChooser={false}
						reorderable={false}
					/>
				)}
			{data.currencies.length > 0
				? (
					<ul class="ledger-terms" aria-label="Each currency's terms">
						{data.currencies.map((c) => (
							<li key={c.currency} class="ledger-terms__currency">
								<p class="ledger-terms__name">{c.currency}</p>
								{conservationGroups(c).map((g) => (
									<div key={g.label} class="ledger-terms__row">
										<span class="ledger-terms__label">{g.label}</span>
										<MetaLine
											as="span"
											items={[
												{
													text: String(g.totalMinor),
													node: <Money minor={g.totalMinor} currency={c.currency} />,
												},
												...g.terms.map((t) => ({
													text: `${t.label} ${t.minor}`,
													node: (
														<span>
															{t.label} <Money minor={t.minor} currency={c.currency} />
														</span>
													),
												})),
											]}
										/>
									</div>
								))}
							</li>
						))}
					</ul>
				)
				: null}
			<h3 class="ledger-section__subhead">The last 30 nights</h3>
			{data.nights.length === 0
				? <p class="ledger-section__empty">No nightly check has run in the last 30 days.</p>
				: (
					<DataTable
						rows={data.nights}
						rowKey={(r) => `${r.runId}:${r.currency}`}
						columns={NIGHT_COLUMNS}
						aria-label="Nightly conservation checks, newest first"
						virtualize={false}
						columnChooser={false}
						reorderable={false}
					/>
				)}
		</>
	);
}

function DriftSection({ data }: { data: LedgerDrift }): JSX.Element {
	return (
		<>
			<MetaLine
				items={[
					{
						text: `${plural(data.wallets.length, "wallet", "wallets")} out of step`,
						tabular: true,
					},
					{
						text: `${
							plural(data.conversions.length, "conversion", "conversions")
						} that don't add up`,
						tabular: true,
					},
					{
						text: `${plural(data.logged30d, "drift row", "drift rows")} logged in 30 days`,
						tabular: true,
					},
					data.lastLoggedAt
						? {
							text: `last logged ${new Date(data.lastLoggedAt).toLocaleString("en-GB")}`,
							tabular: true,
						}
						: null,
				]}
			/>
			{data.wallets.length === 0 && data.conversions.length === 0
				? (
					<p class="ledger-section__empty">
						Every wallet agrees with its ledger, and every conversion adds up.
					</p>
				)
				: null}
			{data.wallets.length > 0
				? (
					<DataTable
						rows={data.wallets}
						rowKey={(r) => r.walletId}
						columns={WALLET_DRIFT_COLUMNS}
						aria-label="Wallets out of step with their ledger"
						virtualize={false}
						columnChooser={false}
						reorderable={false}
					/>
				)
				: null}
			{data.conversions.length > 0
				? (
					<DataTable
						rows={data.conversions}
						rowKey={(r) => `${r.conversionId ?? ""}:${r.escrowId ?? ""}:${r.problem}`}
						columns={CONVERSION_DRIFT_COLUMNS}
						aria-label="Conversions whose ledger legs do not add up"
						virtualize={false}
						columnChooser={false}
						reorderable={false}
					/>
				)
				: null}
		</>
	);
}

/**
 * Journal (MR8b, Decision #463): the shadow journal tied to the books per currency, its trial balance,
 * the wallets whose subledger drifts now, and the last 30 nightly checks. Read-only.
 */
function JournalSection({ data }: { data: LedgerJournal }): JSX.Element {
	const currencies = journalCurrencies(data);
	const untied = untiedCurrencies(data);
	const badNights = data.nights.filter((n) => !n.tied).length;
	return (
		<>
			<MetaLine
				items={[
					{ text: plural(currencies.length, "currency", "currencies"), tabular: true },
					untied === 0
						? "every one tied to the books"
						: { text: `${untied} with a gap`, tabular: true },
					{
						text: `${plural(data.drift.length, "wallet", "wallets")} drifting from their subledger`,
						tabular: true,
					},
					{
						text: `${plural(badNights, "untied check", "untied checks")} in 30 nights`,
						tabular: true,
					},
				]}
			/>
			{currencies.length === 0
				? <p class="ledger-section__empty">Nothing has been posted to the journal yet.</p>
				: (
					<>
						<DataTable
							rows={data.ties}
							rowKey={(r) => `${r.currency}:${r.tie}`}
							columns={TIE_COLUMNS}
							aria-label="The journal tied to the books, per currency"
							virtualize={false}
							columnChooser={false}
							reorderable={false}
						/>
						<h3 class="ledger-section__subhead">Trial balance</h3>
						{currencies.map((currency) => (
							<DataTable
								key={currency}
								rows={data.trialBalance.filter((r) => r.currency === currency)}
								rowKey={(r) => `${r.currency}:${r.code}`}
								columns={TRIAL_BALANCE_COLUMNS}
								aria-label={`Trial balance in ${currency}`}
								virtualize={false}
								columnChooser={false}
								reorderable={false}
							/>
						))}
					</>
				)}
			{data.drift.length > 0
				? (
					<DataTable
						rows={data.drift}
						rowKey={(r) => r.walletId}
						columns={SUBLEDGER_DRIFT_COLUMNS}
						aria-label="Wallets drifting from their journal subledger"
						virtualize={false}
						columnChooser={false}
						reorderable={false}
					/>
				)
				: null}
			<h3 class="ledger-section__subhead">The last 30 nights</h3>
			{data.nights.length === 0
				? <p class="ledger-section__empty">No nightly journal check has run in the last 30 days.</p>
				: (
					<DataTable
						rows={data.nights}
						rowKey={(r) => `${r.runId}:${r.currency}`}
						columns={JOURNAL_NIGHT_COLUMNS}
						aria-label="Nightly journal checks, newest first"
						virtualize={false}
						columnChooser={false}
						reorderable={false}
					/>
				)}
		</>
	);
}

/**
 * Conversions (DB18 step 4, Decision #586): what accounts converted between their own wallets, net per
 * currency, which the treasury rebalances the platform's Stripe balances by. Read-only.
 */
function ConversionsSection({ data }: { data: LedgerConversions }): JSX.Element {
	const legs = data.currencies.reduce((sum, c) => sum + c.legs, 0);
	return (
		<>
			<MetaLine
				items={[
					{ text: plural(data.currencies.length, "currency", "currencies"), tabular: true },
					{ text: plural(legs, "conversion leg", "conversion legs"), tabular: true },
				]}
			/>
			{data.currencies.length === 0
				? (
					<p class="ledger-section__empty">
						No account has converted between its own wallets yet.
					</p>
				)
				: (
					<DataTable
						rows={data.currencies}
						rowKey={(r) => r.currency}
						columns={CONVERSION_NET_COLUMNS}
						aria-label="Own-wallet conversions, net per currency"
						virtualize={false}
						columnChooser={false}
						reorderable={false}
					/>
				)}
		</>
	);
}

function EscrowAgeSection({ data }: { data: EscrowAge }): JSX.Element {
	if (data.rows.length === 0) {
		return <p class="ledger-section__empty">No money is held right now.</p>;
	}
	return (
		<DataTable
			rows={data.rows}
			rowKey={(r) => `${r.currency}:${r.kind}`}
			columns={ESCROW_AGE_COLUMNS}
			aria-label="How long held money has sat in the platform balance"
			virtualize={false}
			columnChooser={false}
			reorderable={false}
		/>
	);
}

function AlertsSection({ data }: { data: AlertsRead }): JSX.Element {
	const silent = data.silence.map((s) => ({
		text: s.lastRowAt
			? `${s.scope} last wrote ${new Date(s.lastRowAt).toLocaleString("en-GB")}`
			: `${s.scope} has not written yet`,
		tabular: true,
	}));
	return (
		<>
			<MetaLine
				items={[
					{
						text: plural(data.pending, "alert waiting to send", "alerts waiting to send"),
						tabular: true,
					},
					{
						text: plural(data.rules.filter((r) => r.enabled).length, "rule", "rules"),
						tabular: true,
					},
				]}
			/>
			{silent.length > 0 ? <MetaLine items={silent} /> : null}
			{data.deliveries.length === 0
				? <p class="ledger-section__empty">No alert has been raised.</p>
				: (
					<DataTable
						rows={data.deliveries}
						rowKey={(r) => r.id}
						columns={ALERT_COLUMNS}
						aria-label="The newest alerts and whether they were sent"
						virtualize={false}
						columnChooser={false}
						reorderable={false}
					/>
				)}
		</>
	);
}

function AmlSignalsSection({ data }: { data: AmlSignalsRead }): JSX.Element {
	return (
		<>
			<MetaLine
				items={[
					{ text: plural(data.counts.round_trip, "round trip", "round trips"), tabular: true },
					{ text: plural(data.counts.rapid_churn, "rapid churn", "rapid churns"), tabular: true },
					{
						text: plural(data.counts.safety_hold, "held withdrawal", "held withdrawals"),
						tabular: true,
					},
					{
						text: data.holdEnabled
							? "Safety Hold on"
							: "Safety Hold off: signals are recorded, no withdrawal is held",
					},
				]}
			/>
			{data.signals.length === 0
				? <p class="ledger-section__empty">No signal has been recorded.</p>
				: (
					<DataTable
						rows={data.signals}
						rowKey={(r) => r.id}
						columns={AML_COLUMNS}
						aria-label="The newest AML monitoring signals and their facts"
						virtualize={false}
						columnChooser={false}
						reorderable={false}
					/>
				)}
		</>
	);
}

function SectionBody({ section }: { section: LedgerSectionResult }): JSX.Element {
	if (!section.ok) {
		return <Message severity="danger" variant="subtle" size="sm">{section.message}</Message>;
	}
	switch (section.id) {
		case "conservation":
			return <ConservationSection data={section.data} />;
		case "drift":
			return <DriftSection data={section.data} />;
		case "escrow_age":
			return <EscrowAgeSection data={section.data} />;
		case "alerts":
			return <AlertsSection data={section.data} />;
		case "aml_signals":
			return <AmlSignalsSection data={section.data} />;
		case "unledgered_payments":
			return <UnledgeredPaymentsSection data={section.data} />;
		case "stripe":
			return <StripeSection data={section.data} />;
		case "journal":
			return <JournalSection data={section.data} />;
		case "conversions":
			return <ConversionsSection data={section.data} />;
	}
}
// #endregion

/**
 * LedgerHealth — `/admin/ledger`, the operator's read-only view of the ledger (FBP DB16; Decision
 * #337, ruling M2 (A)): Conservation (the identity per currency and its last 30 nightly checks),
 * Wallet drift (what disagrees with its ledger now), Escrow age (MR7, Decision #473), Alerts (MR4,
 * Decision #461: what was raised, and whether it was sent) and AML signals (LG7, Decision #529: what
 * the money doors recorded, with no action to take) and Unledgered payments (MR3, Decision #464: each
 * refundable to card, the one money act on the page) and Stripe (MR5, Decision #460: the platform's
 * Stripe balance against the ledger, each open line resolved with a note, which moves no money) and
 * Journal (MR8b, Decision #463: the shadow journal's trial balance and its ties to the books) and
 * Conversions (DB18 step 4, Decision #586: own-wallet conversions, net per currency). A list of
 * sections, each filled by one `LedgerHealthService` read in the controller; a section whose read
 * failed says so in place and the rest still render. Every figure is exact in its own currency
 * (`MoneyView exact`) and `tabular-nums`; kinds and terms are inline meta text, statuses one Tag. Its
 * only money control is the Unledgered payments section's refund dialog.
 */
export default function LedgerHealth(props: LedgerHealthProps): JSX.Element {
	const asOf = props.sections.map((s) => (s.ok ? s.data.asOf : null)).find((at) => at !== null);
	return (
		<div class="ledger">
			<header class="ledger__head">
				<h1 class="ledger__title">Ledger</h1>
				<p class="ledger__lede">
					Whether the books add up. Every figure is read straight from the ledger in its own
					currency, never converted; the one thing this page can do is send a payment back to its
					card.
				</p>
				{asOf
					? (
						<MetaLine
							items={[{ text: `As of ${new Date(asOf).toLocaleString("en-GB")}`, tabular: true }]}
						/>
					)
					: null}
			</header>
			{props.sections.map((section) => {
				const copy = LEDGER_SECTION_COPY[section.id];
				return (
					<section key={section.id} class="ledger-section" aria-labelledby={`ledger-${section.id}`}>
						<h2 class="ledger-section__title" id={`ledger-${section.id}`}>{copy.title}</h2>
						<p class="ledger-section__lede">{copy.lede}</p>
						<SectionBody section={section} />
					</section>
				);
			})}
		</div>
	);
}
