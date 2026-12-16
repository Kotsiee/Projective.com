import {
	FX_CHECKOUT_OVERRIDE_COOKIE,
	parseFxCheckoutOverride,
	parsePlanGatesOverride,
	PLAN_GATES_OVERRIDE_COOKIE,
} from "@projective/types/finance";
import type { UserContext } from "@projective/types/auth";
import {
	MALWARE_OVERRIDE_COOKIE,
	MODERATION_OVERRIDE_COOKIE,
	parseMalwareOverride,
	parseModerationOverride,
} from "@projective/types/files";
import { actorFrom, type ReadActor } from "@server/services/read-actor.ts";
import { readCookies, SB_ACCESS_COOKIE } from "./auth-cookies.ts";
import { resolveRequestContext } from "./user-context.ts";
import type { State } from "./state.ts";
import { isDevelopmentEnv } from "@web/utils/app-env.ts";

/**
 * api-session — resolve the acting reader for a route under `apps/web/routes/api/`.
 *
 * ## The gap this closes
 *
 * `ctx.state.accessToken` is written by exactly one middleware — `routes/(dashboard)/_middleware.ts`
 * — and `routes/api/` is a SIBLING of that group, not a child. So on every `/api/*` request the
 * field is `undefined`, no matter how the session is doing. A live read that reached for it would
 * bind `getUserClient(undefined)` and query as the anon role, which under RLS returns nothing and
 * looks exactly like "this user has no projects".
 *
 * The established fix is a cookie fallback, `ctx.state.accessToken ?? readCookies(ctx.req)[SB_ACCESS_COOKIE]`.
 * This module is that expression, named once, so no `/api/*` route re-implements it and gets it subtly
 * wrong, and so the ordering is stated in one place: `ctx.state` FIRST, because when the dashboard
 * guard has silently renewed an expired session the freshly-minted token lives there and the
 * request's cookie is still the stale one. {@link readActor} is the narrow identity a read runs as;
 * {@link readUserSession} is the same resolution for a service that still takes the whole chrome
 * {@link UserContext} (`UserBackendService.me` / `.preferences`).
 *
 * ## What it is not
 *
 * Not a guard. It resolves an identity and returns an anonymous actor when there is none; deciding
 * whether a given read may proceed belongs to the fat service (which refuses) and to RLS (which is
 * the real gate). Keeping resolution and refusal apart is what lets a route be reachable by a guest
 * — which these are, since they sit outside the `(dashboard)` bounce — without every route having to
 * re-derive what "signed out" means.
 */

/** The slice of a request context this resolver reads. Structural, so it is testable without a server. */
export interface SessionContext {
	req: Request;
	state: State;
}

/** A request's chrome context and access token, resolved once. */
export interface UserSession {
	/** The chrome context: hydrated by the global middleware, else decoded fresh (a guest when none). */
	context: UserContext;
	/** The access token: the guard-renewed one in `ctx.state` first, else the request's cookie. */
	accessToken?: string;
}

/**
 * Resolve the chrome context and the access token from the request.
 *
 * The chrome context comes from `ctx.state.userContext` when the global middleware has hydrated it,
 * and is otherwise decoded fresh from the cookie — the middleware runs on every route today, but a
 * route that resolved a guest context because the field was missing would silently serve an empty
 * feed to a signed-in user, and re-deriving is far cheaper than that failure is to diagnose.
 */
export function readUserSession(ctx: SessionContext): UserSession {
	return {
		context: ctx.state.userContext ?? resolveRequestContext(ctx.req),
		accessToken: ctx.state.accessToken ?? readCookies(ctx.req)[SB_ACCESS_COOKIE],
	};
}

/**
 * Resolve the acting reader from the request: {@link readUserSession}'s pair, narrowed to a
 * {@link ReadActor}, plus a development build's Dev Context Switcher overrides.
 */
export function readActor(ctx: SessionContext): ReadActor {
	const { context, accessToken } = readUserSession(ctx);
	const actor = actorFrom(context, accessToken);
	if (!isDevelopmentEnv() || !actor.userId) return actor;
	const cookies = readCookies(ctx.req);
	const planGatesOverride = parsePlanGatesOverride(cookies[PLAN_GATES_OVERRIDE_COOKIE]);
	const fxCheckoutOverride = parseFxCheckoutOverride(cookies[FX_CHECKOUT_OVERRIDE_COOKIE]);
	const malwareOverride = parseMalwareOverride(cookies[MALWARE_OVERRIDE_COOKIE]);
	const moderationOverride = parseModerationOverride(cookies[MODERATION_OVERRIDE_COOKIE]);
	return {
		...actor,
		...(planGatesOverride ? { planGatesOverride } : {}),
		...(fxCheckoutOverride ? { fxCheckoutOverride } : {}),
		...(malwareOverride ? { malwareOverride } : {}),
		...(moderationOverride ? { moderationOverride } : {}),
	};
}
