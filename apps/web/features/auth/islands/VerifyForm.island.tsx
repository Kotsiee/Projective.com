import { useSignal, useSignalEffect } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { Button, ButtonContentTransition } from "@projective/ui/fields";
import { AuthHeading } from "../components/AuthShell.tsx";
import { OtpField } from "../components/OtpField.tsx";
import { EmailConfirmedPanel } from "../components/EmailConfirmedPanel.tsx";
import { CaptchaField } from "../components/CaptchaField.tsx";
import { CheckIcon, WarnIcon } from "../components/icons.tsx";
import { useCaptcha } from "../hooks/useCaptcha.ts";
import { useOtpInput } from "../hooks/useOtpInput.ts";
import { useVerifyPollSimulation } from "../hooks/useVerifyPollSimulation.ts";
import { AuthService } from "../core/AuthService.ts";
import { safeRedirect } from "../core/redirect.ts";
import { resendDeadline } from "../core/resend-cooldown.ts";
import { simulatedPollResult, verifyPollOutcome } from "../core/verify-poll.ts";
import { readStored, removeStored, SessionKeys, writeStored } from "@web/utils/storage-keys.ts";

/** How often the verification-status listener polls while the user waits (ms). */
const POLL_INTERVAL_MS = 4000;

/**
 * VerifyForm — email confirmation with two parallel paths that share one screen:
 *
 *  1. **Passive confirmation poll.** On mount the island polls `/api/auth/verification-status`,
 *     which answers only for the account this browser's HttpOnly pending-verification cookie names
 *     (Decision #185). Once confirmed: if the link was opened in this browser (a session exists) the
 *     page continues in; if it was opened elsewhere, it shows "Email confirmed — sign in".
 *  2. **Manual OTP entry.** The beautifully segmented 6-digit boxes auto-submit once complete for
 *     users who'd rather type the code than open the link.
 *
 * The pending email + resend cooldown persist to `sessionStorage` (see {@link SessionKeys}) so a hard
 * refresh doesn't lose the countdown or the address being confirmed. A fresh signup arrives with the
 * cooldown already armed by the join form, because its code was sent on submit; `sendFailed` marks the
 * one arrival where it was not, and opens with Resend available. Resend carries the Turnstile token
 * GoTrue's resend endpoint requires (Decision #447); a refused check keeps Resend available.
 */
