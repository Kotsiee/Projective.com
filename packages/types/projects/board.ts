import { z } from "zod";
import { ContextType } from "../auth/mod.ts";
import { CreateCategory } from "../org/standing.ts";
import { FundingAskSchema, FundingRollupSchema, FundingStatusSchema } from "../finance/funding.ts";
import { currencyExponent } from "../finance/wallet.ts";
import { EngagementKind, ProjectFormat, ProjectPartySchema, ProjectStatus } from "./summary.ts";
import { CHAIN_REACTION_DEFAULT, ProjectStructure } from "./setup.ts";
import { StageActivity } from "./detail.ts";
import { FileItemSchema } from "./files.ts";
import { LegalCommitStampSchema } from "../legal/acceptance.ts";
import { SubmissionTreeNodeSchema } from "./submissions.ts";
import { StageDisplaySchema } from "./stage-status.ts";
import { BoardWorkloadReportSchema } from "./workload.ts";
import {
	isWorkLockedStatus,
	isWorkStatus,
	WORK_LOCKED_STATUSES,
	WORK_STATUSES,
} from "./work-status.ts";
import { LinkedProjectRefSchema } from "./linked.ts";
import { MAX_TICKET_ATTACHMENTS, TicketAttachmentSchema } from "./ticket-files.ts";

/**
 * projects.board — the Zod SSOT for the Kanban board read (`/projects/[projectId]/board`, the
 * project-level pipeline) and the stage-level Tasks board (`/projects/[projectId]/[channelId]/tasks`),
 * plus the ticket-creation payload the 2-panel modal submits.
 *
 * Two board shapes share one contract, discriminated by {@link BoardKind}:
 *  - **project** — columns are `New` (the backlog) + each `[Stage]` + `Completed`; a card (ticket)
 *    flows through the stages. Stage columns can be reordered (workflow sequence); the bookends cannot.
 *  - **stage** — columns are the ticket STATUS lanes; columns are fixed.
 *
 * Board columns map 1:1 to the canonical `ticket_status` enum (root CLAUDE.md §5 · PRODUCT_MANAGEMENT
 * §5.2 — no bespoke statuses). The product board labels `backlog` as **New** and `todo` as **Ready**,
 * folds `claimed` into the **In Progress** column, and treats `cancelled`/`reported_hidden` as card
 * OVERLAYS, never columns (see the {@link TicketStatus} vs {@link TicketColumnStatus} split, and root
 * CLAUDE.md §8 Decision #35 for the display-label reconciliation).
 *
 * Like the sibling projects reads this is a READ projection, not a table row — the fat
 * {@link ProjectBackendService} DERIVES it deterministically from the resolved `ProjectDetail` while
 * `PROJECTS_BACKEND_LIVE` is off; the live path (RLS-scoped `projects.tickets` / `project_stages`,
 * `projects.move_ticket` / `reorder_stages` RPCs) slots in behind the same gate with no shape churn. No
 * DB migration lands with it. Only enum/array/string/number/boolean primitives are used so the schema
 * stays stable across Zod majors (matching the sibling projects schemas).
 */

// #region Ticket status vocabulary (canonical `ticket_status`)
/** The canonical `projects.ticket_status` enum (0007_projects_tables.sql), verbatim. */
export const TicketStatus = z.enum([
	"backlog",
	"todo",
	"claimed",
	"in_progress",
	"in_review",
	"completed",
	"cancelled",
	"reported_hidden",
]);
export type TicketStatus = z.infer<typeof TicketStatus>;

/**
 * The FIVE board columns a stage-level Tasks board renders — the `ticket_status` values that are lanes
 * (0121_kanban_sync.sql mapping: New=backlog · Ready=todo · In Progress=in_progress[+claimed] · Review=
 * in_review · Completed=completed). `cancelled` and `reported_hidden` are card overlays, not columns.
 */
export const TicketColumnStatus = z.enum([
	"backlog",
	"todo",
	"in_progress",
	"in_review",
	"completed",
]);
export type TicketColumnStatus = z.infer<typeof TicketColumnStatus>;

/** The ordered status columns (left → right) for a stage-level board. */
export const TICKET_STATUS_COLUMNS: readonly TicketColumnStatus[] = [
	"backlog",
	"todo",
	"in_progress",
	"in_review",
	"completed",
];

/**
 * Map any `ticket_status` to the board column it belongs in: `claimed` folds into **In Progress**, and
 * the non-column states (`cancelled`/`reported_hidden`) surface in the **New** (backlog) column as an
 * overlay. Pure — shared by the backend fixtures and the feature model (single source of truth).
 */
export function ticketColumnStatus(status: TicketStatus): TicketColumnStatus {
	switch (status) {
		case "todo":
			return "todo";
		case "claimed":
		case "in_progress":
			return "in_progress";
		case "in_review":
			return "in_review";
		case "completed":
			return "completed";
		default:
			return "backlog"; // backlog · cancelled · reported_hidden
	}
}

/** Card urgency — a small derived signal for the card chrome (not a `ticket_status`). */
export const TicketPriority = z.enum(["low", "normal", "high", "urgent"]);
export type TicketPriority = z.infer<typeof TicketPriority>;
// #endregion

// #region Workload intensity (the Architect's Override)
/**
 * A ticket's **intensity** in one stage (PRODUCT_SPEC §The Weighting Engine): one choice, read on two
 * separate axes. Its **capacity** draw is the Difficulty Multiplier ({@link WORKLOAD_MULTIPLIER}) —
 * $W_{ticket} = \text{DifficultyMultiplier}$, the CREATE category playing no part (Decision #338,
 * ruling P4). Its **price** is the stage's tier price ({@link stageCostCents}): the Standard rate
 * scaled by {@link INTENSITY_PRICE_MULTIPLIER}, or the seller's own tier price. The client picks it per
 * stage, unless the stage came from a service sold at one fixed intensity
 * ({@link BoardStageRef.intensityLocked}).
 */
export const TicketIntensity = z.enum(["low", "standard", "high"]);
export type TicketIntensity = z.infer<typeof TicketIntensity>;

/**
 * The capacity multipliers — the $W_i$ one ticket draws in a stage at each intensity, verbatim from
 * PRODUCT_SPEC §The Architect's Override. What the caps are summed on; never a price.
 */
export const WORKLOAD_MULTIPLIER: Record<TicketIntensity, number> = {
	low: 0.5,
	standard: 1,
	high: 2,
};

/**
 * The price multipliers — what one ticket costs at each intensity, as a share of the stage's
 * Standard rate (PRODUCT_SPEC §The Weighting Engine, Intensity pricing). A seller selling tiered
 * intensity may set their own Low and High prices instead ({@link BoardStageRef.lowPriceCents}).
 * Mirrored in SQL by `projects.fn_intensity_price_multiplier`.
 */
export const INTENSITY_PRICE_MULTIPLIER: Record<TicketIntensity, number> = {
	low: 0.75,
	standard: 1,
	high: 1.5,
};

/** Human labels for the three multipliers. */
export const TICKET_INTENSITY_LABEL: Record<TicketIntensity, string> = {
	low: "Low",
	standard: "Standard",
	high: "High",
};

/**
 * A one-line explanation of what picking this multiplier commits the client to — shown beside the
 * control, because the choice moves both the freelancer's capacity ledger and the ticket's price.
 */
export const TICKET_INTENSITY_HINT: Record<TicketIntensity, string> = {
	low: "A lighter pass: half a standard unit of a freelancer's capacity, at the stage's Low price.",
	standard: "The stage's normal unit of work and capacity, at its Standard price.",
	high: "Demanding work: two units of a freelancer's capacity, at the stage's High price.",
};

/** Why an intensity and its price read as text: the seller sells this stage at one fixed intensity. */
export const LOCKED_INTENSITY_HINT =
	"Fixed by the service provider: this stage is sold at one intensity and price, so a ticket cannot change either.";

/**
 * The $W_i$ a ticket consumes in one stage — the figure the capacity caps are summed on. The Difficulty
 * Multiplier alone (Decision #338, ruling P4): the stage's CREATE category is a label and weighs nothing.
 */
export function workloadIntensity(intensity: TicketIntensity): number {
	return WORKLOAD_MULTIPLIER[intensity];
}

/** The seller's pricing terms for one stage, as {@link stageCostCents} reads them. */
export interface StageTierTerms {
	/** The stage is sold at one fixed intensity and price ({@link BoardStageRef.intensityLocked}). */
	intensityLocked?: boolean;
	lowPriceCents?: number | null;
	highPriceCents?: number | null;
}

/**
 * What one stage of a ticket costs at an intensity, in minor units — the ONE price rule, mirrored in
 * SQL by `projects.fn_ticket_stage_price` so the composer quotes what an escrow holds, and pinned to it
 * by `stage-own-price.test.ts`. `unitPriceCents` is the STAGE's rate: every stage holds escrow at its
 * own price, and a ticket carries no price of its own (Decision #338 ruling P6; Decision #598).
 *
 *  - A **locked** stage costs its rate exactly: the seller sold it at one intensity and price.
 *  - Otherwise the seller's own Low / High price wins where set, and the rate (the Standard price)
 *    scaled by {@link INTENSITY_PRICE_MULTIPLIER} answers the rest.
 *
 * `null` (a stage that has not priced its tickets) is never 0 — an unknown price and a free stage are
 * different facts and the footer must not conflate them.
 */
export function stageCostCents(
	unitPriceCents: number | null,
	intensity: TicketIntensity,
	terms?: StageTierTerms | null,
): number | null {
	if (terms?.intensityLocked === true) return unitPriceCents;
	if (intensity === "low" && typeof terms?.lowPriceCents === "number") return terms.lowPriceCents;
	if (intensity === "high" && typeof terms?.highPriceCents === "number") return terms.highPriceCents;
	if (unitPriceCents === null) return null;
	return Math.round(unitPriceCents * INTENSITY_PRICE_MULTIPLIER[intensity]);
}

/**
 * A Pipeline listing's per-ticket price range in minor units, as each ticket is charged: its Low and
 * High prices ({@link stageCostCents} on the Standard price, so `round(standard × 0.75)` and
 * `round(standard × 1.5)`, what `projects.fn_ticket_stage_price` holds in escrow) when it sells
 * tiered intensity, else its one Standard price at both ends. The ONE pipeline range (Decision #338,
 * ruling P5 (e)): the editor's hint, the console row, the explore card and the `/view` lane all read
 * it, so none of them quotes a figure the escrow will not hold.
 */
export function pipelineRange(
	standardMinor: number,
	tiered: boolean,
): { low: number; high: number } {
	if (!tiered) return { low: standardMinor, high: standardMinor };
	return {
		low: stageCostCents(standardMinor, "low") ?? standardMinor,
		high: stageCostCents(standardMinor, "high") ?? standardMinor,
	};
}

/**
 * Format minor units in the engagement's currency (`£1,240`, `$99.50` when the minor part is
 * significant). The currency is required: a defaulted one printed every GBP ticket in dollars.
 */
export function formatTicketMoney(minor: number, currency: string): string {
	const exponent = currencyExponent(currency);
	const factor = 10 ** exponent;
	const digits = minor % factor === 0 ? 0 : exponent;
	return new Intl.NumberFormat("en-US", {
		style: "currency",
		currency,
		minimumFractionDigits: digits,
		maximumFractionDigits: digits,
	}).format(minor / factor);
}
// #endregion

// #region Ticket contents (task list · attachments · audit log)
/**
 * One line on a ticket's (or a stage's) task list.
 *
 * A task list is STRUCTURAL: the client writes it, orders it and owns it, because it is part of what
 * the ticket asks for. Completion, though, is a delivery claim, so it is never made from the ticket
 * surface — a step is ticked off at the SUBMISSION level, where the work that satisfies it is
 * attached and reviewable. {@link done} is therefore read-only wherever a ticket is read or composed.
 */
export const TicketTaskSchema = z.object({
	id: z.string().min(1).max(80),
	text: z.string().min(1).max(240),
	done: z.boolean(),
	/**
	 * Who ticked this step off, in the order they did.
	 *
	 * Plural because a step can be satisfied by more than one submission — two freelancers working a
	 * band in parallel both contribute to the same line. Carried on the task rather than looked up
	 * from the submission log so the checklist can render the faces beside the step without the
	 * reader leaving for another tab, and so a step whose submission was later reorganised still
	 * records who did it.
	 */
	completedBy: z.array(ProjectPartySchema).max(8).default([]),
});
export type TicketTask = z.infer<typeof TicketTaskSchema>;

/** What a {@link TicketHistoryEntry} records — drives its glyph and tone. */
export const TicketHistoryKind = z.enum([
	"created",
	"status",
	"stage",
	"assigned",
	"edited",
	"attachment",
	"submission",
	"intensity",
	"priority",
	"due",
	/** An automatic funding act — auto-fund queued, held, basketed or sent for approval (PRODUCT_SPEC §Escrow, Wallets & Finance #4). */
	"funding",
	/** A standalone project was created linked to this ticket (`spawned_project`, Decision #678). */
	"linked_project",
]);
export type TicketHistoryKind = z.infer<typeof TicketHistoryKind>;

