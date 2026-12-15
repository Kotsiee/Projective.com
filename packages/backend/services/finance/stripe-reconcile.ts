import type {
	StripeReconciliationIdentity,
	StripeReconciliationItemKind,
	StripeReconciliationLedgerTable,
} from "@projective/types/finance";
import type { BalanceAmount, BalanceTxnRead, StripeBalanceRead } from "./stripe-rails.ts";

/**
 * stripe-reconcile — the pure half of the external reconciliation (FBP MR5; Decision #460; audits/finance.md
 * L6). Given one window of the platform's balance transactions, what Stripe holds, and what the ledger
 * says (`finance.stripe_reconciliation_ledger`), it matches every line to a ledger fact by id, itemises
 * what it cannot account for, and checks two identities per balance currency:
 *
 * - **(a) Completeness.** The opening balance (the last run's, at its window's end) plus this window's net
 *   activity equals what Stripe holds at this window's end (the snapshot less the activity after it). It
 *   proves the activity list is whole.
 * - **(b) Expected.** That balance equals the ledger's expected cash (`finance.v_stripe_expected_balance`,
 *   DB16's terms) plus Stripe's fees, the platform's own bank payouts and its adjustments, each signed as
 *   the balance moved. A ledger currency that settled into another (a USD charge on a GBP platform) is
 *   carried at Stripe's own rates: exactly what each matched line settled as, and the rest at the latest
 *   rate seen.
 *
 * Every figure is integer minor units in its own currency, read from each balance transaction's own
 * `currency` and `amount`. Nothing here touches Stripe or the database; StripeReconciliationService
 * orders the reads and the record. Pinned by `stripe-reconcile.test.ts`.
 */

// #region Balance transaction types
/** How a balance transaction is accounted for. */
export type TxnTreatment =
	| "charge"
	| "refund"
	| "refund_failure"
	| "adjustment_or_dispute"
	| "transfer"
	| "transfer_return"
	| "transfer_reversal"
	| "fee"
	| "own_payout"
	| "platform"
	| "unclassified";

/**
 * Every balance transaction `type` the pinned API documents (`stripe docs api balance_transaction`,
 * API 2026-08-26), and how this platform accounts for it. Money in by card is a `charge` (`payment` for
 * a non-card method); a refund (`refund`, `payment_refund`) and its failure; a dispute is an
 * `adjustment` whose reporting category is `dispute` / `dispute_reversal`; a transfer to a connected
 * account and its return or reversal (Separate Charges & Transfers). Stripe's fees, the platform's own
 * bank payouts and the platform-only movements (reserves, top-ups of its own balance, collections for a
 * connected account's negative balance) have no ledger counterpart by design. Every other type is one
 * Projective never expects (Issuing, Capital, Climate, Treasury, application fees: Separate Charges &
 * Transfers takes none) and is itemised `unclassified`, never skipped; so is a type not in this list.
 */
export const BALANCE_TRANSACTION_TREATMENT: Readonly<Record<string, TxnTreatment>> = {
	adjustment: "adjustment_or_dispute",
	advance: "unclassified",
	advance_funding: "unclassified",
	anticipation_repayment: "unclassified",
	application_fee: "unclassified",
	application_fee_refund: "unclassified",
	charge: "charge",
	climate_order_purchase: "unclassified",
	climate_order_refund: "unclassified",
	connect_collection_transfer: "platform",
	contribution: "unclassified",
	fee_credit_funding: "platform",
	inbound_transfer: "unclassified",
	inbound_transfer_reversal: "unclassified",
	issuing_authorization_hold: "unclassified",
	issuing_authorization_release: "unclassified",
	issuing_dispute: "unclassified",
	issuing_dispute_provisional_credit: "unclassified",
	issuing_dispute_provisional_credit_reversal: "unclassified",
	issuing_transaction: "unclassified",
	obligation_outbound: "unclassified",
	obligation_reversal_inbound: "unclassified",
	payment: "charge",
	payment_failure_refund: "unclassified",
	payment_network_reserve_hold: "platform",
	payment_network_reserve_release: "platform",
	payment_refund: "refund",
	payment_reversal: "unclassified",
	payment_unreconciled: "unclassified",
	payout: "own_payout",
	payout_cancel: "own_payout",
	payout_failure: "own_payout",
	payout_minimum_balance_hold: "platform",
	payout_minimum_balance_release: "platform",
	refund: "refund",
	refund_failure: "refund_failure",
	reserve_hold: "platform",
	reserve_release: "platform",
	reserve_transaction: "platform",
	reserved_funds: "platform",
	stripe_balance_payment_debit: "platform",
	stripe_balance_payment_debit_reversal: "platform",
	stripe_fee: "fee",
	stripe_fx_fee: "fee",
	tax_fee: "fee",
	tax_fund: "unclassified",
	topup: "platform",
	topup_reversal: "platform",
	transfer: "transfer",
	transfer_cancel: "transfer_return",
	transfer_failure: "transfer_return",
	transfer_refund: "transfer_reversal",
};

