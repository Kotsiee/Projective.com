import {
	type DevSeamState,
	type DevSubmissionState,
	readDevSeam,
	subscribeDevSeam,
} from "@web/utils/dev-seam.ts";
import type {
	ProjectFormat,
	SubmissionRevisions,
	SubmissionStatus,
	SubmissionTicketOption,
} from "../types/projects-types.ts";
import { formatMoney } from "@projective/types/finance";
import { autoApproveText, formatAutoApproveDate } from "@projective/types/projects";

/**
 * submission-access — the pure, shipping-safe model that resolves the SUBMISSIONS workflow's effective
 * viewer + state, layering the (DEV-only) Context Switcher overrides on top of the real SSR-resolved
 * baseline. Every submissions surface — the channel-header tabs, the crumb-bar action state machine, the
 * footer Tasks toggle, the create/pre-submit modals — reads its capabilities from here so they all agree
 * and all live-update the same way when the developer flips a persona/state (root task §7).
 *
 * Production safety: it reads the override exclusively through {@link readDevSeam} /
 * {@link subscribeDevSeam} (both {@link IS_DEV}-gated in `@web/utils/dev-seam.ts`), so in production the
 * seam is always `null` and every resolver degrades to the real SSR values — the overrides are a
 * dev-time simulation layer only, and reading them grants no access (RLS remains the real gate). It
 * imports NO dev-tools code (a direct import would drag the build-excluded devtools into the bundle).
 */

// #region Effective viewer
/**
 * The acting viewer's coarse submission capability. A **reviewer** (client / admin / manager) sees every
 * submitter's work and reviews it; a **freelancer** sees ONLY their own and drives the create/submit
 * flow. `stageAssigned` gates a freelancer's access to a specific stage's tabs (Stage Access rule).
 */
export interface EffectiveViewer {
	/** Client / project owner / admin / manager — sees all submissions, reviews them. */
	isReviewer: boolean;
	/** Provider-side submitter — sees only their own submissions. */
	isFreelancer: boolean;
	/** For a freelancer, whether they are assigned to the active stage. */
	stageAssigned: boolean;
}

/**
 * Resolve the effective viewer. Without an override it is the real session: `viewerIsClient` → reviewer,
 * else freelancer (a real freelancer is always assigned to a stage they can open). With an override the
 * persona/role decide: `client`/`business`, and a `team` `admin`/`manager`, review; a `freelancer`, and a
 * `team` `worker`/`guest`, submit — and the freelancer's stage assignment is the simulated flag.
 */
export function resolveViewer(viewerIsClient: boolean, seam: DevSeamState | null): EffectiveViewer {
	if (!seam) {
		return { isReviewer: viewerIsClient, isFreelancer: !viewerIsClient, stageAssigned: true };
	}
	const isFreelancer = seam.persona === "freelancer" ||
		(seam.persona === "team" && (seam.role === "worker" || seam.role === "guest"));
	return {
		isReviewer: !isFreelancer,
		isFreelancer,
		stageAssigned: seam.stageAssignment === "assigned",
	};
}
// #endregion

// #region Effective state derivations
/** The effective engagement delivery format — the override wins, else the SSR-resolved format. */
export function effectiveFormat(format: ProjectFormat, seam: DevSeamState | null): ProjectFormat {
	return seam ? seam.projectType : format;
}

/** Whether the current engagement fulfils tickets (a create-modal ticket dropdown) — non-one-off. */
export function fulfilsTickets(format: ProjectFormat): boolean {
	return format !== "one_off";
}

/** What the Create Submission modal offers: the dropdown's tickets, or the one it files against. */
export interface ComposerTickets {
	/** The dropdown's options; empty hides the dropdown. */
	picker: SubmissionTicketOption[];
	/** The ticket a submission files against when no dropdown is shown, or `null`. */
	implied: string | null;
}

/**
 * The ticket a new submission delivers against. Every submission row names one (PM-WP9:
 * `stage_submissions.ticket_id` is NOT NULL, and its policy wants the viewer's own ticket on that
 * stage). A ticket-fulfilling engagement offers the viewer's open tickets as a dropdown. A One-Off
 * shows none: it is one master ticket over every milestone, so its submission files against the one
 * ticket the viewer holds on the stage it is open on — theirs once they claim it (Decision #751 flag
 * (c); before this, a One-Off's composer sent no ticket and was always refused `ticket_required`).
 * Should a One-Off's stage hold more than one of the viewer's tickets, the dropdown comes back for
 * them; with none (nothing claimed yet), there is nothing to file against.
 */
