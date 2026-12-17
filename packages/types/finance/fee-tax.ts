/**
 * The tax inside the platform's own fees (LEGAL_COMPLIANCE LG8, Decisions #626, #649): the rows of
 * `finance.fee_taxes`, what the `finance-fee-tax` job claims and records, and a wallet owner's monthly
 * fee statement. The fees are TAX-INCLUSIVE (#626 (A)): the seller's stage commission and a product line's
 * commission stay the figures they are, and where tax is due on one it sits inside it, so no payout,
 * preview or claim changes. Behind `platform_fee_tax_enabled`, a platform param seeded off (⚖️ E2.23);
 * the product tax code is `platform_fee_tax_code`, seeded unset (a legal classification, never
 * guessed). Zero drift with `00000017_tables_finance.sql` is enforced by `fee-tax.contract.test.ts`.
 */
import { z } from "zod";

// #region The switches
/** The platform param that switches the tax inside the platform's fees on (LG8). Off until counsel rules. */
export const PLATFORM_FEE_TAX_PARAM = "platform_fee_tax_enabled";
/** The platform param naming the Stripe product tax code the fees are calculated under; seeded unset. */
export const PLATFORM_FEE_TAX_CODE_PARAM = "platform_fee_tax_code";
// #endregion

// #region Vocabularies
/** A charge (a fee earned) or a reversal (a fee given back). */
export const FEE_TAX_KINDS = ["charge", "reversal"] as const;
export const FeeTaxKindSchema = z.enum(FEE_TAX_KINDS);
export type FeeTaxKind = z.infer<typeof FeeTaxKindSchema>;

/** Which fee: an escrow's stage commission, a product line's commission, or a promotion's clicks. */
export const FEE_TAX_SOURCES = ["escrow", "order_line", "promotion"] as const;
export const FeeTaxSourceSchema = z.enum(FEE_TAX_SOURCES);
export type FeeTaxSource = z.infer<typeof FeeTaxSourceSchema>;

/**
 * Where a fee's tax stands: `requested` (the job owes Stripe a calculation), `recorded` (tax is inside
 * it), `not_due` (Stripe returned none: no registration there, zero rated, or a reverse charge), or
 * `unlocated` (its customer has no billing country, so nothing could be calculated).
 */
export const FEE_TAX_STATES = ["requested", "recorded", "not_due", "unlocated"] as const;
export const FeeTaxStateSchema = z.enum(FEE_TAX_STATES);
export type FeeTaxState = z.infer<typeof FeeTaxStateSchema>;
// #endregion

// #region The row
/** One row of `finance.fee_taxes`, every column (camelCase). */
export const FeeTaxRowSchema = z.object({
	id: z.string().uuid(),
	kind: FeeTaxKindSchema,
	chargeId: z.string().uuid().nullable(),
	source: FeeTaxSourceSchema,
	escrowId: z.string().uuid().nullable(),
	orderLineId: z.string().uuid().nullable(),
	promotionChargeId: z.string().uuid().nullable(),
	customerKind: z.enum(["person", "team"]),
	customerId: z.string().uuid(),
	currency: z.string().regex(/^[A-Z]{3}$/),
	feeMinor: z.number().int().positive(),
	state: FeeTaxStateSchema,
	taxMinor: z.number().int().min(0),
	ratePercent: z.number().nullable(),
	jurisdiction: z.string().nullable(),
	reverseCharge: z.boolean(),
	taxCode: z.string().nullable(),
	calculationRef: z.string().nullable(),
	customerCountry: z.string().length(2).nullable(),
	customerTaxId: z.string().nullable(),
	requestedAt: z.string(),
	recordedAt: z.string().nullable(),
	attempts: z.number().int().min(0),
	nextAttemptAt: z.string(),
	lastError: z.string().nullable(),
});
export type FeeTaxRow = z.infer<typeof FeeTaxRowSchema>;
// #endregion

