import type { JSX } from "preact";
import { formatMoney, MoneyView, useCurrencyView } from "@projective/ui/display";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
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
import { annualSavingMinor, type PlanOffer } from "../core/pricing-view.ts";
import PlanCommit from "../islands/PlanCommit.island.tsx";

/**
 * PlanColumn — one plan on `/pricing` (SBP S6; audits/subscriptions.md D1–D4; Decision #674). Five rows
 * that line up across the plane's columns (`.pricing__columns` is the grid, each column a subgrid):
 *
 * 1. **the name** in the section-header register, under a "Recommended" eyebrow on the emphasised plan;
 * 2. **the price** in the display register through `MoneyView`, in the viewer's currency with the GBP
 *    origin held back from the figure. A converted figure is an estimate, so a "Billed at £12.99 GBP"
 *    line states what Stripe charges; the page root's `data-currency` hides it for a GBP reader, to
 *    whom it would only repeat the figure. On the annual cycle a paid plan says what the year saves
 *    against twelve monthly payments, from its own two prices. Both cycles are drawn in one grid cell,
 *    `data-cycle-only` naming each, so a cycle switch never moves the column;
 * 3. **at most ONE commit**, under the price where the decision is made:
 *    - the plan the viewer holds reads "Your plan" as text — never a disabled button (§3.11);
 *    - a custom-priced plan offers "Talk to us", tier 4 outlined, to the sales intake;
 *    - a plan with no price reads "Price coming soon" and offers nothing;
 *    - a free plan says it is where its holder starts;
 *    - a paid plan with no annual price (Agency, Enterprise) is annual by contract: on the annual cycle
 *      it offers "Talk to us", tier 4, instead (PRODUCT_SPEC §7);
 *    - any other plan offers what the viewer may do with it (`planCommit`, SBP S4): **Choose …** opens
 *      Stripe Billing Checkout (a guest signs in first), **Change plan** opens the customer portal for
 *      a subject already paying. The emphasised plan's Choose is the tier-1 accent pill (#619 (a)),
 *      every other tier 4. The held plan adds **Manage plan** when Stripe bills it;
 * 4. **the headline figures** (`PlanOffer.stats`): up to three, each a large tabular figure over what
 *    it counts, with the free plan's figure beside it when that differs ("vs 3 on Free");
 * 5. **the perks**: a check-list of what else the plan grants, read as "Everything in Free, plus" when
 *    the plan covers every lever its free plan grants.
 *
 * An unboxed column on the page ground, separated from the next by spacing and one hairline (§B.9).
 * The emphasised plan is the one exception (Decision #674, AMENDS §B.9 for this region only): a
 * contained region with a directional teal wash of opaque stops and a 1.5px `--primary` edge, marked
 * `data-emphasis`. The held plan is marked `data-current`. Server-rendered, no state.
 */
export interface PlanColumnProps {
	plan: PricingPlan;
	audience: PlanAudience;
	emphasised: boolean;
	current: boolean;
	/** Who is looking and what they may buy, resolved once on the server (`pricingBuyer`). */
	buyer: PricingBuyer;
	/** What the plan's card says below its price (`planOffer`). */
	offer: PlanOffer;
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

/**
 * One cycle's price: the figure (or "Free"), what it is per, what Stripe bills in pounds, the annual
 * saving, and the seat price past the included.
 */
function PriceBlock(props: PriceBlockProps): JSX.Element {
	const { figure, plan } = props;
	const { locale } = useCurrencyView({}, figure.currency.toUpperCase());
	if (figure.minor === 0) {
		return (
			<div class="pricing-plan__price" data-cycle-only={props.cycle}>
				<p class="pricing-plan__figure">Free</p>
				<span class="pricing-plan__per">for as long as you like</span>
			</div>
		);
	}
	// The billed line names the code once: a locale that already writes it (`GBP 12.99` in en-AU)
	// takes no second one (Decision #677 (e), the same rule as `originText`).
	const code = figure.currency.toUpperCase();
	const billed = formatMoney(figure.minor, code, locale);
	const codeTail = billed.includes(code) ? null : ` ${code}`;
	const saving = props.cycle === "annual" && props.per === "annual"
		? annualSavingMinor(plan)
		: null;
	return (
		<div class="pricing-plan__price" data-cycle-only={props.cycle}>
			<p class="pricing-plan__figure">
				<MoneyView minor={figure.minor} currency={figure.currency} hideOrigin />
			</p>
			<span class="pricing-plan__per">
				{PERIOD[props.per]}
				{props.cycle === "annual" && props.per === "monthly" ? " · annual terms by contract" : null}
			</span>
			<p class="pricing-plan__billed">
				<span class="ui-visually-hidden">The price above is an estimate in your currency.</span>
				Billed at <MoneyView minor={figure.minor} currency={figure.currency} exact />
				{codeTail}
			</p>
			{saving !== null
				? (
					<p class="pricing-plan__saving">
						Save <MoneyView minor={saving} currency={figure.currency} hideOrigin /> a year
					</p>
				)
				: null}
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

/** The headline figures: a description list, each figure drawn above what it counts. */
function Stats({ offer }: { offer: PlanOffer }): JSX.Element | null {
	if (offer.stats.length === 0) return null;
	return (
		<dl class="pricing-stats">
			{offer.stats.map((stat) => (
				<div key={stat.key} class="pricing-stats__item">
					<dt class="pricing-stats__label">{stat.label}</dt>
					<dd class="pricing-stats__figure">{stat.figure}</dd>
					{stat.note || (stat.was && offer.compared)
						? (
							<dd class="pricing-stats__note">
								{[
									stat.note,
									stat.was && offer.compared ? `vs ${stat.was} on ${offer.compared}` : null,
								]
									.filter(Boolean).join(" · ")}
							</dd>
						)
						: null}
				</div>
			))}
		</dl>
	);
}

/** The perks as a check-list, introduced as a delta over the free plan when that is true. */
function Perks({ offer }: { offer: PlanOffer }): JSX.Element | null {
	if (offer.perks.length === 0) return null;
	return (
		<div class="pricing-plan__perks">
			{offer.everything && offer.compared
				? <p class="pricing-plan__lead">{`Everything in ${offer.compared}, plus`}</p>
				: null}
			<ul class="pricing-perks">
				{offer.perks.map((perk) => (
					<li key={perk} class="pricing-perks__item">
						<Icon name="check" class="pricing-perks__mark" />
						<span>{perk}</span>
					</li>
				))}
			</ul>
		</div>
	);
}

export function PlanColumn(props: PlanColumnProps): JSX.Element {
	const { plan } = props;
	return (
		<li
			class="pricing-plan"
			data-plan={plan.code}
			data-tier={plan.tier}
			data-emphasis={props.emphasised ? "" : undefined}
			data-current={props.current ? "" : undefined}
			aria-current={props.current ? "true" : undefined}
		>
			<div class="pricing-plan__head">
				{props.emphasised && !props.current
					? <p class="pricing-plan__eyebrow">Recommended</p>
					: null}
				<h3 class="pricing-plan__name">{plan.label}</h3>
			</div>
			<div class="pricing-plan__prices">
				<Prices {...props} />
			</div>
			<div class="pricing-plan__commit">
				<Commit {...props} />
			</div>
			<Stats offer={props.offer} />
			<Perks offer={props.offer} />
		</li>
	);
}
