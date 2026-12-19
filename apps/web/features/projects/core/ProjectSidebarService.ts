import { deleteProjects, getProjects, patchProjects, postProjects } from "./api.ts";
import { toSearchParams } from "./projects-state.ts";
import type { ProjectFeedParams } from "./projects-state.ts";
import type {
	ArchiveProject,
	CreatedProject,
	CreateProject,
	DeleteStageResult,
	LinkSources,
	ProjectDetail,
	ProjectFeedPayload,
	ProjectSetup,
	ProjectSummary,
	UpdateProject,
} from "../types/projects-types.ts";
import type { ProjectsResult } from "../types/results.ts";
import type { MarkViewSeenResult, ProjectNavView } from "../types/projects-types.ts";
import type {
	ProjectDeletability,
	ProjectDeleted,
	ProjectDuplicated,
} from "@projective/types/projects";

/**
 * ProjectSidebarService — the THIN client controller for the `/projects` middle-nav feed.
 *
 * A dumb object of named methods; each just builds a query string (or JSON body) and forwards to a
 * `/api/projects/*` route, returning a soft {@link ProjectsResult}. No fixtures, no query logic, no
 * scattered `fetch` — the feed island calls these for every client-side refinement (scope switch,
 * facet change, search) while the fat {@link ProjectBackendService} owns all
 * filtering/sorting/grouping (mirrors `ExploreService`).
 */

/**
 * The DEV-ONLY onboarding simulation as a query fragment, or nothing.
 *
 * It rides the URL rather than the JSON body because it is not part of the resource: `sim` says what
 * a developer wants to LOOK at, and folding it into `UpdateProject` would make a switcher setting a
 * field of the project. The server validates it against its own union and discards it outside
 * development, so nothing here needs to know the members.
 *
 * `auto` is omitted rather than sent. The absence of a simulation and a simulation that simulates
 * nothing are the same request, and sending one of them would put a developer-only parameter on every
 * ordinary save.
 */
function withSim(url: string, sim?: string): string {
	if (!sim || sim === "auto") return url;
	// The separator is derived rather than hardcoded: one of the two call sites already carries a
	// query string and the other does not, and a `&` on a bare path produces a parameter named
	// `&sim` that the server silently never sees.
	return `${url}${url.includes("?") ? "&" : "?"}sim=${encodeURIComponent(sim)}`;
}