/** One entry in the ticket's chronological audit log (`projects.ticket_history`). */
export const TicketHistoryEntrySchema = z.object({
	id: z.string().min(1).max(80),
	kind: TicketHistoryKind,
	/** Who acted; `null` for a system transition. */
	actor: ProjectPartySchema.nullable(),
	/** The headline — "Moved to Review", "Raised intensity to High". */
	summary: z.string().min(1).max(200),
	/** Optional supporting line (the diff, the reason). */
	detail: z.string().max(400).nullable(),
	at: z.string(),
	dateLabel: z.string().max(28),
	/**
	 * Whether the acting viewer has not yet seen this event. Drives the footer's unread counter and
	 * the History rail's marker — a per-viewer fact, so it is resolved server-side rather than
	 * inferred from a timestamp the client would have to compare against a clock it does not own.
	 */
	unread: z.boolean().default(false),
	/**
	 * The tree path this event points at, when following it means going somewhere. A `submission`
	 * event carries its unit's path so clicking the entry can open the Submissions tab AT that unit;
	 * an event with nowhere to go carries `[]`.
	 */
	targetPath: z.array(z.string().max(120)).max(12).default([]),
});
export type TicketHistoryEntry = z.infer<typeof TicketHistoryEntrySchema>;

/**
 * The files delivered under one node of a ticket's submission tree, keyed by that node's segment
 * path. An array of `{path, files}` rather than a keyed record, so the schema stays on the
 * primitive-only footing the sibling projects schemas hold to.
 */
export const TicketSubmissionFilesSchema = z.object({
	path: z.array(z.string().max(120)),
	files: z.array(FileItemSchema),
});
export type TicketSubmissionFiles = z.infer<typeof TicketSubmissionFilesSchema>;
// #endregion

// #region Ticket finance (the itemised money trail)
/**
 * What one line of a ticket's money trail records. These are the movements the escrow engine
 * actually performs (PRODUCT_SPEC §Escrow Lifecycle · `finance.escrows`/`transactions`), not a
 * presentation vocabulary: `hold` when a claim locks the client's funds, `release` when an accepted
 * submission pays the freelancer, `fee` the platform's 5% cut, `refund` a returned hold, and
 * `adjustment` an intensity or scope change that re-prices an existing hold.
 */
export const TicketPaymentKind = z.enum(["hold", "release", "fee", "refund", "adjustment"]);
export type TicketPaymentKind = z.infer<typeof TicketPaymentKind>;

/** Where a movement has got to. `held` funds are committed but not yet anybody's. */
export const TicketPaymentState = z.enum(["pending", "held", "settled", "failed"]);
export type TicketPaymentState = z.infer<typeof TicketPaymentState>;

/** One row of the Finances tab's transaction/payment audit history. */
export const TicketPaymentEntrySchema = z.object({
	id: z.string().min(1).max(80),
	kind: TicketPaymentKind,
	state: TicketPaymentState,
	/** The movement in words — "Escrow held on claim", "Platform fee". */
	label: z.string().min(1).max(160),
	/** Signed minor units: positive into escrow / the freelancer, negative back out. */
	amountCents: z.number().int(),
	/** The stage this movement belongs to, when it is stage-scoped; `null` for ticket-level rows. */
	stageId: z.string().max(80).nullable(),
	/** The counterparty, when a person is on the other end of it. */
	party: ProjectPartySchema.nullable(),
	at: z.string(),
	dateLabel: z.string().max(28),
});
export type TicketPaymentEntry = z.infer<typeof TicketPaymentEntrySchema>;
// #endregion

// #region Ticket funding scope (what has been paid for, and where that makes the ticket claimable)
/**
 * How a ticket has been PAID FOR — the purchase side of the money, distinct from the escrow LOCK.
 *
 * `PRODUCT_SPEC.md` §Purchase Methods lets a client buy a ticket before anybody claims it (Buy Now ·
 * Basket Checkout · Invoicing), and §Payment Tracking says that payment may arrive in instalments.
 * The escrow hold itself still happens at Claim (§Escrow Lifecycle for Tickets). So a ticket carries
 * a funding scope that is decided by the client's purchase, not by a freelancer's action:
 *
 *  - **`unpaid`** — nothing has been bought. Freelancers never see it.
 *  - **`per_stage`** — bought for the stages listed in {@link BoardCardSchema.paidStageIds} and no
 *    others. It is claimable only while it sits in one of THOSE stages; dragged into a stage nobody
 *    paid for it reads "Unpaid" and leaves every freelancer's board until that stage is funded, and
 *    dragged back it reads "Paid" again. Nothing about the purchase changed — only where the ticket is.
 *  - **`full`** — bought for every stage of the ticket. It stays paid wherever it is moved.
 *
 * On the live path this is a PROJECTION over `projects.tickets.payment_status` + `current_stage_id`
 * (see `live-board.ts`), because `finance.escrows` — which holds the per-stage truth — is not readable
 * by `authenticated` (root CLAUDE.md §8 Decision #68(a)).
 */
export const TicketPaymentScope = z.enum(["unpaid", "per_stage", "full"]);
export type TicketPaymentScope = z.infer<typeof TicketPaymentScope>;

/** Human labels for the funding scope (the ticket modal's Finances tab). */
export const TICKET_PAYMENT_SCOPE_LABEL: Record<TicketPaymentScope, string> = {
	unpaid: "Not paid",
	per_stage: "Paid per stage",
	full: "Paid in full",
};

/** The narrow projection every funding rule reads, so the server filter can call them from a row. */
export interface TicketFundingInput {
	paymentScope: TicketPaymentScope;
	paidStageIds: readonly string[];
}

/**
 * Whether a ticket is paid for ONE stage.
 *
 * `full` is paid everywhere, including the New backlog (`stageId === null`) — the client bought the
 * whole ticket, so no lane can make it unpaid. `per_stage` is paid exactly where its purchase says,
 * and the New backlog is not a stage, so a per-stage ticket parked there is not paid "here": there is
 * no stage for the payment to attach to. `unpaid` is paid nowhere.
 */
export function ticketPaidForStage(card: TicketFundingInput, stageId: string | null): boolean {
	if (card.paymentScope === "full") return true;
	if (card.paymentScope === "per_stage") {
		return stageId !== null && card.paidStageIds.includes(stageId);
	}
	return false;
}

/** Whether a ticket is paid for the stage it currently sits in — the fact the card's badge states. */
export function ticketPaidHere(card: TicketFundingInput & { stageId: string | null }): boolean {
	return ticketPaidForStage(card, card.stageId);
}

/**
 * Whether the CLIENT side may still drag this ticket.
 *
 * Once a freelancer has claimed a ticket and is actively working it, the client's drag is locked —
 * moving it would change the stage the work was agreed for, and the escrow held against it, under a
 * person who is mid-way through delivering. Before a claim the client moves the ticket at will
 * (`PRODUCT_SPEC.md` §Ticket Movement), whether or not freelancers have been onboarded — payment is
 * a badge for the client, never a barrier.
 *
 * `in_review` is deliberately NOT locked: the freelancer has handed the work back, and what happens
 * next (accept → Completed, or return for revision) is the client's move. `completed` is not locked
 * either — dragging a finished ticket back into a stage is the revision request the board already
 * warns about. Only the two "somebody is working this right now" states lock.
 */
export function ticketWorkLocked(card: { claimed: boolean; status: TicketStatus }): boolean {
	return card.claimed && WORK_LOCKED_STATUSES.has(card.status);
}

/**
 * Whether a ticket's terms are frozen to both parties (Decision #291): once somebody holds it, its
 * content, price, stages and workload stay as the client set them. Mirrors
 * `projects.fn_ticket_immutability_guard`, which refuses the same edits on the live path.
 */
export function ticketTermsLocked(card: { claimed: boolean }): boolean {
	return card.claimed;
}

/**
 * The ticket statuses a person HOLDS, whose `workload_intensity` counts against their caps
 * (`projects.check_ticket_capacity`). `reported_hidden` is held: a suspended ticket keeps its payee
 * and escrow, so filing a workload report never frees capacity (DL W7).
 */
export const HELD_TICKET_STATUSES: ReadonlySet<TicketStatus> = new Set([
	"claimed",
	"in_progress",
	"in_review",
	"reported_hidden",
]);

// #region The move matrix (PM-WP6; Decision #338, rulings P5 (a), (b), (e); Decision #596 (a))
/** The statuses no move enters: a claim, a stage's cancellation and a workload report own them. */
export const DOOR_ONLY_STATUSES: ReadonlySet<TicketStatus> = new Set([
	"claimed",
	"cancelled",
	"reported_hidden",
]);

/** The columns a claimed ticket's assignee moves it between (Decision #293). */
export const ASSIGNEE_MOVE_STATUSES: ReadonlySet<TicketStatus> = new Set([
	"todo",
	"claimed",
	"in_progress",
	"in_review",
]);

/** Who is asking, as the server knows it: each flag is the SQL predicate of the same name's answer. */
export interface TicketMoveViewer {
	/** `security.is_admin()`: the platform's operators, never gated. */
	isAdmin: boolean;
	/** `projects.can_review_project`: the client person or any active member of the paying business. */
	isReviewer: boolean;
	/** `projects.is_ticket_manager`: a delegate the business client let manage tickets (Decision #294). */
	isTicketManager: boolean;
	/** `projects.fn_business_actor_can(…, 'manage_projects')`: the client side that moves claimed work. */
	canManageProjects: boolean;
	/** The ticket's own assignee. */
	isAssignee: boolean;
}

/** One move, judged by {@link ticketMoveAllowed}: status × stage × role, with no balances. */
export interface TicketMoveInput {
	viewer: TicketMoveViewer;
	ticket: { assigned: boolean; status: TicketStatus };
	move: { toStatus: TicketStatus; stageChange: boolean };
}

/**
 * Whether this viewer may make this move — the pure mirror of `projects.fn_assert_ticket_move`, which
 * `move_ticket` and a direct statement on the table both ask (Decision #338, ruling P5 (e): a pure
 * rule is mirrored in TypeScript under a SQL parity test, ADC Q14 A). The truth table both sides are
 * held to is `supabase/probes/ticket_move_matrix.sql`.
 *
 * - Staying where it is is never a move.
 * - An operator moves anything.
 * - A ticket nobody has claimed is the client's to arrange: review authority or a delegated ticket
 *   manager moves it (P5 (a)), and only review authority confirms it Done. A seated freelancer moves
 *   nothing. Entering work still takes a claim (the PF402 gate), which this rule does not repeat.
 * - A claimed ticket moves for its assignee and for the client side that manages the project (P5 (b),
 *   #596 (a)): never out of Hidden (a workload report holds it), never into a door-only status, its
 *   stage only by the client side, the assignee only between {@link ASSIGNEE_MOVE_STATUSES}, and the
 *   client side not while the freelancer is working it (#94). One person on both sides is not gated.
 *
 * Funding and the column lock are separate gates ({@link workColumnLocked}, `boardDropRefusal`).
 */
export function ticketMoveAllowed(input: TicketMoveInput): boolean {
	return ticketMoveRefusal(input) === null;
}

/** The words `projects.fn_assert_ticket_move` refuses each move with, verbatim (42501). */
export const TICKET_MOVE_REFUSAL = {
	unclaimedClientOnly: "Only the client moves a ticket nobody has claimed yet.",
	unclaimedDone: "Only the client confirms a ticket Done.",
	hidden: "Answer the workload report (raise its W_i) or settle the ticket.",
	notParty: "Only the client's project managers or the freelancer working this ticket may move it.",
	doorOnly:
		"A ticket enters that state by a claim, its stage's cancellation or a workload report, never by a move.",
	stage: "Only the client's project managers move a claimed ticket to another stage.",
	assigneeColumns:
		"You move your ticket between To do, In progress and In review; any other move is the client's.",
	workLocked: "A freelancer is working this ticket — it can be moved once the work is handed back.",
} as const;

/**
 * Why `projects.fn_assert_ticket_move` refuses this move, in its own words, or `null` when it allows it.
 * The same branches in the same order as the SQL, so {@link ticketMoveAllowed} is its truth table.
 */
export function ticketMoveRefusal({ viewer, ticket, move }: TicketMoveInput): string | null {
	if (move.toStatus === ticket.status && !move.stageChange) return null;
	if (viewer.isAdmin) return null;
	if (!ticket.assigned) {
		if (!viewer.isReviewer && !viewer.isTicketManager) return TICKET_MOVE_REFUSAL.unclaimedClientOnly;
		if (move.toStatus === "completed" && ticket.status !== "completed" && !viewer.isReviewer) {
			return TICKET_MOVE_REFUSAL.unclaimedDone;
		}
		return null;
	}
	if (ticket.status === "reported_hidden") return TICKET_MOVE_REFUSAL.hidden;
	const payee = viewer.isAssignee;
	const mover = viewer.canManageProjects;
	if (payee && mover) return null;
	if (!payee && !mover) return TICKET_MOVE_REFUSAL.notParty;
	if (move.stageChange && !mover) return TICKET_MOVE_REFUSAL.stage;
	if (move.toStatus !== ticket.status && DOOR_ONLY_STATUSES.has(move.toStatus)) {
		return TICKET_MOVE_REFUSAL.doorOnly;
	}
	if (payee) {
		return ASSIGNEE_MOVE_STATUSES.has(ticket.status) && ASSIGNEE_MOVE_STATUSES.has(move.toStatus)
			? null
			: TICKET_MOVE_REFUSAL.assigneeColumns;
	}
	return ticket.status === "claimed" || ticket.status === "in_progress"
		? TICKET_MOVE_REFUSAL.workLocked
		: null;
}

