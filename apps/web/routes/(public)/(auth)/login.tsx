import { page } from "fresh";
import { define } from "@web/utils/state.ts";
import { AuthShell } from "@features/auth/components/AuthShell.tsx";
import { SceneAside } from "@features/auth/components/SceneAside.tsx";
import LoginForm from "@features/auth/islands/LoginForm.island.tsx";
import { readRedirect } from "@features/auth/core/redirect.ts";
import { captchaSiteKeyFor } from "@features/auth/core/captcha.ts";
import { isSsoEnabled } from "@projective/backend/core/sso-gate.ts";

/**
 * `/login` — email/password + Google OAuth sign-in. Parses the captured return path (and an optional
 * `notice`, e.g. after a password reset) and delegates the interactive flow to the LoginForm island,
 * handing it the Turnstile site key (Decision #447) and whether the Enterprise SSO entry exists
 * (`AUTH_SSO_ENABLED`, or the development `pj.dev.sso` cookie; Decision #336, ruling S7 (b)).
 * `?step=two-step` is the sign-in code step (Decision #612 (C)): the session is held in a cookie only
 * `/api/auth/mfa/*` receives, so the page renders the step and the island asks those routes.
 */
export const handler = define.handlers({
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
			/>
		</AuthShell>
	);
});
