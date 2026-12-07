import type { JSX } from "preact";
import { Skeleton, SkeletonRegion } from "@projective/ui/feedback";
import "../styles/explore-home.css";
import { FeedGrid } from "./collections/FeedGrid.tsx";
import type { ExploreCategory } from "../types/explore-types.ts";

/**
 * Card placeholders built from the populated cards' OWN classes: each block of a placeholder is the
 * element the card renders there, so it takes the card's box, padding, gap and type register, and a
 * placeholder line is a {@link Skeleton} sitting inside the line box of the text it stands for. The
 * swap to the real card moves nothing.
 *
 * Widths inside a shrink-to-fit slot (the creator name, the kind row, the price) are token lengths:
 * a percentage there has no width to resolve against.
 */

// #region Parts
/** One placeholder text line, sized to the em of the typography element it sits in. */
function Line({ width }: { width: string }): JSX.Element {
	return (
		<Skeleton
			shape="text"
			animation="shimmer"
			width={width}
			height="1em"
			class="ex-skel__line"
		/>
	);
}

/** The scopes whose results render as {@link ProfileCardSkeleton}'s anatomy. */
const PROFILE_SCOPES = new Set<ExploreCategory>(["users", "freelancers", "teams", "businesses"]);
// #endregion

// #region Cards
/**
 * The media card's anatomy (`ServiceCard`): a 16:10 frame, then the creator row (a small avatar and
 * the name), a two-line title, the kind row, and the foot splitting the rating from the two-line
 * price. Also the placeholder for a scope whose own card has no fixed geometry.
 */
export function CardSkeleton(): JSX.Element {
	return (
		<div class="ex-card ex-card--service ex-skel" aria-hidden="true">
			<Skeleton class="ex-skel__media" animation="shimmer" radius="var(--card-radius)" />
			<div class="ex-card__body">
				<span class="ex-owner ex-owner--creator">
					<span class="ex-owner__link">
						<span class="ex-owner__avatar-wrap">
							<Skeleton
								shape="circle"
								animation="shimmer"
								width="var(--avatar-size)"
								height="var(--avatar-size)"
								class="ex-skel__avatar ex-skel__avatar--sm"
							/>
						</span>
						<span class="ex-owner__name">
							<span class="ex-owner__nametext">
								<Line width="calc(var(--space-8) + var(--space-6))" />
							</span>
						</span>
					</span>
				</span>
				<div class="ex-card__title">
					<span>
						<Line width="100%" />
						<Line width="60%" />
					</span>
				</div>
				<div class="ex-card__kindrow">
					<span class="ex-kind">
						<Line width="calc(var(--space-8) + var(--space-5))" />
					</span>
				</div>
				<div class="ex-card__foot">
					<span class="ex-ratingpill">
						<Skeleton
							shape="text"
							animation="shimmer"
							width="var(--space-8)"
							height="var(--space-3)"
						/>
					</span>
					<span class="ex-pricebadge">
						<span class="ex-pricebadge__amount">
							<Line width="calc(var(--space-8) + var(--space-5))" />
						</span>
						<span class="ex-pricebadge__unit">
							<Line width="var(--space-7)" />
						</span>
					</span>
				</div>
			</div>
		</div>
	);
}

/**
 * The profile card's anatomy (`ProfileCard`): the 16:7 cover banner, the large avatar riding its
 * lower edge, the centred name and handle, then the two-line headline, the location line, and the
 * foot splitting the rating from the stacked metrics. A business's avatar is the rounded square.
 */