/**
 * Where a card may go for its viewer (PM-WP6 step 4): the statuses it may enter staying in its stage,
 * and the statuses it may enter in another stage (the New lane's stage-less backlog counts as
 * another stage). The server stamps it on each card from {@link ticketMoveAllowed} and the viewer's
 * own authority ({@link BoardCard.moveTargets}); the board drags and offers moves from it.
 */
export const BoardMoveTargetsSchema = z.object({
	sameStage: z.array(TicketStatus).max(8),
	otherStage: z.array(TicketStatus).max(8),
});
export type BoardMoveTargets = z.infer<typeof BoardMoveTargetsSchema>;

/** {@link BoardMoveTargets} for one card and one viewer: the rule over every status, both ways. */
export function boardMoveTargets(
	ticket: { assigned: boolean; status: TicketStatus },
	viewer: TicketMoveViewer,
): BoardMoveTargets {
	const statuses = TicketStatus.options;
	return {
		sameStage: statuses.filter((toStatus) =>
			toStatus !== ticket.status &&
			ticketMoveAllowed({ viewer, ticket, move: { toStatus, stageChange: false } })
		),
		otherStage: statuses.filter((toStatus) =>
			ticketMoveAllowed({ viewer, ticket, move: { toStatus, stageChange: true } })
		),
	};
}

/**
 * A due-date change both sides of a claimed ticket agree on (PM-WP6 step 6; Decision #338, ruling P5
 * (c); Decision #596 (b), (c)): one side proposes, the other accepts or declines. It moves one stage's
 * date (`stageId`), or the ticket's own date when it is dated as a whole (`stageId: null`).
 */
export const DueDateProposalSchema = z.object({
	/** The proposed date, `YYYY-MM-DD`. */
	date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
	/** The stage whose date it moves, or `null` for a ticket dated as a whole. */
	stageId: z.string().max(80).nullable(),
	/** The date it would replace, `YYYY-MM-DD`, or `null` when there is none yet. */
	currentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
	proposedBy: ProjectPartySchema.nullable(),
	proposedAt: z.string().max(40),
	note: z.string().max(500).nullable(),
	/** Which side proposed it. */
	side: z.enum(["client", "freelancer"]),
	/** Whether the acting viewer is the side that answers it. */
	viewerAnswers: z.boolean(),
});
export type DueDateProposal = z.infer<typeof DueDateProposalSchema>;

/** The longest note a proposal carries (`ck_tickets_due_date_proposed_note`). */
export const DUE_DATE_NOTE_MAX = 500;

/** `POST /api/projects/ticket/due-date`: propose a date, or answer the one waiting. */
export const DueDateActionSchema = z.discriminatedUnion("action", [
	z.object({
		action: z.literal("propose"),
		projectId: z.string().min(1).max(120),
		ticketId: z.string().min(1).max(120),
		stageId: z.string().max(80).nullable(),
		date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a YYYY-MM-DD date."),
		note: z.string().trim().max(DUE_DATE_NOTE_MAX).optional(),
	}),
	z.object({
		action: z.literal("answer"),
		projectId: z.string().min(1).max(120),
		ticketId: z.string().min(1).max(120),
		accept: z.boolean(),
	}),
]);
export type DueDateAction = z.infer<typeof DueDateActionSchema>;

/**
 * Whether a ticket is claimed work a date can be agreed on: someone holds it and it sits in To do,
 * Claimed, In progress or In review (`projects.propose_ticket_due_date`'s precondition; a proposal
 * lapses outside them).
 */
export function dueDateAgreementOpen(ticket: { assigned: boolean; status: TicketStatus }): boolean {
	return ticket.assigned && ASSIGNEE_MOVE_STATUSES.has(ticket.status);
}

/** Whether `targets` lets the card at (status, stageId) land at `to` — staying put always does. */
export function moveTargetAllowed(
	card: { status: TicketStatus; stageId: string | null },
	targets: BoardMoveTargets,
	to: { status: TicketStatus; stageId: string | null },
): boolean {
	const stageChange = to.stageId !== card.stageId;
	if (!stageChange && to.status === card.status) return true;
	return (stageChange ? targets.otherStage : targets.sameStage).includes(to.status);
}
// #endregion

/** Which ceiling a refused claim met: the person's global cap or the stage's hard cap. */
export const CapacityScope = z.enum(["global", "stage"]);
export type CapacityScope = z.infer<typeof CapacityScope>;

/**
 * `projects.tickets.workload_intensity` — numeric(4,2), strictly positive (`ck_tickets_workload_intensity`):
 * a zero or negative figure would lower the sums the caps are judged on.
 */
export const TicketWorkloadIntensity = z.number().positive().max(99.99);

/** `projects.tickets.unit_price_cents` — NULL inherits the stage price; never negative. */
export const TicketUnitPriceCents = z.number().int().min(0).nullable();

/**
 * The named work sets, from their dependency-free home (`work-status.ts`, which `workload.ts` reads
 * without importing this module back): {@link WORK_STATUSES} and {@link WORK_LOCKED_STATUSES}.
 */
export { isWorkLockedStatus, isWorkStatus, WORK_LOCKED_STATUSES, WORK_STATUSES };

/** The narrow projection the column lock reads. */
export interface ColumnLockInput {
	claimed: boolean;
	status: TicketStatus;
	escrowHeld: boolean;
	/** The server's funding state (`BoardCard.funding`), or the Dev Context Switcher's forced one. */
	funding: { canStart: boolean } | null;
	personal?: boolean;
}

/**
 * The column lock (`PRODUCT_MANAGEMENT.md` §3.6): whether a drop that would carry this ticket to
 * `to` is refused because its escrow is not held — no hold, no work.
 *
 * A DERIVED rule, not a stored flag: it mirrors the work-start gate on `trg_ticket_escrow_sync`, which
 * refuses entering `claimed` / `in_progress` / `in_review` from outside them without a held escrow, so
 * the board can show a work column as locked before the drop rather than answer a refused write after
 * it. Only a CLAIMED ticket is ever locked out: for an unclaimed one the drop is the claim, and the
 * claim is itself the Pipeline lock trigger — it holds the escrow or sends the ticket to Needs funding.
 * A move between work states is not an entry, and a personal project moves no money (Decision #192).
 * The card's funding state answers "is it held" (`canStart` is true only in Funded); a card the server
 * has not resolved yet falls back to its `escrowHeld` flag.
 */
export function workColumnLocked(card: ColumnLockInput, to: TicketStatus): boolean {
	if (card.personal) return false;
	if (!WORK_STATUSES.has(to) || WORK_STATUSES.has(card.status)) return false;
	if (!card.claimed) return false;
	return !(card.funding ? card.funding.canStart : card.escrowHeld);
}

/** The narrow projection the provider-visibility rule reads. */
export interface ProviderVisibilityInput extends TicketFundingInput {
	stageId: string | null;
}

/**
 * Whether a PROVIDER-side viewer (a freelancer, or any seat that is not the client's) may see this
 * ticket at all.
 *
 * Two conditions, both required: the ticket is paid for the stage it sits in, AND that stage is one
 * the viewer has been onboarded to. A ticket in the New backlog has no stage, so no freelancer is
 * onboarded to it and it is never shown — the backlog is the client's planning space. The rule is
 * deliberately blind to whether THIS viewer claimed the ticket: a claimed ticket the client has
 * dragged into an unpaid stage disappears from its own assignee's board until that stage is funded,
 * which is the product rule ("freelancers must never see unpaid tickets"), stated once here and
 * applied by the fat service on BOTH read paths and by the board island on top of them.
 */
export function providerCanSeeCard(
	card: ProviderVisibilityInput,
	onboardedStageIds: ReadonlySet<string>,
): boolean {
	if (card.stageId === null) return false;
	if (!onboardedStageIds.has(card.stageId)) return false;
	return ticketPaidForStage(card, card.stageId);
}

/** {@link providerCanSeeCard} over a list — the shape both read paths and the island call. */
export function providerVisibleCards<T extends ProviderVisibilityInput>(
	cards: readonly T[],
	onboardedStageIds: Iterable<string>,
): T[] {
	const onboarded = new Set(onboardedStageIds);
	return cards.filter((card) => providerCanSeeCard(card, onboarded));
}

/**
 * Narrow a resolved board page to what its viewer may see.
 *
 * The client side sees everything and the page comes back untouched. Every other seat gets
 * {@link providerVisibleCards} over its own `viewerStageIds`, with `total` recounted — so a
 * freelancer's "N tickets" caption counts the tickets they can actually open. Pure and idempotent,
 * which is what lets the fat service call it once more after overlaying stub writes without
 * double-filtering anything.
 */
export function providerScopedPage<
	T extends {
		viewerIsClient: boolean;
		viewerStageIds: readonly string[];
		cards: readonly C[];
		total: number;
	},
	C extends ProviderVisibilityInput,
>(page: T): T {
	if (page.viewerIsClient) return page;
	const cards = providerVisibleCards(page.cards, page.viewerStageIds);
	return { ...page, cards, total: cards.length };
}
// #endregion

// #region Ticket ↔ stage requirement
/**
 * A ticket's due date in one stage: an ISO calendar date, optionally carrying a time
 * (`2026-11-30`, `2026-11-30T00:00:00+00:00`). Only the calendar day is meaningful.
 */
export const TicketStageDueAt = z.string().max(40).regex(/^\d{4}-\d{2}-\d{2}/, "Use a YYYY-MM-DD date.");

/**
 * The ticket's own due date, derived from its stages: the LATEST stage due date, as `YYYY-MM-DD`, or
 * `null` when no stage carries one (the ticket then keeps its own, single date).
 */
export function ticketDueFromStages(stages: readonly { dueAt?: string | null }[]): string | null {
	let latest: string | null = null;
	for (const s of stages) {
		const day = s.dueAt ? s.dueAt.slice(0, 10) : null;
		if (day && (latest === null || day > latest)) latest = day;
	}
	return latest;
}

/** One stage a ticket requires, in the ticket's own order (multi-stage tickets). */
export const TicketStageRefSchema = z.object({
	stageId: z.string().min(1).max(80),
	name: z.string().min(1).max(120),
	/** Order of this stage WITHIN the ticket (0-based). */
	order: z.number().int().min(0),
	/** The stage's lifecycle status (reuses the engagement `project_status` vocabulary, as detail does). */
	status: ProjectStatus,
	/** Whether the stage is required for this ticket (vs optional). */
	required: z.boolean(),
	/** The stage-specific brief for THIS ticket (what this stage must deliver). */
	brief: z.string().max(2000).default(""),
	/** Per-stage difficulty override; falls back to the ticket's own when unset at capture time. */
	intensity: TicketIntensity.default("standard"),
	/** The stage-scoped task list for this ticket. */
	tasks: z.array(TicketTaskSchema).max(60).default([]),
	/**
	 * Whether this stage runs SIMULTANEOUSLY with the one before it in the ticket's order — the
	 * concurrency configuration the composer's pipeline sets. A run of stages linked this way forms
	 * one execution band that starts together rather than in sequence.
	 */
	parallel: z.boolean().default(false),
	/**
	 * When THIS ticket's work in this stage is due (`YYYY-MM-DD`), or `null` when undated. Stored on the
	 * `required_stages` element as `due_at`; the ticket's own due date is the latest of these
	 * ({@link ticketDueFromStages}).
	 */
	dueAt: TicketStageDueAt.nullable().optional(),
	/** The resolved cost of this stage for this ticket, in minor units; `null` = the stage is unpriced. */
	costCents: z.number().int().min(0).nullable().default(null),
	/**
	 * The stage's per-ticket BASE rate at capture time, in minor units; `null` = unpriced.
	 *
	 * Carried on the ticket rather than looked up from the live stage, because the Finances tab has
	 * to show the arithmetic — base rate, the multiplier the client chose, the resulting cost — and a
	 * later change to the stage's rate must not silently restate what an existing ticket was priced
	 * at. {@link costCents} is always `stageCostCents(unitPriceCents, intensity)` at capture.
	 */
	unitPriceCents: z.number().int().min(0).nullable().default(null),
});
export type TicketStageRef = z.infer<typeof TicketStageRefSchema>;

/**
 * Group an ordered stage list into execution BANDS: each band is a set of stages that start
 * together, and the bands themselves run in sequence. A stage marked {@link TicketStageRef.parallel}
 * joins the band before it; the first stage always opens a band regardless of its own flag (there is
 * nothing before it to be simultaneous with), which is what keeps a reorder from producing a
 * dangling continuation.
 */
export function executionBands<T extends { parallel: boolean }>(stages: readonly T[]): T[][] {
	const bands: T[][] = [];
	stages.forEach((stage, i) => {
		if (i === 0 || !stage.parallel) bands.push([stage]);
		else bands[bands.length - 1].push(stage);
	});
	return bands;
}

/**
 * The cost the ticket's work starts on, in minor units: its current stage's, or — for a ticket in the
 * stage-less New backlog (Decision #421) — the first stage it runs through. `null` when that stage
 * carries no price, or when the current stage is not one of the ticket's own.
 */
