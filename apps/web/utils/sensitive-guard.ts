import { STEP_UP_HEADER, StepUpReason } from "@projective/types/auth";
import type { ServiceResult } from "@server/services/ServiceResult.ts";
import {
	type SensitiveCheck,
	type SensitiveChecked,
	SessionGuardService,
} from "@server/services/auth/session-guard.ts";
import { readUserSession, type SessionContext } from "@web/utils/api-session.ts";
import { requestAal } from "@web/utils/aal.ts";
import { sessionClearCookies } from "@web/utils/auth-cookies.ts";

/**
 * sensitive-guard — the route half of the sensitive-action guard (IDENTITY MFA2, Decision #336 ruling
 * I3, Decision #729), beside `age-gate.ts`. Six actions use it: a withdrawal, a payout-account change,
 * an ownership transfer, a co-owner grant, an erasure and a change of sign-in address.
 *
 * - {@link requireLiveSession} asks the database whether the session is still live (cached in the shared store for
 *   30 seconds, `SessionGuardService`). A revoked one answers `401 { reason: "session_revoked" }` and
 *   clears the session cookies.
 * - {@link requireStepUp} asks for a code given within `step_up_window_minutes` (10), read off the
 *   VERIFIED token's `amr`: `401 { stepUp: true, reason: "step_up_required" }`, or
 *   `"two_step_required"` for a person with no authenticator unless the action is `factorlessOk`.
 * - {@link requireSensitive} is both, in that order, from one verification of the token.
 *
 * The SQL door refuses the same request on its own (`security.fn_assert_step_up`, SQLSTATE `PT401`);
 * a service maps that refusal (`core/step-up.ts`) and {@link stepUpResponse} answers it with the SAME
 * body, so an island cannot tell which layer asked. A step-up `401` carries {@link STEP_UP_HEADER},
 * which tells `apiFetch` it is a question for the person, not an expired token.
 *
 * A request with no signed-in session passes through untouched: the route answers it as it always
 * has. In stub / `dev:mock` mode (a token with no `amr`) the Dev Context Switcher's `aal` axis
 * decides: `aal1` asks, `aal2` and "token" pass.
 */

// #region Answers
/**
 * The guard's answer for a service result, or `null` when the result is not a step-up refusal:
 * `401 { ok: false, message, reason, stepUp? }`, with {@link STEP_UP_HEADER} on the two the person can
 * answer and the session cookies cleared on `session_revoked`.
 */
export function stepUpResponse(req: Request, result: ServiceResult<unknown>): Response | null {
	if (result.ok || result.status !== 401) return null;
	const reason = StepUpReason.safeParse(result.details?.reason).data;
	if (!reason) return null;
	const ask = reason !== "session_revoked";
	const res = Response.json(
		{ ok: false, message: result.message, reason, ...(ask ? { stepUp: true } : {}) },
		{ status: 401, headers: { "cache-control": "no-store" } },
	);
	if (ask) res.headers.set(STEP_UP_HEADER, reason);
	else for (const cookie of sessionClearCookies(req)) res.headers.append("set-cookie", cookie);
	return res;
}

/** Any refusal of the guard as a response: a step-up answer, else the plain `{ ok, message }`. */
function refusalResponse(req: Request, result: ServiceResult<unknown>): Response {
	return stepUpResponse(req, result) ??
		Response.json({ ok: false, message: result.message }, {
			status: result.status,
			headers: { "cache-control": "no-store" },
		});
}
// #endregion

// #region Guards
/** How a route asks for a step-up. */
export interface StepUpOptions {
	/**
	 * A person with no authenticator may go on: erasure and the sign-in address change, whose password
	 * re-check stands in for them (Decision #729 (B)). Default `false`.
	 */
	factorlessOk?: boolean;
}

/**
 * Run the guard for one request as a {@link ServiceResult}: `ok` to go on, or the refusal. For a route
 * whose answer is not JSON (Stripe's `refresh_url` redirects); every other route uses the guards below.
 * A request with no session is `ok` here: the route's own signed-out answer applies.
 */
export async function checkSensitive(
	ctx: SessionContext,
	check: { live: boolean; stepUp: StepUpOptions | null },
): Promise<ServiceResult<SensitiveChecked>> {
	const { context, accessToken } = readUserSession(ctx);
	if (!context.userId || !accessToken) {
		return { ok: true, status: 200, data: { checked: true, factorless: false, subject: null } };
	}
	const plan: SensitiveCheck = {
		live: check.live,
		stepUp: check.stepUp
			? {
				factorlessOk: check.stepUp.factorlessOk === true,
				twoStep: context.twoStep,
				stubAal: requestAal(ctx.req, context),
			}
			: null,
	};
	return await SessionGuardService.check(accessToken, plan);
}

async function guard(
	ctx: SessionContext,
	check: { live: boolean; stepUp: StepUpOptions | null },
): Promise<Response | null> {
	const result = await checkSensitive(ctx, check);
	return result.ok ? null : refusalResponse(ctx.req, result);
}

/** Refuse a revoked session (`401`, cookies cleared), or `null` to go on. */
export function requireLiveSession(ctx: SessionContext): Promise<Response | null> {
	return guard(ctx, { live: true, stepUp: null });
}

/** Ask for a recent code (or for two-step to be turned on), or `null` to go on. */
export function requireStepUp(
	ctx: SessionContext,
	options: StepUpOptions = {},
): Promise<Response | null> {
	return guard(ctx, { live: false, stepUp: options });
}

/** {@link requireLiveSession} then {@link requireStepUp}, from one check of the token. */
export function requireSensitive(
	ctx: SessionContext,
	options: StepUpOptions = {},
): Promise<Response | null> {
	return guard(ctx, { live: true, stepUp: options });
}

/**
 * What {@link requireSensitiveFactorless} answers: the refusal, or whether the person has no
 * authenticator and the verified token's subject (`null` when the token was not read).
 */
export type FactorlessGuard =
	| { refusal: Response }
	| { refusal: null; factorless: boolean; subject: string | null };

/**
 * {@link requireSensitive} for an action a person without an authenticator may take (`factorlessOk`),
 * also saying whether they have none, so the route asks for what stands in for the code: an erasure's
 * password or Google sign-in (Decision #743).
 */
export async function requireSensitiveFactorless(ctx: SessionContext): Promise<FactorlessGuard> {
	const result = await checkSensitive(ctx, { live: true, stepUp: { factorlessOk: true } });
	if (!result.ok) return { refusal: refusalResponse(ctx.req, result) };
	return {
		refusal: null,
		factorless: result.data?.factorless === true,
		subject: result.data?.subject ?? null,
	};
}
// #endregion