/** A type's treatment; anything undocumented is `unclassified`. */
export function treatmentOf(type: string): TxnTreatment {
	return BALANCE_TRANSACTION_TREATMENT[type] ?? "unclassified";
}
// #endregion

// #region The ledger's side (finance.stripe_reconciliation_ledger, mapped)
/** A card payment the activity named, by its PaymentIntent. */
export interface LedgerPayment {
	id: string;
	providerRef: string;
	status: string;
	currency: string;
	amountMinor: number;
	receivedMinor: number | null;
	/** Whether the ledger credited it (a settled payment's transaction). */
	credited: boolean;
	refundedMinor: number;
	/** What Stripe refunded of a payment the ledger never credited (MR3, #589). */
	refundedUnledgeredMinor: number;
}

/**
 * A plan's paid subscription invoice the activity named, by the PaymentIntent that paid it
 * (`finance.subscription_invoices`, SBP S4): the platform's own revenue, journaled when recorded.
 */
export interface LedgerSubscriptionPayment {
	id: string;
	providerRef: string;
	invoiceRef: string;
	currency: string;
	amountMinor: number;
}

/** A card refund the activity named, by its `re_…` (`finance.card_refunds`, MR3). */
export interface LedgerRefund {
	id: string;
	providerRef: string;
	paymentId: string;
	paymentIntent: string | null;
	amountMinor: number;
	currency: string;
	status: string;
	reversed: boolean;
	paymentCredited: boolean;
}

/** A chargeback the activity named, by its `du_…`. */
export interface LedgerDispute {
	id: string;
	providerRef: string;
	amountMinor: number;
	currency: string;
	status: string;
	withdrawn: boolean;
	reinstated: boolean;
}

/** A payout the activity named, by its transfer `tr_…`. */
export interface LedgerPayout {
	id: string;
	providerRef: string;
	amountMinor: number;
	currency: string;
	status: string;
	reversedMinor: number;
	destinationAccount: string | null;
}

/** One of the ledger's own Stripe facts inside the window, signed as the platform balance moves. */
export interface LedgerWindowFact {
	table: StripeReconciliationLedgerTable;
	id: string;
	ref: string;
	amountMinor: number;
	currency: string;
	at: string;
}

/** One ledger currency of `finance.v_stripe_expected_balance`. */
export interface ExpectedBalance {
	currency: string;
	expectedMinor: number;
	heldMinor: number;
}

/** What the ledger says sits in one connected account, in one currency (Decision #337, ruling M9). */
export interface ConnectedExpectation {
	account: string;
	currency: string;
	expectedMinor: number;
	payouts: number;
}

/** Everything the ledger door answers for one window. */
export interface LedgerView {
	payments: LedgerPayment[];
	/** A plan's paid invoices (SBP S4), matched to their charges by PaymentIntent. */
	subscriptionPayments: LedgerSubscriptionPayment[];
	refunds: LedgerRefund[];
	disputes: LedgerDispute[];
	payouts: LedgerPayout[];
	windowFacts: LedgerWindowFact[];
	expected: ExpectedBalance[];
	connected: ConnectedExpectation[];
}
// #endregion

