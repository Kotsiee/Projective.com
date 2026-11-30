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
 * - any other plan says when it can be chosen: plan checkout is SBP S4, and until it lands a button
 *   could do nothing, so none renders ("Plan changes open soon").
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
}

/** What one of an audience's plans is attached to, for its free plan's line. */
const HOLDER_NOUN: Readonly<Record<PlanAudience, string>> = {
	individual: "account",
	team: "team",
	business: "business",
	enterprise: "enterprise",
};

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

/** The column's one commit, or the sentence that stands in for it. */
function Commit(props: PlanColumnProps): JSX.Element {
	const { plan } = props;
	if (props.current) return <p class="pricing-plan__yours">Your plan</p>;
	if (plan.customPriced) return <TalkToUs />;
	const monthly = plan.prices.monthly;
	const annual = plan.prices.annual;
	if (!monthly && !annual) return <p class="pricing-plan__note">Price coming soon</p>;
	if ((monthly?.minor ?? 0) === 0 && (annual?.minor ?? 0) === 0) {
		return <p class="pricing-plan__note">{`Every ${HOLDER_NOUN[props.audience]} starts here.`}</p>;
	}
	const soon = <p class="pricing-plan__note">Plan changes open soon.</p>;
	if (annual) return soon;
	return (
		<>
			<div class="pricing-plan__cycle" data-cycle-only="monthly">{soon}</div>
			<div class="pricing-plan__cycle" data-cycle-only="annual">
				<TalkToUs />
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
