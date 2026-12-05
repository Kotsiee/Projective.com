import type { JSX } from "preact";
import ReviewsList from "../../islands/ReviewsList.island.tsx";
import { type ReviewStance, reviewSummaryFor } from "../../core/profile-model.ts";
import { stanceScores } from "../../core/review-summary.ts";
import type { ProfileKind, ProfileTabPayload } from "../../types/profile-types.ts";

/**
 * ReviewsTab — the Reviews section: the {@link ReviewsList} island, which draws the rating summary,
 * the stance filter and the rows (Decision #688). What the summary holds is `reviewSummaryFor`'s
 * decision per kind:
 *
 *  - a PERSON is reviewed on two tracks (as a freelancer · as a client) and the list carries the
 *    segmented stance filter, which the summary follows;
 *  - a BUSINESS is only ever the client, so its list has no filter (Decision #244);
 *  - a TEAM's reviews are its COLLECTIVE ones — reviews whose subject is the team, never a member's
 *    own, which stay on that member's page (Teams P1) — with the review count as a count Badge
 *    (§B.11: a count is one of the four things a container may hold), and no filter: a team is only
 *    ever the provider.
 *
 * The scores are the stored aggregates, resolved here once (`review-summary.ts` `stanceScores`); the
 * island counts the 5★→1★ bars from the reviews it holds.
 */
export interface ReviewsTabProps {
	payload: ProfileTabPayload;
	/** The stance the URL asked for (`?as=`), so the first paint is already filtered. */
	stance?: ReviewStance;
	/** The profile's kind — which summary it draws and whether the stance filter applies. */
	kind: ProfileKind;
}

export function ReviewsTab({ payload, stance = "all", kind }: ReviewsTabProps): JSX.Element {
	const summary = reviewSummaryFor(kind, payload.reviewSummary);
	return (
		<div class="pf-reviews">
			<ReviewsList
				reviews={payload.reviews}
				initialStance={summary.stances ? stance : "all"}
				stances={summary.stances}
				scores={stanceScores(payload.reviewSummary)}
				tracks={summary.tracks}
				countBadge={summary.countBadge}
			/>
		</div>
	);
}
