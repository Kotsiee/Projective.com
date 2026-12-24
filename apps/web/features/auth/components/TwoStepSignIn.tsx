import type { JSX, TargetedKeyboardEvent } from "preact";
import { useEffect } from "preact/hooks";
import { useSignal } from "@preact/signals";
import { Button, SelectButton } from "@projective/ui/fields";
import type { TwoStepFactor } from "@projective/types/auth";
import { AuthHeading } from "./AuthShell.tsx";
import { OtpField } from "./OtpField.tsx";
import { TwoStepRecoveryPanel } from "./TwoStepRecoveryPanel.tsx";
import { useOtpInput } from "../hooks/useOtpInput.ts";
import { TwoStepClient } from "../core/two-step-client.ts";
import { safeRedirect, withRedirect } from "../core/redirect.ts";
import "../styles/two-step.css";

/** Props for {@link TwoStepSignIn}. */
export interface TwoStepSignInProps {
	/** Where to go once the code is accepted (already sanitised by the page). */
	redirectTo: string;
}

type View = "loading" | "code" | "recovery" | "expired";

/**
 * TwoStepSignIn — `/login?step=two-step` (Decision #612 (C)). The password (or Google) was right and
 * the session is held until a code from the person's authenticator is given. A right code mints the
 * session and continues to `redirectTo`; "Lost your authenticator?" swaps in the recovery panel. With
 * no held session (it expired after ten minutes, or the page was opened directly) it says so and
 * offers to sign in again.
 */
export function TwoStepSignIn(props: TwoStepSignInProps): JSX.Element {
	const otp = useOtpInput(6);
	const view = useSignal<View>("loading");
	const factors = useSignal<TwoStepFactor[]>([]);
	const factorId = useSignal("");
	const busy = useSignal(false);
	const error = useSignal<string | null>(null);
	const signInAgain = withRedirect("/login", props.redirectTo);

	// Reads the held session's factors once, on arrival: an external fetch, so an effect.
	useEffect(() => {
		void TwoStepClient.state().then((res) => {
			const verified = (res.data?.factors ?? []).filter((f) => f.status === "verified");
			if (!res.ok || !verified.length) {
				view.value = "expired";
				return;
			}
			factors.value = verified;
			factorId.value = verified[0].id;
			view.value = "code";
		});
	}, []);

	async function verify(): Promise<void> {
		if (busy.value || !otp.complete || !factorId.value) return;
		busy.value = true;
		error.value = null;
		const res = await TwoStepClient.verify(factorId.value, otp.value);
		if (!res.ok) {
			busy.value = false;
			if (res.status === 401) {
				view.value = "expired";
				return;
			}
			error.value = res.errors?.code ?? res.message ?? null;
			otp.reset();
			return;
		}
		globalThis.location.href = safeRedirect(props.redirectTo, "/home");
	}

	return (
		<>
			<AuthHeading
				title={view.value === "recovery" ? "Lost your authenticator?" : "Enter your code"}
				subtitle={view.value === "expired"
					? "Your sign-in timed out before a code was entered."
					: "Two-step verification is on for this account."}
			/>
			{view.value === "loading"
				? <p class="two-step__lede" aria-busy="true">Checking your sign-in…</p>
				: view.value === "expired"
				? (
					<div class="two-step__body">
						<p class="two-step__lede">
							Sign in again, then enter the code from your authenticator app.
						</p>
						<div class="two-step__actions">
							<a class="two-step__link ui-hit-line" href={signInAgain}>Sign in again</a>
						</div>
					</div>
				)
				: view.value === "recovery"
				? <TwoStepRecoveryPanel onBack={() => (view.value = "code")} />
				: (
					<div class="two-step__body">
						<p class="two-step__lede">
							Open your authenticator app and enter the 6-digit code it shows.
						</p>
						{factors.value.length > 1
							? (
								<SelectButton
									aria-label="Authenticator"
									options={factors.value.map((f) => ({ label: f.name, value: f.id }))}
									value={factorId}
								/>
							)
							: null}
						<div
							onKeyDown={(event: TargetedKeyboardEvent<HTMLDivElement>) => {
								if (event.key === "Enter") {
									event.preventDefault();
									void verify();
								}
							}}
						>
							<OtpField
								otp={otp}
								id="two-step-sign-in"
								label="Authenticator code"
								invalid={!!error.value}
							/>
						</div>
						{error.value ? <p class="two-step__error" role="alert">{error.value}</p> : null}
						<Button
							label="Continue"
							fluid
							loading={busy.value}
							disabled={!otp.complete}
							onClick={verify}
						/>
						<div class="two-step__actions two-step__actions--split">
							<button
								type="button"
								class="two-step__lost ui-hit"
								onClick={() => (view.value = "recovery")}
							>
								Lost your authenticator?
							</button>
							<a class="two-step__link two-step__link--quiet ui-hit-line" href={signInAgain}>
								Use another account
							</a>
						</div>
					</div>
				)}
		</>
	);
}
