import { z } from "zod";

/**
 * Duplicating and permanently deleting a project (Decision #779): `projects.duplicate_project`,
 * `projects.project_deletability` and `projects.delete_project`.
 *
 * A duplicate is a new unpublished draft holding what the owner wrote (brief, terms, stages with their
 * scope, price, dependency and roles, skills, reference files) and nobody else: no ticket, member, hire,
 * applicant, invitation or message. A delete is permanent and offered only where nothing outside the
 * owner's side depends on the project; every other project archives or cancels as before.
 */

// #region Requests
/** A project address as a route carries it (`prj-…`). */
const ProjectRef = z.string().min(1).max(120);

export const DuplicateProjectSchema = z.object({ projectId: ProjectRef });
export type DuplicateProject = z.infer<typeof DuplicateProjectSchema>;

/** The owner types the project's name to confirm; the database compares it, case and edge spaces aside. */
export const DeleteProjectSchema = z.object({
	projectId: ProjectRef,
	confirmTitle: z.string().trim().min(1, "Type the project's name to delete it.").max(200),
});
export type DeleteProject = z.infer<typeof DeleteProjectSchema>;
// #endregion

// #region Answers
/**
 * Why a project is not deleted outright, as `projects.fn_project_delete_blocker` names it: a bought
 * service, money that moved, people hired or working, applicants, or reviews.
 */
export const ProjectDeleteBlocker = z.enum([
	"bought_service",
	"money",
	"hires",
	"applicants",
	"reviews",
]);
export type ProjectDeleteBlocker = z.infer<typeof ProjectDeleteBlocker>;

export const ProjectDeletabilitySchema = z.object({
	deletable: z.boolean(),
	reason: ProjectDeleteBlocker.nullable(),
});
export type ProjectDeletability = z.infer<typeof ProjectDeletabilitySchema>;

export const ProjectDuplicatedSchema = z.object({ slug: z.string().min(1) });
export type ProjectDuplicated = z.infer<typeof ProjectDuplicatedSchema>;

export const ProjectDeletedSchema = z.object({ slug: z.string().min(1) });
export type ProjectDeleted = z.infer<typeof ProjectDeletedSchema>;
// #endregion
