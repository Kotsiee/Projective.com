import { getProjects, postProjects } from "./api.ts";
import type {
	CopyDeliverablesResult,
	FairExitContested,
	FairExitPreview,
	FairExitState,
	FairExitTier,
	PaidRevisionRaised,
	ProjectCancelled,
	ProjectCancelPreview,
	ProjectCompleted,
	ProjectCompletePreview,
	ProjectReopened,
	StageApproved,
	StageExited,
	SubmissionReviewDecision,
	SubmissionReviewed,
	SubmissionUnit,
	TicketExited,
	TicketFairExitPreview,
} from "../types/projects-types.ts";
import type { ProjectsResult } from "../types/results.ts";
import type {
	FundingCharge,
	FundPaidRevision,
	PaidRevisionFunding,
} from "@projective/types/finance";
import type { StageOpened } from "@projective/types/projects";

/** The body of a direct paid revision payment; the address supplies the rest. */
export type PaidRevisionFundingRequest = Omit<FundPaidRevision, "projectId" | "stageId" | "submissionId">;

/**
 * SettlementService — the dumb client service for the client decisions that move deliverables and
 * money: a submission verdict, a stage approval, a Fair Exit cancellation (of a stage or of one
 * ticket) and its contest, and an engagement's cancellation (a brief or a bought service). It builds the `/api/projects/:id/…` address and posts through {@link postProjects},
 * so an expired token is refreshed and retried by `apiFetch`, and every failure — a 403 from the
 * database's review-authority check included — comes back as a soft `{ ok: false, message }` the
 * island renders. It never throws and never decides anything.
 */

/** The `/api/projects/:id/stages/:stageId` base, with each segment encoded. */
function stageBase(projectId: string, stageId: string): string {
	return `/api/projects/${encodeURIComponent(projectId)}/stages/${encodeURIComponent(stageId)}`;
}

/** The `/api/projects/:id/tickets/:ticketId` base (`prj-…`, `tkt-…`), with each segment encoded. */
function ticketBase(projectId: string, ticketId: string): string {
	return `/api/projects/${encodeURIComponent(projectId)}/tickets/${encodeURIComponent(ticketId)}`;
}

/**
 * The submission id a unit carries — `SubmissionUnit.id`, the row id the review doors take in their
 * bodies. Never read off the path: a unit's address ends in its per-stage number (Decision #338,
 * ruling P7), not its id.
 */
export function submissionIdOf(unit: Pick<SubmissionUnit, "id">): string | null {
	return unit.id || null;
}

