import { z } from "zod";
import { FileCategory } from "../files/categories.ts";
import {
	StageAssignmentMode,
	TicketIntensity,
	TicketPriority,
	TicketStatus,
	TicketUnitPriceCents,
	TicketWorkloadIntensity,
} from "./board.ts";
import { CreateCategory } from "../org/standing.ts";
import { IpOwnershipMode } from "./create.ts";
import { StageAssignmentStatus, StageCapacity } from "./setup.ts";

/**
 * projects rows — the Zod mirror of the four delivery tables in `00000015_tables_projects.sql`:
 * `projects.project_stages`, `projects.tickets`, `projects.stage_assignments` and
 * `projects.stage_submissions` (PROJECT_MANAGEMENT_COMPLETENESS audit §5.5, PM-WP10). The board,
 * setup and submission view models are projections over these rows.
 *
 * Row shapes assert only what the table asserts: a column with no CHECK is a plain value here, and a
 * CHECK is spelled the same way on both sides. `projects-tables.contract.test.ts` holds every schema
 * to the migration, column for key.
 */

// #region Primitives
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = z.string().regex(UUID_RE, "Expected a UUID.");
/** An ISO timestamp string as returned by PostgREST. */
const timestamp = z.string();
/** A non-negative price in minor units (the stage price CHECKs). */
const priceCents = z.number().int().min(0);
// #endregion

// #region Enums (mirror the Postgres enum types)
/**
 * `stage_status`: a stage's SETTLEMENT record, the money doors' alone (PM-S3; audit X19): `open`,
 * `assigned`, `in_progress`, `paid` and `cancelled` are written by the definer doors that staff, fund,
 * settle and cancel a stage, and `projects.fn_guard_stage_status` refuses a client's direct write.
 * `submitted`, `approved` and `revisions` are reserved: kept in the enum, never written, never
 * dropped. What a stage shows is its display status, derived from its work ({@link ./stage-status.ts}).
 */
export const StageStatus = z.enum([
	"open",
	"assigned",
	"in_progress",
	"submitted",
	"approved",
	"revisions",
	"paid",
	"cancelled",
]);
export type StageStatus = z.infer<typeof StageStatus>;

/** `start_trigger_type`: what starts a stage's clock. */
export const StageStartTrigger = z.enum([
	"fixed_date",
	"on_project_start",
	"on_hire_confirmed",
	"dependent_on_stage",
]);
export type StageStartTrigger = z.infer<typeof StageStartTrigger>;

/** `project_stages.file_duration_mode` (its column CHECK). */
export const StageFileDurationMode = z.enum(["fixed_deadline", "relative_duration", "no_due_date"]);
export type StageFileDurationMode = z.infer<typeof StageFileDurationMode>;

/** `payment_status`: a ticket's escrow state. A refund writes `unpaid`; `refunded` has no writer. */
export const TicketPaymentStatus = z.enum([
	"unpaid",
	"needs_funding",
	"escrow_funded",
	"partially_released",
	"released",
	"refunded",
]);
export type TicketPaymentStatus = z.infer<typeof TicketPaymentStatus>;

/** `assignment_type`: who holds a seat, a freelancer or a team. */
export const StageAssigneeType = z.enum(["freelancer", "team"]);
export type StageAssigneeType = z.infer<typeof StageAssigneeType>;

/**
 * `stage_submissions.status` as STORED (`stage_submissions_status_check`). The view model's
 * `SubmissionStatus` says `revision_requested` for the stored `revisions_requested`, through one
 * mapper (PRODUCT_MANAGEMENT §3.7).
 */
export const StoredSubmissionStatus = z.enum([
	"draft",
	"pending_review",
	"accepted",
	"revisions_requested",
]);
export type StoredSubmissionStatus = z.infer<typeof StoredSubmissionStatus>;
// #endregion

// #region projects.project_stages
/** A stage's opaque route slug (`ck_project_stages_slug_shape`, Decision #88). */
export const STAGE_SLUG_RE = /^stg-[23456789abcdefghjkmnopqrstuvwxyz]{10}$/;
/** A ticket's opaque route slug (`ck_tickets_slug_shape`, Decision #88). */
export const TICKET_SLUG_RE = /^tkt-[23456789abcdefghjkmnopqrstuvwxyz]{10}$/;

/**
 * A row of `projects.project_stages`. `capacity` and `seatCount` are one fact stated twice: a
 * `limited` stage has a count and an `unlimited` one has none (`ck_project_stages_seat_count`). Stage
 * order is the execution sequence, one stage per `sortOrder` within a project.
 */
