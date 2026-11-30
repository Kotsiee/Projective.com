import { define } from "@web/utils/state.ts";
import { fieldErrors, SsoSchema } from "@features/auth/core/schema.ts";
import { safeRedirect, withRedirect } from "@features/auth/core/redirect.ts";
import { oauthStoreCookies } from "@web/utils/auth-cookies.ts";
import { authSubject, refuseIfThrottled } from "@features/auth/core/throttle.ts";
import { AuthBackendService } from "@server/services/auth/AuthBackendService.ts";
import { isSsoEnabled } from "@projective/backend/core/sso-gate.ts";

const NOT_FOUND = { ok: false, message: "Not found." } as const;

/**
 * `POST /api/auth/sso` — Enterprise SSO discovery. Thin route: validate the corporate domain, then
 * delegate to the fat {@link AuthBackendService}, which (live) resolves the domain's registered
 * SAML/OIDC provider and returns its authorize URL. On success we persist the PKCE verifier cookie
 * and hand the island the external `ssoUrl` to navigate to; the IdP → GoTrue → `/api/auth/callback`
 * completes the exchange (the same callback OAuth uses). When no provider is configured the island
 * shows the returned message instead.
 *
 * While `AUTH_SSO_ENABLED` is off (the default; a `pj.dev.sso` cookie may flip it in development)
 * the route does not exist: it answers 404 before it reads the body (Decision #336, ruling S7 (b)).
 */
export const handler = define.handlers({
	async POST(ctx) {
		const enabled = isSsoEnabled(ctx.req);
		if (!enabled) return Response.json(NOT_FOUND, { status: 404 });

		const body = await ctx.req.json().catch(() => null);
		if (!body) {
			return Response.json({ ok: false, message: "Invalid request body." }, { status: 400 });
		}

		const parsed = SsoSchema.safeParse(body);
		if (!parsed.success) {
			return Response.json({ ok: false, errors: fieldErrors(parsed.error) }, { status: 422 });
		}

		const refused = refuseIfThrottled(
			ctx.req,
			"sso",
			authSubject(ctx.req, ctx.info.remoteAddr, parsed.data.domain),
		);
		if (refused) return refused;

		const redirectTo = safeRedirect(parsed.data.redirectTo);
		const callbackUrl =
			new URL(withRedirect("/api/auth/callback", redirectTo), ctx.url.origin).href;

		const { url, store, message, disabled } = await AuthBackendService.resolveSso({
			domain: parsed.data.domain,
			callbackUrl,
			enabled,
		});

		if (disabled) return Response.json(NOT_FOUND, { status: 404 });
		if (!url) {
			return Response.json({ ok: true, message }, { status: 200 });
		}

		const res = Response.json(
			{ ok: true, ssoUrl: url, message: "Redirecting to your identity provider…" },
			{ status: 200 },
		);
		// The verifier only needs to survive the trip to the IdP and back to /api/auth/callback.
		for (const cookie of oauthStoreCookies(ctx.req, store.diff(), 600)) {
			res.headers.append("set-cookie", cookie);
		}
		return res;
	},
});
