import {
	type PlanAudience,
	type PlanCheckoutSubject,
	PlanCode,
	type PricingCurrent,
	type PricingCycle,
	pricingHref,
	type PricingPlan,
	type SubscriptionState,
} from "@projective/types/finance";

/**
 * pricing-commit — what each plan on `/pricing` lets the viewer do, and what the page says after a
 * checkout (SBP S4; Decision #618; PRODUCT_SPEC §7 "How a plan is bought").
 *
 * A plan is bought through Stripe Billing Checkout and changed or cancelled in Stripe's customer portal,
 * so a column offers at most ONE commit, and only one the server would let through:
 *
 * - the held plan reads "Your plan"; with a subscription behind it and the right to manage it, it also
 *   offers **Manage plan** (the portal);
 * - "Talk to us", "Price coming soon" and a free plan's sentence are unchanged (SBP S6);
 * - otherwise, while plans can be bought on this host: a guest is sent to sign in and back
 *   (**Choose …**); a viewer acting as another kind of account is told where to choose it; a member
 *   without the billing right is told who can; a subject already paying changes plan in the portal
 *   (**Change plan** — `finance.begin_plan_checkout` refuses a second subscription); anyone else
 *   **Choose …** opens Checkout.
 *
 * Pure: the server resolves {@link PricingBuyer} once, and the column renders what this answers.
 */

// #region Types
/** Who is looking, as far as buying a plan goes — resolved once on the server. */
export interface PricingBuyer {
	/** Plans can be bought on this host (the money switch is on and Stripe is configured). */
	open: boolean;
	/** Signed in. */
	signedIn: boolean;
	/** The audience the viewer's acting subject shops from, or `null` (a guest, or unreadable). */
	audience: PlanAudience | null;
	/** That subject, as the checkout and portal routes name it. */
	subject: PlanCheckoutSubject | null;
	/** Whether the viewer may buy or manage that subject's plan. */
	canManage: boolean;
	/** Whether a subscription stands behind the subject's plan (Stripe bills it). */
	subscribed: boolean;
}

/** A column's one commit for one cycle. */
export type PlanCommit =
	| { kind: "yours"; manage: boolean }
	| { kind: "talk" }
	| { kind: "note"; text: string }
	| { kind: "signin"; href: string; label: string }
	| { kind: "checkout"; label: string }
	| { kind: "portal"; label: string };

/** The line `/pricing` shows after a checkout, or about a failed renewal. */
export type PricingNotice = "success" | "cancelled" | "payment_failed";
// #endregion

// #region Copy
/** What a free plan's holder is called, for its "starts here" line. */
const HOLDER_NOUN: Readonly<Record<PlanAudience, string>> = {
	individual: "account",
	team: "team",
	business: "business",
	enterprise: "enterprise",
};

/** Where a plan of each audience is chosen from, for a viewer acting as another kind of account. */
const CHOOSE_FROM: Readonly<Record<PlanAudience, string>> = {
	individual: "Switch to your personal account to choose it.",
	team: "Switch to a team you run to choose it.",
	business: "Switch to a business you run to choose it.",
	enterprise: "Switch to an enterprise you run to choose it.",
};

export const COMMIT_COPY = {
	soon: "Plan changes open soon.",
	noPrice: "Price coming soon",
	noRight: "Only a member who manages billing can choose a plan.",
	change: "Change plan",
	manage: "Manage plan",
	failed: "That didn't go through. Try again in a moment.",
} as const;

/** The notice lines (`role="status"`). */
export const NOTICE_COPY: Readonly<Record<PricingNotice, string>> = {
	success:
		"Payment received. Your new plan shows here as soon as Stripe confirms it, usually within a minute.",
	cancelled: "Checkout was cancelled. Nothing was charged.",
	payment_failed:
		"The last payment for this plan didn't go through. Update the card in Manage plan to keep it.",
};
// #endregion

// #region Resolution
/** The subscription states a live subscription is in: one that changes in the portal, not at checkout. */
const LIVE_STATES: readonly SubscriptionState[] = ["trialing", "active", "past_due", "paused"];

/** The buyer for a request: the held plan's facts (or none), the session, and whether plans sell here. */
export function pricingBuyer(
	input: {
		open: boolean;
		signedIn: boolean;
		current: PricingCurrent | null;
		subject: PlanCheckoutSubject | null;
	},
): PricingBuyer {
	const { current } = input;
	return {
		open: input.open,
		signedIn: input.signedIn,
		audience: current?.audience ?? null,
		subject: current ? input.subject : null,
		canManage: current?.canManage ?? false,
		subscribed: current?.state ? LIVE_STATES.includes(current.state) : false,
	};
}

/** The sign-in link that returns to this plan on this cycle. */
export function signInHref(code: string, cycle: PricingCycle): string {
	const plan = PlanCode.safeParse(code);
	const back = pricingHref(plan.success ? plan.data : undefined, cycle);
	return `/login?redirectTo=${encodeURIComponent(back)}`;
}

/**
 * The commit `plan` offers on `cycle`. `current` marks the held plan. A plan with no annual price is
 * annual by contract: on the annual cycle it offers a conversation (PRODUCT_SPEC §7).
 */
export function planCommit(
	plan: PricingPlan,
	audience: PlanAudience,
	cycle: PricingCycle,
	current: boolean,
	buyer: PricingBuyer,
): PlanCommit {
	if (current) {
		return { kind: "yours", manage: buyer.open && buyer.canManage && buyer.subscribed };
	}
	if (plan.customPriced) return { kind: "talk" };
	const { monthly, annual } = plan.prices;
	if (!monthly && !annual) return { kind: "note", text: COMMIT_COPY.noPrice };
	if ((monthly?.minor ?? 0) === 0 && (annual?.minor ?? 0) === 0) {
		return { kind: "note", text: `Every ${HOLDER_NOUN[audience]} starts here.` };
	}
	if (cycle === "annual" && !annual) return { kind: "talk" };
	if (cycle === "monthly" && !monthly) return { kind: "note", text: COMMIT_COPY.noPrice };
	if (!buyer.open) return { kind: "note", text: COMMIT_COPY.soon };
	const label = `Choose ${plan.label}`;
	if (!buyer.signedIn) return { kind: "signin", href: signInHref(plan.code, cycle), label };
	if (buyer.audience !== audience || !buyer.subject) {
		return { kind: "note", text: CHOOSE_FROM[audience] };
	}
	if (!buyer.canManage) return { kind: "note", text: COMMIT_COPY.noRight };
	if (buyer.subscribed) return { kind: "portal", label: COMMIT_COPY.change };
	return { kind: "checkout", label };
}

/**
 * The notice for a request: a simulated one in development, else the outcome Stripe sent the buyer back
 * with (`?checkout=success|cancelled`), else a failed renewal on the held plan, else none.
 */
export function pricingNotice(
	checkout: string | null,
	state: SubscriptionState | null,
	simulated: PricingNotice | null = null,
): PricingNotice | null {
	if (simulated) return simulated;
	if (checkout === "success" || checkout === "cancelled") return checkout;
	if (state === "past_due") return "payment_failed";
	return null;
}
// #endregion
