import { z } from "zod";
import {
	basisPoints,
	currency,
	FinanceOwnerType,
	FundState,
	minorUnits,
	minorUnitsNonNeg,
	minorUnitsPositive,
	timestamp,
	uuid,
} from "./common.ts";

/**
 * finance ledger — wallets, the transaction ledger, escrows, team payout splits, and the FX rate
 * table. Mirrors `finance.wallets`/`transactions`/`escrows`/`payout_splits` (migration 0009) plus the
 * additive `finance.fx_rates` + FX snapshot columns (migration 20260723090000).
 *
 * ⚠️ The wallet balance is MATERIALISED (`balanceCents`), maintained by the ledger writers alongside
 * `transactions.balanceAfterCents` — a per-wallet single-entry running ledger, not derived
 * double-entry. The three-state {@link WalletBalances} figure is a projection over this ledger +
 * escrows + `finance.pending_releases` (finance-model.md §7). Documented, not silently "fixed".
 */

// #region Wallet
/**
 * Which kind of entity a wallet belongs to: `finance.wallets.owner_type`'s CHECK. `enterprise` is the
 * buyer-only pooled entity (#0314). There is no `system` wallet: the platform's own accounts are not
 * materialised (Decision #337, ruling M2).
 */
export const WalletOwnerType = z.enum([
	"user",
	"freelancer",
	"business",
	"team",
	"enterprise",
]);
export type WalletOwnerType = z.infer<typeof WalletOwnerType>;

/** A row of `finance.wallets`. `balanceCents` is the materialised Available balance. */
export const WalletSchema = z.object({
	id: uuid,
	ownerType: WalletOwnerType,
	ownerId: uuid,
	currency,
	balanceCents: minorUnitsNonNeg,
	/**
	 * This vault's own spend-approval threshold. `null` is "no local override" — the platform's
	 * `vault_approval_threshold_cents` for this wallet's currency ({@link paramMinor}) then applies —
	 * not an unset field.
	 */
	approvalThresholdCents: minorUnitsNonNeg.nullable(),
	createdAt: timestamp,
});
export type Wallet = z.infer<typeof WalletSchema>;
// #endregion

// #region Per-currency platform params
/**
 * A per-currency `security.platform_params` value (Decision #337, ruling M5 (e)) —
 * `on_account_limit_cents`, `vault_approval_threshold_cents`, `min_withdrawal_minor`: an amount per
 * ISO currency in that currency's own minor units, with an optional `default` for any currency it
 * does not list.
 */
export const PerCurrencyMinorSchema = z.record(
	z.string().regex(/^(?:default|[A-Z]{3})$/),
	minorUnitsNonNeg,
);
export type PerCurrencyMinor = z.infer<typeof PerCurrencyMinorSchema>;

/**
 * What a per-currency param sets in `currency`: its own entry, else its `default`, else `null` (unset;
 * so is a value of any other shape) — `finance.fn_param_minor`'s rule, for a reader that sees the param
 * as a member and cannot call that definer. A bare number, the flat shape these params had before,
 * reads as `{ default: n }`, so a database that still holds one keeps its threshold. Each reader
 * decides what unset means; none substitutes a flat figure of its own.
 */
export function paramMinor(value: unknown, currency: string): number | null {
	const parsed = PerCurrencyMinorSchema.safeParse(
		typeof value === "number" ? { default: value } : value,
	);
	if (!parsed.success) return null;
	return parsed.data[currency.trim().toUpperCase()] ?? parsed.data.default ?? null;
}
// #endregion

// #region Transaction ledger
/** Ledger movement direction. */
export const TransactionDirection = z.enum(["credit", "debit"]);
export type TransactionDirection = z.infer<typeof TransactionDirection>;

/**
 * A row of `finance.transactions` — one immutable movement on a wallet, carrying the running
 * `balanceAfterCents` and (when the movement crossed currencies) the FX snapshot captured at commit.
 * `reason` is a free-text canonical code (`topup`, `escrow_hold`, `escrow_release`, `escrow_refund`,
 * `fair_exit_refund`, `team_split`, `refund`, `chargeback`, …). A card top-up settled by the Stripe
 * webhook is `topup` with `refTable = 'inbound_payments'` (Decision #125).
 */
