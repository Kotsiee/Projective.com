import type { SupabaseClient } from "supabaseClient";
import type {
	ApproveStage,
	CancelProject,
	CancelStageFairExit,
	CancelTicketFairExit,
	CompleteProject,
	ContestFairExit,
	CopyDeliverables,
	CopyDeliverablesResult,
	FairExitBlocked,
	FairExitContested,
	FairExitFloor,
	FairExitFloorBasis,
	FairExitFloorTier,
	FairExitPreview,
	FairExitQuote,
	FairExitState,
	FairExitTier,
	OpenStage,
	PaidRevisionRaised,
	PreviewProjectCancel,
	PreviewProjectComplete,
	PreviewStageFairExit,
	PreviewTicketFairExit,
	ProjectCancelBlocked,
	ProjectCancelled,
	ProjectCancelPreview,
	ProjectCancelStage,
	ProjectCompleteBlocked,
	ProjectCompleted,
	ProjectCompletePreview,
	ProjectExitQuote,
	ProjectReopened,
	ReadFairExitState,
	ReopenProject,
	RequestPaidRevision,
	ReviewSubmission,
	StageApproved,
	StageExited,
	StageOpened,
	SubmissionReviewed,
	TicketExited,
	TicketFairExitBlocked,
	TicketFairExitPreview,
} from "@projective/types/projects";
import { FAIR_EXIT_TIERS } from "@projective/types/projects";
import { formatMoney } from "@projective/types/finance";
import { isSlug } from "@projective/types/slugs";
import type { ReadActor } from "../read-actor.ts";
import { clampOr, projectsDb, toSubmissionStatus, UUID_RE } from "./live-support.ts";
import { refusalFrom, type WriteOutcome, type WriteRefusal } from "./live-writes.ts";
import { belowMinimumFieldErrors, belowMinimumRefusal } from "../finance/minimum-price.ts";
import { screenSurface, surfacePorts } from "../messaging/surface-screen.ts";

/**
 * live-settlement — the RLS-scoped write path for the client decisions that move deliverables and
 * money: a submission verdict, a stage approval, a Fair Exit cancellation and an engagement's
 * cancellation (a brief or a bought service, Decision #467).
 *
 * Every write here is ONE call to a guarded SECURITY DEFINER door — `projects.review_submission`,
 * `projects.approve_stage`, `projects.cancel_stage_fair_exit` — issued under the caller's own JWT, so
 * `auth.uid()` inside the function is the person who pressed the button. Each door checks review
 * authority (`projects.can_review_project`: the owner or an active member of the paying client
 * business) before anything moves. That check is the security of this path. Nothing in this module
 * repeats it, because a TypeScript mirror of an authority check is a second opinion that can only
 * ever be wrong in the direction of letting someone through.
 *
 * What this module DOES own is addressing: the routes carry a project slug and a stage slug-or-uuid,
 * the functions take uuids, and a submission id in a URL must actually belong to the stage that URL
 * names. Those are resolved here through ordinary RLS-scoped reads, so an address the caller cannot
 * see resolves to `null` (a 404) exactly as a non-existent one does.
 *
 * The money switch is NOT checked here either: a helper whose door moves money (`review_submission`'s
 * accept, `approve_stage`, `open_stage`, both Fair Exit cancels, `contest_fair_exit`, `cancel_project`)
 * is reached only from a `ProjectBackendService` step that asked `moneyStepRefused` first (PRD-B7,
 * Decision #734); `settlement-money-gate.gate.test.ts` holds every caller to that. The verdict on
 * each door sits on the service's Stage settlement region.
 */

// #region Error mapping
/** The PostgREST error fields this module reads. `code` is the SQLSTATE the function raised. */
interface PgError {
	message: string;
	code?: string | null;
	details?: string | null;
}

/**
 * Map a failed RPC onto a refusal, by SQLSTATE first and by sentence second.
 *
 * The SQLSTATE is the function's own statement of what kind of "no" this is, and it survives a
 * reworded message. The sentence fallback exists because several raises in these functions use the
 * default `P0001` with no errcode, and for those the wording is the only signal there is. Anything
 * unrecognised falls through to the domain's shared {@link refusalFrom}, which owns the stale-token,
 * schema-fault and generic cases and logs the original.
 *
 * The database's own words are passed through for a refusal of THIS caller or THIS request — they
 * are written for a reader ("Only the client/owner may approve this stage.") — and clamped, because
 * they are unbounded text.
 */
export function settlementRefusal(error: PgError, field?: string): WriteRefusal {
	const message = error.message ?? "";
	const say = (fallback: string) => clampOr(message, 200, fallback);
	const keyed = (value: string) => (field ? { [field]: value } : undefined);

	const belowMinimum = belowMinimumRefusal(error);
	if (belowMinimum) return { ...belowMinimum, errors: belowMinimumFieldErrors(field) };

	switch (error.code) {
		case "42501":
			// A GRANT-level refusal names the function it failed on; only the body's own sentences are
			// written for a reader (see `refusalFrom`).
			return {
				status: 403,
				message: message.includes("permission denied")
					? "You cannot make that decision."
					: say("You cannot make that decision."),
				errors: keyed("not_permitted"),
			};
		case "P0002":
			return { status: 404, message: say("That no longer exists."), errors: keyed("not_found") };
		case "22023":
		case "23514":
			return {
				status: 422,
				message: say("That request is not valid."),
				errors: keyed("not_allowed"),
			};
		case "55000":
		case "PC409":
		// A Fair Exit whose contest window has closed, or that is already contested (Decision #594).
		case "PS409":
			return {
				status: 409,
				message: say("That is no longer possible."),
				errors: keyed("conflict"),
			};
		case "PU422":
			return {
				status: 422,
				message: say("That request is not valid."),
				errors: keyed("not_allowed"),
			};
		// A dispute stands against money the request would move (FBP DB3): its ruling settles it.
		case "PD409":
			return {
				status: 409,
				message:
					"A dispute is open on money this would move. It is paid or refunded by the ruling.",
				errors: keyed("dispute_open"),
			};
		// Money is still held (Decision #467): it settles first, through Cancel (or, for a session's
		// sittings, through each sitting).
		case "PF409":
			return {
				status: 409,
				message: say("This still holds escrow, so it settles first."),
				errors: keyed("settle_first"),
			};
		// The stage's free revision rounds are used (Decision #167): the client can buy one instead.
		case "PR402":
			return {
				status: 402,
				message: say("The free revisions on this stage are used — buy a revision to send it back."),
				errors: keyed("paid_revision_required"),
			};
	}

	if (message.includes("not found")) {
		return { status: 404, message: say("That no longer exists."), errors: keyed("not_found") };
	}
	if (message.includes("No funded (held) escrow")) {
		return {
			status: 409,
			message: say("There is no held escrow on this stage."),
			errors: keyed("conflict"),
		};
	}
	if (message.includes("Fair-exit tier") || message.includes("Unsupported review decision")) {
		return {
			status: 422,
			message: say("That request is not valid."),
			errors: keyed("not_allowed"),
		};
	}
	return refusalFrom(message, field);
}
// #endregion

