import type { ComponentChildren } from "preact";
import PlaneSwitcher from "../islands/PlaneSwitcher.island.tsx";
import type { PricingBand } from "./pricing-view.ts";

/**
 * pricingHeaderFor — the `(public)` layout's resolver for `/pricing`'s header band (SBP S6; Decision
 * #252 (e), ruled S1: `pricingHeaderFor` and NO `pricingLaneFor`, the page is lane-less). A member of the
 * `viewHeaderFor` family (DESIGN_SYSTEM.md §D.7.5): pure, synchronous, `null` for every path but
 * `/pricing`, so the band paints on the first byte with no client-context flash.
 *
 * It returns the {@link PlaneSwitcher}: the audience tabs and the cycle switch. The band carries NO
 * figure and NO purchase control, so it is never a second transaction region.
 *
 * The switcher's facts (the plane and cycle shown, which planes have an annual price, the address) are
 * the page handler's resolution, passed through the request state (`state.pricingBand`): the page
 * layer runs the handler before the layouts, so the band and the body answer from one read. With no
 * band (the catalogue could not be read) there is nothing to switch, and the band is absent.
 */
export function pricingHeaderFor(
	url: URL,
	_authed: boolean,
	band: PricingBand | undefined,
): ComponentChildren | null {
	if (url.pathname !== "/pricing" || !band) return null;
	return <PlaneSwitcher {...band} />;
}