export const TransactionSchema = z.object({
	id: uuid,
	walletId: uuid,
	direction: TransactionDirection,
	amountCents: minorUnitsPositive,
	currency,
	reason: z.string().min(1).max(80),
	refTable: z.string().max(80).nullable(),
	refId: uuid.nullable(),
	balanceAfterCents: minorUnits,
	/** Which pot of capital the amount belongs to — stored (`finance.fund_state`), filtered and sorted on. */
	fundState: FundState,
	/**
	 * On a conversion leg or a refund of escrow a conversion funded (Decision #435): one {@link fxBase}
	 * (the currency the payer paid in) bought this many units of the pair's other currency at
	 * mid-market, observed {@link fxAsOf}; `null` on every other row.
	 */
	fxRate: z.number().nullable(),
	fxBase: currency.nullable(),
	fxAsOf: timestamp.nullable(),
	createdAt: timestamp,
});
export type Transaction = z.infer<typeof TransactionSchema>;
// #endregion

// #region Escrow
/**
 * Escrow lifecycle status: `finance.escrows.status`'s CHECK. The engine writes `held` on hold (the
 * column's default) and `released`/`refunded` on settle; `disputed` parks funds in the Dispute Lockbox;
 * `reserved` is a later ticket stage paid for ahead (Decision #430): debited, unbound, held when the
 * ticket reaches that stage and refunded if it never does.
 */
export const EscrowStatus = z.enum(["held", "reserved", "released", "refunded", "disputed"]);
export type EscrowStatus = z.infer<typeof EscrowStatus>;

/** Who an escrow pays out to — an individual freelancer or a team (`assignment_type`). */
export const EscrowPayeeType = z.enum(["freelancer", "team"]);
export type EscrowPayeeType = z.infer<typeof EscrowPayeeType>;