// #region Addressing
/** The canonical ids a settlement route's address resolves to. */
interface SettlementTarget {
	projectId: string;
	stageId: string;
}

/**
 * Resolve a route's `(project, stage)` address to the two uuids the functions take, or `null`.
 *
 * The project is addressed by its slug (Decision #88); a uuid is accepted on shape alone, because the
 * submissions read echoes whichever form it was asked with. The stage is addressed by its `stg-…` slug
 * or its uuid and is ALWAYS looked up inside the resolved project — a stage of another engagement must
 * not be addressable through this engagement's URL, even though the function would refuse it later.
 *
 * Throws on a genuine read failure (the caller's `liveWrite` turns that into a 502) and returns `null`
 * for an address that matches nothing this viewer may see.
 */
async function resolveTarget(
	db: SupabaseClient,
	projectRef: string,
	stageRef: string,
): Promise<SettlementTarget | null> {
	const projectId = await resolveProject(db, projectRef);
	if (!projectId) return null;

	const stage = await db
		.from("project_stages")
		.select("id")
		.eq("project_id", projectId)
		.eq(UUID_RE.test(stageRef) ? "id" : "slug", stageRef)
		.maybeSingle();
	if (stage.error) throw new Error(`projects.project_stages read failed: ${stage.error.message}`);
	const stageId = (stage.data as { id?: string } | null)?.id;
	return stageId ? { projectId, stageId } : null;
}

async function resolveProject(db: SupabaseClient, projectRef: string): Promise<string | null> {
	const project = await db
		.from("projects")
		.select("id")
		.eq(UUID_RE.test(projectRef) ? "id" : "slug", projectRef)
		.maybeSingle();
	if (project.error) throw new Error(`projects.projects read failed: ${project.error.message}`);
	return (project.data as { id?: string } | null)?.id ?? null;
}

/** A non-negative integer from a jsonb number (bigints arrive as numbers or numeric strings). */
function cents(value: unknown): number {
	const n = Math.trunc(Number(value ?? 0));
	return Number.isFinite(n) && n > 0 ? n : 0;
}
// #endregion

// #region Status-change reasons
/**
 * Tier 1 (T&S P2c; PRD-D21): a contact or payment detail in the reason a status change records, which
 * the project's other side reads in its history, is refused before anything is written; Tier 2 masks
 * whatever reaches the row another way. `null` lets the change go on to its door.
 */
function screenStatusReason(
	actor: ReadActor & { accessToken: string },
	projectId: string,
	reason: string | undefined,
): Promise<WriteRefusal | null> {
	return screenSurface(
		[{ field: "reason", text: reason }],
		surfacePorts(actor, "status_change", "project", projectId),
	);
}
// #endregion

// #region Submission review
/**
 * Record a reviewer's verdict on one submission through `projects.review_submission`.
 *
 * The function updates the submission and writes the activity row; on a revision it raises a
 * `stage_revision_requests` row and bounces the ticket back into progress, and on an acceptance it
 * settles the ticket through the guarded status path and releases its held escrow (Decision #194) —
 * all in one transaction. The notes travel as `{ global }`, the one feedback key the schema reads back.
 *
 * One check runs BEFORE the call, and it is about the address rather than authority: the submission
 * must belong to the stage the URL names, otherwise the URL is lying about what is being reviewed.
 * Whether it is still awaiting review is the FUNCTION's check (`55000` → 409), deliberately not
 * repeated here: it runs after the review-authority check, so a non-reviewer is told 403 rather than
 * learning the submission's state from a 409 — a TypeScript pre-check would invert that order.
 */
export async function reviewSubmissionRow(
	actor: ReadActor & { accessToken: string },
	input: ReviewSubmission,
): Promise<WriteOutcome<SubmissionReviewed>> {
	if (!UUID_RE.test(input.submissionId)) return null;
	const db = projectsDb(actor);
	const target = await resolveTarget(db, input.projectId, input.stageId);
	if (!target) return null;

	const row = await db
		.from("stage_submissions")
		.select("id, project_stage_id, status")
		.eq("id", input.submissionId)
		.maybeSingle();
	if (row.error) throw new Error(`projects.stage_submissions read failed: ${row.error.message}`);
	const submission = row.data as { project_stage_id?: string } | null;
	if (!submission || submission.project_stage_id !== target.stageId) return null;

	const notes = input.notes.trim();
	// Tier 1 (T&S P2c): feedback the submitter will read (and a revision round's reason, which a revise
	// verdict copies from it) is refused while the project is protected if it carries a contact or
	// payment detail; Tier 2 masks the rest.
	const leaked = await screenSurface(
		[{ field: "notes", text: notes }],
		surfacePorts(actor, "submission", "stage", target.stageId),
	);
	if (leaked) return { refusal: leaked };
	const { data, error } = await db.rpc("review_submission", {
		p_submission_id: input.submissionId,
		p_decision: input.decision,
		p_feedback: notes ? { global: notes } : null,
	});
	if (error) return { refusal: settlementRefusal(error, "decision") };

	const payload = data as { status?: string; released_count?: unknown } | null;
	return {
		data: {
			submissionId: input.submissionId,
			stageId: target.stageId,
			status: toSubmissionStatus(
				payload?.status ?? (input.decision === "accept" ? "accepted" : "revisions_requested"),
			),
			releasedCount: cents(payload?.released_count),
		},
	};
}

