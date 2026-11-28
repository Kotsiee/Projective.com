import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { ConversationIdSchema } from "@projective/types/messaging";
import { toMessagingResponse } from "@features/messaging/core/respond.ts";
import { MessagingBackendService } from "@server/services/messaging/MessagingBackendService.ts";

/**
 * `POST /api/messaging/conversations/[id]/delete` — thin route: delete a conversation for the caller
 * ONLY (COMMS MS5; CAS M12). The segment is Zod-checked, then delegated to the fat
 * {@link MessagingBackendService.deleteConversation}; the write is `comms.set_dm_deleted`, which stamps
 * only the caller's own participant row and refuses an entity channel. The 401 is an identity check —
 * a deletion belongs to a participant. Answers `{ id, deleted }`.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const actor = readActor(ctx);
		if (!actor.userId) {
			return Response.json(
				{ ok: false, message: "Sign in to delete conversations." },
				{ status: 401 },
			);
		}
		const id = ConversationIdSchema.safeParse(ctx.params.id);
		if (!id.success) {
			return Response.json({ ok: false, message: "No such conversation." }, { status: 404 });
		}
		return toMessagingResponse(await MessagingBackendService.deleteConversation(id.data, actor));
	},
});
