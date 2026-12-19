import {
	type ApplicantType,
	type ApplyToProject,
	type SentApplication,
	SentApplicationSchema,
} from "@projective/types/projects";
import { CLIENT_TRUST_CONSENT_SQLSTATE } from "@projective/types/reviews";
import { AGE_RESTRICTED, isAgeRestricted } from "../../core/age-gate.ts";
import { blockRefusal } from "../../core/block-gate.ts";
import { isPayoutNotReady, type PayoutGateError, payoutNotReadyRefusal } from "../../core/payout-gate.ts";
import type { ReadActor } from "../read-actor.ts";
import { proposalLimitRefusal, teamNotActiveRefusal } from "./apply-gate.ts";
import { projectsDb } from "./live-support.ts";
import { refusalFrom, type WriteOutcome, type WriteRefusal } from "./live-writes.ts";

/**
 * live-applications — the hiring handshake's RLS-scoped writes, each one DEFINER RPC that records the
 * request (or its answer) and notifies the other side through `comms.fn_notify` in the same
 * transaction:
 *
 * - **apply** → `projects.apply_to_project` (masks the cover note while the project is protected,
 *   notifies the owner with `application.received`);
 * - **answer an invitation** → `projects.respond_to_project_invitation` (the invitee's own door onto
 *   `fn_apply_invitation_decision`);
 * - **confirm an applicant's seat** → `projects.assign_from_application` (owner-side, conflict-guarded,
 *   notifies the applicant with `application.accepted`);
 * - **decline an applicant** → `projects.reject_application` (owner-side, notifies the applicant with
 *   `application.declined`);
 * - **withdraw a proposal** → `projects.withdraw_application` (applicant-side; the status flip refunds
 *   one weekly proposal unit through `trg_refund_withdrawn_application`);
 * - **list the proposals sent** → `projects.list_my_applications` (the caller's own, and their teams').
 *
 * Each raises its refusals with SQLSTATEs and sentences written for a reader, mapped here to the
 * envelope; anything unexpected throws for the fat service to report as a 502.
 */

/** What `apply_to_project` returns. */
export interface AppliedRow {
	id: string;
	projectId: string;
	projectSlug: string;
	ownerUserId: string;
	stageId: string;
	roleId: string | null;
	applicantType: ApplicantType;
	teamId: string | null;
	status: "pending";
	message: string | null;
}

/**
 * Map a handshake RPC's refusal onto the envelope by its SQLSTATE; anything else goes through the
 * shared `refusalFrom`, which never passes an internal message through.
 */
export function handshakeRefusal(
	error: PayoutGateError & { message: string },
	field: string,
): WriteRefusal {
	const message = error.message.replace(/^ERROR:\s*/i, "").trim();
	// A warned client's project: the freelancer acknowledges its trust score first (Decision #486 (C)).
	if (error.code === CLIENT_TRUST_CONSENT_SQLSTATE) {
		return {
			status: 428,
			message: "Read this client's trust score and acknowledge it first.",
			errors: { [field]: "client_trust_consent" },
		};
	}
	if (error.code === "23505") return { status: 409, message, errors: { [field]: "duplicate" } };
	if (error.code === "23P01") return { status: 409, message, errors: { [field]: "conflict" } };
	if (error.code === "23514" || error.code === "22023") {
		return { status: 422, message, errors: { [field]: "refused" } };
	}
	if (isAgeRestricted(error)) {
		return {
			status: AGE_RESTRICTED.status,
			message: AGE_RESTRICTED.message,
			errors: { [field]: AGE_RESTRICTED.reason },
		};
	}
	if (isPayoutNotReady(error)) {
		const refusal = payoutNotReadyRefusal(error);
		return { ...refusal, errors: { [field]: refusal.details.reason } };
	}
	if (error.code === "42501") return { status: 403, message, errors: { [field]: "not_permitted" } };
	return refusalFrom(error.message, field);
}

