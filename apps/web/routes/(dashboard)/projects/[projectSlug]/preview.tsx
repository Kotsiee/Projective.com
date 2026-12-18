import { page } from "@projective/render";
import { EmptyState } from "@projective/ui/utils";
import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { resolveProjectSetup } from "@features/projects/core/setup-ssr.ts";
import {
	projectDetailsHref,
	projectHref,
	readProjectAccess,
	seeOther,
} from "@features/projects/core/project-access.ts";
import { projectsNoticeHref } from "@features/projects/core/project-notice.ts";
import {
	PROJECT_READ_FAILED_TITLE,
	type ProjectReadFailure,
	type ProjectReadFailureView,
	readFailureView,
} from "@features/projects/core/project-read-failure.ts";
import { outstandingSteps } from "@projective/types/projects";
import { EntityViewPage } from "@features/view/components/EntityViewPage.tsx";
import { resolveProjectPreview } from "@features/view/core/view-ssr.ts";
import ViewStyleAnchor from "@features/view/islands/ViewStyleAnchor.island.tsx";

/**
 * `/projects/[projectSlug]/preview` — the owner's preview, paired with `/details` in the header band
 * (Decision #144): the brief exactly as a freelancer evaluating it on `/view/[id]?type=projects` sees
 * it, minus what is not about the brief.
 *
 * It renders the SAME `EntityViewPage` in `mode="preview"`, from an `EntityView` composed by the same
 * `ExploreBackendService` composer the public page uses — read fresh with the owner's token, so a
 * draft previews and an edit made a second ago shows. The exclusions are the page's mode, not a
 * second template: no "More by …", no "Similar & recommended", no reviews, and a lane footer that
 * names the applicant's two actions instead of handing the owner an Apply button for their own brief.
 * A one-line notice in the frame's first row says what the page is.
 *
 * **The double guard, and both halves matter.**
 *
 *   1. Signed in. The `(dashboard)` group already requires a session; this re-asserts it, because a
 *      preview route that rendered for whatever a middleware let through would be a guard that held
 *      only as long as an unrelated file did.
 *   2. Review authority — the owner, or an active member of the paying client business
 *      (`projects.can_review_project`, mirrored as `canConfigure`) — on any engagement that is not
 *      personal. **A draft previews at any time** (Decision #777, replacing #144's ladder lock): the
 *      listing's Preview opens on a draft, and an owner is better served seeing a half-written brief as
 *      applicants would than being told to finish it first. The notice in the frame's first row names
 *      the required steps still open (`outstandingSteps`) and links to Details; it never blocks.
 *
 * Anyone without review authority is sent to the engagement's root, `/projects/{slug}`, whose own
 * dispatch then places them (a participant on the Overview, a prospect on the listing). An owner whose
 * configuration cannot be read is sent to `/details`. Every exit is a 303 returned from
 * `define.handlers`, never from the page component: a `Response` returned by a `define.page` component
 * is dead code (root CLAUDE.md §8 Decision #61).
 */
export const handler = define.handlers({
	async GET(ctx) {
		const slug = ctx.params.projectSlug;
		if (!ctx.state.isAuthenticated) return seeOther(projectHref(slug));

		const here = ctx.url.pathname + ctx.url.search;
		const read = await readProjectAccess(ctx, slug);
		// A failed read is answered here, never as "Project does not exist" (PRD-B8).
		if (read.kind === "unavailable") return failedPreview(ctx, slug, read.failure, here);
		if (read.kind === "missing") return seeOther(projectsNoticeHref("project-not-found"));
		const resolved = read.access;
		// A personal project (Decision #192) has no applicants to preview it for.
		if (!resolved.canConfigure || resolved.personal) return seeOther(projectHref(slug));

		const actor = readActor(ctx);
		const { setup, failure } = await resolveProjectSetup(slug, actor);
		if (!setup && failure) return failedPreview(ctx, slug, failure, here);
		if (!setup) return seeOther(projectDetailsHref(slug));

		const { view, status } = await resolveProjectPreview(setup.slug, actor);
		ctx.state.title = `Preview ${setup.title || "Untitled project"} · Projective`;
		const data: PreviewData = {
			slug: setup.slug,
			view,
			unavailable: status >= 500,
			failure: null,
			gaps: setup.status === "draft" ? outstandingSteps(setup.steps).map((s) => s.label) : [],
		};
		return page(data);
	},
});

/** What the preview page renders from. */
interface PreviewData {
	slug: string;
	/** A draft's required setup steps still open, by label: the notice states them; nothing blocks. */
	gaps: string[];
	view: Awaited<ReturnType<typeof resolveProjectPreview>>["view"];
	/** The marketplace composition failed (a `5xx`), as opposed to a brief that isn't a listing yet. */
	unavailable: boolean;
	/** The engagement itself could not be READ — a refused session, an unreachable database (PRD-B8). */
	failure: ProjectReadFailureView | null;
}

/** The preview answering a failed engagement read in place, with its status and way forward. */
function failedPreview(
	ctx: { state: { title?: string } },
	slug: string,
	failure: ProjectReadFailure,
	here: string,
) {
	ctx.state.title = "Project unavailable · Projective";
	const data: PreviewData = {
		slug,
		view: undefined,
		unavailable: true,
		failure: readFailureView(failure, here),
		gaps: [],
	};
	return page(data, { status: failure.status });
}

export default define.page<typeof handler>(function ProjectPreviewPage({ data }) {
	const editHref = projectDetailsHref(data.slug);

	if (data.failure) {
		return (
			<div class="evp evp--empty">
				<ViewStyleAnchor />
				<EmptyState
					title={PROJECT_READ_FAILED_TITLE}
					description={data.failure.message}
					actions={
						<a
							class="ui-button ui-button--primary ui-button--filled ui-button--size-md ui-button--rounded"
							href={data.failure.action.href}
						>
							<span class="ui-button__label">{data.failure.action.label}</span>
						</a>
					}
				/>
			</div>
		);
	}

	// The brief could not be composed — the marketplace read failed, or (in fixture mode) the project
	// exists only in the stub store and has no rows to compose from. Either way the owner is told so
	// and sent back to Details, never shown Explore's "item not found" about their own project.
	if (!data.view) {
		return (
			<div class="evp evp--empty">
				<ViewStyleAnchor />
				<EmptyState
					title="We couldn't build this preview"
					description={data.unavailable
						? "The marketplace didn't respond just now. Your project is safe — try again in a moment."
						: "This project's brief isn't readable as a listing yet. Everything you configured is safe under Details."}
					actions={
						<a
							class="ui-button ui-button--primary ui-button--filled ui-button--size-md ui-button--rounded"
							href={data.unavailable ? "" : editHref}
						>
							<span class="ui-button__label">
								{data.unavailable ? "Try again" : "Back to Details"}
							</span>
						</a>
					}
				/>
			</div>
		);
	}

	return (
		<EntityViewPage
			view={data.view}
			ctx={{ scope: "explore" }}
			authed
			mode="preview"
			editHref={editHref}
			previewGaps={data.gaps}
		/>
	);
});
