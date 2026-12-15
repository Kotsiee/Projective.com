import type { SupabaseClient } from "supabaseClient";
import type { ReadActor } from "../read-actor.ts";
import {
	type BoardCard,
	type BoardKind,
	type BoardListParams,
	type BoardPage,
	type BoardStageRef,
	type BoardView,
	buildBoardColumns,
	cardColumnId,
	countsAsOnboarded,
	engagementArchetype,
	formatTicketMoney,
	HELD_TICKET_STATUSES,
	isDiscussionRef,
	isTaskProject,
	type LinkedProjectRef,
	type PinCandidate,
	type ProjectFormat,
	type ProjectParty,
	type ProjectStructure,
	providerVisibleCards,
	rootStageOf,
	type StageAssignmentMode,
	stageCostCents,
	TICKET_COLUMN_LABEL,
	type TicketAttachment,
	ticketColumnStatus,
	type TicketHistoryEntry,
	type TicketHistoryKind,
	TicketIntensity,
	type TicketPaymentScope,
	type TicketPriority,
	TicketStageDueAt,
	type TicketStageRef,
	ticketStartCents,
	type TicketStatus,
	type TicketTask,
	ticketTotalCents,
} from "@projective/types/projects";
import {
	clamp,
	clampOr,
	fetchParties,
	NO_UNREAD_SIGNAL,
	partyOf,
	type PartyRow,
	projectsDb,
	toMemberRole,
	toProjectStructure,
	toStageProjectStatus,
	toTicketStatus,
} from "./live-support.ts";
import { fetchProjectBySlug } from "./live-queries.ts";
import { fetchLinkedProjects } from "./live-links.ts";
import { fetchTicketAttachments } from "./live-files.ts";
import { STAGE_TERM_COLUMNS, type StageTermRow, stageTermsOf } from "./stage-terms.ts";
import { fetchStageDisplays, type StageDisplayFact, stageDisplayFor } from "./stage-display.ts";
import { fetchStageOpenings, type StageOpening, stageOpeningFor } from "./stage-openings.ts";
import { isSlug } from "@projective/types/slugs";
import { fundingStageOf, listedStagesOf } from "@projective/types/finance";
import {
	deriveFundingState,
	fundingAskOf,
	fundingTicketOf,
	rollupFundingState,
	withBillingFacts,
} from "../finance/funding-state.ts";
import { ticketStageBonusCents } from "../finance/live-basket.ts";
import {
	latestLockPayments,
	type LockPayments,
	ticketBillingFacts,
	type TicketBillingFacts,
} from "../finance/live-payments.ts";
import { liveDisputedTicketIds } from "../finance/DisputeBackendService.ts";
import {
	boardWorkloadReportOf,
	fetchLatestWorkloadReports,
	fetchViewerReviews,
	viewerCanReport,
	type WorkloadReportRow,
} from "./live-workload-report.ts";
import {
	answersDueDateProposal,
	canProposeDueDate,
	cardMoveFlags,
	fetchViewerMoveAuthority,
	NO_MOVE_AUTHORITY,
	type ViewerMoveAuthority,
} from "./live-move-authority.ts";

/**
 * live-board — the RLS-scoped Postgres read path for `ProjectBackendService.board`.
 *
 * ## What this module answers
 *
 * One {@link BoardPage}. The project pipeline board (`/projects/[projectId]/board`) and the
 * stage-level Tasks board (`/projects/[projectId]/[channelId]/tasks`) are the same projection
 * discriminated by `channelId`, exactly as the fixtures' `findBoardPage` builds it. The column
 * STRUCTURE and the card-to-column PLACEMENT are not decided here at all: {@link buildBoardColumns}
 * and {@link cardColumnId} are the Zod SSOT's own functions, shared with the feature's instant
 * Stages/Status toggle, and a second implementation of either is how a server's first paint and a
 * client's first toggle come to draw different boards.
 *
 * ## Which SSOT helpers are reused, and the two that cannot be
 *
 * Reused verbatim: `buildBoardColumns`, `cardColumnId`, `stageCostCents`, `ticketTotalCents`,
 * `ticketColumnStatus`, `formatTicketMoney`, `TICKET_COLUMN_LABEL`.
 *
 * NOT reused, with reasons rather than silence:
 *  - **`reconcileCard` is not in the SSOT.** It lives in
 *    `apps/web/features/projects/core/ticket-model.ts`, and root CLAUDE.md §2 forbids this package
 *    from reaching into `@features`. Every figure it derives is derived here from the SAME SSOT
 *    primitives it itself calls (`stageCostCents` then `ticketTotalCents` then
 *    `formatTicketMoney`), and {@link dueLabelOf} reproduces its `formatDueDate` output exactly, so
 *    a client-side reconcile is a no-op on every field but one — see {@link workloadOfRow} for the
 *    one that is not, and why.
 *  - **`ticketSpentCents`** is a pure function over {@link BoardCard.payments}, and payments are
 *    always `[]` here (the `finance` schema grants `authenticated` no USAGE — see
 *    {@link NO_PAYMENT_TRAIL}). Calling it would produce a confident `0`, which reads as "nothing
 *    has been spent" rather than "we cannot see the ledger". The client calls it on the array it is
 *    handed, which is the honest place for it.
 *
 * ## Facts about this database the code depends on
 *
 *  - **The schema profile is mandatory.** Every query goes through {@link projectsDb}; without the
 *    profile PostgREST 404s on the table name rather than failing in a way that says why.
 *  - **`marketplace` is not exposed**, so nothing here resolves a blueprint. It does not need to:
 *    `fetchProjectBySlug` already derives the engagement's kind from that FK's mere presence.
 *  - **No cross-schema embedding.** Display parties come from `org.users_public` through
 *    {@link fetchParties}, a second keyed query, never an embed.
 *  - **`projects.ticket_history` has RLS DISABLED and no policy**, while `00002500` grants
 *    `authenticated` ALL on every table in the schema. Any signed-in user can therefore read — and
 *    write — the entire platform's ticket audit log. This read is safe only because it is keyed on
 *    ticket ids that `projects.tickets`' own policy already vetted. **Never widen that key list**,
 *    and never key this query on a project id the tickets read did not first confirm.
 *
 * ## What has no column, and is therefore returned neutral
 *
 * Several fields on this projection have no storage anywhere in the exposed schemas. None is
 * synthesised from something adjacent, because a plausible number is worse than an absent one on a
 * surface whose whole job is to price work: {@link NO_PAYMENT_TRAIL}, {@link NO_SUBMISSION_TREE},
 * {@link NO_ACTIVITY_SIGNAL} and {@link NO_COMMENT_COUNT} each carry their evidence at the point of
 * use. A ticket's intensity and due date per stage ARE stored, on its `required_stages` elements, and
 * its files on `projects.ticket_attachments` (Decision #679).
 */

// #region Caps

/**
 * A hard ceiling on the tickets pulled for one board.
 *
 * {@link BoardListParams} has no cursor and no limit, and {@link BoardPage} has no `hasMore`, so
 * without a bound here a busy pipeline serialises every ticket — each with its stage refs, task
 * list and audit log — into one unpaged response. The number is stated rather than left to
 * PostgREST's `max_rows = 1000` for two reasons: the ticket ids become an `in.(...)` list on the
 * history query's URL (150 uuids is roughly 5.5 KB, comfortably inside the 8 KB request line most
 * proxies allow), and a reader should be able to see the cap without opening a config file three
 * directories away.
 *
 * The truncation is silent by necessity — the projection has nowhere to report it. That is the
 * paging gap, not a defect in this function.
 */
const TICKET_ROW_CAP = 150;

/**
 * A ceiling on audit rows pulled for the whole page, newest first.
 *
 * PostgREST's own `max_rows = 1000` caps this read whatever is asked for, so a per-ticket log is
 * BEST EFFORT by construction: on a board where a handful of tickets have long histories, a quiet
 * ticket can come back with an empty log because the page-wide budget was spent elsewhere. A
 * complete audit log wants its own keyed read against one ticket; the board wants only enough to
 * draw a contributor cascade.
 */
const HISTORY_ROW_CAP = 900;

/** Newest-first audit entries kept per ticket after grouping. Bounds one card's payload. */
const HISTORY_PER_TICKET = 24;

// #endregion

// #region Neutral values (fields with no column)

/**
 * The card's {@link BoardCard.workload}: `projects.tickets.workload_intensity`, the figure the capacity
 * caps are summed against.
 *
 * $W_i$ is the Difficulty Multiplier alone (Decision #338, ruling P4): the CREATE category is a label
 * and weighs nothing, so the client's `reconcileCard` recomputes `workload` as
 * `sum(workloadIntensity(intensity))` over the ticket's stages and agrees with the stored figure
 * until a client raises $W_i$ in answer to a workload report (PM-WP5a), which writes the column
 * alone. The stored figure is the authoritative one, so it is what the card carries.
 */
function workloadOfRow(ticket: { workload_intensity: number | string | null }): number {
	return Math.max(0, num(ticket.workload_intensity) ?? 0);
}

/**
 * A ticket's own default intensity, read from its stages: the one intensity every stage it runs
 * through shares, else `standard`. Nothing stores a ticket-level figure — each `required_stages`
 * element carries its stage's, and `projects.fn_ticket_stage_price` prices each from it.
 */
function ticketIntensityOf(stages: readonly TicketStageRef[]): TicketIntensity {
	const first = stages[0]?.intensity;
	return first && stages.every((s) => s.intensity === first) ? first : "standard";
}

/**
 * Why {@link BoardCard.payments} is always empty.
 *
 * `TicketPaymentEntry` is a projection over `finance.escrows` / `finance.transactions`, and
 * `00002500_permissions_schema_grants.sql` REVOKEs `USAGE ON SCHEMA finance` from `authenticated`
 * without ever re-granting it (root CLAUDE.md §8 Decision #68(a)). `finance` is also absent from
 * `config.toml`'s exposed-schema list, so PostgREST could not reach it even if the grant existed.
 * There is no partial answer available: an empty array is the whole of what this read can say.
 *
 * The Finances tab therefore shows the derived cost breakdown, which comes from the stage rates on
 * the card and is genuine, and no movement history. Nothing is invented to fill the gap: a
 * fabricated "Escrow held" row on a surface about money is the single worst thing this module
 * could emit.
 */
const NO_PAYMENT_TRAIL: BoardCard["payments"] = [];

/**
 * A card with no files the viewer may open. `attachmentCount` is the stored count of every link row
 * (`projects.fn_ticket_attachment_count`), and the list is what the viewer's own RLS returns
 * ({@link fetchTicketAttachments}, Decision #679), so a party sees both agree and nobody else is
 * listed a file they could not open.
 */
const NO_TICKET_ATTACHMENTS: BoardCard["attachments"] = [];

/**
 * Why {@link BoardCard.submissions} and `submissionFiles` are always empty.
 *
 * The deliverable hierarchy is a real read — `projects.stage_submissions` (which does carry
 * `ticket_id`) joined through `projects.submission_files` to `files.items` — and it is the
 * Submissions explorer's own projection, built by its own endpoint from those same rows. Deriving
 * the stage/submitter/unit tree a second time here would be a second implementation of a hierarchy
 * rule, which is the drift this whole read layer is arranged to avoid.
 *
 * Empty is the schema's own default and reads as "nothing has been submitted", which is wrong only
 * for a ticket that has been. The alternative — half a tree, built from a different set of rules,
 * whose segment paths then fail to address the explorer's own nodes — is wrong for every ticket.
 */
const NO_SUBMISSION_TREE: {
	tree: BoardCard["submissions"];
	files: BoardCard["submissionFiles"];
} = { tree: [], files: [] };

/**
 * The activity signal every card gets.
 *
 * `StageActivity` is `new_ticket | revision_requested | stage_invite`, and all three are per-viewer
 * "since you last looked" signals rather than stored states. `revision_requested` has the closest
 * thing to a source (`projects.stage_revision_requests`), but that table records a request against
 * a stage and a ticket with no notion of whether THIS viewer has seen it — so surfacing it would
 * put a permanent icon on a card that never clears. `new_ticket` would have to be derived from
 * `created_at` against a read watermark that does not exist (see {@link NO_UNREAD_SIGNAL}).
 *
 * The field is `.nullable().optional()`, so `null` is a value the schema anticipates: an absent
 * signal reads as "nothing needs you", which is quietly wrong, where an invented one is wrong in
 * the direction people act on.
 */
const NO_ACTIVITY_SIGNAL = null;

/**
 * The comment count every card gets.
 *
 * There is no comment column on `projects.tickets` and no ticket-comment table. Ticket discussion
 * happens in the stage channel (`comms.project_messages`), which is not per-ticket addressable, so
 * there is nothing to count. `0` is the schema's floor and the true count of a thing that does not
 * exist; the alternative would be counting channel messages and labelling them as this ticket's.
 */
