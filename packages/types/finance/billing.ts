import { z } from "zod";
import {
	currency,
	FinanceOwnerType,
	minorUnits,
	minorUnitsNonNeg,
	minorUnitsPositive,
	timestamp,
	uuid,
} from "./common.ts";

/**
 * finance billing — invoices, invoice line items, monthly statements, and chargebacks (platform
 * disputes live in `disputes.ts`, Decision #212).
 * Mirrors the EXISTING `finance.invoices`/`invoice_line_items` (migration 0009) plus the
 * additive `finance.statements` + `finance.chargebacks` (migration 20260723094000).
 *
 * Refunds & chargebacks are recorded as NEGATIVE-direction `finance.transactions` with canonical
 * `reason` codes (`escrow_refund`, `fair_exit_refund`, `refund`, `chargeback`); {@link ChargebackSchema}
 * tracks the Stripe dispute case those lines reference.
 */

// #region Invoices (existing)
/** Per-payout vs consolidated monthly billing. */
export const InvoiceType = z.enum(["per_stage", "consolidated_monthly"]);
export type InvoiceType = z.infer<typeof InvoiceType>;

/** `finance.invoices.status`. */
export const InvoiceStatus = z.enum(["draft", "issued", "paid", "overdue", "void"]);
export type InvoiceStatus = z.infer<typeof InvoiceStatus>;

/** A row of `finance.invoices`. */
export const InvoiceSchema = z.object({
	id: uuid,
	projectStageId: uuid.nullable(),
	issueToBusinessId: uuid,
	/** `null`: issued by the platform — every consolidated invoice (PRODUCT_SPEC §Escrow, Wallets & Finance #4). */
	issueFromProfile: uuid.nullable(),
	invoiceType: InvoiceType,
	billingPeriodStart: timestamp.nullable(),
	billingPeriodEnd: timestamp.nullable(),
	/** The invoice's figure — its total; `0` on a month that only bought on account. */
	amountCents: minorUnitsNonNeg,
	subtotalCents: minorUnitsNonNeg,
	platformFeeCents: minorUnitsNonNeg,
	taxCents: minorUnitsNonNeg,
	totalCents: minorUnitsNonNeg,
	currency,
	status: InvoiceStatus,
	dueDate: timestamp.nullable(),
	paidAt: timestamp.nullable(),
	pdfFileId: uuid.nullable(),
	createdAt: timestamp,
	/** What was owed — the period's on-account credit; settled when `status` is `paid`. */
	amountDueCents: minorUnitsNonNeg,
});
export type Invoice = z.infer<typeof InvoiceSchema>;

/** A row of `finance.invoice_line_items`. */
export const InvoiceLineItemSchema = z.object({
	id: uuid,
	invoiceId: uuid,
	/** `service_fee` is the part of the client's service fee an escrow's release earned. */
	refType: z.enum([
		"escrow",
		"bonus",
		"service_fee",
		"platform_fee",
		"refund",
		"tax",
		"on_account",
	]),
	refId: uuid.nullable(),
	description: z.string().max(400),
	amountCents: minorUnits,
	currency,
	/**
	 * A line paid through an FX conversion (Decision #435) is stated in the invoice's currency at its
	 * pinned figure, beside what it was priced at: {@link originMinor} of {@link originCurrency}, one
	 * unit of the invoice's currency buying {@link fxRate} of it. All `null` otherwise.
	 */
	originMinor: minorUnitsNonNeg.nullable(),
	originCurrency: currency.nullable(),
	fxRate: z.number().positive().nullable(),
	fxAsOf: timestamp.nullable(),
});
export type InvoiceLineItem = z.infer<typeof InvoiceLineItemSchema>;
// #endregion

// #region Auto-funding (PRODUCT_SPEC §Escrow, Wallets & Finance #4)
/**
 * What happens when a business project's ticket enters Needs funding —
 * `org.business_profiles.auto_fund_mode`, overridden per project by `projects.auto_fund_override`.
 */
