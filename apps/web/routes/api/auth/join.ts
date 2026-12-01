import { define } from "@web/utils/state.ts";
import { fieldErrors, JoinSchema } from "@features/auth/core/schema.ts";
import { safeRedirect, signupDestination } from "@features/auth/core/redirect.ts";
import { toAuthResponse, toReissuedAuthResponse } from "@features/auth/core/respond.ts";
import { authSubject, refuseIfThrottled } from "@features/auth/core/throttle.ts";
import { refuseIfCaptchaFails } from "@features/auth/core/captcha.ts";
import { AuthBackendService, type AuthPayload } from "@server/services/auth/AuthBackendService.ts";
import { LegalAcceptanceBackendService } from "@server/services/legal/LegalAcceptanceBackendService.ts";
import type { EmployeeScale } from "@projective/types/org";
import {
	JOIN_AGE_LOCK_COOKIE,
	UNDER_MINIMUM_REASON,
	UNDER_MINIMUM_REFUSAL,
} from "@projective/types/auth";
import { fail, type ServiceResult } from "@server/services/ServiceResult.ts";
import { isSecureRequest, readCookies, sessionClearCookies } from "@web/utils/auth-cookies.ts";

/**
 * Answer a join, and when it was refused for an under-13 date of birth (an individual's or an
 * enterprise owner's), lock this browser session against another attempt (Decision #208) and — if
 * the OAuth identity was discarded — clear the session cookies that pointed at it. The lock cookie
 * carries no data.
 */
function withAgeLock<T extends object>(req: Request, result: ServiceResult<T>): Response {
	const res = toAuthResponse(req, result);
	if (result.details?.reason !== UNDER_MINIMUM_REASON) return res;
	const secure = isSecureRequest(req) ? "; Secure" : "";
	res.headers.append(
		"set-cookie",
		`${JOIN_AGE_LOCK_COOKIE}=1; Path=/; HttpOnly; SameSite=Lax${secure}`,
	);
	if (result.details.discarded === true) {
		for (const cookie of sessionClearCookies(req)) res.headers.append("set-cookie", cookie);
	}
	return res;
}

/**
 * Answer a completion: a write by someone already signed in that changes their own token's claims
 * (an OAuth sign-up's profile, a profile-less owner's, a re-acceptance of the terms). A success comes
 * back with the session re-issued, so the next page is drawn as the persona just created rather than
 * from the token minted before it (Decision #666); a refusal is answered as any join is.
 */
function answerCompletion<T extends object>(
	req: Request,
	result: ServiceResult<T>,
): Response | Promise<Response> {
	return result.ok ? toReissuedAuthResponse(req, result) : withAgeLock(req, result);
}

/** Pull the Supabase access token off the request cookies (present for an OAuth completion). */
function readAccessToken(req: Request): string | undefined {
	const cookie = req.headers.get("cookie");
	if (!cookie) return undefined;
	for (const part of cookie.split(";")) {
		const [key, ...rest] = part.trim().split("=");
		if (key === "sb-access-token") return decodeURIComponent(rest.join("="));
	}
	return undefined;
}

/**
 * `POST /api/auth/join` — thin route: parse + Zod-validate the individual OR enterprise payload, a
 * profile-less owner's completion (`type: "owner"`, from `/join?complete=owner`) or a re-acceptance of
 * the Terms (`type: "terms"`, from `/join?complete=terms`, Decision #446), then delegate to the fat
 * {@link AuthBackendService} (or {@link LegalAcceptanceBackendService}), which enforces eligibility (age-gate, password rule) and provisions.
 * Islands are dumb: they POST here and act on the result. A completion by someone already signed in
 * changes their token's claims, so its success re-issues the session ({@link answerCompletion}).
 */
