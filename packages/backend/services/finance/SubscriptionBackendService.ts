import {
	PLAN_CHECKOUT_METADATA,
	type PlanCheckoutInput,
	type PlanCheckoutSubject,
	type PlanPortalInput,
	type PlanRedirect,
	pricingHref,
} from "@projective/types/finance";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { serverEnv } from "../../core/env.ts";
import { getStripe, isPaymentsLive, stripeIdempotencyKey } from "../../core/stripe.ts";
import { getServiceClient, getUserClient } from "../../core/supabase.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import { refusalOf } from "./live-payments.ts";
import { moneyWritesLive, refuseUnlessMoneyLive } from "./money-gate.ts";

/**
 * SubscriptionBackendService — buying and managing a plan (SBP S4; Decision #252 (f), #618).
 *
 * A plan is the platform's own revenue, bought through Stripe Billing Checkout by card, recurring, and
 * never debited from a wallet. {@link SubscriptionBackendService.startCheckout} asks the database who may
 * buy what (`finance.begin_plan_checkout`, in the caller's JWT), pairs the subject's billing owner with a
 * Stripe Customer the first time, and opens a Checkout Session whose metadata names the subject, plan
 * and cycle. Nothing is recorded here: the subscription exists in Projective only once the webhook has
 * re-read it from Stripe (`subscription-events.ts` → `finance.apply_subscription_event`).
 * {@link SubscriptionBackendService.portal} opens the Stripe customer portal for a plan Stripe already
 * bills: cancel, change plan (a downgrade waits for the period end, as the portal is configured), change
 * card.
 *
 * Refusals keep their database meaning: 401 signed out, 403 cannot bill this subject, 422 a plan the
 * subject cannot buy, 409 already on it or a plan that changes in the portal, 503 a plan whose Stripe
 * Price is not set up (or payments are off in this environment).
 */

// #region Helpers
type Row = Record<string, unknown>;

/** The database's subject arguments for a checkout subject. */
function subjectArgs(
	subject: PlanCheckoutSubject,
): { p_subject_type: string; p_subject_id: string | null } {
	return subject.type === "personal"
		? { p_subject_type: "personal", p_subject_id: null }
		: { p_subject_type: subject.type, p_subject_id: subject.id };
}

/** A typed `55000` refusal's DETAIL marker (`already_on_plan`, `change_in_portal`, `not_on_sale`, …). */
function detailOf(error: { details?: string | null }): string | null {
	const detail = (error.details ?? "").trim();
	return /^[a-z_]{3,40}$/.test(detail) ? detail : null;
}

/** A door's refusal as a ServiceResult, `not_on_sale` read as 503 (nothing a buyer can do about it). */
function refused<T>(
	error: { code?: string; message: string; details?: string | null },
	label: string,
): ServiceResult<T> {
	const reason = detailOf(error);
	const refusal = refusalOf(error, label);
	const status = reason === "not_on_sale" ? 503 : refusal.status;
	return fail(status, {
		message: refusal.message,
		errors: refusal.errors,
		details: reason ? { reason } : refusal.details,
	});
}

function text(value: unknown): string | null {
	return typeof value === "string" && value.length > 0 ? value : null;
}

/** The plan audience a checkout subject shops from. */
function audienceOf(subject: PlanCheckoutSubject): string {
	return subject.type === "personal" ? "individual" : subject.type;
}

/** Portal configuration ids by audience, per isolate: `scripts/stripe-plan-prices.ts` keeps one each. */
const portalConfigurations = new Map<string, string>();

/**
 * The customer-portal configuration for an audience (metadata `projective_audience`), so a subscriber
 * can switch only between their own audience's plans. `null` when none is set up: Stripe then uses the
 * account's default configuration.
 */
async function portalConfigurationFor(
	stripe: ReturnType<typeof getStripe>,
	audience: string,
): Promise<string | null> {
	const known = portalConfigurations.get(audience);
	if (known) return known;
	const list = await stripe.billingPortal.configurations.list({ active: true, limit: 100 });
	for (const config of list.data) {
		const tag = config.metadata?.projective_audience;
		if (tag) portalConfigurations.set(tag, config.id);
	}
	return portalConfigurations.get(audience) ?? null;
}

/** Where Stripe sends the buyer back to: `/pricing`, with the plan and the outcome named. */
function returnUrls(planCode: PlanCheckoutInput["planCode"], cycle: PlanCheckoutInput["cycle"]) {
	const base = serverEnv().appUrl.replace(/\/+$/, "");
	const page = `${base}${pricingHref(planCode, cycle)}`;
	const join = page.includes("?") ? "&" : "?";
	return {
		success: `${page}${join}checkout=success&session_id={CHECKOUT_SESSION_ID}`,
		cancel: `${page}${join}checkout=cancelled`,
	};
}
// #endregion

