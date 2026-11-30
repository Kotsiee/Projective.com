import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { fieldErrors, serviceResponse } from "@web/utils/service-response.ts";
import { ProduceAuditPackInputSchema } from "@projective/types/legal";
import { AuditPackBackendService } from "@server/services/legal/AuditPackBackendService.ts";

/**
 * `POST /api/admin/audit-packs` `{ dispute, side, payee?, reason }` — an operator produces a project's
 * audit pack for a dispute (LEGAL LG5, Decision #530 (B), #646): the client's, or one payee's named by
 * @handle. A platform operator only: `projects.produce_audit_pack` refuses anyone else (403
 * `not_operator`) and records the dispute, the side, the payee and the reason in the audit log. The
 * pack is the operator's, listed and downloaded at `/legal/workspace/audit-packs`. Thin: Zod + the
 * session's actor; the door decides the rest.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const body = await ctx.req.json().catch(() => null);
		const parsed = ProduceAuditPackInputSchema.safeParse(body);
		if (!parsed.success) {
			return Response.json(
				{
					ok: false,
					message: "Check the dispute, the side, the payee and the reason.",
					errors: fieldErrors(parsed.error.issues),
				},
				{ status: 422 },
			);
		}
		return serviceResponse(await AuditPackBackendService.produce(readActor(ctx), parsed.data));
	},
});