export const ProjectSidebarService = {
	/** Fetch the context-scoped feed (rows + groups + scope/service matrices) for a param set. */
	list(params: ProjectFeedParams): Promise<ProjectsResult<ProjectFeedPayload>> {
		const qs = toSearchParams(params).toString();
		return getProjects<ProjectFeedPayload>(`/api/projects/list${qs ? `?${qs}` : ""}`);
	},

	/** Look up a single engagement by slug (deep-link prefetch / row focus). */
	item(slug: string): Promise<ProjectsResult<{ item: ProjectSummary }>> {
		return getProjects<{ item: ProjectSummary }>(
			`/api/projects/item?slug=${encodeURIComponent(slug)}`,
		);
	},

	/** Fetch the deep single-engagement projection for the Project Details sidebar. */
	detail(slug: string): Promise<ProjectsResult<{ detail: ProjectDetail }>> {
		return getProjects<{ detail: ProjectDetail }>(
			`/api/projects/detail?slug=${encodeURIComponent(slug)}`,
		);
	},

	/** Record that the viewer opened one of the engagement's lane views, clearing its activity mark. */
	markSeen(slug: string, view: ProjectNavView): Promise<ProjectsResult<MarkViewSeenResult>> {
		return postProjects<MarkViewSeenResult>("/api/projects/nav-seen", { projectId: slug, view });
	},

	/**
	 * Mint a draft from the Quick-Init payload.
	 *
	 * Navigate by the returned `slug`: the minted `prj-` address is immutable through every rename,
	 * and the uuid does not route (Decision #88). `invitation` reports the invite a profile-opened
	 * create sends, when the payload named one.
	 */
	create(payload: CreateProject): Promise<ProjectsResult<CreatedProject>> {
		return postProjects<CreatedProject>("/api/projects/create", payload);
	},

	/**
	 * What a new project may be linked to (Decision #678): the viewer's running pipelines and the
	 * open tickets of `pipeline`, or — from a ticket — the link preset to `ticket` and its pipeline's
	 * tickets.
	 */
	linkSources(ask: { pipeline?: string; ticket?: string }): Promise<ProjectsResult<LinkSources>> {
		const qs = new URLSearchParams();
		if (ask.pipeline) qs.set("pipeline", ask.pipeline);
		if (ask.ticket) qs.set("ticket", ask.ticket);
		const q = qs.toString();
		return getProjects<LinkSources>(`/api/projects/link-sources${q ? `?${q}` : ""}`);
	},

	/**
	 * Fetch the owner's editable configuration and its derived setup ladder.
	 *
	 * A separate read from {@link detail} because the two answer different questions: detail is the
	 * sidebar's showcase projection and carries no price, role or rule, so a progress bar built on it
	 * could only ever count a title.
	 */
	setup(slug: string, sim?: string): Promise<ProjectsResult<{ setup: ProjectSetup }>> {
		return getProjects<{ setup: ProjectSetup }>(
			withSim(`/api/projects/setup?slug=${encodeURIComponent(slug)}`, sim),
		);
	},

	/**
	 * Save an edit to the configuration.
	 *
	 * The response carries the RE-DERIVED setup, not an acknowledgement: `completeness`,
	 * `previewReady` and the step ladder are server-computed, so the form adopts what came back as its
	 * new clean baseline rather than re-deriving them beside a number it did not produce.
	 */
	update(
		slug: string,
		patch: UpdateProject,
		sim?: string,
	): Promise<ProjectsResult<{ setup: ProjectSetup }>> {
		return patchProjects<{ setup: ProjectSetup }>(
			withSim(`/api/projects/${encodeURIComponent(slug)}`, sim),
			patch,
		);
	},

	/**
	 * Remove one SAVED stage (PROJECTS ST2): `DELETE /api/projects/:slug/stages/:stageSlug`. The door
	 * deletes a stage nobody claimed, funded or submitted against and archives any other after settling
	 * its tickets (PM-WP4b), answering which; a stage that exists only in the draft never reaches this.
	 */
	deleteStage(
		slug: string,
		stageSlug: string,
		sim?: string,
	): Promise<ProjectsResult<DeleteStageResult>> {
		return deleteProjects<DeleteStageResult>(
			withSim(
				`/api/projects/${encodeURIComponent(slug)}/stages/${encodeURIComponent(stageSlug)}`,
				sim,
			),
			{},
		);
	},

	/**
	 * Archive an engagement. A soft archive — the project leaves circulation, the row stays (root
	 * CLAUDE.md §5) — which is why the caller gets back the moment it happened rather than a bare
	 * confirmation.
	 */
	archive(
		slug: string,
		body: ArchiveProject = {},
	): Promise<ProjectsResult<{ slug: string; archivedAt: string }>> {
		return deleteProjects<{ slug: string; archivedAt: string }>(
			`/api/projects/${encodeURIComponent(slug)}`,
			body,
		);
	},

	/** Copy an engagement as a new unpublished draft of the caller's, with nobody on it (Decision #779). */
	duplicate(slug: string): Promise<ProjectsResult<ProjectDuplicated>> {
		return postProjects<ProjectDuplicated>(
			`/api/projects/${encodeURIComponent(slug)}/duplicate`,
			{},
		);
	},

	/** Whether the engagement may be deleted outright, and if not, what keeps it (Decision #779). */
	deletability(slug: string): Promise<ProjectsResult<ProjectDeletability>> {
		return getProjects<ProjectDeletability>(`/api/projects/${encodeURIComponent(slug)}/delete`);
	},

	/**
	 * Delete an engagement permanently, the owner having typed its name. Not the archive: the row and
	 * its history go, and only a project nobody else depends on qualifies (Decision #779).
	 */
	deletePermanently(slug: string, confirmTitle: string): Promise<ProjectsResult<ProjectDeleted>> {
		return postProjects<ProjectDeleted>(`/api/projects/${encodeURIComponent(slug)}/delete`, {
			confirmTitle,
		});
	},
};

export type { ProjectDetail, ProjectFeedPayload, ProjectSetup, ProjectSummary };
