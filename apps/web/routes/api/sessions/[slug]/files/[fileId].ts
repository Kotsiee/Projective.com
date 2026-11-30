import { define, type State } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { SessionBackendService } from "@server/services/sessions/SessionBackendService.ts";

/**
 * `GET|HEAD /api/sessions/[slug]/files/[fileId]` — one file of a session plan, streamed to a seat-holder
 * once its reveal policy has opened it (MARKETPLACE SC12, Decision #638; ASSET_DELIVERY_ARCHITECTURE.md
 * §10). `:slug` is the engagement's `prj-…` address and `:fileId` a file of the frozen version the seat
 * booked. Thin: the gate is `projects.session_file_location` under the caller's own JWT, read by
 * `SessionBackendService.streamFile`, and the bytes come from the frozen copy, never a signed URL.
 *
 * As the product download route: a cross-site request that is not a navigation is refused before a
 * byte is spent, and a signed-out navigation goes to `/login`. Answers `200` · `206` · `304` · `416`
 * with the `delivery` headers; a bodiless `404` for every refusal (a stranger, the host, a file outside
 * the version, one its policy keeps shut, one whose sitting was refunded); `429` and `503` with
 * `Retry-After`.
 */

interface FileContext {
	req: Request;
	url: URL;
	params: Record<string, string>;
	state: State;
}

function bodiless(status: number, extra: Record<string, string> = {}): Response {
	return new Response(null, {
		status,
		headers: { "cache-control": "no-store", vary: "cookie, sec-fetch-dest", ...extra },
	});
}

function secondsUntil(iso: unknown, fallback: number): number {
	if (typeof iso !== "string") return fallback;
	const seconds = Math.ceil((Date.parse(iso) - Date.now()) / 1000);
	return Number.isFinite(seconds) ? Math.max(1, seconds) : fallback;
}

async function serve(ctx: FileContext, method: "GET" | "HEAD"): Promise<Response> {
	const h = ctx.req.headers;
	const navigation = h.get("sec-fetch-dest") === "document";
	if (h.get("sec-fetch-site") === "cross-site" && !navigation) return bodiless(404);

	const actor = readActor(ctx);
	if (!actor.userId) {
		if (navigation) {
			const here = `${ctx.url.pathname}${ctx.url.search}`;
			return bodiless(303, { location: `/login?redirectTo=${encodeURIComponent(here)}` });
		}
		return bodiless(404);
	}

	const result = await SessionBackendService.streamFile(
		ctx.params.slug ?? "",
		ctx.params.fileId ?? "",
		actor,
		{
			method,
			range: h.get("range"),
			ifRange: h.get("if-range"),
			ifNoneMatch: h.get("if-none-match"),
			ifModifiedSince: h.get("if-modified-since"),
			signal: ctx.req.signal,
		},
	);

	if (!result.ok || !result.data) {
		if (result.status === 429) {
			return bodiless(429, { "retry-after": String(secondsUntil(result.details?.retryAt, 60)) });
		}
		if (result.status === 503) {
			const wait = result.details?.retryAfterSeconds;
			return bodiless(503, { "retry-after": String(typeof wait === "number" ? wait : 30) });
		}
		return bodiless(404);
	}

	const { status, headers, body } = result.data;
	return new Response(method === "HEAD" ? null : body, { status, headers });
}

export const handler = define.handlers({
	GET(ctx) {
		return serve(ctx, "GET");
	},
	HEAD(ctx) {
		return serve(ctx, "HEAD");
	},
});