export const SettlementService = {
	/** Accept a submission, or send it back with notes. */
	reviewSubmission(
		projectId: string,
		stageId: string,
		submissionId: string,
		decision: SubmissionReviewDecision,
		notes: string,
	): Promise<ProjectsResult<SubmissionReviewed>> {
		return postProjects<SubmissionReviewed>(
			`${stageBase(projectId, stageId)}/submissions/${encodeURIComponent(submissionId)}/review`,
			{ decision, notes },
		);
	},

	/** Raise a paid revision round (Decision #167); the answer names what Buy Now pays for. */
	requestPaidRevision(
		projectId: string,
		stageId: string,
		submissionId: string,
		notes: string,
	): Promise<ProjectsResult<PaidRevisionRaised>> {
		const submission = encodeURIComponent(submissionId);
		return postProjects<PaidRevisionRaised>(
			`${stageBase(projectId, stageId)}/submissions/${submission}/paid-revision`,
			{ notes },
		);
	},

	/**
	 * Pay for a raised round directly (Decision #199): from the wallet now, or by card — the answer's
	 * handoff is confirmed by the Payment Element and the webhook holds the round's escrow.
	 */
	fundPaidRevision(
		projectId: string,
		stageId: string,
		submissionId: string,
		body: PaidRevisionFundingRequest,
	): Promise<ProjectsResult<PaidRevisionFunding>> {
		const submission = encodeURIComponent(submissionId);
		return postProjects<PaidRevisionFunding>(
			`${stageBase(projectId, stageId)}/submissions/${submission}/paid-revision/fund`,
			body,
		);
	},

	/**
	 * What paying for a raised round directly charges the caller (Decision #436): its own price, or in
	 * their own currency through locked quotes unless `payIn` names the project's.
	 */
	paidRevisionQuote(
		projectId: string,
		stageId: string,
		submissionId: string,
		revisionId: string,
		payIn: string | null = null,
	): Promise<ProjectsResult<{ funding: FundingCharge }>> {
		const query = new URLSearchParams({ revision: revisionId });
		if (payIn) query.set("pay_in", payIn);
		const submission = encodeURIComponent(submissionId);
		return getProjects<{ funding: FundingCharge }>(
			`${stageBase(projectId, stageId)}/submissions/${submission}/paid-revision/quote?${query}`,
		);
	},

	/**
	 * Copy an accepted submission's files onto the ticket this project was spun off from (Decision #679).
	 * The client's explicit act: it moves no money, and a second press copies nothing new.
	 */
	copyDeliverablesToTicket(
		projectId: string,
		stageId: string,
		submissionId: string,
	): Promise<ProjectsResult<CopyDeliverablesResult>> {
		return postProjects<CopyDeliverablesResult>(
			`${stageBase(projectId, stageId)}/submissions/${
				encodeURIComponent(submissionId)
			}/copy-to-ticket`,
			{},
		);
	},

	/** Approve a stage and release its held escrow. */
	approveStage(projectId: string, stageId: string): Promise<ProjectsResult<StageApproved>> {
		return postProjects<StageApproved>(`${stageBase(projectId, stageId)}/approve`, {});
	},

	/**
	 * Open a stage that waits for another now (PM-D7b, Decision #608 (b)): review authority starts it
	 * early, or after a predecessor that will never complete. The database refuses anyone else.
	 */
	openStage(projectId: string, stageId: string): Promise<ProjectsResult<StageOpened>> {
		return postProjects<StageOpened>(`${stageBase(projectId, stageId)}/open`, {});
	},

	/** Cancel a stage under the Fair Exit split at the chosen tier. */
	cancelStageFairExit(
		projectId: string,
		stageId: string,
		tier: FairExitTier,
	): Promise<ProjectsResult<StageExited>> {
		return postProjects<StageExited>(`${stageBase(projectId, stageId)}/cancel`, { tier });
	},

	/** What ending a stage under Fair Exit would settle at each tier — figures formatted server-side. */
	previewFairExit(projectId: string, stageId: string): Promise<ProjectsResult<FairExitPreview>> {
		return getProjects<FairExitPreview>(`${stageBase(projectId, stageId)}/fair-exit`);
	},

	/**
	 * What ending ONE ticket under Fair Exit would settle at each tier, with its floor (Decision #338
	 * ruling P2 (a)) — figures formatted server-side.
	 */
	previewTicketFairExit(
		projectId: string,
		ticketId: string,
	): Promise<ProjectsResult<TicketFairExitPreview>> {
		return getProjects<TicketFairExitPreview>(`${ticketBase(projectId, ticketId)}/fair-exit`);
	},

	/** End one ticket's work under Fair Exit at the chosen tier; its stage stays open. */
	cancelTicketFairExit(
		projectId: string,
		ticketId: string,
		tier: FairExitTier,
	): Promise<ProjectsResult<TicketExited>> {
		return postProjects<TicketExited>(`${ticketBase(projectId, ticketId)}/cancel`, { tier });
	},

	/** A ticket's Fair Exit contest window for either side, or `null` data when it has none. */
	readFairExitState(
		projectId: string,
		ticketId: string,
	): Promise<ProjectsResult<FairExitState | null>> {
		return getProjects<FairExitState | null>(`${ticketBase(projectId, ticketId)}/contest`);
	},

	/** Contest a Fair Exit inside its window (the payee side): it opens a dispute on the window's money. */
	contestFairExit(
		projectId: string,
		ticketId: string,
		body: { windowId: string; statement: string; fileIds: readonly string[] },
	): Promise<ProjectsResult<FairExitContested>> {
		return postProjects<FairExitContested>(`${ticketBase(projectId, ticketId)}/contest`, body);
	},

	/**
	 * What cancelling an engagement would settle (Decisions #456, #467) — a brief or a bought service,
	 * every figure the server's.
	 */
	previewProjectCancel(projectId: string): Promise<ProjectsResult<ProjectCancelPreview>> {
		return getProjects<ProjectCancelPreview>(
			`/api/projects/${encodeURIComponent(projectId)}/cancel`,
		);
	},

	/** Cancel an engagement, settling each stage's claimed work at the tier chosen for it. */
	cancelProject(
		projectId: string,
		tiers: Readonly<Record<string, FairExitTier>>,
	): Promise<ProjectsResult<ProjectCancelled>> {
		return postProjects<ProjectCancelled>(`/api/projects/${encodeURIComponent(projectId)}/cancel`, {
			tiers,
		});
	},

	/** What completing an engagement would close, or why it cannot complete now (EX1). */
	previewProjectComplete(projectId: string): Promise<ProjectsResult<ProjectCompletePreview>> {
		return getProjects<ProjectCompletePreview>(
			`/api/projects/${encodeURIComponent(projectId)}/complete`,
		);
	},

	/** Complete an engagement: its open, unfunded work closes and its reviews open. */
	completeProject(projectId: string): Promise<ProjectsResult<ProjectCompleted>> {
		return postProjects<ProjectCompleted>(
			`/api/projects/${encodeURIComponent(projectId)}/complete`,
			{},
		);
	},

	/** Reopen a completed engagement to extend it (`completed → active`). */
	reopenProject(projectId: string): Promise<ProjectsResult<ProjectReopened>> {
		return postProjects<ProjectReopened>(
			`/api/projects/${encodeURIComponent(projectId)}/reopen`,
			{},
		);
	},
};
