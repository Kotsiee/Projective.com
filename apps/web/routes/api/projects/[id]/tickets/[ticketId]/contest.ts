import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { ContestFairExitSchema, ReadFairExitStateSchema } from "@projective/types/projects";
import { toProjectsResponse } from "@features/projects/core/respond.ts";
import { ProjectBackendService } from "@server/services/projects/ProjectBackendService.ts";

/**
 * `/api/projects/:id/tickets/:ticketId/contest` — thin route over a ticket's Fair Exit contest window
 * (Decision #594).
 *
 * - `GET` delegates to {@link ProjectBackendService.readFairExitState}: the newest window on the ticket
 *   for either side (`projects.ticket_fair_exit_state`), `null` when there is none for this reader.
 * - `POST` delegates to {@link ProjectBackendService.contestFairExit}: the payee side's account opens a
 *   ticket dispute on the window's money (`projects.contest_fair_exit`). Body:
 *   `{ windowId, statement, fileIds? }`.
 *
 * **No capability guard** — the functions' side checks are the gate (Decision #53(b)); the 401s below
 * only establish who is asking.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const actor = readActor(ctx);
		if (!actor.userId) {
			return Response.json({ ok: false, message: "Sign in to see this Fair Exit." }, {
				status: 401,
			});
		}
		const parsed = ReadFairExitStateSchema.safeParse({
			projectId: ctx.params.id,
			ticketId: ctx.params.ticketId,
		});
		if (!parsed.success) {
			return Response.json({ ok: false, message: "That ticket address is not valid." }, {
				status: 422,
			});
		}
		return toProjectsResponse(await ProjectBackendService.readFairExitState(parsed.data, actor));
	},

	async POST(ctx) {
		const actor = readActor(ctx);
		if (!actor.userId) {
			return Response.json({ ok: false, message: "Sign in to contest a Fair Exit." }, {
				status: 401,
			});
		}
		const raw = await ctx.req.json().catch(() => null) as
			| { windowId?: unknown; statement?: unknown; fileIds?: unknown }
			| null;
		const parsed = ContestFairExitSchema.safeParse({
			projectId: ctx.params.id,
			ticketId: ctx.params.ticketId,
			windowId: raw?.windowId,
			statement: raw?.statement,
			fileIds: raw?.fileIds ?? [],
		});
		if (!parsed.success) {
			const errors: Record<string, string> = {};
			for (const issue of parsed.error.issues) {
				const key = issue.path.map(String).join(".") || "form";
				if (!errors[key]) errors[key] = issue.message;
			}
			return Response.json(
				{ ok: false, message: "Say why the work earned more, in up to 4,000 characters.", errors },
				{ status: 422 },
			);
		}
		return toProjectsResponse(await ProjectBackendService.contestFairExit(parsed.data, actor));
	},
});