/**
 * Raise a paid revision round through `projects.request_paid_revision` (Decision #167) — the review's
 * "Buy a revision". Addressed like a verdict (the submission must belong to the URL's stage); the
 * function checks review authority, that the free rounds are used and that the stage sells one.
 */
export async function requestPaidRevisionRow(
	actor: ReadActor & { accessToken: string },
	input: RequestPaidRevision,
): Promise<WriteOutcome<PaidRevisionRaised>> {
	if (!UUID_RE.test(input.submissionId)) return null;
	const db = projectsDb(actor);
	const target = await resolveTarget(db, input.projectId, input.stageId);
	if (!target) return null;

	const row = await db
		.from("stage_submissions")
		.select("id, project_stage_id")
		.eq("id", input.submissionId)
		.maybeSingle();
	if (row.error) throw new Error(`projects.stage_submissions read failed: ${row.error.message}`);
	if ((row.data as { project_stage_id?: string } | null)?.project_stage_id !== target.stageId) {
		return null;
	}

	const leaked = await screenSurface(
		[{ field: "notes", text: input.notes }],
		surfacePorts(actor, "revision", "stage", target.stageId),
	);
	if (leaked) return { refusal: leaked };
	const { data, error } = await db.rpc("request_paid_revision", {
		p_submission_id: input.submissionId,
		p_feedback: { global: input.notes.trim() },
	});
	if (error) return { refusal: settlementRefusal(error, "decision") };

	const payload = (data ?? {}) as Record<string, unknown>;
	return {
		data: {
			revisionId: String(payload.revision_id ?? ""),
			priceMinor: cents(payload.price_minor),
			currency: clampOr(String(payload.currency ?? ""), 3, "USD"),
			title: clampOr(String(payload.title ?? ""), 200, "Paid revision"),
		},
	};
}
// #endregion

// #region Copy-back (Decision #679)
/**
 * Copy an approved submission's files back onto the ticket its project was spun off from, through
 * `projects.copy_deliverables_to_source`. Addressed like a verdict (the submission must belong to the
 * URL's stage); the door checks the rest — the submission was approved, the caller reviews both this
 * project and the pipeline, the project was born from a ticket, which is not archived. It moves no money:
 * an explicit press by the client, never a side effect of the approval.
 *
 * Answers how many files were newly copied (0 on a second press) and the ticket they landed on, read
 * under the caller's JWT — they review the pipeline, so they can — for the confirmation's link.
 */
export async function copyDeliverablesRow(
	actor: ReadActor & { accessToken: string },
	input: CopyDeliverables,
): Promise<WriteOutcome<CopyDeliverablesResult>> {
	if (!UUID_RE.test(input.submissionId)) return null;
	const db = projectsDb(actor);
	const target = await resolveTarget(db, input.projectId, input.stageId);
	if (!target) return null;

	const row = await db
		.from("stage_submissions")
		.select("id, project_stage_id")
		.eq("id", input.submissionId)
		.maybeSingle();
	if (row.error) throw new Error(`projects.stage_submissions read failed: ${row.error.message}`);
	if ((row.data as { project_stage_id?: string } | null)?.project_stage_id !== target.stageId) {
		return null;
	}

	const { data, error } = await db.rpc("copy_deliverables_to_source", {
		p_submission_id: input.submissionId,
	});
	if (error) return { refusal: settlementRefusal(error, "submission") };
	const copied = typeof data === "number" && Number.isInteger(data) && data > 0 ? data : 0;

	return { data: { copied, ticket: await fetchSourceTicket(db, target.projectId) } };
}

/** The ticket a project was spun off from, by its board address, or `null` when the caller cannot read it. */
async function fetchSourceTicket(
	db: SupabaseClient,
	projectId: string,
): Promise<CopyDeliverablesResult["ticket"]> {
	const own = await db.from("projects").select("source_ticket_id").eq("id", projectId)
		.maybeSingle();
	if (own.error) throw new Error(`projects.projects read failed: ${own.error.message}`);
	const ticketId = (own.data as { source_ticket_id?: string | null } | null)?.source_ticket_id;
	if (!ticketId) return null;
	const ticket = await db.from("tickets").select("slug, title, project_id").eq("id", ticketId)
		.maybeSingle();
	if (ticket.error) throw new Error(`projects.tickets read failed: ${ticket.error.message}`);
	const t = ticket.data as
		| { slug?: string | null; title?: string | null; project_id?: string }
		| null;
	if (!t?.slug || !t.project_id) return null;
	const pipeline = await db.from("projects").select("slug").eq("id", t.project_id).maybeSingle();
	if (pipeline.error) throw new Error(`projects.projects read failed: ${pipeline.error.message}`);
	const projectSlug = (pipeline.data as { slug?: string | null } | null)?.slug;
	if (!projectSlug || !isSlug(projectSlug, "project") || !isSlug(t.slug, "ticket")) return null;
	return { projectSlug, ticketSlug: t.slug, title: clampOr(t.title ?? "", 200, "Untitled ticket") };
}
// #endregion

// #region Stage approval
/**
 * Approve a stage through `projects.approve_stage`: complete every ticket still holding escrow on it
 * and release that escrow (fee and team splits applied by the finance engine), mark it `paid`, notify
 * the payees, every team-split recipient and the client, and — when it was the project's last
 * unsettled stage — fire the Contact Handover. The figures cover only this call's releases.
 */
export async function approveStageRow(
	actor: ReadActor & { accessToken: string },
	input: ApproveStage,
): Promise<WriteOutcome<StageApproved>> {
	const db = projectsDb(actor);
	const target = await resolveTarget(db, input.projectId, input.stageId);
	if (!target) return null;

	const { data, error } = await db.rpc("approve_stage", {
		p_project_id: target.projectId,
		p_stage_id: target.stageId,
	});
	if (error) return { refusal: settlementRefusal(error, "stageId") };

	const payload = (data ?? {}) as Record<string, unknown>;
	return {
		data: {
			stageId: target.stageId,
			status: "paid",
			releasedCount: cents(payload.released_count),
			totalPaidCents: cents(payload.total_paid_cents),
			feeCents: cents(payload.fee_cents),
			refundedCount: cents(payload.refunded_count),
			refundedCents: cents(payload.refunded_cents),
			handoverUnlocked: payload.handover_unlocked === true,
		},
	};
}
// #endregion