// #region Items and lines
/** One line a run could not account for, as the record door takes it (snake_case is the door's). */
export interface ReconciliationItem {
	kind: StripeReconciliationItemKind;
	detail: string;
	stripeObjectId: string | null;
	balanceTransactionId: string | null;
	stripeType: string | null;
	ledgerTable: StripeReconciliationLedgerTable | null;
	ledgerId: string | null;
	stripeAmountMinor: number | null;
	stripeCurrency: string | null;
	ledgerAmountMinor: number | null;
	ledgerCurrency: string | null;
	exchangeRate: number | null;
}

type Bucket = "ledger" | "fee" | "own_payout" | "platform" | "unclassified" | "excluded";

/** One balance transaction, classified. */
export interface ClassifiedLine {
	txn: BalanceTxnRead;
	bucket: Bucket;
	/** The ledger fact it matched, when it matched one. */
	matched: boolean;
	/** What the ledger says this line moved, in the ledger's currency, signed as the balance moved. */
	ledgerCurrency: string | null;
	ledgerMinor: number | null;
	/** True when the ledger fact agrees with Stripe's source in amount and currency. */
	clean: boolean;
}

function item(
	kind: StripeReconciliationItemKind,
	detail: string,
	txn: BalanceTxnRead | null,
	ledger: {
		table: StripeReconciliationLedgerTable;
		id: string;
		minor: number | null;
		currency: string | null;
	} | null,
	stripe: { objectId: string | null; minor: number | null; currency: string | null } | null,
): ReconciliationItem {
	return {
		kind,
		detail,
		stripeObjectId: stripe?.objectId ?? txn?.source?.id ?? null,
		balanceTransactionId: txn?.id ?? null,
		stripeType: txn?.type ?? null,
		ledgerTable: ledger?.table ?? null,
		ledgerId: ledger?.id ?? null,
		stripeAmountMinor: stripe ? stripe.minor : txn ? txn.amountMinor : null,
		stripeCurrency: stripe ? stripe.currency : txn ? txn.currency : null,
		ledgerAmountMinor: ledger?.minor ?? null,
		ledgerCurrency: ledger?.minor === null || ledger?.minor === undefined ? null : ledger.currency,
		exchangeRate: txn?.exchangeRate ?? null,
	};
}

/** The ids of the Stripe objects a line names (its source, the source's PaymentIntent and transfer). */
function namedIds(txn: BalanceTxnRead): string[] {
	const s = txn.source;
	return s ? [s.id, s.paymentIntent, s.transfer, s.charge].filter((v): v is string => !!v) : [];
}

/**
 * The Stripe ids the ledger door must look up for a window's activity: PaymentIntents (a charge's, a
 * refund's, a dispute's), refunds, disputes and transfers (a reversal's parent included).
 */
export function refsOf(activity: readonly BalanceTxnRead[]): {
	payment_intents: string[];
	refunds: string[];
	disputes: string[];
	transfers: string[];
} {
	const pi = new Set<string>();
	const re = new Set<string>();
	const du = new Set<string>();
	const tr = new Set<string>();
	for (const t of activity) {
		const s = t.source;
		if (!s) continue;
		if (s.paymentIntent) pi.add(s.paymentIntent);
		if (s.object === "refund") re.add(s.id);
		if (s.object === "dispute") du.add(s.id);
		if (s.object === "transfer") tr.add(s.id);
		if (s.transfer) tr.add(s.transfer);
	}
	const sorted = (x: Set<string>) => [...x].sort();
	return {
		payment_intents: sorted(pi),
		refunds: sorted(re),
		disputes: sorted(du),
		transfers: sorted(tr),
	};
}
// #endregion

