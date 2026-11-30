import {
	AAL_OVERRIDE_COOKIE,
	type AssuranceLevel,
	parseAalOverride,
	resolveAal,
	type UserContext,
} from "@projective/types/auth";
import { readCookies } from "@web/utils/auth-cookies.ts";
import { isDevelopmentEnv } from "@web/utils/app-env.ts";

/**
 * The level a request's session acts at (Decision #336, ruling I3; #612): the token's own `aal`, or
 * — when `DENO_ENV` is `development` (never when unset) and the token carries none, as a stub or
 * `dev:mock` session's does not — the Dev Context Switcher's `pj.dev.aal` override. Chrome and stub
 * routing only: a door that needs `aal2` reads the verified token itself (MFA2), and GoTrue decides
 * every factor call on the token it is handed.
 */
export function requestAal(
	req: Request,
	context: UserContext | null | undefined,
): AssuranceLevel | null {
	const override = isDevelopmentEnv()
		? parseAalOverride(readCookies(req)[AAL_OVERRIDE_COOKIE])
		: null;
	return resolveAal(context?.aal, override);
}
