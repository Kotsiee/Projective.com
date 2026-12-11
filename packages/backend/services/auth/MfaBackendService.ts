import {
	type AssuranceLevel,
	type TwoStepEnrollInput,
	type TwoStepEnrollment,
	type TwoStepFactor,
	type TwoStepRecoveryStart,
	type TwoStepResetInput,
	type TwoStepResetRequest,
	TwoStepResetRequestSchema,
	type TwoStepState,
	type TwoStepVerifyInput,
} from "@projective/types/auth";
import { MFA_RESET_HOLD_HOURS } from "@projective/types/auth";
import type { EmailDeliveryOutcome } from "@projective/types/org";
import { serverEnv } from "../../core/env.ts";
import {
	getAnonClient,
	getServiceClient,
	getUserClient,
	isAuthBackendLive,
} from "../../core/supabase.ts";
import type { ReadActor } from "../read-actor.ts";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { sendTwoStepRecoveryCode } from "../mail/two-step-recovery-mailer.ts";
import { passwordCheckOf } from "../user/sign-in-change.ts";
import {
	enrollTwoStepFactor,
	listTwoStepFactors,
	TWO_STEP_COPY,
	unenrollTwoStepFactor,
	verifyTwoStepCode,
} from "./mfa.ts";
import { liveTwoStepPorts } from "./mfa-live.ts";
import {
	checkRecoveryCode,
	confirmRecovery,
	newRecoveryCode,
	recoveryKey,
	type RecoveryPorts,
	sealRecoveryCode,
	startRecovery,
} from "./mfa-recovery.ts";

/**
 * MfaBackendService — two-step verification (Decision #336, ruling I3 (a); Decision #612).
 *
 * - **The person's own factors** (list, add, confirm, remove; the code at sign-in and at a
 *   step-up) go to GoTrue's factor API under the person's OWN access token (`mfa-live.ts`), so
 *   GoTrue decides what the session may do. Confirming a code returns the `aal2` session GoTrue
 *   minted; the route re-issues the cookies from it on the same response.
 * - **Recovery** (Decision #612 (A)): the password and a code mailed to the sign-in address open a
 *   reset request (`mfa-recovery.ts`). The request is recorded by a service-role-only door, after
 *   the app has checked both proofs, the `org.issue_email_token` precedent.
 * - **The operator reset** runs under the operator's own token (`security.record_mfa_reset` checks
 *   `security.is_admin()`, the open request and the re-verification method), and only then removes
 *   the factors with GoTrue's admin API — the one service-role call, made for a reset the database
 *   has already recorded, so a failure leaves the hold-starting record rather than a silent reset.
 *   That record holds the person's withdrawals for `mfa_reset_hold_hours` (Decision #612 (B)).
 *
 * With the auth backend not live there is no GoTrue to hold a factor: every method answers `503`
 * and says so, rather than pretending.
 */

// #region Helpers
/** The `503` every method answers when the auth backend is the stub. */
function stubbed(): ServiceResult<never> {
	return fail(503, { message: TWO_STEP_COPY.stub });
}

/** The signed-in person's token, or the `401` that ends the request. */
function tokenOf(actor: ReadActor): string | ServiceResult<never> {
	if (!isAuthBackendLive()) return stubbed();
	return actor.userId && actor.accessToken
		? actor.accessToken
		: fail(401, { message: TWO_STEP_COPY.session });
}

function unreachable(): ServiceResult<never> {
	return fail(503, { message: TWO_STEP_COPY.unavailable });
}

/** One row of `security.list_mfa_reset_requests()`. */
interface ResetRequestRow {
	user_id?: unknown;
	handle?: unknown;
	display_name?: unknown;
	requested_at?: unknown;
	proofs?: unknown;
	method?: unknown;
}

/** Map the operator list, dropping a row the schema refuses rather than failing the page. */
export function toResetRequests(rows: readonly ResetRequestRow[] | null): TwoStepResetRequest[] {
	return (rows ?? []).flatMap((row) => {
		const parsed = TwoStepResetRequestSchema.safeParse({
			userId: row.user_id,
			handle: typeof row.handle === "string" ? row.handle : null,
			name: typeof row.display_name === "string" ? row.display_name : null,
			requestedAt: row.requested_at,
			proofs: Array.isArray(row.proofs) ? row.proofs : [],
			method: row.method,
		});
		return parsed.success ? [parsed.data] : [];
	});
}

