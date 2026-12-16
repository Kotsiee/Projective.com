import type { AlertDeliveryView, AlertsRead } from "@projective/types/ops";
import type {
	AmlRoundTripRelation,
	AmlSignalKind,
	AmlSignalsRead,
	AmlSignalView,
	CardRefundQuote,
	CardRefundStatus,
	ConservationCurrency,
	EscrowAge,
	EscrowAgeKind,
	JournalAccountCode,
	JournalTie,
	LedgerConservation,
	LedgerConversions,
	LedgerDrift,
	LedgerJournal,
	LedgerSectionId,
	StripeReconciliationIdentity,
	StripeReconciliationItem,
	StripeReconciliationItemKind,
	StripeReconciliationRead,
	StripeReconciliationStatus,
	UnledgeredPayment,
	UnledgeredPaymentsRead,
} from "@projective/types/finance";

/**
 * ledger-health — the pure, DOM-free model behind the operator ledger page (`/admin/ledger`, FBP DB16;
 * Decision #337, ruling M2 (A)). The page is a list of sections, each filled by one
 * `LedgerHealthService` read in the controller; this names them, groups the identity's terms for
 * reading, and words the escrow-age kinds (MR7, Decision #473). Figures stay integer minor units in
 * their own currency: the island prints them with `MoneyView exact`, never converted.
 */

// #region Sections
/** One section as the controller read it: its data, or the sentence its read failed with. */
export type LedgerSectionResult =
	| { id: "conservation"; ok: true; data: LedgerConservation }
	| { id: "drift"; ok: true; data: LedgerDrift }
	| { id: "escrow_age"; ok: true; data: EscrowAge }
	| { id: "alerts"; ok: true; data: AlertsRead }
	| { id: "aml_signals"; ok: true; data: AmlSignalsRead }
	| { id: "unledgered_payments"; ok: true; data: UnledgeredPaymentsRead }
	| { id: "stripe"; ok: true; data: StripeReconciliationRead }
	| { id: "journal"; ok: true; data: LedgerJournal }
	| { id: "conversions"; ok: true; data: LedgerConversions }
	| { id: LedgerSectionId; ok: false; message: string };

/** Each section's heading and the one sentence that says what it is for. */
export const LEDGER_SECTION_COPY: Record<LedgerSectionId, { title: string; lede: string }> = {
	conservation: {
		title: "Conservation",
		lede:
			"In each currency, what came in from outside less what went back out must equal what the platform holds, plus the fees it kept, less its losses. Checked every night after the reconciliation; nothing here corrects anything.",
	},
	drift: {
		title: "Wallet drift",
		lede:
			"Wallets whose cached balance, ledger or pots disagree, and conversions whose ledger legs do not add up, as they stand now.",
	},
	escrow_age: {
		title: "Escrow age",
		lede:
			"How long held money has sat in the platform's Stripe balance, by what it is waiting on. The counsel brief on ruling M2 turns on these figures.",
	},
	alerts: {
		title: "Alerts",
		lede:
			"Every money error, a job that failed or stopped running, a webhook that keeps failing, and a nightly check gone silent reach a person within minutes: by webhook, by email and as a notice to every operator. The same problem alerts once per window.",
	},
	aml_signals: {
		title: "AML signals",
		lede:
			"Patterns the money doors recorded for the AML-ready posture: one person on both sides of an escrow, card money withdrawn soon after it came in, and withdrawals the Safety Hold refused. A signal is a fact to read, not a finding about anyone; the person never sees it, and there is nothing to act on here.",
	},
	unledgered_payments: {
		title: "Unledgered payments",
		lede:
			"Card payments that settled without the ledger credit they should be: no credit at all, a credit that does not match, a settlement in another amount or currency, or one for a business archived before it landed. Each one goes back to the card from here. A top-up support agrees to return is found by its payment id.",
	},
	stripe: {
		title: "Stripe",
		lede:
			"What the platform's Stripe balance holds, matched line by line and in total against what the ledger says it should hold. Every other check here compares the ledger with itself; this one sees a lost or misapplied webhook. Checked every day; nothing is corrected, and each line is resolved here with a note.",
	},
	journal: {
		title: "Journal",
		lede:
			"Every movement written a second time, as debits and credits that must balance, by the same door in the same transaction. The trial balance per currency, and each of its accounts tied to the books above. Checked every night after the conservation check; nothing here corrects anything.",
	},
	conversions: {
		title: "Conversions",
		lede:
			"What accounts converted between their own wallets, per currency. A conversion moves no money at Stripe, so each currency's Stripe balance parts from what its wallets hold by the net here: above zero, the wallets hold that much more than the conversions brought in; below zero, the balance has it to spare. The treasury rebalances them by hand; nothing here moves anything.",
	},
};
// #endregion

