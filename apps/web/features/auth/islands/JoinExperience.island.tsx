import { useEffect, useMemo } from "preact/hooks";
import { AGE_MESSAGES } from "@projective/types/auth";
import { isJoinAgeLocked } from "../core/age-lock.ts";
import { AuthShell } from "../components/AuthShell.tsx";
import { SummaryPanel } from "../components/SummaryPanel.tsx";
import { StepForm } from "../components/StepForm.tsx";
import { GoogleContinue } from "../components/GoogleContinue.tsx";
import { GoogleOneTap } from "../components/GoogleOneTap.tsx";
import { offersOneTap } from "../core/one-tap-gate.ts";
import { createJoinStore } from "../core/wizardStore.ts";
import { restoreJoinResume, saveJoinResume } from "../core/oauth-resume.ts";
import type { JoinFormProps } from "../types/mod.ts";

/**
 * JoinExperience — the `/join` island. It owns the single wizard store and renders BOTH columns from
 * it: the live summary/passport panel (left) and the stepped form (right). Because both read the same
 * signals, typing on the right updates the passport on the left in real time. All server-parsed props
 * (return path, account type, initial intent, OAuth pre-fill, the age lock) seed the store once on
 * mount. The server's lock cookie locks the first paint; the tab's own session flag (set the moment
 * this tab refuses a date of birth) is the client twin. A Google return (`/join?oauth=google`) opens
 * on the step the reader left for Google, with the choices they had made (`core/oauth-resume.ts`).
 *
 * A guest with a Google session is offered Google One Tap ({@link GoogleOneTap}) while the wizard is
 * an individual's sign-up that is not locked ({@link offersOneTap}); taking it saves the reader's
 * place first, exactly as the mid-flow Google button does, so a new identity resumes on its step.
 */
export default function JoinExperience(props: JoinFormProps) {
	const store = useMemo(() => {
		const created = createJoinStore({
			redirectTo: props.redirectTo,
			accountType: props.accountType,
			intent: props.intent,
			prefill: props.prefill,
			complete: props.complete,
			reaccept: props.reaccept,
		});
		if (props.ageLocked) created.ageLocked.value = true;
		return created;
	}, []);

	useEffect(() => {
		if (isJoinAgeLocked()) store.ageLocked.value = true;
		if (store.isOAuth) restoreJoinResume(store);
	}, []);

	return (
		<AuthShell
			wide
			aside={<SummaryPanel store={store} />}
			utility={<GoogleContinue store={store} />}
		>
			{
				/* The page's one `<h1>`, inside the shell's `<main>`. The wizard draws its title as the
				   aside's per-step headline (an `h2`), so the heading is visually hidden: it names the page
				   for assistive technology without adding a second visible title. */
			}
			<h1 class="ui-visually-hidden">Join Projective</h1>
			<GoogleOneTap
				config={props.oneTap}
				redirectTo={store.redirectTo}
				active={offersOneTap(store)}
				onBeforeExchange={() => saveJoinResume(store)}
			/>
			{store.ageLocked.value
				? (
					<div class="auth-agenote auth-agenote--blocked" role="alert">
						<span>{AGE_MESSAGES.blocked}</span>
					</div>
				)
				: <StepForm store={store} captchaSiteKey={props.captchaSiteKey ?? null} />}
		</AuthShell>
	);
}
