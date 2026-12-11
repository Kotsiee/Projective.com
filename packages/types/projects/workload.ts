import { z } from "zod";
import { isWorkLockedStatus } from "./work-status.ts";

/**
 * projects.workload — a freelancer's own workload against their caps: the Workload Capacity Gauge
 * (PRODUCT_SPEC §Resource Allocation & Ticketing, 3. Concurrency Limits).
 *
 * The figures come from `projects.get_my_workload_capacity()`, which takes no argument and answers only
 * about `auth.uid()`; the two-argument `projects.get_workload_capacity` it wraps stays ungranted. The
 * cap itself is enforced by `projects.check_ticket_capacity` on every claim and assignment: the rules
 * below only decide what to SAY before a click, in that function's own words, and never permit a
 * claim the door would refuse.
 */

// #region Row
/** `projects.get_my_workload_capacity()`'s jsonb, key for key (`NULL` signed out). */
export const WorkloadCapacityRowSchema = z.object({
	user_id: z.string().uuid(),
	/** Σ W_i over the tickets held: claimed · in_progress · in_review · reported_hidden. */
	current: z.number().min(0),
	/** `org.freelancer_profiles.max_workload_intensity`, else `global_workload_cap_default`. */
	cap: z.number().min(0),
	ratio: z.number().min(0).nullable(),
	ticket_count: z.number().int().min(0),
	/** Always `null` here: the self-reader passes no project. */
	project_current: z.number().min(0).nullable(),
	/** The caller's held W_i in each stage they hold work in (stage uuid = the board's stage id). */
	stages: z.array(z.object({ stage_id: z.string().uuid(), current: z.number().min(0) })).max(500),
});
export type WorkloadCapacityRow = z.infer<typeof WorkloadCapacityRowSchema>;
// #endregion

// #region DTO
/** What `GET /api/projects/workload` answers: the caller's own load, never anyone else's. */
export const WorkloadCapacitySchema = z.object({
	/** Σ W_i over the tickets the caller holds. */
	current: z.number().min(0),
	/** The caller's global cap. */
	cap: z.number().min(0),
	/** How many held tickets make up {@link current}. */
	ticketCount: z.number().int().min(0),
	/** The caller's held W_i per stage, for the stage's hard cap (`max_concurrent_intensity`). */
	stages: z.array(z.object({ stageId: z.string().max(80), current: z.number().min(0) })).max(500),
});
export type WorkloadCapacity = z.infer<typeof WorkloadCapacitySchema>;

/** The row as the DTO: the user id stays server-side; the caller already knows who they are. */
export function toWorkloadCapacity(row: WorkloadCapacityRow): WorkloadCapacity {
	return {
		current: row.current,
		cap: row.cap,
		ticketCount: row.ticket_count,
		stages: row.stages.map((s) => ({ stageId: s.stage_id, current: s.current })),
	};
}

/** The caller's held W_i in one stage; `0` where they hold nothing there. */
export function stageLoadOf(capacity: Pick<WorkloadCapacity, "stages">, stageId: string): number {
	return capacity.stages.find((s) => s.stageId === stageId)?.current ?? 0;
}
// #endregion

// #region Rules
/** The W_i of one standard-weight ticket ("a cap of 2.0 == max two standard-weight tickets"). */
export const STANDARD_TICKET_WI = 1;

/** Where the load sits against the cap: room, under one standard ticket of room, or none. */
export type WorkloadLevel = "normal" | "near" | "at";

/**
 * `at` once the load has reached the cap (nothing more can be claimed); `near` while less than one
 * standard ticket of room is left; `normal` otherwise.
 */
export function workloadLevel(capacity: Pick<WorkloadCapacity, "current" | "cap">): WorkloadLevel {
	const room = capacity.cap - capacity.current;
	if (room <= 0) return "at";
	return room < STANDARD_TICKET_WI ? "near" : "normal";
}

/**
 * A W_i figure as `trim_scale(numeric(6,2))` prints it: two decimals at most, trailing zeros dropped
 * ("2", "2.5", "0.75").
 */
export function formatIntensity(value: number): string {
	return String(Math.round(Math.max(0, value) * 100) / 100);
}

/** The caller's load in one stage and that stage's cap (`NULL` = unlimited). */
export interface StageLoad {
	current: number;
	cap: number | null;
}