/** A refusal of the operator doors, as the console says it. */
export function resetRefusal(error: { code?: string; message?: string }): ServiceResult<never> {
	if (error.code === "42501" || error.message === "not_operator") {
		return fail(403, { message: "Only a platform operator can reset two-step verification." });
	}
	if (error.message === "no_open_request") {
		return fail(409, { message: "This person has no open reset request." });
	}
	if (error.message === "method_mismatch") {
		return fail(422, {
			message:
				"Re-verify this person by the method shown: their payout account's KYC when they have a verified one, otherwise the proofs their request carries.",
		});
	}
	return unreachable();
}
// #endregion

// #region Service
/** Two-step verification for the signed-in person, and the operator reset. */
export class MfaBackendService {
	/** The person's authenticators, and the calling session's level (`aal`, from the token). */
	static async state(
		actor: ReadActor,
		aal: AssuranceLevel | null,
	): Promise<ServiceResult<TwoStepState>> {
		const token = tokenOf(actor);
		if (typeof token !== "string") return token;
		try {
			const listed = await listTwoStepFactors(liveTwoStepPorts(token));
			if (!listed.ok) return listed as ServiceResult<never>;
			return ok({ factors: listed.data!.factors, aal });
		} catch {
			return unreachable();
		}
	}

	/** Start adding an authenticator: the QR code and the secret, shown once. */
	static async enroll(
		actor: ReadActor,
		input: TwoStepEnrollInput,
	): Promise<ServiceResult<TwoStepEnrollment>> {
		const token = tokenOf(actor);
		if (typeof token !== "string") return token;
		try {
			return await enrollTwoStepFactor(liveTwoStepPorts(token), input.name);
		} catch {
			return unreachable();
		}
	}

	/**
	 * Verify a code: confirms an authenticator being added (two-step verification is then on), steps
	 * the session up, or answers the sign-in code step. The result's `session` is the `aal2` session.
	 */
	static async verify(
		actor: ReadActor,
		input: TwoStepVerifyInput,
		message?: string,
	): Promise<ServiceResult<{ verified: true }>> {
		const token = tokenOf(actor);
		if (typeof token !== "string") return token;
		try {
			return await verifyTwoStepCode(liveTwoStepPorts(token), input.factorId, input.code, message);
		} catch {
			return unreachable();
		}
	}

	/** Remove one authenticator; `401 { stepUp }` when the session is not `aal2` yet. */
	static async unenroll(
		actor: ReadActor,
		factorId: string,
	): Promise<ServiceResult<{ factors: TwoStepFactor[] }>> {
		const token = tokenOf(actor);
		if (typeof token !== "string") return token;
		try {
			return await unenrollTwoStepFactor(liveTwoStepPorts(token), factorId);
		} catch {
			return unreachable();
		}
	}

	/**
	 * Recovery step 1: the password, then a code to the sign-in address. Answers the result and the
	 * sealed proof the route keeps in an HttpOnly cookie (never in the body).
	 */
	static async startRecovery(
		actor: ReadActor,
		input: TwoStepRecoveryStart,
		nowSeconds: number = Math.floor(Date.now() / 1000),
	): Promise<{ result: ServiceResult<{ delivery: EmailDeliveryOutcome }>; sealed?: string }> {
		const token = tokenOf(actor);
		if (typeof token !== "string") return { result: token };
		try {
			const code = newRecoveryCode();
			const result = await startRecovery(liveRecoveryPorts(actor.userId, token), input, code);
			if (!result.ok) return { result };
			const key = await recoveryKey(serverEnv().supabaseServiceRoleKey ?? "");
			return { result, sealed: await sealRecoveryCode(key, actor.userId, code, nowSeconds) };
		} catch {
			return { result: unreachable() };
		}
	}

