import {
	AGE_OVERRIDE_COOKIE,
	AGE_RESTRICTED_REASON,
	type AgeOverride,
	overrideRestricted,
	parseAgeOverride,
	RESTRICTED_REFUSAL,
	type UserContext,
} from "@projective/types/auth";
import { readCookies } from "@web/utils/auth-cookies.ts";
import { isDevelopmentEnv } from "@web/utils/app-env.ts";

/**
 * The Dev Context Switcher's age position on a request (the `pj.dev.age` cookie), or `null`. Honoured
 * only when `DENO_ENV` is `development` (never when unset), so no deploy can be told an age.
 */
export function ageOverrideOf(req: Request): AgeOverride | null {
	if (!isDevelopmentEnv()) return null;
	return parseAgeOverride(readCookies(req)[AGE_OVERRIDE_COOKIE]);
}

/**
 * Whether a request acts as a restricted (13–17) account: the token's `isRestricted` claim, or — when
 * `DENO_ENV` is `development` (never when unset) — the Dev Context Switcher's
 * `pj.dev.age` override (either minor position).
 */
export function isRestrictedRequest(
	req: Request,
	context: UserContext | null | undefined,
): boolean {
	const override = ageOverrideOf(req);
	if (override) return overrideRestricted(override);
	return context?.restricted === true;
}

/**
 * The API layer's mirror of `org.fn_assert_adult` (Decision #190): the 403 a buy/sell route answers a
 * restricted account with before it calls a service, or `null` to carry on. The database refuses the
 * same request on its own, so this only spares the round trip and keeps the copy uniform.
 */
export function refuseIfRestricted(
	req: Request,
	context: UserContext | null | undefined,
): Response | null {
	if (!isRestrictedRequest(req, context)) return null;
	return Response.json(
		{ ok: false, message: RESTRICTED_REFUSAL, details: { reason: AGE_RESTRICTED_REASON } },
		{ status: 403 },
	);
}
