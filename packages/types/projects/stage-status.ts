import { z } from "zod";
import type { TicketStatus } from "./board.ts";
import type { StageStatus } from "./rows.ts";

/**
 * projects.stage-status — what a stage SAYS it is, derived from its work (PM-S3; audit X19, DL S3).
 *
 * A stage's stored `project_stages.status` ({@link StageStatus}) is the money doors' settlement record
 * alone: `fund_stage` opens the work, the hire doors mark a staffed stage `assigned`, `approve_stage`
 * writes `paid` and the Fair Exit and the project cancel write `cancelled`. Nothing else may write it
 * (`projects.fn_guard_stage_status`), and `submitted`, `approved` and `revisions` are reserved: no
 * function writes them. So the column says where the MONEY stands, never what the work is doing, and
 * every surface that shows a stage's status shows {@link StageDisplayStatus} instead, which the server
 * reads from the stage's tickets (`projects.get_stage_display_statuses`) and carries on its DTOs.
 *
 * {@link deriveStageDisplayStatus} is the one rule, PRODUCT_MANAGEMENT §3.4's rollup, mirrored in SQL by
 * `projects.fn_stage_display_status` (Decision #338, ruling P5 (e)). `supabase/probes/stage_display_status.sql`
 * holds one truth table that the probe runs through the SQL function and `stage-status.test.ts` runs
 * through this one, so the two cannot drift.
 *
 * This module is a LEAF at runtime: it imports only types, so `board.ts` can carry
 * {@link StageDisplaySchema} without an import cycle.
 */

// #region Vocabulary
/**
 * A stage's display status (PRODUCT_MANAGEMENT §3.4). `completed` is named as the project's own
 * completion is (PROJECTS EX1: `project_status` `completed`).
 *
 * - `draft` — no work on it yet (no ticket, or every ticket cancelled).
 * - `backlog` — its least-advanced work is captured, not ready (the board's New column).
 * - `ready` — work in the claim pool (`todo`).
 * - `claimed` — work claimed and not yet started.
 * - `in_progress` — work being done, in review or suspended by a workload report.
 * - `completed` — every ticket done (or cancelled, with at least one done), or the stage paid.
 * - `disputed` — an open dispute on one of its escrows.
 * - `cancelled` — the stage was settled by a Fair Exit or the project's cancel.
 */
export const StageDisplayStatus = z.enum([
	"draft",
	"backlog",
	"ready",
	"claimed",
	"in_progress",
	"completed",
	"disputed",
	"cancelled",
]);
export type StageDisplayStatus = z.infer<typeof StageDisplayStatus>;

/**
 * The word a stage's display status reads as, in the board's display vocabulary (Decision #35: the
 * backlog column is "New").
 */
export const STAGE_DISPLAY_LABEL: Record<StageDisplayStatus, string> = {
	draft: "Draft",
	backlog: "New",
	ready: "Ready",
	claimed: "Claimed",
	in_progress: "In progress",
	completed: "Completed",
	disputed: "Disputed",
	cancelled: "Cancelled",
};

/** The word for the blocked flag, read after the status ("In progress · Blocked"). */
export const STAGE_BLOCKED_LABEL = "Blocked";

/**
 * The tone a display status is drawn in — a key the surfaces' stylesheets resolve to a semantic token
 * (`progress` → `--primary`, `success` → `--success`, `warning` → `--warning`, `info` → `--info`;
 * `neutral` and `muted` are the secondary text).
 */
export type StageDisplayTone = "neutral" | "info" | "progress" | "success" | "warning" | "muted";

export const STAGE_DISPLAY_TONE: Record<StageDisplayStatus, StageDisplayTone> = {
	draft: "neutral",
	backlog: "neutral",
	ready: "info",
	claimed: "progress",
	in_progress: "progress",
	completed: "success",
	disputed: "warning",
	cancelled: "muted",
};

/**
 * A stage's display status as the server sends it: the status, and whether work still standing on it
 * is blocked (suspended by a workload report, or its hold was refused).
 */
export const StageDisplaySchema = z.object({
	status: StageDisplayStatus,
	blocked: z.boolean(),
});
export type StageDisplay = z.infer<typeof StageDisplaySchema>;
// #endregion

