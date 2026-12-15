import { z } from "zod";
import { currency, minorUnits, minorUnitsNonNeg, timestamp, uuid } from "./common.ts";

/**
 * finance Stripe reconciliation: the external check (FBP MR5; Decision #460; audits/finance.md L6). What the
 * platform's Stripe balance holds, matched line by line and in total against what the ledger says it
 * should hold. Mirrors `finance.stripe_reconciliation_runs`, `finance.stripe_balance_snapshots` and
 * `finance.stripe_reconciliation_items` (00000017) and the operator read
 * `finance.read_stripe_reconciliation()` (00001230 §9) behind `/admin/ledger`'s Stripe section. Nothing
 * here moves money; an operator resolves an item with a note.
 */

// #region Enums
/** How a run ended: both identities held and nothing was itemised; they held with lines to read; or not. */
export const StripeReconciliationStatus = z.enum(["clean", "items", "gaps"]);
export type StripeReconciliationStatus = z.infer<typeof StripeReconciliationStatus>;

/**
 * What kind of line a run could not account for: money Stripe moved that the ledger has no fact for
 * (`stripe_only`, a lost webhook), a ledger fact Stripe does not have (`ledger_only`), the two in
 * different amounts or currencies (`amount_mismatch`), or a balance transaction of a type Projective
 * never expects (`unclassified`, never skipped).
 */
export const StripeReconciliationItemKind = z.enum([
	"stripe_only",
	"ledger_only",
	"amount_mismatch",
	"unclassified",
]);
export type StripeReconciliationItemKind = z.infer<typeof StripeReconciliationItemKind>;

/** The ledger table an item names. */
export const StripeReconciliationLedgerTable = z.enum([
	"inbound_payments",
	"card_refunds",
	"chargebacks",
	"payouts",
	/** A plan's paid invoice (SBP S4, Decision #618 (2)). */
	"subscription_invoices",
]);
export type StripeReconciliationLedgerTable = z.infer<typeof StripeReconciliationLedgerTable>;
// #endregion

// #region Identities
/** A ledger currency that settled into a balance currency, at Stripe's rate (source × rate = balance). */
export const SettlementRateSchema = z.object({
	from: currency,
	rate: z.number().positive(),
});
export type SettlementRate = z.infer<typeof SettlementRateSchema>;

/**
 * One balance currency's result. (a) Completeness: the opening balance (the last run's, at its window's
 * end) plus this window's net activity equals what Stripe holds at this window's end (the snapshot less
 * the activity after it). (b) Expected: what Stripe holds now equals the ledger's expected cash
 * (`finance.v_stripe_expected_balance`, a ledger currency settled into this one at Stripe's own rates)
 * plus Stripe's fees, the platform's own bank payouts and its adjustments, each signed as the balance
 * moved. `unconverted` is ledger money in a currency that settles here at no rate yet seen.
 */
export const StripeReconciliationIdentitySchema = z.object({
	currency,
	balanced: z.boolean(),
	openingMinor: minorUnits,
	activityNetMinor: minorUnits,
	stripeEndMinor: minorUnits,
	/** What Stripe holds now (the snapshot): the expected side is read now, so (b) compares the two. */
	stripeNowMinor: minorUnits,
	completenessGapMinor: minorUnits,
	ledgerMinor: minorUnits,
	feesMinor: minorUnits,
	ownPayoutsMinor: minorUnits,
	adjustmentsMinor: minorUnits,
	expectedMinor: minorUnits,
	expectedGapMinor: minorUnits,
	rates: z.array(SettlementRateSchema),
	unconverted: z.array(z.object({ currency, minor: minorUnits })),
});
export type StripeReconciliationIdentity = z.infer<typeof StripeReconciliationIdentitySchema>;
// #endregion

// #region Row schemas (00000017)
/** `finance.stripe_reconciliation_runs`: one window of one mode, reconciled once. */
export const StripeReconciliationRunSchema = z.object({
	id: uuid,
	livemode: z.boolean(),
	windowStart: timestamp,
	windowEnd: timestamp,
	status: StripeReconciliationStatus,
	activityCount: z.number().int().min(0),
	matchedCount: z.number().int().min(0),
	itemCount: z.number().int().min(0),
	gapCount: z.number().int().min(0),
	identities: z.array(StripeReconciliationIdentitySchema),
	/** The cumulative figures the next run starts from (StripeReconciliationService's `Positions`). */
	positions: z.record(z.string(), z.unknown()),
	createdAt: timestamp,
});
export type StripeReconciliationRun = z.infer<typeof StripeReconciliationRunSchema>;

