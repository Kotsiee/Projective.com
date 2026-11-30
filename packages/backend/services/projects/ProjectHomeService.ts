import { DEFAULT_SESSION_TERMS } from "@projective/types/projects";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { isProjectsBackendLive } from "../../core/supabase.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import {
	type AttentionRead,
	fetchHomeAttention,
	fetchStageRollups,
	fetchSubmissionEvents,
	type HomeProjectRef,
	platformDial,
	type StageRollup,
	type SubmissionEventRow,
	type SubmissionKeyset,
} from "./live-home.ts";

export type {
	AttentionDraft,
	AttentionRead,
	HomeProjectRef,
	StageRollup,
	SubmissionEventRow,
	SubmissionKeyset,
} from "./live-home.ts";

/**
 * ProjectHomeService — the projects reads the signed-in `/home` command center needs and no other
 * surface had: what waits on the viewer across every project of the acting principal, each project's
 * stage roll-up, and the submissions sent on them as an activity stream (PRD-A1).
 *
 * Live only. On the fixture road (`PROJECTS_BACKEND_LIVE` off) every read answers `503` with a
 * sentence the page shows in the section's place: there is no fixture of the attention queue, and
 * the owner's rule is that nobody sees fixture data without being told (#505). A read with no
 * session is `401`; a failed one `502`.
 */
export class ProjectHomeService {
	// #region Attention
	/**
	 * What waits on the viewer on `projects`: submissions to review, tickets to fund and applications
	 * to decide on the projects they answer for; claims to start, work to deliver or revise and
	 * workload reports on the tickets they hold; and, when `invitations` is set, the project
	 * invitations addressed to them. The items carry no urgency yet: the page stamps it against its
	 * own clock (`rankAttention`).
	 */
	static async attention(
		actor: ReadActor,
		projects: readonly HomeProjectRef[],
		options: { invitations: boolean },
	): Promise<ServiceResult<AttentionRead>> {
		const refused = refusal<AttentionRead>(actor, "see what needs you");
		if (refused) return refused;
		try {
			return ok(await fetchHomeAttention(actor as LiveActor, projects, options));
		} catch (error) {
			return unreadable(
				"ProjectHomeService.attention",
				error,
				"What needs you couldn't be read just now.",
			);
		}
	}
	// #endregion

	// #region Stage roll-up
	/** Each project's stages: done of total, and the one in front with its display status. */
	static async stageRollups(
		actor: ReadActor,
		projectIds: readonly string[],
	): Promise<ServiceResult<Map<string, StageRollup>>> {
		const refused = refusal<Map<string, StageRollup>>(actor, "see your projects' stages");
		if (refused) return refused;
		try {
			return ok(await fetchStageRollups(actor as LiveActor, projectIds));
		} catch (error) {
			return unreadable(
				"ProjectHomeService.stageRollups",
				error,
				"Stage progress couldn't be read just now.",
			);
		}
	}
	// #endregion

	// #region Submission events
	/** One keyset page of the submissions sent on `projectIds`, newest first. */
	static async submissionEvents(
		actor: ReadActor,
		projectIds: readonly string[],
		after: SubmissionKeyset | null,
		limit: number,
	): Promise<ServiceResult<{ events: SubmissionEventRow[]; more: boolean }>> {
		const refused = refusal<{ events: SubmissionEventRow[]; more: boolean }>(
			actor,
			"see your activity",
		);
		if (refused) return refused;
		try {
			return ok(await fetchSubmissionEvents(actor as LiveActor, projectIds, after, limit));
		} catch (error) {
			return unreadable(
				"ProjectHomeService.submissionEvents",
				error,
				"Submissions couldn't be read just now.",
			);
		}
	}
	// #endregion

	// #region Dials
	/**
	 * `session_join_lead_minutes` — how early a meeting room's join opens (seeded 10, the default
	 * `scheduling.room_join` reads too). The fixture road reads the seeded value.
	 */
	static async joinLeadMinutes(actor: ReadActor): Promise<number> {
		if (!isProjectsBackendLive() || !canReadLive(actor)) return JOIN_LEAD_DEFAULT_MINUTES;
		try {
			return await platformDial(
				actor.accessToken,
				"session_join_lead_minutes",
				JOIN_LEAD_DEFAULT_MINUTES,
				0,
			);
		} catch {
			return JOIN_LEAD_DEFAULT_MINUTES;
		}
	}
	// #endregion
}

// #region Guards
type LiveActor = ReadActor & { accessToken: string };

/** `session_join_lead_minutes`'s seeded value — what a missing dial reads as, here and in SQL. */
const JOIN_LEAD_DEFAULT_MINUTES = DEFAULT_SESSION_TERMS.joinLeadMinutes;

/** Why a read cannot be made for `actor`, or `null` when it can. */
function refusal<T>(actor: ReadActor, doing: string): ServiceResult<T> | null {
	if (actor.userId.length === 0) return fail(401, { message: `Sign in to ${doing}.` });
	if (!isProjectsBackendLive()) {
		return fail(503, { message: "This isn't connected in this environment." });
	}
	if (!canReadLive(actor)) {
		return fail(401, { message: "Your session has expired — sign in again." });
	}
	return null;
}

function unreadable<T>(where: string, error: unknown, message: string): ServiceResult<T> {
	console.warn(
		`[${where}] live read failed: ${error instanceof Error ? error.message : String(error)}`,
	);
	return fail(502, { message });
}
// #endregion