// #region Conservation
/** A currency's lifecycle status, as one toned Tag: balanced or out of balance. */
export function conservationStatus(row: { imbalanceMinor: number }): {
	label: string;
	tone: "success" | "danger";
} {
	return row.imbalanceMinor === 0
		? { label: "Balanced", tone: "success" }
		: { label: "Out of balance", tone: "danger" };
}

/** One named term of the identity, in minor units of its currency. */
export interface ConservationTerm {
	label: string;
	minor: number;
}

/** One side of the identity: its total and the terms it sums, zero terms left out. */
export interface ConservationGroup {
	label: string;
	totalMinor: number;
	terms: ConservationTerm[];
}

function group(label: string, terms: ConservationTerm[]): ConservationGroup {
	return {
		label,
		totalMinor: terms.reduce((sum, t) => sum + t.minor, 0),
		terms: terms.filter((t) => t.minor !== 0),
	};
}

/**
 * The identity's five groups for one currency, in the order the equation reads: in − out = held +
 * fees − losses. Pure; pinned by `ledger-health.test.ts`.
 */
export function conservationGroups(row: ConservationCurrency): ConservationGroup[] {
	return [
		group("In", [
			{ label: "card payments", minor: row.inCashMinor },
			{ label: "on account", minor: row.inOnAccountMinor },
			{ label: "converted in", minor: row.inFxMinor },
		]),
		group("Out", [
			{ label: "payouts", minor: row.outPayoutsMinor },
			{ label: "card refunds", minor: row.outCardRefundsMinor },
			{ label: "lost chargebacks", minor: row.outChargebacksMinor },
			{ label: "invoices paid", minor: row.outInvoicesMinor },
			{ label: "converted out", minor: row.outFxMinor },
		]),
		group("Held", [
			{ label: "wallets", minor: row.heldWalletsMinor },
			{ label: "escrow", minor: row.heldEscrowsMinor },
			{ label: "pending releases", minor: row.heldPendingMinor },
			{ label: "tax to remit", minor: row.taxPayableMinor },
		]),
		group("Fees kept", [
			{ label: "escrow fees", minor: row.feesEscrowsMinor },
			{ label: "order commission", minor: row.feesOrdersMinor },
			{ label: "FX spread", minor: row.feesFxMinor },
			{ label: "promotions", minor: row.feesPromotionsMinor },
		]),
		group("Losses", [
			{ label: "unrecovered chargebacks", minor: row.lossesChargebacksMinor },
			{ label: "unrecovered refunds", minor: row.lossesCardRefundsMinor },
			{ label: "platform promo codes", minor: row.lossesPromosMinor },
		]),
	];
}

/** How many of the 30-night rows are imbalances. */
export function imbalancedNights(data: LedgerConservation): number {
	return data.nights.filter((n) => !n.balanced).length;
}
// #endregion

// #region Journal (MR8b, Decision #463)
/** Each account of the journal's chart, as an operator reads it (finance-model.md §6). */
export const JOURNAL_ACCOUNT_LABEL: Record<JournalAccountCode, string> = {
	stripe_platform_cash: "Card money in the platform's Stripe balance",
	receivable_on_account: "Owed on account by businesses",
	connected_in_transit: "Withdrawals not yet transferred",
	wallet_liability: "Owed to wallets",
	escrow_liability: "Held in escrow",
	pending_liability: "Released, in the pending window",
	tax_payable: "Tax to remit",
	fee_revenue: "Fees and commission earned",
	fx_spread_revenue: "FX margin earned",
	subscription_revenue: "Plan subscriptions earned",
	promotion_revenue: "Promotion clicks earned",
	stripe_fees: "Stripe's fees",
	platform_loss: "Platform losses",
	fx_position: "Currency conversion position",
};

