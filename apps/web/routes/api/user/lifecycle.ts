import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { invalidBody, serviceBody, serviceResponse } from "@web/utils/service-response.ts";
import { respondWithReissuedSession } from "@web/utils/session.ts";
import { requireSensitiveFactorless, stepUpResponse } from "@web/utils/sensitive-guard.ts";
import { readCookies } from "@web/utils/auth-cookies.ts";
import { authSubject, noteAuthOutcome, refuseIfThrottled } from "@features/auth/core/throttle.ts";
import { ERASURE_NONCE_COOKIE, erasureNonceClearCookie } from "@features/auth/core/one-tap.ts";
import { fail, type ServiceResult } from "@server/services/ServiceResult.ts";
import { decodeNonceCookie } from "@server/services/auth/one-tap.ts";
import {
	DELETION_CONFIRMATION,
	DeletionScope,
	type ScheduleDeletion,
	ScheduleDeletionSchema,
} from "@projective/types/org";
import { AccountLifecycleBackendService } from "@server/services/user/AccountLifecycleBackendService.ts";
import { type ErasureProof, isProofRefusal } from "@server/services/user/erasure-reauth.ts";

/**
 * `/api/user/lifecycle` — giving up the freelancer profile and deleting the account.
 *
 * - `GET` → `{ ok, lifecycle }`: the persona, anything scheduled, what blocks scheduling, how long
 *   each removal would wait (`windows`, from the dials), and how an erasure asks the person to confirm
 *   it is them (`erasureCheck`).
 * - `POST { scope, confirmation, explicit?, password?, captchaToken?, googleCredential? }` → schedules
 *   the removal (`confirmation` must be the typed phrase, checked again by the definer;
 *   `explicit: true` asks for an erasure of the freelancer data inside the erasure window instead of a
 *   switch to client, and is refused with any other scope) → `{ ok, message, lifecycle }`; a blocked
 *   one is a 409 with `details.blockers`.
 * - `DELETE ?scope=` → cancels inside the window, restoring what was paused.
 *
 * A freelancer-profile change flips `isFreelancer` on the token, so a successful one re-issues the
 * session on the same response (`claimsStale: true` when it could not; Decision #193). Account
 * deletion changes no claim and leaves the session alone.
 *
 * An erasure (the account scope, or `explicit: true`) is a sensitive action (Decision #729): a live
 * session, and a code given within the dial from a person with an authenticator, else
 * `401 { stepUp: true, reason }` (`utils/sensitive-guard.ts`), the same answer the SQL door's refusal
 * gets. A person with no authenticator confirms it is them instead (Decision #743): their current
 * `password` (with the bot check's token), or, for an account that only signs in with Google, the
 * Google ID token `googleCredential`, whose nonce this browser's cookie holds (`GET ./google` mints
 * it). The definer then runs under the session that check signs in, and
 * `security.fn_assert_erasure_reauth` refuses a factorless erasure from a session that has not signed
 * in within the window (`403`, `details.refusal: "reauth_required"`). A refused proof is `422` with
 * `details.refusal` (`password_incorrect`, `google_refused`, `google_mismatch`, `google_not_linked`)
 * and counts against the `reauth` throttle per account. A switch to client erases nothing and is not
 * guarded.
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

/** The field a refused body names, with its sentence. */
function bodyRefusal(issues: { path: PropertyKey[]; code: string; message: string }[]): Response {
	const issue = issues.find((i) => i.path[0] !== "confirmation") ?? issues[0];
	const field = String(issue?.path[0] ?? "confirmation");
	if (field === "explicit") {
		return invalidBody(
			"explicit",
			issue.code === "custom" ? issue.message : "Send explicit as true or false.",
		);
	}
	if (field === "password") return invalidBody("password", issue.message);
	if (field === "googleCredential" || field === "captchaToken") {
		return invalidBody(field, "Try confirming it's you again.");
	}
	return invalidBody("confirmation", `Type ${DELETION_CONFIRMATION} to confirm.`);
}

/** What the body carries to confirm it is the person, or `null`. */
function proofOf(req: Request, body: ScheduleDeletion): ErasureProof | null {
	if (body.password !== undefined) {
		return { kind: "password", password: body.password, captchaToken: body.captchaToken };
	}
	if (body.googleCredential !== undefined) {
		const nonce = decodeNonceCookie(readCookies(req)[ERASURE_NONCE_COOKIE], Date.now());
		return { kind: "google", credential: body.googleCredential, nonce: nonce?.raw ?? null };
	}
	return null;
}

export const handler = define.handlers({
	async GET(ctx) {
		return serviceResponse(await AccountLifecycleBackendService.lifecycle(readActor(ctx)));
	},

	async POST(ctx) {
		const parsed = ScheduleDeletionSchema.safeParse(await ctx.req.json().catch(() => null));
		if (!parsed.success) return bodyRefusal(parsed.error.issues);
		const body = parsed.data;
		const actor = readActor(ctx);
		if (body.scope !== "account" && body.explicit !== true) {
			return answer(
				ctx.req,
				body.scope,
				await AccountLifecycleBackendService.schedule(actor, body),
			);
		}

		const guard = await requireSensitiveFactorless(ctx);
		if (guard.refusal) return guard.refusal;
		// A person with an authenticator gave the code; a proof they sent anyway is not asked for.
		const proof = guard.factorless ? proofOf(ctx.req, body) : null;
		if (!proof) {
			return answer(
				ctx.req,
				body.scope,
				await AccountLifecycleBackendService.schedule(actor, body),
			);
		}
		if (!guard.subject) {
			return serviceResponse(fail(503, { message: "We couldn't confirm it's you. Try again." }));
		}

		const subject = authSubject(ctx.req, ctx.info.remoteAddr, guard.subject);
		const refused = refuseIfThrottled(ctx.req, "reauth", subject);
		if (refused) return refused;
		const result = await AccountLifecycleBackendService.schedule(actor, body, {
			subject: guard.subject,
			proof,
		});
		if (isProofRefusal(result)) noteAuthOutcome("reauth", subject, result);
		const res = await answer(ctx.req, body.scope, result);
		if (proof.kind === "google") res.headers.append("set-cookie", erasureNonceClearCookie(ctx.req));
		return res;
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
