import type { PricingPlane } from "@projective/types/finance";

/**
 * The names `/pricing`'s server HTML and its `PlaneSwitcher` island agree on (SBP S6): the page root
 * the switch writes `data-plane` / `data-cycle` to, the one tab panel, and the tab ids the panel is
 * labelled by. One module, so the two halves cannot drift.
 */

/** The page root: carries `data-plane` and `data-cycle`. */
export const PRICING_ROOT_ID = "pricing";

/** The one `role="tabpanel"` holding every plane's plans; each tab names it in `aria-controls`. */
export const PRICING_PANEL_ID = "pricing-plans";

/** The audience tab strip's root id: tab `i` is `${PRICING_TABS_ID}-tab-${i}` (`TabMenu`). */
export const PRICING_TABS_ID = "pricing-planes";

/** The planes in switcher order. */
export const PLANE_ORDER: readonly PricingPlane[] = ["individual", "team", "business"];

/** Each plane's tab label (Decision #252, ruling S1 = (k)). */
export const PLANE_LABELS: Readonly<Record<PricingPlane, string>> = {
	individual: "Individual",
	team: "Team / Agency",
	business: "Business / Enterprise",
};

/** The id of a plane's tab, which labels the panel while that plane is shown. */
export function planeTabId(plane: PricingPlane): string {
	return `${PRICING_TABS_ID}-tab-${Math.max(0, PLANE_ORDER.indexOf(plane))}`;
}
