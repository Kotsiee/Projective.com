import type { JSX } from "preact";
import { useComputed, useSignal, useSignalEffect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import "../styles/pricing.css";
import { TabMenu } from "@projective/ui/navigation";
import { SelectButton } from "@projective/ui/fields";
import { displayCurrency } from "@projective/ui/display/money";
import type { PricingCycle, PricingPlane } from "@projective/types/finance";
import { annualLabel, type PricingBand, pricingSearch } from "../core/pricing-view.ts";
import {
	PLANE_LABELS,
	PLANE_ORDER,
	planeTabId,
	PRICING_PANEL_ID,
	PRICING_ROOT_ID,
	PRICING_TABS_ID,
} from "../core/pricing-ids.ts";

/**
 * PlaneSwitcher — `/pricing`'s band in the shell header (SBP S6; Decision #252 (e), (k)): the
 * audience tabs (Individual · Team / Agency · Business / Enterprise) and, only while the plane has an
 * annual price, the Monthly · Annual switch. It holds no figure and no purchase control.
 *
 * Every plane's plans and both cycles' prices are already in the server HTML, so a switch fetches
 * nothing and re-renders nothing: it writes `data-plane` / `data-cycle` on the page root (CSS shows what
 * they name), names the active tab on the one tab panel, and keeps the address in step with
 * `history.replaceState` (§3.11: a control that drives server-rendered DOM acts on the DOM). The tabs
 * are the `TabMenu` tablist (arrow keys, Home/End; every tab names the panel in `aria-controls`). The
 * cycle segments are links before hydration, so the switch works without script too. The Annual
 * segment names what the year saves on the shown plane ("Annual · save 36%", "save up to 19%"), from
 * the plans' own prices, rounded down (`planeAnnualSaving`, Decision #674).
 *
 * It also keeps the root's `data-currency` in step with the display currency store, so a currency picked
 * in the footer hides or shows the "Billed at £X GBP" line with the figures it qualifies, no reload.
 *
 * Carries `pricing.css` for the whole page: it is the one island every `/pricing` render mounts.
 */
export type PlaneSwitcherProps = PricingBand;

/** The address for a plane and cycle: the target stays only while its own plane is shown. */
function searchFor(props: PlaneSwitcherProps, plane: PricingPlane, cycle: PricingCycle): string {
	const onTarget = props.target !== null && props.targetPlane === plane;
	return pricingSearch({
		plane: onTarget ? undefined : plane,
		cycle: props.annual[plane] ? cycle : "monthly",
		target: onTarget ? props.target ?? undefined : undefined,
	});
}

/** Write the address without a history entry: a switch is a view of this page, not a new page. */
function replaceSearch(search: string): void {
	const { pathname, hash } = globalThis.location;
	globalThis.history.replaceState(globalThis.history.state, "", `${pathname}${search}${hash}`);
}

export default function PlaneSwitcher(props: PlaneSwitcherProps): JSX.Element {
	const index = useSignal(Math.max(0, PLANE_ORDER.indexOf(props.plane)));
	const cycle = useSignal<PricingCycle>(props.cycle);
	const plane = useComputed(() => PLANE_ORDER[index.value] ?? "individual");
	const showsCycle = useComputed(() => props.annual[plane.value]);

	// The server dropped what it could not honour (an unknown plan, a cycle with no price); say so in
	// the address once, on hydration.
	useEffect(() => {
		if (globalThis.location.search !== props.search) replaceSearch(props.search);
	}, []);

	// The server wrote the request's currency on the root; from then on the store answers. The first
	// run only subscribes, so hydration never rewrites what the server drew.
	const seen = useRef(false);
	useSignalEffect(() => {
		const code = displayCurrency.value.toUpperCase();
		if (!seen.current) {
			seen.current = true;
			return;
		}
		const root = document.getElementById(PRICING_ROOT_ID);
		if (root) root.dataset.currency = code;
	});

	/** Show `next` on the server-rendered page and keep the address in step. */
	function apply(next: PricingPlane, nextCycle: PricingCycle): void {
		const shown = props.annual[next] ? nextCycle : "monthly";
		const root = document.getElementById(PRICING_ROOT_ID);
		if (root) {
			root.dataset.plane = next;
			root.dataset.cycle = shown;
		}
		document.getElementById(PRICING_PANEL_ID)?.setAttribute("aria-labelledby", planeTabId(next));
		replaceSearch(searchFor(props, next, nextCycle));
	}

	return (
		<div class="pricing-band">
			<TabMenu
				id={PRICING_TABS_ID}
				class="pricing-band__planes"
				aria-label="Plans for"
				panelId={PRICING_PANEL_ID}
				model={PLANE_ORDER.map((option) => ({ label: PLANE_LABELS[option] }))}
				activeIndex={index}
				onActiveIndexChange={(next) => {
					index.value = next;
					apply(PLANE_ORDER[next] ?? "individual", cycle.value);
				}}
			/>
			{showsCycle.value
				? (
					<SelectButton
						class="pricing-band__cycle"
						aria-label="Billing cycle"
						options={[
							{ label: "Monthly", value: "monthly" },
							{ label: annualLabel(props.annualSaving[plane.value]), value: "annual" },
						]}
						value={cycle}
						hrefFor={(value) => `/pricing${searchFor(props, plane.value, value as PricingCycle)}`}
						onValueChange={(value) => {
							const next = value === "annual" ? "annual" : "monthly";
							cycle.value = next;
							apply(plane.value, next);
						}}
					/>
				)
				: null}
		</div>
	);
}
