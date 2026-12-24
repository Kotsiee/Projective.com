import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { Avatar, RatingStars } from "@projective/ui/display";
import { Icon } from "@projective/ui/icons";
import { VerifiedBadge } from "@features/explore/components/VerifiedBadge.tsx";
import { profileHref } from "@features/explore/core/routing.ts";
import type { EntityReview, ReviewSummary } from "@projective/types/explore";
import { kindFallbackImage } from "@web/components/UserAvatar.tsx";
import { ReviewReplyThread } from "@features/reviews/components/ReviewReplyThread.tsx";

/**
 * ReviewsPanel — the full reviews section (Part 3.3). The left aggregate column shows the average, a
 * five-star meter, and the 5★→1★ distribution chart (each bar clickable to filter the list to that
 * rating); the right column is the sortable/filterable review list (recent · highest · lowest), each
 * entry carrying the reciprocal-review + verified-engagement trust badges. Interactive, so it's an
 * island; it also anchors `Avatar`/`RatingStars` CSS onto the page (the reused cards are server
 * components — the glass-blur CSS-bundling rule).
 *
 * A project page mounts it for its OWNER's client track (Decision #142) with its own heading, and each
 * entry names the engagement it was left on only when the database released that title — which it
 * does for a `public` project and for nothing else.
 */

type SortKey = "recent" | "highest" | "lowest";

export interface ReviewsPanelProps {
	summary: ReviewSummary;
	list: EntityReview[];
	/** The section heading. Defaults to "Reviews". */
	title?: string;
	/** One Meta-register line under the heading saying whose reputation this is. */
	subtitle?: string;
	/**
	 * What to say when there are no reviews at all. Without it the panel renders its full aggregate
	 * at zero — which is right for a listing (zero is the fact) and wrong for a client nobody has
	 * reviewed yet, where a 0.0 score reads as a bad client rather than a new one.
	 */
	emptyText?: string;
}

export default function ReviewsPanel(
	{ summary, list, title = "Reviews", subtitle, emptyText }: ReviewsPanelProps,
): JSX.Element {
	const sort = useSignal<SortKey>("recent");
	const starFilter = useSignal<number | null>(null);

	const total = summary.count || summary.distribution.reduce((a, b) => a + b, 0);

	if (total === 0 && emptyText) {
		return (
			<section id="view-reviews" class="vw-reviews" aria-label={title}>
				<h2 class="vw-reviews__title">{title}</h2>
				{subtitle && <p class="vw-reviews__sub">{subtitle}</p>}
				<p class="vw-revlist__empty">{emptyText}</p>
			</section>
		);
	}

	let shown = starFilter.value
		? list.filter((r) => Math.round(r.rating) === starFilter.value)
		: [...list];
	shown = shown.sort((a, b) => {
		if (sort.value === "highest") {
			return b.rating - a.rating || b.createdAt.localeCompare(a.createdAt);
		}
		if (sort.value === "lowest") {
			return a.rating - b.rating || b.createdAt.localeCompare(a.createdAt);
		}
		return b.createdAt.localeCompare(a.createdAt);
	});

	return (
		<section id="view-reviews" class="vw-reviews" aria-label={title}>
			<h2 class="vw-reviews__title">{title}</h2>
			{subtitle && <p class="vw-reviews__sub">{subtitle}</p>}
			<div class="vw-reviews__grid">
				{/* Aggregate breakdown: a section of the page with two headed groups, never a card (§B.9.7). */}
				<aside class="vw-revagg" aria-labelledby="view-reviews-summary">
					<div class="vw-revagg__group">
						<h3 id="view-reviews-summary" class="vw-revagg__head">Rating summary</h3>
						<div class="vw-revagg__score">
							<span class="vw-revagg__avg">{summary.average.toFixed(1)}</span>
							<RatingStars value={summary.average} size="md" />
							<span class="vw-revagg__count">{total.toLocaleString("en-US")} reviews</span>
						</div>

						{(summary.asHelper || summary.asClient) && (
							<div class="vw-revagg__tracks">
								{summary.asHelper && (
									<div class="vw-revagg__track">
										<span class="vw-revagg__tracklabel">As helper</span>
										<RatingStars
											value={summary.asHelper.value}
											count={summary.asHelper.count}
											size="sm"
										/>
									</div>
								)}
								{summary.asClient && (
									<div class="vw-revagg__track">
										<span class="vw-revagg__tracklabel">As client</span>
										<RatingStars
											value={summary.asClient.value}
											count={summary.asClient.count}
											size="sm"
										/>
									</div>
								)}
							</div>
						)}
					</div>

					<div class="vw-revagg__group">
						<h3 id="view-reviews-distribution" class="vw-revagg__head">Distribution</h3>
						<div class="vw-revbars" role="group" aria-labelledby="view-reviews-distribution">
							{[5, 4, 3, 2, 1].map((star) => {
								const count = summary.distribution[star - 1] ?? 0;
								const pct = total > 0 ? Math.round((count / total) * 100) : 0;
								const on = starFilter.value === star;
								return (
									<button
										key={star}
										type="button"
										class="vw-revbar"
										data-on={on ? "true" : undefined}
										aria-pressed={on}
										aria-label={`${star} star, ${count} reviews${on ? " (filter active)" : ""}`}
										onClick={() => (starFilter.value = on ? null : star)}
									>
										<span class="vw-revbar__star">
											{star}
											<Icon name="star" filled />
										</span>
										<span class="vw-revbar__track">
											<span class="vw-revbar__fill" style={`inline-size:${pct}%`} />
										</span>
										<span class="vw-revbar__pct">{pct}%</span>
									</button>
								);
							})}
						</div>
					</div>
				</aside>

				{/* Filterable list. */}
				<div class="vw-revlist">
					<div class="vw-revlist__toolbar">
						<div class="vw-sort" role="group" aria-label="Sort reviews">
							{(["recent", "highest", "lowest"] as SortKey[]).map((k) => (
								<button
									key={k}
									type="button"
									class="vw-sort__opt"
									data-active={sort.value === k ? "true" : undefined}
									aria-pressed={sort.value === k}
									onClick={() => (sort.value = k)}
								>
									{SORT_LABEL[k]}
								</button>
							))}
						</div>
					</div>

					{shown.length === 0
						? <p class="vw-revlist__empty">No reviews match this filter.</p>
						: (
							<ul class="vw-revlist__items" role="list">
								{shown.map((r) => <ReviewCard key={r.id} review={r} />)}
							</ul>
						)}
				</div>
			</div>
		</section>
	);
}