// #region The rule
/** One child of a stage: a ticket on it now, or one that passed through it. */
export interface StageChild {
	/** Its `ticket_status`. A ticket that passed through the stage counts as `completed` here. */
	status: TicketStatus;
	/** Whether its hold was refused (`payment_status` `needs_funding`, Decision #165). */
	needsFunding: boolean;
}

/** What a stage's display status is derived from. */
export interface StageDisplayInput {
	/** The stored settlement status. `paid` and `cancelled` are terminal and win. */
	settlement: StageStatus;
	/**
	 * The tickets on the stage now, plus those that passed through it (a released escrow of theirs for
	 * this stage), which the server reports as `completed`.
	 */
	children: readonly StageChild[];
	/** Whether an open dispute stands on one of the stage's escrows. */
	disputed: boolean;
}

const TERMINAL_CHILD: ReadonlySet<TicketStatus> = new Set(["completed", "cancelled"]);
const WORKING_CHILD: ReadonlySet<TicketStatus> = new Set([
	"in_progress",
	"in_review",
	"reported_hidden",
]);

/**
 * A stage's display status (PRODUCT_MANAGEMENT §3.4), the TypeScript twin of
 * `projects.fn_stage_display_status`.
 *
 * A terminal settlement wins (`paid` reads `completed`, `cancelled` reads `cancelled`). Otherwise an
 * open dispute reads `disputed`, and otherwise the stage reads the least-advanced meaningful state of
 * its children: `completed` when every child is terminal and at least one completed; `in_progress`
 * when any is in progress, in review or suspended; then `claimed`, `ready` and `backlog`; and `draft`
 * when there is no child or every child was cancelled. `blocked` is set on an unsettled stage while a
 * child still standing is suspended by a workload report or its hold was refused. The reserved stored
 * values (`submitted`, `approved`, `revisions`) read from the children like any unsettled stage.
 */
export function deriveStageDisplayStatus(input: StageDisplayInput): StageDisplay {
	const settled = input.settlement === "paid" || input.settlement === "cancelled";
	const blocked = !settled &&
		input.children.some((c) =>
			!TERMINAL_CHILD.has(c.status) && (c.status === "reported_hidden" || c.needsFunding)
		);
	return { status: statusOf(input), blocked };
}

function statusOf({ settlement, children, disputed }: StageDisplayInput): StageDisplayStatus {
	if (settlement === "paid") return "completed";
	if (settlement === "cancelled") return "cancelled";
	if (disputed) return "disputed";
	const statuses = children.map((c) => c.status);
	if (
		statuses.length > 0 && statuses.every((s) => TERMINAL_CHILD.has(s)) &&
		statuses.includes("completed")
	) {
		return "completed";
	}
	if (statuses.some((s) => WORKING_CHILD.has(s))) return "in_progress";
	if (statuses.includes("claimed")) return "claimed";
	if (statuses.includes("todo")) return "ready";
	if (statuses.includes("backlog")) return "backlog";
	return "draft";
}

/**
 * A stage's display status from only what the caller can see: its stored settlement and the tickets
 * on it the read returned. The live reads use the server's own derivation
 * (`projects.get_stage_display_statuses`), which also counts the tickets that passed through and the
 * disputes, both behind the `finance` schema; this is the fallback for a stage that read returned no
 * row for (a guest's read, which the reader does not serve), and the stub path's rule (stub parity).
 */
export function stageDisplayFromTickets(
	settlement: StageStatus,
	tickets: readonly { status: TicketStatus; needsFunding?: boolean }[],
	disputed = false,
): StageDisplay {
	return deriveStageDisplayStatus({
		settlement,
		children: tickets.map((t) => ({ status: t.status, needsFunding: t.needsFunding ?? false })),
		disputed,
	});
}

/** Whether a stage's display status counts as delivered work (the progress meters' numerator). */
export function stageDelivered(display: Pick<StageDisplay, "status">): boolean {
	return display.status === "completed";
}

/** "In progress", or "In progress · Blocked": the status and its flag, as one line of meta text. */
export function stageDisplayLine(display: StageDisplay): string {
	const word = STAGE_DISPLAY_LABEL[display.status];
	return display.blocked ? `${word} · ${STAGE_BLOCKED_LABEL}` : word;
}
// #endregion