// #region The job
/** A fee's customer as `finance.fn_fee_tax_customer` locates them (nulls where nothing is held). */
export const FeeTaxCustomerSchema = z.object({
	country: z.string().nullable(),
	state: z.string().nullable().optional(),
	city: z.string().nullable().optional(),
	postcode: z.string().nullable().optional(),
	line1: z.string().nullable().optional(),
	taxId: z.string().nullable().optional(),
});
export type FeeTaxCustomer = z.infer<typeof FeeTaxCustomerSchema>;

/** One charge the job claimed (`finance.claim_fee_taxes`). */
export const FeeTaxClaimSchema = z.object({
	id: z.string().uuid(),
	fee_minor: z.number().int().positive(),
	currency: z.string(),
	customer_kind: z.enum(["person", "team"]),
	customer_id: z.string().uuid(),
	customer: FeeTaxCustomerSchema,
	attempt: z.number().int().min(1),
});
export type FeeTaxClaim = z.infer<typeof FeeTaxClaimSchema>;

/** What `finance.claim_fee_taxes` answers: the tax code in force (or none) and the claims. */
export const FeeTaxClaimsSchema = z.object({
	tax_code: z.string().nullable(),
	claims: z.array(FeeTaxClaimSchema),
});
export type FeeTaxClaims = z.infer<typeof FeeTaxClaimsSchema>;

/** What one run of the `finance-fee-tax` job did. */
export interface FeeTaxSweep {
	claimed: number;
	recorded: number;
	notDue: number;
	unlocated: number;
	failed: number;
	/** Set when nothing could be claimed: no product tax code has been chosen yet. */
	skipped?: "tax_code_missing";
}
// #endregion

// #region The statement
/** One fee on a statement: a charge, or a fee given back (negative). */
export interface FeeStatementRow {
	id: string;
	kind: FeeTaxKind;
	at: string;
	what: string | null;
	source: FeeTaxSource;
	currency: string;
	feeMinor: number;
	taxMinor: number;
	ratePercent: number | null;
	jurisdiction: string | null;
	reverseCharge: boolean;
	state: FeeTaxState;
}

/** One wallet owner's fees for one month, with the tax inside each. */
export interface FeeStatement {
	ownerType: string;
	ownerId: string;
	/** `YYYY-MM`, in UTC. */
	month: string;
	/** Whether `platform_fee_tax_enabled` is on. */
	enabled: boolean;
	rows: FeeStatementRow[];
	totals: { currency: string; feeMinor: number; taxMinor: number; netMinor: number }[];
}

/** `finance.get_fee_statement` as stored (snake_case). */
export const FeeStatementRowSchema = z
	.object({
		owner_type: z.string(),
		owner_id: z.string().uuid(),
		month: z.string().regex(/^\d{4}-\d{2}$/),
		enabled: z.boolean(),
		rows: z.array(z.object({
			id: z.string().uuid(),
			kind: FeeTaxKindSchema,
			at: z.string(),
			what: z.string().nullable(),
			source: FeeTaxSourceSchema,
			currency: z.string(),
			fee_minor: z.number().int(),
			tax_minor: z.number().int(),
			rate_percent: z.number().nullable(),
			jurisdiction: z.string().nullable(),
			reverse_charge: z.boolean(),
			state: FeeTaxStateSchema,
		})),
		totals: z.array(z.object({
			currency: z.string(),
			fee_minor: z.number().int(),
			tax_minor: z.number().int(),
			net_minor: z.number().int(),
		})),
	})
	.transform((row): FeeStatement => ({
		ownerType: row.owner_type,
		ownerId: row.owner_id,
		month: row.month,
		enabled: row.enabled,
		rows: row.rows.map((r) => ({
			id: r.id,
			kind: r.kind,
			at: r.at,
			what: r.what,
			source: r.source,
			currency: r.currency,
			feeMinor: r.fee_minor,
			taxMinor: r.tax_minor,
			ratePercent: r.rate_percent,
			jurisdiction: r.jurisdiction,
			reverseCharge: r.reverse_charge,
			state: r.state,
		})),
		totals: row.totals.map((t) => ({
			currency: t.currency,
			feeMinor: t.fee_minor,
			taxMinor: t.tax_minor,
			netMinor: t.net_minor,
		})),
	}));

/** A statement's month in the address: `YYYY-MM`. */
export const FeeStatementMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
// #endregion