export const AutoFundMode = z.enum(["off", "add_to_basket", "from_wallet"]);
export type AutoFundMode = z.infer<typeof AutoFundMode>;
// #endregion

// #region Statements (additive)
/** `finance.statement_status`. */
export const StatementStatus = z.enum(["draft", "issued", "final"]);
export type StatementStatus = z.infer<typeof StatementStatus>;

/**
 * A row of `finance.statements` — the monthly consolidated statement (30-day window, issued on the
 * 1st). Complements per-payout {@link InvoiceSchema} billing lines.
 */
export const StatementSchema = z.object({
	id: uuid,
	ownerType: FinanceOwnerType,
	ownerId: uuid,
	periodStart: timestamp,
	periodEnd: timestamp,
	currency,
	openingBalanceCents: minorUnits,
	closingBalanceCents: minorUnits,
	totalInCents: minorUnitsNonNeg,
	totalOutCents: minorUnitsNonNeg,
	totalFeesCents: minorUnitsNonNeg,
	status: StatementStatus,
	pdfFileId: uuid.nullable(),
	issuedAt: timestamp.nullable(),
	createdAt: timestamp,
});
export type Statement = z.infer<typeof StatementSchema>;
// #endregion

// #region Chargebacks (additive)
/** `finance.chargeback_status`. */
export const ChargebackStatus = z.enum(["opened", "under_review", "won", "lost", "refunded"]);
export type ChargebackStatus = z.infer<typeof ChargebackStatus>;

/** A row of `finance.chargebacks` — a Stripe dispute the negative ledger line references. */
export const ChargebackSchema = z.object({
	id: uuid,
	walletId: uuid.nullable(),
	transactionId: uuid.nullable(),
	escrowId: uuid.nullable(),
	/** Stripe dispute id (placeholder XXXX-XXXX in docs). */
	providerRef: z.string().max(200).nullable(),
	amountCents: minorUnitsPositive,
	currency,
	status: ChargebackStatus,
	reason: z.string().max(400).nullable(),
	openedAt: timestamp,
	resolvedAt: timestamp.nullable(),
	/**
	 * On a LOST dispute, the part of the clawback the payer's wallet could not cover: the platform's
	 * loss, recorded rather than forced into a negative balance. 0 until the case is lost.
	 */
	unrecoveredCents: minorUnitsNonNeg,
	createdAt: timestamp,
	/** When Stripe withdrew the disputed funds from the platform balance (`charge.dispute.funds_withdrawn`). */
	fundsWithdrawnAt: timestamp.nullable(),
	/** When Stripe reinstated them (`charge.dispute.funds_reinstated`). Neither moves the ledger. */
	fundsReinstatedAt: timestamp.nullable(),
	/**
	 * What a human must know about the resolution: a dispute closed before it was reported opened, or
	 * an escrow left `disputed` because its ticket was funded again meanwhile. `null` normally.
	 */
	resolutionNote: z.string().max(4000).nullable(),
	/**
	 * The PaymentIntent of the disputed charge (`pi_…`), so a card refund of that payment sees an open
	 * case (FBP MR3). `null` for a charge Projective did not create.
	 */
	paymentIntent: z.string().regex(/^pi_[A-Za-z0-9_]{1,250}$/).nullable(),
});
export type Chargeback = z.infer<typeof ChargebackSchema>;
// #endregion

// #region Idempotency (system table — backend-only)
/**
 * A row of `finance.idempotency_keys` — the retry-safety record every money-mutating operation
 * presents so a replay returns the stored result instead of re-executing. Definer/service-only in the
 * DB (never crosses the client boundary); the shape is the SSOT for the backend money services.
 */
export const IdempotencyKeySchema = z.object({
	key: z.string().min(1).max(200),
	scope: z.string().min(1).max(120),
	requestHash: z.string().max(200),
	status: z.enum(["in_progress", "succeeded", "failed"]),
	response: z.record(z.string(), z.unknown()).nullable(),
	createdAt: timestamp,
	expiresAt: timestamp.nullable(),
});
export type IdempotencyKey = z.infer<typeof IdempotencyKeySchema>;
// #endregion
