import type { JSX } from "preact";
import { Skeleton, SkeletonRegion } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { Grid } from "@projective/ui/layout";
import { scopeNoun } from "../core/catalogue-model.ts";
import { displayZoom, gridColWidth } from "../core/view-state.ts";
import type { CatalogueTypeFilter } from "../types/catalogue-types.ts";

/**
 * ConsoleStates — the console canvas's non-list states: loading (shaped like what is arriving), a
 * failed read (named, with the recovery, and saying plainly when the list on screen is stale), an
 * empty catalogue or an empty filter.
 * Every state ends in a control: a state that names a next step must let the reader take it.
 */

// #region Loading
/** Placeholder cards: two rows at the default zoom on a wide canvas. */
const SKELETON_COUNT = 8;
/** Title widths, cycled, so the placeholders read as different listings rather than one repeated. */
const TITLE_WIDTHS = ["72%", "58%", "84%", "64%"] as const;

/** One placeholder line, sitting in the real line box of the element that carries its type. */
function SkeletonLine({ width }: { width: string }): JSX.Element {
	return (
		<Skeleton shape="text" animation="shimmer" width={width} height="1em" class="cat-skel__line" />
	);
}

/**
 * One placeholder card in `ListingCard`'s own elements — the cover at `--card-media-ratio`, the
 * fixed `--cat-card-body` with the title, price and meta lines in their own type — so a card is
 * exactly as tall as the card that replaces it.
 */
function ListingCardSkeleton({ index }: { index: number }): JSX.Element {
	return (
		<div class="cat-card cat-card--skeleton">
			<div class="cat-card__media">
				<Skeleton animation="shimmer" height="100%" />
			</div>
			<div class="cat-card__body">
				<p class="cat-card__title">
					<SkeletonLine width={TITLE_WIDTHS[index % TITLE_WIDTHS.length]} />
				</p>
				<span class="cat-card__price">
					<SkeletonLine width="4.5em" />
				</span>
				<p class="cat-card__meta">
					<SkeletonLine width="80%" />
				</p>
			</div>
		</div>
	);
}

/**
 * The grid's loading state: placeholder cards on the virtual grid's own tracks — every column
 * exactly `gridColWidth(zoom)` wide, auto-filled from the start, `--cat-grid-gap` apart — so the
 * first page lands in the cells the placeholders held. The list's loading state is the table's own
 * (`ListingsTable` `firstLoad`), at the real column widths and row height.
 */
export function ConsoleSkeleton(): JSX.Element {
	return (
		<SkeletonRegion class="cat-grid cat-grid--skeleton" label="Loading listings">
			<Grid
				class="cat-skel"
				minChildWidth={`${gridColWidth(displayZoom.value)}px`}
				fit="exact"
				gap="var(--cat-grid-gap)"
			>
				{Array.from(
					{ length: SKELETON_COUNT },
					(_, i) => <ListingCardSkeleton key={i} index={i} />,
				)}
			</Grid>
		</SkeletonRegion>
	);
}
// #endregion

/** Props for {@link ConsoleError}. */
export interface ConsoleErrorProps {
	message: string;
	/** Listings from an earlier read are still on screen. */
	stale: boolean;
	onRetry: () => void;
}

/** A read that failed. */
export function ConsoleError({ message, stale, onRetry }: ConsoleErrorProps): JSX.Element {
	return (
		<div class="cat-state cat-state--error" role="alert">
			<span class="cat-state__glyph" aria-hidden="true">
				<Icon name="refresh" size="lg" />
			</span>
			<p class="cat-state__title">{message}</p>
			<p class="cat-state__note">
				{stale
					? "The listings below are from the last load that worked, so they may not match your filters."
					: "Nothing was lost. Your listings are safe; this view just couldn't reach them."}
			</p>
			<button type="button" class="cat-state__cta" onClick={onRetry}>
				<Icon name="refresh" /> Try again
			</button>
		</div>
	);
}

/** Props for {@link ConsoleEmpty}. */
export interface ConsoleEmptyProps {
	/** A search, facet or quick filter is narrowing the list. */
	filtered: boolean;
	type: CatalogueTypeFilter;
	onClear: () => void;
	onCreate: () => void;
}

/** Nothing to show: an empty filter, or an empty catalogue. */
export function ConsoleEmpty(
	{ filtered, type, onClear, onCreate }: ConsoleEmptyProps,
): JSX.Element {
	const noun = scopeNoun(type);
	if (filtered) {
		return (
			<div class="cat-state" role="status">
				<span class="cat-state__glyph" aria-hidden="true">
					<Icon name="filter-off" size="lg" />
				</span>
				<p class="cat-state__title">No {noun} match these filters</p>
				<p class="cat-state__note">Your other {noun} are still here. Only the view is narrowed.</p>
				<button type="button" class="cat-state__cta" onClick={onClear}>Clear filters</button>
			</div>
		);
	}
	return (
		<div class="cat-state" role="status">
			<span class="cat-state__glyph" aria-hidden="true">
				<Icon name="catalogue" size="lg" />
			</span>
			<p class="cat-state__title">Create your first {noun.slice(0, -1)}</p>
			<p class="cat-state__note">Draft it, price it and publish it, all from here.</p>
			<button type="button" class="cat-state__cta cat-state__cta--primary" onClick={onCreate}>
				<Icon name="plus" /> New {noun.slice(0, -1)}
			</button>
		</div>
	);
}
