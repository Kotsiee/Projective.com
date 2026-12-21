import type { JSX } from "preact";
import { MetaLine } from "@projective/ui/display";
import { Skeleton, SkeletonRegion } from "@projective/ui/feedback";
import { Grid } from "@projective/ui/layout";
import { kindCopy, type WorkspaceKind } from "@projective/types/workspace";
import { rosterTrackWidth } from "../core/roster-model.ts";
import { displayZoom, gridColWidth } from "../core/view-state.ts";
import { rosterView } from "../core/workspace-state.ts";
import { WorkspaceTable } from "./WorkspaceTable.tsx";

/**
 * RosterSkeleton — the `/teams` · `/businesses` roster while a read is in flight with no roster on
 * hand (a retry after the server could not read it), in whichever presentation the shared zoom
 * selects. Never the first-run or empty state: those are answers, and a read in flight is not one.
 *
 *   - **Cards** — the island's own `Grid` (the zoom's track width, exact tracks, the same gap) of
 *     placeholder cards in `WorkspaceCard`'s own elements: the `md` mark square, the name and `@handle`
 *     in their registers, one MetaLine of facts, the tagline, the member faces and the 30-day figure
 *     row with its hairline — the rows a typical card draws, so most cards land where a placeholder
 *     stood. A card's own optional rows (a Draft's setup meter, a missing tagline) still change it.
 *   - **Table** — the roster's own `WorkspaceTable` with no rows, `loading`: the `DataTable` draws its
 *     placeholder rows at the kind's real columns and row height, under the real header.
 */

// #region Cards
/** Placeholder cards drawn while the roster loads. */
const CARD_COUNT = 6;
/** Name widths, cycled, so the placeholders read as different entities rather than one repeated. */
const NAME_WIDTHS = ["62%", "48%", "74%"] as const;

/** One placeholder line, sitting in the real line box of the element that carries its type. */
function SkeletonLine({ width }: { width: string }): JSX.Element {
	return (
		<Skeleton shape="text" animation="shimmer" width={width} height="1em" class="wsp-skel__line" />
	);
}

/** One placeholder card, in `WorkspaceCard`'s elements and so at its padding, gaps and registers. */
function CardSkeleton({ index }: { index: number }): JSX.Element {
	return (
		<div class="wsp-card wsp-card--skeleton">
			<div class="wsp-card__top">
				<Skeleton
					animation="shimmer"
					width="var(--wsp-mark-md)"
					height="var(--wsp-mark-md)"
					radius="var(--radius-base)"
				/>
				<div class="wsp-card__ident">
					<p class="wsp-card__name">
						<SkeletonLine width={NAME_WIDTHS[index % NAME_WIDTHS.length]} />
					</p>
					<span class="wsp-card__handle">
						<SkeletonLine width="7em" />
					</span>
				</div>
			</div>
			<div class="wsp-card__facts">
				<MetaLine
					class="wsp-card__meta"
					items={[{ text: "Loading", node: <SkeletonLine width="14em" /> }]}
				/>
			</div>
			<p class="wsp-card__tagline">
				<SkeletonLine width="88%" />
			</p>
			<span class="wsp-card__people wsp-skel__faces">
				<Skeleton
					animation="shimmer"
					width="var(--wsp-skel-faces)"
					height="var(--wsp-skel-face)"
					radius="var(--radius-full)"
				/>
			</span>
			<p class="wsp-card__figure">
				<span class="wsp-card__figure-label">
					<SkeletonLine width="6em" />
				</span>
				<span class="wsp-card__figure-value">
					<SkeletonLine width="4em" />
				</span>
			</p>
		</div>
	);
}
// #endregion

// #region Skeleton
/** Props for {@link RosterSkeleton}. */
export interface RosterSkeletonProps {
	/** Which kind's roster is loading — names the region and picks the table's columns. */
	kind: WorkspaceKind;
}

/** The roster's loading state, in the presentation the shared zoom selects. */
export function RosterSkeleton(props: RosterSkeletonProps): JSX.Element {
	const label = `Loading your ${kindCopy(props.kind).plural}`;

	if (rosterView.value === "table") {
		return (
			<WorkspaceTable
				kind={props.kind}
				items={[]}
				hrefFor={() => ""}
				label={label}
				loading
				menu={{ run: () => {} }}
			/>
		);
	}

	return (
		<SkeletonRegion label={label}>
			<Grid
				class="wsp-grid"
				minChildWidth={rosterTrackWidth(gridColWidth(displayZoom.value))}
				fit="exact"
				gap={4}
			>
				{Array.from({ length: CARD_COUNT }, (_, i) => <CardSkeleton key={i} index={i} />)}
			</Grid>
		</SkeletonRegion>
	);
}
// #endregion