const NO_COMMENT_COUNT = 0;

// #endregion

// #region Selected columns

/** The `projects.project_stages` columns a {@link BoardStageRef} needs. */
const STAGE_COLUMNS = [
	"id",
	"slug",
	"project_id",
	"name",
	"description_text",
	"sort_order",
	"status",
	"unit_price_cents",
	"assignment_mode",
	"max_concurrent_intensity",
	"chain_reaction",
	"fixed_start_date",
	"start_dependency_stage_id",
	"start_dependency_lag_days",
	"file_duration_mode",
	"file_duration_days",
	"file_due_date",
	...STAGE_TERM_COLUMNS,
].join(", ");

/** The `projects.tickets` columns one {@link BoardCard} needs. */
const TICKET_COLUMNS = [
	"id",
	"slug",
	"project_id",
	"current_stage_id",
	"current_assignee_id",
	"pinned_assignee_id",
	"owner_user_id",
	"title",
	"text_description",
	"status",
	"priority",
	"attachment_count",
	"required_stages",
	"tasks",
	"due_date",
	"workload_intensity",
	"payment_status",
	"unit_price_cents",
	"sort_order",
	"claimed_at",
	"estimated_delivery_at",
	"due_date_proposed",
	"due_date_proposed_stage_id",
	"due_date_proposed_by",
	"due_date_proposed_at",
	"due_date_proposed_note",
	"hidden_until",
	"updated_at",
].join(", ");

/** The `projects.ticket_history` columns one {@link TicketHistoryEntry} needs. */
const HISTORY_COLUMNS = [
	"id",
	"ticket_id",
	"actor_id",
	"action_type",
	"previous_stage_id",
	"new_stage_id",
	"previous_status",
	"new_status",
	"changes",
	"created_at",
].join(", ");

// #endregion

// #region Row shapes

/** One `projects.project_stages` row as selected by {@link STAGE_COLUMNS}. */
interface StageRow extends StageTermRow {
	id: string;
	/** The stage's `stg-…` route address — what a channel-scoped board's segment carries. */
	slug: string;
	project_id: string;
	name: string | null;
	description_text: string | null;
	sort_order: number | null;
	status: string | null;
	unit_price_cents: number | string | null;
	assignment_mode: string | null;
	max_concurrent_intensity: number | string | null;
	/** `NOT NULL DEFAULT true`: every row states it, so a read never supplies a default of its own. */
	chain_reaction: boolean;
	fixed_start_date: string | null;
	start_dependency_stage_id: string | null;
	start_dependency_lag_days: number | string | null;
	file_duration_mode: string | null;
	file_duration_days: number | string | null;
	file_due_date: string | null;
}

/** One `projects.tickets` row as selected by {@link TICKET_COLUMNS}. */
interface TicketRow {
	id: string;
	slug: string | null;
	project_id: string;
	current_stage_id: string | null;
	current_assignee_id: string | null;
	pinned_assignee_id: string | null;
	owner_user_id: string | null;
	title: string | null;
	text_description: string | null;
	status: string | null;
	priority: string | null;
	attachment_count: number | string | null;
	required_stages: unknown;
	tasks: unknown;
	due_date: string | null;
	workload_intensity: number | string | null;
	payment_status: string | null;
	unit_price_cents: number | string | null;
	sort_order: number | null;
	claimed_at: string | null;
	/** The claimant's estimate (PM-WP5b); absent from rows read before it existed. */
	estimated_delivery_at?: string | null;
	/** The date proposal waiting on a claimed ticket (PM-WP6); all absent or null when none waits. */
	due_date_proposed?: string | null;
	due_date_proposed_stage_id?: string | null;
	due_date_proposed_by?: string | null;
	due_date_proposed_at?: string | null;
	due_date_proposed_note?: string | null;
	hidden_until: string | null;
	updated_at: string;
}

/** One `projects.ticket_history` row as selected by {@link HISTORY_COLUMNS}. */
interface HistoryRow {
	id: string;
	ticket_id: string;
	actor_id: string | null;
	action_type: string | null;
	previous_stage_id: string | null;
	new_stage_id: string | null;
	previous_status: string | null;
	new_status: string | null;
	changes: unknown;
	created_at: string;
}

/** One `projects.project_participants` row, for the assignee pool and the client-side seats. */
interface ParticipantRow {
	profile_type: string;
	profile_id: string;
	role: string | null;
}

/** One `projects.stage_assignments` row, for a stage's roster. */
interface AssignmentRow {
	project_stage_id: string;
	assignee_type: string;
	freelancer_profile_id: string | null;
	status: string | null;
}

interface ViewerSeatRow {
	project_stage_id: string;
	status: string | null;
	team_id: string | null;
}

// #endregion

// #region Scalars

/**
 * Coerce a PostgREST scalar to a finite number, or `null`.
 *
 * PostgREST renders `numeric` and `bigint` as JSON number literals, but a driver or a future
 * serialisation setting can hand either back as a string. Written as one function because the
 * obvious inline alternative, `Number(row.unit_price_cents)`, turns a NULL price into `0` — and a
 * stage that has not been priced and a stage that is free are exactly the two facts the money
 * surface is built on keeping apart.
 */
function num(value: number | string | null | undefined): number | null {
	if (value === null || value === undefined) return null;
	const n = typeof value === "number" ? value : Number(value);
	return Number.isFinite(n) ? n : null;
}

/** A non-negative integer for an `int().min(0)` field, or `null` when there is no value. */
function intAtLeastZero(value: number | string | null | undefined): number | null {
	const n = num(value);
	if (n === null) return null;
	return Math.max(0, Math.round(n));
}

/**
 * A stage's Project Hard Cap on summed `W_i`, or `null` for unlimited.
 *
 * `max_concurrent_intensity` is `numeric(6,2)` with no CHECK, while the Zod field is `min(0)`. A
 * negative cap is not a cap, so it degrades to `null` — "unlimited" — rather than to `0`, which
 * would read as "this stage accepts no work at all" and hide a whole roster's capacity behind a
 * data error.
 */
function toCapacityCap(value: number | string | null | undefined): number | null {
	const cap = num(value);
	return cap === null || cap < 0 ? null : cap;
}

// #endregion

// #region Time labels (UTC only)

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * `Jul 14 · 2:30 PM` — the fixtures' `fmtDateTime`, reproduced.
 *
 * Built from `getUTC*` components rather than `Intl`, deliberately. The server renders this label
 * into the first byte and the island re-renders the same card after its refetch; if the label were
 * formatted in the process's local zone, a server in Europe and a browser in California would
 * disagree about which day a ticket was touched, and the disagreement would surface as a flicker on
 * hydration rather than as an error anywhere a test could see it.
 *
 * Returns `""` for an unparseable timestamp. Every consumer of this string is a `.max()` field with
 * no minimum, so an empty label degrades to a missing caption rather than a thrown page.
 */
function fmtDateTime(iso: string | null | undefined): string {
	const ms = iso ? Date.parse(iso) : NaN;
	if (Number.isNaN(ms)) return "";
	const d = new Date(ms);
	let h = d.getUTCHours();
	const m = d.getUTCMinutes();
	const ampm = h < 12 ? "AM" : "PM";
	h = h % 12 || 12;
	return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()} · ${h}:${
		m.toString().padStart(2, "0")
	} ${ampm}`;
}

/**
 * `Aug 4` / `Aug 4, 2027` — a due date at the resolution a human reads it at.
 *
 * Reproduces `ticket-model.formatDueDate` exactly, including its rule of printing the year only
 * when it is not the current one, so that a client-side `reconcileCard` recomputes the same string
 * rather than swapping the label out from under the reader. It does not call that function: it is
 * app-side (root CLAUDE.md §2), and it goes through `toLocaleDateString`, which this layer may not
 * use — the label must not depend on the server's locale or zone.
 */
function dueLabelOf(iso: string | null, nowMs: number): string | null {
	if (!iso) return null;
	const ms = Date.parse(iso);
	if (Number.isNaN(ms)) return null;
	const d = new Date(ms);
	const label = `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
	return d.getUTCFullYear() === new Date(nowMs).getUTCFullYear()
		? label
		: `${label}, ${d.getUTCFullYear()}`;
}

// #endregion

// #region Parties

/**
 * A {@link ProjectParty} from a public-profile row, clamped to that schema's own bounds.
 *
 * {@link partyOf} composes the name and hands back the username as the handle; it does not clamp,
 * because it serves projections with different bounds. `ProjectPartySchema` caps `name` at 120 and
 * `handle` at 40, while `org.users_public.username` is unbounded `text` carrying only a UNIQUE
 * constraint — so one long username would throw a parse error for an entire board rather than
 * shortening one label.
 */
function boardParty(row: PartyRow | undefined | null): ProjectParty {
	const base = partyOf(row);
	return {
		name: clampOr(base.name, 120, "Unknown"),
		avatar: base.avatar,
		handle: base.handle ? clamp(base.handle, 40) : null,
	};
}

/** A party for a user id, or `null` when there is no id. A missing ROW still yields "Unknown". */
function partyFor(
	userId: string | null | undefined,
	parties: Map<string, PartyRow>,
): ProjectParty | null {
	if (!userId) return null;
	return boardParty(parties.get(userId));
}

/** The de-duplication key for a party list. Mirrors the fixtures' `handle ?? name`. */
function partyKey(party: ProjectParty): string {
	return party.handle ?? party.name;
}

/** Append parties not already present, preserving first-seen order. Mutates and returns `into`. */
function mergeParties(into: ProjectParty[], extra: readonly ProjectParty[]): ProjectParty[] {
	const seen = new Set(into.map(partyKey));
	for (const party of extra) {
		const key = partyKey(party);
		if (seen.has(key)) continue;
		seen.add(key);
		into.push(party);
	}
	return into;
}

// #endregion

// #region Stage mapping

/**
 * `projects.project_stages.assignment_mode` onto the Zod {@link StageAssignmentMode}.
 *
 * `projects.assignment_routing_mode` and the Zod enum agree member for member today, so this is a
 * guard against a future member reaching a client as an unparseable row rather than a translation.
 * `open_pull` is the column's own default and the safe landing place: it is the least restrictive
 * routing, so a stage whose mode we cannot read does not appear to be locked down.
 */
function toAssignmentMode(raw: string | null | undefined): StageAssignmentMode {
	switch (raw) {
		case "round_robin":
		case "manual":
		case "parallel_stream":
			return raw;
		default:
			return "open_pull";
	}
}

/**
 * Whether a stage column may be dragged to reorder.
 *
 * This mirrors `projects.fn_stage_reorder_lock`, the BEFORE UPDATE trigger that will actually
 * refuse the write, rather than the fixtures' looser `status !== "draft"`. The trigger raises when
 * ANY of three things holds:
 *
 *  1. the stage's own `stage_status` is past `open`/`assigned`;
 *  2. a ticket currently routed through the stage has any status other than `backlog`;
 *  3. the stage has any `projects.stage_assignments` row at all.
 *
 * Getting this wrong in the permissive direction offers a drag that the database then refuses,
 * which §D.7.7 treats as a defect of the same class as a broken link. Getting it wrong in the
 * restrictive direction only withholds a control the client could have used, which is recoverable.
 * So every input that is missing resolves toward LOCKED.
 *
 * One residual, stated because it cannot be closed from here: condition (2) is evaluated against
 * the tickets this read actually fetched, and that set is capped at {@link TICKET_ROW_CAP}. On a
 * board large enough to truncate, a non-backlog ticket beyond the cap is invisible and the column
 * can read as unlocked. In practice such a stage almost always trips (1) or (3) as well — a ticket
 * gets claimed by somebody who was assigned — and the trigger is still the real gate, so the worst
 * outcome is a refused drag rather than a corrupted stage order.
 */
function stageLocked(
	stage: StageRow,
	ticketsInStage: readonly TicketRow[],
	assignmentCount: number,
): boolean {
	if (stage.status !== "open" && stage.status !== "assigned") return true;
	if (assignmentCount > 0) return true;
	return ticketsInStage.some((t) => t.status !== "backlog");
}

/** Options for {@link toStageRef} — the per-stage facts that come from other queries. */
interface StageContext {
	/** Every ticket fetched for the engagement, so a stage's live load counts all of them. */
	tickets: readonly TicketRow[];
	/** Stage rosters keyed by stage id, from `projects.stage_assignments`. */
	rosters: Map<string, ProjectParty[]>;
	/** Raw assignment-row counts per stage, for the reorder lock's third condition. */
	assignmentCounts: Map<string, number>;
	/** Every stage's resolved scheduled window, from {@link stageWindows}. */
	windows: Map<string, StageWindow>;
	/** Every stage's display status, from {@link fetchStageDisplays} (PM-S3). */
	displays: ReadonlyMap<string, StageDisplayFact>;
	/** Every stage's opening, from {@link fetchStageOpenings} (PM-D7b). */
	openings: ReadonlyMap<string, StageOpening>;
	/** Every stage's name by id, so a waiting stage names what it waits for. */
	stageNames: ReadonlyMap<string, string>;
}

