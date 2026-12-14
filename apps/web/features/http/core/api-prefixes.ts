/**
 * Which `/api` paths the Hono layer serves (RT5, Decision #756 (C)(2)). The switch-over runs one
 * domain per commit, each after a clean parity run (`scripts/api-parity.ts`), so a regression
 * bisects to the domain that caused it. Everything not listed is served by Fresh's router, exactly as
 * before.
 *
 * A code constant, not an env key: which router serves a path is part of the build, never of a
 * deployment's configuration.
 */

// #region Prefixes

/** Each entry serves its own path and every path under it (`/api/help` serves `/api/help/...`). */
export const HONO_API_PREFIXES: readonly string[] = [
	"/api/public",
	"/api/registry",
	"/api/lookup",
	"/api/nav",
	"/api/downloads",
	"/api/settings",
	"/api/help",
	"/api/search",
	"/api/explore",
	"/api/licences",
	"/api/wallet",
	"/api/links",
	"/api/reports",
	"/api/context",
	"/api/cards",
	"/api/entitlements",
	"/api/logs",
	"/api/messages",
	"/api/ops",
	"/api/feedback",
	"/api/legal",
	"/api/contact",
	"/api/media",
	"/api/reviews",
	"/api/saved",
	"/api/newsletter",
	"/api/admin",
	"/api/basket",
	"/api/checkout",
	"/api/notifications",
	"/api/profile",
	"/api/messaging",
	"/api/services",
	"/api/scheduling",
	"/api/auth",
	"/api/user",
	"/api/workspace",
	"/api/catalogue",
	"/api/files",
	"/api/projects",
	"/api/comms",
	"/api/integrations",
	"/api/sessions",
	"/api/finance",
];

/**
 * In development only, a request may name its router, which is how `scripts/api-parity.ts` asks the
 * same server for both answers: `fresh` or `hono`. The answer carries the same header, naming the
 * router that served it. Production ignores it and marks nothing (the option is `IS_DEV`), and a
 * request that names no router is answered unmarked in development too.
 */
export const DEV_API_ROUTER_HEADER = "x-projective-dev-api-router";

/** Whether `pathname` is under one of `prefixes` (a whole-segment match: `/api/help` never serves `/api/helpdesk`). */
export function servedByHono(
	pathname: string,
	prefixes: readonly string[] = HONO_API_PREFIXES,
): boolean {
	for (const entry of prefixes) {
		const base = entry.endsWith("/") ? entry.slice(0, -1) : entry;
		if (pathname === base || pathname.startsWith(`${base}/`)) return true;
	}
	return false;
}

// #endregion
