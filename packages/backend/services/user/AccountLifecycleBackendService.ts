import {
	type AccountLifecycle,
	AccountLifecycleRowSchema,
	type ChangeHandle,
	type DeletionScope,
	type ErasureSweepReport,
	type HandlePolicy,
	HandlePolicyRowSchema,
	type ScheduleDeletion,
} from "@projective/types/org";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { getUserClient, isAuthBackendLive } from "../../core/supabase.ts";
import { runErasureSweep } from "./erasure-sweep.ts";
import { serverEnv } from "../../core/env.ts";
import { isBearerAuthorised } from "../../core/bearer.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import { invalidateCatalog } from "../explore/live-catalog.ts";
import { touchChrome } from "./chrome-cache.ts";
import { lifecycleFailure, type RpcError } from "./account-lifecycle-refusals.ts";
import { type ErasureReauth, withErasureReauth } from "./erasure-reauth.ts";
import { liveErasureReauthPorts } from "./erasure-reauth-live.ts";

/**
 * AccountLifecycleBackendService — the FAT service behind a person's own account lifecycle in
 * Settings → Account: the @handle change policy, giving up the freelancer profile, deleting the
 * account, and cancelling either inside its window (migration 00001060).
 *
 * Every rule is in SQL. Each call runs a definer bound to the caller's OWN access token
 * ({@link getUserClient}), which resolves the person from `auth.uid()`; nothing here takes a user id
 * from the request. The one exception is {@link sweepDue}, the scheduler's door, which runs as the
 * service role and acts on every due request.
 *
 * Gated on `AUTH_BACKEND_LIVE`: with no database there is nothing truthful to answer, so every method
 * refuses with a 503. A guest is a 401.
 */

// #region Guards
function sessionToken(actor: ReadActor): string | ServiceResult<never> {
	if (!actor.userId) return fail(401, { message: "Sign in to manage your account." });
	if (!isAuthBackendLive()) {
		return fail(503, { message: "Your account can't be changed in this environment." });
	}
	if (!canReadLive(actor)) {
		return fail(401, { message: "Your session has expired. Please sign in again." });
	}
	return actor.accessToken;
}

function unreachable(error: unknown): ServiceResult<never> {
	return fail(503, {
		message: "We couldn't reach the server. Try again in a moment.",
		details: { reason: error instanceof Error ? error.message : String(error) },
	});
}

function malformed(what: string): ServiceResult<never> {
	return fail(502, { message: `The server answered with an unreadable ${what}.` });
}
// #endregion

/** What a handle change answers: the new standing under the policy and the handle given up. */
export interface HandleChanged {
	policy: HandlePolicy;
	previous: string;
}

export class AccountLifecycleBackendService {
	// #region Handle
	/** Where the caller stands under the handle change policy. */
	static async handlePolicy(actor: ReadActor): Promise<ServiceResult<{ policy: HandlePolicy }>> {
		const token = sessionToken(actor);
		if (typeof token !== "string") return token;
		try {
			const res = await getUserClient(token).schema("org").rpc("get_handle_policy");
			if (res.error) return lifecycleFailure(res.error as RpcError);
			const parsed = HandlePolicyRowSchema.safeParse(res.data);
			return parsed.success ? ok({ policy: parsed.data }) : malformed("handle policy");
		} catch (error) {
			return unreachable(error);
		}
	}

	/**
	 * Change the caller's @handle. The session must be renewed afterwards — the access token carries
	 * the handle — which the client does once this answers.
	 */
	static async changeHandle(
		actor: ReadActor,
		input: ChangeHandle,
	): Promise<ServiceResult<HandleChanged>> {
		const token = sessionToken(actor);
		if (typeof token !== "string") return token;
		try {
			const res = await getUserClient(token).schema("org").rpc("change_username", {
				p_handle: input.handle,
			});
			if (res.error) return lifecycleFailure(res.error as RpcError);
			invalidateCatalog();
			await touchChrome(actor.userId);
			const parsed = HandlePolicyRowSchema.safeParse(res.data);
			const previous = (res.data as { previous?: unknown } | null)?.previous;
			if (!parsed.success || typeof previous !== "string") return malformed("handle change");
			return ok({ policy: parsed.data, previous }, {
				message: `Your handle is now @${parsed.data.handle}.`,
			});
		} catch (error) {
			return unreachable(error);
		}
	}
	// #endregion

	// #region Lifecycle
	/** The freelancer persona, anything scheduled, and what blocks scheduling. */
	static async lifecycle(
		actor: ReadActor,
	): Promise<ServiceResult<{ lifecycle: AccountLifecycle }>> {
		const token = sessionToken(actor);
		if (typeof token !== "string") return token;
		try {
			const res = await getUserClient(token).schema("org").rpc("get_account_lifecycle");
			if (res.error) return lifecycleFailure(res.error as RpcError);
			const parsed = AccountLifecycleRowSchema.safeParse(res.data);
			return parsed.success ? ok({ lifecycle: parsed.data }) : malformed("account state");
		} catch (error) {
			return unreachable(error);
		}
	}