/** A stage's resolved scheduled window — the pair {@link BoardStageRef} carries. */
export interface StageWindow {
	startAt: string | null;
	endAt: string | null;
}

const DAY_MS = 86_400_000;

/** Parse a timestamptz the row carries, or `null` for anything that is not an instant. */
function instantOf(raw: string | null | undefined): number | null {
	if (!raw) return null;
	const ms = Date.parse(raw);
	return Number.isFinite(ms) ? ms : null;
}

/**
 * The `projects.project_stages` columns {@link stageWindows} reads — exported with it so another
 * surface that needs a stage's due date (the calendar) selects exactly these and resolves them by the
 * SAME rule rather than a second reading of the six columns.
 */
export const STAGE_WINDOW_COLUMNS = [
	"id",
	"fixed_start_date",
	"start_dependency_stage_id",
	"start_dependency_lag_days",
	"file_duration_mode",
	"file_duration_days",
	"file_due_date",
].join(", ");

/** The slice of a stage row {@link stageWindows} needs. */
export type StageWindowRow = Pick<
	StageRow,
	| "id"
	| "fixed_start_date"
	| "start_dependency_stage_id"
	| "start_dependency_lag_days"
	| "file_duration_mode"
	| "file_duration_days"
	| "file_due_date"
>;

/**
 * Resolve every stage's scheduled window from the six scheduling columns.
 *
 * A stage STARTS at `fixed_start_date`, or — when that is null and `start_dependency_stage_id`
 * names a stage whose END resolves — at that end plus `start_dependency_lag_days`. It ENDS at
 * `file_due_date` under `fixed_deadline`, at its start plus `file_duration_days` under
 * `relative_duration`, and nowhere under `no_due_date`; a null mode takes whichever of the two the
 * row actually carries. Nothing else is inferred: a stage whose only date is a dependency on a
 * stage that itself has no end is a stage with no start, and the timeline draws it as one.
 *
 * Dependencies can chain, and the rows arrive in sort order rather than dependency order, so this
 * iterates to a fixed point (bounded by the row count — a cycle simply stops making progress and
 * the stages in it stay unresolved, which is the honest answer to a schedule that depends on
 * itself).
 */
export function stageWindows(rows: readonly StageWindowRow[]): Map<string, StageWindow> {
	const starts = new Map<string, number | null>();
	const ends = new Map<string, number | null>();
	const endFor = (row: StageWindowRow, start: number | null): number | null => {
		const due = instantOf(row.file_due_date);
		const days = intAtLeastZero(row.file_duration_days);
		switch (row.file_duration_mode) {
			case "fixed_deadline":
				return due;
			case "relative_duration":
				return start !== null && days !== null ? start + days * DAY_MS : null;
			case "no_due_date":
				return null;
			default:
				return due ?? (start !== null && days !== null ? start + days * DAY_MS : null);
		}
	};
	for (const row of rows) {
		const start = instantOf(row.fixed_start_date);
		starts.set(row.id, start);
		ends.set(row.id, endFor(row, start));
	}
	for (let pass = 0; pass < rows.length; pass++) {
		let changed = false;
		for (const row of rows) {
			if (starts.get(row.id) !== null || !row.start_dependency_stage_id) continue;
			const predecessorEnd = ends.get(row.start_dependency_stage_id) ?? null;
			if (predecessorEnd === null) continue;
			// Signed (Decision #608 (a)): a negative delay plans the stage that many days before its
			// predecessor's end, the deadline the engine counts it back from.
			const lag = Math.round(num(row.start_dependency_lag_days) ?? 0);
			const start = predecessorEnd + lag * DAY_MS;
			starts.set(row.id, start);
			ends.set(row.id, endFor(row, start));
			changed = true;
		}
		if (!changed) break;
	}
	const out = new Map<string, StageWindow>();
	for (const row of rows) {
		const start = starts.get(row.id) ?? null;
		const end = ends.get(row.id) ?? null;
		out.set(row.id, {
			startAt: start === null ? null : new Date(start).toISOString(),
			endAt: end === null ? null : new Date(end).toISOString(),
		});
	}
	return out;
}

/**
 * One `projects.project_stages` row onto the composer's {@link BoardStageRef}.
 *
 * `ticketCount` deliberately counts EVERY fetched ticket routed through the stage, not the filtered
 * card list: it is the inspector's live-load figure, and a load that changed when the client typed
 * into the search box would be describing the search rather than the stage.
 */
function toStageRef(stage: StageRow, ctx: StageContext): BoardStageRef {
	const inStage = ctx.tickets.filter((t) => t.current_stage_id === stage.id);
	return {
		id: clamp(stage.id, 80),
		slug: clamp(stage.slug, 80),
		name: clampOr(stage.name, 120, "Untitled stage"),
		order: Math.max(0, intAtLeastZero(stage.sort_order) ?? 0),
		status: toStageProjectStatus(stage.status),
		display: stageDisplayFor(ctx.displays, stage, inStage),
		locked: stageLocked(stage, inStage, ctx.assignmentCounts.get(stage.id) ?? 0),
		description: clamp(stage.description_text, 2000),
		unitPriceCents: intAtLeastZero(stage.unit_price_cents),
		members: (ctx.rosters.get(stage.id) ?? []).slice(0, 50),
		ticketCount: inStage.length,
		// Rolled up from the cards once they exist — see `fundedStages` in {@link fetchBoardPage}.
		funding: null,
		assignmentMode: toAssignmentMode(stage.assignment_mode),
		maxConcurrentIntensity: toCapacityCap(stage.max_concurrent_intensity),
		// The column's own default when a row says nothing: the stage chains.
		chainReaction: stage.chain_reaction,
		...stageTermsOf(stage),
		startAt: ctx.windows.get(stage.id)?.startAt ?? null,
		endAt: ctx.windows.get(stage.id)?.endAt ?? null,
		dependsOnStageId: stage.start_dependency_stage_id
			? clamp(stage.start_dependency_stage_id, 80)
			: null,
		...stageOpeningFor(ctx.openings, stage.id, ctx.stageNames),
	};
}

// #endregion

// #region Ticket contents

/**
 * `projects.tickets.tasks` (jsonb) onto the ticket's {@link TicketTask} list.
 *
 * The documented element shape is `{"id", "text", "done", "completed_by": ["user_id", ...]}`. Two
 * spellings of the last key are accepted because the column is unconstrained jsonb written from
 * more than one place, and a checklist that silently loses its attributions is harder to notice
 * than one that never had them.
 *
 * `completedBy` resolves the recorded user ids to parties. A step marked done whose completer is
 * unresolvable keeps the tick and shows an "Unknown" face rather than losing the completion: the
 * done-ness is the ticket's own record, while the face is a lookup that RLS may legitimately
 * withhold.
 */
function toTasks(raw: unknown, parties: Map<string, PartyRow>, prefix: string): TicketTask[] {
	if (!Array.isArray(raw)) return [];
	const out: TicketTask[] = [];
	raw.slice(0, 60).forEach((entry, i) => {
		if (typeof entry !== "object" || entry === null) return;
		const row = entry as Record<string, unknown>;
		const text = typeof row.text === "string" ? row.text : "";
		if (!text.trim()) return;
		const rawCompleters = Array.isArray(row.completed_by)
			? row.completed_by
			: Array.isArray(row.completedBy)
			? row.completedBy
			: [];
		const completedBy = rawCompleters
			.filter((id): id is string => typeof id === "string" && id.length > 0)
			.slice(0, 8)
			.map((id) => boardParty(parties.get(id)));
		out.push({
			id: clampOr(typeof row.id === "string" ? row.id : "", 80, `${prefix}-task-${i}`),
			text: clampOr(text, 240, "Untitled step"),
			done: row.done === true,
			completedBy,
		});
	});
	return out;
}

/** Every user id referenced by a ticket's task list, so the party lookup can be batched. */
function taskCompleterIds(raw: unknown): string[] {
	if (!Array.isArray(raw)) return [];
	const ids: string[] = [];
	for (const entry of raw) {
		if (typeof entry !== "object" || entry === null) continue;
		const row = entry as Record<string, unknown>;
		const list = Array.isArray(row.completed_by)
			? row.completed_by
			: Array.isArray(row.completedBy)
			? row.completedBy
			: [];
		for (const id of list) if (typeof id === "string" && id.length > 0) ids.push(id);
	}
	return ids;
}

/**
 * `projects.tickets.required_stages` (jsonb) onto the ticket's {@link TicketStageRef} list.
 *
 * The stored element is `{"stage_id", "order", "intensity", "due_at"}` — the last two optional, so an
 * element written before them reads as Standard and undated. `intensity` is the ticket's choice in
 * that stage, unless the stage is sold at one fixed intensity, which then reads as the seller's; it
 * prices the stage through the same rule `projects.fn_ticket_stage_price` holds an escrow by. Three
 * fields on the projection have no storage and take neutral values rather than borrowed ones:
 *
 *  - **`brief`** is `""`. The tempting fill is `project_stages.description_text`, but that is the
 *    STAGE's standing brief, which the composer already shows separately as
 *    {@link BoardStageRef.description}. Copying it in would make every ticket appear to carry a
 *    per-ticket brief that nobody wrote for it, and an edit would then read as a change to the
 *    stage.
 *  - **`tasks`** is `[]`. There is no per-ticket-per-stage checklist column:
 *    `project_stages.default_tasks` is the stage TEMPLATE and `tickets.tasks` is the ticket's own
 *    single list; neither is this.
 *  - **`parallel`** is `false`. Nothing records concurrency, so `executionBands` will draw every
 *    stage as its own sequential step. That is the safe reading — describing work as sequential
 *    when it runs together only understates the pace, where the reverse promises a schedule the
 *    pipeline cannot keep.
 *
 * `unitPriceCents` is the STAGE's `unit_price_cents` — the Standard rate; a ticket carries no price
 * of its own, so `tickets.unit_price_cents` is never read (Decision #338 ruling P6; Decision #598) —
 * and `costCents` that rate at the stage's intensity terms, matching `projects.fn_ticket_stage_price`
 * exactly, so the board's total and the escrow cannot disagree about what a ticket costs.
 */
function toStageRefs(
	ticket: TicketRow,
	stagesById: Map<string, StageRow>,
): TicketStageRef[] {
	const raw = Array.isArray(ticket.required_stages) ? ticket.required_stages : [];

	const refs: TicketStageRef[] = [];
	raw.forEach((entry, i) => {
		if (typeof entry !== "object" || entry === null) return;
		const row = entry as Record<string, unknown>;
		const stageId = typeof row.stage_id === "string" ? row.stage_id : null;
		if (!stageId) return;
		const stage = stagesById.get(stageId) ?? null;
		const order = intAtLeastZero(
			typeof row.order === "number" || typeof row.order === "string" ? row.order : null,
		) ?? i;
		// Each stage holds escrow at its own price (Decision #598): the ticket's column prices nothing.
		const unitPriceCents = intAtLeastZero(stage?.unit_price_cents);
		const terms = stage ? stageTermsOf(stage) : null;
		const stored = TicketIntensity.safeParse(row.intensity);
		const intensity = terms?.intensityLocked
			? terms.defaultIntensity
			: stored.success
			? stored.data
			: "standard";
		const due = TicketStageDueAt.safeParse(row.due_at);
		refs.push({
			stageId: clamp(stageId, 80),
			// A required stage the viewer cannot read is a real state: `projects.tickets` lets an
			// assignee see their own ticket while `project_stages` needs project access. The name is
			// `min(1)`, so the absence has to be spelled rather than passed through empty.
			name: clampOr(stage?.name, 120, "Unavailable stage"),
			order,
			status: toStageProjectStatus(stage?.status),
			// The column IS the required list, so membership is the requirement.
			required: true,
			brief: "",
			intensity,
			tasks: [],
			parallel: false,
			dueAt: due.success ? due.data.slice(0, 10) : null,
			costCents: stageCostCents(unitPriceCents, intensity, terms),
			unitPriceCents,
		});
	});

	// Re-index after sorting so `order` matches the array position, the invariant the composer's
	// `normaliseStages` enforces on the client. A stored order with gaps or duplicates would
	// otherwise survive into a pipeline whose step numbers skip.
	return refs
		.sort((a, b) => a.order - b.order)
		.map((ref, i) => ({ ...ref, order: i }));
}

// #endregion

// #region History

