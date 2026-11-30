import type { SupabaseClient } from "supabaseClient";

/**
 * stage-openings — the one server read of when a stage opens for work (PM-D7b; Decision #338 ruling P3,
 * Decision #608).
 *
 * A stage that waits for another (`dependent_on_stage`) is closed to claims, assignments and any entry
 * into work until it opens. Whether it is waiting, and when it opens, are decided in SQL
 * (`projects.get_stage_openings`, over `projects.fn_stage_is_open` and `projects.fn_stage_opens_at`):
 * the opening time counts from the predecessor's completion, or back from its deadline for a negative
 * delay, which a client's own reads cannot resolve. The surfaces (the board's stage refs, the stage
 * header, the Timeline) read the answer, never derive it.
 *
 * The read is a SECURITY DEFINER that answers only a caller with access to the project. A stage it
 * returns no row for (a failed call, or a guest) reads as open: the doors still refuse work on a waiting
 * stage in its own words, so a missing line costs a hint, never a wrong action.
 */

// #region The read
/** What the reader says of one stage. */
export interface StageOpening {
	/** The predecessor's stage id while this stage waits for it; `null` once open. */
	waitingForStageId: string | null;
	/** ISO instant it opens, once known; `null` while unknown, for good, or once open. */
	opensAt: string | null;
	/** ISO instant it opened; `null` while waiting, and for a stage added after publish that never waited. */
	openedAt: string | null;
}

interface OpeningRow {
	stage_id: string;
	waiting: boolean | null;
	waiting_for: string | null;
	opens_at: string | null;
	opened_at: string | null;
}

/**
 * Every live stage's opening for one project, keyed by stage id. Returns an empty map on failure, so
 * every stage reads as open ({@link stageOpeningFor}).
 *
 * `db` is a client on the `projects` schema in the caller's own JWT context.
 */
export async function fetchStageOpenings(
	db: SupabaseClient,
	projectId: string,
): Promise<Map<string, StageOpening>> {
	const out = new Map<string, StageOpening>();
	if (!projectId) return out;
	const { data, error } = await db.rpc("get_stage_openings", { p_project_id: projectId });
	if (error || !Array.isArray(data)) return out;
	for (const row of data as OpeningRow[]) {
		if (typeof row.stage_id !== "string") continue;
		const waiting = row.waiting === true && typeof row.waiting_for === "string";
		out.set(row.stage_id, {
			waitingForStageId: waiting ? row.waiting_for : null,
			opensAt: waiting && typeof row.opens_at === "string" ? row.opens_at : null,
			openedAt: typeof row.opened_at === "string" ? row.opened_at : null,
		});
	}
	return out;
}
// #endregion

// #region The DTO fields
/**
 * The two DTO fields a stage carries (`BoardStageRef.waitingFor` / `opensAt`): the predecessor's NAME
 * while the stage waits, and when it opens once known. `names` resolves the predecessor's id; a
 * predecessor the read could not name still reads as waiting, as "the stage before it".
 */
export function stageOpeningFor(
	openings: ReadonlyMap<string, StageOpening>,
	stageId: string,
	names: ReadonlyMap<string, string>,
): { waitingFor: string | null; opensAt: string | null } {
	const opening = openings.get(stageId);
	if (!opening?.waitingForStageId) return { waitingFor: null, opensAt: null };
	const name = names.get(opening.waitingForStageId)?.trim();
	return {
		waitingFor: (name && name.length > 0 ? name : "the stage before it").slice(0, 200),
		opensAt: opening.opensAt,
	};
}
// #endregion
