import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { requireSensitive, stepUpResponse } from "@web/utils/sensitive-guard.ts";
import { TransferOwnershipInputSchema } from "@projective/types/workspace";
import {
	guestRefusal,
	invalidPayload,
	toWorkspaceResponse,
} from "@features/workspaces/core/respond.ts";
import { canReadLive } from "@server/services/read-actor.ts";
import { WorkspaceBackendService } from "@server/services/workspace/WorkspaceBackendService.ts";

/**
 * `POST /api/workspace/transfer-ownership` — thin route: refuse a guest, Zod-validate
 * `{ kind, workspaceId, successorMemberId, leave }`, then delegate to the fat
 * {@link WorkspaceBackendService.transferOwnership}.
 *
 * ONE act, never two role edits: the entity's owner and the successor's seat move in a single
 * transaction, so there is no window in which the entity has two owners or none. Only the current owner
 * may call it. The data is the re-read detail, or `null` when the outgoing owner left in the same act.
 *
 * A sensitive action (Decision #729): a live session and a code given within the dial, else
 * `401 { stepUp: true, reason }` (`utils/sensitive-guard.ts`), the same answer the SQL door's refusal
 * gets. A person with no authenticator turns two-step on first (`two_step_required`).
 */
export const handler = define.handlers({
	async POST(ctx) {
		const actor = readActor(ctx);
		if (!canReadLive(actor)) return guestRefusal();
		const parsed = TransferOwnershipInputSchema.safeParse(await ctx.req.json().catch(() => null));
		if (!parsed.success) return invalidPayload(parsed.error);
		const guarded = await requireSensitive(ctx);
		if (guarded) return guarded;
		const result = await WorkspaceBackendService.transferOwnership(parsed.data, actor);
		return stepUpResponse(ctx.req, result) ?? toWorkspaceResponse(result);
	},
});
