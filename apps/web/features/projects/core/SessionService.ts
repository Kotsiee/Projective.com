import { getProjects, postProjects } from "./api.ts";
import {
	type RevealSessionFilesResult,
	revealSittingHref,
	type SessionFiles,
	sessionFilesHref,
	type SessionWorkspace,
	type SittingWrite,
} from "@projective/types/projects";
import type { DisputeStatus } from "@projective/types/finance";
import type { ProjectsResult } from "../types/results.ts";

/**
 * SessionService — the dumb client service for a session engagement's sidebar (Decision #171). It
 * builds the URL or the JSON body and calls the transport helpers, returning a soft
 * {@link ProjectsResult}; every rule (who may tick a lesson, what a cancel costs, whether a claim is
 * allowed, when a join URL exists) is the server's.
 */
export const SessionService = {
	/** The viewer's workspace — re-read when the join window opens. */
	workspace(slug: string): Promise<ProjectsResult<{ workspace: SessionWorkspace | null }>> {
		return getProjects(`/api/sessions/${encodeURIComponent(slug)}`);
	},

	/** Tick or un-tick a curriculum lesson. */
	setLesson(lessonId: string, done: boolean): Promise<ProjectsResult<{ lessonId: string; done: boolean }>> {
		return postProjects(`/api/sessions/lessons/${encodeURIComponent(lessonId)}`, { done });
	},

	/**
	 * Give up the viewer's seat under the late-cancel rule; the answer names what happened to the money.
	 * A 1-1 block is judged per sitting, so it can come back `partial` (Decision #211).
	 */
	cancelSeat(
		membershipId: string,
	): Promise<
		ProjectsResult<{
			outcome: "refunded" | "forfeited" | "partial" | "returned";
			amountMinor: number;
			refundedMinor: number;
			forfeitedMinor: number;
			currency: string | null;
		}>
	> {
		return postProjects(`/api/sessions/memberships/${encodeURIComponent(membershipId)}/cancel`, {});
	},

	/** The provider adds a sitting to one of their group cohorts (`projects.schedule_sitting`). */
	scheduleSitting(
		cohortId: string,
		sitting: { title: string; startsAt: string; endsAt: string },
	): Promise<ProjectsResult<SittingWrite>> {
		return postProjects(`/api/sessions/cohorts/${encodeURIComponent(cohortId)}/sittings`, sitting);
	},

	/** The provider renames one of their sittings and its calendar entry (`projects.retitle_sitting`). */
	retitleSitting(sittingId: string, title: string): Promise<ProjectsResult<SittingWrite>> {
		return postProjects(`/api/sessions/sittings/${encodeURIComponent(sittingId)}/title`, { title });
	},

	/** Say whether a sitting with no attendance record happened (Decision #383, ruling R6). */
	setRoomLink(eventId: string, link: string): Promise<ProjectsResult<{ saved: boolean }>> {
		return postProjects(`/api/sessions/sittings/${encodeURIComponent(eventId)}/room`, { link });
	},

	answerReview(eventId: string, happened: boolean): Promise<ProjectsResult<{ answered: boolean }>> {
		return postProjects(`/api/sessions/sittings/${encodeURIComponent(eventId)}/review`, { happened });
	},

	/**
	 * Claim the provider did not show for a sitting (holds the auto-release; once the sitting has ended
	 * the room's attendance is audited at once). `status` is where the claim landed (Decision #212).
	 */
	claimNoShow(
		eventId: string,
		reason: string | null,
	): Promise<ProjectsResult<{ disputeId: string; status: DisputeStatus }>> {
		return postProjects(`/api/sessions/sittings/${encodeURIComponent(eventId)}/no-show`, { reason });
	},

	/** Give a forfeited seat or sitting back to its attendee in full (FBP DB21; the host only). */
	refundForfeit(escrowId: string): Promise<ProjectsResult<{ refundedMinor: number; currency: string }>> {
		return postProjects(`/api/sessions/forfeits/${encodeURIComponent(escrowId)}/refund`, {});
	},

	/** The viewer's plan files: an attendee's with each one's state, or the host's sittings to reveal (SC12). */
	files(slug: string): Promise<ProjectsResult<{ files: SessionFiles | null }>> {
		return getProjects(sessionFilesHref(slug));
	},

	/** The host's Reveal now on one sitting: its Manual files open, and its attendees are told once (SC12). */
	revealFiles(eventId: string): Promise<ProjectsResult<RevealSessionFilesResult>> {
		return postProjects(revealSittingHref(eventId), {});
	},
};
