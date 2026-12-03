import type { JSX } from "preact";
import { Icon, type IconName } from "@projective/ui/icons";
import { PLATFORM_FEE_BP } from "@projective/types/finance";
import { formatFeePercent } from "@features/marketing/about/core/metric-format.ts";

/**
 * PricingPrinciples — the "What no plan buys" trust band between the plans and their comparison (SBP
 * S6; Decision #674; PRODUCT_SPEC §7 "Subscriptions, Allowances & Entitlements"; finance-model.md §1.3,
 * §16): the platform's four promises about what a plan can and cannot buy, four columns from a
 * desktop-wide page, two from a tablet-wide one, one below.
 *
 * One solid `--surface-1` region; inside it the promises are unboxed text, each led by a glyph and a
 * short heading in the section-header register, never chips or cards (§B.11, anti-card). They are
 * promises, not marketing: each sentence is a rule the platform enforces.
 *
 * Decision #252 (l), ruled: the service fee is one promise — the same on every plan — and the Standing
 * taper of the marketplace commission one line linking to help, so the page never implies a plan buys a
 * lower fee. A negotiated rate is a contract term, never a plan perk, so the page does not mention it.
 */

/** The help article on what Projective charges. */
export const FEES_HELP_HREF = "/help/escrow-and-payments/fees";

interface PlanPromise {
	icon: IconName;
	title: string;
	body: string;
}

/** The four promises, in the order a buyer's doubts arrive. */
function promises(fee: string): readonly PlanPromise[] {
	return [
		{
			icon: "hourglass",
			title: "Capacity is never sold",
			body: "How much work you can hold is set by your workload, never by your plan.",
		},
		{
			icon: "seal-check",
			title: "Standing is earned",
			body: "No plan raises your rank, your reviews or where you appear.",
		},
		{
			icon: "send",
			title: "Proposals keep a ceiling",
			body: "Every plan has a proposal limit, and proposals are never sold one by one.",
		},
		{
			icon: "shield-check",
			title: "One fee on every plan",
			body: `The ${fee} service fee on a completed stage is the same on every plan.`,
		},
	];
}

export function PricingPrinciples(): JSX.Element {
	const fee = formatFeePercent(PLATFORM_FEE_BP);
	return (
		<section class="pricing-trust" aria-labelledby="pricing-trust-title">
			<h2 class="pricing-trust__title" id="pricing-trust-title">What no plan buys</h2>
			<ul class="pricing-trust__list">
				{promises(fee).map((promise) => (
					<li key={promise.icon} class="pricing-trust__item">
						<Icon name={promise.icon} size="md" class="pricing-trust__icon" />
						<h3 class="pricing-trust__heading">{promise.title}</h3>
						<p class="pricing-trust__body">{promise.body}</p>
					</li>
				))}
			</ul>
			<p class="pricing-trust__taper">
				If you sell products, the marketplace commission falls as your Standing rises, never with
				your plan.{" "}
				<a class="pricing-trust__link" href={FEES_HELP_HREF}>
					How fees work
					<Icon name="arrow-right" size="xs" class="pricing-trust__arrow" />
				</a>
			</p>
		</section>
	);
}
