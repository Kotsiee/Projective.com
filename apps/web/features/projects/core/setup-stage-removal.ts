import { type ProjectSetup, reconcileSetup } from "../types/projects-types.ts";
import { ProjectSidebarService } from "./ProjectSidebarService.ts";
import { settleSaves } from "./setup-persistence.ts";
import { onboardingSim, patchSetup, reportError } from "./setup-signals.ts";
import { markSetupCommitted, setupBaseline, setupDraft } from "./setup-store.ts";
import { isOnline } from "@web/utils/network.ts";

/**
 * Setup stage removal — what the stage list's Remove does (PROJECTS ST2, Decision #553). A PATCH never
 * removes a stage (the reconcile keeps every stored stage it omits), so a saved stage leaves through
 * its own door, `DELETE /api/projects/:id/stages/:stageId`, before the draft lets go of it.
 *
 * @module
 */

// #region Removal
/**
 * What Remove did to one stage.
 *
 * - `dropped`: it was never saved (no slug), so it left the draft and nothing was sent.
 * - `removed`: it was saved and `removable`, the door deleted it, and it left the draft AND the
 *   baseline: the removal is already saved, so it must not read as an unsaved change, and the next
 *   save omits it legitimately.
 * - `confirm`: it has work or money on it, so nothing has moved yet: the caller asks the client to
 *   confirm an archive (StageLockedDialog, `STAGE_ARCHIVE_MESSAGE`) and then calls
 *   {@link archiveSetupStage} (PM-WP4b).
 * - `archived`: the door archived it, settling each ticket on it; it left the draft and the baseline.
 * - `failed`: the server could not be reached or refused for another reason, which is reported.
 */
export type StageRemoval = "dropped" | "removed" | "confirm" | "archived" | "failed";

/**
 * Remove one stage of the draft. The flag it reads is the server's (`StageSetup.removable`, from
 * `projects.stage_removability`), never a client rule: a touched stage asks for the archive's
 * confirmation first. The door decides again either way — a stage that gained a ticket since the read
 * is archived, never deleted, and the answer says which.
 */
export async function removeSetupStage(stageId: string): Promise<StageRemoval> {
	const stage = setupDraft.peek()?.stages.find((s) => s.id === stageId);
	if (!stage) return "failed";
	if (stage.slug === null) {
		dropStage(stageId, false);
		return "dropped";
	}
	if (!stage.removable) return "confirm";
	return await sendRemoval(stageId, stage.slug);
}

/**
 * Archive a touched stage once the client has confirmed (PM-WP4b): `projects.delete_stage` settles each
 * ticket on it — refunded before work started, its Fair Exit floor after — and archives it.
 */
export async function archiveSetupStage(stageId: string): Promise<StageRemoval> {
	const stage = setupDraft.peek()?.stages.find((s) => s.id === stageId);
	if (!stage || stage.slug === null) return "failed";
	return await sendRemoval(stageId, stage.slug);
}

/** The door, then the draft: whatever the door did, the stage left the project. */
async function sendRemoval(stageId: string, stageSlug: string): Promise<StageRemoval> {
	// The removal must not cross a save in flight: that save's payload still names the stage.
	await settleSaves();
	const draft = setupDraft.peek();
	if (!draft) return "failed";
	if (!isOnline.peek()) {
		reportError("Removing a stage needs a connection.");
		return "failed";
	}
	const res = await ProjectSidebarService.deleteStage(draft.slug, stageSlug, onboardingSim());
	if (!res.ok || !res.data) {
		reportError(res.message ?? "That stage was not removed — please try again.");
		return "failed";
	}
	dropStage(stageId, true);
	markSetupCommitted();
	return res.data.outcome === "archived" ? "archived" : "removed";
}

/**
 * Drop a stage from the draft, and from the baseline once the server has deleted it. A sibling that
 * waited for it waits for the one above it instead, as `delete_stage` leaves it.
 */
function dropStage(stageId: string, saved: boolean): void {
	const without = (setup: ProjectSetup) => ({
		stages: setup.stages.filter((s) => s.id !== stageId).map((s) =>
			s.startsWithId === stageId ? { ...s, startsWithId: null } : s
		),
	});
	const baseline = setupBaseline.peek();
	if (saved && baseline) setupBaseline.value = reconcileSetup(baseline, without(baseline));
	const draft = setupDraft.peek();
	if (draft) patchSetup(without(draft));
}
// #endregion