/** What claiming one ticket would do to the caller's load, and why it would be refused. */
export interface ClaimCapacityVerdict {
	allowed: boolean;
	scope: "global" | "stage" | null;
	/** `check_ticket_capacity`'s sentence for the refusal, word for word; `null` when allowed. */
	reason: string | null;
	ticketWi: number;
	globalProjected: number;
	globalCap: number;
}

/**
 * `projects.check_ticket_capacity`'s verdict for a ticket the caller does not hold yet, in its order
 * (the global cap first, then the stage's) and its sentences. A pure mirror for the copy beside Claim:
 * the door re-checks under a lock and its answer wins.
 */
export function claimCapacityVerdict(
	capacity: Pick<WorkloadCapacity, "current" | "cap">,
	ticketWi: number,
	stage?: StageLoad | null,
): ClaimCapacityVerdict {
	const globalProjected = capacity.current + ticketWi;
	const base = { ticketWi, globalProjected, globalCap: capacity.cap };
	if (globalProjected > capacity.cap) {
		return {
			...base,
			allowed: false,
			scope: "global",
			reason: globalCapReason(ticketWi, globalProjected, capacity.cap),
		};
	}
	if (stage && stage.cap !== null && stage.current + ticketWi > stage.cap) {
		return {
			...base,
			allowed: false,
			scope: "stage",
			reason: stageCapReason(ticketWi, stage.current + ticketWi, stage.cap),
		};
	}
	return { ...base, allowed: true, scope: null, reason: null };
}

/** `check_ticket_capacity`'s global refusal. */
export function globalCapReason(ticketWi: number, projected: number, cap: number): string {
	return `Claiming this ticket (intensity ${
		formatIntensity(ticketWi)
	}) would put your global workload at ${formatIntensity(projected)}, over your cap of ${
		formatIntensity(cap)
	}. Submit current work before taking on more.`;
}

/** `check_ticket_capacity`'s stage refusal. */
export function stageCapReason(ticketWi: number, projected: number, cap: number): string {
	return `Claiming this ticket (intensity ${
		formatIntensity(ticketWi)
	}) would put your workload in this stage at ${
		formatIntensity(projected)
	}, over the stage cap of ${formatIntensity(cap)}.`;
}
// #endregion

// #region Workload report (PM-WP5a)
/**
 * A freelancer's report that a ticket's $W_i$ is too low (PRODUCT_SPEC §Dispute Mechanism: Workload
 * Intensity Reporting; Decisions #290, #519, #597). Filing suspends the ticket (`reported_hidden`) for
 * the report window with its assignee and held escrow kept; the client answers by raising the $W_i$
 * (`projects.answer_workload_report`), or the window lapses and both sides are penalised
 * (`projects.fn_resolve_expired_workload_reports`), or a settlement closes it `acknowledged`.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reportUuid = z.string().regex(UUID_RE, "Expected a UUID.");

/** `projects.workload_report_status`, member for member and in order. */
export const WorkloadReportStatus = z.enum([
	"open",
	"acknowledged",
	"adjusted",
	"expired_penalized",
	"dismissed_bad_faith",
]);
export type WorkloadReportStatus = z.infer<typeof WorkloadReportStatus>;

/** A $W_i$ as `numeric(4,2)` stores it: strictly positive, at most 99.99. */
export const WorkloadFigure = z.number().positive().max(99.99);

/** The longest reason the filing door takes (`projects.file_workload_report`, 22023 past it). */
export const WORKLOAD_REPORT_REASON_MAX = 2000;

/** A row of `projects.ticket_workload_reports`, column for key (`projects-tables.contract.test.ts`). */
export const WorkloadReportSchema = z.object({
	id: reportUuid,
	ticketId: reportUuid,
	reporterUserId: reportUuid,
	/** The ticket's $W_i$ when the report was filed. */
	claimedIntensity: WorkloadFigure.nullable(),
	/** The $W_i$ the freelancer suggested, above the claimed one, or `null`. */
	reportedIntensity: WorkloadFigure.nullable(),
	reason: z.string(),
	status: WorkloadReportStatus,
	/** When the report window ends: the sweep's clock and the card's countdown. */
	hiddenUntil: z.string().nullable(),
	createdAt: z.string(),
	resolvedAt: z.string().nullable(),
});
export type WorkloadReport = z.infer<typeof WorkloadReportSchema>;

/** The board's address for the ticket the action is about. */
const ticketAddress = {
	projectId: z.string().min(1).max(120),
	ticketId: z.string().min(1).max(120),
};