/**
 * `projects.ticket_history.action_type` onto the Zod {@link TicketHistoryKind}.
 *
 * The column is unconstrained free text. The values the migrations actually write are
 * `'stage_moved'` and `'status_changed'` (`projects.move_ticket`), and the table's own comment
 * names `'created'`, `'reassigned'` and `'metadata_updated'` as the intended vocabulary. Both
 * spellings of each concept are accepted, since the writer set is not closed.
 *
 * An unknown action falls to `edited`, the only member that claims nothing specific: `created`
 * would assert this was the first event, and `status` would assert a lane change the reader could
 * then look for and not find.
 */
function toHistoryKind(raw: string | null | undefined): TicketHistoryKind {
	switch (raw) {
		case "created":
		case "create":
			return "created";
		case "status_changed":
		case "status":
			return "status";
		case "stage_moved":
		case "stage":
			return "stage";
		case "reassigned":
		case "assigned":
		case "claimed":
			return "assigned";
		case "attachment":
		case "attachment_added":
		case "attachment_removed":
		case "deliverables_copied":
			return "attachment";
		case "submission":
		case "submitted":
		case "auto_approved":
			return "submission";
		case "intensity":
		case "workload_intensity":
			return "intensity";
		case "priority":
			return "priority";
		case "due":
		case "due_date":
		case "due_date_proposed":
		case "due_date_agreed":
		case "due_date_declined":
			return "due";
		case "auto_funded":
		case "auto_fund_queued":
		case "auto_fund_basketed":
		case "auto_fund_approval_requested":
		case "auto_fund_returned":
		case "chain_held":
		case "chain_needs_funding":
		case "chain_off":
		case "chain_waiting":
		case "prepaid_ttl_expired":
		case "claim_expired":
		case "stage_prepaid":
		case "prepaid_stage_held":
		case "prepaid_stage_refunded":
			return "funding";
		case "spawned_project":
			return "linked_project";
		default:
			return "edited";
	}
}

/**
 * The display word for a ticket status inside an audit summary.
 *
 * Delegates to the SSOT's own {@link ticketColumnStatus} + {@link TICKET_COLUMN_LABEL} for the five
 * lane statuses, so the log says "Review" wherever the board's column header says "Review". The two
 * overlay states are named separately because folding them through `ticketColumnStatus` would map
 * both to the backlog lane and print "moved it to New" for a cancellation.
 */
function statusWord(raw: string | null | undefined): string | null {
	if (!raw) return null;
	if (raw === "cancelled") return "Cancelled";
	if (raw === "reported_hidden") return "Frozen";
	const status = toTicketStatus(raw) as TicketStatus;
	return TICKET_COLUMN_LABEL[ticketColumnStatus(status)];
}

/**
 * A stage move in the log's words. The stage is named as the board names it, never wrapped in
 * "the … stage" — a stage is often called "Design stage", and an unnamed one read "the another stage
 * stage". A move out of every stage into the backlog is the New lane (Decision #421); a stage id the
 * schema has since nulled (`ON DELETE SET NULL`) on any other status is a stage since removed.
 */
export function stageMoveSummary(
	move: { toStageId: string | null; toStageName: string | null; toStatus: string | null },
): string {
	if (move.toStageId === null) {
		return move.toStatus === "backlog" ? "moved it to New" : "moved it to a stage since removed";
	}
	return move.toStageName
		? clampOr(`moved it to ${move.toStageName}`, 200, "moved it to another stage")
		: "moved it to another stage";
}

/**
 * A Chain Reaction row in the log's words, naming the stage it moved on to as the board does. A row
 * whose freelancer could not carry on there (`changes.unassigned`: `no_seat` · `capacity`, Decision
 * #593) names the hand-over, not the funding outcome: the ticket went to that stage open to claim.
 */
export function chainSummary(
	action: string | null,
	stageName: string | null,
	unassigned: string | null = null,
): string {
	const name = stageName ? clamp(stageName, 120) : "";
	if (unassigned === "no_seat" || unassigned === "capacity") {
		const where = name ? `moved it on to ${name}` : "moved it on";
		const when = action === "chain_waiting" ? " once it starts" : "";
		const why = unassigned === "no_seat" ? "has no seat there" : "has no room there";
		return clamp(`${where}, open to claim${when}, as its freelancer ${why}`, 200);
	}
	switch (action) {
		case "chain_held":
			return name
				? `held its escrow for ${name} on approval`
				: "held its escrow for the next stage on approval";
		case "chain_needs_funding":
			return name
				? `moved it on to ${name}, where its escrow couldn't be held`
				: "moved it on, where its escrow couldn't be held";
		case "chain_waiting":
			return name
				? `moved it on to ${name}, where work starts once the stage before it completes`
				: "moved it on to a stage that starts once the one before it completes";
		default:
			return name ? `moved it on to ${name}, to be funded there` : "moved it on, to be funded there";
	}
}

/** Why a Chain Reaction row's freelancer did not carry on (`changes.unassigned`), else `null`. */
function unassignedOf(changes: unknown): string | null {
	if (!changes || typeof changes !== "object") return null;
	const why = (changes as Record<string, unknown>).unassigned;
	return typeof why === "string" ? why : null;
}

/**
 * A funding row: the Chain Reaction, written by `projects.force_complete_stage` as the approver; a
 * lapsed claim (`claim_expired`), written by `projects.fn_release_expired_claims` as the claimant whose
 * claim lapsed (Decision #516); the rest by `finance.fn_auto_fund_on_needs_funding` /
 * `fn_auto_fund_drain` as the project owner.
 */
function fundingSummary(action: string | null, stageName: string | null, changes: unknown): string {
	switch (action) {
		case "chain_held":
		case "chain_needs_funding":
		case "chain_off":
		case "chain_waiting":
			return chainSummary(action, stageName, unassignedOf(changes));
		case "auto_funded":
			return "auto-funded this ticket from the business wallet";
		case "auto_fund_queued":
			return "queued this ticket to auto-fund from the business wallet";
		case "auto_fund_basketed":
			return "added this ticket to the business basket";
		case "auto_fund_approval_requested":
			return "asked for approval to auto-fund this ticket";
		case "prepaid_ttl_expired":
			return "got this ticket's prepaid escrow back, as nobody claimed it in time";
		case "claim_expired":
			return "let the claim lapse before starting, so the ticket went back on the board";
		case "stage_prepaid":
			return stageName ? clamp(`prepaid ${stageName}`, 200) : "prepaid a later stage";
		case "prepaid_stage_held":
			return stageName
				? clamp(`held the prepaid escrow for ${stageName}`, 200)
				: "held a prepaid stage's escrow";
		case "prepaid_stage_refunded":
			return stageName
				? clamp(`got the prepayment for ${stageName} back`, 200)
				: "got a prepaid stage's money back";
		default:
			return "reopened this ticket for claims now the wallet covers it";
	}
}

/**
 * The ghosting auto-approve's row (Decision #599), written by `projects.fn_accept_submission` with the
 * client person standing in as its actor: they let the submission approve itself by not reviewing it.
 */
function autoApprovedSummary(changes: unknown): string {
	const days = Number((changes as { after_days?: unknown } | null)?.after_days);
	return Number.isFinite(days) && days > 0
		? clamp(`let the submission approve automatically after ${days} days without a review`, 200)
		: "let the submission approve automatically";
}

/**
 * A one-line summary in the fixtures' voice — the verb phrase only, because the surface renders it
 * as `{actor} {summary}` and a summary that repeated the name would read "Ivy Chen Ivy Chen moved…".
 *
 * `min(1)`, so every branch ends in a real phrase. The fallback names the action rather than
 * inventing one: "updated the ticket" is true of any write this table records.
 */
function historySummary(
	row: HistoryRow,
	kind: TicketHistoryKind,
	stageName: string | null,
): string {
	switch (kind) {
		case "created":
			return "created this ticket";
		case "assigned":
			return "claimed this ticket";
		case "stage":
			return stageMoveSummary({
				toStageId: row.new_stage_id,
				toStageName: stageName,
				toStatus: row.new_status,
			});
		case "status": {
			const word = statusWord(row.new_status);
			return word
				? clampOr(`moved it to ${word}`, 200, "changed the status")
				: "changed the status";
		}
		case "submission":
			return row.action_type === "auto_approved"
				? autoApprovedSummary(row.changes)
				: "submitted work for review";
		case "attachment":
			return attachmentSummary(row.action_type, row.changes);
		case "intensity":
			return "changed the workload intensity";
		case "priority":
			return "changed the priority";
		case "due":
			return dueSummary(row.action_type, row.changes);
		case "funding":
			return fundingSummary(row.action_type, stageName, row.changes);
		case "linked_project":
			// By shape, never by name: the row keeps no title, so a viewer who may not read the linked
			// project (roster isolation, Decision #678) learns only that one exists.
			return "created a linked project";
		default:
			return "updated the ticket";
	}
}

/**
 * A ticket-file entry in the log's words (Decision #679): how many files were attached or removed, or
 * how many approved deliverables were copied back from a linked project. By count only, never a file
 * name or the linked project's title: the whole project reads this log, and the linked project's
 * people and work are not theirs to see (roster isolation, Decision #678).
 */
export function attachmentSummary(action: string | null, changes: unknown): string {
	const raw = changes && typeof changes === "object"
		? (changes as Record<string, unknown>).count
		: null;
	const n = typeof raw === "number" && Number.isInteger(raw) && raw > 0 ? raw : null;
	const files = (one: string, many: string) => (n === null || n === 1 ? one : `${n} ${many}`);
	switch (action) {
		case "attachment_removed":
			return `removed ${files("a file", "files")}`;
		case "deliverables_copied":
			return `copied ${
				files("an approved deliverable", "approved deliverables")
			} from a linked project`;
		default:
			return `attached ${files("a file", "files")}`;
	}
}

/**
 * A due-date entry in the log's words (PM-WP6): a proposal, its acceptance or its refusal names the
 * date, read from the row's `changes.to`; anything else is a plain change of the date.
 */
function dueSummary(action: string | null, changes: unknown): string {
	const to = changes && typeof changes === "object" ? (changes as Record<string, unknown>).to : null;
	const m = typeof to === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(to) : null;
	const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
	const date = m && months[Number(m[2]) - 1] ? `${Number(m[3])} ${months[Number(m[2]) - 1]} ${m[1]}` : null;
	switch (action) {
		case "due_date_proposed":
			return date ? `proposed the date ${date}` : "proposed a new date";
		case "due_date_agreed":
			return date ? `agreed the date ${date}` : "agreed a new date";
		case "due_date_declined":
			return date ? `declined the date ${date}` : "declined a proposed date";
		default:
			return "changed the due date";
	}
}

/**
 * The supporting line under a summary, or `null`.
 *
 * Only an `edited` entry gets one, and only when `changes` actually names fields — for a status or
 * stage move the summary already carries the whole fact, and repeating it underneath is noise
 * dressed as detail. The keys are column names, humanised by replacing underscores; they are not
 * translated to display labels, because inventing a mapping from column to label is how a log comes
 * to name a field the interface does not have.
 */
function historyDetail(row: HistoryRow, kind: TicketHistoryKind): string | null {
	if (kind !== "edited") return null;
	if (typeof row.changes !== "object" || row.changes === null || Array.isArray(row.changes)) {
		return null;
	}
	const keys = Object.keys(row.changes as Record<string, unknown>);
	if (keys.length === 0) return null;
	const named = keys.slice(0, 12).map((key) => key.replace(/_/g, " ")).join(", ");
	return clamp(`Changed: ${named}`, 400) || null;
}

/**
 * One `projects.ticket_history` row onto a {@link TicketHistoryEntry}.
 *
 * `unread` is {@link NO_UNREAD_SIGNAL}. There is no per-viewer read watermark for a ticket's audit
 * log anywhere in the schema — the DM side has `comms.dm_participants.last_read_at` and the project
 * side has nothing — so every entry reads as seen. Deriving it from `created_at` would put an
 * unread marker on every event on every ticket the viewer had not opened today, and a counter in
 * the footer to match.
 *
 * `targetPath` is `[]` for the same reason {@link NO_SUBMISSION_TREE} is empty: a path is only
 * followable if the tree it addresses is present, and it is not. An entry with nowhere to go
 * carrying `[]` is exactly what the schema documents.
 */
