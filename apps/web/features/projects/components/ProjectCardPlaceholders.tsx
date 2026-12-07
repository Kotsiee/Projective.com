import type { JSX } from "preact";
import { Skeleton, SkeletonRegion } from "@projective/ui/feedback";
import { CARD_FACE_PX, TEAM_MARK_PX } from "./ProjectCard.tsx";

/**
 * ProjectCardPlaceholders — the `/projects` lane's loading cards, drawn only while the lane reads a
 * param set it holds no answer for and has no card on screen (`laneListMode` → `placeholder`).
 *
 * Built from the REAL `.proj-card` parts rather than beside them: the card's own padding, gap and
 * radius, its header grid, a face at {@link CARD_FACE_PX}, and each text line's skeleton sitting
 * inside the element that carries that line's real type register (`.proj-card__title`,
 * `.proj-card__owner-name`, `.proj-card__team-name`) at `1em`, so every line box is the real one and
 * the swap to cards moves nothing. Every third card carries the footer row a shared-workspace card
 * has, at {@link TEAM_MARK_PX}. The lane's collapsed-rail density rules apply to these parts too.
 *
 * Wrapped in a {@link SkeletonRegion}: `aria-busy`, the visually hidden status line, and a body laid
 * out as the region, whose class repeats the list's own column rhythm.
 */

// #region Shape
/** Cards drawn when the caller names no count — about one lane's height. */
const DEFAULT_COUNT = 6;

/** Ragged line widths, so the placeholders read as a list of names rather than a barcode. */
const TITLE_WIDTHS = ["72%", "54%", "64%", "48%", "68%", "58%"] as const;
const OWNER_WIDTHS = ["38%", "46%", "32%", "42%", "36%", "44%"] as const;
// #endregion

/** Props for {@link ProjectCardPlaceholders}. */
export interface ProjectCardPlaceholdersProps {
	/** How many cards to draw (default {@link DEFAULT_COUNT}). */
	count?: number;
	/** The announcement — name what is loading. */
	label?: string;
}

/** Renders the lane's placeholder cards inside an accessible loading region. */
export function ProjectCardPlaceholders(
	{ count = DEFAULT_COUNT, label = "Loading projects…" }: ProjectCardPlaceholdersProps,
): JSX.Element {
	return (
		<SkeletonRegion label={label} class="proj-lane__placeholders">
			{Array.from(
				{ length: count },
				(_, i) => (
					<div class="proj-card proj-card--placeholder" key={i}>
						<div class="proj-card__head">
							<span class="proj-card__lead">
								<Skeleton shape="circle" animation="shimmer" width={`${CARD_FACE_PX}px`} />
							</span>
							<div class="proj-card__ident">
								<div class="proj-card__title-row">
									<span class="proj-card__title">
										<Skeleton
											shape="text"
											animation="shimmer"
											width={TITLE_WIDTHS[i % TITLE_WIDTHS.length]}
											height="1em"
											class="proj-card__ph-line"
										/>
									</span>
								</div>
								<span class="proj-card__owner">
									<span class="proj-card__owner-name">
										<Skeleton
											shape="text"
											animation="shimmer"
											width={OWNER_WIDTHS[i % OWNER_WIDTHS.length]}
											height="1em"
											class="proj-card__ph-line"
										/>
									</span>
								</span>
							</div>
						</div>
						{i % 3 === 1
							? (
								<div class="proj-card__footer">
									<span class="proj-card__team">
										<Skeleton shape="circle" animation="shimmer" width={`${TEAM_MARK_PX}px`} />
										<span class="proj-card__team-name">
											<Skeleton
												shape="text"
												animation="shimmer"
												width="40%"
												height="1em"
												class="proj-card__ph-line"
											/>
										</span>
									</span>
								</div>
							)
							: null}
					</div>
				),
			)}
		</SkeletonRegion>
	);
}