export function ticketStartCents(
	stages: readonly { stageId: string; order: number; costCents: number | null }[],
	currentStageId: string | null,
): number | null {
	if (currentStageId !== null) {
		return stages.find((s) => s.stageId === currentStageId)?.costCents ?? null;
	}
	const first = [...stages].sort((a, b) => a.order - b.order)[0];
	return first?.costCents ?? null;
}

/**
 * The ticket's total cost — the sum of every selected stage's resolved cost. Returns `null` when no
 * selected stage carries a price, so an unpriced pipeline reads as "not yet priced" rather than free.
 */
export function ticketTotalCents(
	stages: readonly { costCents: number | null }[],
): number | null {
	let total = 0;
	let priced = false;
	for (const s of stages) {
		if (s.costCents === null) continue;
		priced = true;
		total += s.costCents;
	}
	return priced ? total : null;
}

/**
 * Whether a workspace has colleagues to assign work between. `personal` is one buyer; every other
 * context type is a multi-seat client, which is the condition the ticket-owner selector exists for.
 */
export function isSharedWorkspace(kind: ContextType): boolean {
	return kind !== "personal";
}
// #endregion

// #region Finance derivation (the itemised breakdown)
/** How a line's price was reached — the arithmetic the Finances tab shows beside it. */
export type TicketCostBasis = "multiplier" | "seller_tier" | "fixed";

/** One priced line of a ticket: the stage, its base rate, how the price was reached, and the result. */
export interface TicketCostLine {
	stageId: string;
	name: string;
	order: number;
	intensity: TicketIntensity;
	/** The price multiplier the intensity resolves to; meaningful only on a `multiplier` basis. */
	multiplier: number;
	/**
	 * `multiplier` — the rate × {@link INTENSITY_PRICE_MULTIPLIER}; `seller_tier` — the seller's own
	 * Low / High price; `fixed` — a stage sold at one intensity and price.
	 */
	basis: TicketCostBasis;
	/** The stage's base per-ticket rate at capture; `null` = the stage was never priced. */
	baseCents: number | null;
	/** The resolved price ({@link stageCostCents}), or `null` when the stage is unpriced. */
	costCents: number | null;
}

/**
 * The Finances tab's line items, in the ticket's own execution order.
 *
 * Re-derives `costCents` from the captured base rate, the captured intensity and the stage's pricing
 * terms rather than trusting the stored figure — the breakdown's job is to SHOW the arithmetic, so it
 * must be the arithmetic. A stage that has a stored cost but no captured base rate (an older ticket)
 * falls back to the stored figure, because a blank line would be a worse answer than an unexplained one.
 */
export function ticketCostLines(
	stages: readonly TicketStageRef[],
	terms: readonly (StageTierTerms & { id: string })[] = [],
): TicketCostLine[] {
	const termsById = new Map(terms.map((t) => [t.id, t]));
	return [...stages]
		.sort((a, b) => a.order - b.order)
		.map((s) => {
			const t = termsById.get(s.stageId) ?? null;
			const basis: TicketCostBasis = t?.intensityLocked === true
				? "fixed"
				: (s.intensity === "low" && typeof t?.lowPriceCents === "number") ||
						(s.intensity === "high" && typeof t?.highPriceCents === "number")
				? "seller_tier"
				: "multiplier";
			return {
				stageId: s.stageId,
				name: s.name,
				order: s.order,
				intensity: s.intensity,
				multiplier: INTENSITY_PRICE_MULTIPLIER[s.intensity],
				basis,
				baseCents: s.unitPriceCents,
				costCents: s.unitPriceCents === null && basis === "multiplier"
					? s.costCents
					: stageCostCents(s.unitPriceCents, s.intensity, t),
			};
		});
}

/**
 * How much of a ticket's price has actually been SPENT — money that has left the client for good.
 *
 * Deliberately narrower than "money committed": a `held` escrow is the client's own funds ring-fenced
 * against work not yet accepted, and counting it as spent would tell a client they had paid for a
 * delivery nobody has approved. So only `settled` movements count, and only the two kinds that leave:
 * a `release` to the freelancer and the platform `fee`. A settled `refund` (a negative amount) nets
 * back out on its own sign.
 *
 * Returns `0` for a ticket nothing has moved on, which is the true answer — unlike a price, a spend
 * of nothing and an unknown spend are not different facts.
 */
export function ticketSpentCents(payments: readonly TicketPaymentEntry[]): number {
	let spent = 0;
	for (const p of payments) {
		if (p.state !== "settled") continue;
		if (p.kind === "release" || p.kind === "fee") spent += Math.abs(p.amountCents);
		else if (p.kind === "refund") spent -= Math.abs(p.amountCents);
	}
	return Math.max(0, spent);
}
// #endregion

// #region Card (ticket projection)
/** One ticket card on the board. */
export const BoardCardSchema = z.object({
	id: z.string().min(1).max(120),
	/**
	 * The ticket's `tkt-…` route address (`projects.tickets.slug`) — what the `?tkv=` deep link carries.
	 *
	 * OPTIONAL rather than nullable, and the distinction is the contract: a saved ticket ALWAYS has one
	 * (the database mints it on insert and refuses to move it), so `undefined` means exactly one thing
	 * — this card has not been saved yet. A draft being composed and an optimistic row awaiting the
	 * server's answer are the only cards without an address, and neither may be linked to, which is why
	 * the URL sync withholds the param for them rather than inventing one.
	 */
	slug: z.string().max(80).optional(),
	title: z.string().min(1).max(200),
	/**
	 * The ticket description. `null`/empty is the PURCHASING GATE: a title-only ticket is a draft
	 * placeholder — visible for planning but not claimable/purchasable until a description exists
	 * (PRODUCT_SPEC §Creation & Purchasing Gate). {@link hasDescription} is the derived gate flag.
	 */
	description: z.string().max(4000).nullable(),
	hasDescription: z.boolean(),
	status: TicketStatus,
	/** The stage the ticket currently sits in (project pipeline board); `null` = the New backlog. */
	stageId: z.string().max(80).nullable(),
	/** The freelancer who claimed it (folds `claimed`/`in_progress`); `null` = unclaimed. */
	assignee: ProjectPartySchema.nullable(),
	/**
	 * The live-seat holder a manual stage's client pinned this ticket to (`projects.tickets.
	 * pinned_assignee_id`, Decision #547), or `null`. A reservation: nothing is held until they
	 * accept by claiming it.
	 */
	pinnedTo: ProjectPartySchema.nullable().optional(),
	/** Whether the pin names the acting viewer, who may then accept (claim) or decline it. Absent reads as `false`. */
	pinnedToViewer: z.boolean().optional(),
	/**
	 * The CLIENT-side member accountable for this ticket inside a multi-member workspace — the person
	 * who briefs it, answers questions about it and reviews what comes back.
	 *
	 * Distinct from {@link assignee}, which is the provider-side freelancer who claimed the work. On a
	 * personally-owned project the two sides are one person and this is always `null`: the control
	 * only exists where "which of us owns this" is a real question ({@link BoardPage.workspaceKind}).
	 */
	owner: ProjectPartySchema.nullable().default(null),
	/**
	 * Everyone who has touched this ticket — the client who wrote it, the freelancers who claimed or
	 * submitted against it, the reviewer who accepted it. Derived from the audit log rather than from
	 * membership, so the header's cascade answers "who has actually been involved" and not "who could
	 * be".
	 */
	contributors: z.array(ProjectPartySchema).max(24).default([]),
	/** Whether a freelancer has claimed the ticket — escrow is held from Claim (the financial warning). */
	claimed: z.boolean(),
	/**
	 * ISO instant the ticket was claimed (`projects.tickets.claimed_at`), or `null` while unclaimed.
	 * The timeline's bar for a ticket runs from here to {@link dueDate}; before a claim the ticket is
	 * a milestone at its due date, because nobody has started and a span would be inventing one.
	 */
	claimedAt: z.string().max(40).nullable().default(null),
	/**
	 * The claimant's own estimate of when they will deliver (`projects.tickets.estimated_delivery_at`;
	 * Decision #597 (B), PM-WP5b): given at claim, shown to the client and fixed until PM-WP6's
	 * agreement door. Absent or `null` when the claim carried none.
	 */
	estimatedDeliveryAt: z.string().max(40).nullable().optional(),
	/** Whether escrow is currently held for this ticket (moving it into Done releases it). */
	escrowHeld: z.boolean(),
	/**
	 * Whether Delete deletes this ticket (`true`: nothing has happened to it) or archives it (`false`):
	 * the server's answer (PM-WP4b). Live, `projects.fn_ticket_has_history` through
	 * `projects.ticket_deletability`; stub, its mirror {@link ticketHasHistory} over the card's facts.
	 * Absent reads as archive. The door asks the database again either way.
	 */
	deletable: z.boolean().optional(),
	/**
	 * The ticket's latest workload report (PM-WP5a; PRODUCT_SPEC §Dispute Mechanism: Workload Intensity
	 * Reporting), stamped by the board read for its viewer, or `null` when it has none. An open one is
	 * the Hidden window's countdown; a resolved one says how it ended. Absent reads as none.
	 */
	workloadReport: BoardWorkloadReportSchema.nullable().optional(),
	/**
	 * Whether the acting viewer may report this ticket's workload now: they work it, it is under way and
	 * no report on it is open (`canFileWorkloadReport`, the filing door's precondition). The server's
	 * flag; the door asks the database again. Absent reads as `false`.
	 */
	canReportWorkload: z.boolean().optional(),
	/**
	 * Whether the acting viewer may move this card at all (PM-WP6 step 4): the server's flag, from
	 * {@link ticketMoveAllowed} and the viewer's own authority (review, ticket manager, `manage_projects`,
	 * operator, assignee). The board drags only a card with it; `projects.move_ticket` asks the same rule
	 * again. Absent on an optimistic card and under the Dev Context Switcher's persona preview, where the
	 * board derives it from the same rule.
	 */
	canMove: z.boolean().optional(),
	/**
	 * Whether the acting viewer may claim this ticket now (O·WP6; Decision #338 P5 (e)): the server's
	 * flag, from `projects.get_claimable_ticket_ids`, which asks the predicates `claim_ticket` and
	 * `check_ticket_capacity` ask — a live seat on its stage, Ready, unclaimed, described, the stage's
	 * routing (an open pull, or a pin to the viewer), the stage open, no live dispute or Fair Exit window,
	 * and the W_i caps. Payout readiness, age and the hold are the door's to word. Absent on an optimistic
	 * card, under the Dev Context Switcher's persona preview, and when the read failed, where the board
	 * derives the offer from {@link isSelfClaimable}. `claim_ticket` asks again either way.
	 */
	claimable: z.boolean().optional(),
	/** The statuses this card may enter, in its stage and in another ({@link boardMoveTargets}). */
	moveTargets: BoardMoveTargetsSchema.optional(),
	/**
	 * The date proposal waiting on this claimed ticket (PM-WP6; Decision #596 (b)), or `null`. Shown to
	 * both sides; `viewerAnswers` says whether the acting viewer is the side that accepts or declines it.
	 */
	dueDateProposal: z.lazy(() => DueDateProposalSchema).nullable().optional(),
	/**
	 * Whether the acting viewer may propose a new date for this ticket now: it is claimed work, they are
	 * its assignee or the client side that manages the project (not both), and nothing waits. The
	 * server's flag; `projects.propose_ticket_due_date` asks again. Absent reads as `false`.
	 */
	canProposeDueDate: z.boolean().optional(),
	/**
	 * How the client has paid for this ticket — see {@link TicketPaymentScope}. Whether it counts as
	 * paid in the lane it currently sits in is DERIVED, by {@link ticketPaidHere}, never stored: a
	 * stored flag is one a drag could leave stale, and this is the fact that decides whether a
	 * freelancer sees the card at all.
	 */
	paymentScope: TicketPaymentScope.default("unpaid"),
	/** For `per_stage`: the stage ids the client has paid for. Empty otherwise. */
	paidStageIds: z.array(z.string().max(80)).max(50).default([]),
	/**
	 * Is the money held, and may work start (`PRODUCT_MANAGEMENT.md` §3.6)? Stamped by the board read
	 * from `deriveFundingState`, never derived in an island. `null` on a card the server has not
	 * resolved (an optimistic row awaiting its answer).
	 */
	funding: FundingStatusSchema.nullable().default(null),
	/**
	 * The ticket belongs to a personal project (Decision #192): no money, so no funding line and no
	 * Finances tab. Stamped by the board read; absent reads as `false`.
	 */
	personal: z.boolean().optional(),
	priority: TicketPriority,
	/** The client's difficulty multiplier — the ticket's own default for every stage it touches. */
	intensity: TicketIntensity,
	/** The summed $W_i$ this ticket consumes across its stages (capacity, not money). */
	workload: z.number().min(0),
	/** ISO due date, or `null` when the ticket is undated. */
	dueDate: z.string().max(40).nullable(),
	/** Pre-formatted due label ("Aug 4") or `null` — server-formatted so SSR and the island agree. */
	dueLabel: z.string().max(28).nullable(),
	/**
	 * The ticket's total cost in minor units — the SUM of its stages' resolved costs, never a typed
	 * figure. `null` when no selected stage carries a price.
	 */
	budgetCents: z.number().int().min(0).nullable(),
	/** Pre-formatted price/budget label ("$450") or `null`. */
	budgetLabel: z.string().max(24).nullable(),
	/**
	 * The engagement's ISO-4217 currency (`projects.projects.currency`), stamped on every card so the
	 * ticket modal re-formats {@link budgetCents} in the currency the server formatted it in.
	 */
	currency: z.string().length(3).default("USD"),
	/** The single icon-only activity signal (reuses the {@link StageActivity} vocabulary). */
	activity: StageActivity.nullable().optional(),
	/** `reported_hidden` overlay — a 48h "Frozen" workload-report card, shown striped in New. */
	frozen: z.boolean(),
	/**
	 * A live dispute stands on the ticket's money (PROJECTS EX2, Decision #549): the card wears a
	 * Disputed lifecycle Tag, derived from the dispute row, and the ticket neither moves nor is claimed
	 * until it settles. Absent → none the viewer can see.
	 */
	disputed: z.boolean().optional(),
	/**
	 * The standalone projects spun off this ticket that the viewer may read (Decision #678), newest
	 * first and never an archived one. Read under each linked project's own RLS, so a freelancer
	 * seated on this pipeline sees none of them. Absent reads as none.
	 */
	linkedProjects: z.array(LinkedProjectRefSchema).max(24).optional(),
	commentCount: z.number().int().min(0),
	attachmentCount: z.number().int().min(0),
	checklistDone: z.number().int().min(0),
	checklistTotal: z.number().int().min(0),
	/** The stages this ticket requires, in the ticket's own order (multi-stage). */
	stages: z.array(TicketStageRefSchema),
	/** The ticket-level task list (the stage-scoped ones live on each {@link TicketStageRef}). */
	tasks: z.array(TicketTaskSchema).max(60).default([]),
	/**
	 * The ticket's own files (`projects.ticket_attachments`, Decision #679): the client's reference
	 * files and any approved deliverables copied back from a linked project. The hub's own asset row
	 * ({@link TicketAttachmentSchema}), so the inspector mounts the SAME `/files` card + table the
	 * explorer does. Only files the viewer may open are listed; `attachmentCount` counts them all.
	 */
	attachments: z.array(TicketAttachmentSchema).max(MAX_TICKET_ATTACHMENTS).default([]),
	/** The chronological audit log (newest first), for the detail modal's History tab. */
	history: z.array(TicketHistoryEntrySchema).default([]),
	/**
	 * The deliverable hierarchy submitted against this ticket. Reuses the Submissions explorer's own
	 * {@link SubmissionTreeNodeSchema}, so the detail modal mounts the SAME tree and card components
	 * `/projects/[id]/submissions` does rather than a second, divergent renderer.
	 */
	submissions: z.array(SubmissionTreeNodeSchema).default([]),
	/** Files under each submission node, addressed by that node's segment path. */
	submissionFiles: z.array(TicketSubmissionFilesSchema).default([]),
	/** The ticket's money trail — every escrow movement, fee and adjustment, newest first. */
	payments: z.array(TicketPaymentEntrySchema).default([]),
	/**
	 * How many audit-log events the acting viewer has not seen. A count, not a dot, because this one
	 * is a footer METRIC the viewer clicks to go read them — the dot-not-count rule (DESIGN_SYSTEM
	 * Part D) governs ambient nav signals, not a quantity that is itself the thing being reported.
	 */
	unreadCount: z.number().int().min(0).default(0),
	updatedAt: z.string(),
	dateLabel: z.string().max(28),
	/** Manual order within the New/backlog column (auto-ordered elsewhere). */
	sortOrder: z.number().int(),
});
export type BoardCard = z.infer<typeof BoardCardSchema>;
// #endregion

