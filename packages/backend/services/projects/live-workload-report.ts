import type { SupabaseClient } from "supabaseClient";
import {
	type AnswerWorkloadReport,
	type BoardWorkloadReport,
	canAnswerWorkloadReport,
	canFileWorkloadReport,
	type FileWorkloadReport,
	WorkloadReportStatus,
} from "@projective/types/projects";
import type { ReadActor } from "../read-actor.ts";
import { projectsDb, UUID_RE } from "./live-support.ts";
import { refusalFrom, type WriteOutcome, type WriteRefusal } from "./live-writes.ts";
import { screenSurface, surfacePorts } from "../messaging/surface-screen.ts";

/**
 * live-workload-report — the workload report on the live path (PM-WP5a; PRODUCT_SPEC §Dispute
 * Mechanism: Workload Intensity Reporting). Two doors under the caller's JWT and one board read:
 *
 *  - `projects.file_workload_report` — the assignee files (INVOKER; the "File workload report" policy
 *    admits only them). It refuses 42501 / 22023 / 55000 in words written for the person refused.
 *  - `projects.answer_workload_report` — any of the client's reviewers raises the $W_i$ (a definer that
 *    asks `projects.can_review_project`), which resumes the work.
 *  - the ticket's latest report per card, read under RLS ("View workload reports"), and review
 *    authority asked of `projects.can_review_project` itself, so a paying business's other members are
 *    offered the answer the door would accept.
 *
 * Authority stays in the SQL doors: the flags computed here only decide what to offer.
 *
 * @module
 */

/** The refusals the ticket modal words for itself. */
export const WORKLOAD_REPORT_REFUSAL = {
	notAssignee: {
		status: 403,
		message: "Only the freelancer working this ticket can report its workload.",
		errors: { report: "not_permitted" },
	},
	notReviewer: {
		status: 403,
		message: "Only the client answers a workload report.",
		errors: { report: "not_permitted" },
	},
	alreadyOpen: {
		status: 409,
		message: "This ticket already has an open workload report; the client answers it first.",
		errors: { report: "already_open" },
	},
	notOpen: {
		status: 409,
		message: "This workload report is no longer open.",
		errors: { report: "not_open" },
	},
	notUnderWay: {
		status: 409,
		message: "A workload report is filed against work under way.",
		errors: { report: "not_under_way" },
	},
} as const satisfies Record<string, WriteRefusal>;

// #region Board read

/** One `projects.ticket_workload_reports` row as the board reads it. */
export interface WorkloadReportRow {
	id: string;
	ticket_id: string;
	reporter_user_id: string;
	claimed_intensity: number | string | null;
	reported_intensity: number | string | null;
	reason: string;
	status: string;
	hidden_until: string | null;
	created_at: string;
	resolved_at: string | null;
}

const REPORT_COLUMNS =
	"id, ticket_id, reporter_user_id, claimed_intensity, reported_intensity, reason, status, hidden_until, created_at, resolved_at";

