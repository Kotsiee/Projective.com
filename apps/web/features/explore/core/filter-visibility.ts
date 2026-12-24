import { signal } from "@preact/signals";
import { LocalKeys, readStored, writeStored } from "@web/utils/storage-keys.ts";

/**
 * filter-visibility — the shown/hidden state of the Search filters: the guest's sidebar column and,
 * signed in, the shell's middle-nav filter lane (Decision #359).
 *
 * The state is expressed on `:root[data-explore-filters]`, the same way the guest aside's rail
 * width (`data-guest-nav`) and the authed rail (`data-sidebar`) are: `_app.tsx` pre-paints it from
 * {@link LocalKeys.EXPLORE_FILTERS_HIDDEN} before first paint, so a reader who hid the filters does
 * not watch them appear and slide away on every navigation, and `explore-results.css` collapses the
 * guest's `.ex-dash__aside` column — or removes the signed-in lane from the frame — off that one
 * attribute. This module is the ONE writer: the toggle in the results bar is a `SearchDashboard`
 * control reading the shared signal. The lane's own splitter (drag, rail density) is untouched; this
 * only decides whether the lane is in the frame at all.
 *
 * It is a desktop's choice, from 1024px up. A tablet and a phone open their filters over the page
 * (`filter-surface.ts`), and neither reads nor writes it.
 */

/** The root attribute the stylesheet reads. */
export const EXPLORE_FILTERS_ATTR = "exploreFilters";

/** Live hidden/shown state — `true` when the filter sidebar is hidden. */
export const filtersHidden = signal<boolean>(false);

/** Reconcile the signal with the pre-painted attribute + the cached preference (call once on mount). */
export function syncFiltersHidden(): void {
	if (typeof document === "undefined") return;
	const stored = readStored("local", LocalKeys.EXPLORE_FILTERS_HIDDEN);
	const hidden = stored === "1";
	filtersHidden.value = hidden;
	document.documentElement.dataset[EXPLORE_FILTERS_ATTR] = hidden ? "hidden" : "shown";
}

/** Hide or show the filter sidebar, persisting the choice for the next visit. */
export function setFiltersHidden(hidden: boolean): void {
	filtersHidden.value = hidden;
	if (typeof document === "undefined") return;
	document.documentElement.dataset[EXPLORE_FILTERS_ATTR] = hidden ? "hidden" : "shown";
	writeStored("local", LocalKeys.EXPLORE_FILTERS_HIDDEN, hidden ? "1" : "0");
}
