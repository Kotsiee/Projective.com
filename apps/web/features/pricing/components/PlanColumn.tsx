import type { JSX } from "preact";
import { MetaLine, MoneyView } from "@projective/ui/display";
import { Button } from "@projective/ui/fields";
import type {
	MoneyFigure,
	PlanAudience,
	PricingCycle,
	PricingPlan,
} from "@projective/types/finance";
import { contactHref } from "@features/contact/core/contact-url.ts";
import {
	type PlanCommit as Commitment,
	planCommit,
	type PricingBuyer,
} from "../core/pricing-commit.ts";
import PlanCommit from "../islands/PlanCommit.island.tsx";

/**
 * PlanColumn — one plan on `/pricing` (SBP S6; SUBSCRIPTIONS_AUDIT D1–D4). An UNBOXED column on the
 * page ground (§B.9): the plan's name in the section-header register, its price in the display
 * register through `MoneyView` from its GBP origin (both cycles in the DOM, the page root's
 * `data-cycle` showing one), the period and per-seat meta, its highlights as one `MetaLine` (§B.11),
 * and at most ONE commit:
 *
 * - the plan the viewer holds reads "Your plan" as text — never a disabled button (§3.11);
 * - a custom-priced plan offers "Talk to us", tier 4 outlined, to the sales intake;
 * - a plan with no price reads "Price coming soon" and offers nothing;
 * - a free plan says it is where its holder starts;
 * - a paid plan with no annual price (Agency, Enterprise) is annual by contract: on the annual cycle it
 *   offers "Talk to us", tier 4, instead (PRODUCT_SPEC §7: "an annual contract offers a conversation,
 *   not a checkout");
 * - any other plan offers what the viewer may do with it (`planCommit`, SBP S4): **Choose …** opens
 *   Stripe Billing Checkout (a guest signs in first), **Change plan** opens the customer portal for a
 *   subject already paying, and a viewer who cannot buy it here is told where or who can; the held
 *   plan adds **Manage plan** (the portal) when Stripe bills it. Where plans cannot be bought (the
 *   money switch is off, or Stripe is not configured) it reads "Plan changes open soon".
 *
 * What differs by cycle is drawn for both cycles in one grid cell, `data-cycle-only` naming each, so a
 * cycle switch swaps what is visible inside boxes whose size never changes.
 *
 * The emphasised plan (the link's `target`, else the plane's paid tier) sits on a solid `--surface-1`
 * region, marked `data-emphasis`; the held plan is marked `data-current`. Server-rendered, no state.
 */
export interface PlanColumnProps {
	plan: PricingPlan;
	audience: PlanAudience;
	emphasised: boolean;
	current: boolean;
	/** Who is looking and what they may buy, resolved once on the server (`pricingBuyer`). */
	buyer: PricingBuyer;
}

/** What a seat is called on a seat-priced plan of each audience (a business pays per manager). */
const SEAT_NOUN: Readonly<Record<PlanAudience, string>> = {
	individual: "seat",
	team: "seat",
	business: "manager",
	enterprise: "seat",
};

const PERIOD: Readonly<Record<PricingCycle, string>> = {
	monthly: "a month",
	annual: "a year",
};

interface PriceBlockProps {
	/** The cycle this block is shown for (`data-cycle-only`). */
	cycle: PricingCycle;
	/** The figure shown, and the cycle it is charged per (a plan with no annual price shows monthly). */
	figure: MoneyFigure;
	per: PricingCycle;
	plan: PricingPlan;
	audience: PlanAudience;
}

/** One cycle's price: the figure (or "Free"), what it is per, and the seat price past the included. */
function PriceBlock(props: PriceBlockProps): JSX.Element {
	const { figure, plan } = props;
	if (figure.minor === 0) {
		return (
			<div class="pricing-plan__price" data-cycle-only={props.cycle}>
				<p class="pricing-plan__figure">Free</p>
			</div>
		);
	}
	return (
		<div class="pricing-plan__price" data-cycle-only={props.cycle}>
			<p class="pricing-plan__figure">
				<MoneyView minor={figure.minor} currency={figure.currency} />
			</p>
			<span class="pricing-plan__per">
				{PERIOD[props.per]}
				{props.cycle === "annual" && props.per === "monthly" ? " · annual terms by contract" : null}
			</span>
			{plan.perSeat && plan.includedSeats !== undefined
				? (
					<span class="pricing-plan__per">
						<MoneyView minor={plan.perSeat.minor} currency={plan.perSeat.currency} />
						{` a month for each ${SEAT_NOUN[props.audience]} beyond ${plan.includedSeats}`}
					</span>
				)
				: null}
		</div>
	);
}

