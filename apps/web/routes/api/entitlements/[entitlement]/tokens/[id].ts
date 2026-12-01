import { define } from "@web/utils/state.ts";
import { RegistryBackendService } from "@server/services/catalogue/RegistryBackendService.ts";
import { readActor } from "@web/utils/api-session.ts";

/**
 * `DELETE /api/entitlements/[entitlement]/tokens/[id]` — revoke one registry token of a source-code
 * purchase (MARKETPLACE SC9 phase 6, Decision #656). Idempotent; the token stops installing at once (the
 * registry answers it 404) and its row is kept, revoked. Thin: the session, then
 * {@link RegistryBackendService.revokeToken}, which reads the purchase as its holder and calls the
 * database's door. 401 · 404 · 503.
 */
export const handler = define.handlers({
	async DELETE(ctx) {
		const actor = readActor(ctx);
		if (!actor.userId) {
			return Response.json(
				{ ok: false, message: "Sign in to manage your tokens." },
				{ status: 401, headers: { "cache-control": "no-store" } },
			);
		}
		const result = await RegistryBackendService.revokeToken(
			actor,
			ctx.params.entitlement ?? "",
			ctx.params.id ?? "",
		);
		return Response.json(
			{ ok: result.ok, message: result.message, data: result.data },
			{ status: result.status, headers: { "cache-control": "no-store" } },
		);
	},
});
