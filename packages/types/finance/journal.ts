import { z } from "zod";
import { currency, minorUnits, minorUnitsNonNeg, timestamp, uuid } from "./common.ts";

/**
 * The shadow double-entry journal (Decision #337, ruling M2 (B); Decision #463; FBP MR8a, MR8b).
 * Mirrors `finance.journal_accounts`, `finance.journal_entries` and `finance.journal_lines`
 * (00000017), the trial balance and ties (`finance.v_trial_balance`, `finance.v_journal_ties`,
 * `finance.v_journal_subledger_drift`, 00003004) and the journal section of
 * `finance.get_ledger_health()` (00001200). The money doors post it; nothing reads a balance from it.
 * The chart and what posts to each account are finance-model.md §6.
 */

// #region The chart
/** Every account the chart holds (`ck_journal_accounts_chart`), per currency. */
export const JournalAccountCode = z.enum([
	"stripe_platform_cash",
	"receivable_on_account",
	"connected_in_transit",
	"wallet_liability",
	"escrow_liability",
	"pending_liability",
	"tax_payable",
	"fee_revenue",
	"fx_spread_revenue",
	"subscription_revenue",
	"promotion_revenue",
	"stripe_fees",
	"platform_loss",
	"fx_position",
]);
export type JournalAccountCode = z.infer<typeof JournalAccountCode>;

/**
 * An account's kind: `asset` and `expense` are debit-normal, `liability` and `revenue` credit-normal,
 * and `clearing` (`fx_position`) nets the two sides of a conversion.
 */
export const JournalAccountKind = z.enum(["asset", "liability", "revenue", "expense", "clearing"]);
export type JournalAccountKind = z.infer<typeof JournalAccountKind>;

/** Each account's kind (`finance.fn_journal_account_kind`); pinned to the SQL chart by a contract test. */
export const JOURNAL_ACCOUNT_KIND: Readonly<Record<JournalAccountCode, JournalAccountKind>> = {
	stripe_platform_cash: "asset",
	receivable_on_account: "asset",
	connected_in_transit: "liability",
	wallet_liability: "liability",
	escrow_liability: "liability",
	pending_liability: "liability",
	tax_payable: "liability",
	fee_revenue: "revenue",
	fx_spread_revenue: "revenue",
	subscription_revenue: "revenue",
	promotion_revenue: "revenue",
	stripe_fees: "expense",
	platform_loss: "expense",
	fx_position: "clearing",
};

/** The two accounts that keep a subledger by wallet: a line on either names its wallet. */
export const JOURNAL_SUBLEDGER_ACCOUNTS: readonly JournalAccountCode[] = [
	"wallet_liability",
	"pending_liability",
];
// #endregion

// #region Rows
/** `finance.journal_accounts`: one account of the chart in one currency. */
export const JournalAccountSchema = z.object({
	id: uuid,
	code: JournalAccountCode,
	currency,
	kind: JournalAccountKind,
	/** False only for the two subledger accounts. */
	system: z.boolean(),
	createdAt: timestamp,
});
export type JournalAccount = z.infer<typeof JournalAccountSchema>;

/** `finance.journal_entries`: one movement, the lines one door wrote for one source in one transaction. */
export const JournalEntrySchema = z.object({
	id: uuid,
	occurredAt: timestamp,
	/** The table of the row the money moved for (`escrows`, `orders`, `payouts`, …). */
	sourceKind: z.string().regex(/^[a-z][a-z_]{1,62}$/),
	sourceId: uuid.nullable(),
	idempotencyKey: z.string().min(1).max(255).nullable(),
	/** The first `finance.transactions` row the entry's wallet legs wrote. */
	transactionId: uuid.nullable(),
	/** The database transaction that posted it; negative for a seeded entry. */
	txid: z.number().int(),
});
export type JournalEntry = z.infer<typeof JournalEntrySchema>;

/** `finance.journal_lines`: one side of one entry on one account; exactly one of debit / credit is above 0. */
export const JournalLineSchema = z.object({
	id: uuid,
	entryId: uuid,
	accountId: uuid,
	/** The subledger key, set exactly on a `wallet_liability` or `pending_liability` line. */
	walletId: uuid.nullable(),
	debitMinor: minorUnitsNonNeg,
	creditMinor: minorUnitsNonNeg,
	createdAt: timestamp,
});
export type JournalLine = z.infer<typeof JournalLineSchema>;
// #endregion

// #region The /admin/ledger Journal section (FBP MR8b)
/** One account of `finance.v_trial_balance`: its debits, credits and normal-side balance. */
export const TrialBalanceRowSchema = z.object({
	currency,
	code: JournalAccountCode,
	kind: JournalAccountKind,
	debitMinor: minorUnitsNonNeg,
	creditMinor: minorUnitsNonNeg,
	balanceMinor: minorUnits,
});
export type TrialBalanceRow = z.infer<typeof TrialBalanceRowSchema>;

/** What `finance.v_journal_ties` ties, per currency (its comment names each side). */
export const JournalTie = z.enum([
	"balanced",
	"wallets",
	"escrows",
	"pending",
	"tax",
	"fees",
	"fx_spread",
	"subscriptions",
	"promotions",
	"losses",
	"external",
	"stripe_cash",
]);
export type JournalTie = z.infer<typeof JournalTie>;

/** One tie: what the journal says, what the books say, and the first less the second. */
export const JournalTieRowSchema = z.object({
	currency,
	tie: JournalTie,
	journalMinor: minorUnits,
	ledgerMinor: minorUnits,
	gapMinor: minorUnits,
});
export type JournalTieRow = z.infer<typeof JournalTieRowSchema>;

/** A wallet whose journal subledger differs from its balance or its money still clearing. */
export const JournalSubledgerDriftSchema = z.object({
	walletId: uuid,
	ownerType: z.string(),
	currency,
	balanceMinor: minorUnits,
	journalWalletMinor: minorUnits,
	pendingMinor: minorUnits,
	journalPendingMinor: minorUnits,
});
export type JournalSubledgerDrift = z.infer<typeof JournalSubledgerDriftSchema>;

/** One currency in one nightly journal check (`ops.log_entries`, scope `finance.journal`). */
export const JournalNightSchema = z.object({
	runId: z.string(),
	checkedAt: timestamp,
	currency,
	tied: z.boolean(),
	gaps: z.number().int().min(0),
	driftedWallets: z.number().int().min(0),
});
export type JournalNight = z.infer<typeof JournalNightSchema>;

/** The Journal section: the trial balance and its ties now, the drift open now, the last 30 nights. */
export const LedgerJournalSchema = z.object({
	asOf: timestamp,
	trialBalance: z.array(TrialBalanceRowSchema),
	ties: z.array(JournalTieRowSchema),
	drift: z.array(JournalSubledgerDriftSchema),
	nights: z.array(JournalNightSchema),
});
export type LedgerJournal = z.infer<typeof LedgerJournalSchema>;
// #endregion
