import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { CancelTicketFairExitSchema } from "@projective/types/projects";
import { toProjectsResponse } from "@features/projects/core/respond.ts";
import { ProjectBackendService } from "@server/services/projects/ProjectBackendService.ts";

/**
 * `POST /api/projects/:id/tickets/:ticketId/cancel` — thin route: validate the Fair Exit tier and
 * delegate to the fat {@link ProjectBackendService.cancelTicketFairExit}, which ends one ticket
 * through `projects.cancel_ticket_fair_exit`: its work stops, its escrow waits out the contest window
 * at the higher of the tier and its floor (Decision #594), and its stage stays open.
 *
 * Body: `{ tier: 0 | 25 | 50 | 75 | 100 }` — the freelancer's share in percent, which only raises the
 * floor (`finance-model.md` §3). The address comes from the URL and is never read from the body.
 *
 * **No capability guard** — the function's review-authority and `hire` checks are the gate (Decision
 * #53(b)); the 401 below only establishes who the decision belongs to.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const actor = readActor(ctx);
		if (!actor.userId) {
			return Response.json({ ok: false, message: "Sign in to end a ticket." }, { status: 401 });
		}

		const raw = await ctx.req.json().catch(() => null) as { tier?: unknown } | null;
		const parsed = CancelTicketFairExitSchema.safeParse({
			projectId: ctx.params.id,
			ticketId: ctx.params.ticketId,
			tier: raw?.tier,
		});
		if (!parsed.success) {
			const errors: Record<string, string> = {};
			for (const issue of parsed.error.issues) {
				const key = issue.path.map(String).join(".") || "form";
				if (!errors[key]) errors[key] = issue.message;
			}
			return Response.json(
				{ ok: false, message: "Choose a Fair Exit tier of 0, 25, 50, 75 or 100%.", errors },
				{ status: 422 },
			);
		}

		return toProjectsResponse(await ProjectBackendService.cancelTicketFairExit(parsed.data, actor));
	},
});