function toHistoryEntry(
	row: HistoryRow,
	parties: Map<string, PartyRow>,
	stagesById: Map<string, StageRow>,
): TicketHistoryEntry {
	const kind = toHistoryKind(row.action_type);
	const stageName = row.new_stage_id ? stagesById.get(row.new_stage_id)?.name ?? null : null;
	return {
		id: clampOr(row.id, 80, `${row.ticket_id}-h`),
		kind,
		// `actor_id` is NOT NULL in the schema, so a null actor here means the profile row itself was
		// unreadable rather than that the platform acted. It still resolves to a party ("Unknown")
		// rather than to `null`, which the projection reserves for a genuine system transition.
		actor: partyFor(row.actor_id, parties),
		summary: historySummary(row, kind, stageName),
		detail: historyDetail(row, kind),
		at: row.created_at,
		dateLabel: clamp(fmtDateTime(row.created_at), 28),
		unread: NO_UNREAD_SIGNAL,
		targetPath: [],
	};
}

/**
 * Everyone who has actually touched the ticket, de-duplicated, in the order they first appear.
 *
 * Mirrors the fixtures' `contributorsOf`: the log arrives newest-first, so it is walked backwards
 * to make the cascade read in involvement order. Derived from the audit log rather than from
 * membership on purpose — the header answers "who has been involved", not "who could be".
 *
 * A truncated log (see {@link HISTORY_ROW_CAP}) therefore under-reports contributors rather than
 * inventing them, which is the direction that leaves a face missing instead of a face wrong.
 */
function contributorsOf(history: readonly TicketHistoryEntry[]): ProjectParty[] {
	const out: ProjectParty[] = [];
	for (let i = history.length - 1; i >= 0; i--) {
		const actor = history[i].actor;
		if (actor) mergeParties(out, [actor]);
	}
	return out.slice(0, 24);
}

// #endregion

// #region Card mapping

/**
 * Whether a ticket is inside an open workload-report freeze window.
 *
 * **This is the one genuinely time-dependent value on the board**, and it is derived rather than
 * filtered, for two reasons that only the migrations make visible.
 *
 * First, the freeze is recorded by a status AND a timestamp. `projects.fn_open_workload_report`
 * suspends the ticket as `'reported_hidden'` with its assignee and held escrow kept, and stamps
 * `hidden_until = now() + window` (Decision #290). The stage-table comment states the rendering
 * rule — the card shows the striped Frozen overlay in the New column *while `hidden_until` is in
 * the future* — and the status is honoured too, so a suspension whose window has lapsed but which
 * nothing has resumed yet still reads as Frozen.
 *
 * Second, the row SET is time-dependent too, and not because of anything this function does: the
 * `"View tickets"` policy hides a ticket from a non-owner, non-assignee viewer while
 * `status = 'reported_hidden' AND hidden_until > now()`. So the owner and the assignee see the
 * frozen card — the owner responds to it inside the window — and other project viewers do not. And
 * the clock in that predicate is Postgres's, while the clock below is this process's, so on a skewed
 * server the overlay can flip a second or two before or after the row set would have changed. One
 * `now` is captured for the whole page ({@link fetchBoardPage}) so that at least every card on one
 * board agrees with every other.
 *
 * No WHERE clause excludes these rows. Dropping a card the product deliberately renders would make
 * the board quietly disagree with the workload report that produced it.
 */
function isFrozen(ticket: TicketRow, nowMs: number): boolean {
	if (ticket.status === "reported_hidden") return true;
	if (!ticket.hidden_until) return false;
	const until = Date.parse(ticket.hidden_until);
	return Number.isFinite(until) && until > nowMs;
}

/**
 * `projects.tickets.priority` onto the Zod {@link TicketPriority}.
 *
 * `projects.ticket_priority` and the Zod enum agree member for member. `normal` is the column's own
 * NOT NULL default and the reading that misleads least: an unreadable priority should not sort a
 * ticket to the top of a triage queue.
 */
function toPriority(raw: string | null | undefined): TicketPriority {
	return raw === "low" || raw === "high" || raw === "urgent" ? raw : "normal";
}

/**
 * Whether escrow is currently held against this ticket.
 *
 * `finance.escrows` is unreachable ({@link NO_PAYMENT_TRAIL}), but `projects.tickets.payment_status`
 * is the projects-schema mirror the escrow functions maintain in the same transaction:
 * `finance.fn_hold_ticket_escrow` stamps `escrow_funded`, and the release path stamps `released`
 * when the ticket completes or `partially_released` when it does not. So `partially_released`
 * counts as held — some of the ticket's money has moved and the rest has not — while `released`,
 * `refunded` and `unpaid` do not.
 *
 * This is a genuine column read, not a guess: it is the same value the board's own move warnings
 * are written against.
 */
function escrowHeldOf(paymentStatus: string | null | undefined): boolean {
	return paymentStatus === "escrow_funded" || paymentStatus === "partially_released";
}

/**
 * The ticket's funding scope — what the client has PAID FOR, and for which stages — projected from
 * `projects.tickets.payment_status` + `current_stage_id`.
 *
 * This is the honest reading of the only two columns this read can see, and it is stated as a
 * projection rather than as the truth because the truth lives in `finance.escrows`, which carries the
 * `(project_stage_id, ticket_id)` pair per hold and is unreadable here (no `USAGE` on `finance` —
 * root CLAUDE.md §8 Decision #68(a)):
 *
 *  - `escrow_funded` — `finance.fn_hold_ticket_escrow` holds ONE escrow, against the ticket's
 *    `current_stage_id` at the moment of the claim, and refuses a second while one is held. So the
 *    paid stage is the current one → `per_stage`, `[current_stage_id]`.
 *  - `partially_released` — `fn_release_ticket_escrow` released every held escrow while the ticket
 *    was NOT yet completed (a stage was approved and the ticket moved on). Nothing is held against
 *    the stage it now sits in → `per_stage` with NO paid stage: the card reads Unpaid here and is
 *    withheld from freelancers until this stage is funded, which is exactly the product rule.
 *  - `released` — the ticket completed and every hold paid out → `full`.
 *  - `unpaid` / `refunded` / anything unrecognised → `unpaid`, the safe side.
 *
 * **Known limit, stated rather than hidden:** a funded ticket that `move_ticket` carries to ANOTHER
 * stage keeps `escrow_funded` while its hold stays pinned to the old stage, and this projection would
 * then call the new stage paid. That move is unreachable through the board — a client's drag is
 * locked while a ticket is claimed and being worked ({@link ticketWorkLocked}), and a freelancer's
 * stage board only moves status — but a direct RPC caller could produce it. Closing it needs either
 * `finance` USAGE for the read or a projects-side mirror of the funded stage set, both of which are
 * schema decisions for a human. Distinguishing `full` from `per_stage` BEFORE a claim (a client who
 * bought the whole ticket at checkout) has no column at all today; every pre-claim ticket therefore
 * reads `unpaid` on the live path until a purchase record exists.
 */
function fundingOf(
	paymentStatus: string | null | undefined,
	currentStageId: string | null,
): { paymentScope: TicketPaymentScope; paidStageIds: string[] } {
	switch (paymentStatus) {
		case "escrow_funded":
			return {
				paymentScope: "per_stage",
				paidStageIds: currentStageId ? [currentStageId] : [],
			};
		case "partially_released":
			return { paymentScope: "per_stage", paidStageIds: [] };
		case "released":
			return { paymentScope: "full", paidStageIds: [] };
		default:
			return { paymentScope: "unpaid", paidStageIds: [] };
	}
}

/** Options for {@link toCard} — the per-ticket facts resolved by the secondary reads. */
interface CardContext {
	stagesById: Map<string, StageRow>;
	parties: Map<string, PartyRow>;
	/** Newest-first audit entries keyed by ticket id. */
	history: Map<string, TicketHistoryEntry[]>;
	/** The engagement's currency, for the money label. */
	currency: string;
	/** One clock for the whole page. See {@link isFrozen}. */
	nowMs: number;
	/** The newest card payments funding each ticket and stage, where the viewer can read them (the payer side). */
	lockPayments: LockPayments;
	/** Auto-funded escrows and the business's open billing period (PRODUCT_SPEC §Escrow, Wallets & Finance #4). */
	billing: TicketBillingFacts;
	/** A personal project (Decision #192): its cards carry no funding line. */
	personal: boolean;
	/** Whether the viewer pays for the work, so a funding figure is the whole hold and not the price. */
	viewerIsClient: boolean;
	/** The project's `allow_deadline_bonuses`: a dated stage's hold then carries a bonus beside its price. */
	deadlineBonuses: boolean;
	/** The acting user, whom a pin may name ({@link BoardCard.pinnedToViewer}). */
	viewerId: string;
	/** Tickets with a live dispute the viewer can see (PROJECTS EX2) — the Disputed tag. */
	disputed?: ReadonlySet<string>;
	/**
	 * Tickets Delete would hard-delete (`projects.ticket_deletability`, PM-WP4b) — read for review
	 * authority only; every other card reads as Archive ({@link BoardCard.deletable}).
	 */
	deletable?: ReadonlySet<string>;
	/**
	 * Tickets the viewer may claim now (`projects.get_claimable_ticket_ids`, O·WP6) — {@link BoardCard.claimable}.
	 * `null` when the read failed: the cards then carry no flag and the board falls back to the open rule.
	 */
	claimable?: ReadonlySet<string> | null;
	/** Each ticket's latest workload report the viewer can read (PM-WP5a) — {@link BoardCard.workloadReport}. */
	workloadReports?: ReadonlyMap<string, WorkloadReportRow>;
	/** `projects.can_review_project` for the viewer, asked only when a report is on the page. */
	viewerReviews?: boolean;
	/** The viewer's move authority on the project (PM-WP6): what each card's move flags are judged by. */
	moveAuthority?: ViewerMoveAuthority;
	/** The linked projects the viewer may read, by source ticket (Decision #678) — {@link BoardCard.linkedProjects}. */
	linked?: ReadonlyMap<string, LinkedProjectRef[]>;
	/** The files on each ticket the viewer may open (Decision #679) — {@link BoardCard.attachments}. */
	attachments?: ReadonlyMap<string, TicketAttachment[]>;
}

/**
 * The date proposal waiting on a claimed ticket, as its viewer reads it (PM-WP6 step 7), or `null`.
 * `currentDate` is the proposed stage's `due_at`, or the ticket's own date when it is dated as a whole.
 */
function dueDateProposalOf(
	ticket: TicketRow,
	stages: readonly { stageId: string; dueAt?: string | null }[],
	ctx: CardContext,
): BoardCard["dueDateProposal"] {
	if (!ticket.due_date_proposed_at || !ticket.due_date_proposed) return null;
	const stageId = ticket.due_date_proposed_stage_id ?? null;
	const current = stageId ? stages.find((s) => s.stageId === stageId)?.dueAt ?? null : ticket.due_date;
	const day = (value: string | null | undefined) =>
		value && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;
	const date = day(ticket.due_date_proposed);
	if (!date) return null;
	const note = ticket.due_date_proposed_note ? clamp(ticket.due_date_proposed_note, 500).trim() : "";
	return {
		date,
		stageId,
		currentDate: day(current),
		proposedBy: partyFor(ticket.due_date_proposed_by ?? null, ctx.parties),
		proposedAt: ticket.due_date_proposed_at,
		note: note.length > 0 ? note : null,
		side: ticket.due_date_proposed_by !== null && ticket.due_date_proposed_by === ticket.current_assignee_id
			? "freelancer"
			: "client",
		viewerAnswers: answersDueDateProposal(
			{ proposedBy: ticket.due_date_proposed_by ?? null },
			{ assigneeId: ticket.current_assignee_id },
			ctx.viewerId,
			ctx.moveAuthority ?? NO_MOVE_AUTHORITY,
		),
	};
}

/**
 * One `projects.tickets` row onto a {@link BoardCard}.
 *
 * Money and capacity are never invented for the card. The price is
 * {@link ticketTotalCents} over the stage refs — the same summation the composer's footer performs,
 * so a card and the modal that opens it cannot quote different totals — and the label goes through
 * the SSOT's own {@link formatTicketMoney} so a client-side recompute produces an identical string.
 *
 * `workload` is read straight from `projects.tickets.workload_intensity`, the figure
 * `projects.fn_check_workload_capacity` sums against a freelancer's caps. It is deliberately NOT
 * recomputed from the stages here: a client raising $W_i$ in answer to a workload report writes the
 * column alone, so it is the only authoritative number on the card.
 *
 * The funding line's amount starts from the current stage's resolved price
 * (`projects.fn_ticket_stage_price`). The client reads the whole hold
 * `finance.fn_hold_ticket_escrow` takes — that price, any deadline bonus and their service fee — so
 * "needs £X to start" is the figure they pay; the seller reads the price ({@link holdMinorFor}). A
 * ticket in the stage-less New lane is quoted at the first stage it runs through
 * ({@link ticketStartCents}). The ticket's own `unit_price_cents` is never the amount: it prices nothing
 * (Decision #598).
 */
