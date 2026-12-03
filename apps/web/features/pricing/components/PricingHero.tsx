import type { ComponentChildren, JSX } from "preact";
import { PLATFORM_FEE_BP } from "@projective/types/finance";
import { formatFeePercent } from "@features/marketing/about/core/metric-format.ts";
import { WEAVE_PATH, WEAVE_STROKE, WEAVE_TILE } from "@features/explore/core/hero-weave.ts";

/**
 * PricingHero — `/pricing`'s opening region (Decision #674): the page's one `<h1>`, the promise the
 * page is built on, and the return notice when Stripe sent the viewer back.
 *
 * A contained tonal region (AMENDS §B.9 for this region only, after #669's contained banners): a solid
 * `--surface-1` ground under a soft teal wash drawn from opaque `color-mix` stops, and the Explore
 * gateway's khatam strapwork (`core/hero-weave.ts`, Decision #353) masked into its top-right corner. The
 * region clips both (`overflow: hidden`, `--radius-container-lg`), so nothing bleeds into the plans.
 * The weave is `currentColor` strokes at low opacity; high contrast and forced colours drop the wash and
 * the weave and keep the solid ground.
 *
 * Copy holds to PRODUCT_SPEC §7: a plan raises limits and unlocks tools, never Standing, reviews or
 * capacity, and the service fee is the same on every plan.
 */
export interface PricingHeroProps {
	/** The return notice (`InlineNotice`), when there is one. */
	notice?: ComponentChildren;
	/** Draw only the heading, for the page that could not read the catalogue. */
	bare?: boolean;
}

/** The khatam lattice as a static SVG pattern, strokes in `currentColor`. */
function HeroWeave(): JSX.Element {
	return (
		<svg
			class="pricing-hero__weave"
			aria-hidden="true"
			focusable="false"
			width="100%"
			height="100%"
		>
			<defs>
				<pattern
					id="pricing-hero-weave"
					width={WEAVE_TILE}
					height={WEAVE_TILE}
					patternUnits="userSpaceOnUse"
					patternTransform="translate(24 -16) scale(0.9)"
				>
					<path d={WEAVE_PATH} fill="none" stroke="currentColor" stroke-width={WEAVE_STROKE} />
				</pattern>
			</defs>
			<rect width="100%" height="100%" fill="url(#pricing-hero-weave)" />
		</svg>
	);
}

export function PricingHero({ notice, bare = false }: PricingHeroProps): JSX.Element {
	const fee = formatFeePercent(PLATFORM_FEE_BP);
	return (
		<header class="pricing-hero">
			{bare ? null : <HeroWeave />}
			<div class="pricing-hero__body">
				<p class="pricing-hero__eyebrow">Pricing</p>
				<h1 class="pricing-hero__title">
					{bare ? "Pricing" : `More room to grow. The same ${fee} fee on every plan.`}
				</h1>
				{bare ? null : (
					<p class="pricing-hero__lede">
						A plan raises your limits: live projects, listings, seats, proposals and storage, with
						the treasury and split tools a team runs on. Standing is earned through delivered work,
						never bought. Prices are set in pounds.
					</p>
				)}
				{notice}
			</div>
		</header>
	);
}
