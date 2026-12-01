import type { JSX } from "preact";
import { Button } from "@projective/ui/fields";
import { Tooltip } from "@projective/ui/feedback";
import { GoogleMark } from "@features/shell/components/brand-marks.tsx";
import type { JoinStore } from "../core/wizardStore.ts";
import { saveJoinResume } from "../core/oauth-resume.ts";
import { withRedirect } from "../core/redirect.ts";

/** The Google sign-up entry, carrying the sanitised return path. */
export function googleSignupHref(redirectTo: string): string {
	return withRedirect("/api/auth/oauth/google?mode=signup", redirectTo);
}

/**
 * Whether the wizard offers Google mid-flow: an individual's sign-up past its first step (step 1.1
 * carries the full-width button). Enterprise sign-up is corporate-credential based, a Google arrival
 * already holds its identity, and the two completion states are signed in.
 */
export function offersGoogleMidFlow(store: JoinStore): boolean {
	return !store.isEnterprise.value && !store.isOAuth && !store.ownerCompletion &&
		!store.termsCompletion && !store.ageLocked.value && store.current.value.id !== "account";
}

/**
 * GoogleContinue — the wizard's mid-flow "Continue with Google", an icon-only circle in the top bar
 * beside the theme toggle (DESIGN_SYSTEM §B.8 tier 4; §B.6.4 / §B.8.5: `aria-label` plus a portal
 * `Tooltip`). The press saves the reader's place ({@link saveJoinResume}) before the browser leaves,
 * so the Google return opens the same step with the same choices.
 */
export function GoogleContinue({ store }: { store: JoinStore }): JSX.Element | null {
	if (!offersGoogleMidFlow(store)) return null;
	return (
		<Tooltip content="Continue with Google — we'll keep your place" placement="bottom">
			<Button
				href={googleSignupHref(store.redirectTo)}
				severity="neutral"
				variant="outlined"
				rounded
				iconOnly
				icon={<GoogleMark class="auth-google__mark" />}
				aria-label="Continue with Google"
				data-provider="google"
				class="auth-google"
				onClick={() => saveJoinResume(store)}
			/>
		</Tooltip>
	);
}