/** `finance.stripe_balance_snapshots`: what Stripe said a balance held, per currency. */
export const StripeBalanceSnapshotSchema = z.object({
	id: uuid,
	runId: uuid,
	asOf: timestamp,
	livemode: z.boolean(),
	/** NULL for the platform; `acct_…` for a connected account the run checked. */
	account: z.string().regex(/^acct_[A-Za-z0-9]{1,250}$/).nullable(),
	currency,
	availableMinor: minorUnits,
	pendingMinor: minorUnits,
	inTransitMinor: minorUnitsNonNeg,
	tailNetMinor: minorUnits,
	createdAt: timestamp,
});
export type StripeBalanceSnapshot = z.infer<typeof StripeBalanceSnapshotSchema>;

/** `finance.stripe_reconciliation_items`: one line a run could not account for. */
export const StripeReconciliationItemSchema = z.object({
	id: uuid,
	runId: uuid,
	kind: StripeReconciliationItemKind,
	/** The machine reason (`no_ledger_payment`, `connected_account`, …). */
	detail: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
	stripeObjectId: z.string().nullable(),
	balanceTransactionId: z.string().nullable(),
	stripeType: z.string().nullable(),
	ledgerTable: StripeReconciliationLedgerTable.nullable(),
	ledgerId: uuid.nullable(),
	stripeAmountMinor: minorUnits.nullable(),
	stripeCurrency: currency.nullable(),
	ledgerAmountMinor: minorUnits.nullable(),
	ledgerCurrency: currency.nullable(),
	exchangeRate: z.number().positive().nullable(),
	note: z.string().min(1).max(1000).nullable(),
	resolvedAt: timestamp.nullable(),
	resolvedBy: uuid.nullable(),
	createdAt: timestamp,
});
export type StripeReconciliationItem = z.infer<typeof StripeReconciliationItemSchema>;
// #endregion

// #region The operator read and the resolve
/** A run as the section lists it: its figures without the carried-forward positions. */
export const StripeReconciliationRunViewSchema = StripeReconciliationRunSchema.omit({
	positions: true,
	identities: true,
});
export type StripeReconciliationRunView = z.infer<typeof StripeReconciliationRunViewSchema>;

/** A snapshot as the section shows it. */
export const StripeBalanceSnapshotViewSchema = StripeBalanceSnapshotSchema.pick({
	account: true,
	currency: true,
	asOf: true,
	availableMinor: true,
	pendingMinor: true,
	inTransitMinor: true,
	tailNetMinor: true,
});
export type StripeBalanceSnapshotView = z.infer<typeof StripeBalanceSnapshotViewSchema>;

/** `finance.read_stripe_reconciliation()`: the Stripe section of `/admin/ledger`. */
export const StripeReconciliationReadSchema = z.object({
	asOf: timestamp,
	latest: StripeReconciliationRunViewSchema.extend({
		identities: z.array(StripeReconciliationIdentitySchema),
	}).nullable(),
	runs: z.array(StripeReconciliationRunViewSchema),
	snapshots: z.array(StripeBalanceSnapshotViewSchema),
	items: z.array(StripeReconciliationItemSchema),
	openCount: z.number().int().min(0),
	resolvedCount: z.number().int().min(0),
});
export type StripeReconciliationRead = z.infer<typeof StripeReconciliationReadSchema>;

/** The body of `POST /api/finance/reconciliation/items/:id/resolve`: how the line was resolved. */
export const ResolveReconciliationItemSchema = z.object({
	note: z.string().trim().min(1, "Say how this line was resolved.").max(
		1000,
		"Keep the note under 1000 characters.",
	),
});
export type ResolveReconciliationItemInput = z.infer<typeof ResolveReconciliationItemSchema>;

/** What a cron run answers: the run it recorded (or replayed), and its counts. */
export const StripeReconciliationOutcomeSchema = z.object({
	runId: uuid.nullable(),
	replayed: z.boolean(),
	livemode: z.boolean(),
	windowStart: timestamp,
	windowEnd: timestamp,
	status: StripeReconciliationStatus.nullable(),
	activityCount: z.number().int().min(0),
	itemCount: z.number().int().min(0),
	gapCount: z.number().int().min(0),
	identities: z.array(StripeReconciliationIdentitySchema),
});
export type StripeReconciliationOutcome = z.infer<typeof StripeReconciliationOutcomeSchema>;
// #endregion
