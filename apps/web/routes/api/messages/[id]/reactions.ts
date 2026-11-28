import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { invalidFields, serviceResponse } from "@web/utils/service-response.ts";
import { messageChatRef, ReactToMessageSchema } from "@projective/types/messaging";
import { MessagingBackendService } from "@server/services/messaging/MessagingBackendService.ts";

/**
 * `/api/messages/:id/reactions` — add (`POST`) or take back (`DELETE`) the caller's own reaction to a
 * message, in a conversation or a project room alike (COMMS MS5; CAS M16). Thin: Zod on the body —
 * one emoji of `REACTION_EMOJI` and the chat named as an edit names it (`messageChatRef`) — then
 * {@link MessagingBackendService.setReaction}, whose write runs under the caller's JWT. Idempotent;
 * answers `{ emoji, reacted }`.
 */
async function react(
	req: Request,
	messageId: string,
	reacted: boolean,
	actor: ReturnType<typeof readActor>,
): Promise<Response> {
	const parsed = ReactToMessageSchema.safeParse(await req.json().catch(() => null));
	if (!parsed.success) return invalidFields(parsed.error.issues);
	return serviceResponse(
		await MessagingBackendService.setReaction(
			messageId,
			messageChatRef(parsed.data),
			parsed.data.emoji,
			reacted,
			actor,
		),
	);
}

export const handler = define.handlers({
	POST(ctx) {
		return react(ctx.req, ctx.params.id, true, readActor(ctx));
	},

	DELETE(ctx) {
		return react(ctx.req, ctx.params.id, false, readActor(ctx));
	},
});