// #region Opening a waiting stage (PM-D7b, Decision #608 (b))
/**
 * Open a stage that waits for its predecessor, now, through `projects.open_stage`: review authority plus
 * `hire` on a business project, a live project, a live stage of it. Opening funds its waiting tickets
 * under the Chain Reaction, so a refused hold leaves a ticket Needs funding rather than refusing the
 * open. A stage already open answers `opened: false` and changes nothing.
 */
export async function openStageRow(
	actor: ReadActor & { accessToken: string },
	input: OpenStage,
): Promise<WriteOutcome<StageOpened>> {
	const db = projectsDb(actor);
	const target = await resolveTarget(db, input.projectId, input.stageId);
	if (!target) return null;

	const { data, error } = await db.rpc("open_stage", {
		p_project_id: target.projectId,
		p_stage_id: target.stageId,
	});
	if (error) return { refusal: settlementRefusal(error, "stageId") };

	const payload = (data ?? {}) as Record<string, unknown>;
	return {
		data: {
			stageId: target.stageId,
			opened: payload.opened === true,
			openedAt: typeof payload.opened_at === "string" ? payload.opened_at : null,
		},
	};
}
// #endregion

// #region Fair Exit
/** A three-letter currency code from the payload, or the fallback. */
function currencyOf(value: unknown, fallback = "USD"): string {
	const code = String(value ?? "").trim().toUpperCase();
	return /^[A-Z]{3}$/.test(code) ? code : fallback;
}

const FLOOR_BASES: readonly FairExitFloorBasis[] = [
	"elapsed_under_25",
	"elapsed_mid",
	"elapsed_over_75",
	"final_submission",
	"accepted_submission",
	"submission_on_file",
	"nothing_delivered",
	"unclaimed_prepaid",
];

/** A floor the function reported, or 0 — an unknown figure is never trusted to raise a payout. */
function floorTierOf(value: unknown): FairExitFloorTier {
	const n = Number(value);
	return n === 50 || n === 100 ? n : 0;
}

/** A tier the function reported, or `fallback`. */
function tierOf(value: unknown, fallback: FairExitTier): FairExitTier {
	const n = Number(value);
	return (FAIR_EXIT_TIERS as readonly number[]).includes(n) ? n as FairExitTier : fallback;
}

/** A basis the function reported, or `null` — an unknown word is not trusted as a reason. */
function basisOf(value: unknown): FairExitFloorBasis | null {
	return FLOOR_BASES.find((b) => b === value) ?? null;
}

/** An ISO timestamp from the payload, or `null`. */
function timeOf(value: unknown): string | null {
	const text = typeof value === "string" ? value : "";
	return text && !Number.isNaN(Date.parse(text)) ? text : null;
}

/**
 * Map a `floors` list (`projects.fn_fair_exit_floors`) onto {@link FairExitFloor}s: a row whose ticket
 * id is not a uuid, or whose basis is unknown, is dropped rather than trusted. Exported for its tests.
 */
export function toFairExitFloors(value: unknown): FairExitFloor[] {
	const rows = Array.isArray(value) ? value as Record<string, unknown>[] : [];
	return rows.flatMap((row) => {
		const basis = basisOf(row?.basis);
		const ticketId = String(row?.ticket_id ?? "");
		if (!basis || !UUID_RE.test(ticketId)) return [];
		return [{
			ticketId,
			ticketTitle: clampOr(String(row.ticket_title ?? ""), 200, "Untitled ticket"),
			floorTier: floorTierOf(row.floor_tier),
			basis,
		}];
	}).slice(0, 200);
}

/**
 * Map `projects.cancel_stage_fair_exit`'s answer onto {@link StageExited}. Exported for its tests: the
 * keys are the SQL function's, and a renamed key would otherwise read as a silent zero.
 */
export function toStageExited(
	payload: Record<string, unknown>,
	stageId: string,
	tier: FairExitTier,
): StageExited {
	return {
		stageId,
		status: "cancelled",
		tier,
		cancelledCount: cents(payload.cancelled_count),
		ticketsCancelled: cents(payload.tickets_cancelled),
		freelancerPaidCents: cents(payload.freelancer_paid_cents),
		feeCents: cents(payload.fee_cents),
		clientRefundedCents: cents(payload.client_refunded_cents),
		refundedNowCents: cents(payload.refunded_now_cents),
		windowsOpened: cents(payload.windows_opened),
		settlesAt: timeOf(payload.settles_at),
		currency: currencyOf(payload.currency),
	};
}

/**
 * The notice a Fair Exit answers with: the work has stopped, and what the contest window will settle
 * when it closes (Decision #594), in the stage's currency.
 */
export function fairExitMessage(exited: StageExited): string {
	const paid = formatMoney(exited.freelancerPaidCents, exited.currency);
	const refunded = formatMoney(exited.clientRefundedCents, exited.currency);
	const closed = exited.ticketsCancelled === 0
		? ""
		: exited.ticketsCancelled === 1
		? " 1 open ticket was cancelled."
		: ` ${exited.ticketsCancelled} open tickets were cancelled.`;
	if (exited.windowsOpened === 0) {
		return `Stage ended — ${refunded} refunded to your wallet.${closed}`;
	}
	return `Stage ended — when the contest window closes, ${paid} is paid to the freelancer and ${refunded} comes back to you.${closed}`;
}