// #region Classification
/** A payment the ledger never credited whose whole arrival Stripe has refunded: outside the books, resolved. */
function resolvedOffLedger(p: LedgerPayment, arrivedMinor: number | null): boolean {
	const arrived = arrivedMinor ?? p.receivedMinor ?? p.amountMinor;
	return !p.credited && p.refundedUnledgeredMinor > 0 && p.refundedUnledgeredMinor >= arrived;
}

/**
 * Classify one window's activity against the ledger: each line's bucket, the ledger fact it matched and
 * whether the two agree, and every item. A line whose balance is not the payments balance (Issuing, a
 * prefunding or risk reserve) is itemised `unclassified` and kept out of the payments identities.
 */
export function classify(
	activity: readonly BalanceTxnRead[],
	ledger: LedgerView,
): { lines: ClassifiedLine[]; items: ReconciliationItem[] } {
	const payments = new Map(ledger.payments.map((p) => [p.providerRef, p]));
	const subscriptionPayments = new Map(
		ledger.subscriptionPayments.map((s) => [s.providerRef, s]),
	);
	const refunds = new Map(ledger.refunds.map((r) => [r.providerRef, r]));
	const disputes = new Map(ledger.disputes.map((d) => [d.providerRef, d]));
	const payouts = new Map(ledger.payouts.map((p) => [p.providerRef, p]));
	const lines: ClassifiedLine[] = [];
	const items: ReconciliationItem[] = [];
	const line = (
		txn: BalanceTxnRead,
		bucket: Bucket,
		match?: { currency: string; minor: number; clean: boolean },
	) =>
		lines.push({
			txn,
			bucket,
			matched: match !== undefined,
			ledgerCurrency: match?.currency ?? null,
			ledgerMinor: match?.minor ?? null,
			clean: match?.clean ?? false,
		});

	for (const txn of activity) {
		const src = txn.source;
		if (txn.balanceType !== null && txn.balanceType !== "payments") {
			items.push(item("unclassified", "other_balance", txn, null, null));
			line(txn, "excluded");
			continue;
		}
		const same = (currency: string, minor: number) =>
			src !== null && src.currency === currency && src.amountMinor === minor;
		switch (treatmentOf(txn.type)) {
			case "charge": {
				const p = src?.paymentIntent ? payments.get(src.paymentIntent) : undefined;
				const sub = !p && src?.paymentIntent
					? subscriptionPayments.get(src.paymentIntent)
					: undefined;
				if (sub) {
					// A plan's paid invoice (SBP S4): in the books as recorded, gross, like a card payment.
					const clean = same(sub.currency, sub.amountMinor);
					if (!clean) {
						items.push(item("amount_mismatch", "subscription_amount", txn, {
							table: "subscription_invoices",
							id: sub.id,
							minor: sub.amountMinor,
							currency: sub.currency,
						}, {
							objectId: src?.id ?? null,
							minor: src?.amountMinor ?? null,
							currency: src?.currency ?? null,
						}));
					}
					line(txn, "ledger", { currency: sub.currency, minor: sub.amountMinor, clean });
				} else if (!p) {
					items.push(item("stripe_only", "no_ledger_payment", txn, null, null));
					line(txn, "ledger");
				} else if (!p.credited) {
					if (resolvedOffLedger(p, src?.amountMinor ?? null)) {
						line(txn, "platform", { currency: p.currency, minor: 0, clean: false });
					} else {
						items.push(item("amount_mismatch", "payment_not_credited", txn, {
							table: "inbound_payments",
							id: p.id,
							minor: 0,
							currency: p.currency,
						}, null));
						line(txn, "ledger", { currency: p.currency, minor: 0, clean: false });
					}
				} else {
					const minor = p.receivedMinor ?? 0;
					const clean = same(p.currency, minor);
					if (!clean) {
						items.push(item("amount_mismatch", "payment_amount", txn, {
							table: "inbound_payments",
							id: p.id,
							minor,
							currency: p.currency,
						}, {
							objectId: src?.id ?? null,
							minor: src?.amountMinor ?? null,
							currency: src?.currency ?? null,
						}));
					}
					line(txn, "ledger", { currency: p.currency, minor, clean });
				}
				break;
			}
			case "refund":
			case "refund_failure": {
				const failure = txn.type === "refund_failure";
				const r = src ? refunds.get(src.id) : undefined;
				const pi = r?.paymentIntent ?? src?.paymentIntent ?? null;
				const p = pi ? payments.get(pi) : undefined;
				const sign = failure ? 1 : -1;
				const amount = src?.amountMinor ?? Math.abs(txn.amountMinor);
				if (p && !p.credited) {
					// A refund of money the ledger never credited: outside the books, like its charge.
					line(txn, resolvedOffLedger(p, null) ? "platform" : "ledger", {
						currency: p.currency,
						minor: 0,
						clean: false,
					});
				} else if (r && (!failure || r.status === "failed" || r.status === "canceled")) {
					const clean = same(r.currency, r.amountMinor);
					if (!clean) {
						items.push(item("amount_mismatch", "refund_amount", txn, {
							table: "card_refunds",
							id: r.id,
							minor: sign * r.amountMinor,
							currency: r.currency,
						}, {
							objectId: src?.id ?? null,
							minor: src ? sign * (src.amountMinor ?? 0) : null,
							currency: src?.currency ?? null,
						}));
					}
					line(txn, "ledger", { currency: r.currency, minor: sign * r.amountMinor, clean });
				} else if (!failure && !r && p && p.refundedMinor >= amount) {
					// A refund the ledger recorded on the payment (charge.refunded) before card_refunds kept a row.
					line(txn, "ledger", {
						currency: p.currency,
						minor: -amount,
						clean: src?.currency === p.currency,
					});
				} else {
					items.push(
						item(
							"stripe_only",
							failure ? "refund_failure_unrecorded" : "no_ledger_refund",
							txn,
							r ? { table: "card_refunds", id: r.id, minor: null, currency: null } : null,
							null,
						),
					);
					line(txn, "ledger");
				}
				break;
			}
			case "adjustment_or_dispute": {
				const isDispute = src?.object === "dispute" || txn.reportingCategory === "dispute" ||
					txn.reportingCategory === "dispute_reversal";
				if (!isDispute) {
					line(txn, "platform");
					break;
				}
				const d = src ? disputes.get(src.id) : undefined;
				if (!d) {
					items.push(item("stripe_only", "no_ledger_dispute", txn, null, null));
					line(txn, "ledger");
					break;
				}
				const sign = txn.amountMinor < 0 ? -1 : 1;
				const clean = same(d.currency, d.amountMinor);
				if (!clean) {
					items.push(item("amount_mismatch", "dispute_amount", txn, {
						table: "chargebacks",
						id: d.id,
						minor: sign * d.amountMinor,
						currency: d.currency,
					}, {
						objectId: src?.id ?? null,
						minor: src ? sign * (src.amountMinor ?? 0) : null,
						currency: src?.currency ?? null,
					}));
				}
				line(txn, "ledger", { currency: d.currency, minor: sign * d.amountMinor, clean });
				break;
			}
			case "transfer":
			case "transfer_return": {
				const back = treatmentOf(txn.type) === "transfer_return";
				const p = src ? payouts.get(src.id) : undefined;
				if (!p) {
					items.push(item("stripe_only", "no_ledger_payout", txn, null, null));
					line(txn, "ledger");
					break;
				}
				const sign = back ? 1 : -1;
				let clean = same(p.currency, p.amountMinor);
				if (back && p.status !== "failed" && p.status !== "cancelled") {
					clean = false;
					items.push(item("amount_mismatch", "transfer_returned", txn, {
						table: "payouts",
						id: p.id,
						minor: 0,
						currency: p.currency,
					}, null));
				} else if (!clean) {
					items.push(item("amount_mismatch", "payout_amount", txn, {
						table: "payouts",
						id: p.id,
						minor: sign * p.amountMinor,
						currency: p.currency,
					}, {
						objectId: src?.id ?? null,
						minor: src ? sign * (src.amountMinor ?? 0) : null,
						currency: src?.currency ?? null,
					}));
				}
				line(txn, "ledger", { currency: p.currency, minor: sign * p.amountMinor, clean });
				break;
			}
			case "transfer_reversal": {
				const p = src?.transfer ? payouts.get(src.transfer) : undefined;
				const amount = src?.amountMinor ?? txn.amountMinor;
				if (!p) {
					items.push(item("stripe_only", "no_ledger_payout", txn, null, {
						objectId: src?.transfer ?? src?.id ?? null,
						minor: txn.amountMinor,
						currency: txn.currency,
					}));
					line(txn, "ledger");
					break;
				}
				const clean = src?.currency === p.currency && p.reversedMinor >= amount;
				if (!clean) {
					items.push(item("amount_mismatch", "reversal_unrecorded", txn, {
						table: "payouts",
						id: p.id,
						minor: p.reversedMinor,
						currency: p.currency,
					}, null));
				}
				line(txn, "ledger", { currency: p.currency, minor: amount, clean });
				break;
			}
			case "fee":
				line(txn, "fee");
				break;
			case "own_payout":
				line(txn, "own_payout");
				break;
			case "platform":
				line(txn, "platform");
				break;
			case "unclassified":
				items.push(item("unclassified", "unexpected_type", txn, null, null));
				line(txn, "unclassified");
				break;
		}
	}
	return { lines, items };
}

