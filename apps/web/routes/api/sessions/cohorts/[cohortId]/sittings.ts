import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { ScheduleSittingInputSchema } from "@projective/types/projects";
import { toProjectsResponse } from "@features/projects/core/respond.ts";
import { SessionBackendService } from "@server/services/sessions/SessionBackendService.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `POST /api/sessions/cohorts/[cohortId]/sittings` `{ title, startsAt, endsAt }` — the provider adds a
 * sitting to one of their group cohorts (`projects.schedule_sitting`, D0). The door decides who may and
 * when; it moves no money and no existing sitting.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const cohortId = ctx.params.cohortId;
		if (!UUID_RE.test(cohortId)) {
			return Response.json({ ok: false, message: "Unknown cohort." }, { status: 404 });
		}
		const body = await ctx.req.json().catch(() => null);
		const parsed = ScheduleSittingInputSchema.safeParse(
			body && typeof body === "object" ? { ...body, cohortId } : null,
		);
		if (!parsed.success) {
			const message = parsed.error.issues[0]?.message ??
				"Give the session a title, a start and an end.";
			return Response.json({ ok: false, message }, { status: 422 });
		}
		return toProjectsResponse(
			await SessionBackendService.scheduleSitting(parsed.data, readActor(ctx)),
		);
	},
});