export function ProfileCardSkeleton({ square = false }: { square?: boolean }): JSX.Element {
	return (
		<div class="ex-card ex-card--profile ex-skel" aria-hidden="true">
			<Skeleton class="ex-skel__banner" animation="shimmer" radius="var(--card-radius)" />
			<div class="ex-pcard__body">
				<div class="ex-pcard__identity">
					<Skeleton
						shape="circle"
						animation="shimmer"
						width="var(--avatar-size)"
						height="var(--avatar-size)"
						radius={square ? "var(--radius-sm)" : undefined}
						class="ex-pcard__avatar ex-skel__avatar ex-skel__avatar--xl"
					/>
					<span class="ex-pcard__name">
						<span class="ex-pcard__nametext">
							<Line width="calc(var(--space-8) + var(--space-6))" />
						</span>
					</span>
					<span class="ex-pcard__handle">
						<Line width="var(--space-8)" />
					</span>
				</div>
				<div class="ex-pcard__headline">
					<span>
						<Line width="100%" />
						<Line width="70%" />
					</span>
				</div>
				<div class="ex-pcard__meta">
					<span>
						<Line width="50%" />
					</span>
				</div>
				<div class="ex-pcard__foot">
					<Skeleton
						shape="text"
						animation="shimmer"
						width="var(--space-8)"
						height="var(--space-3)"
					/>
					<span class="ex-pcard__metrics">
						<span>
							<Line width="calc(var(--space-8) + var(--space-2))" />
						</span>
						<span>
							<Line width="calc(var(--space-8) + var(--space-4))" />
						</span>
					</span>
				</div>
			</div>
		</div>
	);
}
// #endregion

// #region Results
/**
 * The results area while a search with nothing to paint yet is read: placeholder cards in the
 * isolated feed's own {@link FeedGrid}, in the anatomy of the scope's card. The region is
 * `aria-busy` and its body hidden from assistive tech; the dashboard announces the wait through its
 * own permanently mounted status line (a status mounted with its text already set is often not read
 * on a client-side swap), so this region announces nothing itself.
 */
export function CardSkeletonGrid(
	{ category, count = 8 }: {
		/** The scope being read — picks the card anatomy and the grid's track floor. */
		category: ExploreCategory;
		/** Placeholder cards; two full rows at the grid's column cap. */
		count?: number;
	},
): JSX.Element {
	const profile = PROFILE_SCOPES.has(category);
	return (
		<SkeletonRegion label="Loading results" announce={false} class="ex-uni">
			<FeedGrid type={category}>
				{Array.from({ length: count }, (_, i) =>
					profile
						? <ProfileCardSkeleton key={i} square={category === "businesses"} />
						: <CardSkeleton key={i} />)}
			</FeedGrid>
		</SkeletonRegion>
	);
}

/** Ragged heading widths for the grouped placeholder's sections. */
const GROUP_TITLE_WIDTHS = ["calc(var(--space-12) * 3)", "calc(var(--space-12) * 2)"] as const;

/**
 * The cross-category ("all") results area while a search with nothing to paint yet is read: the
 * grouped feed's own sections (`ResultsGroupRow` → `RailFrame`) rather than the isolated grid, so
 * the placeholder cards sit in `.ex-rail__cell`s at the track's `--ex-cell-w` and the swap to the
 * real rails moves nothing. Each section keeps the rail header's box: a title line in the heading's
 * own register and the two 2rem paging buttons that set the header's height. Announced, like the
 * grid, by the dashboard's own status line.
 */
export function ResultsGroupsSkeleton(
	{ rows = 2, cells = 6 }: {
		/** Sections drawn — about one screen of the grouped feed. */
		rows?: number;
		/** Cards per section; more than a wide track shows, so it reads as a rail. */
		cells?: number;
	},
): JSX.Element {
	return (
		<SkeletonRegion label="Loading results" announce={false} class="ex-dash__groups">
			{Array.from({ length: rows }, (_, r) => (
				<section class="ex-rail ex-skel" key={r}>
					<div class="ex-rail__head">
						<div class="ex-rail__title">
							<Line width={GROUP_TITLE_WIDTHS[r % GROUP_TITLE_WIDTHS.length]} />
						</div>
						<span class="ex-rail__nav">
							<Skeleton shape="circle" animation="shimmer" width="2rem" class="ex-skel__avatar" />
							<Skeleton shape="circle" animation="shimmer" width="2rem" class="ex-skel__avatar" />
						</span>
					</div>
					<div class="ex-rail__track">
						{Array.from({ length: cells }, (_, i) => (
							<div class="ex-rail__cell" key={i}>
								<CardSkeleton />
							</div>
						))}
					</div>
				</section>
			))}
		</SkeletonRegion>
	);
}
// #endregion