/** A row of `finance.escrows` — capital locked against a stage/ticket, plus the FX snapshot. */
export const EscrowSchema = z.object({
	id: uuid,
	projectStageId: uuid,
	ticketId: uuid.nullable(),
	/** The paid revision round this escrow pays for; `null` is the ticket's base escrow (one held per ticket). */
	revisionId: uuid.nullable(),
	/** The session seat this escrow pays for; a ticket escrow and a seat escrow never share a row. */
	cohortMembershipId: uuid.nullable(),
	/**
	 * The ONE sitting a 1-1 seat escrow pays for — released 24h after it, cancelled against its start
	 * (Decision #211). `null` on a cohort seat, which settles after the cohort's last sitting.
	 */
	sessionEventId: uuid.nullable(),
	/**
	 * The payer is a client business OR an individual client: exactly one of the two is set
	 * (`ck_escrows_one_payer`, Decision #126).
	 */
	payerBusinessId: uuid.nullable(),
	payerUserId: uuid.nullable(),
	/** Both `null` on a PREPAID escrow nobody has claimed yet; the claim binds them (Decision #197). */
	payeeType: EscrowPayeeType.nullable(),
	payeeId: uuid.nullable(),
	amountCents: minorUnitsPositive,
	/**
	 * The seller's commission, worked out when the escrow is released; `0` until then. Charged on
	 * {@link releasedCents} from {@link feePositionMinor} (`finance.fn_stage_fee_minor`, Decision #764).
	 */
	platformFeeCents: minorUnitsNonNeg,
	/**
	 * The client's service fee held beside {@link amountCents} (3.5%, capped per escrow): debited in the
	 * same hold, and returned with whatever part of the price goes back.
	 */
	clientFeeCents: minorUnitsNonNeg,
	/**
	 * How much of {@link clientFeeCents} the platform earned: all of it on a whole release, pro rata on a
	 * split, `0` on a refund; `null` while it is held.
	 */
	clientFeeEarnedCents: minorUnitsNonNeg.nullable(),
	/** The part of {@link amountCents} released to the payee; `null` until a release or a split settles it. */
	releasedCents: minorUnitsNonNeg.nullable(),
	/**
	 * What this client had already released to this payee in the currency when this one was released:
	 * where its commission starts in the brackets. `null` until it is released.
	 */
	feePositionMinor: minorUnitsNonNeg.nullable(),
	/**
	 * Commission given back with money a ruling or the payee returned after the release.
	 * {@link platformFeeCents} keeps what was first charged, so the platform kept the difference.
	 */
	commissionReturnedCents: minorUnitsNonNeg,
	/**
	 * The whole hold, as debited and as a full refund returns it: {@link amountCents} +
	 * {@link deadlineBonusCents} + {@link clientFeeCents}. GENERATED: never written.
	 */
	holdTotalCents: minorUnitsPositive,
	/**
	 * The deadline bonus held with this escrow (Decision #337, ruling M7 (A); FBP DB13): debited in the
	 * same hold as {@link amountCents}, written once. What became of it is {@link deadlineBonusOutcome}.
	 */
	deadlineBonusCents: minorUnitsNonNeg,
	/**
	 * The instant the approved submission must have been sent before for the bonus to be paid: 00:00
	 * UTC on the day after the due date (Decisions #468 (A), #572). Set whenever a bonus is held
	 * (`ck_escrows_bonus_deadline`); fixed when the escrow is bound to its payee.
	 */
	bonusDeadlineAt: timestamp.nullable(),
	/**
	 * `null` while the bonus is held, `paid` when a release found the deadline met, `refunded` when it
	 * went back to the payer fee-free (`deadline_bonus_refund`). Only with a bonus, and `paid` only on
	 * a released escrow (`ck_escrows_bonus_outcome`).
	 */
	deadlineBonusOutcome: z.enum(["paid", "refunded"]).nullable(),
	currency,
	status: EscrowStatus,
	/**
	 * The snapshot of the conversion that funded this escrow (Decision #435), all `null` on an escrow
	 * held from a balance already in its currency: one {@link fxBase} bought {@link fxRate} of this
	 * escrow's currency at mid-market.
	 */
	fxRate: z.number().nullable(),
	fxBase: currency.nullable(),
	fxAsOf: timestamp.nullable(),
	fxConversionId: uuid.nullable(),
	/** What this escrow cost in {@link fxBase}, margin included: what a refund returns, pro rata. */
	fxSourceMinor: minorUnitsNonNeg.nullable(),
	createdAt: timestamp,
	/** When it was released to the payee — what a consolidated invoice selects its period by. */
	releasedAt: timestamp.nullable(),
	/**
	 * When an unclaimed PREPAID escrow is refunded to its payer (Decision #428): stamped at the hold,
	 * cleared by the claim's bind, never set on a bound escrow (`ck_escrows_expiry_unbound`).
	 */
	expiresAt: timestamp.nullable(),
	/** Held by the From-wallet auto-fund queue (`finance.fn_auto_fund_drain`) rather than by a person. */
	autoFunded: z.boolean(),
});
export type Escrow = z.infer<typeof EscrowSchema>;

/**
 * A row of `finance.client_seller_totals`: what one client has released to one seller in a currency, which
 * is where the seller's next commission starts in the brackets (`finance.fn_fee_position`). Moved by a
 * release only, and read by the seller alone, never by the client or the public (`finance-model.md` §16.5).
 */
export const ClientSellerTotalSchema = z.object({
	clientId: uuid,
	sellerId: uuid,
	currency,
	releasedTotalMinor: minorUnitsNonNeg,
	updatedAt: timestamp,
});
export type ClientSellerTotal = z.infer<typeof ClientSellerTotalSchema>;

/** A row of `finance.payout_splits` — a member's slice of a team escrow release. */
export const PayoutSplitSchema = z.object({
	id: uuid,
	escrowId: uuid,
	memberUserId: uuid,
	amountCents: minorUnits,
	currency,
	createdAt: timestamp,
});
export type PayoutSplit = z.infer<typeof PayoutSplitSchema>;