function toCard(ticket: TicketRow, ctx: CardContext): BoardCard {
	const stages = toStageRefs(ticket, ctx.stagesById);
	const budgetCents = ticketTotalCents(stages);
	const currentPrice = intAtLeastZero(
		ticketStartCents(stages, ticket.current_stage_id) ??
			ctx.stagesById.get(ticket.current_stage_id ?? "")?.unit_price_cents,
	);
	const fundingStageId = fundingStageOf(
		ticket.current_stage_id,
		listedStagesOf(ticket.required_stages),
	);
	const description = clamp(ticket.text_description, 4000).trim();
	const history = ctx.history.get(ticket.id) ?? [];
	const tasks = toTasks(ticket.tasks, ctx.parties, ticket.id);
	const assignee = partyFor(ticket.current_assignee_id, ctx.parties);

	return {
		id: clamp(ticket.id, 120),
		// The column is NOT NULL and trigger-filled, so a row without one cannot exist; the guard only
		// keeps a malformed value (a row written around the CHECK, or a test double) from being offered
		// as an address the route would then refuse.
		slug: ticket.slug && isSlug(ticket.slug, "ticket") ? ticket.slug : undefined,
		title: clampOr(ticket.title, 200, "Untitled ticket"),
		description: description.length > 0 ? description : null,
		/*
		 * The purchasing gate (PRODUCT_SPEC §Creation & Purchasing Gate), read from the flattened
		 * `text_description` alone.
		 *
		 * The database's own gate is WIDER: `projects.fn_enforce_ticket_checkout_desc` lets a
		 * purchase through when `text_description` is non-blank OR the `description` jsonb is
		 * anything but `{}`, and no trigger flattens the second into the first — a writer that
		 * populated only the rich-text document leaves this column empty. So a ticket can be
		 * claimable in Postgres and read as un-briefed here.
		 *
		 * That asymmetry is deliberate in this direction. The client's own `hasContent` recomputes
		 * this flag from the `description` STRING, so reporting `true` beside a `null` description
		 * would simply flip back to `false` on hydration; and being wrong this way withholds a
		 * purchase control the database would have allowed, rather than offering one it will refuse.
		 * The real fix is upstream: the ticket write path should flatten its rich text, as the
		 * column's own comment says it is for.
		 */
		hasDescription: description.length > 0,
		status: toTicketStatus(ticket.status) as TicketStatus,
		stageId: ticket.current_stage_id,
		assignee,
		pinnedTo: partyFor(ticket.pinned_assignee_id, ctx.parties),
		pinnedToViewer: ticket.pinned_assignee_id !== null &&
			ticket.pinned_assignee_id === ctx.viewerId,
		owner: partyFor(ticket.owner_user_id, ctx.parties),
		contributors: contributorsOf(history),
		// `claimed_at` is stamped by `projects.fn_ticket_claim_before` when an assignee attaches.
		// The assignee is checked too because the freeze path clears `claimed_at`'s companion while
		// a ticket mid-review still has one, and the escrow warning this flag gates must not be
		// skipped on a ticket somebody is demonstrably working.
		claimed: ticket.claimed_at !== null || assignee !== null,
		claimedAt: ticket.claimed_at,
		estimatedDeliveryAt: ticket.estimated_delivery_at ?? null,
		escrowHeld: escrowHeldOf(ticket.payment_status),
		deletable: ctx.deletable?.has(ticket.id) ?? false,
		...(ctx.claimable ? { claimable: ctx.claimable.has(ticket.id) } : {}),
		workloadReport: boardWorkloadReportOf(ctx.workloadReports?.get(ticket.id), ticket, {
			id: ctx.viewerId,
			reviews: ctx.viewerReviews ?? false,
		}),
		canReportWorkload: viewerCanReport(ctx.workloadReports?.get(ticket.id), ticket, ctx.viewerId),
		// Who may move it where, and whether a date may be proposed (PM-WP6): the pure rule over the
		// viewer's own authority, which `move_ticket` and the agreement doors ask again.
		...cardMoveFlags(
			{ assigneeId: ticket.current_assignee_id, status: toTicketStatus(ticket.status) as TicketStatus },
			ctx.viewerId,
			ctx.moveAuthority ?? NO_MOVE_AUTHORITY,
		),
		canProposeDueDate: canProposeDueDate(
			{
				assigneeId: ticket.current_assignee_id,
				status: toTicketStatus(ticket.status) as TicketStatus,
				proposalWaiting: Boolean(ticket.due_date_proposed_at),
			},
			ctx.viewerId,
			ctx.moveAuthority ?? NO_MOVE_AUTHORITY,
		),
		dueDateProposal: dueDateProposalOf(ticket, stages, ctx),
		...fundingOf(ticket.payment_status, ticket.current_stage_id),
		personal: ctx.personal,
		funding: ctx.personal ? null : withBillingFacts(
			deriveFundingState(
				fundingTicketOf(ticket, currentPrice, ctx.currency, {
					side: ctx.viewerIsClient ? "payer" : "payee",
					bonusMinor: fundingStageId === null ? 0 : ticketStageBonusCents(
						ticket,
						fundingStageId,
						{ allow_deadline_bonuses: ctx.deadlineBonuses },
						currentPrice,
					),
				}),
				null,
				// A payment naming this ticket (#166), else its stage's — which locks every unfunded ticket in
				// the stage, claimed or not (#197).
				ctx.lockPayments.byTicket.get(ticket.id) ??
					ctx.lockPayments.byStage.get(ticket.current_stage_id ?? "") ?? null,
			),
			{
				autoFunded: ctx.billing.escrows.get(ticket.id)?.autoFunded ?? false,
				releasedAt: ctx.billing.escrows.get(ticket.id)?.releasedAt ?? null,
				invoicePeriod: ctx.billing.invoicePeriod,
				prepaidStageIds: ctx.billing.prepaid.get(ticket.id) ?? [],
			},
		),
		priority: toPriority(ticket.priority),
		intensity: ticketIntensityOf(stages),
		workload: workloadOfRow(ticket),
		dueDate: ticket.due_date,
		dueLabel: dueLabelOf(ticket.due_date, ctx.nowMs),
		budgetCents,
		budgetLabel: budgetCents === null
			? null
			: clamp(formatTicketMoney(budgetCents, ctx.currency), 24),
		currency: ctx.currency,
		activity: NO_ACTIVITY_SIGNAL,
		frozen: isFrozen(ticket, ctx.nowMs),
		disputed: ctx.disputed?.has(ticket.id) ?? false,
		linkedProjects: ctx.linked?.get(ticket.id) ?? [],
		commentCount: NO_COMMENT_COUNT,
		attachmentCount: intAtLeastZero(ticket.attachment_count) ?? 0,
		checklistDone: tasks.filter((t) => t.done).length,
		checklistTotal: tasks.length,
		stages,
		tasks,
		attachments: ctx.attachments?.get(ticket.id) ?? NO_TICKET_ATTACHMENTS,
		history,
		submissions: NO_SUBMISSION_TREE.tree,
		submissionFiles: NO_SUBMISSION_TREE.files,
		payments: NO_PAYMENT_TRAIL,
		// Counted from the entries rather than stored separately, so the footer's number and the
		// markers in the History rail cannot disagree. With {@link NO_UNREAD_SIGNAL} this is always
		// zero; deriving it here rather than hard-coding it means it becomes correct for free on the
		// day a read watermark exists.
		unreadCount: history.filter((h) => h.unread).length,
		updatedAt: ticket.updated_at,
		dateLabel: clamp(fmtDateTime(ticket.updated_at), 28),
		// `sort_order` is nullable — it is manual only inside the New column and left unset
		// elsewhere, where the board orders by recency. `0` is the schema's own reading of "unset".
		sortOrder: ticket.sort_order ?? 0,
	};
}

// #endregion

// #region Board shape

/**
 * The board's pre-resolved title, named for the engagement's archetype. Mirrors the fixtures'
 * `boardTitle` exactly, so a live board and a stubbed one label the same engagement the same way. Who
 * architected the engagement plays no part: a pipeline instantiated from a service is still a Pipeline.
 */
function boardTitle(
	kind: BoardKind,
	format: ProjectFormat,
	structure: ProjectStructure,
): string {
	if (kind === "stage") return "Tasks";
	const archetype = engagementArchetype(format, structure);
	if (archetype === "session") return "Calendar";
	if (archetype === "pipeline") return "Pipeline";
	return "Timeline";
}

/**
 * Whether the acting viewer is on the CLIENT side of the engagement.
 *
 * `viewerRole` already carries the side, exactly as `projects.can_review_project` and the detail read's
 * `resolveViewerIsClient` decide it: an `owner` is the buying side of an engagement they posted, and a
 * seller-owned service (Decision #427) resolves its buyer as `client` and its seller as `freelancer`
 * (`resolveSummaryRole`), so the seller works it from the provider surface. Beyond that, a
 * client-architected project counts its admin and client seats, and a service counts only a `client`
 * seat — its admins are the provider's delegates. It gates the client-only actions (ticket moves,
 * create, funding).
 */
export function viewerIsClientOf(
	engagement: "service" | "project",
	viewerRole: string,
): boolean {
	if (viewerRole === "owner" || viewerRole === "client") return true;
	return engagement === "project" && viewerRole === "admin";
}

/**
 * The stage a channel-scoped board is showing, or `null`.
 *
 * The segment is resolved against the stage's `stg-…` SLUG, which is what the route carries. It is
 * deliberately NOT resolved against `comms.project_channels`: the channel-to-stage mapping belongs to
 * the channel read, and duplicating it here would put a second answer to "which stage is this
 * channel" into the product. Resolving the slug needs no such mapping — the address names the stage
 * directly, which is the reason the route carries it.
 *
 * An unresolvable channel yields `null`, and the caller then returns an EMPTY card list — matching
 * the fixtures, and preferring an empty board to a board that silently shows every stage's tickets
 * under one stage's name.
 *
 * On a Task the segment may also be `discussion` (`DISCUSSION_REF`), which names the Task's root stage
 * — the same rule `findStageChannel` applies to the projection, written over these rows.
 */
function stageForChannel(
	stages: readonly StageRow[],
	channelId: string,
	task: boolean,
): StageRow | null {
	const bySlug = stages.find((s) => s.slug === channelId);
	if (bySlug) return bySlug;
	return task && isDiscussionRef(channelId) ? rootStageOf(stages, (s) => s.sort_order ?? 0) : null;
}

/**
 * Whether a card matches the request's filters.
 *
 * Applied in TypeScript rather than in SQL, for two reasons. The stage list's `ticketCount` is a
 * live-load figure that must count every ticket, not the filtered ones, so the unfiltered set has
 * to be materialised anyway. And `query` is free text going into a `LIKE` pattern, where `%`, `_`
 * and the PostgREST reserved characters each need escaping — a filter this cheap is not worth a
 * class of injection-shaped bug.
 */
function matches(card: BoardCard, params: BoardListParams): boolean {
	if (params.query && !card.title.toLowerCase().includes(params.query.toLowerCase())) return false;
	if (params.assignee && card.assignee?.handle !== params.assignee) return false;
	if (params.priority && card.priority !== params.priority) return false;
	return true;
}

// #endregion

// #region Secondary reads

/** The two `projects.projects` facts the board needs that `ProjectSummary` does not carry. */
interface ProjectFacts {
	currency: string;
	structure: ProjectStructure;
	/** The paying client business, whose billing facts the funding lines read; `null` for an individual. */
	clientBusinessId: string | null;
	/** A personal project (Decision #192): no money, so no card carries a funding line. */
	personal: boolean;
	/** `allow_deadline_bonuses` — whether a ticket may carry a due date. */
	dueDatesEnabled: boolean;
}

/**
 * The engagement's currency, for the money labels, and its structure, for the ticket modal's tabs.
 *
 * A second, single-row read of `projects.projects` rather than a widening of
 * {@link fetchProjectBySlug}: `ProjectSummary` carries neither, that projection is another module's
 * contract, and a board that renders a GBP engagement's tickets with a dollar sign is a money error
 * rather than a cosmetic one. The structure rides the same row so a Task costs no extra round trip.
 *
 * Degrades rather than throwing — `"USD"`, the column's own NOT NULL default, and `standard`, which
 * keeps every tab (see {@link toProjectStructure}), with due dates offered — the database still refuses
 * one the project has not agreed to. A failed lookup should cost a symbol, not a page.
 */