/** `POST /api/projects/ticket/workload-report` `{ action: "file" }`: the assignee reports the ticket. */
export const FileWorkloadReportSchema = z.object({
	action: z.literal("file"),
	...ticketAddress,
	reason: z.string().trim().min(1, "Say why the W_i is too low.").max(
		WORKLOAD_REPORT_REASON_MAX,
		`Keep it under ${WORKLOAD_REPORT_REASON_MAX} characters.`,
	),
	/** The $W_i$ the freelancer suggests; the door refuses one that is not above the current one. */
	suggestedIntensity: WorkloadFigure.nullable().optional(),
});
export type FileWorkloadReport = z.infer<typeof FileWorkloadReportSchema>;

/** `POST /api/projects/ticket/workload-report` `{ action: "answer" }`: a client reviewer raises $W_i$. */
export const AnswerWorkloadReportSchema = z.object({
	action: z.literal("answer"),
	...ticketAddress,
	reportId: reportUuid,
	/** The new $W_i$, above the ticket's current one. */
	newIntensity: WorkloadFigure,
});
export type AnswerWorkloadReport = z.infer<typeof AnswerWorkloadReportSchema>;

/** The route's body: one of the two actions. */
export const WorkloadReportActionSchema = z.discriminatedUnion("action", [
	FileWorkloadReportSchema,
	AnswerWorkloadReportSchema,
]);
export type WorkloadReportAction = z.infer<typeof WorkloadReportActionSchema>;

/**
 * The workload report a board card carries for its viewer: the ticket's latest report, stamped by the
 * board read (never derived in an island). `viewerCanAnswer` is the server's answer to "may I raise
 * this $W_i$" — review authority on an open report the viewer did not file — and the door asks the
 * database again either way.
 */
export const BoardWorkloadReportSchema = z.object({
	reportId: reportUuid,
	status: WorkloadReportStatus,
	/** When an open report's window ends (the countdown), or `null` once it is resolved. */
	hiddenUntil: z.string().max(40).nullable(),
	claimedIntensity: WorkloadFigure.nullable(),
	reportedIntensity: WorkloadFigure.nullable(),
	/** Shown to the reporter and the client's reviewers, who are the card's only viewers while it is hidden. */
	reason: z.string().max(WORKLOAD_REPORT_REASON_MAX),
	resolvedAt: z.string().max(40).nullable(),
	viewerIsReporter: z.boolean(),
	viewerCanAnswer: z.boolean(),
});
export type BoardWorkloadReport = z.infer<typeof BoardWorkloadReportSchema>;

/**
 * May this viewer file a report on this ticket now? The filing door's own precondition, mirrored for
 * the stub and for the card's server flag: the viewer works the ticket, the work is under way, and no
 * report on it is open.
 */
export function canFileWorkloadReport(input: {
	viewerIsAssignee: boolean;
	status: string;
	openReport: boolean;
}): boolean {
	return input.viewerIsAssignee && !input.openReport && isWorkLockedStatus(input.status);
}

/**
 * May this viewer answer the report? The answering door's precondition: review authority on the
 * project, an open report on a suspended ticket, and the viewer is not the person who filed it.
 */
export function canAnswerWorkloadReport(input: {
	viewerReviews: boolean;
	viewerIsReporter: boolean;
	viewerIsAssignee: boolean;
	reportStatus: WorkloadReportStatus;
	ticketStatus: string;
}): boolean {
	return input.viewerReviews && !input.viewerIsReporter && !input.viewerIsAssignee &&
		input.reportStatus === "open" && input.ticketStatus === "reported_hidden";
}

/** Whether a raise answers the report: strictly above the current $W_i$ and within `numeric(4,2)`. */
export function raisesWorkload(current: number, next: number): boolean {
	return WorkloadFigure.safeParse(next).success && next > current;
}

/**
 * The report window's seeded length (`workload_report_window_hours`, 00005001). The stub's clock only:
 * live, `projects.fn_open_workload_report` reads the dial.
 */
export const WORKLOAD_REPORT_WINDOW_HOURS = 48;

/**
 * Where a suspended ticket goes back to when its report closes (`projects.fn_resume_reported_ticket`,
 * PRD-G11): into work when its escrow is still held or it is a personal project, which carries no money;
 * otherwise to `todo`, where any unfunded ticket waits for its hold (no hold, no work, Decision #165).
 */
export function resumedTicketStatus(
	input: { escrowHeld: boolean; personal: boolean },
): "in_progress" | "todo" {
	return input.escrowHeld || input.personal ? "in_progress" : "todo";
}
// #endregion
