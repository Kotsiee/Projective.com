import {
	parseSsoOverride,
	resolveSsoGate,
	SSO_OVERRIDE_COOKIE,
	type SsoOverride,
} from "@projective/types/auth";
import { serverEnv } from "./env.ts";

/**
 * sso-gate — whether the Enterprise SSO entry exists for a request (Decision #336, ruling S7 (b);
 * IDENTITY SSO1). The pure decision is `resolveSsoGate` (`@projective/types/auth`); this module only
 * gathers its facts from the environment and the request.
 */

/** The `pj.dev.sso` override a `Cookie` header carries, or `null`. */
export function readSsoOverride(cookieHeader: string | null): SsoOverride | null {
	if (!cookieHeader) return null;
	for (const part of cookieHeader.split(";")) {
		const eq = part.indexOf("=");
		if (eq === -1 || part.slice(0, eq).trim() !== SSO_OVERRIDE_COOKIE) continue;
		try {
			return parseSsoOverride(decodeURIComponent(part.slice(eq + 1)));
		} catch {
			return null;
		}
	}
	return null;
}

/**
 * True when the SSO panel renders and `POST /api/auth/sso` answers. The setting is
 * `AUTH_SSO_ENABLED` (default off), unless `req` carries the Dev Context Switcher's `pj.dev.sso`
 * cookie, which counts only under `DENO_ENV=development`. Callers with no request get the
 * environment's answer.
 */
export function isSsoEnabled(req?: Request): boolean {
	const env = serverEnv();
	return resolveSsoGate({
		envEnabled: env.authSsoEnabled,
		development: env.appEnv === "development",
		override: req ? readSsoOverride(req.headers.get("cookie")) : null,
	});
}
