import { define } from "@web/utils/state.ts";
import { LicenceVerifyInputSchema } from "@projective/types/catalogue";
import { RegistryBackendService } from "@server/services/catalogue/RegistryBackendService.ts";

/**
 * `POST /api/licences/verify` — the licence gateway (MARKETPLACE SC9 phase 6, Decision #656;
 * ASSET_DELIVERY_ARCHITECTURE.md §9.3, §11). A kit asks whether its `pjt_` token licenses its package at
 * its version: `{ token, product, version }` → `{ valid, statement, expiresAt }`, the verdict signed with
 * the platform's Ed25519 key (`GET /api/licences/keys`) and expiring after a day.
 *
 * Called machine to machine (a buyer's server or build), so it is exempt from the same-origin write
 * guard (`utils/csrf.ts`): it reads no cookie and acts for no session, and the token in the body is
 * the only credential. Rate-limited per token. **A kit fails open:** `400`, `429` or `503` here, or no
 * answer at all, means "unverified, continue" (`licence-client.ts`), so nothing a buyer runs stops
 * because Projective is unreachable. A wrong token, product or version is `200 { valid: false }`, and
 * the verdict names only what was asked.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const headers = { "cache-control": "no-store" };
		let body: unknown;
		try {
			body = await ctx.req.json();
		} catch {
			return Response.json({ message: "Send { token, product, version } as JSON." }, {
				status: 400,
				headers,
			});
		}
		const parsed = LicenceVerifyInputSchema.safeParse(body);
		if (!parsed.success) {
			return Response.json({ message: "Send { token, product, version } as JSON." }, {
				status: 400,
				headers,
			});
		}
		const result = await RegistryBackendService.verify(parsed.data);
		if (!result.ok || !result.data) {
			return Response.json({ message: result.message }, {
				status: result.status,
				headers: { ...headers, ...(result.status === 429 ? { "retry-after": "60" } : {}) },
			});
		}
		return Response.json(result.data, { headers });
	},
});
