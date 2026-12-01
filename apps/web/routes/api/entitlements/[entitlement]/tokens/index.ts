import { define } from "@web/utils/state.ts";
import { CreateLicenceTokenInputSchema } from "@projective/types/catalogue";
import type { ServiceResult } from "@server/services/ServiceResult.ts";
import { RegistryBackendService } from "@server/services/catalogue/RegistryBackendService.ts";
import { readActor } from "@web/utils/api-session.ts";

/**
 * `GET|POST /api/entitlements/[entitlement]/tokens` — a source-code purchase's registry tokens
 * (MARKETPLACE SC9 phase 6, Decision #656; ASSET_DELIVERY_ARCHITECTURE.md §11).
 *
 * `:entitlement` is the purchase's `ent-…` slug. Thin: the session, then for `POST` a JSON body through
 * `CreateLicenceTokenInputSchema` (`{ label }`); {@link RegistryBackendService} reads the purchase under
 * the caller's own JWT, asks that the acting context is its holder, and calls the database's door.
 *
 * `GET` answers `{ package: { name, version }, tokens }`, the live tokens newest first, never a secret or
 * a hash. `POST` answers `201 { token, secret }`: the only time the secret is ever sent, so the response
 * is never stored. Refusals: 401 signed out · 404 not this caller's source-code purchase · 409 refunded,
 * or ten live tokens · 422 a name it cannot keep · 503 unreachable.
 */

function respond<T>(result: ServiceResult<T>): Response {
	return Response.json(
		{ ok: result.ok, message: result.message, errors: result.errors, data: result.data },
		{ status: result.status, headers: { "cache-control": "no-store" } },
	);
}

const SIGNED_OUT = Response.json(
	{ ok: false, message: "Sign in to manage your tokens." },
	{ status: 401, headers: { "cache-control": "no-store" } },
);

export const handler = define.handlers({
	async GET(ctx) {
		const actor = readActor(ctx);
		if (!actor.userId) return SIGNED_OUT.clone();
		return respond(await RegistryBackendService.tokens(actor, ctx.params.entitlement ?? ""));
	},

	async POST(ctx) {
		const actor = readActor(ctx);
		if (!actor.userId) return SIGNED_OUT.clone();
		let body: unknown;
		try {
			body = await ctx.req.json();
		} catch {
			return Response.json({ ok: false, message: "Malformed request body." }, { status: 400 });
		}
		const parsed = CreateLicenceTokenInputSchema.safeParse(body);
		if (!parsed.success) {
			const message = parsed.error.issues[0]?.message ?? "Check the token's name.";
			return Response.json(
				{ ok: false, message, errors: { label: message } },
				{ status: 422, headers: { "cache-control": "no-store" } },
			);
		}
		return respond(
			await RegistryBackendService.createToken(actor, ctx.params.entitlement ?? "", parsed.data),
		);
	},
});