/** "Talk to us": tier 4 neutral outlined, to the sales intake (`/contact?intent=sales`). */
function TalkToUs(): JSX.Element {
	return (
		<Button href={contactHref("sales")} severity="neutral" variant="outlined">
			Talk to us
		</Button>
	);
}

/** One resolved commit, drawn. */
function CommitView(
	{ commit, props, cycle }: { commit: Commitment; props: PlanColumnProps; cycle: PricingCycle },
): JSX.Element | null {
	const subject = props.buyer.subject;
	switch (commit.kind) {
		case "yours":
			return (
				<>
					<p class="pricing-plan__yours">Your plan</p>
					{commit.manage && subject
						? <PlanCommit action="portal" label="Manage plan" subject={subject} />
						: null}
				</>
			);
		case "talk":
			return <TalkToUs />;
		case "note":
			return <p class="pricing-plan__note">{commit.text}</p>;
		case "signin":
			// The guest's Choose starts the same money flow through sign-in, so it takes the same tiers as
			// PlanCommit's: the emphasised plan's is the tier-1 accent pill, every other tier 4 (#619 (a)).
			return props.emphasised
				? (
					<Button href={commit.href} severity="accent" rounded>
						{commit.label}
					</Button>
				)
				: (
					<Button href={commit.href} severity="neutral" variant="outlined">
						{commit.label}
					</Button>
				);
		case "checkout":
			return subject
				? (
					<PlanCommit
						action="checkout"
						label={commit.label}
						subject={subject}
						planCode={props.plan.code}
						cycle={cycle}
						emphasised={props.emphasised}
					/>
				)
				: null;
		case "portal":
			return subject ? <PlanCommit action="portal" label={commit.label} subject={subject} /> : null;
	}
}

/**
 * The column's one commit, or the sentence that stands in for it: once when both cycles answer alike,
 * else one per cycle in the shared cell (`data-cycle-only`), so a cycle switch never moves the column.
 */
function Commit(props: PlanColumnProps): JSX.Element {
	const at = (cycle: PricingCycle) =>
		planCommit(props.plan, props.audience, cycle, props.current, props.buyer);
	const monthly = at("monthly");
	const annual = at("annual");
	const perCycle = monthly.kind === "checkout" || monthly.kind === "signin" ||
		JSON.stringify(monthly) !== JSON.stringify(annual);
	if (!perCycle) return <CommitView commit={monthly} props={props} cycle="monthly" />;
	return (
		<>
			<div class="pricing-plan__cycle" data-cycle-only="monthly">
				<CommitView commit={monthly} props={props} cycle="monthly" />
			</div>
			<div class="pricing-plan__cycle" data-cycle-only="annual">
				<CommitView commit={annual} props={props} cycle="annual" />
			</div>
		</>
	);
}

/** The price area: "Custom", "Price coming soon", or one block per cycle sharing one grid cell. */
function Prices(props: PlanColumnProps): JSX.Element {
	const { plan, audience } = props;
	const monthly = plan.prices.monthly ?? plan.prices.annual;
	const annual = plan.prices.annual ?? plan.prices.monthly;
	if (plan.customPriced) return <p class="pricing-plan__figure">Custom</p>;
	if (!monthly || !annual) return <p class="pricing-plan__figure">Price coming soon</p>;
	return (
		<>
			<PriceBlock
				cycle="monthly"
				figure={monthly}
				per={plan.prices.monthly ? "monthly" : "annual"}
				plan={plan}
				audience={audience}
			/>
			<PriceBlock
				cycle="annual"
				figure={annual}
				per={plan.prices.annual ? "annual" : "monthly"}
				plan={plan}
				audience={audience}
			/>
		</>
	);
}

export function PlanColumn(props: PlanColumnProps): JSX.Element {
	const { plan } = props;
	return (
		<li
			class="pricing-plan"
			data-plan={plan.code}
			data-emphasis={props.emphasised ? "" : undefined}
			data-current={props.current ? "" : undefined}
			aria-current={props.current ? "true" : undefined}
		>
			<h3 class="pricing-plan__name">{plan.label}</h3>
			<div class="pricing-plan__prices">
				<Prices {...props} />
			</div>
			<MetaLine items={plan.highlights} class="pricing-plan__highlights" />
			<div class="pricing-plan__commit">
				<Commit {...props} />
			</div>
		</li>
	);
}