// #region Columns
/** Which kind of column this is (drives its header glyph + reorder/create rules). */
export const BoardColumnKind = z.enum(["new", "stage", "completed", "status"]);
export type BoardColumnKind = z.infer<typeof BoardColumnKind>;

/** One board column. */
export const BoardColumnSchema = z.object({
	/** The column id — for a card `move`, the target. Stage columns key off `stage-{id}`. */
	id: z.string().min(1).max(80),
	kind: BoardColumnKind,
	title: z.string().min(1).max(80),
	/** For a `status` column — the ticket status it holds; `null` otherwise. */
	status: TicketColumnStatus.nullable(),
	/** For a `stage` column — the stage id; `null` otherwise. */
	stageId: z.string().max(80).nullable(),
	/**
	 * For a `stage` column — the stage's settlement status, projected; `null` otherwise. It says where
	 * the stage's MONEY stands (a `completed` stage is paid, so a card dropped on it is a revision); what
	 * the header shows is {@link stageDisplay}.
	 */
	stageStatus: ProjectStatus.nullable(),
	/**
	 * For a `stage` column — the stage's display status, derived from its work by the server (PM-S3,
	 * `projects.get_stage_display_statuses`); `null` otherwise. The header's glyph reads it.
	 */
	stageDisplay: StageDisplaySchema.nullable(),
	order: z.number().int().min(0),
	/** Whether this column can be dragged to reorder (stage columns only; frozen bookends cannot). */
	reorderable: z.boolean(),
	/**
	 * Whether stage reorder is LOCKED because the stage is started/claimed (PRODUCT_SPEC §Editing &
	 * Reordering Restrictions; `fn_stage_reorder_lock`). A locked stage column shows a lock affordance
	 * and refuses the drag even where `reorderable` would otherwise allow it.
	 */
	locked: z.boolean(),
	/** Whether the client may create a ticket in this column (forbidden on `Completed`). */
	canCreateTicket: z.boolean(),
	/** Whether manual within-column reorder is allowed (only the New/backlog column). */
	sortable: z.boolean(),
	wipLimit: z.number().int().min(0).nullable(),
});
export type BoardColumn = z.infer<typeof BoardColumnSchema>;
// #endregion

// #region Stage reference (modal selector + Stages toggle)
/** How work is routed to freelancers within a stage (`projects.assignment_routing_mode`). */
export const StageAssignmentMode = z.enum([
	"open_pull",
	"round_robin",
	"manual",
	"parallel_stream",
]);
export type StageAssignmentMode = z.infer<typeof StageAssignmentMode>;

/** Human labels for the four routing modes (PRODUCT_SPEC §Assignment Modes). */
export const ASSIGNMENT_MODE_LABEL: Record<StageAssignmentMode, string> = {
	open_pull: "Open pull",
	round_robin: "Round robin",
	manual: "Manual assignment",
	parallel_stream: "Parallel stream",
};

/**
 * The routing modes a client may choose today (Decision #338, ruling P3): Round Robin and Parallel
 * Stream are Planned, and `projects.set_stage_assignment_mode` refuses them.
 */
export const ShippingAssignmentMode = z.enum(["open_pull", "manual"]);
export type ShippingAssignmentMode = z.infer<typeof ShippingAssignmentMode>;

/** One freelancer a manual stage's ticket may be pinned to, with what they already hold there. */
export const PinCandidateSchema = z.object({
	/** Their user id — what the pin names (`assign_ticket_manual`'s `p_assignee_id`). */
	userId: z.string().min(1).max(80),
	party: ProjectPartySchema,
	/** The summed $W_i$ of the tickets they hold on this stage now (the stage cap's measure). */
	load: z.number().min(0),
});
export type PinCandidate = z.infer<typeof PinCandidateSchema>;

/** What a freelancer reads on a manual stage's open ticket in place of Claim. */
export const PINNED_BY_CLIENT_LABEL = "Assigned by the client";

/**
 * The stage descriptor the ticket composer's pipeline renders and prices against. Richer than the
 * old name-only shape because every fact the composer shows about a stage — its rate, its roster,
 * its live load, its routing — is the client's evidence for the two decisions the modal asks of
 * them: which stages this ticket needs, and how hard the work is.
 */
export const BoardStageRefSchema = z.object({
	id: z.string().min(1).max(80),
	/**
	 * The stage's `stg-…` route address — what a link to this stage's own surfaces must carry.
	 *
	 * Projected here because the board is the only place that holds a stage's identity beside its
	 * work, and without it the timeline's "open this stage" jump had to build a path out of `id` — a
	 * `projects.project_stages` uuid, which the channel route does not resolve. That link was a
	 * control that rendered and reached nothing.
	 */
	slug: z.string().min(1).max(80),
	name: z.string().min(1).max(120),
	order: z.number().int().min(0),
	/**
	 * The stage's settlement status (`project_stages.status`), projected: the money doors' record, which
	 * the lock, the funding and the revision rules read. Never shown as the stage's status: that is
	 * {@link display}.
	 */
	status: ProjectStatus,
	/**
	 * What the stage says it is, derived from its work (PM-S3; PRODUCT_MANAGEMENT §3.4): the board's
	 * inspector, the timeline and the composer show it. The server reads it
	 * (`projects.get_stage_display_statuses`), so it counts the tickets that passed through the stage
	 * and an open dispute on its escrows, neither of which a viewer's own read can see.
	 */
	display: StageDisplaySchema,
	/** Whether reordering/starting this stage is locked (started/claimed). */
	locked: z.boolean(),
	/** The stage's own brief (`project_stages.description_text`) — shown truncated on the card. */
	description: z.string().max(2000),
	/** The stage's per-ticket unit price in minor units; `null` = unpriced. */
	unitPriceCents: z.number().int().min(0).nullable(),
	/**
	 * The stage's CREATE category (`project_stages.create_category`, PRODUCT_SPEC §The CREATE
	 * Framework), or `null` while untyped. A label of the work, never a weight on $W_i$ (Decision #338,
	 * ruling P4). Absent reads as `null`.
	 */
	createCategory: CreateCategory.nullable().optional(),
	/** The freelancers assigned to this stage — the composer's cascading avatar stack. */
	members: z.array(ProjectPartySchema).max(50),
	/**
	 * Who a ticket here may be pinned to (Decision #547): the freelancers holding a live seat on the
	 * stage (`projects.fn_holds_live_seat`), each with the $W_i$ they hold on it. Filled only when the
	 * board's {@link BoardPageSchema} `canPin` is set; a non-seat-holder is never in it. Absent reads as none.
	 */
	pinnable: z.array(PinCandidateSchema).max(50).optional(),
	/** Live ticket count already routed through this stage (the inspector's load figure). */
	ticketCount: z.number().int().min(0),
	/**
	 * The stage's funding roll-up — its most urgent ticket funding state (`rollupFundingState`), over
	 * the tickets this viewer may see. `null` for a stage with no visible tickets.
	 */
	funding: FundingRollupSchema.nullable().default(null),
	/**
	 * What this stage's visible tickets ask the client to pay before work can start, per currency
	 * (`fundingAskOf`, O·WP6). Absent on a stage the server has not read (an optimistic one).
	 */
	fundingAsk: FundingAskSchema.optional(),
	/** How the stage routes work to its roster. */
	assignmentMode: StageAssignmentMode,
	/** The Project Hard Cap on summed $W_i$ per freelancer in this stage; `null` = unlimited. */
	maxConcurrentIntensity: z.number().min(0).nullable(),
	/**
	 * The Chain Reaction (`project_stages.chain_reaction`): a ticket arriving here because its previous
	 * stage was approved has this stage's escrow held at once. Off, it waits here as Draft.
	 */
	chainReaction: z.boolean().default(CHAIN_REACTION_DEFAULT),
	/**
	 * The difficulty a ticket starts at in this stage (`project_stages.default_intensity`). On a stage
	 * instantiated from a service it is the seller's stated intensity for that stage. Absent reads as
	 * `standard` ({@link stageDefaultIntensity}).
	 */
	defaultIntensity: TicketIntensity.optional(),
	/**
	 * Whether the intensity and price here are the seller's fixed terms rather than the client's
	 * choice (`project_stages.intensity_locked`): set on a stage instantiated from a service sold at a
	 * single fixed intensity (`allow_tiered_intensity = false`). A ticket in a locked stage runs at
	 * {@link defaultIntensity} and costs {@link unitPriceCents} exactly; the ticket modal reads both
	 * rather than offering them. Absent reads as `false`.
	 */
	intensityLocked: z.boolean().optional(),
	/**
	 * The seller's own Low-tier price for one ticket here (`project_stages.low_price_cents`), in minor
	 * units. `null` or absent: {@link INTENSITY_PRICE_MULTIPLIER} × {@link unitPriceCents}.
	 */
	lowPriceCents: z.number().int().min(0).nullable().optional(),
	/** The seller's own High-tier price (`project_stages.high_price_cents`); see {@link lowPriceCents}. */
	highPriceCents: z.number().int().min(0).nullable().optional(),
	/**
	 * ISO instant the stage is scheduled to START, or `null` when nothing schedules it.
	 *
	 * Resolved from `project_stages.fixed_start_date`, or from the predecessor named by
	 * {@link dependsOnStageId} plus `start_dependency_lag_days` when that predecessor has an end.
	 * NEVER fabricated: a stage with no date on either path stays `null`, and the timeline draws it as
	 * an unscheduled lane rather than guessing a plausible week.
	 */
	startAt: z.string().max(40).nullable().default(null),
	/**
	 * ISO instant the stage is due to END, or `null`. `project_stages.file_due_date` for a fixed
	 * deadline, else {@link startAt} + `file_duration_days` for a relative one, else `null`.
	 */
	endAt: z.string().max(40).nullable().default(null),
	/** The stage this one starts after (`project_stages.start_dependency_stage_id`), or `null`. */
	dependsOnStageId: z.string().max(80).nullable().default(null),
	/**
	 * While the stage waits for its predecessor to complete (PM-D7b, Decision #608), that stage's name;
	 * `null` once it is open, and for a stage that waits for nothing. Server-decided
	 * (`projects.get_stage_openings`): a claim, an assignment and any move into work are refused
	 * while it is set, so the surfaces say so rather than offering them.
	 */
	waitingFor: z.string().max(200).nullable().default(null),
	/**
	 * ISO instant a waiting stage opens, once that is known: its predecessor's completion plus its
	 * delay, or a negative delay counted back from the predecessor's deadline once it has started
	 * (#608 (a)). `null` while it is not known yet, for good when the predecessor never completes,
	 * and once the stage is open.
	 */
	opensAt: z.string().max(40).nullable().default(null),
});
export type BoardStageRef = z.infer<typeof BoardStageRefSchema>;