async function fetchProjectFacts(db: SupabaseClient, projectId: string): Promise<ProjectFacts> {
	const { data, error } = await db
		.from("projects")
		.select(
			"currency, structure_variation, client_business_id, is_personal, allow_deadline_bonuses",
		)
		.eq("id", projectId)
		.maybeSingle();
	if (error || !data) {
		return {
			currency: "USD",
			structure: "standard",
			clientBusinessId: null,
			personal: false,
			dueDatesEnabled: true,
		};
	}
	const row = data as {
		currency: string | null;
		structure_variation: string | null;
		client_business_id: string | null;
		is_personal: boolean | null;
		allow_deadline_bonuses: boolean | null;
	};
	return {
		currency: row.currency && row.currency.length === 3 ? row.currency.toUpperCase() : "USD",
		structure: toProjectStructure(row.structure_variation),
		clientBusinessId: row.client_business_id ?? null,
		personal: row.is_personal === true,
		dueDatesEnabled: row.allow_deadline_bonuses === true,
	};
}

/**
 * The engagement's stages, in board order.
 *
 * This one THROWS on failure while its siblings below do not. The stages are the board's columns:
 * without them `buildBoardColumns` produces New and Completed alone, and every stage-routed ticket
 * lands in New — a board that renders confidently and is structurally wrong. That is the shape of
 * failure worth surfacing to the caller so it can fall back rather than paint.
 */
async function fetchStages(db: SupabaseClient, projectId: string): Promise<StageRow[]> {
	const { data, error } = await db
		.from("project_stages")
		.select(STAGE_COLUMNS)
		.eq("project_id", projectId)
		.is("archived_at", null)
		.order("sort_order", { ascending: true });
	if (error) throw new Error(`projects.project_stages read failed: ${error.message}`);
	return (data ?? []) as unknown as StageRow[];
}

/**
 * The engagement's tickets, newest-touched first, capped at {@link TICKET_ROW_CAP}.
 *
 * Throws for the same reason {@link fetchStages} does: the tickets ARE the board.
 *
 * Ordered by `updated_at` rather than by `sort_order` because `sort_order` is nullable — it is
 * manual only inside the New column — so ordering by it would sort every stage-routed ticket into
 * one undefined block and then let the cap take an arbitrary slice of it. Recency at least makes
 * the truncation predictable: what falls off the end is what nobody has touched.
 */
async function fetchTickets(db: SupabaseClient, projectId: string): Promise<TicketRow[]> {
	const { data, error } = await db
		.from("tickets")
		.select(TICKET_COLUMNS)
		.eq("project_id", projectId)
		// An archived ticket left the board when it was deleted (PM-WP4b): it is history, never a card.
		.is("archived_at", null)
		.order("updated_at", { ascending: false })
		.limit(TICKET_ROW_CAP);
	if (error) throw new Error(`projects.tickets read failed: ${error.message}`);
	return (data ?? []) as unknown as TicketRow[];
}

/**
 * The tickets Delete would hard-delete — `projects.ticket_deletability`, which answers
 * `projects.fn_ticket_has_history` for a project the caller reviews and returns no rows for anyone else
 * (PM-WP4b). Degrades to empty: a card read as Archive destroys nothing, and the door asks again.
 */
async function fetchDeletableTickets(db: SupabaseClient, projectId: string): Promise<Set<string>> {
	const { data, error } = await db.rpc("ticket_deletability", { p_project_id: projectId });
	if (error) return new Set();
	return new Set(
		((data ?? []) as { ticket_id: string; deletable: boolean }[]).filter((r) => r.deletable).map((
			r,
		) => r.ticket_id),
	);
}

/**
 * The tickets the viewer may claim now — `projects.get_claimable_ticket_ids` (O·WP6), which asks the
 * predicates `claim_ticket` and `check_ticket_capacity` ask (the live seat, Ready, the routing, the
 * stage open, no live dispute or Fair Exit window, both W_i caps) without taking their locks. `null`
 * when the read fails: the cards then carry no `claimable` flag, and the door answers the claim.
 */
async function fetchClaimableTickets(
	db: SupabaseClient,
	projectId: string,
): Promise<Set<string> | null> {
	const { data, error } = await db.rpc("get_claimable_ticket_ids", { p_project_id: projectId });
	if (error || !Array.isArray(data)) return null;
	return new Set(data.filter((id): id is string => typeof id === "string"));
}

/**
 * Raw audit rows for the given tickets, newest first. `created_at` is `clock_timestamp()`, so rows
 * written by one transaction (a move and the auto-fund row its trigger writes) keep their real order;
 * `id` breaks an exact tie so the order is the same on every read.
 *
 * A separate keyed query rather than an embed, and deliberately so: `projects.ticket_history`
 * carries TWO foreign keys to `projects.project_stages` (`previous_stage_id`, `new_stage_id`), so
 * any embed of that relation raises `PGRST201` unless the constraint is named — a fragile
 * dependency on constraint names for a join this read does not need.
 *
 * The key list is the ticket ids the RLS-scoped tickets read returned, which is also the ONLY thing
 * keeping this query tenant-scoped: the table has row-level security disabled and no policy while
 * `authenticated` holds a blanket grant on the schema (see the module docblock). Widening this
 * filter to a project id, or to no filter at all, would read other tenants' audit logs.
 *
 * Returns `[]` on failure. The log is supporting material for a card that has already resolved.
 */
async function fetchHistoryRows(
	db: SupabaseClient,
	ticketIds: readonly string[],
): Promise<HistoryRow[]> {
	if (ticketIds.length === 0) return [];
	const { data, error } = await db
		.from("ticket_history")
		.select(HISTORY_COLUMNS)
		.in("ticket_id", ticketIds as string[])
		.order("created_at", { ascending: false })
		.order("id", { ascending: false })
		.limit(HISTORY_ROW_CAP);
	if (error) return [];
	return (data ?? []) as unknown as HistoryRow[];
}

/**
 * The engagement's participant rows.
 *
 * Selected without a `profile_type` predicate. `profile_type` is the `profile_type` enum, whose
 * members are exactly `('freelancer','business')` — there is no `'user'` — so a filter written
 * against the intuitive spelling raises `22P02` on every request rather than returning nothing, and
 * this lookup swallows its errors by design. The type is read back and discriminated in
 * TypeScript instead, where being wrong costs a row rather than the query.
 *
 * Returns `[]` on failure, and legitimately does so more often than a reader expects:
 * `projects.project_participants` has no participant SELECT policy at all — only owner-or-public —
 * so a hired freelancer viewing a private engagement sees an empty roster. That is a missing policy
 * in the schema rather than something a query can fix; the same gap is recorded in
 * `documentation/architecture/READ_API_FINDINGS.md` for the feed.
 */
async function fetchParticipants(
	db: SupabaseClient,
	projectId: string,
): Promise<ParticipantRow[]> {
	const { data, error } = await db
		.from("project_participants")
		.select("profile_type, profile_id, role")
		.eq("project_id", projectId);
	if (error) return [];
	return (data ?? []) as unknown as ParticipantRow[];
}

/**
 * Stage assignment rows for the given stages.
 *
 * Feeds two things: each stage's roster ({@link BoardStageRef.members}) and the third condition of
 * the reorder lock ({@link stageLocked}). Returns `[]` on failure, which withholds a roster and —
 * because the lock resolves toward locked — withholds a drag rather than offering one the database
 * will refuse.
 */
async function fetchAssignments(
	db: SupabaseClient,
	stageIds: readonly string[],
): Promise<AssignmentRow[]> {
	if (stageIds.length === 0) return [];
	const { data, error } = await db
		.from("stage_assignments")
		.select("project_stage_id, assignee_type, freelancer_profile_id, status")
		.in("project_stage_id", stageIds as string[]);
	if (error) return [];
	return (data ?? []) as unknown as AssignmentRow[];
}

async function fetchViewerSeats(
	db: SupabaseClient,
	projectId: string,
): Promise<ViewerSeatRow[]> {
	const { data, error } = await db.rpc("get_viewer_stage_seats", { p_project_id: projectId });
	if (error || !Array.isArray(data)) return [];
	return data as ViewerSeatRow[];
}

// #endregion

// #region Pin candidates

/**
 * Who a ticket on this stage may be pinned to (Decision #547): each freelancer holding a LIVE seat on
 * it — `assigned` or `accepted`, the statuses `projects.fn_holds_live_seat` reads — with the summed
 * $W_i$ of the tickets they hold on it now. A team seat's members are live-seat holders too, but their
 * roster is the team's own read, so they are not listed here (the door still accepts them).
 */
function pinCandidatesOf(
	stageId: string,
	assignments: readonly AssignmentRow[],
	tickets: readonly TicketRow[],
	parties: Map<string, PartyRow>,
): PinCandidate[] {
	const out: PinCandidate[] = [];
	for (const row of assignments) {
		const userId = row.freelancer_profile_id;
		if (row.project_stage_id !== stageId || row.assignee_type !== "freelancer" || !userId) continue;
		if (row.status !== "assigned" && row.status !== "accepted") continue;
		if (out.some((c) => c.userId === userId)) continue;
		const load = tickets
			.filter((t) =>
				t.current_stage_id === stageId && t.current_assignee_id === userId &&
				HELD_TICKET_STATUSES.has(toTicketStatus(t.status) as TicketStatus)
			)
			.reduce((sum, t) => sum + (Number(t.workload_intensity) || 0), 0);
		out.push({ userId: clamp(userId, 80), party: boardParty(parties.get(userId)), load });
	}
	return out.slice(0, 50);
}

// #endregion

// #region The read

/**
 * The board page for one engagement, or `null` when there is no such project.
 *
 * `null` means "no such row" and is the caller's 404. A thrown {@link Error} — always naming the
 * table — means the query itself failed, which the service catches, logs and answers `503` for
 * (PRD-B1). Secondary lookups (parties, history, participants, stage rosters, currency) never throw:
 * each degrades to a neutral value, so one withheld join costs a face or a label rather than the
 * page that had already resolved around it.
 *
 * ## The three waves, and why they are not one
 *
 * The reads run in three dependency-ordered waves rather than in series, because none of the
 * queries inside a wave depends on another's result and awaiting them one at a time would add every
 * latency to every board render:
 *
 *  1. the project (its own resolver, which also settles visibility);
 *  2. currency, stages, tickets and a provider viewer's own seats, all keyed on the project id;
 *  3. history, participants and stage assignments, keyed on the ids wave 2 returned;
 *  4. parties, which needs every user id the first three waves collected — assignees, ticket
 *     owners, audit actors, checklist completers, participants and stage rosters — resolved in one
 *     `.in()` rather than per row.
 *
 * ## Which clock
 *
 * One `now` is captured at the top and threaded through every derivation ({@link isFrozen},
 * {@link dueLabelOf}). Reading `Date.now()` at each call site would let two cards on the same board
 * straddle a midnight or a freeze expiry and disagree about the same instant.
 */
