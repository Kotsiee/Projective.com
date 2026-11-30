import {
	AUDIT_PACK_POLICY,
	type AuditPackRefusal,
	isAuditPackRefusal,
} from "@projective/types/legal";
import { fail, type ServiceResult } from "../ServiceResult.ts";

/**
 * audit-pack-refusals — the pure half of {@link AuditPackBackendService}'s person-facing and operator
 * doors (LEGAL LG5, Decision #646): turning what `projects.request_audit_pack` and
 * `projects.produce_audit_pack` raise into what the person reads. Each refusal is the exception
 * MESSAGE, one {@link AuditPackRefusal} code; `rate_limited` carries the next allowed moment in DETAIL.
 * `28000` is no signed-in subject.
 */

/** An rpc error as supabase-js hands it back. */
export interface RpcError {
	code?: string | null;
	message: string;
	details?: string | null;
}

const REFUSALS: Readonly<Record<AuditPackRefusal, { status: number; message: string }>> = {
	side_invalid: { status: 400, message: "Choose whether the pack is the client's or a payee's." },
	minor_refused: { status: 403, message: "Audit packs aren't available to accounts under 18." },
	not_party: {
		status: 403,
		message: "You can't request that pack: choose a project you are a client or a payee of.",
	},
	account_closing: {
		status: 409,
		message: "Your account is scheduled for deletion. Cancel that first to request a pack.",
	},
	already_pending: { status: 409, message: "A pack for this project is already being prepared." },
	rate_limited: { status: 429, message: "You can request one pack a day for each project." },
	reauth_required: {
		status: 403,
		message:
			`For your security, sign in again to request a pack. It has to be within ${AUDIT_PACK_POLICY.recentSignInMinutes} minutes of signing in.`,
	},
	not_operator: { status: 403, message: "Only an operator can produce a pack for a dispute." },
	reason_required: { status: 400, message: "Say why the pack is needed for the dispute." },
	dispute_unknown: { status: 404, message: "No dispute on a project has that id." },
};

/** The words for a refusal code, for a page that carries only the code across its redirect; else `null`. */
export function auditPackRefusalMessage(code: string): string | null {
	return isAuditPackRefusal(code) ? REFUSALS[code].message : null;
}

/**
 * The {@link ServiceResult} for an rpc error from the audit pack doors. A refusal keeps its code in
 * `details.refusal`; `rate_limited` adds `details.retryAt`. Anything else is an outage, with the
 * database's reason kept in `details.reason`.
 */
export function auditPackFailure(error: RpcError): ServiceResult<never> {
	if (error.code === "28000") {
		return fail(401, { message: "Your session has expired. Please sign in again." });
	}
	if (isAuditPackRefusal(error.message)) {
		const code = error.message;
		const copy = REFUSALS[code];
		const retryAt = code === "rate_limited" ? error.details?.trim() || null : null;
		return fail(copy.status, {
			message: copy.message,
			details: retryAt ? { refusal: code, retryAt } : { refusal: code },
		});
	}
	return fail(503, {
		message: "We couldn't reach the server. Try again in a moment.",
		details: { reason: error.message, code: error.code ?? null },
	});
}
