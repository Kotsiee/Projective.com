import type { SupabaseClient } from "supabaseClient";
import {
	type StageDisplay,
	stageDisplayFromTickets,
	StageDisplayStatus,
	StageStatus,
	TicketStatus,
} from "@projective/types/projects";

/**
 * stage-display — the one server read of what a stage SAYS it is (PM-S3; audit X19, DL S3).
 *
 * A stage's stored `project_stages.status` is the money doors' settlement record, never its display:
 * every surface that shows a stage's status (the board's stage refs and columns, the lane, the
 * timeline, the overview's and the feed's progress, the submissions tree) reads the derived value this
 * module returns. `projects.get_stage_display_statuses` derives it in SQL from every ticket on the stage
 * and every ticket that passed through it, and from the disputes on its escrows, which a viewer's own
 * reads cannot see (`finance` is not readable from a client, and the tickets policies hide some work).
 *
 * The read is a SECURITY DEFINER that answers only for stages the caller can already read, and only to
 * signed-in callers. A stage it returns no row for (a guest's read, or a failed call) derives from what
 * the caller's own read saw ({@link stageDisplayFallback}): the same rule
 * (`deriveStageDisplayStatus`), over the visible tickets, with nothing passed through and no dispute.
 */

// #region The read
/** What the reader says of one stage. */
export interface StageDisplayFact {
	display: StageDisplay;
	/** A revision round on the stage is awaiting payment or being worked (the lane's revision signal). */
	revisionsOpen: boolean;
}

interface DisplayRow {
	project_id: string;
	stage_id: string;
	display_status: string;
	blocked: boolean | null;
	revisions_open: boolean | null;
}

/**
 * The display status of every readable stage of the given projects, keyed by stage id. One call for any
 * number of projects (the feed asks for a page of them). Returns an empty map on failure, so every stage
 * falls back to {@link stageDisplayFallback}: a status derived from fewer facts is still the rule's,
 * where a failed read must not blank a surface.
 *
 * `db` is a client on the `projects` schema in the caller's own JWT context.
 */
export async function fetchStageDisplays(
	db: SupabaseClient,
	projectIds: readonly string[],
): Promise<Map<string, StageDisplayFact>> {
	const out = new Map<string, StageDisplayFact>();
	const ids = [...new Set(projectIds.filter((id) => typeof id === "string" && id.length > 0))];
	if (ids.length === 0) return out;
	const { data, error } = await db.rpc("get_stage_display_statuses", { p_project_ids: ids });
	if (error || !Array.isArray(data)) return out;
	for (const row of data as DisplayRow[]) {
		const status = StageDisplayStatus.safeParse(row.display_status);
		if (!status.success || typeof row.stage_id !== "string") continue;
		out.set(row.stage_id, {
			display: { status: status.data, blocked: row.blocked === true },
			revisionsOpen: row.revisions_open === true,
		});
	}
	return out;
}
// #endregion

// #region The fallback
/** The ticket columns {@link stageDisplayFallback} reads: a status and the payment status. */
export interface VisibleTicket {
	status: string | null;
	payment_status?: string | null;
}

/**
 * A stage's display status from the caller's own rows: its stored settlement and the tickets on it the
 * read returned. An unknown settlement reads as unsettled (`open`), so the tickets decide; an unknown
 * ticket status is skipped rather than guessed.
 */
export function stageDisplayFallback(
	settlement: string | null | undefined,
	tickets: readonly VisibleTicket[],
): StageDisplay {
	const parsed = StageStatus.safeParse(settlement);
	const visible = tickets.flatMap((t) => {
		const status = TicketStatus.safeParse(t.status);
		return status.success
			? [{ status: status.data, needsFunding: t.payment_status === "needs_funding" }]
			: [];
	});
	return stageDisplayFromTickets(parsed.success ? parsed.data : "open", visible);
}

/**
 * The display status for one stage: the reader's, else the fallback over the tickets standing on it in
 * the caller's own read.
 */
export function stageDisplayFor(
	facts: ReadonlyMap<string, StageDisplayFact>,
	stage: { id: string; status: string | null | undefined },
	ticketsOnStage: readonly VisibleTicket[],
): StageDisplay {
	return facts.get(stage.id)?.display ?? stageDisplayFallback(stage.status, ticketsOnStage);
}
// #endregion
