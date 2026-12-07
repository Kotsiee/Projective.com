import type { ComponentChildren, JSX } from "preact";
import { Grid } from "@projective/ui/layout";
import type { ExploreCategory } from "../../types/explore-types.ts";

// #region Layout constants
/**
 * Minimum card track width per entity for the isolated feed's fill grid (library {@link Grid}
 * `fill` — `auto-fill`, capped by {@link FEED_MAX_COLS}). The wide banner/talent entities want a
 * roomier floor than the media cards so they never squeeze; below each floor the grid stays fully
 * responsive. Products render as a masonry and projects and articles as the two-column pair grid, so
 * they take the default floor only where a placeholder stands in for them.
 */
const FEED_MIN_WIDTH: Partial<Record<ExploreCategory, string>> = {
	users: "20rem",
	freelancers: "20rem",
	teams: "20rem",
	businesses: "20rem",
	services: "18rem",
};

/** The track floor of a scope with no entry in {@link FEED_MIN_WIDTH}. */
const FEED_DEFAULT_MIN_WIDTH = "18rem";

/** Upper bound on the isolated feed's grid columns — keeps cards comfortably wide on large viewports. */
const FEED_MAX_COLS = 4;
// #endregion

// #region FeedGrid
/**
 * FeedGrid — the isolated feed's card grid: ONE definition of its tracks, shared by the populated
 * feed and its loading placeholders, so a placeholder card lands in exactly the cell its card will.
 *
 * `fill` keeps the empty tracks a short result set leaves, so one result keeps the width a full row
 * gives a card instead of stretching across the whole feed, as it did under `auto-fit`. `label`
 * makes it the results list; a placeholder grid passes none and stays a plain layout box.
 */
export function FeedGrid(
	{ type, label, children }: {
		/** The scope whose card floor sizes the tracks. */
		type: ExploreCategory;
		/** The list's accessible name; omitted for a placeholder grid. */
		label?: string;
		children: ComponentChildren;
	},
): JSX.Element {
	return (
		<Grid
			class="ex-feed-grid"
			minChildWidth={FEED_MIN_WIDTH[type] ?? FEED_DEFAULT_MIN_WIDTH}
			maxCols={FEED_MAX_COLS}
			fill
			gap={5}
			role={label ? "list" : undefined}
			aria-label={label}
		>
			{children}
		</Grid>
	);
}
// #endregion
