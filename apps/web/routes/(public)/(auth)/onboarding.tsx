import { define } from "@web/utils/state.ts";
import { legacyAuthAliasTarget } from "@features/auth/core/redirect.ts";

/**
 * `/onboarding` — the sitemap's onboarding address: the onboarding wizard is `/join`'s. Answers `308`
 * to `/join` with the request's own query (IDENTITY LOW1 item 6).
 */
export const handler = define.handlers({
	GET(ctx) {
		return new Response(null, {
			status: 308,
			headers: { location: legacyAuthAliasTarget("/onboarding", ctx.url.search) },
		});
	},
});
