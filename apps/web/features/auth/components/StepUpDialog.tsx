import type { JSX, TargetedKeyboardEvent } from "preact";
import { useRef } from "preact/hooks";
import { useSignal, useSignalEffect } from "@preact/signals";
import { Dialog } from "@projective/ui/feedback";
import { Button, SelectButton } from "@projective/ui/fields";
import type { TwoStepFactor } from "@projective/types/auth";
import { OtpField } from "./OtpField.tsx";
import { TwoStepRecoveryPanel } from "./TwoStepRecoveryPanel.tsx";
import { useOtpInput } from "../hooks/useOtpInput.ts";
import type { StepUpController } from "../hooks/useStepUp.ts";
import { TwoStepClient } from "../core/two-step-client.ts";
import "../styles/two-step.css";

/** Where a person without an authenticator turns two-step verification on. */
export const TWO_STEP_SETTINGS_HREF = "/settings/account#two-step";

/** Props for {@link StepUpDialog}. */
export interface StepUpDialogProps {
	controller: StepUpController;
	/** The action being confirmed, as a sentence fragment ("remove this authenticator"). */
	action?: string;
	/** The verified authenticators, when the caller already holds them; otherwise they are read on open. */
	factors?: readonly TwoStepFactor[];
}

type View = "loading" | "required" | "code" | "recovery";

/**
 * StepUpDialog — "enter a code from your authenticator" before a sensitive action (Decision #336,
 * ruling I3; #729). It takes a factor (picking one when the person has several), runs GoTrue's
 * challenge and verify through `POST /api/auth/mfa/verify`, and resolves its {@link StepUpController}
 * with `true` once the code verified: the session is then `aal2` and the caller retries the action.
 *
 * Opened for `two_step_required` (the action needs an authenticator and the person has none), or
 * finding no verified authenticator, it says two-step verification must be on first and links to
 * Settings → Account → Two-step verification; it then only ever resolves `false`. "Lost your
 * authenticator?" swaps the code entry for the recovery panel in place (Decision #612 (A)).
 */
export function StepUpDialog(props: StepUpDialogProps): JSX.Element {
	const { controller } = props;
	const otp = useOtpInput(6);
	const view = useSignal<View>("loading");
	const factors = useSignal<TwoStepFactor[]>([]);
	const factorId = useSignal<string>("");
	const busy = useSignal(false);
	const error = useSignal<string | null>(null);
	const codeRef = useRef<HTMLDivElement>(null);

	useSignalEffect(() => {
		if (!controller.open.value) return;
		error.value = null;
		otp.reset();
		if (controller.reason.value === "two_step_required") {
			view.value = "required";
			return;
		}
		if (props.factors) {
			show(props.factors);
			return;
		}
		view.value = "loading";
		void TwoStepClient.state().then((res) => {
			if (!res.ok || !res.data) {
				view.value = "code";
				error.value = res.message ?? "Your authenticators couldn't be loaded.";
				return;
			}
			show(res.data.factors);
		});
	});

	function show(list: readonly TwoStepFactor[]): void {
		const verified = list.filter((f) => f.status === "verified");
		factors.value = verified;
		factorId.value = verified[0]?.id ?? "";
		view.value = verified.length ? "code" : "required";
	}

	async function verify(): Promise<void> {
		if (busy.value || !otp.complete || !factorId.value) return;
		busy.value = true;
		error.value = null;
		const res = await TwoStepClient.verify(factorId.value, otp.value);
		busy.value = false;
		if (!res.ok) {
			error.value = res.errors?.code ?? res.message ?? null;
			otp.reset();
			return;
		}
		controller.settle(true);
	}

	const lede = props.action
		? `To ${props.action}, enter the 6-digit code from your authenticator app.`
		: "Enter the 6-digit code from your authenticator app.";
	const requiredLede = props.action
		? `To ${props.action}, turn on two-step verification first.`
		: "This needs two-step verification, which isn't on for your account yet.";

	return (
		<Dialog
			visible={controller.open}
			header={view.value === "recovery"
				? "Lost your authenticator?"
				: view.value === "required"
				? "Turn on two-step verification"
				: "Confirm it's you"}
			width="var(--overlay-w-sm)"
			class="two-step"
			initialFocusRef={codeRef}
			onVisibleChange={(visible) => {
				if (!visible) controller.settle(false);
			}}
			footer={view.value === "code"
				? (
					<div class="two-step__actions">
						<Button
							label="Cancel"
							variant="text"
							severity="secondary"
							onClick={() => controller.settle(false)}
						/>
						<Button
							label="Verify"
							loading={busy.value}
							disabled={!otp.complete || !factorId.value}
							onClick={verify}
						/>
					</div>
				)
				: undefined}
		>
			{view.value === "loading"
				? <p class="two-step__lede" aria-busy="true">Loading your authenticators…</p>
				: view.value === "required"
				? (
					<div class="two-step__body">
						<p class="two-step__lede">{requiredLede}</p>
						<p class="two-step__meta">
							It asks for a code from an authenticator app on your phone. Add one in Settings, then
							come back and try again.
						</p>
						<div class="two-step__actions">
							<Button
								label="Not now"
								variant="text"
								severity="secondary"
								onClick={() => controller.settle(false)}
							/>
							<a class="two-step__link ui-hit-line" href={TWO_STEP_SETTINGS_HREF}>
								Open two-step settings
							</a>
						</div>
					</div>
				)
				: view.value === "recovery"
				? (
					<TwoStepRecoveryPanel
						onBack={() => (view.value = "code")}
						onDone={() => controller.settle(false)}
					/>
				)
				: (
					<div class="two-step__body">
						<p class="two-step__lede">{lede}</p>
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
							ref={codeRef}
							onKeyDown={(event: TargetedKeyboardEvent<HTMLDivElement>) => {
								if (event.key === "Enter") {
									event.preventDefault();
									void verify();
								}
							}}
						>
							<OtpField
								otp={otp}
								id="two-step-code"
								label="Authenticator code"
								invalid={!!error.value}
							/>
						</div>
						{error.value ? <p class="two-step__error" role="alert">{error.value}</p> : null}
						<button
							type="button"
							class="two-step__lost ui-hit"
							onClick={() => (view.value = "recovery")}
						>
							Lost your authenticator?
						</button>
					</div>
				)}
		</Dialog>
	);
}