export const ProjectStageRowSchema = z
	.object({
		id: uuid,
		projectId: uuid,
		name: z.string(),
		slug: z.string().regex(STAGE_SLUG_RE),
		/** The rich-text brief; {@link descriptionText} is its flattened search text. */
		description: z.unknown(),
		descriptionText: z.string(),
		sortOrder: z.number().int(),
		status: StageStatus,
		fileUploadRequired: z.boolean(),
		allowedFileKinds: z.array(z.string()),
		defaultTasks: z.unknown(),
		skills: z.array(z.string()).nullable(),
		seatLimit: z.number().int().positive().nullable(),
		parallel: z.boolean(),
		ndaOverride: z.boolean(),
		allowedFileCategories: z.array(FileCategory).nullable(),
		allowedFileExtensions: z.array(z.string()),
		unitPriceCents: priceCents.nullable(),
		/** The tier a ticket starts at; on a locked stage the one it runs at (Decision #417). */
		defaultIntensity: TicketIntensity,
		/** The intensity and price are a fixed-intensity service's terms (Decision #417). */
		intensityLocked: z.boolean(),
		lowPriceCents: priceCents.nullable(),
		highPriceCents: priceCents.nullable(),
		createCategory: CreateCategory.nullable(),
		milestone: z.string(),
		startTriggerType: StageStartTrigger,
		fixedStartDate: timestamp.nullable(),
		startDependencyStageId: uuid.nullable(),
		startDependencyLagDays: z.number().int().nullable(),
		hireTriggerActive: z.boolean(),
		fileRevisionsAllowed: z.number().int().min(0).nullable(),
		extraRevisionPriceCents: priceCents.nullable(),
		revisionsUsed: z.number().int().min(0),
		fileDurationMode: StageFileDurationMode.nullable(),
		fileDurationDays: z.number().int().nullable(),
		fileDueDate: timestamp.nullable(),
		sessionDurationMinutes: z.number().int().nullable(),
		sessionCount: z.number().int().nullable(),
		sessionPreferredDays: z.array(z.string()).nullable(),
		sessionEndDate: timestamp.nullable(),
		ipOwnershipOverride: IpOwnershipMode.nullable(),
		ndaRequired: z.boolean().nullable(),
		createdAt: timestamp,
		completedAt: timestamp.nullable(),
		/**
		 * The stage clock (PM-WP4a): when the first ticket on the stage entered work. Stamped once and
		 * derived — a client cannot write it — and the Fair Exit floor measures elapsed time from it.
		 */
		startedAt: timestamp.nullable(),
		/**
		 * When the stage opened for work (PM-D7b, Decision #608). A stage that waits for another is
		 * closed to work until it is set; every other stage is open, and publish stamps it. Set once and
		 * derived: only the opening doors write it.
		 */
		openedAt: timestamp.nullable(),
		archivedAt: timestamp.nullable(),
		ipMode: IpOwnershipMode.nullable(),
		assignmentMode: StageAssignmentMode,
		/** The stage's hard cap on summed Workload Intensity; `null` is uncapped. */
		maxConcurrentIntensity: z.number().nullable(),
		chainReaction: z.boolean(),
		capacity: StageCapacity,
		seatCount: z.number().int().min(1).max(99).nullable(),
	})
	.refine((row) => (row.capacity === "limited") === (row.seatCount !== null), {
		message: "A limited stage has a seat count, and an unlimited one has none.",
		path: ["seatCount"],
	});
export type ProjectStageRow = z.infer<typeof ProjectStageRowSchema>;
// #endregion

// #region projects.tickets
/**
 * A row of `projects.tickets`. `workloadIntensity` is the stored $W_i$, the Difficulty Multiplier alone
 * (Decision #338, ruling P4) or what a client raised it to in answer to a workload report, and the
 * figure `projects.check_ticket_capacity` sums: a number, strictly
 * positive, not the {@link TicketIntensity} enum the composer offers. `unitPriceCents` `null` inherits
 * the stage price.
 */