/** A row of `finance.contribution_agreements` — a team member's basis-point split share (migration 0009). */
export const ContributionAgreementSchema = z.object({
	id: uuid,
	teamId: uuid,
	memberUserId: uuid,
	percentBp: basisPoints,
	/** An immovable stake the rebalancer never touches. */
	held: z.boolean(),
});
export type ContributionAgreement = z.infer<typeof ContributionAgreementSchema>;
// #endregion

// #region FX rates + snapshot
/**
 * A row of `finance.fx_rates` — a historical FX observation. `rate` is the multiplier
 * `amount_quote = amount_base * rate`. Append-only reference data snapshotted onto committed rows.
 */
export const FxRateSchema = z.object({
	id: uuid,
	base: currency,
	quote: currency,
	rate: z.number().positive(),
	asOf: timestamp,
	provider: z.string().max(60),
	createdAt: timestamp,
});
export type FxRate = z.infer<typeof FxRateSchema>;

/**
 * A row of `finance.v_fx_rates_current` (`00003004`; FA C20, Decision #588 flag (a)): the newest
 * {@link FxRateSchema} observation of one `(base, quote)` pair. `FxService` reads its rate table from
 * it in one query, as `anon` (the view is `security_invoker` over the table's public-read policy).
 */
export const FxRateCurrentSchema = FxRateSchema.pick({
	base: true,
	quote: true,
	rate: true,
	asOf: true,
	provider: true,
});
export type FxRateCurrent = z.infer<typeof FxRateCurrentSchema>;

/** The FX snapshot captured on a transaction/escrow at commit (reproducible settlement). */
export const FxSnapshotSchema = z.object({
	fxRate: z.number().nullable(),
	fxBase: currency.nullable(),
	fxAsOf: timestamp.nullable(),
});
export type FxSnapshot = z.infer<typeof FxSnapshotSchema>;

/** What an FX quote prices: a basket checkout, a card escrow lock, or a funding from the wallet. */
export const FxQuotePurpose = z.enum(["checkout", "escrow_lock", "funding"]);
export type FxQuotePurpose = z.infer<typeof FxQuotePurpose>;

/**
 * A row of `finance.fx_quotes` (Decision #435): what {@link toMinor} of {@link toCurrency} costs in
 * {@link fromCurrency} — the mid-market {@link principalMinor} and the margin on it, both truncated —
 * locked until {@link expiresAt} and used at most once.
 */
export const FxConversionQuoteSchema = z.object({
	id: uuid,
	ownerType: FinanceOwnerType,
	ownerId: uuid,
	purpose: FxQuotePurpose,
	refTable: z.enum(["baskets", "project_stages", "tickets", "revisions"]).nullable(),
	refId: uuid.nullable(),
	fromCurrency: currency,
	toCurrency: currency,
	toMinor: minorUnitsPositive,
	principalMinor: minorUnitsPositive,
	spreadBp: z.number().int().min(0).max(2000),
	spreadMinor: minorUnitsNonNeg,
	/** What the payer is charged: principal + margin. */
	fromMinor: minorUnitsPositive,
	/** The platform-base rates of both currencies (`amount_quote = amount_base × rate`). */
	fromRate: z.number().positive(),
	toRate: z.number().positive(),
	/** One {@link fromCurrency} buys this many {@link toCurrency} at mid-market. */
	midRate: z.number().positive(),
	rateAsOf: timestamp,
	rateProvider: z.string().max(120),
	createdBy: uuid,
	createdAt: timestamp,
	expiresAt: timestamp,
	consumedAt: timestamp.nullable(),
});
export type FxConversionQuote = z.infer<typeof FxConversionQuoteSchema>;

/** A `purchase` executes a quote; an `unwind` returns a refunded share of escrow it funded. */
export const FxConversionKind = z.enum(["purchase", "unwind"]);
export type FxConversionKind = z.infer<typeof FxConversionKind>;

