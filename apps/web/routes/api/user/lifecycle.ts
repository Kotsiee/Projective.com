import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { invalidBody, serviceBody, serviceResponse } from "@web/utils/service-response.ts";
import { respondWithReissuedSession } from "@web/utils/session.ts";
import { requireSensitive, stepUpResponse } from "@web/utils/sensitive-guard.ts";
import type { ServiceResult } from "@server/services/ServiceResult.ts";
import { DeletionScope, ScheduleDeletionSchema } from "@projective/types/org";
import { AccountLifecycleBackendService } from "@server/services/user/AccountLifecycleBackendService.ts";

/**
 * `/api/user/lifecycle` — giving up the freelancer profile and deleting the account.
 *
 * - `GET` → `{ ok, lifecycle }`: the persona, anything scheduled, what blocks scheduling, and how
 *   long each removal would wait (`windows`, from the dials).
 * - `POST { scope, confirmation, explicit? }` → schedules the removal (`confirmation` must be the
 *   typed phrase, checked again by the definer; `explicit: true` asks for an erasure of the
 *   freelancer data inside the erasure window instead of a switch to client, and is refused with any
 *   other scope) → `{ ok, message, lifecycle }`; a blocked one is a 409 with `details.blockers`.
 * - `DELETE ?scope=` → cancels inside the window, restoring what was paused.
 *
 * A freelancer-profile change flips `isFreelancer` on the token, so a successful one re-issues the
 * session on the same response (`claimsStale: true` when it could not; Decision #193). Account
 * deletion changes no claim and leaves the session alone.
 *
 * An erasure (the account scope, or `explicit: true`) is a sensitive action (Decision #729): a live
 * session, and a code given within the dial from a person with an authenticator, else
 * `401 { stepUp: true, reason }` (`utils/sensitive-guard.ts`), the same answer the SQL door's refusal
 * gets. A person with no authenticator goes on (`factorlessOk`): erasure is a legal right. A switch
 * to client erases nothing and is not guarded.
 */
function answer<T extends object>(
	req: Request,
	scope: DeletionScope,
	result: ServiceResult<T>,
): Response | Promise<Response> {
	const stepUp = stepUpResponse(req, result);
	if (stepUp) return stepUp;
	if (!result.ok || scope !== "freelancer_profile") return serviceResponse(result);
	return respondWithReissuedSession(req, serviceBody(result), result.status);
}

export const handler = define.handlers({
	async GET(ctx) {
		return serviceResponse(await AccountLifecycleBackendService.lifecycle(readActor(ctx)));
	},

	async POST(ctx) {
		const parsed = ScheduleDeletionSchema.safeParse(await ctx.req.json().catch(() => null));
		if (!parsed.success) {
			const explicit = parsed.error.issues.find((issue) => issue.path[0] === "explicit");
			if (!explicit) return invalidBody("confirmation", "Type CONFIRM to confirm.");
			return invalidBody(
				"explicit",
				explicit.code === "custom" ? explicit.message : "Send explicit as true or false.",
			);
		}
		if (parsed.data.scope === "account" || parsed.data.explicit === true) {
			const guarded = await requireSensitive(ctx, { factorlessOk: true });
			if (guarded) return guarded;
		}
		return answer(
			ctx.req,
			parsed.data.scope,
			await AccountLifecycleBackendService.schedule(readActor(ctx), parsed.data),
		);
	},

	async DELETE(ctx) {
		const scope = DeletionScope.safeParse(ctx.url.searchParams.get("scope"));
		if (!scope.success) return invalidBody("scope", "Choose what to cancel.");
		return answer(
			ctx.req,
			scope.data,
			await AccountLifecycleBackendService.cancel(readActor(ctx), scope.data),
		);
	},
});