/** The ledger's facts in the window that no listed line named: each needs a counterpart lookup at Stripe. */
export function unseenFacts(
	facts: readonly LedgerWindowFact[],
	activity: readonly BalanceTxnRead[],
): LedgerWindowFact[] {
	const seen = new Set(activity.flatMap(namedIds));
	return facts.filter((f) => !seen.has(f.ref));
}

/** A ledger fact Stripe has no balance transaction for: `ledger_only`. */
export function ledgerOnlyItem(fact: LedgerWindowFact): ReconciliationItem {
	return item(
		"ledger_only",
		`no_stripe_${
			fact.table === "inbound_payments"
				? "payment"
				: fact.table === "card_refunds"
				? "refund"
				: fact.table === "chargebacks"
				? "dispute"
				: "transfer"
		}`,
		null,
		{
			table: fact.table,
			id: fact.id,
			minor: fact.amountMinor,
			currency: fact.currency,
		},
		{ objectId: fact.ref, minor: null, currency: null },
	);
}

/**
 * A connected account whose Stripe balance (available + pending + its bank payouts in flight) differs
 * from what the ledger says sits there: `amount_mismatch`, detail `connected_account`.
 */
export function connectedItem(
	expected: ConnectedExpectation,
	stripeMinor: number,
): ReconciliationItem | null {
	if (stripeMinor === expected.expectedMinor) return null;
	return {
		kind: "amount_mismatch",
		detail: "connected_account",
		stripeObjectId: expected.account,
		balanceTransactionId: null,
		stripeType: null,
		ledgerTable: null,
		ledgerId: null,
		stripeAmountMinor: stripeMinor,
		stripeCurrency: expected.currency,
		ledgerAmountMinor: expected.expectedMinor,
		ledgerCurrency: expected.currency,
		exchangeRate: null,
	};
}
// #endregion

