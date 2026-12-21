import { useEffect } from "preact/hooks";
import { hydrateFromDom, useCurrencyView } from "@projective/ui/display/money";
import { Icon } from "@projective/ui/icons";
import { LaneIconButton, MiddleLane } from "@projective/ui/navigation";
import { PLATFORM_BASE_CURRENCY } from "@projective/types/finance";
import { openSettings } from "@features/settings/core/settings-bridge.ts";
import { laneCollapse } from "@web/features/shell/core/lane-collapse.tsx";
import { MIDDLE_LANE_TOGGLE_EVENT } from "@web/utils/lane-events.ts";
import { FilterPanel, FilterPanelHead } from "../components/FilterPanel.tsx";
import { activeFilterConfigs } from "../core/filter-config.ts";
import { activeFilterCount, type ExploreParams, withFilter } from "../core/explore-state.ts";
import { bridgeCommit, bridgeFacets, bridgeParams } from "../core/filter-bridge.ts";
import { syncFiltersHidden } from "../core/filter-visibility.ts";

export interface ExploreFilterLaneProps {
	/** SSR seed — the params parsed from the URL by the shell, so the lane paints filters on first byte. */
	initialParams: ExploreParams;
}

/** The locale the numeric boxes format in — fixed so SSR and the client print the same figure. */
const FIGURE_LOCALE = "en-US";

// The money ranges are drawn in the display currency from the first client render: seed the shared
// store from the document's pre-paint contract now, rather than whenever the shell's bootstrap island
// happens to hydrate, so a range never flashes in the platform base first. A no-op on the server.
hydrateFromDom();

/** The rail has one job: put the filters back on screen. */
function openLane(): void {
	globalThis.dispatchEvent(
		new CustomEvent(MIDDLE_LANE_TOGGLE_EVENT, { detail: { collapsed: false } }),
	);
}

/**
 * ExploreFilterLane — the Search filters for a SIGNED-IN viewer, RELOCATED out of the results body
 * into the authenticated shell's middle-nav lane (`exploreFilterLaneFor` mounts it through the route
 * lane slot). It renders the SAME controlled {@link FilterPanel} the dashboard renders in its guest
 * column and its mobile sheet, inside the shared {@link MiddleLane} (Decision #782): the title, the
 * applied count and "Clear all" in the lane's pinned header, the facets in its body, Settings in its
 * footer. A closed lane is one filter glyph with the applied count, and pressing it opens the lane. A
 * guest never mounts this island: their column is the dashboard's own (`.ex-dash__aside`), which is
 * why it needs no bridge.
 *
 * State stays in real-time lockstep with the results through the {@link bridgeParams}/{@link bridgeCommit}
 * signal bridge: the lane reads the live params (falling back to its SSR `initialParams` before the
 * {@link SearchDashboard} hydrates) and, on any facet change, commits the next params through the
 * dashboard's own `commit` (which fetches + pushes the shareable URL). The facet LIST is the static
 * per-category config merged with whatever facets the dashboard's payload carried ({@link bridgeFacets}),
 * so a scope-specific facet from the API renders here with no change. Dumb island — it owns no
 * discovery logic and never touches an API directly.
 */
export default function ExploreFilterLane({ initialParams }: ExploreFilterLaneProps) {
	const params = bridgeParams.value ?? initialParams;
	// The same display-currency view the dashboard scales its facets by, so the lane's money ranges
	// and the dashboard's active count are decided against one track.
	const currency = useCurrencyView({}, PLATFORM_BASE_CURRENCY);
	const facets = activeFilterConfigs(params.category, bridgeFacets.value ?? undefined, {
		currency: currency.displayCurrency,
		table: currency.table,
		locale: FIGURE_LOCALE,
	});
	const activeCount = activeFilterCount(params, facets);

	// Reconcile the pre-painted hidden/shown attribute with the cached preference (guest shell only;
	// a no-op elsewhere since nothing but the guest aside reads the attribute).
	useEffect(() => syncFiltersHidden(), []);

	/** Apply a next params set through the dashboard (no-op until it has published its commit). */
	function commit(next: ExploreParams) {
		bridgeCommit.value?.(next);
	}

	function onChange(id: string, values: string[]) {
		commit(withFilter(params, id, values));
	}
	function onClear() {
		commit({ ...params, filters: {} });
	}

	return (
		// The results bar's toggle names this box (`aria-controls`) and the stylesheet finds the lane by it.
		<div id="explore-filter-lane" class="ex-filterlane" data-explore-filter-lane>
			<MiddleLane
				label="Search filters"
				context={
					<>
						<div class="ex-filterlane__head">
							<FilterPanelHead activeCount={activeCount} onClear={onClear} />
						</div>
						<span class="ex-filterlane__open">
							<LaneIconButton
								icon={<Icon name="filter" />}
								label={activeCount > 0 ? `Open filters (${activeCount} applied)` : "Open filters"}
								tooltip="Filters"
								tooltipPlacement="right"
								active={activeCount > 0}
								dot={activeCount > 0}
								count={activeCount}
								onClick={openLane}
							/>
						</span>
					</>
				}
				// The facets have no icon-only form; the glyph in the header stands for all of them.
				rail={<span hidden />}
				settings={{ onClick: () => void openSettings("language", "currency") }}
				collapse={laneCollapse()}
			>
				<FilterPanel
					facets={facets}
					values={params.filters}
					onChange={onChange}
					onClear={onClear}
					activeCount={activeCount}
					locale={FIGURE_LOCALE}
					head={false}
				/>
			</MiddleLane>
		</div>
	);
}
