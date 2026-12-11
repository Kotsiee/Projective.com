import { define } from "@web/utils/state.ts";
import { onboardingReturnPath, PayoutAccountScopeSchema } from "@projective/types/finance";
import { readActor } from "@web/utils/api-session.ts";
import { sessionClearCookies } from "@web/utils/auth-cookies.ts";
import { checkSensitive } from "@web/utils/sensitive-guard.ts";
import { withRedirect } from "@features/auth/core/redirect.ts";
import { PaymentBackendService } from "@server/services/finance/PaymentBackendService.ts";

/**
 * `GET /api/finance/connect/refresh?scope=personal|team|business&teamId=…&businessId=…&back=settings` —
 * Stripe's `refresh_url`.
 *
 * An onboarding link is single-use and short-lived; Stripe sends the browser here when one has expired
 * or been reused. This mints a fresh link for the EXISTING account and redirects to it (303). It never
 * creates an account. Anything it cannot do lands back on the page the flow started from with a reason
 * code rather than on a raw error page, because the person arriving here is mid-way through a Stripe
 * flow in a browser.
 *
 * A browser redirect, not an API call: authenticated by the session cookie like every `/api/*` route,
 * and sent to sign-in when there is none.
 *
 * A fresh link is a payout-account change, so the sensitive-action guard runs first (Decision #729).
 * A redirect cannot open the code dialog, so a refusal lands back where the flow started with
 * `?payouts=step_up_required` or `two_step_required` (the page's notice says what to do; its
 * "Set up payouts" asks for the code); a revoked session is signed out and sent to sign-in.
 */
function back(path: string, params: Record<string, string>): Response {
	const url = new URL(path, "http://placeholder");
	for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
	return new Response(null, { status: 303, headers: { location: `${url.pathname}${url.search}` } });
}

/** The guard's refusal as this redirect route says it, or `null` to go on. */
async function guarded(
	ctx: Parameters<typeof checkSensitive>[0],
	landing: string,
): Promise<Response | null> {
	const checked = await checkSensitive(ctx, { live: true, stepUp: {} });
	if (checked.ok) return null;
	const reason = checked.details?.reason;
	if (reason === "step_up_required" || reason === "two_step_required") {
		return back(landing, { payouts: reason });
	}
	if (checked.status !== 401) return back(landing, { payouts: "unavailable" });
	const res = new Response(null, {
		status: 303,
		headers: { location: withRedirect("/login", landing) },
	});
	if (reason === "session_revoked") {
		for (const cookie of sessionClearCookies(ctx.req)) res.headers.append("set-cookie", cookie);
	}
	return res;
}

export const handler = define.handlers({
	async GET(ctx) {
		const q = ctx.url.searchParams;
		const returnTo = q.get("back") === "settings" ? "settings" : null;
		const actor = readActor(ctx);
		if (!actor.userId) {
			return new Response(null, {
				status: 303,
				headers: { location: withRedirect("/login", returnTo ? "/settings/verification" : "/wallet") },
			});
		}
		const owner = PayoutAccountScopeSchema.safeParse({
			scope: q.get("scope"),
			teamId: q.get("teamId"),
			businessId: q.get("businessId"),
		});
		if (!owner.success) return back(returnTo ? "/settings/verification" : "/wallet", { payouts: "invalid_link" });
		const landing = onboardingReturnPath(owner.data, returnTo);
		const refused = await guarded(ctx, landing);
		if (refused) return refused;

		const result = await PaymentBackendService.refreshConnectOnboarding(owner.data, actor, returnTo);
		if (!result.ok || !result.data) {
			return back(landing, { payouts: result.status === 404 ? "not_started" : "unavailable" });
		}
		return new Response(null, {
			status: 303,
			headers: { location: result.data.url, "cache-control": "no-store" },
		});
	},
});
