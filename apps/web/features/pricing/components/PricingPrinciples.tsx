import type { JSX } from "preact";
import { Icon, type IconName } from "@projective/ui/icons";
import { PRODUCT_COMMISSION_BP } from "@projective/types/finance/fee";
import { formatPercentBp } from "@projective/types/finance/format";
import { feeWords, publishedFees } from "@features/marketing/core/fee-schedule.ts";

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
 * The fees are one promise — the same on every plan — and the commission on product sales one line linking
 * to help, so the page never implies that a plan or a Standing buys a lower fee (Decision #764). A
 * negotiated rate is a contract term, never a plan perk, so the page does not mention it.
 */

/** The help article on what Projective charges. */
export const FEES_HELP_HREF = "/help/escrow-and-payments/fees";

interface PlanPromise {
	icon: IconName;
	title: string;
	body: string;
}

/** The four promises, in the order a buyer's doubts arrive. */
function promises(): readonly PlanPromise[] {
	const { firstRate, lastRate, serviceRule } = feeWords(publishedFees());
	return [
		{
			icon: "hourglass",
			title: "Delivery dates can't be bought",
			body:
				"When a client needs work by a date, search looks at the work you hold, never at your plan.",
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
			title: "The same fees on every plan",
			body:
				`Sellers pay ${firstRate}, falling to ${lastRate} as a client pays them more. Clients pay ${serviceRule}. No plan lowers either.`,
		},
	];
}

export function PricingPrinciples(): JSX.Element {
	return (
		<section class="pricing-trust" aria-labelledby="pricing-trust-title">
			<h2 class="pricing-trust__title" id="pricing-trust-title">What no plan buys</h2>
			<ul class="pricing-trust__list">
				{promises().map((promise) => (
					<li key={promise.icon} class="pricing-trust__item">
						<Icon name={promise.icon} size="md" class="pricing-trust__icon" />
						<h3 class="pricing-trust__heading">{promise.title}</h3>
						<p class="pricing-trust__body">{promise.body}</p>
					</li>
				))}
			</ul>
			<p class="pricing-trust__products">
				If you sell products, the commission is {formatPercentBp(PRODUCT_COMMISSION_BP)}{" "}
				of each sale, whatever your plan or your Standing.{" "}
				<a class="pricing-trust__link" href={FEES_HELP_HREF}>
					How fees work
					<Icon name="arrow-right" size="xs" class="pricing-trust__arrow" />
				</a>
			</p>
		</section>
	);
}
