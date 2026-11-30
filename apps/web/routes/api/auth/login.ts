import { define } from "@web/utils/state.ts";
import { fieldErrors, LoginSchema } from "@features/auth/core/schema.ts";
import { safeRedirect } from "@features/auth/core/redirect.ts";
import { toAuthResponse } from "@features/auth/core/respond.ts";
import { authSubject, noteAuthOutcome, refuseIfThrottled } from "@features/auth/core/throttle.ts";
import { holdSessionCookie, needsTwoStep } from "@features/auth/core/two-step-signin.ts";
import { AuthBackendService } from "@server/services/auth/AuthBackendService.ts";
import { ok } from "@server/services/ServiceResult.ts";

/**
 * `POST /api/auth/login` — thin route: validate credentials, then delegate to the fat
 * {@link AuthBackendService}, which (live) resolves a username identifier to its account email,
 * runs the GoTrue password grant, sets the HTTP-only session cookie, and flags
 * `requiresVerification` for an unconfirmed email.
 *
 * A person who uses two-step verification (Decision #612 (C)) gets no session yet: the `aal1`
 * session is HELD for the code step (`two-step-signin.ts`), and the answer says `twoStep: true`.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const body = await ctx.req.json().catch(() => null);
		if (!body) {
			return Response.json({ ok: false, message: "Invalid request body." }, { status: 400 });
		}

		const parsed = LoginSchema.safeParse(body);
		if (!parsed.success) {
			return Response.json({ ok: false, errors: fieldErrors(parsed.error) }, { status: 422 });
		}

		const subject = authSubject(ctx.req, ctx.info.remoteAddr, parsed.data.identifier);
		const refused = refuseIfThrottled(ctx.req, "login", subject);
		if (refused) return refused;

		const result = await AuthBackendService.authenticate({
			identifier: parsed.data.identifier,
			password: parsed.data.password,
			remember: parsed.data.remember,
			redirectTo: safeRedirect(parsed.data.redirectTo),
			captchaToken: parsed.data.captchaToken,
		});
		noteAuthOutcome("login", subject, result);
		if (result.ok && result.session && needsTwoStep(result.session.accessToken)) {
			const res = toAuthResponse(
				ctx.req,
				ok({ ...(result.data ?? {}), twoStep: true }, { message: result.message }),
			);
			res.headers.append("set-cookie", holdSessionCookie(ctx.req, result.session));
			return res;
		}
		return toAuthResponse(ctx.req, result);
	},
});
