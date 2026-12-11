import {
	PERSON_REPORT_REASONS,
	type PersonReportReason,
	REPORT_REASON_LABELS,
	type ReportSubjectType,
} from "@projective/types/ops";

/**
 * report-form — the pure model behind the shared report dialog (T&S R2, Decision #635). The server
 * decides everything that matters: whether the reporter can read the subject (404 if not), one pending
 * report per person and subject (409), the daily cap (429) and the frozen snapshot. This module names
 * the choices for a person (the closed reason list, Decision #533), says when an entry point may render
 * at all, and turns the server's answers into sentences. Pinned by `report-form.test.ts`.
 */

// #region What can be reported
/** One thing a person can report, as an entry point hands it to the dialog. */
export interface ReportSubject {
	subjectType: ReportSubjectType;
	subjectId: string;
}

/** The dialog's title noun for each subject. */
export const REPORT_NOUN: Record<ReportSubjectType, string> = {
	project_message: "this message",
	dm_message: "this message",
	stage_submission: "this submission",
	file: "this file",
	profile: "this profile",
	listing: "this listing",
	service: "this service",
	project: "this project",
	review: "this review",
	workload_report: "this workload report",
	conversation: "this conversation",
	ticket: "this ticket",
	submission_feedback: "this feedback",
	revision_request: "this revision request",
	scheduling_event: "this calendar entry",
};

/** The reasons a person may choose, as radio options (all but the detector's own, Decision #533 (B)). */
export const REPORT_REASON_OPTIONS: ReadonlyArray<{ value: PersonReportReason; label: string }> =
	PERSON_REPORT_REASONS.map((r) => ({ value: r, label: REPORT_REASON_LABELS[r] }));

/**
 * Whether an entry point renders: only for a signed-in viewer, and never on their own content. Where
 * the subject is shown to the viewer at all, the surface already read it under their own session, so
 * the reporter can read it (the server checks again: a subject they cannot read answers 404).
 */
export function canReport(
	viewerId: string | null | undefined,
	authorId: string | null | undefined,
): boolean {
	return !!viewerId && viewerId !== authorId;
}

/** The facts of a library file an entry point reads (a structural slice of the files hub's item). */
export interface ReportableFile {
	/** A drive file's reference, or null for a Projective file. */
	external: unknown;
	/** Whether the viewer manages the file (theirs, or their workspace's to manage). */
	canManage: boolean;
	ownerType: string;
	ownerId: string;
}

/**
 * Whether a library file offers Report: a signed-in viewer who neither owns nor manages it. A drive
 * file is not Projective's to review, so it never does.
 */
export function canReportFile(file: ReportableFile, viewerId: string | null | undefined): boolean {
	if (!viewerId || file.external || file.canManage) return false;
	return !(file.ownerType === "user" && file.ownerId === viewerId);
}
// #endregion

// #region The server's answers
/**
 * A filing's outcome as the dialog says it. `filed` and `already` both end on the filed state (a
 * pending report from this person already stands); `refused` keeps the form open with the sentence.
 */
export type FileOutcome =
	| { kind: "filed" }
	| { kind: "already" }
	| { kind: "refused"; message: string };

/** The sentence for a filing that did not go through, by HTTP status. */
export function refusalMessage(status: number, serverMessage?: string): string {
	switch (status) {
		case 401:
			return "Sign in to report something.";
		case 404:
			return "We couldn't find that — it may have been removed.";
		case 409:
			return "You've already reported this. A reviewer will look at it.";
		case 429:
			return "You've sent a lot of reports today. Try again tomorrow.";
		case 422:
			return serverMessage ?? "Choose what's wrong first.";
		default:
			return "Reports can't be sent right now. Try again in a moment.";
	}
}

/** Map a filing response onto the dialog's outcome. */
export function fileOutcome(status: number, ok: boolean, message?: string): FileOutcome {
	if (ok && status === 201) return { kind: "filed" };
	if (status === 409) return { kind: "already" };
	return { kind: "refused", message: refusalMessage(status, message) };
}
// #endregion