export const TicketRowSchema = z.object({
	id: uuid,
	projectId: uuid,
	currentStageId: uuid.nullable(),
	currentAssigneeId: uuid.nullable(),
	/**
	 * The live-seat holder a manual stage's client pinned the ticket to (Decision #547): a reservation
	 * the freelancer accepts by claiming, which clears it. Nothing is held while it is set.
	 */
	pinnedAssigneeId: uuid.nullable(),
	slug: z.string().regex(TICKET_SLUG_RE),
	ownerUserId: uuid.nullable(),
	title: z.string(),
	/** The rich-text body; {@link textDescription} is its flattened search text. */
	description: z.unknown(),
	textDescription: z.string(),
	status: TicketStatus,
	priority: TicketPriority,
	attachmentCount: z.number().int(),
	/** `[{ stage_id, order }]`. */
	requiredStages: z.unknown(),
	tasks: z.unknown(),
	dueDate: timestamp.nullable(),
	workloadIntensity: TicketWorkloadIntensity,
	paymentStatus: TicketPaymentStatus,
	unitPriceCents: TicketUnitPriceCents,
	totalAmountPaid: z.number().int().min(0),
	/** Manual order, honoured only in the backlog lane. */
	sortOrder: z.number().int().nullable(),
	claimedAt: timestamp.nullable(),
	/**
	 * The claimant's own estimate of when they will deliver (Decision #597 (B), PM-WP5b): an optional
	 * date given at claim, after it, shown to the client and fixed until PM-WP6's agreement door. A new
	 * claim or the claimant's removal clears it.
	 */
	estimatedDeliveryAt: timestamp.nullable(),
	/**
	 * The date proposal waiting on a claimed ticket (PM-WP6; Decision #596 (b), (c)): the date, the stage
	 * whose date it moves (`null` on a ticket dated as a whole), who proposed it, when, and their note
	 * (500 characters at most). Written only by `projects.propose_ticket_due_date`, cleared by
	 * `projects.answer_ticket_due_date` or when the ticket leaves work; whole or absent
	 * (`ck_tickets_due_date_proposal_whole`).
	 */
	dueDateProposed: z.string().nullable(),
	dueDateProposedStageId: uuid.nullable(),
	dueDateProposedBy: uuid.nullable(),
	dueDateProposedAt: timestamp.nullable(),
	dueDateProposedNote: z.string().max(500).nullable(),
	hiddenUntil: timestamp.nullable(),
	/** The open workload report suspending this ticket. */
	workloadReportId: uuid.nullable(),
	/**
	 * When a ticket with history left the board (PM-WP4b; Decision #338, ruling P2 (b)): it is never
	 * deleted, it is archived after its money settles. An archived ticket is completed or cancelled
	 * (`ck_tickets_archived_terminal`), and every board reader leaves it out.
	 */
	archivedAt: timestamp.nullable(),
	createdAt: timestamp,
	updatedAt: timestamp,
});
export type TicketRow = z.infer<typeof TicketRowSchema>;
// #endregion

// #region projects.stage_assignments
/**
 * A row of `projects.stage_assignments`: one seat on a stage, held by a freelancer or a team. A taken
 * seat is never deleted nor returned to `declined` / `pending_funding`.
 */
export const StageAssignmentRowSchema = z.object({
	id: uuid,
	projectStageId: uuid,
	assigneeType: StageAssigneeType,
	freelancerProfileId: uuid.nullable(),
	teamId: uuid.nullable(),
	assignedBy: uuid,
	isClientManaged: z.boolean(),
	status: StageAssignmentStatus,
	/** When the seat ended (`completed` · `released` · `cancelled`); stamped by the trigger (#487). */
	endedAt: timestamp.nullable(),
	/**
	 * When the Standing sweep recorded this seat's completed stage against its CREATE category
	 * (`org.fn_record_settled_mastery`, PM-WP5b): once per seat; `null` until then and on an untyped stage.
	 */
	masteryRecordedAt: timestamp.nullable(),
	createdAt: timestamp,
});
export type StageAssignmentRow = z.infer<typeof StageAssignmentRowSchema>;
// #endregion

// #region projects.stage_submissions
/**
 * A row of `projects.stage_submissions`: one reviewable delivery against a ticket in a stage.
 * `number` is the per-stage ordinal ("Submission 3"); `revisionOf` points at the submission it redoes.
 */
export const StageSubmissionRowSchema = z.object({
	id: uuid,
	projectStageId: uuid,
	ticketId: uuid,
	submittedBy: uuid,
	notes: z.string().nullable(),
	createdAt: timestamp,
	title: z.string(),
	status: StoredSubmissionStatus,
	description: z.unknown(),
	checkedItemIds: z.unknown(),
	number: z.number().int().nullable(),
	reviewedBy: uuid.nullable(),
	reviewedAt: timestamp.nullable(),
	feedback: z.unknown().nullable(),
	revisionOf: uuid.nullable(),
	updatedAt: timestamp,
	/**
	 * When it was sent for review; `null` while a draft. A deadline bonus is met when the submission
	 * later approved was sent before its escrow's `bonusDeadlineAt` (Decision #468 (A), FBP DB13).
	 */
	sentAt: timestamp.nullable(),
});
export type StageSubmissionRow = z.infer<typeof StageSubmissionRowSchema>;
// #endregion

// #region projects.invitation_mail
/**
 * A row of `projects.invitation_mail` (PROJECTS NO1): the one mail an email invitation to an address
 * with no verified account is owed. It names the invitation and copies neither its address nor its
 * token. `claimedAt` is the sender's five-minute lease; `failedAt` marks a fifth refused attempt.
 */
