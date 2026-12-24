import { useSignal } from "@preact/signals";
import { AuthHeading } from "../components/AuthShell.tsx";
import { GoogleOneTap } from "../components/GoogleOneTap.tsx";
import { OAuthButtons } from "../components/OAuthButtons.tsx";
import { CredentialsForm } from "../components/CredentialsForm.tsx";
import { SsoPanel } from "../components/SsoPanel.tsx";
import { TwoStepSignIn } from "../components/TwoStepSignIn.tsx";
import { CheckIcon, WarnIcon } from "../components/icons.tsx";
import { withRedirect } from "../core/redirect.ts";
import { NOT_LOADED_NOTICE } from "../core/unhydrated-sign-in.ts";
import type { OneTapConfig } from "../core/gis-js.ts";

/**
 * LoginForm — the `/login` screen: Google OAuth, the **Enterprise SSO** path ({@link SsoPanel}) and
 * email/password sign-in ({@link CredentialsForm}), on the soft, filled auth surface. The same three
 * parts compose the in-page `SignInPrompt` dialog, so signing in from either lands identically.
 *
 * The SSO path renders only when the page resolved `ssoEnabled` server-side (`isSsoEnabled`,
 * `AUTH_SSO_ENABLED`; Decision #336, ruling S7 (b)): until an identity provider can answer a domain
 * it would be a control that does nothing.
 *
 * On `step: "two-step"` it is the code step instead ({@link TwoStepSignIn}, Decision #612 (C)): the
 * password or Google was right, and the session is held until the authenticator code is given.
 *
 * A guest with a Google session is also offered Google One Tap ({@link GoogleOneTap}) when the page
 * handed it a config; opening the Enterprise SSO path withdraws the prompt.
 */
export default function LoginForm(
	{ redirectTo, notice, captchaSiteKey = null, ssoEnabled = false, step = null, oneTap = null }: {
		redirectTo: string;
		notice?: string | null;
		captchaSiteKey?: string | null;
		/** Whether the Enterprise SSO entry exists for this request, resolved by the page handler. */
		ssoEnabled?: boolean;
		/** `two-step` renders the sign-in code step in place of the form. */
		step?: "two-step" | null;
		/** The Google One Tap prompt's config (`oneTapConfigFor`); `null` renders no prompt. */
		oneTap?: OneTapConfig | null;
	},
) {
	const ssoOpen = useSignal(false);
	if (step === "two-step") return <TwoStepSignIn redirectTo={redirectTo} />;
	return (
		<>
			<AuthHeading
				title="Welcome back"
				subtitle={
					<>
						New to Projective?{" "}
						<a class="auth-link ui-hit-line" href={withRedirect("/join", redirectTo)}>
							Create an account
						</a>
					</>
				}
			/>

			<GoogleOneTap config={oneTap} redirectTo={redirectTo} active={!ssoOpen.value} />

			{notice === "reset"
				? (
					<div class="auth-banner auth-banner--success" role="status">
						<span class="auth-banner__icon">{CheckIcon()}</span>
						<span>Password updated. Sign in with your new password.</span>
					</div>
				)
				: null}

			{notice === "confirmed"
				? (
					<div class="auth-banner auth-banner--success" role="status">
						<span class="auth-banner__icon">{CheckIcon()}</span>
						<span>Email confirmed. Sign in to continue.</span>
					</div>
				)
				: null}

			{notice === NOT_LOADED_NOTICE
				? (
					<div class="auth-banner auth-banner--error" role="alert">
						<span class="auth-banner__icon">{WarnIcon()}</span>
						<span>
							You weren't signed in: the page hadn't finished loading. Enter your details and try
							again.
						</span>
					</div>
				)
				: null}

			{notice === "confirm_failed"
				? (
					<div class="auth-banner auth-banner--error" role="alert">
						<span class="auth-banner__icon">{WarnIcon()}</span>
						<span>
							That confirmation link has expired or was already used. Sign in to get a new code.
						</span>
					</div>
				)
				: null}

			<OAuthButtons redirectTo={redirectTo} label="Sign in" mode="signin" />
			{ssoEnabled
				? <SsoPanel redirectTo={redirectTo} onOpenChange={(open) => (ssoOpen.value = open)} />
				: null}

			<div class="auth-divider">
				<span>or</span>
			</div>

			<CredentialsForm redirectTo={redirectTo} captchaSiteKey={captchaSiteKey} />
		</>
	);
}