/** What each tie compares, journal side against the books' side (finance.v_journal_ties). */
export const JOURNAL_TIE_LABEL: Record<JournalTie, string> = {
	balanced: "Debits against credits",
	wallets: "Owed to wallets against wallet balances",
	escrows: "Escrow account against escrows held",
	pending: "Pending account against releases still clearing",
	tax: "Tax account against tax collected",
	fees: "Fee account against fees kept",
	fx_spread: "FX margin account against spreads kept",
	subscriptions: "Subscription account against paid plan invoices",
	promotions: "Promotion account against clicks charged",
	losses: "Loss account against losses",
	external: "Cash and positions against money in less money out",
	stripe_cash: "Stripe cash against what Stripe should hold",
};

/** A tie's status, as one toned Tag: tied, or a gap. */
export function tieStatus(
	row: { gapMinor: number },
): { label: string; tone: "success" | "danger" } {
	return row.gapMinor === 0 ? { label: "Tied", tone: "success" } : { label: "Gap", tone: "danger" };
}

/** A night's status, as one toned Tag. */
export function journalNightStatus(
	row: { tied: boolean },
): { label: string; tone: "success" | "danger" } {
	return row.tied ? { label: "Tied", tone: "success" } : { label: "Does not tie", tone: "danger" };
}

/** How many currencies have at least one tie with a gap now. */
export function untiedCurrencies(data: Pick<LedgerJournal, "ties">): number {
	return new Set(data.ties.filter((t) => t.gapMinor !== 0).map((t) => t.currency)).size;
}

/** The currencies the trial balance holds, A–Z. */
export function journalCurrencies(data: Pick<LedgerJournal, "trialBalance">): string[] {
	return [...new Set(data.trialBalance.map((r) => r.currency))].sort();
}
// #endregion

// #region Escrow age
/** What each kind of held money is, and the clock that ends it (00001200 "Escrow age"). */
export const ESCROW_AGE_KIND_COPY: Record<EscrowAgeKind, { label: string; clock: string }> = {
	held_bound: { label: "Held for a named payee", clock: "ends at approval; no timer yet" },
	held_prepaid: { label: "Prepaid, nobody has claimed it", clock: "the prepaid TTL refunds it" },
	held_seat: { label: "Held for a session seat", clock: "released after its sitting" },
	reserved: { label: "Reserved for a later stage", clock: "no clock" },
	disputed: { label: "Frozen by a dispute", clock: "ends at the ruling" },
	pending: { label: "Released, in the pending window", clock: "the 7-day window" },
	on_hold: { label: "Pending, frozen by a dispute", clock: "ends at the ruling" },
};

/** An age in days to one decimal, as the database rounds it ("9.9 d"). */
export function daysText(days: number): string {
	return `${days.toFixed(1)} d`;
}
// #endregion

// #region Alerts
/** A delivery's lifecycle status, as one toned Tag: sent, waiting, or retrying after a failed send. */
export function alertStatus(row: Pick<AlertDeliveryView, "status" | "attempts">): {
	label: string;
	tone: "success" | "warning" | "danger";
} {
	if (row.status === "sent") return { label: "Sent", tone: "success" };
	return row.attempts > 0
		? { label: "Retrying", tone: "danger" }
		: { label: "Pending", tone: "warning" };
}

/** The group an alert names, for a person: the dead-man switch, or its short id or code. */
export function alertGroup(row: Pick<AlertDeliveryView, "fingerprint">): string {
	return row.fingerprint === "silence" ? "Dead-man switch" : row.fingerprint || "—";
}

/** A delivery's channel, as the Alerts table names it. */
export function alertChannelLabel(channel: AlertDeliveryView["channel"]): string {
	switch (channel) {
		case "webhook":
			return "Webhook";
		case "email":
			return "Email digest";
		case "in_app":
			return "Operator notice";
	}
}
// #endregion

// #region AML signals
/** What each kind of signal is, for its row. */
export const AML_KIND_LABEL: Record<AmlSignalKind, string> = {
	round_trip: "Both sides of an escrow",
	rapid_churn: "Card money withdrawn soon after",
	safety_hold: "Withdrawal held",
};

/** How the person is on both sides, in a reader's words. */
export const AML_RELATION_LABEL: Record<AmlRoundTripRelation, string> = {
	same_account: "the same account pays and is paid",
	business_seat: "the paid freelancer holds a seat on the paying business",
	team_seat: "the paying person holds a seat on the paid team",
	business_and_team_seat: "one person holds a seat on the paying business and the paid team",
};