/**
 * The line a stage's surfaces say about when its work can start (PM-D7b, Decision #608): "Opens <date>"
 * once its opening time is known, "Starts when <stage> completes" while it waits for that, else `null`
 * for an open stage. The date is formatted by the caller, so the line reads in the viewer's locale.
 */
export function stageOpeningLine(
	stage: Pick<BoardStageRef, "waitingFor" | "opensAt">,
	formatDate: (iso: string) => string,
): string | null {
	if (stage.opensAt) return `Opens ${formatDate(stage.opensAt)}`;
	if (stage.waitingFor) return `Starts when ${stage.waitingFor} completes`;
	return null;
}

/**
 * The sentence every refusal of work on a waiting stage opens with (`projects.fn_stage_waiting_message`,
 * 55000, DETAIL `stage_waiting`): "This stage starts when <stage> completes."
 */
export const STAGE_WAITING_PREFIX = "This stage starts when ";

/**
 * A stage's opening day as the surfaces print it ("3 Dec"), in UTC so the server's render and the
 * island's agree; the empty string for an unreadable instant.
 */
export function openingDayLabel(iso: string): string {
	const ms = Date.parse(iso);
	if (!Number.isFinite(ms)) return "";
	return new Date(ms).toLocaleDateString("en-GB", {
		day: "numeric",
		month: "short",
		timeZone: "UTC",
	});
}

/** The intensity a ticket starts at in a stage — its stated default, else `standard`. */
export function stageDefaultIntensity(
	stage: Pick<BoardStageRef, "defaultIntensity"> | null | undefined,
): TicketIntensity {
	return stage?.defaultIntensity ?? "standard";
}

/** Whether a stage's intensity is the seller's term, which no ticket may override. */
export function stageIntensityLocked(
	stage: Pick<BoardStageRef, "intensityLocked"> | null | undefined,
): boolean {
	return stage?.intensityLocked === true;
}
// #endregion

// #region Board kind / view / scope
/** The project pipeline board (stage or status columns) vs a single stage's Tasks board. */
export const BoardKind = z.enum(["project", "stage"]);
export type BoardKind = z.infer<typeof BoardKind>;

/** The project board's grouping toggle — columns are the Stages, or the ticket Statuses. */
export const BoardView = z.enum(["stages", "statuses"]);
export type BoardView = z.infer<typeof BoardView>;

/** Whether the board is the project-scope pipeline or a channel-scope stage board. */
export const BoardScope = z.enum(["project", "channel"]);
export type BoardScope = z.infer<typeof BoardScope>;
// #endregion

// #region Board address (the view in the URL — Decision #338 ruling P7, audit D13)
/** The board surface: the Kanban columns, or a flat list of the same cards. */
export const BoardViewMode = z.enum(["kanban", "list"]);
export type BoardViewMode = z.infer<typeof BoardViewMode>;

/** What the board's Sort control orders the cards by; absent is the manual (backend) order. */
export const BoardSortKey = z.enum(["updated", "priority", "title"]);
export type BoardSortKey = z.infer<typeof BoardSortKey>;

/** The direction of a {@link BoardSortKey}; absent is `asc`. */
export const BoardSortDirection = z.enum(["asc", "desc"]);
export type BoardSortDirection = z.infer<typeof BoardSortDirection>;

/** The longest `?q=` the board keeps — the board read's own `query` cap. */
export const BOARD_SEARCH_MAX = 120;

/**
 * The canonical query of a board page (`/projects/[projectSlug]/board` and the stage Tasks board
 * `/projects/[projectSlug]/[channelId]/tasks`). A field is `null` when the address does not carry
 * it, which means the default: the Kanban surface, Stages columns, no search, the manual order.
 * The priority and assignee filters are not addressed (D13 names these five keys).
 */
export interface BoardQuery {
	/** `?view=`: the surface. */
	view: BoardViewMode | null;
	/** `?group=`: the project board's columns; never on a stage board, whose columns are statuses. */
	group: BoardView | null;
	/** `?q=`: the title search, trimmed, at most {@link BOARD_SEARCH_MAX} characters. */
	q: string | null;
	/** `?sort=`: the sort key. */
	sort: BoardSortKey | null;
	/** `?dir=`: the sort direction; only beside a `sort`. */
	dir: BoardSortDirection | null;
}

/** A parsed board query, and whether the address had to change to say it canonically. */
export interface BoardQueryResult {
	value: BoardQuery;
	/**
	 * `true` when the address carried a value that was dropped or rewritten (an unknown view or sort,
	 * a padded search, a `dir` with no `sort`, a `group` on a stage board): the route answers `303` to
	 * {@link boardQuerySearch}(value).
	 */
	corrected: boolean;
}

/** A board query that names nothing — the default board. */
export const EMPTY_BOARD_QUERY: BoardQuery = {
	view: null,
	group: null,
	q: null,
	sort: null,
	dir: null,
};

const rawBoardParam = z.string().optional();

/**
 * The board pages' query, parsed from the first value of each param (the `WalletPageQuerySchema`
 * precedent). Unknown values never throw: each is dropped or normalised, and the result says so
 * through `corrected`, so a route answers with the canonical address instead of silently rendering a
 * different one. An explicit default (`?view=kanban`) is canonical. Params it does not name (`tkv`,
 * a `notice`) are neither read nor judged. Scope-free: {@link parseBoardQuery} drops what a stage
 * board does not answer.
 */
export const BoardQuerySchema = z
	.object({
		view: rawBoardParam,
		group: rawBoardParam,
		q: rawBoardParam,
		sort: rawBoardParam,
		dir: rawBoardParam,
	})
	.transform((raw): BoardQueryResult => {
		let corrected = false;
		/** One param's canonical value; the address is corrected when its spelling differs from `given`. */
		function take<T extends string>(given: string | undefined, canonical: T | null): T | null {
			if (given === undefined) return null;
			if (canonical !== given) corrected = true;
			return canonical;
		}
		const word = (given: string | undefined) => given?.trim().toLowerCase();

		const view = BoardViewMode.safeParse(word(raw.view));
		const group = BoardView.safeParse(word(raw.group));
		const q = raw.q?.trim().slice(0, BOARD_SEARCH_MAX) || null;
		const sort = BoardSortKey.safeParse(word(raw.sort));
		const sortValue = take(raw.sort, sort.success ? sort.data : null);
		const dir = BoardSortDirection.safeParse(word(raw.dir));
		// A direction with nothing to order is not a state the board can be in, so it is dropped.
		const dirValue = take(raw.dir, sortValue !== null && dir.success ? dir.data : null);

		const value: BoardQuery = {
			view: take(raw.view, view.success ? view.data : null),
			group: take(raw.group, group.success ? group.data : null),
			q: take(raw.q, q),
			sort: sortValue,
			dir: dirValue,
		};
		return { value, corrected };
	});

/**
 * Parse a board page's query string into `{ value, corrected }` ({@link BoardQuerySchema}). Only the
 * first value of a repeated param is read, as `URLSearchParams.get` reads it. On a stage board
 * (`scope: "channel"`) a `group` is dropped and corrected: its columns are always the statuses.
 */
export function parseBoardQuery(params: URLSearchParams, scope: BoardScope): BoardQueryResult {
	const first: Record<string, string> = {};
	for (const [key, val] of params) if (!(key in first)) first[key] = val;
	const parsed = BoardQuerySchema.parse(first);
	if (scope === "channel" && first.group !== undefined) {
		return { value: { ...parsed.value, group: null }, corrected: true };
	}
	return parsed;
}

/**
 * The canonical query string of a board query, in a fixed param order with every absent field left
 * off. The params of `base` the board does not name (`tkv`, …) follow, unchanged and in order.
 */
export function boardQuerySearch(value: BoardQuery, base?: URLSearchParams): string {
	const fields: [string, string | null][] = [
		["view", value.view],
		["group", value.group],
		["q", value.q],
		["sort", value.sort],
		["dir", value.sort === null ? null : value.dir],
	];
	const out = new URLSearchParams();
	for (const [key, val] of fields) if (val !== null) out.set(key, val);
	if (base) {
		const named = new Set(fields.map(([key]) => key));
		for (const [key, val] of base) if (!named.has(key)) out.append(key, val);
	}
	return out.toString();
}
// #endregion

// #region Ticket deep link (`?tkv=`, Decision #95)
/**
 * The ticket deep link: its key, a ticket's board address and the routes that refuse it, from their
 * dependency-free home (`deep-link.ts`, which `linked.ts` reads without importing this module back).
 */
export {
	AUTH_ROUTES,
	LANDING_ROUTES,
	TICKET_LINK_EXCLUDED,
	TICKET_PARAM,
	ticketDeepLinkAllowed,
	ticketHref,
} from "./deep-link.ts";
// #endregion

// #region Request params
/** The board query. `channelId` set → the stage-level Tasks board; unset → the project pipeline board. */
export const BoardListParamsSchema = z.object({
	projectId: z.string().min(1).max(120),
	channelId: z.string().min(1).max(120).nullable().optional(),
	/** Project-board grouping (default `stages`); ignored for a stage board. */
	view: BoardView.optional(),
	/** Free-text ticket title match. */
	query: z.string().max(120).optional(),
	/** Filter to a single assignee handle. */
	assignee: z.string().max(80).optional(),
	/** Filter to a single priority. */
	priority: TicketPriority.optional(),
});
export type BoardListParams = z.infer<typeof BoardListParamsSchema>;
// #endregion

// #region Page envelope
/** The resolved board — columns, cards, the stage list, and the viewer capability flags. */
export const BoardPageSchema = z.object({
	scope: BoardScope,
	kind: BoardKind,
	projectId: z.string().min(1).max(120),
	channelId: z.string().max(120).nullable(),
	format: ProjectFormat,
	/**
	 * `projects.structure_variation` — with {@link format}, what tells a Task from a milestone one-off.
	 * Read by the ticket modal, which offers no Timeline tab on a Task (`isTaskProject`).
	 */
	structure: ProjectStructure.default("standard"),
	/**
	 * Whether a ticket on this engagement may carry a due date — `projects.allow_deadline_bonuses`,
	 * which `fn_enforce_ticket_due_date` enforces. The ticket modal withdraws both the ticket's and its
	 * stages' due-date controls while it is off.
	 */
	dueDatesEnabled: z.boolean().default(true),
	/** Pre-resolved board label (e.g. "Pipeline") so SSR + the client render identically. */
	title: z.string().min(1).max(60),
	/** The engagement's ISO-4217 currency — what a ticket drafted on this board is priced in. */
	currency: z.string().length(3).default("USD"),
	/** The active grouping (project board). */
	view: BoardView,
	/** Whether the acting user is the client — gates ticket moves, stage reorder + the create actions. */
	viewerIsClient: z.boolean(),
	/**
	 * Whether the acting user may route stages and pin tickets (Decision #547): review authority on a
	 * project with a roster, i.e. not a personal one. The doors re-check it, with `hire` on a business.
	 */
	canPin: z.boolean().optional(),
	/**
	 * Who architected the engagement (Decision #421): a client `project`, or a `service` the client
	 * bought, whose stages only the freelancer working it adds ({@link canAddStage}).
	 */
	engagementKind: EngagementKind.default("project"),
	/**
	 * The stages the acting viewer has been ONBOARDED to as a provider (`projects.stage_assignments`,
	 * plus any stage whose ticket they currently hold). Empty for the client side, which is not
	 * onboarded to anything and needs no filter. Carried so the board island can re-apply
	 * {@link providerVisibleCards} on top of the server's own filtering — the server has already
	 * withheld what this viewer may not see, but the client re-derives the same set after every
	 * optimistic move so a card dragged into an unpaid stage leaves the board at once.
	 */
	viewerStageIds: z.array(z.string().max(80)).max(200).default([]),
	columns: z.array(BoardColumnSchema),
	cards: z.array(BoardCardSchema),
	/**
	 * What the page's tickets ask the client to pay before work can start, per currency (`fundingAskOf`,
	 * O·WP6, audit L-08): the board's money sentence and the basket hand-off. Summed by the server, never
	 * by the island. Absent reads as nothing asked.
	 */
	fundingAsk: FundingAskSchema.optional(),
	/** Every stage of the engagement (for the ticket modal + the Stages toggle). */
	stages: z.array(BoardStageRefSchema),
	/** Members eligible as assignees (the modal + the assignee filter). */
	assignees: z.array(ProjectPartySchema),
	/**
	 * Which workspace owns the engagement on the CLIENT side. `personal` means one buyer with no
	 * colleagues, and is the reason the ticket's owner selector is absent there rather than empty:
	 * a dropdown offering a single choice is a control that cannot be used.
	 */
	workspaceKind: ContextType.default("personal"),
	/** That workspace's human name ("Northwind Studio") — the selector's group label. */
	workspaceLabel: z.string().max(120).default("Personal"),
	/**
	 * The client-side members a ticket can be assigned to inside a team/business/enterprise. Empty
	 * on a personal engagement.
	 */
	clientMembers: z.array(ProjectPartySchema).max(60).default([]),
	viewerId: z.string().max(80),
	/** Total matched cards (the "N tickets" caption). */
	total: z.number().int().min(0),
});
export type BoardPage = z.infer<typeof BoardPageSchema>;
// #endregion

