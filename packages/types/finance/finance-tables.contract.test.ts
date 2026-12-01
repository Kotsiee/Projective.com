/**
 * The finance row schemas against the tables that store them (FINANCE_AUDIT Z1/Z2, SV1).
 *
 * Every `finance.*` table in `00000017_tables_finance.sql` either has a row schema here, compared
 * column for key, or is named in {@link PROJECTION_ONLY} with the reason it has none. A new column
 * with no Zod key, a Zod key with no column, and a new table in neither list each fail.
 */
import { assertEquals } from "@std/assert";
import type { z } from "zod";
import { columnDrift, readRepoFile, tableColumns } from "../core/table-contract.ts";
import {
	ChargebackSchema,
	IdempotencyKeySchema,
	InvoiceLineItemSchema,
	InvoiceSchema,
	StatementSchema,
} from "./billing.ts";
import {
	AllowanceLedgerEntrySchema,
	AllowancePeriodSchema,
	EntitlementGrantSchema,
	PlanEntitlementSchema,
} from "./entitlements.ts";
import {
	ContributionAgreementSchema,
	EscrowSchema,
	FxConversionQuoteSchema,
	FxConversionSchema,
	FxRateSchema,
	PayoutSplitSchema,
	PendingReleaseSchema,
	TransactionSchema,
	WalletSchema,
} from "./ledger.ts";
import { JournalAccountSchema, JournalEntrySchema, JournalLineSchema } from "./journal.ts";
import {
	DepositRuleSchema,
	IncomeSmoothingSchema,
	PaymentMethodSchema,
	PayoutScheduleSchema,
	PotMovementSchema,
	WalletPotSchema,
} from "./methods.ts";
import {
	CardRefundSchema,
	InboundPaymentSchema,
	PayoutAccountSchema,
	PayoutSchema,
} from "./payments.ts";
import {
	NegotiatedRateSchema,
	PlanPriceSchema,
	PlanSchema,
	StandingCommissionTierSchema,
	SubscriptionEventSchema,
	SubscriptionInvoiceSchema,
	SubscriptionSchema,
} from "./plans.ts";
import {
	LedgerAuditSchema,
	SpendApprovalSchema,
	SpendingLimitSchema,
	SplitRuleSchema,
	VaultPermissionSchema,
} from "./vault.ts";
import { VerificationCaseSchema } from "./verification.ts";
import { AmlSignalSchema } from "./aml-signals.ts";
import { TaxCalculationSchema } from "./checkout-tax.ts";
import { FeeTaxRowSchema } from "./fee-tax.ts";
import {
	StripeBalanceSnapshotSchema,
	StripeReconciliationItemSchema,
	StripeReconciliationRunSchema,
} from "./stripe-reconciliation.ts";

const SQL = readRepoFile("supabase/migrations/00000017_tables_finance.sql");

interface RowContract {
	schema: z.ZodObject;
	derived?: readonly string[];
	rename?: Readonly<Record<string, string>>;
	omitted?: readonly string[];
}

