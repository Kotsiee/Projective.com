import {
	type DiscoveryScore,
	DiscoveryScoreDocSchema,
	discoveryScoreOf,
} from "@projective/types/explore";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { getUserClient, isMocksForced } from "../../core/supabase.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";

/**
 * DiscoveryScoreBackendService — a seller's own Discovery Score (Decisions #670, #675).
 *
 * One read, under the owner's token: `search.get_discovery_readiness`, which computes the score fresh
 * (so an edit shows before the cached row catches up), adds the rail bar, the rail flag and the week's
 * change, and decides who may read it. A freelancer reads their own; a team's score is read by a
 * member who may edit the team's profile. The score is private: no public surface, card or Explore
 * payload reads this service, and the catalogue's rail gate reads only the cached `rail_eligible`
 * flag (`live-catalog.ts`). Earned only: nothing here, or in the SQL behind it, reads a plan.
 */

// #region Types
/** Whose score to read: the caller's own, or a team the caller edits. */
export type DiscoveryScoreSubject = { type: "freelancer" } | { type: "team"; teamId: string };
// #endregion

// #region Service
export class DiscoveryScoreBackendService {
	/**
	 * The owner's score, or `null` when there is none to show (a person who is not a freelancer).
	 * `403` when the caller may not read the team's, `401` without a session, `503` when the database
	 * cannot be reached or the build runs on fixtures (`dev:mock` has no score to show).
	 */
	static async forOwner(
		actor: ReadActor,
		subject: DiscoveryScoreSubject,
	): Promise<ServiceResult<{ score: DiscoveryScore | null }>> {
		if (!canReadLive(actor)) {
			return fail(401, { message: "Sign in to see your Discovery Score." });
		}
		try {
			const { data, error } = await getUserClient(actor.accessToken).schema("search").rpc(
				"get_discovery_readiness",
				{
					p_subject_type: subject.type,
					p_team_id: subject.type === "team" ? subject.teamId : null,
				},
			);
			if (error) {
				if (error.code === "42501") {
					return subject.type === "team"
						? fail(403, {
							message: "Only a member who edits the team's profile can see its Discovery Score.",
						})
						: fail(401, { message: "Sign in to see your Discovery Score." });
				}
				if (error.code === "22023") {
					return fail(400, { message: "Unknown Discovery Score subject." });
				}
				return unavailable(error);
			}
			if (data === null || data === undefined) return ok({ score: null });
			const parsed = DiscoveryScoreDocSchema.safeParse(data);
			if (!parsed.success) return unavailable(parsed.error);
			return ok({ score: discoveryScoreOf(parsed.data) });
		} catch (error) {
			if (isMocksForced(error)) {
				return fail(503, { message: "The Discovery Score is not available in this environment." });
			}
			return unavailable(error);
		}
	}
}
// #endregion

// #region Helpers
function unavailable<T>(error: unknown): ServiceResult<T> {
	console.error("[discovery-score]", error);
	return fail(503, {
		message: "Your Discovery Score is unavailable right now. Please try again in a moment.",
	});
}
// #endregion
