import type { JSX, TargetedKeyboardEvent } from "preact";
import { useRef } from "preact/hooks";
import { type Signal, useSignal, useSignalEffect } from "@preact/signals";
import { Dialog } from "@projective/ui/feedback";
import { Button, FormControl, InputText } from "@projective/ui/fields";
import { TWO_STEP_NAME_MAX, type TwoStepEnrollment } from "@projective/types/auth";
import { OtpField } from "@features/auth/components/OtpField.tsx";
import { useOtpInput } from "@features/auth/hooks/useOtpInput.ts";
import { TwoStepClient } from "@features/auth/core/two-step-client.ts";

/** Props for {@link TwoStepEnrollDialog}. */
export interface TwoStepEnrollDialogProps {
	open: Signal<boolean>;
	/** Whether the person already has a verified authenticator (this one is a backup). */
	second: boolean;
	/** After the code confirmed the authenticator. */
	onAdded: (message: string) => void;
}

type Step = "name" | "scan";

/**
 * TwoStepEnrollDialog — add an authenticator app (Decision #336, ruling I3 (a)). Name it, scan the QR
 * code GoTrue returns (or type the secret), then confirm with a code: two-step verification is on
 * from that moment, and the session is already `aal2`. The secret is shown here once and never
 * again; the dialog says so.
 */
export function TwoStepEnrollDialog(props: TwoStepEnrollDialogProps): JSX.Element {
	const otp = useOtpInput(6);
	const step = useSignal<Step>("name");
	const name = useSignal("");
	const enrollment = useSignal<TwoStepEnrollment | null>(null);
	const busy = useSignal(false);
	const error = useSignal<string | null>(null);
	const copied = useSignal(false);
	const nameRef = useRef<HTMLDivElement>(null);

	useSignalEffect(() => {
		if (!props.open.value) return;
		step.value = "name";
		name.value = props.second ? "Backup authenticator" : "Authenticator app";
		enrollment.value = null;
		error.value = null;
		copied.value = false;
		otp.reset();
	});

	async function start(): Promise<void> {
		if (busy.value) return;
		busy.value = true;
		error.value = null;
		const res = await TwoStepClient.enroll(name.value);
		busy.value = false;
		if (!res.ok || !res.data) {
			error.value = res.errors?.name ?? res.message ?? null;
			return;
		}
		enrollment.value = res.data;
		step.value = "scan";
	}

	async function confirm(): Promise<void> {
		const factor = enrollment.value;
		if (busy.value || !factor || !otp.complete) return;
		busy.value = true;
		error.value = null;
		const res = await TwoStepClient.verify(factor.factorId, otp.value);
		busy.value = false;
		if (!res.ok) {
			error.value = res.errors?.code ?? res.message ?? null;
			otp.reset();
			return;
		}
		props.open.value = false;
		props.onAdded(
			props.second
				? "Backup authenticator added."
				: "Two-step verification is on. We'll ask for a code when you sign in.",
		);
	}

	async function copySecret(): Promise<void> {
		const secret = enrollment.value?.secret;
		if (!secret) return;
		try {
			await navigator.clipboard.writeText(secret);
			copied.value = true;
		} catch {
			copied.value = false;
		}
	}

	return (
		<Dialog
			visible={props.open}
			header={props.second ? "Add a backup authenticator" : "Turn on two-step verification"}
			width="var(--overlay-w-md)"
			class="stg-two-step-enroll"
			initialFocusRef={nameRef}
			footer={
				<div class="stg-two-step-enroll__actions">
					<Button
						label="Cancel"
						variant="text"
						severity="secondary"
						onClick={() => (props.open.value = false)}
					/>
					{step.value === "name"
						? <Button label="Continue" loading={busy.value} onClick={start} />
						: (
							<Button
								label={props.second ? "Add authenticator" : "Turn on"}
								loading={busy.value}
								disabled={!otp.complete}
								onClick={confirm}
							/>
						)}
				</div>
			}
		>
			{step.value === "name"
				? (
					<div class="stg-two-step-enroll__body">
						<p class="stg-two-step-enroll__lede">
							{props.second
								? "A second authenticator — a password manager, or an app on another device — means losing your phone won't lock you out."
								: "You'll need an authenticator app, such as Google Authenticator, Microsoft Authenticator or 1Password."}
						</p>
						<FormControl
							label="Name"
							hint="So you can tell your authenticators apart."
							error={error.value ?? undefined}
							status={error.value ? "invalid" : "default"}
						>
							{({ id, describedBy }) => (
								<div ref={nameRef}>
									<InputText
										id={id}
										aria-describedby={describedBy}
										value={name}
										maxLength={TWO_STEP_NAME_MAX}
										fluid
										onKeyDown={(event: TargetedKeyboardEvent<HTMLInputElement>) => {
											if (event.key === "Enter") {
												event.preventDefault();
												void start();
											}
										}}
									/>
								</div>
							)}
						</FormControl>
					</div>
				)
				: (
					<div class="stg-two-step-enroll__body">
						<div class="stg-two-step-enroll__scan">
							{enrollment.value
								? (
									<img
										class="stg-two-step-enroll__qr"
										src={enrollment.value.qrCode}
										alt="QR code to scan with your authenticator app"
										width={176}
										height={176}
									/>
								)
								: null}
							<ol class="stg-two-step-enroll__steps">
								<li>Open your authenticator app and scan this code.</li>
								<li>
									Can't scan it? Enter this key instead:{" "}
									<code class="stg-two-step-enroll__secret">{enrollment.value?.secret}</code>{" "}
									<Button
										class="stg-two-step-enroll__copy"
										size="sm"
										variant="link"
										label={copied.value ? "Copied" : "Copy"}
										onClick={copySecret}
									/>
								</li>
								<li>Enter the 6-digit code the app shows.</li>
							</ol>
						</div>
						<p class="stg-two-step-enroll__meta">
							We show this key once. Keep it somewhere safe only if you want to add the same
							authenticator to another device.
						</p>
						<div
							onKeyDown={(event: TargetedKeyboardEvent<HTMLDivElement>) => {
								if (event.key === "Enter") {
									event.preventDefault();
									void confirm();
								}
							}}
						>
							<OtpField
								otp={otp}
								id="two-step-enroll-code"
								label="Code from the app"
								invalid={!!error.value}
							/>
						</div>
						{error.value
							? <p class="stg-two-step-enroll__error" role="alert">{error.value}</p>
							: null}
					</div>
				)}
		</Dialog>
	);
}