// #region Ticket creation payload (the composer)
/**
 * The most stages one ticket's write payload may carry.
 *
 * Exported rather than repeated as a literal because the composer now SEEDS a stage list rather than
 * only accepting one a client built by hand: a default that ran past this cap would produce a ticket
 * the write path refuses, which is a save that fails on a selection the client never made. Anything
 * seeding stages clamps to this, so the two can never disagree.
 */
export const TICKET_MAX_STAGES = 50;

/** A per-stage configuration captured in the composer's stage inspector. */
export const CreateTicketStageSchema = z.object({
	stageId: z.string().min(1).max(80),
	/** Stage-specific brief / delivery parameters (plain text for now; a rich doc when the editor lands). */
	brief: z.string().max(2000).default(""),
	/** The difficulty multiplier for THIS stage — the only price lever, replacing the old override field. */
	intensity: TicketIntensity.default("standard"),
	/** The stage-scoped task list. */
	tasks: z.array(TicketTaskSchema).max(60).default([]),
	/** Whether this stage starts simultaneously with the stage before it in the ticket's order. */
	parallel: z.boolean().default(false),
	/** When this ticket's work in this stage is due; `null` = undated. */
	dueAt: TicketStageDueAt.nullable().default(null),
});
export type CreateTicketStage = z.infer<typeof CreateTicketStageSchema>;

/**
 * The ticket-creation payload. `title` is the ONLY hard requirement — a title-only ticket is a valid
 * DRAFT placeholder (PRODUCT_SPEC §Creation & Purchasing Gate); the description gate is enforced at
 * purchase/claim, not at create. `stages` carries the client's stage selection, per-stage briefs,
 * intensities and task lists, in the ticket's chosen order.
 *
 * There is deliberately NO budget field. A ticket's price is the sum of its stages' rates scaled by
 * their difficulty multipliers — a number the client composes by choosing work, not by typing one.
 */
export const CreateTicketSchema = z.object({
	projectId: z.string().min(1).max(120),
	title: z.string().min(1, "Name the ticket.").max(200),
	description: z.string().max(4000).default(""),
	priority: TicketPriority.default("normal"),
	/** The ticket-level difficulty multiplier; each stage may override it. */
	intensity: TicketIntensity.default("standard"),
	/** ISO date (`YYYY-MM-DD`) the work is due; `null` = undated. */
	dueDate: z.string().max(40).nullable().default(null),
	/** The ticket-level task list. */
	tasks: z.array(TicketTaskSchema).max(60).default([]),
	/** Names of files staged in the composer (upload wiring lands with the live backend). */
	attachmentNames: z.array(z.string().max(200)).max(20).default([]),
	/** Selected stages, in the ticket's order (multi-stage); pre-seeded from the origin stage column. */
	stages: z.array(CreateTicketStageSchema).max(TICKET_MAX_STAGES).default([]),
	/** Which column the ticket is created in (a stage id or the New column); server defaults when "". */
	columnId: z.string().max(80).default(""),
});
export type CreateTicket = z.infer<typeof CreateTicketSchema>;
// #endregion

// #region Column-id conventions + card→column placement (shared by the backend + the feature)
/** The frozen id of the New (backlog) bookend column. */
export const NEW_COLUMN_ID = "new";
/** The frozen id of the Completed bookend column. */
export const COMPLETED_COLUMN_ID = "completed";
/** The id of a stage column on the project pipeline board. */
export const stageColumnId = (stageId: string): string => `stage-${stageId}`;
/** The id of a status column on a status board. */
export const statusColumnId = (status: TicketColumnStatus): string => `status-${status}`;

/**
 * The column a card belongs in — the SINGLE placement rule shared by the backend fixtures and the
 * feature's `getItemColumn`, so the two never drift. On a status board (or the project board's Statuses
 * view) a card sits in its {@link ticketColumnStatus} lane; on the project pipeline (Stages view) a done
 * ticket sits in Completed, a stage-routed ticket in its stage column, and everything else in New.
 */
export function cardColumnId(
	card: { status: TicketStatus; stageId: string | null },
	view: BoardView,
	kind: BoardKind,
): string {
	if (kind === "stage" || view === "statuses") {
		return statusColumnId(ticketColumnStatus(card.status));
	}
	if (card.status === "completed") return COMPLETED_COLUMN_ID;
	return card.stageId ? stageColumnId(card.stageId) : NEW_COLUMN_ID;
}
// #endregion

// #region Display labels (shared)
/** The board-column display label for each status lane — surfaces the New↔backlog / Ready↔todo relabel. */
export const TICKET_COLUMN_LABEL: Record<TicketColumnStatus, string> = {
	backlog: "New",
	todo: "Ready",
	in_progress: "In Progress",
	in_review: "Review",
	completed: "Completed",
};

/** The human label for a card priority. */
export const TICKET_PRIORITY_LABEL: Record<TicketPriority, string> = {
	low: "Low",
	normal: "Normal",
	high: "High",
	urgent: "Urgent",
};
// #endregion

// #region Column builder (shared by the backend fixtures + the feature's view toggle)
/**
 * Build the board's columns from the engagement's stages — the SINGLE source of column structure, so the
 * SSR first paint (backend) and the client's instant Stages/Status toggle (feature) never drift. A
 * `stage` board (or the project board's Statuses view) yields the five status lanes; the project board's
 * Stages view yields `New` + each stage + `Completed`, with each stage column reorderable only while it
 * is not `locked` (started/claimed) and creation forbidden on `Completed`.
 */
export function buildBoardColumns(
	stages: readonly BoardStageRef[],
	view: BoardView,
	kind: BoardKind,
): BoardColumn[] {
	if (kind === "stage" || view === "statuses") {
		return TICKET_STATUS_COLUMNS.map((st, i) => ({
			id: statusColumnId(st),
			kind: "status" as const,
			title: TICKET_COLUMN_LABEL[st],
			status: st,
			stageId: null,
			stageStatus: null,
			stageDisplay: null,
			order: i,
			reorderable: false,
			locked: false,
			canCreateTicket: st === "backlog",
			sortable: st === "backlog",
			wipLimit: null,
		}));
	}

	const cols: BoardColumn[] = [{
		id: NEW_COLUMN_ID,
		kind: "new",
		title: "New",
		status: null,
		stageId: null,
		stageStatus: null,
		stageDisplay: null,
		order: 0,
		reorderable: false,
		locked: false,
		canCreateTicket: true,
		sortable: true,
		wipLimit: null,
	}];
	stages.forEach((s, i) =>
		cols.push({
			id: stageColumnId(s.id),
			kind: "stage",
			title: s.name,
			status: null,
			stageId: s.id,
			stageStatus: s.status,
			stageDisplay: s.display,
			order: i + 1,
			reorderable: !s.locked,
			locked: s.locked,
			canCreateTicket: true,
			sortable: false,
			wipLimit: null,
		})
	);
	cols.push({
		id: COMPLETED_COLUMN_ID,
		kind: "completed",
		title: "Completed",
		status: null,
		stageId: null,
		stageStatus: null,
		stageDisplay: null,
		order: stages.length + 1,
		reorderable: false,
		locked: false,
		canCreateTicket: false,
		sortable: false,
		wipLimit: null,
	});
	return cols;
}
// #endregion

// #region Board write payloads
/**
 * Create or replace one ticket.
 *
 * `clientId` rides along so the answer can be RECONCILED rather than appended: the board splices an
 * optimistic card in before the request leaves, and without the echo the response would arrive as a
 * second card sitting beside the one the reader is already looking at. It is the client's optimistic
 * id when creating and the real ticket id when editing — the server tells the two apart, the client
 * never has to.
 *
 * There is deliberately no price field, for the same reason {@link CreateTicketSchema} has none: a
 * ticket's cost is the sum of its stages at the multipliers the client chose, so a typed total would
 * be a second arithmetic path that can round differently from the one the card renders.
 *
 * `attachIds` and `detachIds` are the ticket's file CHANGE since the inspector read it
 * ({@link ticketAttachmentChange}, Decision #679): `files.items` ids, uploaded through the files
 * handshake BEFORE this call, so bytes never transit an application route. A diff and never the whole
 * set, so a read that came back short can never detach what it did not show. Saved in the same
 * transaction as the ticket (`projects.change_ticket_attachments` in the write batch).
 */
export const CommitTicketSchema = z.object({
	projectId: z.string().min(1).max(120),
	/** The client-minted id (`draft-…`/`ticket-…`) or a real ticket id when editing. */
	clientId: z.string().min(1).max(120),
	title: z.string().min(1).max(200),
	description: z.string().max(8000),
	status: TicketStatus,
	stageId: z.string().max(80).nullable(),
	priority: TicketPriority,
	intensity: TicketIntensity,
	dueDate: z.string().max(40).nullable(),
	ownerId: z.string().max(80).nullable(),
	tasks: z.array(TicketTaskSchema).max(100),
	stages: z.array(TicketStageRefSchema).max(TICKET_MAX_STAGES),
	attachIds: z.array(z.string().uuid()).max(MAX_TICKET_ATTACHMENTS).default([]),
	detachIds: z.array(z.string().uuid()).max(MAX_TICKET_ATTACHMENTS).default([]),
});
export type CommitTicket = z.infer<typeof CommitTicketSchema>;

/**
 * A board drag, resolved to what the server must do.
 *
 * The client sends the RESOLVED destination — the column's `ticket_status` and the stage it lands in —
 * rather than a column id, because the column vocabulary is a display concern
 * ({@link cardColumnId} maps one card into three different lanes depending on the view) and the server
 * must never have to reverse-engineer a lifecycle transition from a rendering decision.
 *
 * `sortOrder` is honoured only in the backlog lane: `trg_ticket_ordering_guard` raises if `sort_order`
 * changes while `status <> 'backlog'`, so a manual position sent for any other lane is dropped rather
 * than passed through to a statement that would fail.
 */
export const MoveTicketSchema = z.object({
	projectId: z.string().min(1).max(120),
	ticketId: z.string().min(1).max(120),
	/** The resolved target status (the column's `ticket_status`). */
	status: TicketStatus,
	/** The stage the ticket lands in; `null` for the New/Completed lanes. */
	stageId: z.string().max(80).nullable(),
	/** New manual position within the destination lane. Honoured only in the backlog lane. */
	sortOrder: z.number().int().min(0).nullable(),
	/**
	 * The ticket's `updated_at` as the board last read it. When present, `projects.move_ticket`
	 * refuses the move with a 409 if the row has changed since (`p_expected_updated_at`), so a drag
	 * made on a stale board cannot silently overwrite a move made elsewhere. Absent or `null` keeps
	 * the old last-writer-wins behaviour for callers that hold no reading of the row.
	 */
	expectedUpdatedAt: z.string().datetime({ offset: true }).nullable().optional(),
});
export type MoveTicket = z.infer<typeof MoveTicketSchema>;

/** The refusal sentence for a stale move, shared by `move_ticket`'s 409 and the stub. */
export const STALE_MOVE_MESSAGE = "This ticket changed since your board loaded it. Refresh and try again.";

/**
 * The refusal sentence for a move into the stage-less New lane of a ticket that fails
 * {@link ticketLeavesStage} (Decision #421) — `move_ticket`'s 422, the stub's, and the board's lock.
 */
export const NEW_LANE_REFUSAL_MESSAGE = "Only a ticket nobody has claimed goes back to New.";

/**
 * The refusal sentence for a move into a stage the ticket does not list (Decision #428) — `move_ticket`'s
 * 422, the stub's, and the board's column lock.
 */
export const STAGE_NOT_INCLUDED_MESSAGE = "This ticket doesn't include this stage.";

/**
 * The refusal sentence for moving a ticket nobody holds into a work status (Decision #466). The
 * escrow gate's PF402 (`trg_ticket_escrow_sync`, reason `unclaimed`), the stub's, and the board's
 * lock all use it: a funded ticket nobody holds is prepaid, with no payee, and only a claim starts it.
 */
export const UNCLAIMED_WORK_MESSAGE = "A freelancer starts this ticket by claiming it.";

/**
 * A freelancer's self-claim of one `open_pull` ticket (`projects.claim_ticket`). There is no assignee
 * field: the claimant is always the session's own user, so a payload cannot name anyone else.
 * `legalAcceptance` is the IP Transfer Deed version the acceptance dialog showed (LG3).
 */