export function composerTickets(
	format: ProjectFormat,
	tickets: readonly SubmissionTicketOption[],
	stageId: string | null,
): ComposerTickets {
	if (fulfilsTickets(format)) return { picker: [...tickets], implied: null };
	const onStage = tickets.filter((t) => !t.stageId || !stageId || t.stageId === stageId);
	if (onStage.length > 1) return { picker: onStage, implied: null };
	return { picker: [], implied: onStage[0]?.id ?? null };
}

/** The sentence for a One-Off submission with no ticket of the viewer's to file against. */
export const UNCLAIMED_SUBMISSION_MESSAGE =
	"Claim this stage's ticket before you submit: a submission delivers against the ticket you hold.";

/** Whether the client has defined stage/ticket tasks — the override wins, else the SSR baseline. */
export function effectiveHasTasks(baseHasTasks: boolean, seam: DevSeamState | null): boolean {
	return seam ? seam.hasTasks : baseHasTasks;
}

/** Map the dev submission-state override onto the canonical {@link SubmissionStatus}. */
export function mapDevSubmissionStatus(state: DevSubmissionState): SubmissionStatus {
	switch (state) {
		case "submitted":
			return "pending_review";
		case "approved":
			return "accepted";
		case "revision_requested":
			return "revision_requested";
		default:
			return "draft";
	}
}

/**
 * The review's revision allotment with the dev `revisionAllotment` override applied (Decision #167).
 * `exhausted` uses up the free rounds — keeping the stage's own count and price when it has them, else
 * two rounds at a stand-in price — so the Buy a revision path renders. Anything else is the real terms.
 */
export function effectiveRevisions(
	revisions: SubmissionRevisions | null,
	seam: DevSeamState | null,
): SubmissionRevisions | null {
	if (seam?.revisionAllotment !== "exhausted") return revisions;
	const allowed = revisions?.allowed ?? 2;
	const priceMinor = revisions?.priceMinor || 12_000;
	const currency = revisions?.currency ?? "USD";
	return {
		used: allowed,
		allowed,
		priceMinor,
		currency,
		priceLabel: revisions?.priceMinor ? revisions.priceLabel : formatMoney(priceMinor, currency),
	};
}

/** Whether the active unit carries a funded paid round — the real flag, or the dev `paid` override. */
export function effectivePaidRevision(unitPaid: boolean, seam: DevSeamState | null): boolean {
	return seam?.revisionAllotment === "paid" || unitPaid;
}

/**
 * The effective status of the active submission unit. For a freelancer under an active override the
 * simulated submission state wins (so flipping it live re-drives the action state machine); otherwise
 * the unit's real status (or `null` when no unit is in view).
 */
export function effectiveUnitStatus(
	unitStatus: SubmissionStatus | null,
	viewer: EffectiveViewer,
	seam: DevSeamState | null,
): SubmissionStatus | null {
	const clock = devAutoApproveStatus(seam);
	if (clock && unitStatus !== null) return clock;
	if (seam && viewer.isFreelancer) return mapDevSubmissionStatus(seam.submissionState);
	return unitStatus;
}

/** The status the dev `autoApprove` axis forces on a unit in view, or `null` for none (`auto`). */
function devAutoApproveStatus(seam: DevSeamState | null): SubmissionStatus | null {
	switch (seam?.autoApprove) {
		case "due_in_7_days":
		case "due_tomorrow":
			return "pending_review";
		case "auto_approved":
			return "accepted";
		default:
			return null;
	}
}

const DEV_DAY_MS = 86_400_000;

/**
 * The words a surface writes for a unit's ghosting auto-approve (Decision #599): the server's clock
 * ({@link autoApproveText} over its own label), or, under the dev `autoApprove` axis, a stand-in date
 * that far ahead (today for `auto_approved`). Only the simulation invents a date; the real one is
 * always the server's, and `null` reads as "nothing to say".
 */
