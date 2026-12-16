import { page } from "@projective/render";
import { define } from "@web/utils/state.ts";
import { AuthShell } from "@features/auth/components/AuthShell.tsx";
import { SceneAside } from "@features/auth/components/SceneAside.tsx";
import LoginForm from "@features/auth/islands/LoginForm.island.tsx";
import { readRedirect } from "@features/auth/core/redirect.ts";
import { unhydratedSignInAnswer } from "@features/auth/core/unhydrated-sign-in.ts";
import { captchaSiteKeyFor } from "@features/auth/core/captcha.ts";
import { isSsoEnabled } from "@projective/backend/core/sso-gate.ts";
import { oneTapConfigFor } from "@features/auth/core/one-tap.ts";
import { AuthBackendService } from "@server/services/auth/AuthBackendService.ts";

/**
 * `/login` — email/password + Google OAuth sign-in. Parses the captured return path (and an optional
 * `notice`, e.g. after a password reset) and delegates the interactive flow to the LoginForm island,
 * handing it the Turnstile site key (Decision #447) and whether the Enterprise SSO entry exists
 * (`AUTH_SSO_ENABLED`, or the development `pj.dev.sso` cookie; Decision #336, ruling S7 (b)).
 * `?step=two-step` is the sign-in code step (Decision #612 (C)): the session is held in a cookie only
 * `/api/auth/mfa/*` receives, so the page renders the step and the island asks those routes.
 *
 * A signed-out guest is offered Google One Tap when it is on here (`oneTapConfigFor`), never on the
 * two-step step, whose session is already held.
 *
 * `POST` is the sign-in form's native submit, sent only when Sign in was pressed before the island
 * hydrated (PRD-C35). Its body is never read and it answers `303` back here with the
 * `not_loaded` notice (`unhydratedSignInAnswer`), so the password never reaches a URL.
 */
export const handler = define.handlers({
	POST(ctx) {
		return unhydratedSignInAnswer(ctx.req);
	},
	GET(ctx) {
		const step = ctx.url.searchParams.get("step") === "two-step" ? "two-step" as const : null;
		ctx.state.title = step ? "Enter your code · Projective" : "Sign in · Projective";
		ctx.state.description = "Sign in to your Projective account.";
		return page({
			redirectTo: readRedirect(ctx.url.searchParams),
			notice: ctx.url.searchParams.get("notice"),
			captchaSiteKey: captchaSiteKeyFor(ctx.req),
			ssoEnabled: isSsoEnabled(ctx.req),
			step,
			oneTap: oneTapConfigFor({
				clientId: AuthBackendService.googleOneTapClientId(),
				isAuthenticated: !!ctx.state.isAuthenticated,
				page: "login",
				step,
			}),
		});
	},
});

export default define.page<typeof handler>(function LoginRoute({ data }) {
	return (
		<AuthShell aside={<SceneAside variant="login" />}>
			<LoginForm
				redirectTo={data.redirectTo}
				notice={data.notice}
				captchaSiteKey={data.captchaSiteKey}
				ssoEnabled={data.ssoEnabled}
				step={data.step}
				oneTap={data.oneTap}
			/>
		</AuthShell>
	);
});
