import { NOTICE_FORM_OVERRIDE_COOKIE, parseNoticeFormOverride } from "@projective/types/ops";
import { readCookies } from "@web/utils/auth-cookies.ts";
import { isDevelopmentEnv } from "@web/utils/app-env.ts";

/**
 * The Dev Context Switcher's notice-form preview (`pj.dev.notice`, the `noticeForm` axis, MARKETPLACE
 * SC8): whether `/legal/notice` renders its form while `copyright_notices_enabled` is off. Honoured only
 * when `DENO_ENV` is `development` (never when unset). It grants nothing: a notice sent from the
 * previewed form still meets the door, which refuses it (55000) while the switch is off.
 */
export function noticeFormPreview(req: Request): boolean {
	if (!isDevelopmentEnv()) return false;
	return parseNoticeFormOverride(readCookies(req)[NOTICE_FORM_OVERRIDE_COOKIE]) === "open";
}
