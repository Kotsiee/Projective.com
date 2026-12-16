import { page } from "@projective/render";
import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import {
	type FileListPage,
	landingFor,
	type OverviewChange,
	type ProjectStatus,
	type ProjectWorkspace,
} from "@projective/types/projects";
import { resolveFilePage } from "@features/projects/core/files-ssr.ts";
import { resolveNavActivity } from "@features/projects/core/nav-activity-ssr.ts";
import { ProjectOverviewScreen } from "@features/projects/components/overview/ProjectOverviewScreen.tsx";
import { resolveProjectWorkspace } from "@features/projects/core/overview-ssr.ts";
import {
	landingHref,
	readProjectAccess,
	seeOther,
} from "@features/projects/core/project-access.ts";
import { projectsNoticeHref } from "@features/projects/core/project-notice.ts";
import {
	type ProjectReadFailureView,
	readFailureView,
} from "@features/projects/core/project-read-failure.ts";
import { STATUS_LABEL } from "@features/projects/core/portfolio-model.ts";
import type { Reviewable } from "@projective/types/reviews";
import { ReviewsBackendService } from "@server/services/reviews/ReviewsBackendService.ts";
import { SaleRequestBackendService } from "@server/services/catalogue/SaleRequestBackendService.ts";
import type { ProjectSaleRequests } from "@projective/types/catalogue";
import {
	applySaleRequestSim,
	parseSaleRequestSim,
	SALE_REQUEST_SIM_COOKIE,
} from "@features/projects/core/sale-request-sim.ts";
import {
	applyReviewStateSim,
	parseReviewStateSim,
	REVIEW_STATE_SIM_COOKIE,
} from "@features/reviews/core/review-state-sim.ts";
import { isDevelopmentEnv } from "@web/utils/app-env.ts";
import { readCookies } from "@web/utils/auth-cookies.ts";

/**
 * `/projects/[slug]` — the engagement's **Overview**, and the dispatcher that decides who sees it
 * (Decision #144, which amends #84).
 *
 * The root address is the command center for the people working on the engagement: what needs me,
 * where each stage stands, the rooms, the people. Who reaches it is one pure rule over two server
 * facts — the viewer's access and the project's lifecycle (`landingFor`):
 *
 *   • **Owner** on a published engagement, and **every participant** in every status → the Overview,
 *     drawn for whichever of the two they are.
 *   • **Owner on a draft** → `/projects/[slug]/details`. Nothing is staffed or running, so there is
 *     nothing to command, and the configuration is the page; sending the owner there gives the form
 *     one address instead of two.
 *   • **Prospect** → the public listing (`/view/[slug]?type=projects`), or "does not exist" for a
 *     draft. In practice the project middleware has already sent them there; the rule is total so this
 *     page never needs to know that.
 *
 * The configuration used to BE this page, which put an operational engagement's owner on a form of
 * frozen fields (#89's locks) under a header reporting it "86% complete". The setup surface is
 * unchanged; it lives at `/details`, and `/edit` and `/settings` 308 there.
 *
 * Every exit is a 303 returned from `define.handlers` — never a 308, because each depends on who is
 * asking and what state the engagement is in (a cached "this draft goes to its details" would outlive
 * the publish), and never from the page component, where a `Response` is dead code (Decision #61).
 *
 * `projectSlug` is an OPAQUE address (Decision #88), handed straight to the resolvers.
 */

interface OverviewData {
	workspace: ProjectWorkspace | null;
	slug: string;
	/** Regions changed since the viewer's last visit, for the arrival highlight. */
	changes: OverviewChange[];
	/** The client's project files — the Overview's searchable attachments grid. */
	attachments: FileListPage | null;
	/** What the viewer may review here, and whether `?review=<slug>` opens the dialog (Decision #487). */
	reviews: { items: Reviewable[]; open: boolean };
	/** The requests to sell the viewer may act on, and the stage `?sell=` opens (MARKETPLACE SC7). */
	sales: { read: ProjectSaleRequests; stage: string | null };
	/** A read that failed (a refused session, an unreachable database), said in place (PRD-B8). */
	failure: ProjectReadFailureView | null;
}

