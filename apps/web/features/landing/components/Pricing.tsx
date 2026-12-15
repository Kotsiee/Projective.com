import type { JSX } from "preact";
import type { PublicFees } from "@projective/types/marketing";
import { feeWords } from "@features/marketing/core/fee-schedule.ts";
import PricingCalculator from "@features/landing/islands/PricingCalculator.island.tsx";
import { type PricingFee, PricingSection } from "@features/landing/components/PricingView.tsx";

// #region Component
/** Props for {@link Pricing}. */
export interface PricingProps {
	/**
	 * The live fee schedule from the server (`PublicMetrics.fees`), or `null` when it is unavailable —
	 * then every rate drops and the calculator hides (`flows/LANDING.md` §4). Never hard-coded.
	 */
	fees: PublicFees | null;
}

/**
 * Pricing — the landing's `#pricing` section (`flows/LANDING.md` §2.1 notes 21–22, §2.2 note 21,
 * §2.3 note 20, §4.9; work order L4): {@link PricingSection} with the {@link PricingCalculator}
 * island in its panel. The schedule's words are formatted here, on the server, so the island never
 * carries the formatting module. Without a schedule the island is still mounted — it draws nothing, and
 * carries this section's stylesheet.
 */
export function Pricing({ fees }: PricingProps): JSX.Element {
	const fee: PricingFee | null = fees === null
		? null
		: { fees, words: feeWords(fees, "you pay them") };
	return (
		<PricingSection
			fee={fee}
			calculator={<PricingCalculator fees={fees} serviceLabel={fee?.words.serviceLabel ?? ""} />}
		/>
	);
}

export default Pricing;
// #endregion