const SORT_LABEL: Record<SortKey, string> = {
	recent: "Most recent",
	highest: "Highest",
	lowest: "Lowest",
};

function ReviewCard({ review }: { review: EntityReview }): JSX.Element {
	const a = review.author;
	return (
		<li class="vw-review">
			<div class="vw-review__head">
				<a
					class="vw-review__author ui-hit"
					href={profileHref(a.handle)}
					aria-label={`${a.name} — view profile`}
				>
					<Avatar
						image={a.avatar}
						fallbackImage={kindFallbackImage(a.kind)}
						label={a.name}
						alt=""
						size="sm"
						shape={a.kind === "business" ? "square" : "circle"}
					/>
					<span class="vw-review__id">
						<span class="vw-review__name">
							{a.name}
							<VerifiedBadge owner={a} size="sm" />
						</span>
						<span class="vw-review__handle">{a.handle}</span>
					</span>
				</a>
				<span class="vw-review__meta">
					<RatingStars value={review.rating} size="sm" />
					<span class="vw-review__date">{review.dateLabel}</span>
				</span>
			</div>
			<div class="vw-review__body">
				{
					/*
					  The engagement, only when released: `contextTitle` is set solely for a `public`
					  project, so an unlisted or private engagement prints nothing here rather than a
					  placeholder that would still confirm one existed.
					*/
				}
				{review.contextTitle && (
					<p class="vw-review__context">
						<span class="vw-review__contextlabel">Project</span> {review.contextTitle}
					</p>
				)}
				{review.title && <h3 class="vw-review__reviewtitle">{review.title}</h3>}
				<p class="vw-review__text">{review.body}</p>
			</div>
			{/* The reviewed side's one reply, and the viewer's own actions on the review (Decision #487). */}
			<ReviewReplyThread reviewId={review.id} reply={review.reply} viewer={review.viewer} />
			<div class="vw-review__badges">
				{review.verifiedEngagement
					? (
						<span class="vw-review__badge" data-kind="verified">
							<Icon name="check" />{" "}
							{review.track === "product" ? "Verified purchase" : "Verified engagement"}
						</span>
					)
					: null}
				{review.reciprocal
					? (
						<span class="vw-review__badge" data-kind="reciprocal">
							<Icon name="switch" /> Reciprocal review
						</span>
					)
					: null}
				{review.track === "product" ? null : (
					<span class="vw-review__badge" data-kind="track">
						{review.track === "helper" ? "Rated as helper" : "Rated as client"}
					</span>
				)}
			</div>
		</li>
	);
}