/** A Safety Hold trigger, in a reader's words. */
const HOLD_TRIGGER_LABEL: Record<string, string> = {
	sign_in_change: "sign-in change",
	rapid_churn: "rapid churn",
	round_trip: "both sides of an escrow",
	new_account: "new account",
	mfa_reset: "two-step reset",
};

function shortDateTime(iso: string): string {
	return new Date(iso).toLocaleString("en-GB", {
		day: "numeric",
		month: "short",
		hour: "2-digit",
		minute: "2-digit",
		timeZone: "UTC",
	}) + " UTC";
}

/**
 * The one line of facts under a signal's kind: when a round trip was seen and how; how much card money
 * came in before a churn, in how many payments and inside what window; when a hold ends and what held
 * it. Figures are the minor units the island prints with `MoneyView`; this words the rest. Pure; pinned
 * by `ledger-health.test.ts`.
 */
export function amlFactsText(signal: AmlSignalView): string {
	switch (signal.kind) {
		case "round_trip":
			return `${signal.facts.event === "funding" ? "At funding" : "At release"}: ${
				AML_RELATION_LABEL[signal.facts.relation]
			}`;
		case "rapid_churn":
			return `${signal.facts.payments} card ${
				signal.facts.payments === 1 ? "payment" : "payments"
			} inside ${signal.facts.windowHours} h, the newest ${shortDateTime(signal.facts.lastInAt)}`;
		case "safety_hold":
			return `Held until ${shortDateTime(signal.facts.heldUntil)}: ${
				signal.facts.triggers.map((t) => HOLD_TRIGGER_LABEL[t] ?? t).join(", ")
			}`;
	}
}

/** Who a signal is about: their handle, or a short id when the account has none (erased). */
export function amlSubject(
	signal: Pick<AmlSignalView, "subjectUsername" | "subjectUserId">,
): string {
	return signal.subjectUsername ? `@${signal.subjectUsername}` : shortId(signal.subjectUserId);
}
// #endregion

// #region Unledgered payments and card refunds (MR3, Decision #464)
/** Why a payment is on `finance.v_ops_unledgered_payments`, in a reader's words. */
export const UNLEDGERED_PROBLEM_LABEL: Record<string, string> = {
	no_ledger_row: "Settled with no ledger credit",
	ledger_row_mismatch: "Its ledger credit does not match",
	settlement_mismatch: "Settled in another amount or currency",
	business_archived: "Its business was archived before it settled",
};

/** A problem code as text; an unknown one is shown as it is. */
export function unledgeredProblem(code: string | null): string {
	return code
		? UNLEDGERED_PROBLEM_LABEL[code] ?? code.replaceAll("_", " ")
		: "Not awaiting reconciliation";
}

/** A card refund's lifecycle status, as one toned Tag. */
export function refundStatus(
	status: CardRefundStatus,
): { label: string; tone: "success" | "warning" | "danger" | "info" } {
	switch (status) {
		case "requested":
			return { label: "Asked", tone: "info" };
		case "succeeded":
			return { label: "Refunded", tone: "success" };
		case "failed":
			return { label: "Failed", tone: "danger" };
		case "canceled":
			return { label: "Canceled", tone: "warning" };
	}
}

/** Who a refund's wallet belongs to, as the operator recognises it. */
export function walletLabel(wallet: { label: string | null; ownerType: string }): string {
	if (wallet.label) {
		return wallet.ownerType === "user" || wallet.ownerType === "freelancer"
			? `@${wallet.label}`
			: wallet.label;
	}
	return `a ${wallet.ownerType} wallet`;
}

/**
 * Why the refund dialog cannot commit, or `null` when it can: the door refuses each of these, so the
 * press is not offered (§3.11). The figure the door enforces is the quote's `refundableMinor`.
 */
export function refundProblem(
	quote: Pick<CardRefundQuote, "refundCase" | "chargebackOpen" | "refundableMinor" | "signInFresh">,
	amountMinor: number | null,
	reason: string,
): string | null {
	if (!quote.refundCase) {
		return "Only a payment awaiting reconciliation, or a top-up its wallet still holds, is refunded to the card here.";
	}
	if (quote.chargebackOpen) return "A chargeback is open on this payment; its outcome settles it.";
	if (quote.refundableMinor <= 0) return "Nothing is left to refund on this payment.";
	if (amountMinor === null || amountMinor <= 0) return "Enter the amount to refund.";
	if (amountMinor > quote.refundableMinor) return "That is more than is left to refund.";
	if (!reason.trim()) return "Say why this payment is going back to the card.";
	if (reason.trim().length > 500) return "Keep the reason under 500 characters.";
	if (!quote.signInFresh) {
		return "Sign in again first: a refund needs a sign-in from the last 10 minutes.";
	}
	return null;
}