/** Postgres numerics arrive as numbers or strings through PostgREST. */
function figure(value: number | string | null): number | null {
	if (value === null) return null;
	const n = typeof value === "string" ? Number(value) : value;
	return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

/**
 * The latest report on each ticket the viewer can read, keyed by ticket id. Degrades to empty: a card
 * read with no report offers nothing the door would refuse, and the door asks again.
 */
export async function fetchLatestWorkloadReports(
	db: SupabaseClient,
	ticketIds: readonly string[],
): Promise<Map<string, WorkloadReportRow>> {
	const out = new Map<string, WorkloadReportRow>();
	if (ticketIds.length === 0) return out;
	const { data, error } = await db.from("ticket_workload_reports")
		.select(REPORT_COLUMNS)
		.in("ticket_id", [...ticketIds])
		.order("created_at", { ascending: false })
		.limit(Math.min(1000, ticketIds.length * 4));
	if (error) return out;
	for (const row of (data ?? []) as unknown as WorkloadReportRow[]) {
		if (!out.has(row.ticket_id)) out.set(row.ticket_id, row);
	}
	return out;
}

/** `projects.can_review_project` for the caller — `false` on any error (it only gates an offer). */
export async function fetchViewerReviews(db: SupabaseClient, projectId: string): Promise<boolean> {
	const { data, error } = await db.rpc("can_review_project", { _project_id: projectId });
	return !error && data === true;
}

/** The card's {@link BoardWorkloadReport} for its viewer, or `null` when the ticket has none. */
export function boardWorkloadReportOf(
	row: WorkloadReportRow | undefined,
	ticket: { status: string | null; current_assignee_id: string | null },
	viewer: { id: string; reviews: boolean },
): BoardWorkloadReport | null {
	if (!row) return null;
	const status = WorkloadReportStatus.safeParse(row.status);
	if (!status.success) return null;
	const viewerIsReporter = row.reporter_user_id === viewer.id;
	return {
		reportId: row.id,
		status: status.data,
		hiddenUntil: status.data === "open" ? row.hidden_until : null,
		claimedIntensity: figure(row.claimed_intensity),
		reportedIntensity: figure(row.reported_intensity),
		reason: row.reason.slice(0, 2000),
		resolvedAt: row.resolved_at,
		viewerIsReporter,
		viewerCanAnswer: canAnswerWorkloadReport({
			viewerReviews: viewer.reviews,
			viewerIsReporter,
			viewerIsAssignee: ticket.current_assignee_id === viewer.id,
			reportStatus: status.data,
			ticketStatus: ticket.status ?? "",
		}),
	};
}

/** Whether the viewer may file on this ticket now (the card's `canReportWorkload`). */
export function viewerCanReport(
	row: WorkloadReportRow | undefined,
	ticket: { status: string | null; current_assignee_id: string | null },
	viewerId: string,
): boolean {
	return canFileWorkloadReport({
		viewerIsAssignee: ticket.current_assignee_id !== null &&
			ticket.current_assignee_id === viewerId,
		status: ticket.status ?? "",
		openReport: row?.status === "open",
	});
}

// #endregion

// #region Doors

/** The door's refusal for a Postgres error, or a generic one. */
function refusalOf(
	error: { code?: string; message: string },
	forbidden: WriteRefusal,
): WriteOutcome<never> {
	if (error.code === "P0002") return null;
	if (error.code === "42501") {
		return { refusal: { ...forbidden, message: error.message || forbidden.message } };
	}
	if (error.code === "55000") {
		const already = error.message.includes("already has an open");
		const refusal = already
			? WORKLOAD_REPORT_REFUSAL.alreadyOpen
			: error.message.includes("no longer open")
			? WORKLOAD_REPORT_REFUSAL.notOpen
			: WORKLOAD_REPORT_REFUSAL.notUnderWay;
		return { refusal };
	}
	if (error.code === "22023") {
		return { refusal: { status: 422, message: error.message, errors: { report: "invalid" } } };
	}
	if (error.code === "23505") return { refusal: WORKLOAD_REPORT_REFUSAL.alreadyOpen };
	return { refusal: refusalFrom(error.message, "report") };
}

/** `projects.file_workload_report` — the new report's id, or `null` for a ticket the caller cannot address. */
export async function fileWorkloadReportRow(
	actor: ReadActor & { accessToken: string },
	input: FileWorkloadReport,
): Promise<WriteOutcome<string>> {
	if (!UUID_RE.test(input.ticketId)) return null;
	// Tier 1 (T&S P2c; PRD-D21): a contact or payment detail in the reason the client reads is refused
	// before anything is written; Tier 2 masks whatever reaches the row another way.
	const leaked = await screenSurface(
		[{ field: "reason", text: input.reason }],
		surfacePorts(actor, "workload_report", "ticket", input.ticketId),
	);
	if (leaked) return { refusal: leaked };
	const { data, error } = await projectsDb(actor).rpc("file_workload_report", {
		p_ticket_id: input.ticketId,
		p_reason: input.reason,
		p_reported_intensity: input.suggestedIntensity ?? null,
	});
	if (!error) return { data: String(data) };
	return refusalOf(error, WORKLOAD_REPORT_REFUSAL.notAssignee);
}

/** `projects.answer_workload_report` — the ticket's new status, or `null` for an unknown report. */
export async function answerWorkloadReportRow(
	actor: ReadActor & { accessToken: string },
	input: AnswerWorkloadReport,
): Promise<WriteOutcome<{ reportStatus: string; ticketStatus: string; workload: number }>> {
	if (!UUID_RE.test(input.reportId)) return null;
	const { data, error } = await projectsDb(actor).rpc("answer_workload_report", {
		p_report_id: input.reportId,
		p_new_intensity: input.newIntensity,
	});
	if (!error) {
		const row = (data ?? {}) as {
			report_status?: string;
			ticket_status?: string;
			workload_intensity?: number | string;
		};
		return {
			data: {
				reportStatus: row.report_status ?? "adjusted",
				ticketStatus: row.ticket_status ?? "in_progress",
				workload: figure(row.workload_intensity ?? null) ?? input.newIntensity,
			},
		};
	}
	return refusalOf(error, WORKLOAD_REPORT_REFUSAL.notReviewer);
}

// #endregion