/** Apply to a stage (optionally one of its roles) as the caller. */
export async function applyLive(
	actor: ReadActor & { accessToken: string },
	input: ApplyToProject,
): Promise<WriteOutcome<AppliedRow>> {
	const { data, error } = await projectsDb(actor).rpc("apply_to_project", {
		p_project: input.projectId,
		p_stage: input.stageId,
		p_role_id: input.roleId,
		p_message: input.message.trim() || null,
		p_team_id: input.teamId,
		// Already held to the project's questions by the service (Decision #779); none sends nothing.
		p_answers: Object.keys(input.answers ?? {}).length > 0 ? input.answers : null,
	});
	if (error) {
		if (error.code === "P0002") return null;
		// A block between the applicant and the project's owner or client (Decision #749).
		const blocked = blockRefusal(error);
		if (blocked) return { refusal: blocked };
		return {
			refusal: teamNotActiveRefusal(error) ?? proposalLimitRefusal(error) ??
				handshakeRefusal(error, "stageId"),
		};
	}
	return { data: data as AppliedRow };
}

/** Answer one invitation addressed to the caller. */
export async function respondLive(
	actor: ReadActor & { accessToken: string },
	invitationId: string,
	accept: boolean,
): Promise<WriteOutcome<{ id: string; status: "accepted" | "declined" }>> {
	const { data, error } = await projectsDb(actor).rpc("respond_to_project_invitation", {
		p_invitation_id: invitationId,
		p_accept: accept,
	});
	if (error) {
		if (error.code === "P0002") return null;
		return { refusal: handshakeRefusal(error, "invitationIds") };
	}
	const row = data as { id: string; status: "accepted" | "declined" };
	return { data: { id: row.id, status: row.status } };
}

/** Confirm an applicant's seat as the project's owner. */
export async function acceptApplicationLive(
	actor: ReadActor & { accessToken: string },
	applicationId: string,
): Promise<WriteOutcome<{ id: string; status: "accepted" }>> {
	const { data, error } = await projectsDb(actor).rpc("assign_from_application", {
		p_application_id: applicationId,
	});
	if (error) {
		if (error.code === "P0002") return null;
		if (error.code === "23P01" || error.code === "23505") {
			return {
				refusal: {
					status: 409,
					message: error.message.replace(/^ERROR:\s*/i, "").trim(),
					errors: { applicationId: "conflict" },
				},
			};
		}
		return { refusal: handshakeRefusal(error, "applicationId") };
	}
	const row = data as { id: string };
	return { data: { id: row.id, status: "accepted" } };
}

/** Decline an applicant as the project's owner. */
export async function rejectApplicationLive(
	actor: ReadActor & { accessToken: string },
	applicationId: string,
): Promise<WriteOutcome<{ id: string; status: "rejected" }>> {
	const { data, error } = await projectsDb(actor).rpc("reject_application", {
		p_application_id: applicationId,
	});
	if (error) {
		if (error.code === "P0002") return null;
		return { refusal: handshakeRefusal(error, "applicationId") };
	}
	const row = data as { id: string };
	return { data: { id: row.id, status: "rejected" } };
}

/** Withdraw one of the caller's pending applications; the database refunds the weekly unit. */
export async function withdrawApplicationLive(
	actor: ReadActor & { accessToken: string },
	applicationId: string,
): Promise<WriteOutcome<{ id: string; status: "withdrawn"; refunded: number }>> {
	const { data, error } = await projectsDb(actor).rpc("withdraw_application", {
		p_application_id: applicationId,
	});
	if (error) {
		// A malformed id (22P02) names no application, exactly like an unknown one.
		if (error.code === "P0002" || error.code === "22P02") return null;
		return { refusal: handshakeRefusal(error, "applicationId") };
	}
	const row = data as { id: string; refunded?: number };
	return { data: { id: row.id, status: "withdrawn", refunded: row.refunded ?? 1 } };
}

/**
 * The proposals the caller has sent (and those filed for their teams), newest first; `team` narrows to
 * the ones filed for that team. Throws on any failure — a list that silently came back empty would read
 * as "you have sent nothing".
 */
export async function listMyApplicationsLive(
	actor: ReadActor & { accessToken: string },
	project: string | null,
	team: string | null = null,
): Promise<SentApplication[]> {
	// `p_team` is sent only when narrowing, so the unfiltered read names exactly the arguments it
	// always has.
	const { data, error } = await projectsDb(actor).rpc("list_my_applications", {
		p_project: project,
		...(team ? { p_team: team } : {}),
	});
	if (error) {
		throw new Error(
			`projects.list_my_applications failed (${error.code ?? "no code"}): ${error.message}`,
		);
	}
	const rows = Array.isArray(data) ? data : [];
	return rows.flatMap((row) => {
		const parsed = SentApplicationSchema.safeParse(row);
		return parsed.success ? [parsed.data] : [];
	});
}
