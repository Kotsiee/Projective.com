import { z } from "zod";
import { uuid } from "./common.ts";
import { PlanCode, type SubscriptionState, type SubscriptionSubject } from "./plans.ts";
import { PricingCycle } from "./pricing.ts";

/**
 * Buying a plan (SBP S4; Decision #252 (f), #618): Stripe Billing Checkout, card only, recurring — the
 * platform's own revenue, never a wallet debit. This file holds the request and response contracts of
 * `POST /api/finance/subscriptions/checkout` and `…/portal`, the metadata every plan Checkout stamps
 * on its session and subscription, and the pure reading of a Stripe subscription's status as a
 * `finance.subscription_state`.
 */

// #region Metadata
/**
 * The keys a plan Checkout stamps on its Session and (through `subscription_data.metadata`) on the
 * subscription it makes. The webhook acts only on an object carrying them; the door still re-reads the
 * subscription from Stripe and checks the subject against the Customer it was sold to.
 */
export const PLAN_CHECKOUT_METADATA = {
	subjectType: "projective_subject_type",
	subjectId: "projective_subject_id",
	planId: "projective_plan_id",
	cycle: "projective_cycle",
} as const;
// #endregion

// #region Requests
/**
 * Who a plan is bought for: the caller in person (`personal`, no id: the session names them), or a
 * team, business or enterprise by id. The server decides whether the caller may bill it.
 */
export const PlanCheckoutSubjectSchema = z.discriminatedUnion("type", [
	z.object({ type: z.literal("personal") }),
	z.object({ type: z.enum(["team", "business", "enterprise"]), id: uuid }),
]);
export type PlanCheckoutSubject = z.infer<typeof PlanCheckoutSubjectSchema>;

/** `POST /api/finance/subscriptions/checkout`. */
export const PlanCheckoutInputSchema = z.object({
	planCode: PlanCode,
	cycle: PricingCycle,
	subject: PlanCheckoutSubjectSchema,
});
export type PlanCheckoutInput = z.infer<typeof PlanCheckoutInputSchema>;

/** `POST /api/finance/subscriptions/portal`: the Stripe customer portal for the subject's plan. */
export const PlanPortalInputSchema = z.object({ subject: PlanCheckoutSubjectSchema });
export type PlanPortalInput = z.infer<typeof PlanPortalInputSchema>;

/** Either route's answer: the Stripe-hosted page to send the browser to. */
export const PlanRedirectSchema = z.object({ url: z.string().url().max(2000) });
export type PlanRedirect = z.infer<typeof PlanRedirectSchema>;

/** The finance subject a checkout subject is held as: a person's plan is a `user` subscription. */
export function subscriptionSubjectOf(subject: PlanCheckoutSubject): SubscriptionSubject {
	return subject.type === "personal" ? "user" : subject.type;
}
// #endregion

// #region Stripe status
/**
 * A Stripe subscription status as `finance.subscription_state`, or `null` for one that holds nothing
 * yet (`incomplete`: the first payment has not gone through; the door records no subscription for it).
 * `unpaid` (every retry failed) keeps its row as `past_due`, so `fn_active_plan`'s grace still runs out
 * on it; `incomplete_expired` never started and reads `expired`.
 */
export function subscriptionStateOfStripe(status: string): SubscriptionState | null {
	switch (status) {
		case "trialing":
			return "trialing";
		case "active":
			return "active";
		case "past_due":
		case "unpaid":
			return "past_due";
		case "paused":
			return "paused";
		case "canceled":
			return "cancelled";
		case "incomplete_expired":
			return "expired";
		default:
			return null;
	}
}
// #endregion