/** Each finance table with a row schema. Allowlist entries say why the two sides differ. */
const ROWS: Readonly<Record<string, RowContract>> = {
	"finance.wallets": { schema: WalletSchema },
	"finance.transactions": { schema: TransactionSchema },
	"finance.fx_quotes": { schema: FxConversionQuoteSchema },
	"finance.fx_conversions": { schema: FxConversionSchema },
	"finance.escrows": { schema: EscrowSchema },
	"finance.payout_accounts": { schema: PayoutAccountSchema },
	"finance.invoices": { schema: InvoiceSchema },
	"finance.plans": { schema: PlanSchema },
	"finance.plan_prices": { schema: PlanPriceSchema },
	"finance.subscriptions": { schema: SubscriptionSchema },
	"finance.spending_limits": { schema: SpendingLimitSchema },
	"finance.invoice_line_items": { schema: InvoiceLineItemSchema },
	"finance.contribution_agreements": { schema: ContributionAgreementSchema },
	"finance.payout_splits": { schema: PayoutSplitSchema },
	"finance.fx_rates": { schema: FxRateSchema },
	"finance.verification_cases": { schema: VerificationCaseSchema },
	// The column is spelled `last4`, not `last_4`.
	"finance.payment_methods": { schema: PaymentMethodSchema, rename: { last4: "last4" } },
	"finance.deposit_rules": { schema: DepositRuleSchema },
	"finance.payout_schedules": { schema: PayoutScheduleSchema },
	"finance.income_smoothing": { schema: IncomeSmoothingSchema },
	"finance.wallet_pots": { schema: WalletPotSchema },
	"finance.pot_movements": { schema: PotMovementSchema },
	"finance.vault_permissions": { schema: VaultPermissionSchema },
	"finance.split_rules": { schema: SplitRuleSchema },
	"finance.spend_approvals": { schema: SpendApprovalSchema },
	"finance.ledger_audit": { schema: LedgerAuditSchema },
	"finance.payouts": { schema: PayoutSchema },
	"finance.statements": { schema: StatementSchema },
	"finance.chargebacks": { schema: ChargebackSchema },
	"finance.card_refunds": { schema: CardRefundSchema },
	"finance.idempotency_keys": { schema: IdempotencyKeySchema },
	"finance.plan_entitlements": { schema: PlanEntitlementSchema },
	"finance.subscription_events": { schema: SubscriptionEventSchema },
	"finance.subscription_invoices": { schema: SubscriptionInvoiceSchema },
	"finance.entitlement_grants": { schema: EntitlementGrantSchema },
	"finance.standing_commission_tiers": { schema: StandingCommissionTierSchema },
	"finance.negotiated_rates": { schema: NegotiatedRateSchema },
	"finance.allowance_periods": { schema: AllowancePeriodSchema },
	"finance.allowance_ledger": { schema: AllowanceLedgerEntrySchema },
	"finance.pending_releases": { schema: PendingReleaseSchema },
	"finance.inbound_payments": { schema: InboundPaymentSchema },
	"finance.aml_signals": { schema: AmlSignalSchema },
	"finance.tax_calculations": { schema: TaxCalculationSchema },
	"finance.fee_taxes": { schema: FeeTaxRowSchema },
	"finance.stripe_reconciliation_runs": { schema: StripeReconciliationRunSchema },
	"finance.stripe_balance_snapshots": { schema: StripeBalanceSnapshotSchema },
	"finance.stripe_reconciliation_items": { schema: StripeReconciliationItemSchema },
	"finance.journal_accounts": { schema: JournalAccountSchema },
	"finance.journal_entries": { schema: JournalEntrySchema },
	"finance.journal_lines": { schema: JournalLineSchema },
};

/**
 * The finance tables with no row schema: each is read through a definer RPC whose payload is a
 * projection (`disputes.ts`, `basket.ts`, `buyer.ts`, `order.ts`, `payments.ts`), so there is no
 * row shape crossing the boundary to mirror.
 */
const PROJECTION_ONLY: readonly string[] = [
	"finance.disputes",
	"finance.dispute_messages",
	"finance.dispute_evidence",
	"finance.dispute_offers",
	"finance.dispute_vaults",
	"finance.ratings",
	"finance.promo_codes",
	"finance.baskets",
	"finance.basket_items",
	"finance.saved_cards",
	"finance.orders",
	"finance.order_lines",
	"finance.buyer_details",
	"finance.processor_customers",
];

Deno.test("every finance table has a row schema or is named as projection-only", () => {
	const declared = [...SQL.matchAll(/^CREATE TABLE (finance\.[a-z_]+)/gm)].map((m) => m[1]).sort();
	assertEquals(declared, [...Object.keys(ROWS), ...PROJECTION_ONLY].sort());
});

for (const [table, contract] of Object.entries(ROWS)) {
	Deno.test(`${table} ⇄ its row schema: zero drift`, () => {
		const drift = columnDrift(
			tableColumns(SQL, table),
			Object.keys(contract.schema.shape),
			contract,
		);
		assertEquals(drift, { missingKeys: [], extraKeys: [], staleAllowlist: [] });
	});
}