/**
 * A row of `finance.fx_conversions` (Decision #435), append-only. {@link rateBase} and {@link midRate}
 * state the pair the purchase's way round on both kinds; an `unwind` has no source wallet, because
 * its money comes out of the refunded escrow ({@link refId}).
 */
export const FxConversionSchema = z.object({
	id: uuid,
	kind: FxConversionKind,
	quoteId: uuid.nullable(),
	parentId: uuid.nullable(),
	ownerType: FinanceOwnerType,
	ownerId: uuid,
	fromWalletId: uuid.nullable(),
	toWalletId: uuid,
	fromCurrency: currency,
	toCurrency: currency,
	fromMinor: minorUnitsPositive,
	principalMinor: minorUnitsPositive,
	spreadBp: z.number().int().min(0),
	spreadMinor: minorUnitsNonNeg,
	toMinor: minorUnitsPositive,
	rateBase: currency,
	midRate: z.number().positive(),
	rateAsOf: timestamp,
	refTable: z.string().max(80).nullable(),
	refId: uuid.nullable(),
	createdAt: timestamp,
});
export type FxConversion = z.infer<typeof FxConversionSchema>;
// #endregion

// #region Balance projection (read model)
/**
 * The three-state balance projection surfaced to the finance surfaces (the wallet read model in
 * `packages/backend/services/finance/live-wallet.ts`): `available` = the wallet's materialised balance
 * less what its active pots earmark (`finance.fn_available_cents`); `locked` = capital in live
 * escrow; `pending` = funds inside the 7-day safety window; `onHold` = contested funds in the Dispute
 * Lockbox. Derived, never stored.
 */
export const WalletBalancesSchema = z.object({
	currency,
	availableCents: minorUnits,
	lockedCents: minorUnitsNonNeg,
	pendingCents: minorUnitsNonNeg,
	onHoldCents: minorUnitsNonNeg,
	lifetimeCents: minorUnitsNonNeg,
});
export type WalletBalances = z.infer<typeof WalletBalancesSchema>;

/**
 * A row of `finance.pending_releases` — one earned credit inside the safety window (Decision #191):
 * an escrow release, team share, fair-exit or seat payout (`escrowId`) or a product sale (`orderId`),
 * exactly one. It reaches the Available balance at `availableAt`; `recoveredCents` is what a lost
 * chargeback took back first. A row frozen by a card dispute (`holdChargebackId`) or a product dispute
 * (`holdDisputeId`) is `on_hold`. Still pending = `amountCents - recoveredCents` while `state` is `pending`.
 */
export const PendingReleaseSchema = z.object({
	id: uuid,
	escrowId: uuid.nullable(),
	orderId: uuid.nullable(),
	walletId: uuid,
	reason: z.string().min(1),
	amountCents: minorUnitsPositive,
	recoveredCents: minorUnitsNonNeg,
	currency,
	releasedAt: timestamp,
	availableAt: timestamp,
	state: FundState,
	maturedAt: timestamp.nullable(),
	transactionId: uuid.nullable(),
	/** The card dispute that last froze this row (Decision #337, ruling M3); kept once it resolves. */
	holdChargebackId: uuid.nullable(),
	/** The product dispute that froze this row (FBP DB21, a buyer's report while the sale clears); kept once it resolves. */
	holdDisputeId: uuid.nullable(),
	createdAt: timestamp,
}).refine((r) => (r.escrowId === null) !== (r.orderId === null), {
	message: "A pending release is keyed to exactly one source: an escrow or an order",
	path: ["escrowId"],
}).refine((r) => r.recoveredCents <= r.amountCents, {
	message: "recoveredCents cannot exceed amountCents",
	path: ["recoveredCents"],
}).refine((r) => r.state !== "on_hold" || r.holdChargebackId !== null || r.holdDisputeId !== null, {
	message: "A row on hold names the dispute that froze it: a card dispute or a product dispute",
	path: ["holdChargebackId"],
});
export type PendingRelease = z.infer<typeof PendingReleaseSchema>;
// #endregion
