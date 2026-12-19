import type {
	DeleteProject,
	ProjectDeletability,
	ProjectDeleteBlocker,
	ProjectDeleted,
	ProjectDuplicated,
} from "@projective/types/projects";
import { ProjectDeleteBlocker as DeleteBlocker } from "@projective/types/projects";
import type { ReadActor } from "../read-actor.ts";
import { projectsDb, resolveProjectRef } from "./live-support.ts";
import type { WriteOutcome, WriteRefusal } from "./live-writes.ts";
import { settlementRefusal } from "./live-settlement.ts";

/**
 * The live doors for duplicating and permanently deleting a project (Decision #779). Each is one RPC
 * in the caller's JWT context; the functions check the owner themselves, so nothing here decides who
 * may act. See `projects.duplicate_project`, `projects.project_deletability`, `projects.delete_project`.
 */

type LiveActor = ReadActor & { accessToken: string };
type PgError = { code?: string; message?: string; details?: string | null };

// #region Helpers
/** The project's id and slug for a route address, or `null` when this viewer cannot see it. */
async function projectOf(
	actor: LiveActor,
	projectRef: string,
): Promise<{ id: string; slug: string } | null> {
	return await resolveProjectRef<{ id: string; slug: string }>(
		projectsDb(actor),
		"id, slug",
		projectRef,
	);
}

/** The blocker a 55000 refusal names in its DETAIL, when it names one this schema knows. */
function blockerOf(details: string | null | undefined): ProjectDeleteBlocker | null {
	try {
		const parsed = DeleteBlocker.safeParse(
			(JSON.parse(details ?? "null") as { reason?: unknown } | null)?.reason,
		);
		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}

/** A refusal from one of the three doors, keeping a delete blocker as `errors.project`. */
function refusalOf(error: PgError): WriteRefusal {
	const refusal = settlementRefusal(error as Parameters<typeof settlementRefusal>[0], "project");
	const blocker = error.code === "55000" ? blockerOf(error.details) : null;
	return blocker ? { ...refusal, errors: { project: blocker } } : refusal;
}
// #endregion

// #region Doors
/** Copy the project as a new unpublished draft owned by the caller. */
export async function duplicateProjectRow(
	actor: LiveActor,
	projectRef: string,
): Promise<WriteOutcome<ProjectDuplicated>> {
	const project = await projectOf(actor, projectRef);
	if (!project) return null;
	const { data, error } = await projectsDb(actor).rpc("duplicate_project", {
		p_project_id: project.id,
	});
	if (error) return { refusal: refusalOf(error) };
	const slug = (data as { slug?: unknown } | null)?.slug;
	if (typeof slug !== "string" || !slug) {
		throw new Error("duplicate_project answered without a slug");
	}
	return { data: { slug } };
}

/** Whether the caller may delete the project outright, and if not, why not. */
export async function projectDeletabilityRow(
	actor: LiveActor,
	projectRef: string,
): Promise<WriteOutcome<ProjectDeletability>> {
	const project = await projectOf(actor, projectRef);
	if (!project) return null;
	const { data, error } = await projectsDb(actor).rpc("project_deletability", {
		p_project_id: project.id,
	});
	if (error) return { refusal: refusalOf(error) };
	const raw = (data ?? {}) as { deletable?: unknown; reason?: unknown };
	const reason = DeleteBlocker.safeParse(raw.reason);
	return {
		data: { deletable: raw.deletable === true, reason: reason.success ? reason.data : null },
	};
}

/** Delete the project and everything only it holds, once the owner typed its name. */
export async function deleteProjectRow(
	actor: LiveActor,
	input: DeleteProject,
): Promise<WriteOutcome<ProjectDeleted>> {
	const project = await projectOf(actor, input.projectId);
	if (!project) return null;
	const { error } = await projectsDb(actor).rpc("delete_project", {
		p_project_id: project.id,
		p_confirm_title: input.confirmTitle,
	});
	if (error) return { refusal: refusalOf(error) };
	return { data: { slug: project.slug } };
}
// #endregion