/** No sale requests: what the page holds when it never got as far as reading them. */
const NO_SALES: ProjectSaleRequests = {
	grantsEnabled: false,
	royaltyMaxBp: 0,
	stages: [],
	requests: [],
};

export const handler = define.handlers({
	async GET(ctx) {
		const slug = ctx.params.projectSlug;
		const here = ctx.url.pathname + ctx.url.search;
		// Memoised by the project middleware for this request, so this is a read-back, not a second read.
		const read = await readProjectAccess(ctx, slug);
		// A failed read is answered here, never as "Project does not exist" (PRD-B8).
		if (read.kind === "unavailable") {
			ctx.state.title = "Project unavailable · Projective";
			const data: OverviewData = {
				workspace: null,
				slug,
				changes: [],
				attachments: null,
				reviews: { items: [], open: false },
				sales: { read: NO_SALES, stage: null },
				failure: readFailureView(read.failure, here),
			};
			return page(data, { status: read.failure.status });
		}
		if (read.kind === "missing") return seeOther(projectsNoticeHref("project-not-found"));
		const resolved = read.access;

		const landing = landingFor(resolved.access, resolved.status, {
			configures: resolved.canConfigure,
			service: resolved.service,
		});
		if (landing.kind !== "overview") {
			return seeOther(landingHref(landing, slug) ?? projectsNoticeHref("project-not-found"));
		}

		ctx.state.title = `${resolved.title} · Projective`;
		const actor = readActor(ctx);
		const [{ workspace, failure }, activity, attachments, reviewables, saleRead] = await Promise
			.all([
				resolveProjectWorkspace(slug, actor, landing.viewer),
				resolveNavActivity(ctx.state, slug, actor),
				resolveFilePage(slug, actor, null, true),
				ReviewsBackendService.reviewables(slug, actor),
				SaleRequestBackendService.forProject(slug, actor),
			]);
		// The Dev Context Switcher's request-to-sell state, honoured in development only (sale-request-sim.ts).
		const saleSim = isDevelopmentEnv()
			? parseSaleRequestSim(readCookies(ctx.req)[SALE_REQUEST_SIM_COOKIE])
			: null;
		const sales = applySaleRequestSim(
			saleRead.ok && saleRead.data ? saleRead.data : NO_SALES,
			saleSim,
		);
		// The Dev Context Switcher's review state, honoured in development only (review-state-sim.ts).
		const reviewSim = isDevelopmentEnv()
			? parseReviewStateSim(readCookies(ctx.req)[REVIEW_STATE_SIM_COOKIE])
			: null;
		const reviewItems = applyReviewStateSim(
			reviewables.ok ? reviewables.data ?? [] : [],
			reviewSim,
		);
		const shown = workspace && resolved.simulated
			? withStatus(workspace, resolved.status)
			: workspace;
		// Kept for the footer band's rig, which the layout renders after this handler returns.
		if (shown) ctx.state.projectWorkspace = shown;
		// The access resolved, but the Overview's own read can still fail: said in place, not "not found".
		const failed = !shown && failure ? readFailureView(failure, here) : null;
		const data: OverviewData = {
			workspace: shown,
			slug,
			changes: activity.overview.changes,
			attachments: attachments.page,
			reviews: { items: reviewItems, open: ctx.url.searchParams.get("review") === slug },
			sales: { read: sales, stage: ctx.url.searchParams.get("sell") },
			failure: failed,
		};
		return page(data, failed ? { status: failed.status } : undefined);
	},
});

/**
 * The workspace restated under a SIMULATED status (development only), so the page's status mark and
 * notices follow the Dev Context Switcher the same way the dispatch above did.
 */
function withStatus(workspace: ProjectWorkspace, status: ProjectStatus): ProjectWorkspace {
	return { ...workspace, hero: { ...workspace.hero, status, statusLabel: STATUS_LABEL[status] } };
}

export default define.page<typeof handler>(function ProjectOverviewPage({ data }) {
	return (
		<ProjectOverviewScreen
			workspace={data.workspace}
			slug={data.slug}
			changes={data.changes}
			attachments={data.attachments}
			reviews={data.reviews}
			sales={data.sales}
			failure={data.failure}
		/>
	);
});