	/** Recovery step 2: the emailed code; success records the reset request for an operator. */
	static async confirmRecovery(
		actor: ReadActor,
		code: string,
		sealed: string | undefined,
		nowSeconds: number = Math.floor(Date.now() / 1000),
	): Promise<ServiceResult<{ requested: true }>> {
		const token = tokenOf(actor);
		if (typeof token !== "string") return token;
		try {
			const key = await recoveryKey(serverEnv().supabaseServiceRoleKey ?? "");
			const check = await checkRecoveryCode(key, sealed, actor.userId, code, nowSeconds);
			return await confirmRecovery(liveRecoveryPorts(actor.userId, token), check);
		} catch {
			return unreachable();
		}
	}

	/** The operator console: every open reset request. */
	static async listResetRequests(
		actor: ReadActor,
	): Promise<ServiceResult<{ requests: TwoStepResetRequest[] }>> {
		const token = tokenOf(actor);
		if (typeof token !== "string") return token;
		try {
			const { data, error } = await getUserClient(token).schema("security").rpc(
				"list_mfa_reset_requests",
			);
			if (error) return resetRefusal(error);
			return ok({ requests: toResetRequests(data as ResetRequestRow[] | null) });
		} catch {
			return unreachable();
		}
	}

	/**
	 * The operator reset: record it under the operator's own token (the door checks the operator,
	 * the open request and the method, writes `user.mfa_reset` and the person's notice), then remove
	 * every factor with GoTrue's admin API. A retry after a partial failure records nothing twice.
	 */
	static async reset(
		actor: ReadActor,
		userId: string,
		input: TwoStepResetInput,
	): Promise<ServiceResult<{ removed: number }>> {
		const token = tokenOf(actor);
		if (typeof token !== "string") return token;
		try {
			const { error } = await getUserClient(token).schema("security").rpc("record_mfa_reset", {
				p_user: userId,
				p_method: input.method,
			});
			if (error) return resetRefusal(error);

			const admin = getServiceClient().auth.admin.mfa;
			const listed = await admin.listFactors({ userId });
			if (listed.error) return unreachable();
			let removed = 0;
			for (const factor of listed.data?.factors ?? []) {
				const deleted = await admin.deleteFactor({ id: factor.id, userId });
				if (deleted.error) return unreachable();
				removed += 1;
			}
			return ok({ removed }, {
				message:
					`Two-step verification is off for this person, and they've been told. Their withdrawals wait ${MFA_RESET_HOLD_HOURS} hours.`,
			});
		} catch {
			return unreachable();
		}
	}
}
// #endregion

// #region Live recovery ports
/**
 * The live {@link RecoveryPorts} for one signed-in person. The account read and the password check
 * are GoTrue's (the password grant's own session is revoked again, the sign-in change precedent);
 * the request is recorded by the service-role-only `security.record_mfa_reset_request`, whose
 * `p_user` is the verified session's subject, never request input.
 */
function liveRecoveryPorts(userId: string, accessToken: string): RecoveryPorts {
	return {
		async account() {
			const { data, error } = await getAnonClient().auth.getUser(accessToken);
			if (error || !data.user?.email) return null;
			const twoStep = (data.user.factors ?? []).some((f) => f.status === "verified");
			return { email: data.user.email, twoStep };
		},

		async checkPassword(email, password, captchaToken) {
			const { data, error } = await getAnonClient().auth.signInWithPassword({
				email,
				password,
				options: { captchaToken },
			});
			if (data.session) {
				await getServiceClient().auth.admin.signOut(data.session.access_token, "local");
			}
			if (error) return passwordCheckOf(error);
			return data.user?.id === userId ? "ok" : "incorrect";
		},

		sendCode(to, code) {
			return sendTwoStepRecoveryCode({ to, code, appUrl: serverEnv().appUrl });
		},

		async recordRequest(proofs) {
			const { error } = await getServiceClient().schema("security").rpc(
				"record_mfa_reset_request",
				{ p_user: userId, p_proofs: [...proofs] },
			);
			if (error) console.error(`[MfaBackendService] reset request not recorded: ${error.code}`);
			return !error;
		},
	};
}
// #endregion
