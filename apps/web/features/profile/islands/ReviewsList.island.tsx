import type { JSX } from "preact";
import { useComputed, useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { Badge, MetaLine, RatingStars } from "@projective/ui/display";
import { SelectButton } from "@projective/ui/fields";
import type { Option } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { styleVars } from "@ui/core/style.ts";
import { profileHref } from "@features/explore/core/routing.ts";
import "../styles/profile.css";
import {
	parseReviewStance,
	reviewsForStance,
	type ReviewStance,
	reviewStanceCounts,
	type ReviewSummaryTrack,
} from "../core/profile-model.ts";
import { ratingBars, scoreLabel, type StanceScores } from "../core/review-summary.ts";
import { formatDate } from "../components/tabs/tab-shared.tsx";
import type { ReviewEntry } from "../types/profile-types.ts";
import { UserAvatar } from "@web/components/UserAvatar.tsx";
import { ReviewReplyThread } from "@features/reviews/components/ReviewReplyThread.tsx";

/**
 * ReviewsList — the Reviews section (Decision #688): the rating summary, the stance filter
 * (**All · As freelancer · As client**), then the reviews as hairline-divided rows.
 *
 * **Summary.** One solid `--surface-1` region: the stance's score at display size with its stars
 * and how many reviews it stands on, the 5★→1★ distribution as bars, and — under All, for a person
 * reviewed on both sides — each side's own score as a meta line. It follows the filter: As client
 * shows the client-side score and that side's bars.
 *
 * **Filter.** Narrows everything in place (no navigation, no refetch — the section already holds
 * the reviews) and mirrors its choice into `?as=` with `replaceState`, so a filtered view is
 * shareable and survives a reload without adding history entries. The stance rule lives in
 * `profile-model.ts` (`reviewsForStance`): a review's stored `role` is the AUTHOR's side, and the
 * profile's stance is its inverse.
 *
 * **Rows.** The author's avatar and name, their side of the engagement as a meta line, the stars and
 * the date, the review itself as a quote, and the project or listing it was left on. A profile
 * reviewed from one side only — a business, a team — has no filter (`stances={false}`).
 */
export interface ReviewsListProps {
	reviews: ReviewEntry[];
	/** The stance the URL asked for on first paint (`?as=`), so SSR renders the filtered list. */
	initialStance?: ReviewStance;
	/** Whether the stance filter renders (a person reviewed on both sides). Defaults to `true`. */
	stances?: boolean;
	/** The score each stance shows (`review-summary.ts`). */
	scores?: StanceScores;
	/** Each side's own score, for the meta line under All. */
	tracks?: ReviewSummaryTrack[];
	/** A team's review count is a count Badge (Teams P1). */
	countBadge?: boolean;
}

const STANCE_LABEL: Record<ReviewStance, string> = {
	all: "All",
	freelancer: "As freelancer",
	client: "As client",
};

const EMPTY_NOTE: Record<Exclude<ReviewStance, "all">, string> = {
	freelancer: "No reviews received as a freelancer yet.",
	client: "No reviews received as a client yet.",
};

const plural = (n: number) => `${n} ${n === 1 ? "review" : "reviews"}`;

// #region Summary
function Summary(
	{ stance, scores, reviews, tracks, countBadge }: {
		stance: ReviewStance;
		scores: StanceScores;
		reviews: readonly ReviewEntry[];
		tracks: ReviewSummaryTrack[];
		countBadge: boolean;
	},
): JSX.Element {
	const score = scores[stance];
	const { bars, total } = ratingBars(reviews);
	const counted = score?.count ?? total;
	const sampled = total > 0 && total < counted;
	const sides = stance === "all" && tracks.filter((t) => t.track.count > 0);
	return (
		<section class="pf-rsum" aria-label="Rating summary">
			<div class="pf-rsum__score">
				<span class="pf-rsum__value">{scoreLabel(score)}</span>
				<div class="pf-rsum__stars">
					<RatingStars
						value={score?.value ?? 0}
						size="sm"
						label={score ? `Rated ${scoreLabel(score)} out of 5` : "Not rated yet"}
					/>
					{countBadge && score
						? <Badge value={score.count} severity="secondary" size="sm" class="pf-rsum__badge" />
						: <span class="pf-rsum__count">{score ? plural(score.count) : "No reviews yet"}</span>}
				</div>
				{sides && sides.length > 1 && (
					<MetaLine
						size="xs"
						class="pf-rsum__sides"
						items={sides.map((t) => ({
							text: `${t.label} ${t.track.value.toFixed(1)} (${t.track.count})`,
							tabular: true,
						}))}
					/>
				)}
			</div>
			<div class="pf-rsum__dist">
				<ol class="pf-rsum__bars" aria-label="Reviews by rating">
					{bars.map((bar) => (
						<li key={bar.stars} class="pf-rsum__bar">
							<span class="pf-rsum__stars-n" aria-hidden="true">
								{bar.stars}
								<Icon name="star" size="2xs" />
							</span>
							<span class="pf-rsum__track" aria-hidden="true">
								<span class="pf-rsum__fill" style={styleVars({ "--pf-share": `${bar.share}%` })} />
							</span>
							<span class="pf-rsum__n" aria-hidden="true">{bar.count}</span>
							<span class="ui-visually-hidden">
								{bar.stars} {bar.stars === 1 ? "star" : "stars"}: {plural(bar.count)}
							</span>
						</li>
					))}
				</ol>
				{sampled && <p class="pf-rsum__note">From the latest {total}</p>}
			</div>
		</section>
	);
}
// #endregion

// #region Row
function Review({ review }: { review: ReviewEntry }): JSX.Element {
	const side = review.role === "client" ? "Client" : "Freelancer";
	return (
		<li class="pf-review">
			<UserAvatar
				image={review.authorAvatar}
				label={review.authorName}
				size={40}
				shape="circle"
				class="pf-review__avatar"
			/>
			<div class="pf-review__body">
				<div class="pf-review__who">
					<a class="pf-review__author ui-hit-line" href={profileHref(review.authorHandle)}>
						{review.authorName}
					</a>
					<MetaLine size="xs" class="pf-review__role" items={[side]} />
				</div>
				<div class="pf-review__meta">
					<RatingStars value={review.rating} size="sm" label={`Rated ${review.rating} out of 5`} />
					<time class="pf-review__date" dateTime={review.date}>{formatDate(review.date)}</time>
				</div>
				<blockquote class="pf-review__quote">
					<p class="pf-review__text">{review.body}</p>
				</blockquote>
				{review.listingTitle && review.listingSlug
					? (
						<a
							class="pf-review__context pf-review__context--link"
							href={`/view/${review.listingSlug}`}
						>
							<Icon name="arrow-right" size="xs" aria-hidden />
							{review.contextTitle
								? `${review.contextTitle} · ${review.listingTitle}`
								: review.listingTitle}
						</a>
					)
					: review.contextTitle
					? <span class="pf-review__context">On {review.contextTitle}</span>
					: null}
				{/* The reviewed side's one reply, and the viewer's own actions on it (Decision #487). */}
				<ReviewReplyThread reviewId={review.id} reply={review.reply} viewer={review.viewer} />
			</div>
		</li>
	);
}
// #endregion

export default function ReviewsList(props: ReviewsListProps): JSX.Element {
	const { reviews, initialStance = "all", stances = true } = props;
	// The segmented control OWNS this signal (signal-first, one state); the stance is read off it.
	const selection = useSignal<string | string[]>(initialStance);
	const stance = useComputed(() =>
		parseReviewStance(typeof selection.value === "string" ? selection.value : null)
	);
	const counts = reviewStanceCounts(reviews);
	const visible = useComputed(() => reviewsForStance(reviews, stance.value));

	// The address bar is the one source a shared link reads from; keep it in step without a history
	// entry per click.
	useEffect(() => {
		try {
			const url = new URL(globalThis.location.href);
			if (stance.value === "all") url.searchParams.delete("as");
			else url.searchParams.set("as", stance.value);
			globalThis.history.replaceState(globalThis.history.state, "", url);
		} catch { /* SSR / no window — non-fatal */ }
	}, [stance.value]);

	const options: Option[] = (["all", "freelancer", "client"] as const).map((value) => ({
		value,
		label: STANCE_LABEL[value],
	}));

	const current = stance.value;
	const scores = props.scores;
	const showSummary = !!scores && (scores.all !== null || reviews.length > 0);
	return (
		<div class="pf-reviews__filtered">
			{scores && showSummary && (
				<Summary
					stance={current}
					scores={scores}
					reviews={visible.value}
					tracks={props.tracks ?? []}
					countBadge={props.countBadge ?? false}
				/>
			)}
			{stances && (
				<div class="pf-reviews__filter">
					<SelectButton
						options={options}
						value={selection}
						size="sm"
						aria-label="Filter reviews by the role this profile held"
					/>
				</div>
			)}
			<p class="ui-visually-hidden" role="status">
				{current === "all"
					? `Showing all ${counts.all} reviews`
					: `Showing ${visible.value.length} of ${counts.all} reviews, ${
						STANCE_LABEL[current].toLowerCase()
					}`}
			</p>
			{visible.value.length > 0
				? (
					<ul class="pf-reviews__list" role="list">
						{visible.value.map((review) => <Review key={review.id} review={review} />)}
					</ul>
				)
				: (
					<p class="pf-empty__note" role="status">
						{current === "all" ? "No reviews yet." : EMPTY_NOTE[current]}
					</p>
				)}
		</div>
	);
}
