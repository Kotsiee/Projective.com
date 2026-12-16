import type { Context } from "@projective/render";
import {
	ChatSinceQuerySchema,
	parseSinceEtag,
	sinceChatRef,
	sinceEtag,
} from "@projective/types/messaging";
import {
	MessagingBackendService,
	type SinceOptions,
} from "@server/services/messaging/MessagingBackendService.ts";
import { readActor } from "@web/utils/api-session.ts";
import type { State } from "@web/utils/state.ts";
import { toMessagingBody } from "../core/respond.ts";

/**
 * `GET /api/messaging/since?ref=…[&channel=…]`'s handler — the live-update long-poll (Decision #339,
 * ruling N2; CAS M6). Kept apart from the route file so it loads in a unit test with a short hold.
 *
 * Thin: Zod on the query, the client's tag from `If-None-Match` (the newest message id it holds, and
 * once it has been answered the change mark too), then the fat {@link MessagingBackendService.since},
 * which resolves the chat as the caller, waits on its shared version and answers. The route only maps that
 * answer onto HTTP:
 *
 *  - `200` `{ ok, data: { messages, changes, truncated, newest, mark } }` when the chat moved: a new
 *    message, or one edited or deleted in place, with `ETag` = the tag to send next;
 *  - `304` (no body) when nothing did — after the hold, or at once without a store — with the same `ETag`,
 *    which names the mark when the client's tag did not yet;
 *  - `Retry-After: 5` on either when the server could not hold the request (no store);
 *  - `401` for a guest, `404` for a conversation or room the caller cannot read, `400` for a query
 *    with no `ref`, `503` when the read failed.
 *
 * Every answer is `Cache-Control: no-store`: a long-poll's answer is about one moment, and a cache
 * that replayed it would hide the next message. The request's own signal ends the hold when the
 * client goes away (a hidden tab aborts its poll).
 */

// #region Answers
/** Headers every answer carries. */
const NO_STORE = { "Cache-Control": "no-store" } as const;

/** A JSON envelope that is never stored. */
function json(body: unknown, status: number, extra: Record<string, string> = {}): Response {
	return Response.json(body, { status, headers: { ...NO_STORE, ...extra } });
}
// #endregion

// #region Handler
/** The long-poll's `GET`; `options.holdMs` shortens the hold for a test. */
export function sinceHandlers(options: Pick<SinceOptions, "holdMs"> = {}) {
	return {
		async GET(ctx: Context<State>): Promise<Response> {
			const parsed = ChatSinceQuerySchema.safeParse({
				ref: ctx.url.searchParams.get("ref") ?? undefined,
				channel: ctx.url.searchParams.get("channel") || undefined,
			});
			if (!parsed.success) {
				return json({ ok: false, message: "Missing or malformed ref." }, 400);
			}

			const result = await MessagingBackendService.since(
				readActor(ctx),
				sinceChatRef(parsed.data),
				parseSinceEtag(ctx.req.headers.get("If-None-Match")),
				{ holdMs: options.holdMs, signal: ctx.req.signal },
			);
			if (!result.ok || !result.data) {
				return json(toMessagingBody(result), result.status);
			}

			const { changed, since, retryAfter } = result.data;
			const headers: Record<string, string> = {
				...NO_STORE,
				ETag: sinceEtag({ newest: since.newest, mark: since.mark }),
			};
			if (retryAfter !== null) headers["Retry-After"] = String(retryAfter);
			if (!changed) return new Response(null, { status: 304, headers });
			return json({ ok: true, data: since }, 200, headers);
		},
	};
}
// #endregion