/** One tier's quote, labelled in the stage's currency. */
function toFairExitQuote(raw: Record<string, unknown>, tier: FairExitTier, currency: string): FairExitQuote {
	const freelancerPaidCents = cents(raw.freelancer_paid_cents);
	const feeCents = cents(raw.fee_cents);
	const serviceFeeCents = cents(raw.service_fee_cents);
	const clientRefundedCents = cents(raw.client_refunded_cents);
	return {
		tier,
		ticketCount: cents(raw.ticket_count),
		raisedCount: cents(raw.raised_count),
		freelancerPaidCents,
		feeCents,
		serviceFeeCents,
		clientRefundedCents,
		freelancerPaidLabel: clampOr(formatMoney(freelancerPaidCents, currency), 40, ""),
		feeLabel: clampOr(formatMoney(feeCents, currency), 40, ""),
		serviceFeeLabel: clampOr(formatMoney(serviceFeeCents, currency), 40, ""),
		clientRefundedLabel: clampOr(formatMoney(clientRefundedCents, currency), 40, ""),
	};
}

/**
 * Map `projects.preview_stage_fair_exit`'s answer onto {@link FairExitPreview}, labelling every figure
 * server-side. Each tier is looked up by its own `tier` key rather than its position, and a tier the
 * function did not answer reads as an empty quote — exported for its tests for the same reason as
 * {@link toStageExited}.
 */
export function toFairExitPreview(payload: Record<string, unknown>, stageId: string): FairExitPreview {
	const currency = currencyOf(payload.currency);
	const raw = Array.isArray(payload.tiers) ? payload.tiers as Record<string, unknown>[] : [];
	const quoteOf = (tier: FairExitTier) => raw.find((q) => Number(q?.tier) === tier) ?? {};
	const blocked: FairExitBlocked | null = payload.blocked === "settled" || payload.blocked === "nothing_held"
		? payload.blocked
		: null;
	const heldCents = cents(payload.held_cents);
	const prepaidCents = cents(quoteOf(50).prepaid_cents);
	return {
		stageId,
		stageName: clampOr(String(payload.stage_name ?? ""), 200, "This stage"),
		currency,
		exitable: payload.exitable === true && blocked === null,
		blocked,
		heldCents,
		heldLabel: clampOr(formatMoney(heldCents, currency), 40, ""),
		prepaidCents,
		prepaidLabel: clampOr(formatMoney(prepaidCents, currency), 40, ""),
		ticketsToCancel: cents(payload.tickets_to_cancel),
		floors: toFairExitFloors(payload.floors),
		lowestFloor: floorTierOf(payload.lowest_floor),
		contestHours: Math.max(1, cents(payload.contest_hours) || 48),
		tiers: FAIR_EXIT_TIERS.map((tier) => toFairExitQuote(quoteOf(tier), tier, currency)),
	};
}

/**
 * Read what ending a stage under Fair Exit would settle at each tier, through
 * `projects.preview_stage_fair_exit` — the same quote the door reports, so the confirmation and the
 * settlement agree to the cent. The function checks review authority itself (a 403 for anyone else);
 * the address resolves like every settlement route's.
 */
export async function previewFairExitRow(
	actor: ReadActor & { accessToken: string },
	input: PreviewStageFairExit,
): Promise<WriteOutcome<FairExitPreview>> {
	const db = projectsDb(actor);
	const target = await resolveTarget(db, input.projectId, input.stageId);
	if (!target) return null;

	const { data, error } = await db.rpc("preview_stage_fair_exit", {
		p_project_id: target.projectId,
		p_stage_id: target.stageId,
	});
	if (error) return { refusal: settlementRefusal(error, "stageId") };
	return { data: toFairExitPreview((data ?? {}) as Record<string, unknown>, target.stageId) };
}

/**
 * Cancel a stage under the Fair Exit split through `projects.cancel_stage_fair_exit`: the freelancer
 * is paid `tier`% of each held escrow's principal (net of the fee), the remainder is refunded to the
 * payer, the stage is marked `cancelled`, the tickets left on it close as `cancelled`, and both sides
 * are notified (Decision #198).
 */
export async function exitStageRow(
	actor: ReadActor & { accessToken: string },
	input: CancelStageFairExit,
): Promise<WriteOutcome<StageExited>> {
	const db = projectsDb(actor);
	const target = await resolveTarget(db, input.projectId, input.stageId);
	if (!target) return null;

	const { data, error } = await db.rpc("cancel_stage_fair_exit", {
		p_project_id: target.projectId,
		p_stage_id: target.stageId,
		p_tier: input.tier,
	});
	if (error) return { refusal: settlementRefusal(error, "tier") };

	return { data: toStageExited((data ?? {}) as Record<string, unknown>, target.stageId, input.tier) };
}

/**
 * Resolve a ticket's `tkt-…` slug (Decision #88) to its uuid, looked up INSIDE the resolved project, or
 * `null` for an address this viewer cannot see.
 */
async function resolveTicket(
	db: SupabaseClient,
	projectRef: string,
	ticketRef: string,
): Promise<{ projectId: string; ticketId: string } | null> {
	const projectId = await resolveProject(db, projectRef);
	if (!projectId) return null;
	const ticket = await db
		.from("tickets")
		.select("id")
		.eq("project_id", projectId)
		.eq(UUID_RE.test(ticketRef) ? "id" : "slug", ticketRef)
		.maybeSingle();
	if (ticket.error) throw new Error(`projects.tickets read failed: ${ticket.error.message}`);
	const ticketId = (ticket.data as { id?: string } | null)?.id;
	return ticketId ? { projectId, ticketId } : null;
}

const TICKET_EXIT_BLOCKS: readonly TicketFairExitBlocked[] = [
	"settled",
	"window_open",
	"no_stage",
	"nothing_held",
	"dispute",
];

/**
 * Map `projects.preview_ticket_fair_exit`'s answer onto {@link TicketFairExitPreview}, labelling every
 * figure server-side. Exported for its tests.
 */