// #region Identities
/** One balance currency's cumulative figures, carried from run to run. */
export interface CurrencyPosition {
	/** What Stripe held at the end of the last window. */
	stripeEndMinor: number;
	/** Stripe's fees, the platform's own bank payouts and its platform-only movements, signed. */
	feesMinor: number;
	ownPayoutsMinor: number;
	adjustmentsMinor: number;
	/** Unclassified lines and lines no ledger fact explains: never part of the expected side. */
	unclassifiedMinor: number;
	ledgerNetMinor: number;
}

/** How much of one ledger currency's money settled into one balance currency, on clean lines. */
export interface SettlementPair {
	ledgerMinor: number;
	stripeMinor: number;
	rate: number | null;
	lastAt: number;
}

/** Everything the next run starts from. */
export interface Positions {
	currencies: Record<string, CurrencyPosition>;
	settlement: Record<string, Record<string, SettlementPair>>;
}

const ZERO: CurrencyPosition = {
	stripeEndMinor: 0,
	feesMinor: 0,
	ownPayoutsMinor: 0,
	adjustmentsMinor: 0,
	unclassifiedMinor: 0,
	ledgerNetMinor: 0,
};

function sumBy(rows: readonly BalanceAmount[]): Map<string, number> {
	const m = new Map<string, number>();
	for (const r of rows) m.set(r.currency, (m.get(r.currency) ?? 0) + r.minor);
	return m;
}