/** Whether a row of the section can open the refund dialog with something to refund. */
export function canRefund(
	row: Pick<UnledgeredPayment, "refundCase" | "chargebackOpen" | "refundableMinor">,
): boolean {
	return row.refundCase !== null && !row.chargebackOpen && row.refundableMinor > 0;
}
// #endregion

// #region Stripe reconciliation (MR5, Decision #460)
/** A run's lifecycle status, as one toned Tag. */
export function reconciliationStatus(
	status: StripeReconciliationStatus,
): { label: string; tone: "success" | "warning" | "danger" } {
	switch (status) {
		case "clean":
			return { label: "Reconciled", tone: "success" };
		case "items":
			return { label: "Lines to read", tone: "warning" };
		case "gaps":
			return { label: "Out of balance", tone: "danger" };
	}
}

/** A balance currency's status, as one toned Tag. */
export function identityStatus(row: Pick<StripeReconciliationIdentity, "balanced">): {
	label: string;
	tone: "success" | "danger";
} {
	return row.balanced
		? { label: "Balanced", tone: "success" }
		: { label: "Out of balance", tone: "danger" };
}

/** What each kind of line is, in a reader's words. */
export const RECONCILIATION_KIND_LABEL: Record<StripeReconciliationItemKind, string> = {
	stripe_only: "At Stripe, not in the ledger",
	ledger_only: "In the ledger, not at Stripe",
	amount_mismatch: "The two disagree",
	unclassified: "A type Projective never expects",
};

/** Why a line was itemised, in a reader's words; an unknown reason is shown as it is. */
const RECONCILIATION_DETAIL_LABEL: Record<string, string> = {
	no_ledger_payment: "a charge with no payment in the ledger",
	no_ledger_refund: "a refund the ledger has no record of",
	refund_failure_unrecorded: "a failed refund the ledger has not given back",
	no_ledger_dispute: "a dispute with no chargeback in the ledger",
	no_ledger_payout: "a transfer with no payout in the ledger",
	payment_not_credited: "a payment the ledger never credited",
	payment_amount: "a payment in another amount or currency",
	refund_amount: "a refund in another amount or currency",
	dispute_amount: "a dispute in another amount or currency",
	payout_amount: "a transfer in another amount or currency",
	transfer_returned: "a transfer Stripe returned that the ledger still counts as sent",
	reversal_unrecorded: "a transfer reversal the ledger has not recorded",
	no_stripe_payment: "a payment Stripe has no record of",
	no_stripe_refund: "a refund Stripe has no record of",
	no_stripe_dispute: "a dispute Stripe has no record of",
	no_stripe_transfer: "a transfer Stripe has no record of",
	connected_account: "a connected account holding other than the ledger says",
	connected_unreadable: "a connected account Stripe would not show",
	unexpected_type: "a balance transaction of an unexpected type",
	other_balance: "a movement on a balance other than payments",
};

/** An item's reason as text. */
export function reconciliationDetail(detail: string): string {
	return RECONCILIATION_DETAIL_LABEL[detail] ?? detail.replaceAll("_", " ");
}

/** The Stripe type and the ids an item names, for its row's second line. */
export function reconciliationIds(
	row: Pick<
		StripeReconciliationItem,
		"stripeType" | "stripeObjectId" | "balanceTransactionId" | "ledgerTable" | "ledgerId"
	>,
): string {
	return [
		row.stripeType,
		row.stripeObjectId,
		row.balanceTransactionId,
		row.ledgerTable && row.ledgerId ? `${row.ledgerTable} ${shortId(row.ledgerId)}` : null,
	].filter((v): v is string => !!v).join(" · ");
}

/** Why the resolve dialog cannot commit, or `null` when it can (the door refuses the same). */
export function resolveProblem(note: string): string | null {
	const n = note.trim();
	if (!n) return "Say how this line was resolved.";
	if (n.length > 1000) return "Keep the note under 1000 characters.";
	return null;
}
// #endregion

// #region Ids
/** A uuid shortened for a table cell; the full id is the cell's title. */
export function shortId(id: string | null): string {
	return id ? id.slice(0, 8) : "—";
}
// #endregion
