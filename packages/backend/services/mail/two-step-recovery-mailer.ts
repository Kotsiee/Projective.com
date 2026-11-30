import { TWO_STEP_RECOVERY_CODE_MINUTES } from "@projective/types/auth";
import type { EmailDeliveryOutcome } from "@projective/types/org";
import { deliverMail, type MailerDeps, type MailMessage } from "./transport.ts";

/**
 * two-step-recovery-mailer — the code a person who lost their authenticator receives at their
 * sign-in address (Decision #612 (A)). Typing it back proves they hold the inbox; with their
 * password, it opens a reset request an operator then checks. How the mail leaves, and what the
 * caller is told, is `./transport.ts`. In development with no transport the code is printed to the
 * server console, the same as every other development mail.
 */

// #region Message
/** The recovery-code email. */
export function twoStepRecoveryMessage(to: string, code: string, appUrl: string): MailMessage {
	const base = appUrl.replace(/\/+$/, "");
	return {
		to,
		subject: "Your Projective account recovery code",
		text: [
			`Your code is ${code}. It works for ${TWO_STEP_RECOVERY_CODE_MINUTES} minutes.`,
			"",
			"Someone signed in to your Projective account with its password and asked to reset two-step verification because the authenticator was lost. Enter the code to send the request to our team, who check it's you before anything changes.",
			"",
			`If this wasn't you, don't share the code. Change your password and contact us: ${base}/contact`,
		].join("\n"),
	};
}
// #endregion

// #region Send
/** Mail the recovery code, and say how it left. Never throws; never logs the code in production. */
export function sendTwoStepRecoveryCode(
	mail: { to: string; code: string; appUrl: string },
	deps: Partial<MailerDeps> = {},
): Promise<EmailDeliveryOutcome> {
	return deliverMail(
		twoStepRecoveryMessage(mail.to, mail.code, mail.appUrl),
		"two-step recovery code",
		`[dev mail] Two-step recovery code for ${mail.to}: ${mail.code}`,
		deps,
	);
}
// #endregion
