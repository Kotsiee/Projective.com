import {
	type AllowanceBlockReason,
	allowanceNotice,
	allowanceNoticeText,
	allowanceRetryAt,
	limitsFromDetail,
	type ProposalAllowanceStatus,
	ProposalLimitDetailSchema,
	type ProposalLimits,
	TEAM_NOT_ACTIVE_NOTICE,
} from "@projective/types/finance";
import { fail, type FailureDetails, type ServiceResult } from "../ServiceResult.ts";
import type { WriteRefusal } from "./live-writes.ts";

/**
 * apply-gate — the pure halves of the application pre-flight: the `422` a refusing allowance status
 * answers with, and the same envelope for the database's own refusals (`team_not_active`, and a limit
 * reached between the read and the write), so a request that slips past the pre-flight is told in the
 * same words and the same shape.
 *
 * The envelope is `errors.allowance` + `details.blockReason`, the machine reason the apply modal reads,
 * with `details.retryAt` (when an application can be sent again) and the figures behind it. Eligibility
 * reasons (`missing_permission`, `team_not_active`, `team_too_small`) always refuse; the meters refuse
 * while `proposal_allowance_enforced` is on, as it is since Decision #772 (#58, #154, #228 (E)).
 */

/** What a refusal tells the caller besides its sentence: the reason, when to try again, and the figures. */
function refusalDetails(limits: ProposalLimits): FailureDetails {
	return {
		blockReason: limits.blockReason ?? null,
		retryAt: allowanceRetryAt(limits),
		weeklyRemaining: Math.max(limits.weeklyGranted - limits.weeklyConsumed, 0),
		weeklyGranted: limits.weeklyGranted,
		weeklyResetsAt: limits.weeklyResetsAt,
		bufferUnits: limits.bufferUnits,
		bufferCap: limits.bufferCap,
		bufferDrip: limits.bufferDrip,
		bufferWindowHours: limits.bufferWindowHours,
		nextBufferRefillAt: limits.nextBufferRefillAt,
	};
}

// #region Pre-flight
/** The `422` a refusing status answers with, or `null` when the application may proceed. */
export function allowanceRefusal<T>(status: ProposalAllowanceStatus): ServiceResult<T> | null {
	if (status.canApply || !status.blockReason) return null;
	const notice = allowanceNotice(status);
	return fail<T>(422, {
		message: notice
			? allowanceNoticeText(notice, Date.parse(status.serverNow))
			: "You can't apply right now.",
		errors: { allowance: status.blockReason },
		details: refusalDetails(status),
	});
}
// #endregion

// #region Database backstop
/** The message prefix `projects.fn_assert_team_can_apply` raises for an unpublished team. */
export const TEAM_NOT_ACTIVE_PREFIX = "team_not_active:";

const TEAM_NOT_ACTIVE: AllowanceBlockReason = "team_not_active";

/**
 * The pre-flight's envelope for the door's `team_not_active` refusal (`23514`), or `null` for any other
 * error. Its sentence is the notice's, not the raw `team_not_active: …` message.
 */
export function teamNotActiveRefusal(
	error: { code?: string; message: string },
): WriteRefusal | null {
	if (error.code !== "23514" || !error.message.startsWith(TEAM_NOT_ACTIVE_PREFIX)) return null;
	return {
		status: 422,
		message: TEAM_NOT_ACTIVE_NOTICE,
		errors: { allowance: TEAM_NOT_ACTIVE },
		details: { blockReason: TEAM_NOT_ACTIVE },
	};
}

/**
 * The pre-flight's envelope for the metering trigger's refusal (`finance.fn_refuse_proposal`, `23514` with
 * its figures as JSON in `DETAIL`), or `null` for any other error.
 */
export function proposalLimitRefusal(
	error: { code?: string; message: string; details?: string | null },
): WriteRefusal | null {
	if (error.code !== "23514" || !/^(weekly|buffer)_exhausted:/.test(error.message)) return null;
	let raw: unknown;
	try {
		raw = JSON.parse(error.details ?? "");
	} catch {
		return null;
	}
	const detail = ProposalLimitDetailSchema.safeParse(raw);
	if (!detail.success) return null;
	const limits = limitsFromDetail(detail.data);
	const notice = allowanceNotice(limits);
	if (!notice) return null;
	return {
		status: 422,
		message: allowanceNoticeText(notice, Date.parse(detail.data.server_now)),
		errors: { allowance: notice.reason },
		details: refusalDetails(limits),
	};
}
// #endregion
