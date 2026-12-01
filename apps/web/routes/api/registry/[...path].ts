import { define } from "@web/utils/state.ts";
import { RegistryBackendService } from "@server/services/catalogue/RegistryBackendService.ts";

/**
 * `GET /api/registry/[...path]` — the private npm registry for source-code purchases (MARKETPLACE SC9
 * phase 6, Decision #656; ASSET_DELIVERY_ARCHITECTURE.md §9.3, §11). Read-only.
 *
 * A buyer's `.npmrc` points the `@projective-kits` scope here with a `pjt_` token for this path only,
 * and npm then asks for two things: the packument (`@projective-kits/prd-…`, the slash sent as `%2f`)
 * and its tarball (`@projective-kits/prd-…/-/prd-…-N.0.0.tgz`). Thin: the `Authorization` header, the
 * path and the origin npm called go to {@link RegistryBackendService.registry}, which resolves the
 * token and builds the buyer's package.
 *
 * **Every refusal is `404`**, with npm's `{ "error": … }` body: no token, an unknown, revoked or refunded
 * one, another product, a version not bought, any other path. `429` and `503` carry `Retry-After`, which
 * npm honours. Nothing is cached: a revoked token must stop installing on the next request.
 */

const NO_STORE = { "cache-control": "private, no-store", vary: "authorization" };

function refusal(status: number, message: string, retryAfter?: number): Response {
	return Response.json({ error: message }, {
		status,
		headers: {
			...NO_STORE,
			...(retryAfter ? { "retry-after": String(retryAfter) } : {}),
		},
	});
}

function secondsUntil(iso: unknown, fallback: number): number {
	if (typeof iso !== "string") return fallback;
	const seconds = Math.ceil((Date.parse(iso) - Date.now()) / 1000);
	return Number.isFinite(seconds) ? Math.max(1, seconds) : fallback;
}

export const handler = define.handlers({
	async GET(ctx) {
		const result = await RegistryBackendService.registry(
			ctx.req.headers.get("authorization"),
			ctx.params.path ?? "",
			ctx.url.origin,
		);
		if (!result.ok || !result.data) {
			if (result.status === 429) {
				return refusal(
					429,
					result.message ?? "Too many requests.",
					secondsUntil(result.details?.retryAt, 60),
				);
			}
			if (result.status === 503) {
				const wait = result.details?.retryAfterSeconds;
				return refusal(503, result.message ?? "Unavailable.", typeof wait === "number" ? wait : 30);
			}
			return refusal(404, "Not found");
		}
		const answer = result.data;
		if (answer.kind === "packument") {
			return Response.json(answer.body, {
				headers: { ...NO_STORE, "x-content-type-options": "nosniff" },
			});
		}
		return new Response(answer.body, {
			headers: {
				...NO_STORE,
				"content-type": "application/octet-stream",
				"content-length": String(answer.length),
				"content-disposition": `attachment; filename="${answer.fileName}"`,
				"x-content-type-options": "nosniff",
			},
		});
	},
});