export const handler = define.handlers({
	async POST(ctx) {
		const body = await ctx.req.json().catch(() => null);
		if (!body) {
			return Response.json({ ok: false, message: "Invalid request body." }, { status: 400 });
		}

		if (readCookies(ctx.req)[JOIN_AGE_LOCK_COOKIE] === "1") {
			return toAuthResponse(ctx.req, fail(422, { errors: { dob: UNDER_MINIMUM_REFUSAL } }));
		}

		const parsed = JoinSchema.safeParse(body);
		if (!parsed.success && fieldErrors(parsed.error).dob === UNDER_MINIMUM_REFUSAL) {
			return withAgeLock(
				ctx.req,
				await AuthBackendService.refuseUnderMinimum({
					oauth: body.oauth === true,
					accessToken: readAccessToken(ctx.req),
					dob: String(body.dob),
					timeZone: typeof body.timeZone === "string" ? body.timeZone : undefined,
				}),
			);
		}
		if (!parsed.success) {
			return Response.json({ ok: false, errors: fieldErrors(parsed.error) }, { status: 422 });
		}

		const data = parsed.data;
		const refused = refuseIfThrottled(
			ctx.req,
			"join",
			authSubject(
				ctx.req,
				ctx.info.remoteAddr,
				data.type === "individual"
					? data.email
					: data.type === "enterprise"
					? data.corporateEmail
					: ctx.state.userContext?.userId ?? undefined,
			),
		);
		if (refused) return refused;

		const redirectTo = safeRedirect(data.redirectTo);

		if (data.type === "terms") {
			return answerCompletion(
				ctx.req,
				await LegalAcceptanceBackendService.reaccept({
					accessToken: ctx.state.isAuthenticated ? readAccessToken(ctx.req) : undefined,
					acceptTerms: data.acceptTerms,
					redirectTo,
				}),
			);
		}

		if (data.type === "owner") {
			// The owner is signed in: only a verified session's token is handed on.
			return answerCompletion(
				ctx.req,
				await AuthBackendService.completeOwnerProfile({
					accessToken: ctx.state.isAuthenticated ? readAccessToken(ctx.req) : undefined,
					userId: ctx.state.userContext?.userId ?? undefined,
					firstName: data.firstName,
					lastName: data.lastName,
					dob: data.dob,
					timeZone: data.timeZone,
					locale: data.locale,
					displayCurrency: data.displayCurrency,
					acceptTerms: data.acceptTerms,
					redirectTo,
				}),
			);
		}

		// A password sign-up is the one anonymous auth write GoTrue's CAPTCHA cannot see: the account is
		// created with the service role (Decision #447). An OAuth completion is already signed in.
		if (data.type === "enterprise" || !data.oauth) {
			const botRefusal = await refuseIfCaptchaFails(
				ctx.req,
				ctx.info.remoteAddr,
				"join",
				data.captchaToken,
			);
			if (botRefusal) return botRefusal;
		}

		// A new account lands where it was going, except that a sign-up begun on the front page or the
		// explore landing goes to `/home` (Decision #664 (F)); the completions above keep theirs.
		const joined = signupDestination(redirectTo);

		if (data.type === "individual") {
			// An OAuth sign-up is signed in already: its profile is a completion. A password sign-up has
			// no session until it confirms its email, and that confirmation mints one from the new profile.
			const answer: (
				req: Request,
				result: ServiceResult<AuthPayload>,
			) => Response | Promise<Response> = data.oauth ? answerCompletion : withAgeLock;
			return answer(
				ctx.req,
				await AuthBackendService.provisionAccount({
					type: "individual",
					email: data.email,
					password: data.password,
					oauth: data.oauth,
					accessToken: readAccessToken(ctx.req),
					firstName: data.firstName,
					lastName: data.lastName,
					username: data.username,
					dob: data.dob,
					timeZone: data.timeZone,
					intent: data.intent,
					skills: data.skills,
					interests: data.purpose,
					locale: data.locale,
					displayCurrency: data.displayCurrency,
					country: data.country,
					acceptTerms: data.acceptTerms,
					redirectTo: joined,
				}),
			);
		}

		return withAgeLock(
			ctx.req,
			await AuthBackendService.provisionAccount({
				type: "enterprise",
				corporateEmail: data.corporateEmail,
				password: data.password,
				locale: data.locale,
				displayCurrency: data.displayCurrency,
				owner: {
					firstName: data.ownerFirstName,
					lastName: data.ownerLastName,
					dob: data.dob,
					timeZone: data.timeZone,
				},
				enterprise: {
					legalName: data.legalName,
					tradingName: data.tradingName,
					handle: data.handle,
					registrationNumber: data.registrationNumber,
					corporateEmail: data.corporateEmail,
					corporatePhone: data.phone,
					website: data.website,
					addressLine1: data.address.street,
					addressCity: data.address.city,
					addressPostcode: data.address.postcode,
					addressCountry: data.address.country,
					// Post-Zod-validated against the same enum values as EmployeeScale.
					employeeScale: data.employeeTier as EmployeeScale,
					primaryIndustry: data.industry,
					industryOther: data.industryOther,
					departments: data.departments,
					purpose: data.purpose,
				},
				acceptTerms: data.acceptTerms,
				redirectTo: joined,
			}),
		);
	},
});
