import { z } from "zod";
import { currency, minorUnitsNonNeg } from "./common.ts";
import {
	EntitlementKey,
	EntitlementKind,
	EntitlementScaling,
	PlanEntitlementSchema,
} from "./entitlements.ts";
import {
	BillingInterval,
	PlanAudience,
	PlanPriceInterval,
	PlanPriceSchema,
	PlanSchema,
	PlanTier,
} from "./plans.ts";

/**
 * The public plan catalogue — what `finance.get_public_plan_catalogue()` (`00001220` §8) returns to
 * a guest or a signed-in caller: every public plan, audience then `sort_order`, each with its active
 * prices (monthly then annual, SBP S2) and its entitlements (SBP S1, audits/subscriptions.md L13). It is a
 * catalogue and nothing more: no plan id, no Stripe Price, and nothing about a subscription, a grant
 * or a subject. Prices are GBP minor units, never converted at rest; a page renders them through
 * `MoneyView` from that origin. An interval with no price, or a `null` one, is not offered.
 *
 * Its own file because `entitlements.ts` already imports `plans.ts`: a plan schema that picks from
 * `PlanEntitlementSchema` inside `plans.ts` would be an import cycle.
 */

// #region RPC payload (snake_case, straight from jsonb_build_object)
/** One entitlement of a catalogue plan, as the RPC returns it. */
export const PublicPlanEntitlementRowSchema = z.object({
	entitlement_key: EntitlementKey,
	kind: EntitlementKind,
	limit_value: z.number().int().min(0).nullable(),
	is_unlimited: z.boolean(),
	flag_value: z.boolean(),
	scaling: EntitlementScaling,
	multiplier_bp: z.number().int().min(0),
});
export type PublicPlanEntitlementRow = z.infer<typeof PublicPlanEntitlementRowSchema>;

/** One active price of a catalogue plan, as the RPC returns it. */
export const PublicPlanPriceRowSchema = z.object({
	billing_interval: PlanPriceInterval,
	price_cents: minorUnitsNonNeg.nullable(),
	currency,
});
export type PublicPlanPriceRow = z.infer<typeof PublicPlanPriceRowSchema>;

/** One catalogue plan, as the RPC returns it. */
export const PublicPlanRowSchema = z.object({
	code: z.string().min(1).max(60),
	label: z.string().min(1).max(80),
	audience: PlanAudience,
	tier: PlanTier,
	price_cents: minorUnitsNonNeg.nullable(),
	currency,
	billing_interval: BillingInterval,
	is_custom_priced: z.boolean(),
	per_seat_cents: minorUnitsNonNeg.nullable(),
	included_seats: z.number().int().min(0).nullable(),
	pricing_note: z.string().nullable(),
	prices: z.array(PublicPlanPriceRowSchema),
	entitlements: z.array(PublicPlanEntitlementRowSchema),
});
export type PublicPlanRow = z.infer<typeof PublicPlanRowSchema>;

/** The whole RPC payload: a JSON array, already in display order. */
export const PublicPlanCatalogueRowSchema = z.array(PublicPlanRowSchema);
export type PublicPlanCatalogueRow = z.infer<typeof PublicPlanCatalogueRowSchema>;
// #endregion

// #region The catalogue (camelCase)
/** One entitlement of a catalogue plan: a `finance.plan_entitlements` row without its ids or note. */
export const PublicPlanEntitlementSchema = PlanEntitlementSchema.pick({
	entitlementKey: true,
	kind: true,
	limitValue: true,
	isUnlimited: true,
	flagValue: true,
	scaling: true,
	multiplierBp: true,
});
export type PublicPlanEntitlement = z.infer<typeof PublicPlanEntitlementSchema>;

/** One active price of a catalogue plan: a `finance.plan_prices` row without its ids or Stripe Price. */
export const PublicPlanPriceSchema = PlanPriceSchema.pick({
	billingInterval: true,
	priceCents: true,
	currency: true,
});
export type PublicPlanPrice = z.infer<typeof PublicPlanPriceSchema>;

/** One public plan: a `finance.plans` row's public facts and its entitlements. */
export const PublicPlanSchema = PlanSchema.pick({
	code: true,
	label: true,
	audience: true,
	tier: true,
	priceCents: true,
	currency: true,
	billingInterval: true,
	isCustomPriced: true,
	perSeatCents: true,
	includedSeats: true,
	pricingNote: true,
}).extend({
	/** The active prices, monthly then annual; at most one per interval. */
	prices: z.array(PublicPlanPriceSchema),
	entitlements: z.array(PublicPlanEntitlementSchema),
});
export type PublicPlan = z.infer<typeof PublicPlanSchema>;

/** Every public plan, audience then `sort_order`, the order the RPC returns. */
export const PublicPlanCatalogueSchema = z.array(PublicPlanSchema);
export type PublicPlanCatalogue = z.infer<typeof PublicPlanCatalogueSchema>;
// #endregion

// #region Mapper
/** One parsed RPC plan → the catalogue's shape. */
export function toPublicPlan(row: PublicPlanRow): PublicPlan {
	return {
		code: row.code,
		label: row.label,
		audience: row.audience,
		tier: row.tier,
		priceCents: row.price_cents,
		currency: row.currency.trim().toUpperCase(),
		billingInterval: row.billing_interval,
		isCustomPriced: row.is_custom_priced,
		perSeatCents: row.per_seat_cents,
		includedSeats: row.included_seats,
		pricingNote: row.pricing_note,
		prices: row.prices.map((price) => ({
			billingInterval: price.billing_interval,
			priceCents: price.price_cents,
			currency: price.currency.trim().toUpperCase(),
		})),
		entitlements: row.entitlements.map((entitlement) => ({
			entitlementKey: entitlement.entitlement_key,
			kind: entitlement.kind,
			limitValue: entitlement.limit_value,
			isUnlimited: entitlement.is_unlimited,
			flagValue: entitlement.flag_value,
			scaling: entitlement.scaling,
			multiplierBp: entitlement.multiplier_bp,
		})),
	};
}

/**
 * The RPC payload → the catalogue, or `null` when it is outside the SSOT (a service answers that as
 * unavailable rather than drawing a partial price list). The order is the RPC's.
 */
export function parsePublicPlanCatalogue(payload: unknown): PublicPlanCatalogue | null {
	const parsed = PublicPlanCatalogueRowSchema.safeParse(payload);
	return parsed.success ? parsed.data.map(toPublicPlan) : null;
}
// #endregion
