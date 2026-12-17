import type { JSX, TargetedKeyboardEvent } from "preact";
import { useRef } from "preact/hooks";
import { useSignal } from "@preact/signals";
import { Button, FormControl, Password } from "@projective/ui/fields";
import { MFA_RESET_HOLD_HOURS, TWO_STEP_RECOVERY_CODE_MINUTES } from "@projective/types/auth";
import { CaptchaField } from "./CaptchaField.tsx";
import { OtpField } from "./OtpField.tsx";
import { useCaptcha } from "../hooks/useCaptcha.ts";
import { useOtpInput } from "../hooks/useOtpInput.ts";
import { TwoStepClient } from "../core/two-step-client.ts";
import "../styles/two-step.css";

/** Props for {@link TwoStepRecoveryPanel}. */
export interface TwoStepRecoveryPanelProps {
	/** Back to the code entry this panel replaced. */
	onBack: () => void;
	/** After the request is sent ("Done"); defaults to {@link onBack}. */
	onDone?: () => void;
}

type Step = "password" | "code" | "sent";

/**
 * TwoStepRecoveryPanel — "Lost your authenticator?" (Decision #612 (A)). The person types their
 * password, then a code we email to their sign-in address; together they open a reset request our
 * team checks before turning two-step verification off. It says, before anything is sent, how the team
 * checks it is them. Rendered in place of the code entry, in the
 * StepUpDialog and on the sign-in code step, so no second overlay opens over the first.
 */
export function TwoStepRecoveryPanel(props: TwoStepRecoveryPanelProps): JSX.Element {
	const captcha = useCaptcha();
	const otp = useOtpInput(6);
	const step = useSignal<Step>("password");
	const password = useSignal("");
	const busy = useSignal(false);
	const error = useSignal<string | null>(null);
	const note = useSignal<string | null>(null);
	const passwordRef = useRef<HTMLDivElement>(null);

	async function sendCode(): Promise<void> {
		if (busy.value) return;
		if (!password.value) {
			error.value = "Enter your password.";
			return;
		}
		busy.value = true;
		error.value = null;
		const res = await TwoStepClient.startRecovery(password.value, await captcha.take());
		captcha.reset();
		busy.value = false;
		if (!res.ok) {
			error.value = res.errors?.password ?? res.errors?.captchaToken ?? res.message ?? null;
			return;
		}
		password.value = "";
		note.value = res.data?.delivery === "logged"
			? "The code is in the server log (development — no mail is sent here)."
			: null;
		step.value = "code";
	}

	async function sendRequest(): Promise<void> {
		if (busy.value || !otp.complete) return;
		busy.value = true;
		error.value = null;
		const res = await TwoStepClient.confirmRecovery(otp.value);
		busy.value = false;
		if (!res.ok) {
			error.value = res.errors?.code ?? res.message ?? null;
			otp.reset();
			if (res.status === 410 || res.status === 409) step.value = "password";
			return;
		}
		step.value = "sent";
	}

	return (
		<div class="two-step-recovery">
			{step.value === "password"
				? (
					<>
						<p class="two-step-recovery__lede">
							No second authenticator? Our team can turn two-step verification off once we know it's
							you. Confirm your password and we'll email a code to your sign-in address.
						</p>
						<p class="two-step-recovery__meta">
							If your account has a verified payout account, we also check you against its identity
							verification. After a reset, withdrawals wait {MFA_RESET_HOLD_HOURS}{" "}
							hours, so nobody who asks in your name can empty your wallet.
						</p>
						<FormControl
							label="Your password"
							hint="Signed up with Google and never set a password? Sign out, then set one from Forgot password on the sign-in page."
							error={error.value ?? undefined}
							status={error.value ? "invalid" : "default"}
						>
							{({ id, describedBy }) => (
								<div ref={passwordRef}>
									<Password
										id={id}
										aria-describedby={describedBy}
										value={password}
										toggleMask
										autoComplete="current-password"
										status={error.value ? "invalid" : "default"}
										fluid
										onKeyDown={(event: TargetedKeyboardEvent<HTMLInputElement>) => {
											if (event.key === "Enter") {
												event.preventDefault();
												void sendCode();
											}
										}}
									/>
								</div>
							)}
						</FormControl>
						<CaptchaField controller={captcha} action="login" />
						<div class="two-step-recovery__actions">
							<Button label="Back" variant="text" severity="secondary" onClick={props.onBack} />
							<Button label="Email me a code" loading={busy.value} onClick={sendCode} />
						</div>
					</>
				)
				: step.value === "code"
				? (
					<>
						<p class="two-step-recovery__lede">
							Enter the 6-digit code we emailed to your sign-in address. It works for{" "}
							{TWO_STEP_RECOVERY_CODE_MINUTES} minutes.
						</p>
						{note.value ? <p class="two-step-recovery__meta">{note.value}</p> : null}
						<OtpField
							otp={otp}
							id="two-step-recovery-code"
							label="Code from the email"
							invalid={!!error.value}
						/>
						{error.value ? <p class="two-step__error" role="alert">{error.value}</p> : null}
						<div class="two-step-recovery__actions">
							<Button label="Back" variant="text" severity="secondary" onClick={props.onBack} />
							<Button
								label="Send reset request"
								loading={busy.value}
								disabled={!otp.complete}
								onClick={sendRequest}
							/>
						</div>
					</>
				)
				: (
					<>
						<p class="two-step-recovery__lede" role="status">
							Your request is with our team. We'll check it's you, then turn two-step verification
							off. You'll get a notice when it's done, and can add a new authenticator from
							Settings. Withdrawals wait {MFA_RESET_HOLD_HOURS} hours after the reset.
						</p>
						<div class="two-step-recovery__actions">
							<Button
								label="Done"
								variant="outlined"
								severity="neutral"
								onClick={props.onDone ?? props.onBack}
							/>
						</div>
					</>
				)}
		</div>
	);
}
