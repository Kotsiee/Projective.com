import { define } from "@web/utils/state.ts";
import { legacyAuthAliasTarget } from "@features/auth/core/redirect.ts";

/**
 * `/register` — retired: account creation was renamed `/join` (2026-07-13). Answers `308` to `/join`
 * with the request's own query, so a captured `redirectTo` survives (IDENTITY LOW1 item 6).
 */
export const handler = define.handlers({
	GET(ctx) {
		return new Response(null, {
			status: 308,
			headers: { location: legacyAuthAliasTarget("/register", ctx.url.search) },
		});
	},
});
