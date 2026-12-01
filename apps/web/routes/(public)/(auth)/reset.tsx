import { define } from "@web/utils/state.ts";
import { legacyAuthAliasTarget } from "@features/auth/core/redirect.ts";

/**
 * `/reset` — the sitemap's password-reset address: a reset is the 6-digit code step of
 * `/forgot-password` (#448). Answers `308` there with the request's own query (IDENTITY LOW1 item 6).
 */
export const handler = define.handlers({
	GET(ctx) {
		return new Response(null, {
			status: 308,
			headers: { location: legacyAuthAliasTarget("/reset", ctx.url.search) },
		});
	},
});
