import { z } from "zod";
import { SESSION_PLAN_MAX, SessionFileRevealPolicy } from "../explore/stored.ts";

/**
 * projects.session-files — a session plan's files on their way to the buyer (MARKETPLACE SC12,
 * Decision #638). The seller attaches library files to plan entries (`SessionPlanAttachmentSchema`);
 * publishing freezes them into `catalogue.session_plan_versions`; a seat reads the version newest when
 * it was confirmed, and each file opens by its reveal policy, judged in the database at request time
 * (`projects.fn_session_file_visible`). These are the shapes of what the doors answer.
 */

// #region Frozen versions
/** One file of a frozen version (`catalogue.session_plan_versions.manifest`). */
export const SessionPlanVersionFileSchema = z.object({
	fileId: z.string().uuid(),
	name: z.string().min(1).max(200),
	extension: z.string().max(10),
	bytes: z.number().int().min(0),
	mime: z.string().min(1).max(255),
	/** The plan entry, 0 for session 1. */
	position: z.number().int().min(0).max(SESSION_PLAN_MAX - 1),
	revealPolicy: SessionFileRevealPolicy,
});
export type SessionPlanVersionFile = z.infer<typeof SessionPlanVersionFileSchema>;

/** One row of `catalogue.session_plan_versions`, every column. */
export const SessionPlanVersionRowSchema = z.object({
	id: z.string().uuid(),
	blueprint_id: z.string().uuid(),
	version: z.number().int().min(1),
	manifest: z.array(SessionPlanVersionFileSchema).max(416),
	published_at: z.string(),
	ready_at: z.string().nullable(),
	created_at: z.string(),
});
export type SessionPlanVersionRow = z.infer<typeof SessionPlanVersionRowSchema>;
// #endregion

// #region What the doors answer
/** An attendee's file, as `projects.session_files` lists it. `opensAt` only while a timed file is shut. */
export const SessionFileSchema = z.object({
	fileId: z.string().uuid(),
	name: z.string().min(1).max(200),
	extension: z.string().max(10),
	bytes: z.number().int().min(0),
	mime: z.string().max(255),
	position: z.number().int().min(0),
	/** The sitting's own title, or `null` when the booking has no sitting at that position. */
	sessionTitle: z.string().nullable(),
	revealPolicy: SessionFileRevealPolicy,
	open: z.boolean(),
	opensAt: z.string().nullable(),
	/** The sitting's money came back in full, so the file is closed for good (#638 (3)). */
	refunded: z.boolean(),
});
export type SessionFile = z.infer<typeof SessionFileSchema>;

/** A sitting holding a Manual file in some seat's version, as the host sees it for Reveal now. */
export const SessionRevealSittingSchema = z.object({
	eventId: z.string().uuid(),
	title: z.string(),
	startsAt: z.string(),
	position: z.number().int().min(0),
	manualFiles: z.number().int().min(1),
	revealedAt: z.string().nullable(),
});
export type SessionRevealSitting = z.infer<typeof SessionRevealSittingSchema>;

/** `projects.session_files`: the attendee's files, or the host's sittings to reveal. */
export const SessionFilesSchema = z.discriminatedUnion("role", [
	z.object({ role: z.literal("attendee"), files: z.array(SessionFileSchema).max(416) }),
	z.object({ role: z.literal("host"), sittings: z.array(SessionRevealSittingSchema).max(2000) }),
]);
export type SessionFiles = z.infer<typeof SessionFilesSchema>;

/** `projects.session_file_location`: the frozen copy an open file streams from. */
export const SessionFileLocationSchema = z.object({
	versionId: z.string().uuid(),
	blueprintId: z.string().uuid(),
	ready: z.boolean(),
	file: z.object({
		fileId: z.string().uuid(),
		name: z.string().min(1).max(200),
		extension: z.string().max(10),
		bytes: z.number().int().min(0),
		mime: z.string().min(1).max(255),
	}),
});
export type SessionFileLocation = z.infer<typeof SessionFileLocationSchema>;

/** `projects.reveal_session_files`, as the reveal route answers it. */
export const RevealSessionFilesResultSchema = z.object({
	eventId: z.string().uuid(),
	already: z.boolean(),
	notified: z.number().int().min(0),
	files: z.number().int().min(0),
	revealedAt: z.string(),
});
export type RevealSessionFilesResult = z.infer<typeof RevealSessionFilesResultSchema>;
// #endregion

// #region Words
/** Each reveal policy as the seller picks it on `/plan` and the buyer reads it beside a shut file. */
export const SESSION_FILE_POLICY_LABEL: Readonly<Record<SessionFileRevealPolicy, string>> = {
	on_booking: "On booking",
	at_session_start: "At session start",
	on_session_complete: "After session",
	manual: "Manual reveal",
};

/** What each policy means, under its option on `/plan` (Decision #638 (3)'s On booking caveat included). */
export const SESSION_FILE_POLICY_HINT: Readonly<Record<SessionFileRevealPolicy, string>> = {
	on_booking:
		"Opens once they book. They can download it even if they cancel in time for a refund.",
	at_session_start: "Opens as this session starts.",
	on_session_complete: "Opens once this session has ended.",
	manual: "Opens when you press Reveal now on the session. They're told when you do.",
};
// #endregion

// #region Addresses
/** `GET /api/sessions/[slug]/files` — the caller's list. */
export function sessionFilesHref(sessionSlug: string): string {
	return `/api/sessions/${encodeURIComponent(sessionSlug)}/files`;
}

/** `GET|HEAD /api/sessions/[slug]/files/[fileId]` — one open file, streamed from its frozen copy. */
export function sessionFileHref(sessionSlug: string, fileId: string): string {
	return `/api/sessions/${encodeURIComponent(sessionSlug)}/files/${encodeURIComponent(fileId)}`;
}

/** `POST /api/sessions/sittings/[eventId]/reveal` — the host's Reveal now. */
export function revealSittingHref(eventId: string): string {
	return `/api/sessions/sittings/${encodeURIComponent(eventId)}/reveal`;
}
// #endregion