export default function VerifyForm(
	{ redirectTo, email, sendFailed = false, captchaSiteKey = null }: {
		redirectTo: string;
		email?: string;
		sendFailed?: boolean;
		captchaSiteKey?: string | null;
	},
) {
	const captcha = useCaptcha();
	const otp = useOtpInput(6);
	const submitting = useSignal(false);
	const resending = useSignal(false);
	const error = useSignal<string | null>(null);
	const unsent = useSignal(sendFailed);
	const cooldown = useSignal(0);
	const lastTried = useSignal("");
	/** Flipped by either path on success — freezes polling and shows the "you're in" transition. */
	const verified = useSignal(false);
	const confirmedElsewhere = useSignal(false);
	const simulation = useVerifyPollSimulation();

	/** Kick off (or resume) the resend countdown to a given epoch-ms deadline, persisting it. */
	function startCooldown(deadline: number) {
		writeStored("session", SessionKeys.VERIFY_RESEND_DEADLINE, String(deadline));
		const tick = () => {
			const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
			cooldown.value = remaining;
			if (remaining <= 0) {
				clearInterval(id);
				removeStored("session", SessionKeys.VERIFY_RESEND_DEADLINE);
			}
		};
		const id = setInterval(tick, 1000);
		tick();
	}

	function forgetPending() {
		removeStored("session", SessionKeys.PENDING_VERIFICATION_EMAIL);
		removeStored("session", SessionKeys.VERIFY_RESEND_DEADLINE);
	}

	function succeed(dest: string) {
		verified.value = true;
		forgetPending();
		// Brief, felt success beat before the redirect so the state change is legible.
		setTimeout(() => (globalThis.location.href = dest), 900);
	}

	async function verify(code: string) {
		submitting.value = true;
		error.value = null;
		const result = await AuthService.verify({ code, email, redirectTo });
		submitting.value = false;
		if (result.ok) {
			succeed(safeRedirect(result.redirectTo, redirectTo));
			return;
		}
		error.value = result.message ?? "That code didn't match. Check the digits and try again.";
		otp.reset();
		lastTried.value = "";
	}

	// Auto-submit once six digits are present (reads the digits signal ⇒ reactive).
	useSignalEffect(() => {
		const code = otp.digits.value.join("");
		if (
			code.length === 6 && /^\d{6}$/.test(code) && !submitting.value && !verified.value &&
			code !== lastTried.value
		) {
			lastTried.value = code;
			void verify(code);
		}
	});

	// #region Mount: restore persisted state + start the verification-status listener
	useEffect(() => {
		if (email) writeStored("session", SessionKeys.PENDING_VERIFICATION_EMAIL, email);

		// Resume a still-running resend cooldown after a refresh.
		const rawDeadline = readStored("session", SessionKeys.VERIFY_RESEND_DEADLINE);
		if (rawDeadline) {
			const deadline = Number(rawDeadline);
			if (Number.isFinite(deadline) && deadline > Date.now()) startCooldown(deadline);
		}

		let stopped = false;
		const id = setInterval(async () => {
			if (stopped || verified.value || confirmedElsewhere.value || submitting.value) return;
			const result = simulatedPollResult(simulation.value, redirectTo) ??
				await AuthService.verificationStatus({ redirectTo });
			const outcome = verifyPollOutcome(result);
			if (stopped || verified.value || outcome === "pending") return;
			stopped = true;
			clearInterval(id);
			if (outcome === "continue") {
				succeed(safeRedirect(result.redirectTo, redirectTo));
			} else {
				forgetPending();
				confirmedElsewhere.value = true;
			}
		}, POLL_INTERVAL_MS);

		return () => {
			stopped = true;
			clearInterval(id);
		};
	}, []);
	// #endregion

	async function resend() {
		if (cooldown.value > 0 || resending.value) return;
		resending.value = true;
		error.value = null;
		const captchaToken = await captcha.take();
		const result = await AuthService.resend({ email, captchaToken });
		captcha.reset();
		resending.value = false;
		if (!result.ok) {
			error.value = result.message ?? "We couldn't send a new code. Please try again.";
			return;
		}
		unsent.value = false;
		startCooldown(resendDeadline(Date.now()));
	}

	if (confirmedElsewhere.value) {
		return <EmailConfirmedPanel redirectTo={redirectTo} email={email} />;
	}

	if (verified.value) {
		return (
			<div class="auth-verified" role="status" aria-live="polite">
				<span class="auth-verified__badge">{CheckIcon()}</span>
				<h1 class="auth-heading__title">You're verified</h1>
				<p class="auth-heading__subtitle">Signing you in — just a moment…</p>
			</div>
		);
	}

	return (
		<>
			<AuthHeading
				title="Check your email"
				subtitle={unsent.value
					? (
						<>
							Your account is ready — we just need to confirm{" "}
							{email ? <strong>{email}</strong> : "your email"}. Send yourself a code below, then
							enter it here.
						</>
					)
					: email
					? (
						<>
							We sent a 6-digit code to{" "}
							<strong>{email}</strong>. Enter it below, or open the link in the email and press
							Confirm — this page will let you in automatically.
						</>
					)
					: "Enter the 6-digit code we emailed you, or open the link in the email and press Confirm."}
			/>

			{unsent.value
				? (
					<div class="auth-banner auth-banner--error" role="alert">
						<span class="auth-banner__icon">{WarnIcon()}</span>
						<span>We couldn't send your code just now. Use Resend code below to try again.</span>
					</div>
				)
				: null}

			{error.value
				? (
					<div class="auth-banner auth-banner--error" role="alert">
						<span class="auth-banner__icon">{WarnIcon()}</span>
						<span>{error.value}</span>
					</div>
				)
				: null}

			<form onSubmit={(e) => e.preventDefault()} noValidate>
				<OtpField otp={otp} label="Verification code" invalid={!!error.value} />

				<Button
					type="button"
					label={submitting.value ? "Verifying…" : "Verify"}
					fluid
					loading={submitting.value}
					disabled={!otp.complete}
					onClick={() => otp.complete && verify(otp.value)}
				/>
			</form>

			<p class="auth-resend">
				Didn't get it?{" "}
				<button
					type="button"
					class="auth-resend__btn"
					disabled={cooldown.value > 0 || resending.value}
					onClick={() => void resend()}
				>
					<ButtonContentTransition>
						{cooldown.value > 0
							? `Resend in ${cooldown.value}s`
							: resending.value
							? "Sending…"
							: "Resend code"}
					</ButtonContentTransition>
				</button>
			</p>
			<CaptchaField controller={captcha} siteKey={captchaSiteKey} action="resend" />

			<p class="auth-alt">
				Wrong address? <a class="auth-link ui-hit-line" href="/join">Start over</a>
			</p>
		</>
	);
}
