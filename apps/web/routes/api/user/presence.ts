import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { SetPresenceInputSchema } from "@projective/types/org";
import { UserBackendService } from "@server/services/user/UserBackendService.ts";

/**
 * `PUT /api/user/presence` — change the acting person's own status (Decision #701): the status, its
 * note, when it clears, and whether other people see it. A key left out stays as it is.
 *
 * Thin by contract: resolve the actor from the SESSION (never the body), Zod-validate the patch,
 * delegate to the fat {@link UserBackendService.setPresence}, map the result. The person is always
 * the caller, so there is no id to forge; `org.set_my_presence` writes only `auth.uid()`'s row.
 * Self-authorising like the other `/api/user/*` routes: a guest gets the service's 401.
 */
export const handler = define.handlers({
	async PUT(ctx) {
		const raw = await ctx.req.json().catch(() => null);
		const parsed = SetPresenceInputSchema.safeParse(raw);
		if (!parsed.success) {
			const first = parsed.error.issues[0];
			return Response.json(
				{
					ok: false,
					message: first?.message ?? "That status can't be saved.",
					errors: { [first?.path.join(".") || "presence"]: first?.message ?? "Invalid value." },
				},
				{ status: 422 },
			);
		}
		const result = await UserBackendService.setPresence(readActor(ctx), parsed.data);
		return Response.json(
			{ ok: result.ok, message: result.message, errors: result.errors, ...(result.data ?? {}) },
			{ status: result.status },
		);
	},
});