export async function fetchBoardPage(
	actor: ReadActor & { accessToken: string },
	params: BoardListParams,
): Promise<BoardPage | null> {
	const nowMs = Date.now();

	// Wave 1 — the engagement. Resolved through the feed's own project resolver rather than a local
	// read, so the workspace label, the viewer's role and the engagement kind are computed exactly
	// once in the codebase. It resolves by SLUG, which is what `/projects/[projectId]` carries.
	const summary = await fetchProjectBySlug(actor, params.projectId);
	if (!summary) return null;

	const db = projectsDb(actor);
	const viewerIsClient = viewerIsClientOf(summary.kind, summary.viewerRole);

	// Wave 2 — everything keyed on the project id.
	const [
		{ currency, structure, clientBusinessId, personal, dueDatesEnabled },
		stageRows,
		ticketRows,
		viewerSeats,
		displays,
		openings,
		moveAuthority,
		claimable,
	] = await Promise.all([
		fetchProjectFacts(db, summary.id),
		fetchStages(db, summary.id),
		fetchTickets(db, summary.id),
		viewerIsClient ? Promise.resolve<ViewerSeatRow[]>([]) : fetchViewerSeats(db, summary.id),
		fetchStageDisplays(db, [summary.id]),
		fetchStageOpenings(db, summary.id),
		fetchViewerMoveAuthority(actor.accessToken, summary.id),
		// The client side claims nothing: no seat is theirs, so no read is spent on them.
		viewerIsClient ? Promise.resolve(new Set<string>()) : fetchClaimableTickets(db, summary.id),
	]);

	const stageIds = stageRows.map((s) => s.id);
	const ticketIds = ticketRows.map((t) => t.id);

	// Wave 3 — everything keyed on the ids wave 2 returned.
	const [
		historyRows,
		participantRows,
		assignmentRows,
		lockPayments,
		billing,
		disputed,
		deletable,
		workloadReports,
		linked,
		attachments,
	] = await Promise.all([
		fetchHistoryRows(db, ticketIds),
		fetchParticipants(db, summary.id),
		fetchAssignments(db, stageIds),
		latestLockPayments(actor.accessToken, stageIds),
		ticketBillingFacts(
			actor.accessToken,
			summary.id,
			ticketIds,
			clientBusinessId,
			new Date(nowMs),
		),
		liveDisputedTicketIds(actor.accessToken, ticketIds),
		viewerIsClient ? fetchDeletableTickets(db, summary.id) : Promise.resolve(new Set<string>()),
		fetchLatestWorkloadReports(db, ticketIds),
		// Under the viewer's JWT: each linked project's own RLS decides, so a freelancer seated here sees none.
		fetchLinkedProjects(db, ticketIds),
		// Under the viewer's JWT too: the ticket's parties read its files, nobody else (Decision #679).
		fetchTicketAttachments(actor, ticketIds, nowMs),
	]);
	// Review authority decides who is offered the answer to a report, and it reaches a paying business's
	// other members, whom the viewer's role does not name: so the database is asked, once a report exists.
	const viewerReviews = workloadReports.size > 0 ? await fetchViewerReviews(db, summary.id) : false;

	// Wave 4 — one party lookup for every person named anywhere on the page.
	//
	// `profile_id` is only a user id when `profile_type` is `'freelancer'`; a `'business'` row
	// carries a business id, which would resolve to no profile and surface as an "Unknown" seat on
	// the assignee filter. Discriminated here in TypeScript rather than in the query, for the enum
	// reason given on {@link fetchParticipants}.
	const personParticipants = participantRows.filter((p) => p.profile_type === "freelancer");
	const parties = await fetchParties(actor, [
		...ticketRows.map((t) => t.current_assignee_id),
		...ticketRows.map((t) => t.pinned_assignee_id),
		...ticketRows.map((t) => t.owner_user_id),
		...ticketRows.map((t) => t.due_date_proposed_by ?? null),
		...ticketRows.flatMap((t) => taskCompleterIds(t.tasks)),
		...historyRows.map((h) => h.actor_id),
		...personParticipants.map((p) => p.profile_id),
		...assignmentRows.map((a) => a.freelancer_profile_id),
	]);

	// #region Stage list
	const stagesById = new Map(stageRows.map((s) => [s.id, s]));
	const rosters = new Map<string, ProjectParty[]>();
	const assignmentCounts = new Map<string, number>();
	for (const row of assignmentRows) {
		assignmentCounts.set(
			row.project_stage_id,
			(assignmentCounts.get(row.project_stage_id) ?? 0) + 1,
		);
		// A team assignment carries `team_id` and no user, so it contributes to the LOCK (a stage
		// with any assignment cannot be reordered) but not to the roster, which is a list of people.
		if (row.assignee_type !== "freelancer" || !row.freelancer_profile_id) continue;
		// `stage_assignments.status` is unconstrained free text; the values observed across the
		// migrations are assigned / accepted / released / cancelled / declined / completed /
		// pending_funding. Only the two that mean the seat is no longer held are excluded, because a
		// deny-list of the states that end an assignment is safer than an allow-list of the ones
		// that start it: a new state added tomorrow should show a member, not silently hide one.
		if (row.status === "cancelled" || row.status === "declined") continue;
		const roster = rosters.get(row.project_stage_id) ?? [];
		mergeParties(roster, [boardParty(parties.get(row.freelancer_profile_id))]);
		rosters.set(row.project_stage_id, roster);
	}

	const windows = stageWindows(stageRows);
	const stageNames = new Map(stageRows.map((s) => [s.id, clampOr(s.name, 120, "Untitled stage")]));
	// Review authority on a project with a roster routes and pins (Decision #547); the doors re-check
	// it, `hire` included.
	const canPin = viewerIsClient && !personal;
	const stages: BoardStageRef[] = stageRows.map((stage) => ({
		...toStageRef(stage, {
			tickets: ticketRows,
			rosters,
			assignmentCounts,
			windows,
			displays,
			openings,
			stageNames,
		}),
		pinnable: canPin ? pinCandidatesOf(stage.id, assignmentRows, ticketRows, parties) : [],
	}));
	// #endregion

	// #region Cards
	const historyByTicket = new Map<string, TicketHistoryEntry[]>();
	for (const row of historyRows) {
		const list = historyByTicket.get(row.ticket_id) ?? [];
		// The rows arrive newest-first from the query, so appending preserves that order and the cap
		// keeps the most recent events rather than an arbitrary slice.
		if (list.length < HISTORY_PER_TICKET) list.push(toHistoryEntry(row, parties, stagesById));
		historyByTicket.set(row.ticket_id, list);
	}

	const kind: BoardKind = params.channelId ? "stage" : "project";
	const view: BoardView = params.view ?? "stages";
	const cardContext: CardContext = {
		stagesById,
		parties,
		history: historyByTicket,
		currency,
		nowMs,
		lockPayments,
		billing,
		personal,
		viewerIsClient,
		deadlineBonuses: dueDatesEnabled,
		viewerId: actor.userId,
		disputed,
		deletable,
		claimable,
		workloadReports,
		viewerReviews,
		moveAuthority,
		linked,
		attachments,
	};

	const allCards = ticketRows.map((ticket) => toCard(ticket, cardContext));
	const columns = buildBoardColumns(stages, view, kind);

	/*
	 * A card whose column does not exist would vanish from the board without a trace — it is in
	 * `cards`, it renders in no lane, and nothing anywhere reports it. That is reachable rather than
	 * theoretical: `projects.tickets` lets an assignee read their own ticket via
	 * `current_assignee_id = auth.uid()`, while `projects.project_stages` requires project access,
	 * so a freelancer with no participant row sees the ticket and not the stage it points at.
	 *
	 * The check runs through {@link cardColumnId}, the SAME placement rule the client applies, so it
	 * cannot drift from the thing it is protecting. It is deliberately evaluated against the STAGES
	 * grouping rather than the requested `view`: the Stages/Statuses toggle is instant and
	 * client-side with no refetch, so a card has to be placeable in BOTH groupings, and only the
	 * Stages view turns a `stageId` into a column id. An unplaceable card falls back to the New
	 * column (`stageId: null`), which is where a ticket with no reachable stage belongs.
	 */
	const stageViewColumnIds = new Set(
		buildBoardColumns(stages, "stages", "project").map((c) => c.id),
	);
	const placed = allCards.map((card) =>
		stageViewColumnIds.has(cardColumnId(card, "stages", "project"))
			? card
			: { ...card, stageId: null }
	);

	let cards = placed;
	if (kind === "stage") {
		const stage = stageForChannel(
			stageRows,
			params.channelId ?? "",
			isTaskProject(summary.format, structure),
		);
		cards = stage ? placed.filter((c) => c.stageId === stage.id) : [];
	}
	cards = cards.filter((card) => matches(card, params));

	/*
	 * Provider visibility — applied on the READ, never left to the island.
	 *
	 * The stages this viewer is onboarded to are the ones where they hold a seat that
	 * {@link countsAsOnboarded} (the same deny-list guard the setup surface's locks read, so the two
	 * cannot disagree about what "onboarded" means) — their own, or one held by a team they are an
	 * active member of (`projects.get_viewer_stage_seats`; RLS shows a non-owner neither, and the
	 * RLS-read rows stay as the fallback when that read fails) — plus the stage of any ticket they
	 * currently hold: an assignee IS onboarded to the stage of their own ticket, whether or not the
	 * assignment row was ever written. RLS's `"View tickets"` policy lets any participant read every
	 * ticket of the project; this is the layer that turns that into "only what you are paid and seated
	 * for".
	 */
	const viewerStageIds = viewerIsClient ? [] : [
		...new Set([
			...viewerSeats
				.filter((seat) => countsAsOnboarded(seat.status ?? ""))
				.map((seat) => seat.project_stage_id),
			...assignmentRows
				.filter((row) =>
					row.assignee_type === "freelancer" && row.freelancer_profile_id === actor.userId &&
					countsAsOnboarded(row.status ?? "")
				)
				.map((row) => row.project_stage_id),
			...ticketRows
				.filter((t) => t.current_assignee_id === actor.userId && t.current_stage_id)
				.map((t) => t.current_stage_id as string),
		]),
	].map((id) => clamp(id, 80));
	if (!viewerIsClient) cards = providerVisibleCards(cards, viewerStageIds);

	// A stage's funding rolls up what this viewer may see, before the list filters narrow the page; what
	// it asks the client to pay is summed here too, per currency, never in the island (O·WP6, L-08).
	const visible = viewerIsClient ? placed : providerVisibleCards(placed, viewerStageIds);
	const fundedStages = stages.map((stage) => {
		const own = visible.filter((c) => c.stageId === stage.id);
		return {
			...stage,
			funding: rollupFundingState(own.flatMap((c) => (c.funding ? [c.funding] : []))),
			fundingAsk: fundingAskOf(own),
		};
	});
	// #endregion

	// #region Seats
	// The provider side: participants whose mapped role is not a buying seat. `role` is free text
	// whose only written value is `'assignee'`, which {@link toMemberRole} resolves to `freelancer`.
	const clientRoles = new Set(["client", "owner", "admin", "manager"]);
	const assignees: ProjectParty[] = [];
	const clientMembers: ProjectParty[] = [];
	for (const row of personParticipants) {
		const party = boardParty(parties.get(row.profile_id));
		if (clientRoles.has(toMemberRole(row.role))) mergeParties(clientMembers, [party]);
		else mergeParties(assignees, [party]);
	}
	/*
	 * Union in the people actually holding tickets. The participant read is frequently empty for a
	 * non-owner viewer (see {@link fetchParticipants}), and an assignee filter with no options
	 * beside cards that visibly name their assignee is a control that is offered and then refuses.
	 * These are real, visible people rather than an inference — every one of them is named on a card
	 * on this same board.
	 */
	mergeParties(
		assignees,
		allCards.map((c) => c.assignee).filter((p): p is ProjectParty => p !== null),
	);

	/*
	 * Client-side seats exist only where "which of us owns this" is a real question. On a personal
	 * engagement there is nobody to hand a ticket to, which is why the selector is absent there
	 * rather than empty.
	 *
	 * On a shared workspace this list is the participant rows alone. The buying side's full seat
	 * roster lives in `org.team_members` / `org.business_members` / `org.enterprise_members` —
	 * the workspace domain's read, behind its own gate — and composing it here would offer a
	 * selector naming people this module cannot confirm are on the engagement at all.
	 */
	const seats = summary.scopeType === "personal" ? [] : clientMembers.slice(0, 60);
	// #endregion

	return {
		scope: params.channelId ? "channel" : "project",
		kind,
		projectId: clamp(params.projectId, 120),
		channelId: params.channelId ? clamp(params.channelId, 120) : null,
		format: summary.format,
		structure,
		dueDatesEnabled,
		title: boardTitle(kind, summary.format, structure),
		currency,
		view,
		viewerIsClient,
		canPin,
		engagementKind: summary.kind,
		viewerStageIds,
		columns,
		cards,
		fundingAsk: fundingAskOf(cards),
		stages: fundedStages,
		assignees,
		workspaceKind: summary.scopeType,
		workspaceLabel: clampOr(summary.scopeLabel, 120, "Personal"),
		clientMembers: seats,
		viewerId: clamp(actor.userId, 80),
		total: cards.length,
	};
}

// #endregion

// #region Ticket lookup (the deep link)

/**
 * Where a ticket lives, by its `tkt-…` slug: the `prj-…` slug of the engagement it belongs to, or
 * `null` when no row answers to it.
 *
 * "No row" is deliberately the SAME answer for a ticket that does not exist and one the viewer may
 * not see. The read runs under the caller's own JWT, so RLS on `projects.tickets` withholds the
 * second case before this function can tell the two apart — and it must not try to: a deep link is
 * pasted from anywhere, so distinguishing "no such ticket" from "not yours" would let anyone probe
 * which addresses are real (the `/share/[slug]` precedent, Decision #67).
 *
 * Two single-row reads rather than a join: PostgREST's embedded-resource syntax needs a foreign-key
 * relationship it can see, and `tickets.project_id → projects.id` is one, but the join would also be
 * the only embedded read in this module, and a second shape for one lookup is not worth the
 * discount of one round trip on a path that runs once per deep link.
 */
export async function fetchTicketLocation(
	actor: ReadActor & { accessToken: string },
	slug: string,
): Promise<{ projectSlug: string } | null> {
	if (!isSlug(slug, "ticket")) return null;
	const db = projectsDb(actor);
	const ticket = await db.from("tickets").select("project_id").eq("slug", slug).maybeSingle();
	if (ticket.error) throw new Error(`projects.tickets read failed: ${ticket.error.message}`);
	const projectId = (ticket.data as { project_id?: string } | null)?.project_id;
	if (!projectId) return null;
	const project = await db.from("projects").select("slug").eq("id", projectId).maybeSingle();
	if (project.error) throw new Error(`projects.projects read failed: ${project.error.message}`);
	const projectSlug = (project.data as { slug?: string } | null)?.slug;
	return projectSlug ? { projectSlug } : null;
}

// #endregion
