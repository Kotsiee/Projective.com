import {
	parseReportDeskOverride,
	REPORT_DESK_OVERRIDE_COOKIE,
	type ReportDeskOverride,
} from "@projective/types/ops";
import { readCookies } from "@web/utils/auth-cookies.ts";
import { isDevelopmentEnv } from "@web/utils/app-env.ts";

/**
 * The Dev Context Switcher's reviewer-desk preview (`pj.dev.reports`, the `reportsDesk` axis, T&S R3):
 * which sample queue `/admin/reports` renders instead of the live read, or `null` for none. Honoured
 * only when `DENO_ENV` is `development` (never when unset). It grants nothing: the page renders sample
 * reports, and a decision on one still goes to the database, which refuses it.
 */
export function reportDeskOverride(req: Request): ReportDeskOverride | null {
	if (!isDevelopmentEnv()) return null;
	return parseReportDeskOverride(readCookies(req)[REPORT_DESK_OVERRIDE_COOKIE]);
}
