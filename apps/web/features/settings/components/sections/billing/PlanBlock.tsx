import type { JSX } from "preact";
import { MoneyView } from "@projective/ui/display";
import { InlineNotice } from "@projective/ui/feedback";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import type { CurrentPlan, PlanOffer } from "@projective/types/finance";
import { SettingsBlock, StatusMark } from "../../SettingsParts.tsx";
import { longDate } from "../../../core/settings-dates.ts";

/** Props for {@link PlanBlock}. */
export interface PlanBlockProps {
	plan: CurrentPlan | null;
	locale: string;
}

const INTERVAL: Readonly<Record<PlanOffer["billingInterval"], string>> = {
	monthly: "a month",
	annual: "a year",
	custom: "",
};

/** A plan's price in words when it has no figure to show: `Priced for you`, `Free`, else `null`. */
function priceWords(offer: PlanOffer): string | null {
	if (offer.isCustomPriced || offer.priceCents === null) return "Priced for you";
	if (offer.priceCents === 0) return "Free";
	return null;
}

/**
 * `£12.99 a month`, `Free`, or `Priced for you`. The figure goes through `MoneyView` from its stored
 * GBP origin, so it reads in the viewer's currency with the origin disclosed (`€15.20 (~£12.99 GBP)`)
 * and a currency switch re-projects it from that origin, never from the last conversion (SBP S5,
 * audits/subscriptions.md D11). `MoneyView` also masks it while screen sharing.
 */
function PlanPrice({ offer }: { offer: PlanOffer }): JSX.Element {
	const words = priceWords(offer);
	if (words !== null || offer.priceCents === null) return <>{words}</>;
	const per = INTERVAL[offer.billingInterval];
	return (
		<>
			<MoneyView minor={offer.priceCents} currency={offer.currency} />
			{per ? ` ${per}` : null}
		</>
	);
}

/** What the held plan's state means for the person, or `null` when there is nothing to say. */
function stateLine(plan: CurrentPlan, locale: string): string | null {
	const on = plan.renewsAt ? longDate(plan.renewsAt, locale) : null;
	switch (plan.state) {
		case "past_due":
			return "The last payment failed. Update the card it's paid with to keep this plan.";
		case "paused":
			return "This plan is paused.";
		case "trialing":
			return on ? `Your trial ends on ${on}.` : "You're on a trial.";
		case "active":
			if (!on) return null;
			return plan.cancelAtPeriodEnd ? `This plan ends on ${on}.` : `Renews on ${on}.`;
		default:
			return null;
	}
}

/**
 * Plan — the plan held (or the free plan every account has), its state and renewal, and the individual
 * plans side by side, every price in the viewer's currency. A plan is chosen, changed or cancelled from
 * `/pricing` (SBP S4: Stripe Billing Checkout and the customer portal), so this block reads and points
 * there rather than offering a second commit.
 */
export function PlanBlock(props: PlanBlockProps): JSX.Element {
	const { plan } = props;
	// The catalogue's pricing note is a pre-formatted sentence (`£12.99/mo or £99/yr`): its figures
	// are masked while screen sharing, like the MoneyView beside it.
	const mask = useMaskFigures();
	return (
		<SettingsBlock
			anchor="plan"
			title="Plan"
			description="Your plan raises what you can do on Projective. Your Standing is always earned, never bought."
		>
			{plan === null
				? <InlineNotice align="start" text="Your plan couldn't be read just now." />
				: (
					<>
						<dl class="stg-facts">
							<div class="stg-facts__row">
								<dt>Current plan</dt>
								<dd>
									{plan.current.label}
									{priceWords(plan.current) !== plan.current.label
										? (
											<span class="stg-facts__note stg-tabular">
												<PlanPrice offer={plan.current} />
											</span>
										)
										: null}
								</dd>
							</div>
						</dl>
						{stateLine(plan, props.locale)
							? <p class="stg-note">{stateLine(plan, props.locale)}</p>
							: null}
						<ul class="stg-plans" aria-label="Plans">
							{plan.offers.map((offer) => {
								const current = offer.code === plan.current.code;
								return (
									<li
										key={offer.code}
										class="stg-plans__item"
										aria-current={current ? "true" : undefined}
									>
										<div class="stg-plans__main">
											<span class="stg-plans__name">
												{offer.label}
												{current
													? <StatusMark tone="neutral" glyph="check" label="Current" />
													: null}
											</span>
											{offer.pricingNote
												? <span class="stg-plans__note">{mask(offer.pricingNote)}</span>
												: null}
										</div>
										<span class="stg-plans__price stg-tabular">
											<PlanPrice offer={offer} />
										</span>
									</li>
								);
							})}
						</ul>
						<p class="stg-note">
							Choose, change or cancel a plan on <a href="/pricing">Pricing</a>.
						</p>
					</>
				)}
		</SettingsBlock>
	);
}