export function toTicketFairExitPreview(
	payload: Record<string, unknown>,
	ticketId: string,
): TicketFairExitPreview {
	const currency = currencyOf(payload.currency);
	const raw = Array.isArray(payload.tiers) ? payload.tiers as Record<string, unknown>[] : [];
	const quoteOf = (tier: FairExitTier) => raw.find((q) => Number(q?.tier) === tier) ?? {};
	const blocked = TICKET_EXIT_BLOCKS.find((b) => b === payload.blocked) ?? null;
	const heldCents = cents(payload.held_cents);
	return {
		ticketId,
		ticketTitle: clampOr(String(payload.ticket_title ?? ""), 200, "This ticket"),
		stageName: payload.stage_name ? clampOr(String(payload.stage_name), 200, "") : null,
		currency,
		exitable: payload.exitable === true && blocked === null,
		blocked,
		heldCents,
		heldLabel: clampOr(formatMoney(heldCents, currency), 40, ""),
		floorTier: floorTierOf(payload.floor_tier),
		basis: basisOf(payload.basis),
		lowestFloor: floorTierOf(payload.lowest_floor),
		contestHours: Math.max(1, cents(payload.contest_hours) || 48),
		tiers: raw.length === 0
			? []
			: FAIR_EXIT_TIERS.map((tier) => toFairExitQuote(quoteOf(tier), tier, currency)),
	};
}

/** Map `projects.cancel_ticket_fair_exit`'s answer onto {@link TicketExited} — exported for its tests. */
export function toTicketExited(
	payload: Record<string, unknown>,
	ticketId: string,
	tier: FairExitTier,
): TicketExited {
	return {
		ticketId,
		status: "cancelled",
		mode: payload.mode === "refunded" ? "refunded" : "window",
		tier,
		settleTier: tierOf(payload.tier, tier),
		floorTier: floorTierOf(payload.floor_tier),
		basis: basisOf(payload.basis),
		freelancerPaidCents: cents(payload.freelancer_paid_cents),
		feeCents: cents(payload.fee_cents),
		clientRefundedCents: cents(payload.client_refunded_cents),
		currency: currencyOf(payload.currency),
		settlesAt: timeOf(payload.ends_at),
	};
}

/** The notice a ticket exit answers with. */
export function ticketExitedMessage(exited: TicketExited): string {
	const refunded = formatMoney(exited.clientRefundedCents, exited.currency);
	if (exited.mode === "refunded") {
		return `Ticket ended — nobody had claimed it, so ${refunded} came back to you.`;
	}
	const paid = formatMoney(exited.freelancerPaidCents, exited.currency);
	return `Ticket ended at ${exited.settleTier}% — when the contest window closes, ${paid} is paid to the freelancer and ${refunded} comes back to you.`;
}

/** Read the ticket exit's confirmation through `projects.preview_ticket_fair_exit` (review authority). */
export async function previewTicketFairExitRow(
	actor: ReadActor & { accessToken: string },
	input: PreviewTicketFairExit,
): Promise<WriteOutcome<TicketFairExitPreview>> {
	const db = projectsDb(actor);
	const target = await resolveTicket(db, input.projectId, input.ticketId);
	if (!target) return null;
	const { data, error } = await db.rpc("preview_ticket_fair_exit", {
		p_ticket_id: target.ticketId,
	});
	if (error) return { refusal: settlementRefusal(error, "ticketId") };
	return { data: toTicketFairExitPreview((data ?? {}) as Record<string, unknown>, input.ticketId) };
}

/**
 * End one ticket under Fair Exit through `projects.cancel_ticket_fair_exit` (Decision #338, ruling
 * P2 (a)): its work stops, its escrow waits out the contest window at the higher of `tier` and its
 * floor, and its stage stays open.
 */
export async function exitTicketRow(
	actor: ReadActor & { accessToken: string },
	input: CancelTicketFairExit,
): Promise<WriteOutcome<TicketExited>> {
	const db = projectsDb(actor);
	const target = await resolveTicket(db, input.projectId, input.ticketId);
	if (!target) return null;
	const { data, error } = await db.rpc("cancel_ticket_fair_exit", {
		p_ticket_id: target.ticketId,
		p_tier: input.tier,
	});
	if (error) return { refusal: settlementRefusal(error, "tier") };
	return {
		data: toTicketExited((data ?? {}) as Record<string, unknown>, input.ticketId, input.tier),
	};
}

/**
 * Map `projects.ticket_fair_exit_state`'s answer onto {@link FairExitState}, or `null` when the ticket
 * has no window this reader may see. Exported for its tests.
 */
export function toFairExitState(payload: unknown): FairExitState | null {
	if (!payload || typeof payload !== "object") return null;
	const p = payload as Record<string, unknown>;
	const windowId = String(p.window_id ?? "");
	const ticketId = String(p.ticket_id ?? "");
	const basis = basisOf(p.basis);
	const openedAt = timeOf(p.opened_at);
	const endsAt = timeOf(p.ends_at);
	if (
		!UUID_RE.test(windowId) || !UUID_RE.test(ticketId) || !basis || basis === "unclaimed_prepaid"
	) return null;
	if (!openedAt || !endsAt) return null;
	const currency = currencyOf(p.currency);
	const freelancerPaidCents = cents(p.freelancer_paid_cents);
	const clientRefundedCents = cents(p.client_refunded_cents);
	const disputeId = String(p.dispute_id ?? "");
	return {
		windowId,
		ticketId,
		exitKind: p.exit_kind === "ticket" ? "ticket" : p.exit_kind === "project" ? "project" : "stage",
		status: p.status === "contested" ? "contested" : p.status === "settled" ? "settled" : "open",
		tier: tierOf(p.tier, 0),
		chosenTier: tierOf(p.chosen_tier, 0),
		floorTier: floorTierOf(p.floor_tier),
		basis,
		openedAt,
		endsAt,
		disputeId: UUID_RE.test(disputeId) ? disputeId : null,
		side: p.side === "payee" ? "payee" : "payer",
		canContest: p.can_contest === true,
		currency,
		freelancerPaidCents,
		feeCents: cents(p.fee_cents),
		clientRefundedCents,
		freelancerPaidLabel: clampOr(formatMoney(freelancerPaidCents, currency), 40, ""),
		clientRefundedLabel: clampOr(formatMoney(clientRefundedCents, currency), 40, ""),
	};
}