	/**
	 * Schedule a removal: the freelancer profile (the persona drops at once; a switch to client waits
	 * the `erasure_freelancer_profile_days` dial, an `explicit` erasure the `erasure_account_days` one,
	 * never more than 30 days) or the whole account (hidden at once, erased after `erasure_account_days`).
	 * The windows are the definers'; this only passes the flag. Answers the lifecycle afterwards.
	 *
	 * `reauth` is an erasure's confirmation from a person without an authenticator, with the subject
	 * of their VERIFIED token (Decision #743): the definer then runs under the session that proof signs
	 * in ({@link withErasureReauth}), whose fresh sign-in `security.fn_assert_erasure_reauth` asks for.
	 * Without one the definer runs under the caller's own session and decides from it.
	 */
	static async schedule(
		actor: ReadActor,
		input: ScheduleDeletion,
		reauth: ErasureReauth | null = null,
	): Promise<ServiceResult<{ lifecycle: AccountLifecycle }>> {
		const token = sessionToken(actor);
		if (typeof token !== "string") return token;
		const explicit = input.explicit === true;
		const door = async (asToken: string): Promise<ServiceResult<null>> => {
			const client = getUserClient(asToken).schema("org");
			const res = input.scope === "account"
				? await client.rpc("schedule_account_deletion", { p_confirmation: input.confirmation })
				: await client.rpc("schedule_freelancer_removal", {
					p_confirmation: input.confirmation,
					p_explicit: explicit,
				});
			return res.error ? lifecycleFailure(res.error as RpcError) : ok(null);
		};
		try {
			const scheduled = reauth
				? await withErasureReauth(liveErasureReauthPorts(reauth.subject), reauth, door)
				: await door(token);
			if (!scheduled.ok) return scheduled as ServiceResult<never>;
			invalidateCatalog();
			const after = await AccountLifecycleBackendService.lifecycle(actor);
			if (!after.ok || !after.data) return after;
			return ok(after.data, {
				message: input.scope === "account"
					? "Your account is scheduled for deletion."
					: explicit
					? "Your freelancer data is scheduled for erasure."
					: "Your freelancer profile is scheduled for deletion.",
			});
		} catch (error) {
			return unreachable(error);
		}
	}

	/** Cancel the caller's open request of one scope, restoring what scheduling paused. */
	static async cancel(
		actor: ReadActor,
		scope: DeletionScope,
	): Promise<ServiceResult<{ lifecycle: AccountLifecycle }>> {
		const token = sessionToken(actor);
		if (typeof token !== "string") return token;
		try {
			const res = await getUserClient(token).schema("org").rpc("cancel_deletion_request", {
				p_scope: scope,
			});
			if (res.error) return lifecycleFailure(res.error as RpcError);
			invalidateCatalog();
			const parsed = AccountLifecycleRowSchema.safeParse(res.data);
			if (!parsed.success) return malformed("account state");
			return ok({ lifecycle: parsed.data }, {
				message: scope === "account"
					? "Your account will not be deleted."
					: "Your freelancer profile is back.",
			});
		} catch (error) {
			return unreachable(error);
		}
	}
	// #endregion

	// #region Scheduler
	/** Whether a request carries the scheduler's bearer token (`ACCOUNT_CRON_SECRET`). */
	static isCronAuthorised(authorization: string | null): boolean {
		return isBearerAuthorised(authorization, serverEnv().accountCronSecret);
	}

	/**
	 * Run every erasure that has come due (`security.purge_due_account_deletions`), then delete the
	 * stored bytes of the files those erasures let go, confirm each one and take the name out of its
	 * path ({@link runErasureSweep}; ERA1, Decision #616; PRD-C39), then revoke at their providers the
	 * grants of the connections those erasures deleted (PRD-C38, Decision #741), then copy the
	 * erasure tombstones off the database (ERA4, Decision #631). The scheduler's door — never reachable
	 * from a person's session. Answers how many requests completed, how many erased files' bytes were
	 * confirmed gone or handed back for the next run, how many grants were revoked, closed or left for
	 * the next run, and how many tombstones the external bucket confirmed or still waits for; a request
	 * whose blockers came back is deferred by the definer, not forced.
	 */
	static async sweepDue(limit = 100): Promise<ServiceResult<ErasureSweepReport>> {
		if (!isAuthBackendLive()) {
			return fail(503, { message: "The erasure sweep can't run in this environment." });
		}
		try {
			return await runErasureSweep(limit);
		} catch (error) {
			return unreachable(error);
		}
	}
	// #endregion
}