export const InvitationMailRowSchema = z.object({
	id: uuid,
	invitationId: uuid,
	attempts: z.number().int().nonnegative(),
	claimedAt: timestamp.nullable(),
	sentAt: timestamp.nullable(),
	failedAt: timestamp.nullable(),
	createdAt: timestamp,
});
export type InvitationMailRow = z.infer<typeof InvitationMailRowSchema>;
// #endregion

// #region projects.cohort_seat_mail
/**
 * A row of `projects.cohort_seat_mail` (MK-61, Decision #752): one address a buyer sent their seat link
 * to. `channel` `email` is a mail owed to an address no verified account holds, which holds the
 * address only until it is sent or fails; `in_app` is an account holder told in-app (`sentAt`), or one
 * who could not claim and was told nothing (`failedAt`). `emailHash` (SHA-256 of the lower-cased
 * address) is what the once-per-14-days rule and the ten-a-link cap count.
 */
export const CohortSeatMailRowSchema = z.object({
	id: uuid,
	inviteId: uuid,
	cohortId: uuid,
	channel: z.enum(["email", "in_app"]),
	email: z.string().max(160).nullable(),
	emailHash: z.string().regex(/^[0-9a-f]{64}$/),
	attempts: z.number().int().nonnegative(),
	claimedAt: timestamp.nullable(),
	sentAt: timestamp.nullable(),
	failedAt: timestamp.nullable(),
	createdAt: timestamp,
});
export type CohortSeatMailRow = z.infer<typeof CohortSeatMailRowSchema>;
// #endregion

// #region projects.fair_exit_windows
/** The tiers a Fair Exit settles at: the freelancer's share of each held escrow, in percent. */
export const FAIR_EXIT_TIERS = [0, 25, 50, 75, 100] as const;
/** One of {@link FAIR_EXIT_TIERS} (`fair_exit_windows.chosen_tier` / `.tier`). */
export const FairExitTier = z.union([
	z.literal(0),
	z.literal(25),
	z.literal(50),
	z.literal(75),
	z.literal(100),
]);
export type FairExitTier = z.infer<typeof FairExitTier>;

/** The floors the server derives (`projects.fn_fair_exit_floor`, `finance-model.md` §3). */
export const FairExitFloorTier = z.union([z.literal(0), z.literal(50), z.literal(100)]);
export type FairExitFloorTier = z.infer<typeof FairExitFloorTier>;

/**
 * Why a ticket's floor is what it is (`projects.fn_fair_exit_floor`): the elapsed share of the stage's
 * span, a submission, nothing delivered, or a prepaid escrow nobody claimed (refunded whole, no window).
 */
export const FairExitFloorBasis = z.enum([
	"elapsed_under_25",
	"elapsed_mid",
	"elapsed_over_75",
	"final_submission",
	"accepted_submission",
	"submission_on_file",
	"nothing_delivered",
	"unclaimed_prepaid",
]);
export type FairExitFloorBasis = z.infer<typeof FairExitFloorBasis>;

/** Which exit opened a window. */
export const FairExitKind = z.enum(["stage", "ticket", "project"]);
export type FairExitKind = z.infer<typeof FairExitKind>;

/** A contest window's state (Decision #594): open, contested (its dispute settles it) or settled. */
export const FairExitWindowStatus = z.enum(["open", "contested", "settled"]);
export type FairExitWindowStatus = z.infer<typeof FairExitWindowStatus>;

/** How a window settled: when it closed, through its dispute, or by fact (the escrow left `held` first). */
export const FairExitSettledBy = z.enum(["window", "dispute", "fact"]);
export type FairExitSettledBy = z.infer<typeof FairExitSettledBy>;

/**
 * One `projects.fair_exit_windows` row (PM-WP4a, Decision #594): the contest window a Fair Exit opens
 * on each escrow it ends. `tier` is what it settles at, the higher of the client's `chosenTier` and
 * the `floorTier`. Written only by the projects definers; clients read it through
 * `projects.ticket_fair_exit_state`.
 */
export const FairExitWindowRowSchema = z.object({
	id: uuid,
	escrowId: uuid,
	ticketId: uuid,
	stageId: uuid,
	exitKind: FairExitKind,
	chosenTier: FairExitTier,
	floorTier: FairExitFloorTier,
	basis: FairExitFloorBasis.exclude(["unclaimed_prepaid"]),
	tier: FairExitTier,
	openedBy: uuid.nullable(),
	openedAt: timestamp,
	endsAt: timestamp,
	status: FairExitWindowStatus,
	disputeId: uuid.nullable(),
	contestedAt: timestamp.nullable(),
	settledAt: timestamp.nullable(),
	settledBy: FairExitSettledBy.nullable(),
});
export type FairExitWindowRow = z.infer<typeof FairExitWindowRowSchema>;
// #endregion