/** Read a ticket's Fair Exit window for either side (`projects.ticket_fair_exit_state`). */
export async function readFairExitStateRow(
	actor: ReadActor & { accessToken: string },
	input: ReadFairExitState,
): Promise<WriteOutcome<FairExitState | null>> {
	const db = projectsDb(actor);
	const target = await resolveTicket(db, input.projectId, input.ticketId);
	if (!target) return null;
	const { data, error } = await db.rpc("ticket_fair_exit_state", { p_ticket_id: target.ticketId });
	if (error) return { refusal: settlementRefusal(error, "ticketId") };
	return { data: toFairExitState(data) };
}

/**
 * Contest a Fair Exit inside its window through `projects.contest_fair_exit` (Decision #594): the payee
 * side's account opens a ticket dispute on the window's money. The window must be this ticket's.
 */
export async function contestFairExitRow(
	actor: ReadActor & { accessToken: string },
	input: ContestFairExit,
): Promise<WriteOutcome<FairExitContested>> {
	const db = projectsDb(actor);
	const target = await resolveTicket(db, input.projectId, input.ticketId);
	if (!target) return null;
	const state = await db.rpc("ticket_fair_exit_state", { p_ticket_id: target.ticketId });
	if (state.error) return { refusal: settlementRefusal(state.error, "windowId") };
	if (toFairExitState(state.data)?.windowId !== input.windowId) return null;
	const { data, error } = await db.rpc("contest_fair_exit", {
		p_window_id: input.windowId,
		p_statement: input.statement,
		p_file_ids: input.fileIds,
	});
	if (error) return { refusal: settlementRefusal(error, "statement") };
	const p = (data ?? {}) as Record<string, unknown>;
	return {
		data: {
			windowId: input.windowId,
			disputeId: String(p.dispute_id ?? ""),
			respondBy: timeOf(p.respond_by) ?? "",
		},
	};
}
// #endregion

// #region Cancelling an engagement (Decisions #456, #467)
/** The notice a cancelled engagement answers with — what the provider was paid and what came back. */
export function projectCancelledMessage(cancelled: ProjectCancelled): string {
	const noun = cancelled.kind === "service" ? "Service" : "Project";
	const refunded = formatMoney(cancelled.clientRefundedCents, cancelled.currency);
	if (cancelled.freelancerPaidCents === 0) {
		return cancelled.clientRefundedCents === 0
			? `${noun} cancelled.`
			: `${noun} cancelled — ${refunded} refunded to your wallet.`;
	}
	const paid = formatMoney(cancelled.freelancerPaidCents, cancelled.currency);
	if (cancelled.windowsOpened > 0) {
		return `${noun} cancelled — when the contest window closes, ${paid} is paid for the work delivered; ${refunded} in all comes back to your wallet.`;
	}
	return `${noun} cancelled — ${paid} paid for the work delivered, ${refunded} refunded to your wallet.`;
}

function toProjectExitQuote(raw: Record<string, unknown>, tier: FairExitTier): ProjectExitQuote {
	return {
		tier,
		ticketCount: cents(raw.ticket_count),
		freelancerPaidCents: cents(raw.freelancer_paid_cents),
		feeCents: cents(raw.fee_cents),
		serviceFeeCents: cents(raw.service_fee_cents),
		clientRefundedCents: cents(raw.client_refunded_cents),
	};
}

const CANCEL_BLOCKS: readonly ProjectCancelBlocked[] = ["ended", "dispute", "sittings", "settling"];

/** A `blocked` the function reported, or `null` — an unknown word is not trusted as a reason. */
function cancelBlockedOf(value: unknown): ProjectCancelBlocked | null {
	return CANCEL_BLOCKS.find((b) => b === value) ?? null;
}

/**
 * Map `projects.preview_project_cancel`'s answer onto {@link ProjectCancelPreview}. A stage whose id is
 * not a uuid is dropped rather than trusted, and each tier is looked up by its own `tier` key — exported
 * for its tests.
 */
export function toProjectCancelPreview(payload: Record<string, unknown>): ProjectCancelPreview {
	const blocked = cancelBlockedOf(payload.blocked);
	const rawStages = Array.isArray(payload.stages)
		? payload.stages as Record<string, unknown>[]
		: [];
	const stages: ProjectCancelStage[] = rawStages
		.filter((s) => UUID_RE.test(String(s?.stage_id ?? "")))
		.slice(0, 60)
		.map((s) => {
			const raw = Array.isArray(s.tiers) ? s.tiers as Record<string, unknown>[] : [];
			const quoteOf = (tier: FairExitTier) => raw.find((q) => Number(q?.tier) === tier) ?? {};
			return {
				stageId: String(s.stage_id),
				stageName: clampOr(String(s.stage_name ?? ""), 200, "Untitled stage"),
				floors: toFairExitFloors(s.floors),
				lowestFloor: floorTierOf(s.lowest_floor),
				tiers: FAIR_EXIT_TIERS.map((tier) => toProjectExitQuote(quoteOf(tier), tier)),
			};
		});
	return {
		kind: payload.kind === "service" ? "service" : "project",
		currency: currencyOf(payload.currency),
		cancellable: payload.cancellable === true && blocked === null,
		blocked,
		returnedCents: cents(payload.returned_cents),
		ticketsToCancel: cents(payload.tickets_to_cancel),
		contestHours: Math.max(1, cents(payload.contest_hours) || 48),
		stages,
	};
}

/** Map `projects.cancel_project`'s answer onto {@link ProjectCancelled} — exported for its tests. */
export function toProjectCancelled(payload: Record<string, unknown>): ProjectCancelled {
	return {
		status: "cancelled",
		kind: payload.kind === "service" ? "service" : "project",
		currency: currencyOf(payload.currency),
		freelancerPaidCents: cents(payload.freelancer_paid_cents),
		feeCents: cents(payload.fee_cents),
		clientRefundedCents: cents(payload.client_refunded_cents),
		ticketsCancelled: cents(payload.tickets_cancelled),
		windowsOpened: cents(payload.windows_opened),
		settlesAt: timeOf(payload.settles_at),
	};
}

/**
 * Read what cancelling an engagement would settle, through `projects.preview_project_cancel`. The
 * function checks review authority itself (a 403 for anyone else, the provider included).
 */