/** Copy positions (the caller's stay untouched). */
function clone(p: Positions | null): Positions {
	return p ? JSON.parse(JSON.stringify(p)) as Positions : { currencies: {}, settlement: {} };
}

/** Add classified lines' buckets and clean settlements to `positions`, in place. */
function apply(positions: Positions, lines: readonly ClassifiedLine[]): void {
	for (const l of lines) {
		if (l.bucket === "excluded") continue;
		const c = l.txn.currency;
		const p = (positions.currencies[c] ??= { ...ZERO });
		p.feesMinor -= l.txn.feeMinor;
		switch (l.bucket) {
			case "fee":
				p.feesMinor += l.txn.amountMinor;
				break;
			case "own_payout":
				p.ownPayoutsMinor += l.txn.amountMinor;
				break;
			case "platform":
				p.adjustmentsMinor += l.txn.amountMinor;
				break;
			case "unclassified":
				p.unclassifiedMinor += l.txn.amountMinor;
				break;
			case "ledger":
				p.ledgerNetMinor += l.txn.amountMinor;
				if (l.clean && l.ledgerCurrency !== null && l.ledgerMinor !== null) {
					const pairs = (positions.settlement[l.ledgerCurrency] ??= {});
					const pair = (pairs[c] ??= { ledgerMinor: 0, stripeMinor: 0, rate: null, lastAt: 0 });
					pair.ledgerMinor += l.ledgerMinor;
					pair.stripeMinor += l.txn.amountMinor;
					if (l.txn.created >= pair.lastAt) {
						pair.lastAt = l.txn.created;
						if (l.txn.exchangeRate !== null) pair.rate = l.txn.exchangeRate;
					}
				}
				break;
		}
	}
}

/**
 * Both identities for every balance currency, and the positions the next run starts from.
 * `defaultCurrency` is where a ledger currency settles before any line shows where (GBP: the platform
 * is GB, #423 (B)).
 */