export class SubscriptionBackendService {
	/**
	 * Open a Stripe Billing Checkout for `input.planCode` on `input.cycle`, for the subject the caller may
	 * bill. Answers the Checkout URL to send the browser to.
	 */
	static async startCheckout(
		actor: ReadActor,
		input: PlanCheckoutInput,
	): Promise<ServiceResult<PlanRedirect>> {
		const gated = refuseUnlessMoneyLive<PlanRedirect>(actor, "Sign in to buy a plan.");
		if (gated) return gated;
		if (!canReadLive(actor)) return fail(401, { message: "Sign in to buy a plan." });
		if (!isPaymentsLive()) {
			return fail(503, {
				message: "Plans can't be bought in this environment.",
				details: { reason: "payments_off" },
			});
		}
		const { data, error } = await getUserClient(actor.accessToken).schema("finance").rpc(
			"begin_plan_checkout",
			{
				p_plan_code: input.planCode,
				p_cycle: input.cycle,
				...subjectArgs(input.subject),
			},
		);
		if (error) return refused(error, "plan-checkout");
		const plan = (data ?? {}) as Row;
		const subjectType = text(plan.subject_type);
		const subjectId = text(plan.subject_id);
		const ownerType = text(plan.owner_type);
		const planId = text(plan.plan_id);
		const priceRef = text(plan.price_ref);
		if (!subjectType || !subjectId || !ownerType || !planId || !priceRef) {
			console.error("[plan-checkout] begin_plan_checkout answered without its facts");
			return fail(503, { message: "That didn't go through. Try again in a moment." });
		}

		try {
			const stripe = getStripe();
			let customer = text(plan.customer_ref);
			if (!customer) {
				const created = await stripe.customers.create({
					name: text(plan.customer_name) ?? undefined,
					email: text(plan.customer_email) ?? undefined,
					metadata: { projective_owner_type: ownerType, projective_owner_id: subjectId },
				}, { idempotencyKey: stripeIdempotencyKey("plan_customer", `${ownerType}:${subjectId}`) });
				const { data: paired, error: pairError } = await getServiceClient().schema("finance").rpc(
					"record_billing_customer",
					{ p_owner_type: ownerType, p_owner_id: subjectId, p_customer_ref: created.id },
				);
				if (pairError) throw new Error(`record_billing_customer: ${pairError.message}`);
				customer = text(paired) ?? created.id;
			}

			const metadata = {
				[PLAN_CHECKOUT_METADATA.subjectType]: subjectType,
				[PLAN_CHECKOUT_METADATA.subjectId]: subjectId,
				[PLAN_CHECKOUT_METADATA.planId]: planId,
				[PLAN_CHECKOUT_METADATA.cycle]: input.cycle,
			};
			const extraSeats = typeof plan.extra_seats === "number" ? plan.extra_seats : 0;
			const seatPriceRef = text(plan.seat_price_ref);
			const urls = returnUrls(input.planCode, input.cycle);
			const automaticTax = plan.automatic_tax === true;
			const session = await stripe.checkout.sessions.create({
				mode: "subscription",
				customer,
				payment_method_types: ["card"],
				line_items: [
					{ price: priceRef, quantity: 1 },
					...(extraSeats > 0 && seatPriceRef
						? [{ price: seatPriceRef, quantity: extraSeats }]
						: []),
				],
				metadata,
				subscription_data: { metadata },
				client_reference_id: subjectId,
				automatic_tax: { enabled: automaticTax },
				...(automaticTax ? { customer_update: { address: "auto" as const } } : {}),
				success_url: urls.success,
				cancel_url: urls.cancel,
			});
			if (!session.url) throw new Error("Stripe returned a Checkout Session without a URL");
			return ok({ url: session.url });
		} catch (cause) {
			console.error("[plan-checkout]", cause instanceof Error ? cause.message : cause);
			return fail(502, {
				message: "We couldn't reach the payment provider. Try again in a moment.",
			});
		}
	}

	/**
	 * Whether the caller may buy or manage `subject`'s plan, so a page offers a commit only to someone
	 * the doors would let through: always for their own account; for an entity, the authorisation
	 * `finance.plan_billing_customer` shares with checkout (a subject with no Stripe Customer yet is
	 * still a "yes"; any other refusal is a "no"). `false` whenever it cannot be read. A read: it opens
	 * nothing and records nothing.
	 */
	static async mayBill(actor: ReadActor, subject: PlanCheckoutSubject): Promise<boolean> {
		if (subject.type === "personal") return actor.userId.length > 0;
		if (!canReadLive(actor)) return false;
		const { error } = await getUserClient(actor.accessToken).schema("finance").rpc(
			"plan_billing_customer",
			subjectArgs(subject),
		);
		return !error || detailOf(error) === "no_billing_customer";
	}

	/**
	 * Whether plans can be bought on this host at all: the money switch is on and Stripe is configured.
	 * A page shows "Plan changes open soon" instead of a commit that could only refuse.
	 */
	static isOpen(): boolean {
		return moneyWritesLive() && isPaymentsLive();
	}

	/**
	 * Open the Stripe customer portal for the plan the caller may bill: cancel it, change it, or change
	 * the card. 409 when nothing has been bought for the subject yet.
	 */
	static async portal(
		actor: ReadActor,
		input: PlanPortalInput,
	): Promise<ServiceResult<PlanRedirect>> {
		const gated = refuseUnlessMoneyLive<PlanRedirect>(actor, "Sign in to manage a plan.");
		if (gated) return gated;
		if (!canReadLive(actor)) return fail(401, { message: "Sign in to manage a plan." });
		if (!isPaymentsLive()) {
			return fail(503, {
				message: "Plans can't be managed in this environment.",
				details: { reason: "payments_off" },
			});
		}
		const { data, error } = await getUserClient(actor.accessToken).schema("finance").rpc(
			"plan_billing_customer",
			subjectArgs(input.subject),
		);
		if (error) return refused(error, "plan-portal");
		const customer = text(data);
		if (!customer) return fail(409, { message: "Nothing has been bought for this account yet." });
		try {
			const base = serverEnv().appUrl.replace(/\/+$/, "");
			const stripe = getStripe();
			const configuration = await portalConfigurationFor(stripe, audienceOf(input.subject));
			const session = await stripe.billingPortal.sessions.create({
				customer,
				return_url: `${base}/pricing`,
				...(configuration ? { configuration } : {}),
			});
			return ok({ url: session.url });
		} catch (cause) {
			console.error("[plan-portal]", cause instanceof Error ? cause.message : cause);
			return fail(502, {
				message: "We couldn't reach the payment provider. Try again in a moment.",
			});
		}
	}
}