export async function previewProjectCancelRow(
	actor: ReadActor & { accessToken: string },
	input: PreviewProjectCancel,
): Promise<WriteOutcome<ProjectCancelPreview>> {
	const db = projectsDb(actor);
	const projectId = await resolveProject(db, input.projectId);
	if (!projectId) return null;

	const { data, error } = await db.rpc("preview_project_cancel", { p_project_id: projectId });
	if (error) return { refusal: settlementRefusal(error, "projectId") };
	return { data: toProjectCancelPreview((data ?? {}) as Record<string, unknown>) };
}

/**
 * Cancel an engagement through `projects.cancel_project`, the one settle-first door (Decision #467):
 * unclaimed escrow back whole, claimed work settled under Fair Exit at each stage's tier, the open
 * tickets and stages closed, then Cancelled. An open dispute is a 409 (`dispute_open`), a session's
 * sitting escrow a 409 (`settle_first`).
 */
export async function cancelProjectRow(
	actor: ReadActor & { accessToken: string },
	input: CancelProject,
): Promise<WriteOutcome<ProjectCancelled>> {
	const db = projectsDb(actor);
	const projectId = await resolveProject(db, input.projectId);
	if (!projectId) return null;

	const leaked = await screenStatusReason(actor, projectId, input.reason);
	if (leaked) return { refusal: leaked };
	const { data, error } = await db.rpc("cancel_project", {
		p_project_id: projectId,
		p_tiers: input.tiers,
		p_reason: input.reason ?? null,
	});
	if (error) return { refusal: settlementRefusal(error, "tiers") };
	return { data: toProjectCancelled((data ?? {}) as Record<string, unknown>) };
}
// #endregion

// #region Completing and reopening an engagement (EX1, Decision #546)
/** The notice a completed engagement answers with. */
export function projectCompletedMessage(completed: ProjectCompleted): string {
	const noun = completed.kind === "service" ? "Service" : "Project";
	if (completed.ticketsClosed === 0) return `${noun} completed — its reviews are open.`;
	const tickets = completed.ticketsClosed === 1
		? "1 unfunded ticket"
		: `${completed.ticketsClosed} unfunded tickets`;
	return `${noun} completed — ${tickets} closed, and its reviews are open.`;
}

/** The notice a reopened engagement answers with. */
export function projectReopenedMessage(reopened: ProjectReopened): string {
	const noun = reopened.kind === "service" ? "Service" : "Project";
	return `${noun} reopened — add and fund new work to extend it.`;
}

const COMPLETE_BLOCKS: readonly ProjectCompleteBlocked[] = [
	"ended",
	"draft",
	"sessions",
	"dispute",
	"sittings",
	"settling",
	"held",
];

/**
 * Map `projects.preview_project_complete`'s answer onto {@link ProjectCompletePreview}. An unknown
 * `blocked` word is not trusted as a reason, and a preview naming none is completable only when the
 * function says so — exported for its tests.
 */
export function toProjectCompletePreview(payload: Record<string, unknown>): ProjectCompletePreview {
	const blocked = COMPLETE_BLOCKS.find((b) => b === payload.blocked) ?? null;
	return {
		kind: payload.kind === "service" ? "service" : "project",
		completable: payload.completable === true && blocked === null,
		blocked,
		ticketsToClose: cents(payload.tickets_to_close),
		stagesToClose: cents(payload.stages_to_close),
	};
}

/** Map `projects.complete_project`'s answer onto {@link ProjectCompleted} — exported for its tests. */
export function toProjectCompleted(payload: Record<string, unknown>): ProjectCompleted {
	return {
		status: "completed",
		kind: payload.kind === "service" ? "service" : "project",
		ticketsClosed: cents(payload.tickets_closed),
		stagesClosed: cents(payload.stages_closed),
	};
}

/**
 * Read what completing an engagement closes, through `projects.preview_project_complete`. The
 * function checks review authority itself (a 403 for anyone else, the provider included).
 */
export async function previewProjectCompleteRow(
	actor: ReadActor & { accessToken: string },
	input: PreviewProjectComplete,
): Promise<WriteOutcome<ProjectCompletePreview>> {
	const db = projectsDb(actor);
	const projectId = await resolveProject(db, input.projectId);
	if (!projectId) return null;

	const { data, error } = await db.rpc("preview_project_complete", { p_project_id: projectId });
	if (error) return { refusal: settlementRefusal(error, "projectId") };
	return { data: toProjectCompletePreview((data ?? {}) as Record<string, unknown>) };
}

/**
 * Complete an engagement through `projects.complete_project`: refused while anything is held or
 * reserved (409 `settle_first`) or a dispute stands (409 `dispute_open`); otherwise the open,
 * unfunded work closes and the engagement reads `completed`.
 */
export async function completeProjectRow(
	actor: ReadActor & { accessToken: string },
	input: CompleteProject,
): Promise<WriteOutcome<ProjectCompleted>> {
	const db = projectsDb(actor);
	const projectId = await resolveProject(db, input.projectId);
	if (!projectId) return null;

	const leaked = await screenStatusReason(actor, projectId, input.reason);
	if (leaked) return { refusal: leaked };
	const { data, error } = await db.rpc("complete_project", {
		p_project_id: projectId,
		p_reason: input.reason ?? null,
	});
	if (error) return { refusal: settlementRefusal(error, "projectId") };
	return { data: toProjectCompleted((data ?? {}) as Record<string, unknown>) };
}

/** Reopen a completed engagement through `projects.reopen_project` (`completed → active`). */
export async function reopenProjectRow(
	actor: ReadActor & { accessToken: string },
	input: ReopenProject,
): Promise<WriteOutcome<ProjectReopened>> {
	const db = projectsDb(actor);
	const projectId = await resolveProject(db, input.projectId);
	if (!projectId) return null;

	const leaked = await screenStatusReason(actor, projectId, input.reason);
	if (leaked) return { refusal: leaked };
	const { data, error } = await db.rpc("reopen_project", {
		p_project_id: projectId,
		p_reason: input.reason ?? null,
	});
	if (error) return { refusal: settlementRefusal(error, "projectId") };
	const raw = (data ?? {}) as Record<string, unknown>;
	return { data: { status: "active", kind: raw.kind === "service" ? "service" : "project" } };
}
// #endregion