export function computeIdentities(input: {
	previous: Positions | null;
	snapshot: StripeBalanceRead;
	/** The activity after the window's end, classified: in the balance now, itemised next run. */
	tail: readonly ClassifiedLine[];
	lines: readonly ClassifiedLine[];
	expected: readonly ExpectedBalance[];
	defaultCurrency: string;
}): { identities: StripeReconciliationIdentity[]; positions: Positions } {
	const positions = clone(input.previous);
	const opening = new Map(
		Object.entries(positions.currencies).map(([c, p]) => [c, p.stripeEndMinor]),
	);
	const held = sumBy([...input.snapshot.available, ...input.snapshot.pending]);
	const tail = new Map<string, number>();
	for (const t of input.tail) {
		if (t.bucket === "excluded") continue;
		tail.set(t.txn.currency, (tail.get(t.txn.currency) ?? 0) + t.txn.netMinor);
	}
	const windowNet = new Map<string, number>();
	for (const l of input.lines) {
		if (l.bucket !== "excluded") {
			windowNet.set(l.txn.currency, (windowNet.get(l.txn.currency) ?? 0) + l.txn.netMinor);
		}
	}
	apply(positions, input.lines);
	// The expected side is read NOW (the ledger view), so it is compared with the balance now: the
	// positions at the window's end plus the tail's own fees, payouts and settlements, never persisted.
	const now = clone(positions);
	apply(now, input.tail);
	const pos = (c: string): CurrencyPosition => (positions.currencies[c] ??= { ...ZERO });
	const posNow = (c: string): CurrencyPosition => (now.currencies[c] ??= { ...ZERO });

	// The ledger's expected cash, carried into the balance currency it settles in.
	const ledgerIn = new Map<string, number>();
	const rates = new Map<string, { from: string; rate: number }[]>();
	const unconverted = new Map<string, { currency: string; minor: number }[]>();
	const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);
	const expectedOf = new Map(input.expected.map((e) => [e.currency, e.expectedMinor]));
	const ledgerCurrencies = new Set([...expectedOf.keys(), ...Object.keys(now.settlement)]);
	for (const L of [...ledgerCurrencies].sort()) {
		const pairs = now.settlement[L] ?? {};
		const targets = Object.keys(pairs);
		const expectedL = expectedOf.get(L) ?? 0;
		const self = targets.includes(L) ||
			(targets.length === 0 && (held.has(L) || L === input.defaultCurrency));
		let rest = expectedL;
		for (const B of targets) {
			if (B === L) continue;
			add(ledgerIn, B, pairs[B].stripeMinor);
			rest -= pairs[B].ledgerMinor;
			if (pairs[B].rate !== null) {
				(rates.get(B) ?? rates.set(B, []).get(B)!).push({ from: L, rate: pairs[B].rate! });
			}
		}
		if (self) {
			add(ledgerIn, L, rest);
			continue;
		}
		if (targets.length === 0) {
			if (rest !== 0) {
				(unconverted.get(input.defaultCurrency) ??
					unconverted.set(input.defaultCurrency, []).get(input.defaultCurrency)!)
					.push({ currency: L, minor: rest });
			}
			continue;
		}
		const primary = targets.reduce((a, b) => (pairs[b].lastAt > pairs[a].lastAt ? b : a));
		if (rest === 0) continue;
		const rate = pairs[primary].rate;
		if (rate === null) {
			(unconverted.get(primary) ?? unconverted.set(primary, []).get(primary)!).push({
				currency: L,
				minor: rest,
			});
		} else {
			add(ledgerIn, primary, Math.round(rest * rate));
		}
	}

	const currencies = new Set<string>([
		...held.keys(),
		...opening.keys(),
		...windowNet.keys(),
		...ledgerIn.keys(),
		...unconverted.keys(),
	]);
	const identities: StripeReconciliationIdentity[] = [];
	for (const B of [...currencies].sort()) {
		const p = posNow(B);
		pos(B);
		const openingMinor = opening.get(B) ?? 0;
		const activityNetMinor = windowNet.get(B) ?? 0;
		const stripeEndMinor = (held.get(B) ?? 0) - (tail.get(B) ?? 0);
		const stripeNowMinor = held.get(B) ?? 0;
		const completenessGapMinor = stripeEndMinor - (openingMinor + activityNetMinor);
		const ledgerMinor = ledgerIn.get(B) ?? 0;
		const expectedMinor = ledgerMinor + p.feesMinor + p.ownPayoutsMinor + p.adjustmentsMinor;
		const expectedGapMinor = stripeNowMinor - expectedMinor;
		const left = unconverted.get(B) ?? [];
		positions.currencies[B].stripeEndMinor = stripeEndMinor;
		identities.push({
			currency: B,
			balanced: completenessGapMinor === 0 && expectedGapMinor === 0 && left.length === 0,
			openingMinor,
			activityNetMinor,
			stripeEndMinor,
			stripeNowMinor,
			completenessGapMinor,
			ledgerMinor,
			feesMinor: p.feesMinor,
			ownPayoutsMinor: p.ownPayoutsMinor,
			adjustmentsMinor: p.adjustmentsMinor,
			expectedMinor,
			expectedGapMinor,
			rates: (rates.get(B) ?? []).sort((a, b) => a.from.localeCompare(b.from)),
			unconverted: left,
		});
	}
	return { identities, positions };
}
// #endregion
