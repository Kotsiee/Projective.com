import type { TwoStepResetMethod, TwoStepResetRequest } from "@projective/types/auth";

/**
 * two-step-resets — the operator console's copy and sample rows (Decision #612 (A)). Pure, so it is
 * the same on the server, in the island and in a test.
 */

// #region Copy
/** What the operator must have done before resetting, by the method the person's account needs. */
export const RESET_METHOD_COPY: Readonly<
	Record<TwoStepResetMethod, { label: string; attest: string }>
> = {
	payout_kyc: {
		label: "Re-verify against their payout account's KYC",
		attest:
			"I checked this person against the identity verified on their payout account (name and date of birth in the payout provider's dashboard), and they match.",
	},
	sign_in_address: {
		label: "Password and sign-in address proven in the request",
		attest:
			"I read the request: it carries their password and a code emailed to their sign-in address, and nothing about the account suggests a takeover.",
	},
};

/** The proofs a request carried, as one line. */
export function proofsLine(proofs: readonly string[]): string {
	const words = proofs.map((p) =>
		p === "password" ? "password" : p === "sign_in_address" ? "code to sign-in address" : p
	);
	return words.length ? words.join(" · ") : "no proofs recorded";
}

/** Who a request is from, as one line. */
export function requesterLine(request: TwoStepResetRequest): string {
	const handle = request.handle ? `@${request.handle}` : "an account with no profile";
	return request.name ? `${request.name} · ${handle}` : handle;
}
// #endregion

// #region Preview
/** Sample requests for the Dev Context Switcher's operator preview. Grants nothing. */
export function previewResetRequests(now: number): TwoStepResetRequest[] {
	const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();
	return [
		{
			userId: "00000000-0000-4000-8000-00000000a001",
			handle: "ada.lane",
			name: "Ada Lane",
			requestedAt: hoursAgo(3),
			proofs: ["password", "sign_in_address"],
			method: "payout_kyc",
		},
		{
			userId: "00000000-0000-4000-8000-00000000a002",
			handle: "ben.okafor",
			name: "Ben Okafor",
			requestedAt: hoursAgo(26),
			proofs: ["password", "sign_in_address"],
			method: "sign_in_address",
		},
	];
}
// #endregion
