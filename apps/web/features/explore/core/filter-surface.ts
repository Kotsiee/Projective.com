/**
 * filter-surface — where a results page's filters are, which decides what the results bar's round filter
 * button does. One rule for both shells, so the button never names a surface that is not on the page.
 */

/**
 * - `none`: the "All" scope, which carries no facets of its own (Decision #359);
 * - `column`: beside the results, shown or hidden by the reader's remembered choice (`filter-visibility.ts`);
 *   a guest's is the page's own column, a signed-in reader's is the shell's lane;
 * - `sheet`: a phone's bottom sheet;
 * - `drawer`: a guest's tablet, a panel from the side over the page;
 * - `lane`: a signed-in tablet, the shell's lane, which stands closed and opens over the page;
 * - `pane`: a signed-in tablet that is folded, whose lane stands open in a pane of its own, so there is
 *   nothing to open.
 */
export type FilterSurface = "none" | "column" | "sheet" | "drawer" | "lane" | "pane";

/** What {@link filterSurfaceFor} decides by. Every width is `false` on the server, which draws a desktop. */
export interface FilterSurfaceInput {
	/** A scope is picked, so the page has facets. */
	scoped: boolean;
	authed: boolean;
	/** The shell's tier (DESIGN_SYSTEM.md §D.3): below 768px, and 768–1023px. */
	phone: boolean;
	tablet: boolean;
	/** The shell's lane has one of a folded screen's two panes (§D.16). */
	paned: boolean;
}

export function filterSurfaceFor(
	{ scoped, authed, phone, tablet, paned }: FilterSurfaceInput,
): FilterSurface {
	if (!scoped) return "none";
	if (phone) return "sheet";
	if (!tablet) return "column";
	if (!authed) return "drawer";
	return paned ? "pane" : "lane";
}
