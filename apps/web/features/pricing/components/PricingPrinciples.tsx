import type { JSX } from "preact";
import { PLATFORM_FEE_BP } from "@projective/types/finance";
import { formatFeePercent } from "@features/marketing/about/core/metric-format.ts";

/**
 * PricingPrinciples — the platform's four promises about what a plan can and cannot buy, as plain
 * sentences under the comparison (SBP S6; PRODUCT_SPEC §7 "Subscriptions, Allowances & Entitlements";
 * finance-model.md §1.3, §16). They are promises, not marketing, so they are unboxed text, never chips
 * (§B.11).
 *
 * Decision #252 (l), ruled: the service fee is one sentence — the same on every plan — and the Standing
 * taper of the marketplace commission one line linking to help, so the page never implies a plan buys a
 * lower fee. A negotiated rate is a contract term, never a plan perk, so the page does not mention it.
 */

/** The help article on what Projective charges. */
export const FEES_HELP_HREF = "/help/escrow-and-payments/fees";

export function PricingPrinciples(): JSX.Element {
	const fee = formatFeePercent(PLATFORM_FEE_BP);
	return (
		<section class="pricing-principles" aria-labelledby="pricing-principles-title">
			<h2 class="pricing-principles__title" id="pricing-principles-title">What no plan buys</h2>
			<ul class="pricing-principles__list">
				<li>
					Execution capacity is never sold: how much work you can hold is set by your workload,
					never by your plan.
				</li>
				<li>
					Standing is earned, never bought: no plan raises your rank, your reviews or where you
					appear.
				</li>
				<li>Every plan has a proposal ceiling, and proposals are never sold one by one.</li>
				<li>{`The ${fee} service fee is the same on every plan.`}</li>
			</ul>
			<p class="pricing-principles__taper">
				If you sell products, the marketplace commission falls as your Standing rises, never with
				your plan. <a class="pricing-principles__link" href={FEES_HELP_HREF}>How fees work</a>
			</p>
		</section>
	);
}
