/**
 * auth/sso — the switch behind the Enterprise SSO entry (Decision #336, ruling S7 (b); IDENTITY
 * SSO1). The panel and `POST /api/auth/sso` exist only while it is on: `AUTH_SSO_ENABLED`, defaulting
 * off, because no identity provider can answer a domain yet (`[auth.sso.saml]` is off). The roadmap
 * that turns it on is verified domains → SAML through GoTrue → JIT seats, on the Enterprise plan only
 * (ruling S7 (c); IDENTITY X1).
 */

// #region Dev override
/**
 * The Dev Context Switcher's `sso` axis: `on` shows the panel and opens the route for this browser,
 * `off` hides and closes them. Absent = follow `AUTH_SSO_ENABLED`. Honoured in development only.
 */
export type SsoOverride = "on" | "off";

/** The cookie that carries {@link SsoOverride}. */
export const SSO_OVERRIDE_COOKIE = "pj.dev.sso";

/** Read the override from a cookie value; anything unrecognised means "no override", never a guess. */
export function parseSsoOverride(raw: string | null | undefined): SsoOverride | null {
	const value = raw?.trim();
	return value === "on" || value === "off" ? value : null;
}
// #endregion

// #region Gate
/** Everything the SSO switch reads, already resolved. */
export interface SsoGateFacts {
	/** `AUTH_SSO_ENABLED`. */
	envEnabled: boolean;
	/** `DENO_ENV === "development"`: the only environment that may honour an override. */
	development: boolean;
	/** The request's `pj.dev.sso` cookie, or `null` when there is no request or no cookie. */
	override: SsoOverride | null;
}

/**
 * Whether the Enterprise SSO entry exists for a request: the development override when one counts,
 * else the environment. Production never reads the cookie, so it follows `AUTH_SSO_ENABLED` alone.
 */
export function resolveSsoGate(facts: SsoGateFacts): boolean {
	const override = facts.development ? facts.override : null;
	return override === null ? facts.envEnabled : override === "on";
}
// #endregion
