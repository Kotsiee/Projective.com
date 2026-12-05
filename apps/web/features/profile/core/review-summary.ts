import type { RatingTrack } from "@projective/types/explore";
import type { ReviewStance } from "./profile-model.ts";

/**
 * review-summary — the Reviews section's rating summary (Decision #688): the score a stance shows
 * and the 5★→1★ distribution under it. Pure, so the server's paint and the island's agree.
 *
 * The SCORE is the stored aggregate (`rating_average` ⁄ `rating_count`, exact over every review); a
 * person's "All" is the two tracks weighted by their counts. The DISTRIBUTION is counted from the
 * reviews the section holds — the latest 60 (`get_profile_reviews`) — so when a stance has more than
 * that, the summary says the bars are the latest ones rather than letting them pass for all.
 */

/** The score each stance shows; `null` where the profile has none on that side. */
export type StanceScores = Record<ReviewStance, RatingTrack | null>;

/** Two or more tracks as one: their count-weighted mean, `null` when none holds a review. */
export function combinedTrack(
	tracks: readonly (RatingTrack | null | undefined)[],
): RatingTrack | null {
	let count = 0;
	let sum = 0;
	for (const t of tracks) {
		if (!t || t.count <= 0) continue;
		count += t.count;
		sum += t.value * t.count;
	}
	return count > 0 ? { value: Math.round((sum / count) * 100) / 100, count } : null;
}

/**
 * The score per stance from the profile's two tracks. A person's freelancer stance is the helper
 * track and their client stance the client track; a team (helper only) or a business (client only)
 * has one track, which "All" shows.
 */
export function stanceScores(
	summary: { asHelper?: RatingTrack; asClient?: RatingTrack } | undefined,
): StanceScores {
	const helper = summary?.asHelper && summary.asHelper.count > 0 ? summary.asHelper : null;
	const client = summary?.asClient && summary.asClient.count > 0 ? summary.asClient : null;
	return { all: combinedTrack([helper, client]), freelancer: helper, client };
}

/** One bar of the distribution. */
export interface RatingBar {
	stars: 5 | 4 | 3 | 2 | 1;
	count: number;
	/** The bar's length: its share of the reviews counted, 0–100. */
	share: number;
}

/** The 5★→1★ distribution of `reviews` (a rating rounds to the nearest star, at least one). */
export function ratingBars(
	reviews: readonly { rating: number }[],
): { bars: RatingBar[]; total: number } {
	const counts = [0, 0, 0, 0, 0];
	for (const r of reviews) {
		const stars = Math.max(1, Math.min(5, Math.round(r.rating)));
		counts[stars - 1] += 1;
	}
	const total = reviews.length;
	const bars = ([5, 4, 3, 2, 1] as const).map((stars) => ({
		stars,
		count: counts[stars - 1],
		share: total ? Math.round((counts[stars - 1] / total) * 1000) / 10 : 0,
	}));
	return { bars, total };
}

/** `4.9` — the score as the summary prints it (one decimal, `–` for none). */
export function scoreLabel(track: RatingTrack | null): string {
	return track ? track.value.toFixed(1) : "–";
}