export const ClaimTicketSchema = z.object({
	projectId: z.string().min(1).max(120),
	ticketId: z.string().min(1).max(120),
	legalAcceptance: LegalCommitStampSchema.optional(),
	/**
	 * The claimant's optional estimate of when they will deliver (Decision #597 (B), PM-WP5b): an ISO
	 * instant after the claim ({@link claimEstimateRefusal}); the client sees it, and the Reliability
	 * Index's estimate accuracy reads it against the first sent submission.
	 */
	estimatedDeliveryAt: z.string().datetime({ offset: true }).optional(),
});
export type ClaimTicket = z.infer<typeof ClaimTicketSchema>;

/** The refusal `projects.claim_ticket` gives an estimate that is not after the claim (22023). */
export const CLAIM_ESTIMATE_REFUSAL =
	"Your expected delivery date has to be after you claim the ticket.";

/**
 * Why an estimate cannot be given at a claim made `now`, in `projects.claim_ticket`'s words, or `null`
 * when it can: it must fall after the claim. Mirrors the door so the dialog and the stub refuse alike.
 */
export function claimEstimateRefusal(
	estimatedDeliveryAt: string | undefined,
	now: number,
): string | null {
	if (estimatedDeliveryAt === undefined) return null;
	const at = Date.parse(estimatedDeliveryAt);
	return Number.isFinite(at) && at > now ? null : CLAIM_ESTIMATE_REFUSAL;
}

/**
 * Delete one ticket (`projects.delete_ticket`) — PRODUCT_SPEC §Deletion Protocol. The door decides what
 * Delete does: it deletes a ticket nothing has happened to and ARCHIVES every other one after settling
 * its money (PM-WP4b), so a client cannot send anything that hard-deletes history.
 */
export const DeleteTicketSchema = z.object({
	projectId: z.string().min(1).max(120),
	ticketId: z.string().min(1).max(120),
});
export type DeleteTicket = z.infer<typeof DeleteTicketSchema>;

/** What Delete did: `deleted` (nothing had happened to it) or `archived` (it had history). */
export const DeleteTicketOutcome = z.enum(["deleted", "archived"]);
export type DeleteTicketOutcome = z.infer<typeof DeleteTicketOutcome>;

/**
 * How an archived ticket's money settled (`projects.fn_ticket_exit_plan`'s outcome): `refund` (work had
 * not started: the client got it all back), `fair_exit` (in progress: split at its floor after its
 * contest window), or nothing to move (`window_open`, `nothing_held`, `settled`).
 */
export const TicketExitOutcome = z.enum([
	"refund",
	"fair_exit",
	"window_open",
	"nothing_held",
	"settled",
	"dispute",
]);
export type TicketExitOutcome = z.infer<typeof TicketExitOutcome>;

/** The door's answer to Delete — the figures in the held escrow's currency, minor units. */
export const DeleteTicketResultSchema = z.object({
	ticketId: z.string().min(1).max(120),
	outcome: DeleteTicketOutcome,
	/** How the money settled when it was archived; `null` when it was deleted. */
	settlement: TicketExitOutcome.nullable(),
	refundedMinor: z.number().int().min(0),
	paidMinor: z.number().int().min(0),
	currency: z.string().length(3).nullable(),
	/** The floor a Fair Exit settled at, when it did. */
	floorTier: z.number().int().min(0).max(100).nullable(),
	/** When the Fair Exit contest window closes, when one opened. */
	endsAt: z.string().max(40).nullable(),
});
export type DeleteTicketResult = z.infer<typeof DeleteTicketResultSchema>;

/**
 * The statuses a ticket_history row must have ENTERED for the ticket to count as touched — claimed,
 * in progress, in review or completed. A client's move between New and Ready does not count.
 */
export const TICKET_WORK_HISTORY: ReadonlySet<TicketStatus> = new Set<TicketStatus>([
	"claimed",
	"in_progress",
	"in_review",
	"completed",
]);

/**
 * The facts `projects.fn_ticket_has_history` reads, one each: a claim stamp, an escrow row in any
 * status, a submission, a workload report, the statuses its history rows entered, and a basket line,
 * order line or inbound payment that names it.
 */
export interface TicketHistoryFacts {
	claimed: boolean;
	escrow: boolean;
	submission: boolean;
	report: boolean;
	enteredStatuses: readonly TicketStatus[];
	commerce: boolean;
}

/**
 * Whether a ticket was ever claimed, funded or submitted against — the TS mirror of
 * `projects.fn_ticket_has_history` (Decision #338, ruling P2 (b); PM-WP4b), pinned to the same truth
 * table by `ticket-history.test.ts`, which reads it from `supabase/probes/ticket_archive_and_removal.sql`.
 * Only a ticket without history is ever deleted; every other one is archived. Pure.
 */
export function ticketHasHistory(facts: TicketHistoryFacts): boolean {
	return facts.claimed || facts.escrow || facts.submission || facts.report || facts.commerce ||
		facts.enteredStatuses.some((s) => TICKET_WORK_HISTORY.has(s));
}

/**
 * A board card's own facts in {@link TicketHistoryFacts} form — how the stub stamps {@link BoardCard}
 * `deletable` from the corpus. Money is touched by a hold, a payment scope, a payment row, or a funding
 * state past Draft / Needs funding (paid ahead, a purchase in flight); a frozen card carries a report;
 * the card's own status is one its history entered.
 */
export function cardHistoryFacts(
	card: Pick<
		BoardCard,
		| "claimed"
		| "claimedAt"
		| "escrowHeld"
		| "paymentScope"
		| "payments"
		| "submissions"
		| "status"
		| "frozen"
		| "funding"
	>,
): TicketHistoryFacts {
	const f = card.funding;
	const fundingTouched = f !== null &&
		!(f.state === "needs_funding" || (f.state === "draft" && f.nextAction !== "none"));
	return {
		claimed: card.claimed || card.claimedAt !== null,
		escrow: card.escrowHeld || card.paymentScope !== "unpaid" || fundingTouched,
		submission: card.submissions.length > 0,
		report: card.frozen,
		enteredStatuses: [card.status],
		commerce: card.payments.length > 0,
	};
}

/**
 * Whether Delete on this card DELETES it (`true`) or ARCHIVES it (`false`) — the server's
 * {@link BoardCard} `deletable` flag, never a client rule. Absent (an optimistic row) reads as
 * archive, the side that destroys nothing.
 */
export function ticketDeletable(card: Pick<BoardCard, "deletable">): boolean {
	return card.deletable === true;
}

/**
 * Whether a ticket may leave its stage for the stage-less New backlog (Decision #421): nobody has
 * claimed it or delivered against it. Funding is no bar — a fully paid ticket stays Paid in New and a
 * per-stage one reads Unpaid there ({@link ticketPaidForStage}) — but claimed work is held, priced and
 * delivered against the stage it sits in, so it keeps that stage (`projects.move_ticket` refuses).
 */
export function ticketLeavesStage(
	card: Pick<BoardCard, "claimed" | "claimedAt" | "submissions" | "frozen">,
): boolean {
	return !card.frozen && !card.claimed && card.claimedAt === null && card.submissions.length === 0;
}

/**
 * Whether a ticket may enter stage `stageId` (Decision #428): it lists that stage, or it lists none, or
 * it already sits there. Mirrors `projects.move_ticket`'s refusal ({@link STAGE_NOT_INCLUDED_MESSAGE}).
 */
export function ticketIncludesStage(
	card: { stageId: string | null; stages: readonly { stageId: string }[] },
	stageId: string,
): boolean {
	return card.stages.length === 0 || card.stageId === stageId ||
		card.stages.some((s) => s.stageId === stageId);
}

/**
 * Whether a ticket is open for a self-claim: Ready (`todo`), unclaimed, described (the purchasing
 * gate), not on a personal project (only its owner holds those) and on a stage whose routing is an
 * open pull — or a manual stage whose client pinned it to this viewer, whose claim is their
 * acceptance (Decision #547). Capacity, funding and payout readiness are the server's to answer, so
 * they are not guessed here.
 */
export function isSelfClaimable(
	card: Pick<BoardCard, "status" | "claimed" | "hasDescription" | "stageId" | "personal"> & {
		pinnedToViewer?: boolean;
	},
	stage: (Pick<BoardStageRef, "assignmentMode"> & { waitingFor?: string | null }) | undefined,
): boolean {
	if (card.status !== "todo" || card.claimed || !card.hasDescription || !card.stageId) return false;
	if (card.personal) return false;
	// A stage still waiting for its predecessor takes no claim until it opens (PM-D7b, #608).
	if (stage?.waitingFor) return false;
	if (stage?.assignmentMode === "manual") return card.pinnedToViewer === true;
	return stage?.assignmentMode === "open_pull";
}

/**
 * Whether review authority is offered a pin on this ticket (`projects.assign_ticket_manual`'s gates,
 * mirrored to decide what to offer): on a manual stage, Ready, unclaimed, described, not frozen and not
 * on a personal project. Ready rather than the door's New-or-Ready, because Ready is what the pinned
 * freelancer can accept ({@link isSelfClaimable}). The seat, the caps, payout and `hire` are the door's.
 */
export function isPinnable(
	card: Pick<
		BoardCard,
		"status" | "claimed" | "hasDescription" | "stageId" | "personal" | "frozen"
	>,
	stage: Pick<BoardStageRef, "assignmentMode"> | undefined,
): boolean {
	if (!card.stageId || card.claimed || card.frozen || card.personal || !card.hasDescription) {
		return false;
	}
	if (card.status !== "todo") return false;
	return stage?.assignmentMode === "manual";
}

/** `POST /api/projects/stages/assignment-mode` — route one stage by open pull or by hand. */
export const SetStageAssignmentModeSchema = z.object({
	projectId: z.string().min(1).max(120),
	stageId: z.string().min(1).max(120),
	mode: ShippingAssignmentMode,
});
export type SetStageAssignmentMode = z.infer<typeof SetStageAssignmentModeSchema>;

/** `POST /api/projects/ticket/assign` — pin one ticket to one of its stage's live-seat holders. */
export const AssignTicketSchema = z.object({
	projectId: z.string().min(1).max(120),
	ticketId: z.string().min(1).max(120),
	assigneeId: z.string().min(1).max(80),
});
export type AssignTicket = z.infer<typeof AssignTicketSchema>;

/** `POST /api/projects/ticket/decline-pin` — the pinned freelancer turns the pin down. */
export const DeclineTicketPinSchema = z.object({
	projectId: z.string().min(1).max(120),
	ticketId: z.string().min(1).max(120),
});
export type DeclineTicketPin = z.infer<typeof DeclineTicketPinSchema>;
// #endregion

// #region Create stage (write)
/**
 * `POST /api/projects/[id]/stages` — append one stage to a project from the Board, the Timeline or the
 * lane's Discussion group. The project is the route segment, never the body, so a payload cannot aim
 * the write at a different engagement than the URL names.
 *
 * The Create stage popover's three fields: a name, and optionally the stage's CREATE category and its
 * baseline rate. Its roster, schedule and file policy are each a separate decision the setup surface
 * owns, and the stage is born with the database's own defaults for them (`status = 'open'`, appended
 * after the last `sort_order`, its General room provisioned in the same transaction by
 * `projects.create_stage`).
 */
export const CreateStageInputSchema = z.object({
	name: z.string().trim().min(1, "Name the stage.").max(120),
	/**
	 * Plain text; stored as the stage's escaped rich-text brief and its `description_text`. The
	 * popover sends none — a stage's brief is written on its details page — but the API keeps it.
	 */
	description: z.string().trim().max(2000).default(""),
	/** The stage's CREATE category (`project_stages.create_category`); `null` leaves it untyped. */
	createCategory: CreateCategory.nullable().default(null),
	/**
	 * The stage's baseline rate in minor units (`project_stages.unit_price_cents`): per standard ticket
	 * on a pipeline, the whole fee on a one-off. `null` leaves the stage unpriced.
	 */
	unitPriceCents: z.number().int().min(0).nullable().default(null),
});
export type CreateStageInput = z.infer<typeof CreateStageInputSchema>;

/** Who is asking to add a stage, as far as the authorship rule reads it. */
export interface StageAuthorInput {
	/** A client-architected project, or a service the client bought (`source_blueprint_id` set). */
	kind: EngagementKind;
	/** A client-side seat with review authority (the owner or the paying business). */
	viewerIsClient: boolean;
	/** A freelancer holding a live seat on one of the engagement's stages. */
	viewerIsSeatedProvider: boolean;
}

/**
 * Whether this viewer may add a stage to the engagement (Decision #421; `projects.create_stage`).
 *
 * A client-architected project takes its stages from its client side. Once the client has added a
 * freelancer's service, the stages are the seller's template (PRODUCT_SPEC §Productised Services: the
 * freelancer is the Lead Architect), so only a freelancer working the engagement adds one and the
 * client never does.
 */
export function canAddStage(input: StageAuthorInput): boolean {
	return input.kind === "service" ? input.viewerIsSeatedProvider : input.viewerIsClient;
}

/** The refusal sentence for a stage asked of a service by anyone but its seated freelancer. */
export const SERVICE_STAGE_REFUSAL_MESSAGE =
	"This project runs on a freelancer's service, so its stages are added by the freelancer working it.";

/** What a created stage answers with — the persisted stage as the board itself projects it. */
export const CreatedStageSchema = z.object({ stage: BoardStageRefSchema });
export type CreatedStage = z.infer<typeof CreatedStageSchema>;
// #endregion
