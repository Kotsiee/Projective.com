import { define } from "@web/utils/state.ts";
import { readUserSession } from "@web/utils/api-session.ts";
import { UserBackendService } from "@server/services/user/UserBackendService.ts";

/**
 * `GET /api/user/setup` — how far the acting person's own profile is set up (the header account
 * popover's completion ring and next-step call to action, computed by
 * `org.fn_compute_profile_setup_progress`), with the verification stamp, the published hours its
 * presence pip derives from and the earned Standing rung.
 *
 * A thin wrapper over the same cached read as `GET /api/user/me` ({@link UserBackendService.chrome}),
 * answering its `setup` half: the popover reads both through `/api/user/me` in one request, and this
 * stays for the Dev Context Switcher's `auto` setup and any reader of the ring alone.
 * Self-authorising: only a genuine guest gets a 401; a read that cannot be made answers
 * `setup: null` so the chrome degrades rather than fails.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const result = await UserBackendService.chrome({
			...readUserSession(ctx),
			verified: ctx.state.isAuthenticated === true,
		});
		const body = result.data ? { setup: result.data.setup } : {};
		return Response.json(
			{ ok: result.ok, message: result.message, errors: result.errors, ...body },
			{ status: result.status },
		);
	},
});
