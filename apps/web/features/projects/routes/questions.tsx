import { page } from "@projective/render";
import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import type { IntakeField } from "@projective/types/services";
import ProjectQuestions from "../islands/ProjectQuestions.island.tsx";
import ProjectPageStyleAnchor from "../islands/ProjectPageStyleAnchor.island.tsx";
import { resolveProjectSetup, resolveScreeningAnswered } from "../core/setup-ssr.ts";
import {
	projectDetailsHref,
	projectHref,
	readProjectAccess,
	seeOther,
} from "../core/project-access.ts";
import { projectsNoticeHref } from "../core/project-notice.ts";
import {
	PROJECT_READ_FAILED_TITLE,
	type ProjectReadFailureView,
	readFailureView,
} from "../core/project-read-failure.ts";
import { anchorId } from "../core/setup-sections.ts";

/**
 * `/projects/[slug]/questions` — the project's screening questions (Decision #779), the project-side
 * twin of a listing's `/catalogue/[id]/questions`. The configuring side only, as `/details` is: anyone
 * else is sent to the project. A personal project hires nobody, so it has no questions to ask and lands
 * on its details.
 */

// #region Data
interface QuestionsData {
	slug: string;
	questions: IntakeField[];
	currency: string;
	updatedAt: string;
	answered: number;
	backHref: string;
	failure: ProjectReadFailureView | null;
}
// #endregion

// #region Handler
export const handler = define.handlers({
	async GET(ctx) {
		const slug = ctx.params.projectSlug;
		const here = ctx.url.pathname + ctx.url.search;
		const backHref = `${projectDetailsHref(slug)}#${anchorId("questions")}`;
		const read = await readProjectAccess(ctx, slug);
		if (read.kind === "unavailable") {
			ctx.state.title = "Project unavailable · Projective";
			const data: QuestionsData = {
				slug,
				questions: [],
				currency: "",
				updatedAt: "",
				answered: 0,
				backHref,
				failure: readFailureView(read.failure, here),
			};
			return page(data, { status: read.failure.status });
		}
		if (read.kind === "missing") return seeOther(projectsNoticeHref("project-not-found"));
		if (!read.access.canConfigure) return seeOther(projectHref(slug));

		const actor = readActor(ctx);
		const { setup, failure } = await resolveProjectSetup(slug, actor);
		if (!setup) {
			const failed = failure ? readFailureView(failure, here) : null;
			if (!failed) return seeOther(projectHref(slug));
			ctx.state.title = "Project unavailable · Projective";
			const data: QuestionsData = {
				slug,
				questions: [],
				currency: "",
				updatedAt: "",
				answered: 0,
				backHref,
				failure: failed,
			};
			return page(data, { status: failed.status });
		}
		if (setup.personal) return seeOther(projectDetailsHref(slug));

		ctx.state.title = `Screening questions · ${read.access.title} · Projective`;
		const data: QuestionsData = {
			slug,
			questions: setup.screeningQuestions ?? [],
			currency: setup.budget.currency,
			updatedAt: setup.updatedAt,
			answered: await resolveScreeningAnswered(slug, actor),
			backHref,
			failure: null,
		};
		return page(data);
	},
});
// #endregion

// #region Page
export default define.page<typeof handler>(function ProjectQuestionsPage({ data }) {
	if (data.failure) {
		return (
			<div class="psu" role="alert">
				<ProjectPageStyleAnchor />
				<div class="psu__head">
					<h1 class="psu__title">{PROJECT_READ_FAILED_TITLE}</h1>
					<p class="psu__lede">{data.failure.message}</p>
				</div>
				<p class="psu-note">
					<a class="ui-hit-line" href={data.failure.action.href}>{data.failure.action.label}</a>
				</p>
			</div>
		);
	}
	return (
		<ProjectQuestions
			slug={data.slug}
			questions={data.questions}
			currency={data.currency}
			updatedAt={data.updatedAt}
			answered={data.answered}
			backHref={data.backHref}
		/>
	);
});
// #endregion