export function effectiveAutoApproveText(
	unit: {
		status?: SubmissionStatus | null;
		autoApproveLabel?: string | null;
		autoApproved?: boolean;
	} | null,
	seam: DevSeamState | null,
	nowMs: number = Date.now(),
): string | null {
	const forced = seam?.autoApprove ?? "auto";
	if (!unit || forced === "auto") return unit ? autoApproveText(unit) : null;
	const ahead = forced === "due_in_7_days" ? 7 : forced === "due_tomorrow" ? 1 : 0;
	const label = formatAutoApproveDate(new Date(nowMs + ahead * DEV_DAY_MS).toISOString());
	return autoApproveText({
		status: forced === "auto_approved" ? "accepted" : "pending_review",
		autoApproveLabel: label,
		autoApproved: forced === "auto_approved",
	});
}
// #endregion

// #region Action state machine
/**
 * The action controls to render between the breadcrumbs and the footer (root task §3), resolved from the
 * effective viewer + whether a submission unit is entered + its effective status. Exactly one of the
 * action groups is active at a time — a clean state machine.
 */
export interface WorkflowActions {
	/** Reviewer viewing a submitted item → "Review Submission". */
	review: boolean;
	/**
	 * Reviewer viewing an ACCEPTED item → "Approve stage", which releases any escrow still held on the
	 * stage and closes it. Offered only once a deliverable has been accepted — the acceptance already
	 * paid that ticket (Decision #194). Whether this viewer may approve is the server's call.
	 */
	approveStage: boolean;
	/**
	 * Reviewer viewing an ACCEPTED item of a project spun off from a ticket → "Copy to ticket", which
	 * copies the deliverable's files onto the source ticket (Decision #679). Never automatic, and never
	 * tied to the escrow: approving the stage does not copy, and copying releases nothing.
	 */
	copyBack: boolean;
	/**
	 * Reviewer anywhere inside a stage → "End stage (Fair Exit)", which settles the stage's held escrow
	 * at a chosen tier and closes it (Decision #198). Not tied to a unit: ending early is for a stage
	 * that never reached an acceptance. Whether the stage can still be ended is the preview's answer.
	 */
	endStage: boolean;
	/** Freelancer at the root (no active submission) → "Create New Submission". */
	create: boolean;
	/** Freelancer inside an unsubmitted draft → Upload · Delete · Submit for Review. */
	draftEdit: boolean;
	/** Freelancer inside a submitted unit → the read-only status badge (its status), else `null`. */
	statusBadge: SubmissionStatus | null;
}

/** What {@link resolveWorkflowActions} decides from. */
export interface WorkflowContext {
	viewer: EffectiveViewer;
	hasActiveUnit: boolean;
	effectiveStatus: SubmissionStatus | null;
	/** A stage is in scope — a stage channel, or a stage node (or anything under one) in project scope. */
	hasStage: boolean;
	/** The project was spun off from a ticket the viewer may read (Decision #679). */
	spunOff?: boolean;
}

/** Resolve the active action group (root task §3 state machine). */
export function resolveWorkflowActions(args: WorkflowContext): WorkflowActions {
	const { viewer, hasActiveUnit, effectiveStatus, hasStage } = args;
	const none: WorkflowActions = {
		review: false,
		approveStage: false,
		copyBack: false,
		endStage: false,
		create: false,
		draftEdit: false,
		statusBadge: null,
	};

	if (viewer.isReviewer) {
		// A reviewer reviews a SUBMITTED item — never a bare draft (nothing to review yet). The
		// workspace stays reachable after a verdict, to read the work; an accepted unit additionally
		// offers the stage approval, and any stage in scope can be ended early.
		return {
			...none,
			review: hasActiveUnit && !!effectiveStatus && effectiveStatus !== "draft",
			approveStage: hasActiveUnit && effectiveStatus === "accepted",
			copyBack: hasActiveUnit && effectiveStatus === "accepted" && args.spunOff === true,
			endStage: hasStage,
		};
	}
	// Freelancer.
	if (!hasActiveUnit) return { ...none, create: true };
	if (!effectiveStatus || effectiveStatus === "draft") return { ...none, draftEdit: true };
	return { ...none, statusBadge: effectiveStatus };
}
// #endregion

// #region Reactive helper
/**
 * Read the current override snapshot (or `null`), and subscribe to changes — the small ceremony every
 * submissions island repeats. The callback fires on every `pj:devcontext` change so the island can
 * recompute its capabilities live. Returns an unsubscribe. No-op / `null` in production.
 */
export function watchDevSeam(onChange: (seam: DevSeamState | null) => void): () => void {
	return subscribeDevSeam(onChange);
}

export { readDevSeam };
export type { DevSeamState };
// #endregion
