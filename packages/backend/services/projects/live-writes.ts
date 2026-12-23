import {
	type ArchiveProject,
	type ChatMessage,
	type CommitTicket,
	CONTRACT_ADDENDUM_MAX,
	contractPublishRefusal,
	countsAsOnboarded,
	type CreatedProject,
	CreatedProjectSchema,
	createFormatToColumns,
	type CreateProject,
	type CreateSubmission,
	cumulativeStageCents,
	DEFAULT_STAGE_SETUP,
	type DeleteStageResult,
	FIELD_LOCKED_POST_ONBOARDING,
	isSingleRoomEngagement,
	isStageGuardCode,
	isStaleSetupWrite,
	isTaskProject,
	liveVisibilityFor,
	lockedStagePriceIds,
	MAX_PROJECT_ATTACHMENTS,
	MAX_STAGE_SKILLS,
	messageDeltaFor,
	messageDeltaText,
	MILESTONE_MAX,
	type MoveTicket,
	NEW_LANE_REFUSAL_MESSAGE,
	normaliseSeats,
	pricedStages,
	PROJECT_PRICE_LOCK_REASON,
	type ProjectAttachment,
	type ProjectCreateFormat,
	type ProjectFormat,
	projectPriceLocked,
	type ProjectRoleSetup,
	type ProjectRules,
	type ProjectSetup,
	type ProjectStatus,
	type ProjectStructure,
	reconcileSetup,
	resolveStageStart,
	ROLE_INSTRUCTIONS_MAX,
	ROLES_EXCEED_SEATS,
	screeningQuestionsOf,
	seatBudgetOf,
	SERVICE_STAGE_REFUSAL_MESSAGE,
	SHAPE_LOCK_REASON,
	shapeLocked,
	SKILL_LABEL_MAX,
	STAGE_DELAY_MAX_DAYS,
	STAGE_NOT_INCLUDED_MESSAGE,
	STAGE_PRICE_LOCK_REASON,
	STAGE_WAITING_PREFIX,
	type StageDependency,
	type StageSetup,
	type StageStaffingRole,
	type StageTask,
	STALE_MOVE_MESSAGE,
	STALE_SETUP_MESSAGE,
	STALE_SETUP_WRITE,
	submissionNumberSegment,
	type SubmissionUnit,
	taskStagePriceCents,
	ticketDueFromStages,
	UNCLAIMED_WORK_MESSAGE,
	type UpdateProject,
} from "@projective/types/projects";
import { MAX_ACCEPT_TOKENS } from "@projective/types/files";
import type { SendMessageInput } from "@projective/types/messaging";
import type { IntakeField } from "@projective/types/services";
import { flattenRichText, plainTextToHtml } from "@projective/types/richtext";
import type { SupabaseClient } from "supabaseClient";
import { businessAuthorityRefusalFromMessage } from "../../core/business-authority.ts";
import { publicCopyRefusal } from "../../core/public-copy.ts";
import { PII_REFUSAL_ERROR } from "@projective/types/comms";
import type { FailureDetails, FieldErrors } from "../ServiceResult.ts";
import type { ReadActor } from "../read-actor.ts";
import {
	clamp,
	clampOr,
	commsDb,
	fetchParties,
	filesDb,
	orgDb,
	projectsDb,
	resolveConfigureAuthority,
	senderOf,
	toSubmissionStatus,
} from "./live-support.ts";
import { getServiceClient, getUserClient } from "../../core/supabase.ts";
import { belowMinimumFieldErrors, belowMinimumRefusal } from "../finance/minimum-price.ts";
import {
	clearPublicCopyWrite,
	type PublicCopyWriteDeps,
} from "../moderation/public-text-screen.ts";
import { AutoFundMode, PrepaidStageRowSchema } from "@projective/types/finance";
import { resolveChannelRef, UUID_RE } from "./live-support.ts";
import { fetchMessageAttachments } from "./message-attachments.ts";
import { screenSurface, surfacePorts } from "../messaging/surface-screen.ts";
import { isStaleBearer } from "./stale-bearer.ts";
import { linkSourceRefusal, type ResolvedLink, resolveLinkSource } from "./live-links.ts";
import { prepareLinkShares } from "../files/link-shares.ts";
import { batchFieldOf, type BatchId, type BatchRef, WriteBatch } from "./write-batch.ts";
import {
	REPLY_ORIGINAL_COLUMNS,
	REPLY_REFUSAL_MESSAGE,
	replyFromRow,
	type ReplyOriginalRow,
	replyRefusal,
} from "./message-replies.ts";

/**
 * live-writes — the RLS-scoped WRITE path for the projects domain.
 *
 * Every statement here runs under the caller's own JWT through {@link getUserClient}, so the policies
 * on `projects.*` and `comms.*` are what decide whether it lands. Nothing in this module authorises
 * anything: it maps a validated payload onto columns, states the traps at the site that can spring
 * them, and reports a refusal in the caller's own words.
 *
 * ## `projects.tickets` is governed by eleven triggers, and two of them move money
 *
 * A ticket is not an ordinary row. The four that shape every write here are stated again at each
 * write site, because the failure they cause is a raised exception in the middle of a save rather
 * than a validation message a form can render:
 *
 * - `fn_enforce_ticket_due_date` RAISES when `due_date IS NOT NULL` and the parent project's
 *   `allow_deadline_bonuses` is false. A due date is therefore REFUSED with a field error before the
 *   statement is built, never sent to a write that will abort.
 * - `fn_enforce_ticket_checkout_desc` RAISES on entering `claimed`/`in_progress` with an empty
 *   description — the purchasing gate, enforced in the database as well as in the composer.
 * - `fn_ticket_ordering_guard` RAISES when `sort_order` changes while `status <> 'backlog'`, so a
 *   manual position is only ever sent for the backlog lane.
 * - `trg_ticket_escrow_sync` **MOVES MONEY** on a status write: a plain
 *   `UPDATE ... SET status = 'completed'` releases escrow to the freelancer. Status is treated here
 *   as a money-moving column, so every transition goes through `projects.move_ticket`, which checks
 *   delivery authority and writes the audit row before the trigger fires.
 *
 * ## There is no transaction envelope
 *
 * PostgREST gives one statement per request, so a multi-part save — project columns, then stages,
 * then an order — is several independent commits. A later part failing therefore leaves the earlier
 * parts written. That is stated rather than hidden: each part reports its own refusal with a field
 * key, so the owner is told which half did not land instead of being shown a generic failure over a
 * half-saved form. A genuine all-or-nothing save needs one `SECURITY DEFINER` RPC that takes the
 * whole payload, which is a schema decision rather than something this layer may invent.
 */

// #region Constants
/** The prefixes a client mints for a row that does not exist yet. */
const DRAFT_STAGE_PREFIX = "stage-draft-";
const DRAFT_ROLE_PREFIX = "role-draft-";

/** Zod bounds the projections clamp against. */
const TITLE_MAX = 160;
const NAME_MAX = 120;
const RICH_TEXT_MAX = 8000;
// #endregion

// #region Row shapes
/**
 * ## Why several row fields below are declared OPTIONAL
 *
 * `projects.nda_source` / `nda_document_id` and the six per-stage configuration terms are declared in
 * `00000015_tables_projects.sql`, but this repository authors migrations without applying them (root
 * CLAUDE.md §8 Decision #67(a)) — so a live database can legitimately be a schema behind the file.
 *
 * They are still SELECTed. A projection that never asks for a column can never return it, which would
 * make the Stage-2 surface permanently blank rather than temporarily degraded; and PostgREST answers
 * a request for a missing column with `42703`, which this module turns into a thrown read, which
 * `ProjectBackendService.setup` catches and answers from the fixtures. So the page still renders.
 *
 * The optional declarations cover the narrower case the throw does not: a row that RESOLVED but
 * carries less than the interface claims. There, a field with no column comes back NEUTRAL and is
 * never invented — the precedent every live module in this folder already follows, where presence
 * returns `offline` rather than a plausible guess.
 */

/** The `projects.projects` columns the setup projection is built from. */
interface SetupProjectRow {
	/** A personal project (Decision #192); optional so a row read before the column existed parses. */
	is_personal?: boolean | null;
	/** The screening questions (Decision #779), the listing's `IntakeField` list; unknown until parsed. */
	screening_questions?: unknown;
	id: string;
	slug: string;
	title: string;
	format: string;
	structure_variation: string;
	session_kind: string;
	status: string;
	description: unknown;
	description_text: string;
	currency: string | null;
	budget_type: string;
	budget_amount_cents: number | null;
	visibility: string;
	/** The owner's intent; optional so a row written before the column existed still parses. */
	publish_visibility?: string | null;
	ip_ownership_mode: string;
	nda_required: boolean;
	/** Which NDA binds the parties — optional for the reason at the head of this region. */
	nda_source?: string | null;
	nda_document_id?: string | null;
	portfolio_display_rights: string;
	timeline_preset: string;
	allow_deadline_bonuses: boolean;
	location_restriction: string[] | null;
	language_requirement: string[] | null;
	owner_user_id: string;
	/** The buyer of a seller-owned service (Decision #427); null when the owner is the client side. */
	client_user_id?: string | null;
	client_business_id: string | null;
	archived_at: string | null;
	/** The setup copy's version (ST1). */
	updated_at: string;
	auto_fund_override?: string | null;
	/** Set on an engagement a buyer instantiated from a service (Decision #209). */
	source_blueprint_id?: string | null;
}

/**
 * The `projects.project_stages` columns the setup form edits.
 *
 * Everything from `default_tasks` down is OPTIONAL, for the reason at the head of this region.
 */
interface SetupStageRow {
	id: string;
	name: string;
	sort_order: number;
	description: unknown;
	description_text: string;
	unit_price_cents: number | null;
	milestone: string | null;
	skills: string[] | null;
	default_tasks?: unknown;
	start_trigger_type?: string | null;
	start_dependency_stage_id?: string | null;
	start_dependency_lag_days?: number | null;
	file_due_date?: string | null;
	capacity?: string | null;
	seat_count?: number | null;
	allowed_file_kinds?: string[] | null;
	nda_required?: boolean | null;
	/** `NOT NULL DEFAULT true`: every row states it. */
	chain_reaction: boolean;
	/** `NOT NULL DEFAULT false`: a personal stage (Decision #779). */
	is_personal: boolean;
	slug?: string | null;
}

/**
 * The `projects.stage_staffing_roles` columns the setup form reads.
 *
 * `quantity` is selected as well as the budget, because a stage role and a Direct Deliverable's role
 * are two different SSOT shapes read from one table: {@link StageStaffingRole} carries how many
 * providers the role takes, and {@link ProjectRoleSetup} does not.
 */
interface StaffingRoleRow {
	id: string;
	project_stage_id: string;
	role_title: string;
	quantity: number | null;
	/**
	 * NULL is "unpriced", which is a different fact from zero — the column is nullable for the same
	 * reason `projects.budget_amount_cents` is, and the setup ladder counts a number somebody supplied.
	 */
	budget_amount_cents: number | null;
	/** The freeform tags this seat needs; `project_stages.skills` one level down, not a join table. */
	skills: string[] | null;
	/** What this seat is expected to do, beyond its title. NULL and `''` both read as "nothing extra". */
	additional_instructions?: string | null;
}

/** The columns the setup read selects, named once so the row interface and the query cannot drift. */
const SETUP_PROJECT_COLUMNS = [
	"id",
	"slug",
	"title",
	"format",
	"structure_variation",
	"session_kind",
	"status",
	"description",
	"description_text",
	"currency",
	"budget_type",
	"budget_amount_cents",
	"visibility",
	"publish_visibility",
	"ip_ownership_mode",
	"nda_required",
	"nda_source",
	"nda_document_id",
	"portfolio_display_rights",
	"timeline_preset",
	"allow_deadline_bonuses",
	"location_restriction",
	"language_requirement",
	"owner_user_id",
	"client_user_id",
	"client_business_id",
	"archived_at",
	"updated_at",
	"auto_fund_override",
	"is_personal",
	"screening_questions",
	"source_blueprint_id",
].join(", ");

/** The stage columns the setup form reads and writes. */
const SETUP_STAGE_COLUMNS = [
	"id",
	"name",
	"sort_order",
	"description",
	"description_text",
	"unit_price_cents",
	"milestone",
	"skills",
	"default_tasks",
	"start_trigger_type",
	"start_dependency_stage_id",
	"start_dependency_lag_days",
	"file_due_date",
	"capacity",
	"seat_count",
	"allowed_file_kinds",
	"nda_required",
	"chain_reaction",
	"is_personal",
	"slug",
].join(", ");

/** The staffing-role columns, named once for the same reason the two lists above are. */
const STAFFING_ROLE_COLUMNS =
	"id, project_stage_id, role_title, quantity, budget_amount_cents, skills, additional_instructions";

/**
 * The `files.items` columns a project attachment is NAMED and SIZED from.
 *
 * Read through `filesDb` as a second request rather than as a PostgREST embed, matching how this
 * module already reaches `org` for parties: `project_attachments` is a bare join table in `projects`
 * and the file lives in `files`, and a cross-schema embed depends on a relationship the schema cache
 * exposes rather than on one this module can see. Two requests that each fail legibly beat one that
 * fails as "could not find a relationship".
 *
 * The attachment is carried BY REFERENCE and never copied (`ProjectAttachmentSchema`): an asset here
 * is one row with one owner and one privacy scope, and a project attachment is a second surface onto
 * it. Copying the name would let the two disagree the moment the owner renames the file.
 */
const ATTACHMENT_FILE_COLUMNS = "id, display_name, size_bytes";

/** One `files.items` row as selected by {@link ATTACHMENT_FILE_COLUMNS}. */
interface FileRow {
	id: string;
	display_name: string;
	size_bytes: number | null;
}
// #endregion

// #region Rich text
/**
 * Read a rich body out of the pair of columns that store it.
 *
 * `description` is `jsonb` and `description_text` is its flattened twin for search. The editor emits
 * HTML, so the canonical body is `description.html`; `description_text` is the fallback for a row
 * written before an editor ever touched it, and for anything that stored plain prose. Reading the
 * flattened column FIRST would silently drop every heading and list the owner wrote.
 */
function richTextOf(json: unknown, text: string): string {
	if (json && typeof json === "object" && !Array.isArray(json)) {
		const html = (json as Record<string, unknown>).html;
		if (typeof html === "string" && html.length > 0) return clamp(html, RICH_TEXT_MAX);
	}
	return clamp(text, RICH_TEXT_MAX);
}
// #endregion

// #region Setup projection
/**
 * Whether a client-supplied id names a row that already exists.
 *
 * A stage or role whose id is absent, carries a draft prefix, or is not a uuid is a CREATE. Treating
 * a non-uuid as a create rather than as an update is what stops a fabricated id from being sent to a
 * `.eq("id", …)` on a uuid column, which raises `22P02` instead of matching nothing.
 */
function isExistingId(id: string | undefined, draftPrefix: string): id is string {
	if (!id || id.startsWith(draftPrefix)) return false;
	return UUID_RE.test(id);
}

/**
 * The default checklist a ticket on this stage is seeded from.
 *
 * `project_stages.default_tasks` is `jsonb` with no shape constraint, so the column can hold anything
 * that ever parsed as JSON. Each entry is validated to the SSOT's `{ id, text }` and anything that
 * does not fit is DROPPED rather than coerced: a task rendered from a malformed row would put a
 * checklist item in front of a freelancer that the client never wrote.
 */
function toStageTasks(raw: unknown): StageTask[] {
	if (!Array.isArray(raw)) return [];
	const tasks: StageTask[] = [];
	for (const [index, entry] of raw.entries()) {
		if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
		const record = entry as Record<string, unknown>;
		const text = typeof record.text === "string" ? record.text.trim() : "";
		if (text.length === 0) continue;
		const id = typeof record.id === "string" && record.id.length > 0
			? record.id
			: `task-${index + 1}`;
		tasks.push({ id: clamp(id, 80), text: clamp(text, 240) });
		if (tasks.length >= 50) break;
	}
	return tasks;
}

/**
 * How a stage starts, from the column's fuller vocabulary.
 *
 * `start_trigger_type` carries more members than the setup form asks about, and only one of them is
 * "runs alongside the project": `on_project_start`. Everything else — a fixed date, a dependency on
 * another stage — waits for something, which is what `sequential` means to a reader of this form. A
 * missing column reads `sequential`, matching the SSOT's own `blankStage` default, so a stage on a
 * database that predates the column is described the way a freshly created one would be.
 */
function toStageDependency(raw: string | null | undefined): StageDependency {
	return raw === "on_project_start" ? "parallel" : "sequential";
}

/**
 * The column value a dependency choice writes back.
 *
 * The inverse of {@link toStageDependency}, and deliberately NOT a total inverse: the column has four
 * members and the form asks about one distinction, so `sequential` writes `dependent_on_stage` — the
 * member that means "waits for the stage before it". It cannot round-trip a `fixed_date` or an
 * `on_hire_confirmed` stage, which is why the write below only ever sends this when the form actually
 * carried a dependency, rather than restating a value the owner never touched.
 */
function fromStageDependency(dependency: StageDependency): string {
	return dependency === "parallel" ? "on_project_start" : "dependent_on_stage";
}

/**
 * Project a stage row onto the setup form's stage shape.
 *
 * `roles` arrives pre-grouped rather than being looked up here, because `stage_staffing_roles` is one
 * read for the whole project and a per-stage query would be N round trips for a form that renders
 * them all at once.
 */
function toStageSetup(
	row: SetupStageRow,
	roles: readonly StaffingRoleRow[],
	onboardedCount: number,
	/** `projects.stage_removability`'s answer for this stage — see {@link fetchRemovableStages}. */
	removable: boolean,
): StageSetup {
	// The seat pair is normalised through the SSOT rather than read field-by-field, so a row that
	// somehow carries `unlimited` WITH a count — which the bidirectional CHECK forbids but an
	// unmigrated database has no CHECK to forbid — is reported the way the form would store it.
	const seats = normaliseSeats(
		row.capacity === "limited" ? "limited" : "unlimited",
		row.seat_count ?? null,
	);
	return {
		id: row.id,
		name: clampOr(row.name, NAME_MAX, "Stage"),
		order: row.sort_order,
		description: richTextOf(row.description, row.description_text),
		unitPriceCents: row.unit_price_cents,
		milestone: clamp(row.milestone ?? "", MILESTONE_MAX),
		skills: (row.skills ?? []).map((skill) => clamp(skill, SKILL_LABEL_MAX).trim())
			.filter((s) => s.length > 0)
			.slice(0, MAX_STAGE_SKILLS),
		tasks: toStageTasks(row.default_tasks),
		dependency: toStageDependency(row.start_trigger_type),
		startsWithId: row.start_dependency_stage_id ?? null,
		// `?? 0` and never `?? null`: the column is a plain integer with a real default, so "no offset"
		// is a value rather than an absence, and the form's stepper has to start somewhere honest.
		delayDays: clampDelayDays(row.start_dependency_lag_days),
		// The column is a `timestamptz` and the SSOT holds a calendar DATE, so only the date half is
		// carried across. Slicing the ISO string keeps the instant's own UTC day, which is the day the
		// database was told about — re-deriving it through a local `Date` here would shift it by the
		// SERVER's offset, which has nothing to do with either party.
		deliveryDate: typeof row.file_due_date === "string" ? row.file_due_date.slice(0, 10) : null,
		capacity: seats.capacity,
		seatCount: seats.seatCount,
		roles: roles.map(toStageStaffingRole),
		// Empty means ANY, which is the permissive answer and also what a database without the column
		// has to report — so the degraded read and the unconfigured stage agree, and neither silently
		// refuses a deliverable.
		allowedFileKinds: (row.allowed_file_kinds ?? []).map((kind) => clamp(kind, 32))
			.filter((kind) => kind.length > 0).slice(0, MAX_ACCEPT_TOKENS),
		// `null` INHERITS the project's term, and is also the honest answer on a row whose column does
		// not exist yet: "this stage says nothing" is true either way, where `false` would assert a
		// deliberate exemption nobody granted.
		ndaRequired: row.nda_required ?? null,
		chainReaction: row.chain_reaction,
		// Written only when on, so a paid stage's setup stays as it always read.
		...(row.is_personal ? { personal: true } : {}),
		// Passed in rather than read here, because the count comes from a table this projection does
		// not otherwise touch and one query answers it for every stage at once (see
		// {@link fetchOnboardedCounts}).
		onboardedCount,
		slug: row.slug ?? null,
		removable,
	};
}

/**
 * Bucket a flat staffing-role read by the stage each row hangs off.
 *
 * `stage_staffing_roles` is read once for a whole project — a per-stage query would be N round trips
 * for a form that renders every stage at once — so both the projection and the write below have to
 * group the same list the same way. One function, because two would be two answers to "which stage
 * owns this role" and the write would eventually disagree with the read it is reconciling against.
 */
function groupRolesByStage(
	roles: readonly StaffingRoleRow[],
): Map<string, StaffingRoleRow[]> {
	const byStage = new Map<string, StaffingRoleRow[]>();
	for (const role of roles) {
		const bucket = byStage.get(role.project_stage_id);
		if (bucket) bucket.push(role);
		else byStage.set(role.project_stage_id, [role]);
	}
	return byStage;
}

/**
 * Project a staffing-role row onto the STAGE's role shape.
 *
 * Distinct from {@link toRoleSetup} below, which reads the same table into the stage-LESS engagement's
 * role shape. The two differ in exactly the fields their surfaces need — a stage role carries how many
 * providers it takes, a Direct Deliverable's role carries the skills it asks for — which is why the
 * SSOT declares them separately rather than sharing one shape that is half-empty on both sides.
 */
function toStageStaffingRole(row: StaffingRoleRow): StageStaffingRole {
	return {
		id: row.id,
		name: clampOr(row.role_title, NAME_MAX, "Role"),
		// The column defaults to 1 and is NOT NULL, so the fallback only ever covers a read that did
		// not select it. One seat is the honest floor: a role nobody can fill is not a role.
		quantity: Math.min(Math.max(row.quantity ?? 1, 1), 99),
		description: clamp(row.additional_instructions ?? "", ROLE_INSTRUCTIONS_MAX),
		budgetCents: row.budget_amount_cents,
	};
}

/** Project a staffing-role row onto the stage-less engagement's role shape. */
function toRoleSetup(row: StaffingRoleRow): ProjectRoleSetup {
	return {
		id: row.id,
		name: clampOr(row.role_title, NAME_MAX, "Role"),
		skills: (row.skills ?? []).map((skill) => clamp(skill, 60)).filter((s) => s.length > 0),
		description: clamp(row.additional_instructions ?? "", ROLE_INSTRUCTIONS_MAX),
		budgetCents: row.budget_amount_cents,
	};
}

/**
 * The engagement rules, read straight off the columns they map 1:1 onto.
 *
 * The confidentiality triple is read as ONE answer, not three independent columns. `nda_required`
 * says whether an NDA governs at all, `nda_source` says which instrument, and `nda_document_id` is
 * meaningful only under `custom` — so the document is masked by the source here rather than reported
 * verbatim, and a projection can never name an instrument the engagement is not offered under.
 */
function toRules(row: SetupProjectRow, terms: ProjectTermsRow | null = null): ProjectRules {
	return {
		...termsToRules(terms),
		// The INTENT column, not the live one. A missing value reads as the LIVE state rather than as
		// the column default: on a row written before this column existed, what the project is doing
		// today is the only evidence of what its owner asked for, and defaulting to `public` there
		// would hand a half-configured legacy draft an intent nobody ever stated.
		visibility: (row.publish_visibility ?? row.visibility) as ProjectRules["visibility"],
		ipOwnershipMode: row.ip_ownership_mode as ProjectRules["ipOwnershipMode"],
		ndaRequired: row.nda_required,
		// `platform` for anything that is not literally `custom`, including a missing column. Both the
		// SSOT and the column default agree that the platform's standard mutual NDA is what applies
		// when nobody has said otherwise — and reading an unknown value as `custom` would tell the
		// parties they are bound by a document the project does not have.
		ndaSource: row.nda_source === "custom" ? "custom" : "platform",
		// Only meaningful alongside `custom`, and the column's own CHECK is one-directional: `custom`
		// with no document is the legitimate "meant to upload, has not yet" state the form warns on.
		ndaDocumentId: row.nda_source === "custom" ? row.nda_document_id ?? null : null,
		portfolioDisplayRights: row.portfolio_display_rights as ProjectRules["portfolioDisplayRights"],
		timelinePreset: row.timeline_preset as ProjectRules["timelinePreset"],
		allowDeadlineBonuses: row.allow_deadline_bonuses,
		locationRestriction: (row.location_restriction ?? []).map((v) => clamp(v, 60)),
		languageRequirement: (row.language_requirement ?? []).map((v) => clamp(v, 60)),
		autoFundOverride: AutoFundMode.safeParse(row.auto_fund_override).data ?? null,
	};
}

/**
 * Compose the whole setup projection.
 *
 * `reconcileSetup` derives the ladder, the percentage and the gate, so the bar an owner reads is
 * computed by the same function on the live path and the stub path. Nothing here computes a
 * percentage of its own.
 */
function toSetup(
	row: SetupProjectRow,
	stages: readonly SetupStageRow[],
	roles: readonly StaffingRoleRow[],
	attachments: readonly ProjectAttachment[],
	viewerCanConfigure: boolean,
	onboarded: OnboardedCounts,
	autoFundInherited: AutoFundMode | null = null,
	removable: ReadonlySet<string> = new Set(),
	terms: ProjectTermsRow | null = null,
	contractDocument: ProjectAttachment | null = null,
): ProjectSetup {
	const rolesByStage = groupRolesByStage(roles);
	return reconcileSetup({
		// The canonical address. Carried explicitly rather than left to `reconcileSetup`'s `?? ""`
		// fallback, which would produce a projection that fails its own schema's `min(1)` — and would
		// leave the Stage-2 surface with nothing stable to key its re-seed guard on.
		id: row.id,
		slug: row.slug,
		title: clamp(row.title, TITLE_MAX),
		format: row.format as ProjectFormat,
		structure: row.structure_variation as ProjectStructure,
		// A stored axis, not a guess: `projects.session_kind` records 1-1 versus cohort, and only a
		// `session` engagement can be either. Anything else reads `none` regardless of what is stored,
		// so a format change that leaves a stale value behind cannot render a cohort form over a
		// pipeline.
		sessionKind: row.format === "session"
			? (row.session_kind === "group" ? "group" : "normal")
			: "none",
		// `project_status` carries an `archived` member the Zod enum does not. An archived project
		// keeps its last real status here and the archive is reported through `archived_at`, so the
		// projection cannot fail its own schema on a row the database considers perfectly valid.
		status: row.status === "archived" ? "on_hold" : row.status as ProjectSetup["status"],
		archivedAt: row.archived_at,
		updatedAt: row.updated_at,
		description: richTextOf(row.description, row.description_text),
		attachments: [...attachments],
		budget: {
			budgetType: row.budget_type as ProjectSetup["budget"]["budgetType"],
			amountCents: row.budget_amount_cents,
			currency: clampOr(row.currency, 8, "USD"),
		},
		rules: toRules(row, terms),
		stages: [...stages]
			.sort((a, b) => a.sort_order - b.sort_order)
			.map((stage) =>
				toStageSetup(
					stage,
					rolesByStage.get(stage.id) ?? [],
					onboarded.byStage.get(stage.id) ?? 0,
					removable.has(stage.id),
				)
			),
		roles: roles.map(toRoleSetup),
		// The project TOTAL, not the sum of the line above. A Direct Deliverable is staffed by roles and
		// its form renders no stage list, so a figure derived from the stages this projection happens to
		// carry would read zero on a fully staffed engagement — see `ProjectSetupSchema.onboardedCount`.
		onboardedCount: onboarded.total,
		// The setup surface is the configuring side's — review authority (the owner, or an active member
		// of the paying business), or a seller-owned service's provider (Decision #427) — the same
		// predicate `reorder_stages` and the write policies use (`can_edit_project_details`), so the
		// controls drawn are exactly the ones the database accepts.
		viewerIsClient: viewerCanConfigure,
		kind: row.source_blueprint_id ? "service" : "project",
		autoFundInherited,
		personal: row.is_personal === true,
		screeningQuestions: screeningQuestionsOf(row.screening_questions),
		contractDocument,
		contractAcknowledgedAt: termsAcknowledgedAt(terms),
	});
}
// #endregion

// #region Setup read
/**
 * The project row the setup surface edits.
 *
 * TWO functions rather than one that takes either identifier, and the split is load-bearing. A caller
 * either holds the ROUTE SEGMENT — which is a slug and only a slug — or it holds a row it has already
 * read, in which case it holds the primary key. A single resolver that accepted both let those two
 * situations look identical at the call site, and that is precisely how `applyProjectUpdate` came to
 * hand a uuid to a slug lookup: it read the row, wrote its patch, then re-read the projection with
 * `row.id`. While the resolver still fell back to the uuid that worked; the moment it stopped, every
 * successful save committed its write and then reported "No project found" — the write landed, the
 * owner was told it had not, and nothing in the type system had an opinion either way.
 */
async function fetchSetupProject(
	actor: ReadActor & { accessToken: string },
	projectSlug: string,
): Promise<SetupProjectRow | null> {
	return await selectSetupProject(actor, "slug", projectSlug);
}

/** The same row, addressed by its primary key — for a re-read after a write. */
async function fetchSetupProjectById(
	actor: ReadActor & { accessToken: string },
	projectRowId: string,
): Promise<SetupProjectRow | null> {
	return await selectSetupProject(actor, "id", projectRowId);
}

/** The one query behind both, so the column list and the error handling cannot drift apart. */
async function selectSetupProject(
	actor: ReadActor & { accessToken: string },
	column: "id" | "slug",
	value: string,
): Promise<SetupProjectRow | null> {
	const { data, error } = await projectsDb(actor)
		.from("projects")
		.select(SETUP_PROJECT_COLUMNS)
		.eq(column, value)
		.maybeSingle();
	if (error) throw new Error(`projects.projects read failed: ${error.message}`);
	if (!data) return null;
	return data as unknown as SetupProjectRow;
}

/** The project's stages, in their configured order. */
async function fetchSetupStages(
	actor: ReadActor & { accessToken: string },
	projectRowId: string,
): Promise<SetupStageRow[]> {
	const { data, error } = await projectsDb(actor)
		.from("project_stages")
		.select(SETUP_STAGE_COLUMNS)
		.eq("project_id", projectRowId)
		.is("archived_at", null)
		.order("sort_order", { ascending: true });
	if (error) return [];
	return (data ?? []) as unknown as SetupStageRow[];
}

/**
 * The staffing roles hanging off the project's stages.
 *
 * `stage_staffing_roles` is keyed to a STAGE, not a project, so the roles are gathered across the
 * project's stages. On a Direct Deliverable there is exactly one stage
 * (`fn_enforce_structure_variation` refuses a second), so the list is unambiguous there — which is
 * the only structure whose form renders roles at all.
 */
async function fetchStaffingRoles(
	actor: ReadActor & { accessToken: string },
	stageIds: readonly string[],
): Promise<StaffingRoleRow[]> {
	if (stageIds.length === 0) return [];
	const { data, error } = await projectsDb(actor)
		.from("stage_staffing_roles")
		.select(STAFFING_ROLE_COLUMNS)
		.in("project_stage_id", stageIds);
	if (error) return [];
	return (data ?? []) as unknown as StaffingRoleRow[];
}

/**
 * The reference files hung off the project, named and sized from `files.items`.
 *
 * Two reads across two schemas, and both degrade to an empty list rather than throwing: an attachment
 * list is an annotation on a configuration, so a withheld join should cost a section and not the page
 * (the failure split this module's docblock states).
 *
 * A join row whose file did not come back is DROPPED. `files.items` has its own RLS, so an attachment
 * the viewer may not read is a real outcome — and a row rendered from the join alone would be an
 * unnamed, unsized entry that no reader can act on, which is worse than an absence.
 */
async function fetchProjectAttachments(
	actor: ReadActor & { accessToken: string },
	projectRowId: string,
): Promise<ProjectAttachment[]> {
	const { data, error } = await projectsDb(actor)
		.from("project_attachments")
		.select("attachment_id")
		.eq("project_id", projectRowId)
		.limit(MAX_PROJECT_ATTACHMENTS);
	if (error) return [];

	const ids = (data ?? [])
		.map((row) => (row as { attachment_id?: unknown }).attachment_id)
		.filter((id): id is string => typeof id === "string" && UUID_RE.test(id));
	if (ids.length === 0) return [];

	const files = await filesDb(actor).from("items").select(ATTACHMENT_FILE_COLUMNS).in("id", ids);
	if (files.error) return [];

	return ((files.data ?? []) as unknown as FileRow[]).map((file) => ({
		id: file.id,
		name: clampOr(file.display_name, 240, "Attachment"),
		// `null` is "the store has not reported one", which is what a missing column or a withheld
		// value means. Zero would claim an empty file.
		sizeBytes: typeof file.size_bytes === "number" ? file.size_bytes : null,
	}));
}

/**
 * How many providers have been onboarded, per stage and across the whole engagement.
 *
 * Two figures rather than one map plus a caller-side sum, because {@link toSetup} needs both and only
 * one of them is derivable from the other in one direction: the total counts every assignment on the
 * project, including on stages the projection may not render.
 */
interface OnboardedCounts {
	byStage: Map<string, number>;
	total: number;
}

/** The zero answer — no stages to ask about, or a read that could not resolve. */
const NO_ONBOARDING: OnboardedCounts = { byStage: new Map(), total: 0 };

/**
 * Count the live `projects.stage_assignments` rows behind the post-onboarding price and shape locks.
 *
 * ONE query for the whole project rather than one per stage: the setup form renders every stage at
 * once, so a per-stage read would be N round trips for a single page.
 *
 * `status` is filtered in TypeScript rather than in the query, and that is deliberate. The column is
 * free text with no CHECK, so the rule is a DENY-list — `countsAsOnboarded` in the SSOT — and a
 * PostgREST `not.in` would have to restate that list in a second place, in a different syntax, where
 * it could quietly fall out of step with the one the client's locks and the guard below both read.
 * The row volume is one project's assignments, so filtering after the fetch costs nothing worth
 * having.
 *
 * A FAILED read degrades to {@link NO_ONBOARDING} rather than throwing, matching the stage, role and
 * attachment reads beside it — a withheld join should cost a lock, not the page. That errs toward
 * UNLOCKED on the client, which is safe only because the write path re-reads this same function
 * before it accepts a change: the worst outcome is a control that looks editable and is then refused,
 * never a price that changes out from under somebody.
 */
async function fetchOnboardedCounts(
	actor: ReadActor & { accessToken: string },
	stageIds: readonly string[],
): Promise<OnboardedCounts> {
	if (stageIds.length === 0) return NO_ONBOARDING;
	const { data, error } = await projectsDb(actor)
		.from("stage_assignments")
		.select("project_stage_id, status")
		.in("project_stage_id", stageIds);
	if (error) return NO_ONBOARDING;

	const byStage = new Map<string, number>();
	let total = 0;
	for (const raw of (data ?? []) as ReadonlyArray<Record<string, unknown>>) {
		const stageId = raw.project_stage_id;
		const status = raw.status;
		if (typeof stageId !== "string") continue;
		// A row with no status at all counts. The column is `NOT NULL`, so this can only be a shape the
		// read did not expect — and an unrecognised assignment must lock, for the reason the SSOT's
		// deny-list spells out.
		if (typeof status === "string" && !countsAsOnboarded(status)) continue;
		byStage.set(stageId, (byStage.get(stageId) ?? 0) + 1);
		total += 1;
	}
	return { byStage, total };
}

/**
 * The owner's configuration projection for one engagement, or `null` when it does not exist or is
 * not visible.
 *
 * THROWS only when the PRIMARY project read fails, with the table named, so the calling service can
 * log it and answer `503`. Stages, roles and attachments degrade to empty lists instead: a
 * withheld join should cost a section, not the page.
 */
export async function fetchProjectSetup(
	actor: ReadActor & { accessToken: string },
	projectSlug: string,
): Promise<ProjectSetup | null> {
	const row = await fetchSetupProject(actor, projectSlug);
	return row ? await withPrepaidCounts(actor, row.id, await composeSetup(actor, row)) : null;
}

/** The same projection for a row already in hand — the post-write re-read. */
async function fetchProjectSetupById(
	actor: ReadActor & { accessToken: string },
	projectRowId: string,
): Promise<ProjectSetup | null> {
	const row = await fetchSetupProjectById(actor, projectRowId);
	return row ? await withPrepaidCounts(actor, row.id, await composeSetup(actor, row)) : null;
}

/**
 * Each stage's count of tickets that prepaid it (Decision #556 (c)), so the stage editor can say a
 * new price leaves those at the price they were bought at. Read through the one reader anyone on the
 * project may call (`projects.get_project_prepaid_stages`, ids only); a refused read leaves them unset.
 */
async function withPrepaidCounts(
	actor: ReadActor & { accessToken: string },
	projectRowId: string,
	setup: ProjectSetup,
): Promise<ProjectSetup> {
	const { data, error } = await getUserClient(actor.accessToken).schema("projects")
		.rpc("get_project_prepaid_stages", { p_project_id: projectRowId });
	if (error || !Array.isArray(data) || data.length === 0) return setup;
	const counts = new Map<string, number>();
	for (const raw of data) {
		const row = PrepaidStageRowSchema.safeParse(raw);
		if (row.success) counts.set(row.data.stage_id, (counts.get(row.data.stage_id) ?? 0) + 1);
	}
	return {
		...setup,
		stages: setup.stages.map((s) =>
			counts.has(s.id) ? { ...s, prepaidCount: counts.get(s.id) } : s
		),
	};
}

/** Everything hanging off the project row, composed once for both entry points. */
async function composeSetup(
	actor: ReadActor & { accessToken: string },
	row: SetupProjectRow,
): Promise<ProjectSetup> {
	const stages = await fetchSetupStages(actor, row.id);
	// Sequential because the role and assignment reads are keyed on the stage ids the previous read
	// returned; the attachment read is independent, so it runs alongside them rather than after.
	const stageIds = stages.map((s) => s.id);
	const [roles, attachments, onboarded, viewerCanConfigure, autoFundInherited, removable, terms] =
		await Promise.all([
			fetchStaffingRoles(actor, stageIds),
			fetchProjectAttachments(actor, row.id),
			fetchOnboardedCounts(actor, stageIds),
			resolveConfigureAuthority(
				actor,
				row.owner_user_id,
				row.client_user_id,
				row.client_business_id,
			),
			inheritedAutoFund(actor, row.client_business_id),
			fetchRemovableStages(actor, row.id),
			fetchProjectTerms(actor, row.id),
		]);
	// Named only once the terms say a custom contract is in force: a document the source masks out is
	// not this engagement's contract, so there is nothing to name.
	const contractDocument = await fetchContractDocument(
		actor,
		termsToRules(terms).contractDocumentId ?? null,
	);
	return toSetup(
		row,
		stages,
		roles,
		attachments,
		viewerCanConfigure,
		onboarded,
		autoFundInherited,
		removable,
		terms,
		contractDocument,
	);
}

// #region Contract terms (Decision #671)
/**
 * The contract row an engagement runs under — `projects.project_terms`, at most one per project,
 * written by `projects.save_project_terms` on the first save that touches the contract. Kept off
 * `projects.projects` because that row is readable by anyone for an active public project; this one
 * is the parties' (participants, the configuring side and pending applicants, by RLS).
 */
export interface ProjectTermsRow {
	contract_source: string | null;
	contract_document_id: string | null;
	contract_addendum: string | null;
	/** When the custom-terms statement was confirmed for this document (Decision #778), or `null`. */
	contract_acknowledged_at: string | null;
}

/**
 * The terms row, or `null` when there is none yet (no save has touched the contract), when the
 * database is a schema behind the migrations, or when RLS withholds it from the caller. `null` reads
 * as Projective's standard terms with no addendum, which is what applies when nobody has chosen
 * otherwise.
 */
async function fetchProjectTerms(
	actor: ReadActor & { accessToken: string },
	projectRowId: string,
): Promise<ProjectTermsRow | null> {
	const { data, error } = await projectsDb(actor)
		.from("project_terms")
		.select("contract_source, contract_document_id, contract_addendum, contract_acknowledged_at")
		.eq("project_id", projectRowId)
		.maybeSingle();
	if (error || !data) return null;
	return data as unknown as ProjectTermsRow;
}

/**
 * The custom contract's name and size, or `null` when there is no id, the id is malformed, or the
 * viewer cannot read the file (`files.items` RLS). Like an attachment row, a file that did not come
 * back is not named at all rather than shown as an unnamed entry.
 */
async function fetchContractDocument(
	actor: ReadActor & { accessToken: string },
	documentId: string | null,
): Promise<ProjectAttachment | null> {
	if (!documentId || !UUID_RE.test(documentId)) return null;
	const { data, error } = await filesDb(actor)
		.from("items")
		.select(ATTACHMENT_FILE_COLUMNS)
		.eq("id", documentId)
		.maybeSingle();
	if (error || !data) return null;
	const file = data as unknown as FileRow;
	return {
		id: file.id,
		name: clampOr(file.display_name, 240, "Contract"),
		sizeBytes: typeof file.size_bytes === "number" ? file.size_bytes : null,
	};
}

/**
 * The terms as the setup's rules carry them. As with the NDA, the document is masked by the source, so
 * a projection can never name a contract the engagement is not offered under, and anything that is not
 * literally `custom` reads as the standard. The acknowledgment (Decision #778) is read the same way:
 * it counts only beside the custom document it was stamped for, so a stamp left behind by a removed
 * file never reads as confirmed.
 */
export function termsToRules(
	terms: ProjectTermsRow | null,
): Pick<
	ProjectRules,
	"contractSource" | "contractDocumentId" | "contractAddendum" | "contractAcknowledged"
> {
	const custom = terms?.contract_source === "custom";
	const documentId = custom ? terms?.contract_document_id ?? null : null;
	const addendum = terms?.contract_addendum?.trim() ? terms.contract_addendum : null;
	return {
		contractSource: custom ? "custom" : "platform",
		contractDocumentId: documentId,
		contractAddendum: addendum === null ? null : clamp(addendum, CONTRACT_ADDENDUM_MAX),
		contractAcknowledged: documentId !== null && Boolean(terms?.contract_acknowledged_at),
	};
}

/** When the statement was confirmed for the contract in force, or `null` (Decision #778). */
export function termsAcknowledgedAt(terms: ProjectTermsRow | null): string | null {
	return termsToRules(terms).contractAcknowledged ? terms?.contract_acknowledged_at ?? null : null;
}

/**
 * The terms patch a save sends to `projects.save_project_terms`, or `{}` when the payload touches
 * none. Only the keys present change. Switching back to the standard clears the document in the same
 * statement (`ck_project_terms_document`), and a blank addendum is stored as `null`: "no additional
 * terms" has one spelling.
 */
export function termsColumnPatch(rules: UpdateProject["rules"]): Record<string, unknown> {
	const patch: Record<string, unknown> = {};
	if (!rules) return patch;
	if (rules.contractSource !== undefined) {
		patch.contract_source = rules.contractSource;
		if (rules.contractSource === "platform") patch.contract_document_id = null;
	}
	if (rules.contractDocumentId !== undefined && rules.contractSource !== "platform") {
		patch.contract_document_id = rules.contractDocumentId;
	}
	if (rules.contractAddendum !== undefined) {
		const text = rules.contractAddendum?.trim() ? rules.contractAddendum : null;
		patch.contract_addendum = text === null ? null : clamp(text, CONTRACT_ADDENDUM_MAX);
	}
	// Only ever `true`, and only beside a custom contract: the door stamps who and when on an attach
	// or a first confirmation and ignores a repeat, so the whole rules object the form sends on every
	// save is safe to forward (Decision #778). Nothing here un-confirms; removing the document does.
	if (rules.contractAcknowledged === true && rules.contractSource !== "platform") {
		patch.contract_acknowledged = true;
	}
	return patch;
}
// #endregion

/**
 * The project's stages that Remove may delete — `projects.stage_removability`, which answers
 * `fn_stage_has_history` for the configuring side only (PROJECTS ST2). A failed read, or a caller who
 * cannot configure the project, yields the empty set: every Remove then explains itself rather than
 * offering a delete `delete_stage` would refuse.
 */
async function fetchRemovableStages(
	actor: ReadActor & { accessToken: string },
	projectRowId: string,
): Promise<ReadonlySet<string>> {
	const { data, error } = await projectsDb(actor).rpc("stage_removability", {
		p_project_id: projectRowId,
	});
	if (error || !Array.isArray(data)) return new Set();
	return new Set(
		(data as ReadonlyArray<{ stage_id?: unknown; removable?: unknown }>)
			.filter((r) => r.removable === true && typeof r.stage_id === "string")
			.map((r) => r.stage_id as string),
	);
}

/**
 * Remove one saved stage from the setup form, through `projects.delete_stage` (PROJECTS ST2; PM-WP4b).
 *
 * The door decides and nothing here pre-checks it: `delete_stage` hard-deletes a stage nobody
 * claimed, funded or submitted against, and ARCHIVES any other after settling each ticket on it
 * (refunded before work started, its Fair Exit floor after), answering which. `null` when the project,
 * or a live stage with that slug on it, is not visible to the caller (a 404).
 */
export async function deleteSetupStage(
	actor: ReadActor & { accessToken: string },
	projectSlug: string,
	stageSlug: string,
): Promise<WriteOutcome<DeleteStageResult>> {
	const row = await fetchSetupProject(actor, projectSlug);
	if (!row) return null;
	const db = projectsDb(actor);
	const { data: stage } = await db.from("project_stages").select("id")
		.eq("project_id", row.id).eq("slug", stageSlug).is("archived_at", null).maybeSingle();
	if (!stage) return null;
	const { data, error } = await db.rpc("delete_stage", {
		p_project_id: row.id,
		p_stage_id: (stage as { id: string }).id,
	});
	if (error) return { refusal: refusalFrom(error.message ?? "", "stage") };
	const out = (data ?? {}) as {
		outcome?: string;
		tickets_closed?: number | string;
		refunded_cents?: number | string;
		paid_cents?: number | string;
		currency?: string | null;
	};
	const int = (v: number | string | undefined) => Math.max(0, Math.trunc(Number(v ?? 0)) || 0);
	return {
		data: {
			stageId: stageSlug,
			outcome: out.outcome === "archived" ? "archived" : "deleted",
			ticketsClosed: int(out.tickets_closed),
			refundedMinor: int(out.refunded_cents),
			paidMinor: int(out.paid_cents),
			currency: out.currency ? out.currency.toUpperCase().slice(0, 3) : null,
		},
	};
}

/**
 * The paying business's auto-fund mode — what the project's override inherits — through
 * `finance.get_billing_settings` (its members only). `null` with no client business, which hides the
 * control: an individual is never auto-funded.
 */
async function inheritedAutoFund(
	actor: ReadActor & { accessToken: string },
	businessId: string | null,
): Promise<AutoFundMode | null> {
	if (!businessId) return null;
	const { data, error } = await getUserClient(actor.accessToken).schema("finance")
		.rpc("get_billing_settings", { p_business_id: businessId });
	if (error || !data) return "off";
	return AutoFundMode.safeParse((data as { auto_fund_mode?: unknown }).auto_fund_mode).data ??
		"off";
}
// #endregion

// #region Project update
/** What a write reports back: the refusal, or nothing when it landed. */
export interface WriteRefusal {
	status: number;
	message: string;
	errors?: FieldErrors;
	details?: FailureDetails;
}

/**
 * The words `projects.set_project_status` uses when it refuses Cancelled or Archived over held escrow
 * (PF409, Decision #467) — "This project still holds escrow. Use Cancel project, …".
 */
export const SETTLE_FIRST_FRAGMENT = "still holds escrow";

/**
 * Map a PostgREST/plpgsql failure onto a refusal.
 *
 * A raised `insufficient_privilege` is the database saying no to THIS caller, which is a `403` and
 * is worth passing through in the database's own words — those messages are written for a reader
 * ("Only the project owner may reorder its stages."). Anything else becomes a `502` with a generic
 * sentence, because an unexpected SQL error is not something to show a user and may describe
 * internals.
 *
 * `detail` is the failure's DETAIL, where a guard names its refusal: the stage guards (Decision #593)
 * raise 23514 with `dependency_cycle`, `dependency_foreign` or `route_foreign` there, a `422` the
 * caller can act on, under that code. Their sentence alone could not tell the three apart, since
 * "That stage is not part of this project." also answers `create_stage` and the invitation doors.
 */
export function refusalFrom(message: string, field?: string, detail?: string | null): WriteRefusal {
	// A brief carrying a contact or payment detail (T&S P2a, #634): the database names the column,
	// even when the write batch re-raises it under its own HINT, and the brief's field is marked.
	const publicCopy = publicCopyRefusal({ code: "22023", message, details: detail ?? null });
	if (publicCopy) {
		return {
			status: 422,
			message: publicCopy.message,
			errors: { [publicCopy.field]: PII_REFUSAL_ERROR },
		};
	}
	if (isStageGuardCode(detail)) {
		return {
			status: 422,
			message: clampOr(message, 200, "That stage is not part of this project."),
			errors: { [field ?? "stages"]: detail },
		};
	}

	// Work priced below the lowest price it can be funded at: the price is what has to change, so it is
	// named before the "Needs funding" answer, which would send the client to a payment that also refuses.
	const belowMinimum = belowMinimumRefusal({ message, details: detail });
	if (belowMinimum) return { ...belowMinimum, errors: belowMinimumFieldErrors(field) };

	// A stage still waiting for its predecessor (PM-D7b, Decision #608): 55000 with the stage's own
	// sentence, DETAIL `stage_waiting`. A conflict the client resolves by opening it or waiting for its
	// predecessor, never a fault. Matched on the sentence too, for the callers that pass no DETAIL.
	if (detail === "stage_waiting" || message.startsWith(STAGE_WAITING_PREFIX)) {
		return {
			status: 409,
			message: clampOr(message, 200, "This stage has not started yet."),
			errors: { [field ?? "stage"]: "stage_waiting" },
		};
	}

	// One capability per act on a business project (BB2): `missing_permission: hire` and friends are a
	// 403 whose `details.reason` names the capability, so the screen can say which one is missing.
	const authority = businessAuthorityRefusalFromMessage(message);
	if (authority) {
		return { ...authority, errors: field ? { [field]: authority.details.reason } : undefined };
	}

	// `permission denied` is deliberately NOT in this list. It is Postgres's GRANT-level wording and
	// it names the table it failed on — `permission denied for table projects_index` is a real,
	// reachable example — so passing it through would hand the caller an internal table name. A
	// missing grant is also our configuration error rather than this caller's, which is what a 502
	// says and a 403 does not.
	const denied = message.includes("insufficient_privilege") ||
		message.includes("Only the project owner") ||
		// `create_project` raises 42501 with this wording when a caller names a workspace they do not
		// belong to. It is a refusal of THIS caller in the database's own words, which is a 403 — and
		// the errcode does not travel in the message, so the sentence is what there is to match on.
		message.includes("not an active member") ||
		// `projects.fn_assert_ticket_move` (Decision #293): who may move a claimed ticket. Its 42501
		// sentences are written for the person refused.
		message.includes("working this ticket") ||
		message.includes("never by a move") ||
		message.includes("any other move is the client's") ||
		// `create_stage` on a service (Decision #421): the freelancer working it authors its stages.
		message.includes(SERVICE_STAGE_REFUSAL_MESSAGE);
	if (denied) {
		return {
			status: 403,
			message: clampOr(message, 200, "You cannot make that change."),
			errors: field ? { [field]: "not_permitted" } : undefined,
		};
	}

	// Money still held (Decision #467): `set_project_status` refuses Cancelled or Archived with PF409
	// while any escrow is held or reserved. A conflict the client resolves through Cancel, which
	// settles the escrow first — not a rule they broke. Matched on the sentence because the write batch
	// re-raises with its own HINT, so `settle_first` is what tells the surface to offer Cancel.
	if (message.includes(SETTLE_FIRST_FRAGMENT)) {
		return {
			status: 409,
			message: clampOr(
				message,
				200,
				"This project still holds escrow. Cancel it, which settles it first.",
			),
			errors: field ? { [field]: "settle_first" } : undefined,
		};
	}

	// A move made on a stale board (DL S8): `move_ticket` raises PS409 with this sentence when the row
	// changed after the board read it. A conflict the mover resolves by refreshing, not a fault.
	if (message.includes(STALE_MOVE_MESSAGE)) {
		return {
			status: 409,
			message: STALE_MOVE_MESSAGE,
			errors: field ? { [field]: "stale" } : undefined,
		};
	}

	// No hold, no work (Decision #165): `fn_hold_ticket_escrow` and the ticket's work gate raise PF402
	// with a "Needs funding — …" sentence. Payment required, not a fault: the client funds, then retries.
	if (message.startsWith("Needs funding")) {
		return {
			status: 402,
			message: clampOr(message, 200, "This ticket needs funding before work can start."),
			errors: field ? { [field]: "needs_funding" } : undefined,
		};
	}

	// A RULE the database enforces is a refusal the caller can act on, not a fault to retry. These
	// are raised with `check_violation` and carry a sentence written for a reader; reporting them as
	// "please try again" tells someone to repeat something that can never succeed.
	const rule = message.includes("cannot be reordered") ||
		message.includes("can no longer change state") ||
		message.includes("does not belong to project") ||
		message.includes("not part of this project") ||
		message.includes("A project belongs to one workspace") ||
		message.includes("Name your project") ||
		message.includes("free address for this project") ||
		message.includes("are limited to") ||
		// `reorder_stages` (audit X17) and the taken-seat guard (X8).
		message.includes("exactly once") ||
		message.includes("A seat a freelancer has taken") ||
		// `move_ticket`'s New lane (Decision #421): only a pristine ticket leaves its stage.
		message.includes(NEW_LANE_REFUSAL_MESSAGE) ||
		// `move_ticket`'s stage list (Decision #428): a ticket enters only the stages it lists.
		message.includes(STAGE_NOT_INCLUDED_MESSAGE) ||
		// The escrow gate (Decision #466): a ticket nobody holds starts only by a claim.
		message.includes(UNCLAIMED_WORK_MESSAGE) ||
		message.includes("still open") ||
		message.includes("unsettled") ||
		// `save_project_terms` (Decisions #671, #778): a contract that is not a PDF, or one attached
		// without the custom-terms statement confirmed in the same save.
		message.includes("Attach your contract as a PDF") ||
		message.includes("custom-terms statement") ||
		// `comms.tg_guard_message_reply` / `tg_guard_dm_message_reply`: a reply whose original is not
		// in the sender's own channel or thread. Matched on the full sentence the triggers share with
		// the services' own pre-check, so the two refusals read identically.
		message.includes(REPLY_REFUSAL_MESSAGE);
	if (rule) {
		return {
			status: 422,
			message: clampOr(message, 200, "That change is not allowed on this project."),
			errors: field ? { [field]: "not_allowed" } : undefined,
		};
	}

	// AN ACCOUNT WITH NO PROJECTIVE PROFILE is the one foreign-key failure on this path that is about
	// the CALLER rather than about the data, so it is answered before the generic constraint handling
	// below can bury it in "a fault on our side".
	//
	// `projects.projects.owner_user_id` references `org.users_public(user_id)`, and this module never
	// takes that column from a payload — it is always the session's own id. So this constraint has
	// exactly one cause: the signed-in identity has no profile row. That is a real, reachable state,
	// not a corrupt one: an OAuth sign-up is authenticated the moment Google returns and stays
	// profile-less until `/join` calls `complete_onboarding`, because GoTrue hands
	// `public.handle_new_user` neither a username nor a dob and both columns are NOT NULL.
	//
	// Matched on the CONSTRAINT NAME, not on "violates foreign key": the generic form also catches
	// `tickets_owner_user_id_fkey`, whose owner IS caller-supplied and whose cause is therefore a bad
	// id rather than a missing profile. Two causes reported as one sentence is how a reader is sent to
	// fix the wrong thing.
	//
	// 403 rather than 401: the credential is fine and refreshing it changes nothing, so `apiFetch`
	// must not spend a refresh on it. No field errors either — nothing they typed is wrong, and
	// pinning this to whichever column the writer happened to name would put "write blocked" under a
	// title that is perfectly good.
	if (message.includes("projects_owner_user_id_fkey")) {
		return {
			status: 403,
			message: "Finish setting up your account before creating a project — head to /join to " +
				"pick a username and confirm your date of birth.",
		};
	}

	// An EXPIRED OR UNVERIFIABLE TOKEN is a 401, and getting this wrong makes the session unable to
	// heal itself. PostgREST answers a stale bearer with `PGRST301` — "JWT expired", or "No suitable
	// key or wrong key type" — and supabase-js surfaces that as an ordinary error whose message
	// matches nothing above, so it used to fall through to the 502 below. That is the one status that
	// breaks the recovery path: `apiFetch` refreshes and retries on a 401 from our own routes and does
	// nothing at all on a 502, so an hour-old session got a permanent, unexplained failure on every
	// write while holding a refresh token that would have fixed it instantly.
	//
	// Passing the 401 through is what re-arms that interceptor. Nothing here is a decision about
	// ACCESS — RLS has not been consulted yet at this point — so it says only that the credential
	// needs renewing, in words a reader can act on.
	const stale = isStaleBearer(message);
	if (stale) {
		return {
			status: 401,
			message: "Your session expired. Sign in again to continue.",
			errors: field ? { [field]: "session_expired" } : undefined,
		};
	}

	// A message that reaches here is one this function does not recognise, and the caller is about to
	// be handed a generic sentence. LOG THE ORIGINAL. Without this the single fact that explains the
	// failure — a missing grant, a dropped column, a stale PostgREST schema cache, a violated
	// constraint — is discarded at the one point it was in hand, and all that survives is a 502 that
	// looks identical for every cause. Server-side only; the reader still gets nothing internal.
	console.error(
		`[projects.write] unmapped database failure${field ? ` on ${field}` : ""}: ${message}`,
	);

	// A schema or privilege fault is PERMANENT — retrying reproduces it exactly. The wording stays
	// generic either way, because these messages name internal tables, but the two must not make the
	// same promise about what happens next: this file already refuses to tell someone to repeat
	// something that can never succeed, and that reasoning does not stop at rule violations.
	const permanent = message.includes("permission denied") ||
		message.includes("does not exist") ||
		message.includes("schema cache") ||
		message.includes("violates not-null") ||
		message.includes("violates foreign key");
	if (permanent) {
		return {
			status: 500,
			message: "That could not be saved. This is a fault on our side, not something to retry.",
			errors: field ? { [field]: "write_blocked" } : undefined,
		};
	}

	return {
		status: 502,
		message: "That change could not be saved — please try again.",
		errors: field ? { [field]: "write_failed" } : undefined,
	};
}

/**
 * The refusal an RLS-filtered write deserves.
 *
 * Under RLS an `UPDATE` whose `USING` arm matches nothing affects ZERO rows and raises NOTHING —
 * PostgREST reports success. So a stranger's write is indistinguishable from an owner's unless the
 * affected count is read back, and the caller is told "Saved" over a row that never changed. Every
 * table write below therefore selects its ids back and checks that something actually moved.
 */
function notWritten(field?: string): WriteRefusal {
	return {
		status: 403,
		message: "You cannot make that change.",
		errors: field ? { [field]: "not_permitted" } : undefined,
	};
}

/**
 * The refusal a setup save made from a stale copy earns (ST1): a conflict, never a merge. It names the
 * version now stored so the surface knows its copy is behind; the live path and the stub share it.
 */
export function staleSetupRefusal(current: string): WriteRefusal {
	return {
		status: 409,
		message: STALE_SETUP_MESSAGE,
		errors: { form: STALE_SETUP_WRITE },
		details: { current },
	};
}

/**
 * Send a planned {@link WriteBatch} to `projects.apply_write_batch`, which runs it in one transaction
 * (DL S7), and return the values its kept ops stored — or the refusal for the op that failed, against
 * the form section it names. Nothing in the batch is committed when any op fails.
 *
 * `PW403` is the function's own {@link notWritten} signal: an update RLS filtered to zero rows.
 */
async function runWriteBatch(
	db: SupabaseClient,
	batch: WriteBatch,
): Promise<{ refs: Record<string, unknown> } | { refusal: WriteRefusal }> {
	if (batch.empty) return { refs: {} };
	const { data, error } = await db.rpc("apply_write_batch", { p_ops: batch.ops });
	if (error) {
		const field = batchFieldOf((error as { hint?: string | null }).hint);
		if ((error as { code?: string }).code === "PW403") return { refusal: notWritten(field) };
		// The version op's PS409 carries the stored version as its DETAIL.
		if (error.message === STALE_SETUP_MESSAGE) {
			return { refusal: staleSetupRefusal((error as { details?: string | null }).details ?? "") };
		}
		return {
			refusal: refusalFrom(error.message, field, (error as { details?: string | null }).details),
		};
	}
	const refs = (data as { refs?: Record<string, unknown> } | null)?.refs ?? {};
	return { refs };
}

/** The stored value behind a batch reference, as a string id, or `null`. */
function refId(refs: Record<string, unknown>, id: BatchId | null): string | null {
	if (id === null) return null;
	if (typeof id === "string") return id;
	const value = refs[id.$ref];
	return typeof value === "string" ? value : null;
}

/**
 * The currency in the shape `CurrencyCode` accepts — three upper-case letters.
 *
 * `CurrencyCode` already refuses anything else at the parser, so this is the second half of the same
 * rule rather than a new one: the fat service is also called from SSR with a typed value that never
 * passed through Zod, and `projects.currency` carries no CHECK of its own, so this normaliser is the
 * only thing standing between a malformed code and the column that prices escrow. Uppercasing is ISO 4217's own convention, not a decision taken on
 * the caller's behalf; anything that is still not three letters is dropped rather than truncated
 * into a code that means something else.
 *
 * Exported because the STUB create stores a currency too, and `projects.create_project` upper-cases
 * what it is sent — so the two branches have to normalise identically or a project drafted with the
 * gate off reads back in a different case from the same project drafted with it on.
 */
export function normalisedCurrency(value: string): string | null {
	const code = value.trim().toUpperCase();
	return /^[A-Z]{3}$/.test(code) ? code : null;
}

/**
 * A start lag held inside the SSOT's signed bound, in the one place both directions can reach it.
 *
 * `start_dependency_lag_days` is a plain `integer` with no CHECK, so a legacy or hand-written row may
 * carry anything at all — including a fractional value through a float cast. Clamping on the way IN
 * and on the way OUT means the form never renders a number it would refuse to save, which is the
 * shape of bug where a field looks editable and every attempt to save it fails.
 *
 * A non-finite or absent value reads as `0`: the column is NOT NULL with a real default, so "no
 * offset" is a value rather than an absence.
 */
function clampDelayDays(value: number | null | undefined): number {
	if (value === null || value === undefined || !Number.isFinite(value)) return 0;
	return Math.max(-STAGE_DELAY_MAX_DAYS, Math.min(STAGE_DELAY_MAX_DAYS, Math.round(value)));
}

/**
 * Build the `projects.projects` column patch from the validated payload.
 *
 * `visibility` is deliberately NOT here. It is the one rule whose stored value is a FUNCTION of the
 * project's completeness rather than of what the caller asked for, and the completeness is only
 * knowable once the stages and roles in this same payload have landed — so it is resolved after
 * them, by {@link resolveVisibility}, against the ladder the write actually produced.
 */
function projectColumnPatch(input: UpdateProject): Record<string, unknown> {
	const patch: Record<string, unknown> = {};
	// The screening list is the brief door's (save_project_brief), so it rides the brief, not the batch.
	if (input.screeningQuestions !== undefined) patch.screening_questions = input.screeningQuestions;
	if (input.title !== undefined) patch.title = clamp(input.title, TITLE_MAX);
	if (input.format !== undefined) patch.format = input.format;
	if (input.structure !== undefined) patch.structure_variation = input.structure;
	// Only a session has a kind. Writing `none` alongside any other format keeps the column and the
	// format from disagreeing, rather than leaving a value behind that the read then has to ignore.
	if (input.sessionKind !== undefined || input.format !== undefined) {
		const format = input.format ?? null;
		const kind = input.sessionKind ?? "normal";
		patch.session_kind = format !== null && format !== "session" ? "none" : kind;
	}
	if (input.description !== undefined) {
		const html = clamp(input.description, RICH_TEXT_MAX);
		patch.description = { html };
		patch.description_text = flattenRichText(html);
	}
	if (input.budget?.budgetType !== undefined) patch.budget_type = input.budget.budgetType;
	if (input.budget?.amountCents !== undefined) {
		patch.budget_amount_cents = input.budget.amountCents;
	}
	if (input.budget?.currency !== undefined) {
		const currency = normalisedCurrency(input.budget.currency);
		if (currency) patch.currency = currency;
	}
	const rules = input.rules;
	// The INTENT column. `visibility` is deliberately absent from every patch this function builds:
	// it is server-derived by `liveVisibilityFor` and reconciled AFTER the status transition, so an
	// ordinary save cannot publish a draft and a refused transition cannot leave a public row behind
	// it.
	if (rules?.visibility !== undefined) patch.publish_visibility = rules.visibility;
	if (rules?.ipOwnershipMode !== undefined) patch.ip_ownership_mode = rules.ipOwnershipMode;
	if (rules?.ndaRequired !== undefined) patch.nda_required = rules.ndaRequired;
	// `ck_projects_nda_document` allows a document only alongside `custom`, so switching BACK to the
	// platform NDA must clear the reference in the same statement — two statements would leave a
	// window in which the row violates its own CHECK, and the first of them would simply abort.
	if (rules?.ndaSource !== undefined) {
		patch.nda_source = rules.ndaSource;
		if (rules.ndaSource === "platform") patch.nda_document_id = null;
	}
	// Only ever written alongside `custom`. A document sent with `platform` is a payload that
	// contradicts itself, and the honest answer is to keep the source the caller asked for rather than
	// to infer that they meant the other one.
	if (rules?.ndaDocumentId !== undefined) {
		const source = rules.ndaSource ?? (rules.ndaDocumentId === null ? null : "custom");
		if (source === "custom") {
			patch.nda_source = "custom";
			patch.nda_document_id = rules.ndaDocumentId;
		} else if (rules.ndaDocumentId === null) {
			patch.nda_document_id = null;
		}
	}
	if (rules?.portfolioDisplayRights !== undefined) {
		patch.portfolio_display_rights = rules.portfolioDisplayRights;
	}
	if (rules?.timelinePreset !== undefined) patch.timeline_preset = rules.timelinePreset;
	if (rules?.allowDeadlineBonuses !== undefined) {
		patch.allow_deadline_bonuses = rules.allowDeadlineBonuses;
	}
	if (rules?.locationRestriction !== undefined) {
		patch.location_restriction = rules.locationRestriction;
	}
	if (rules?.languageRequirement !== undefined) {
		patch.language_requirement = rules.languageRequirement;
	}
	if (rules?.autoFundOverride !== undefined) patch.auto_fund_override = rules.autoFundOverride;
	// `last_activity_at` is not `updated_at`: any write touches the latter, so idleness has to mean
	// "nothing has HAPPENED here" or the stale-draft sweep spares a project that was merely renamed.
	if (Object.keys(patch).length > 0) patch.last_activity_at = new Date().toISOString();
	return patch;
}

/**
 * The Stage-2 per-stage terms, as a column patch.
 *
 * Every field is written only when the payload actually CARRIED it. A PATCH sends the section that
 * changed, so restating an absent field would overwrite a term the owner never touched — and for the
 * dependency in particular it would flatten a `fixed_date` or `on_hire_confirmed` stage onto one of
 * the two members this form knows about.
 *
 * The seat pair is the one exception to field-by-field independence: `ck_project_stages_seat_count`
 * is bidirectional, so writing `capacity` without `seat_count` aborts the statement. They are
 * normalised together through the SSOT's own {@link normaliseSeats} and sent as a pair or not at all,
 * which is also why a payload that carries only `seatCount` still resolves a capacity to send with it.
 *
 * Shared by the update and create branches deliberately: `projects.create_stage` is `SECURITY DEFINER`
 * and takes five arguments, none of them these, so a new stage's terms are a follow-up write. One
 * function for both branches is what stops a term from being savable on an existing stage and silently
 * dropped on a new one.
 */
export function stageTermsPatch(
	stage: NonNullable<UpdateProject["stages"]>[number],
): Record<string, unknown> {
	const patch: Record<string, unknown> = {};
	if (stage.tasks !== undefined) {
		patch.default_tasks = stage.tasks.map((task) => ({ id: task.id, text: task.text }));
	}
	if (stage.dependency !== undefined) {
		patch.start_trigger_type = fromStageDependency(stage.dependency);
	}
	if (stage.startsWithId !== undefined) patch.start_dependency_stage_id = stage.startsWithId;
	if (stage.delayDays !== undefined) {
		patch.start_dependency_lag_days = clampDelayDays(stage.delayDays);
	}
	// A calendar date becomes the instant the column holds by naming it explicitly as UTC midnight.
	// `new Date("2026-09-05")` already means that, but only for the date-ONLY form — appending the `Z`
	// makes the intent unmissable to the next reader and keeps the value stable if the form ever sends
	// a fuller string. Blank clears it, which is what "no fixed date" means.
	if (stage.deliveryDate !== undefined) {
		patch.file_due_date = stage.deliveryDate
			? `${stage.deliveryDate.slice(0, 10)}T00:00:00Z`
			: null;
	}
	if (stage.allowedFileKinds !== undefined) patch.allowed_file_kinds = stage.allowedFileKinds;
	if (stage.ndaRequired !== undefined) patch.nda_required = stage.ndaRequired;
	if (stage.chainReaction !== undefined) patch.chain_reaction = stage.chainReaction;
	// A personal stage (Decision #779) carries no price: the database nulls it, and refuses the flip
	// once the stage has history.
	if (stage.personal !== undefined) patch.is_personal = stage.personal;
	// Clamped per entry and emptied of blanks, matching what `toStage` reads back — a `Chips` control
	// yields whatever was typed, and a skill that is whitespace is a row nobody can match against.
	if (stage.skills !== undefined) {
		patch.skills = stage.skills
			.map((skill) => clamp(skill, SKILL_LABEL_MAX).trim())
			.filter((skill) => skill.length > 0);
	}
	// `NOT NULL DEFAULT ''` on the column, so an emptied field is the empty string rather than null:
	// writing null aborts the statement, and the read already treats `''` as "no milestone named".
	if (stage.milestone !== undefined) {
		patch.milestone = clamp(stage.milestone ?? "", MILESTONE_MAX);
	}
	const seats = seatPairOf(stage);
	if (seats) {
		patch.capacity = seats.capacity;
		patch.seat_count = seats.seatCount;
	}
	return patch;
}

/** The whole seat pair a save writes for a stage, or `null` when it names neither half. */
function seatPairOf(
	stage: NonNullable<UpdateProject["stages"]>[number],
): Pick<StageSetup, "capacity" | "seatCount"> | null {
	if (stage.capacity === undefined && stage.seatCount === undefined) return null;
	return normaliseSeats(
		stage.capacity ?? (stage.seatCount === null ? "unlimited" : "limited"),
		stage.seatCount ?? null,
	);
}

/** Whether a save moves anything a stage's seats are counted from. */
export function movesSeats(stage: NonNullable<UpdateProject["stages"]>[number]): boolean {
	return stage.capacity !== undefined || stage.seatCount !== undefined || stage.roles !== undefined;
}

/** A save that would leave a stage's named roles taking more seats than it has. */
export const SEATS_REFUSAL: WriteRefusal = {
	status: 422,
	message: ROLES_EXCEED_SEATS,
	errors: { stages: ROLES_EXCEED_SEATS },
};

/**
 * Hold every stage a save touches to its seats: the named roles may never add up past a fixed count
 * ({@link seatBudgetOf}).
 *
 * The write schema refuses a stage that arrives with both halves wrong. This completes a patch that
 * moves one half from the stored row, so lowering Seats alone is held to the roles already there. A
 * stage whose seats the save leaves alone is not judged: one stored before the rule must not block a
 * change to its name.
 */
export function seatRefusal(
	stages: NonNullable<UpdateProject["stages"]>,
	stored: ReadonlyMap<string, Pick<SetupStageRow, "capacity" | "seat_count" | "is_personal">>,
	rolesByStage: ReadonlyMap<string, readonly Pick<StaffingRoleRow, "quantity">[]>,
): WriteRefusal | null {
	const overrun = stages.filter(movesSeats).some((stage) => {
		const row = stage.id === undefined ? undefined : stored.get(stage.id);
		const seats = seatPairOf(stage) ??
			(row?.capacity === "limited"
				? normaliseSeats("limited", row.seat_count ?? null)
				: normaliseSeats("unlimited", null));
		const roles = stage.roles ??
			(rolesByStage.get(stage.id ?? "") ?? []).map((role) => ({ quantity: role.quantity ?? 1 }));
		return seatBudgetOf({ ...seats, roles, personal: stage.personal ?? row?.is_personal }).over > 0;
	});
	return overrun ? SEATS_REFUSAL : null;
}

/**
 * A stage's column patch with "the stage above" stored by id (Decision #593; #344 (d), Option A).
 *
 * When the patch writes how the stage starts and leaves it waiting (`dependent_on_stage`) with no
 * predecessor, the predecessor written is `above`, the stage above it in the order this save leaves,
 * or the stage starts with the project when nothing is above it ({@link resolveStageStart}).
 * `ck_project_stages_dependency_trigger` refuses the unresolved row, so it is never sent. A patch that
 * does not touch the start is returned as it is, so a reorder never rewrites what a stage waits for,
 * and a stored id is never replaced. A predecessor named by a draft id becomes the batch reference of
 * the stage this save creates for it (`drafts`); one created later in the same save cannot be named
 * yet, and reads as "the stage above". `stored` is the row as read, absent for a stage this save
 * creates, which `create_stage` starts with the project.
 */
export function stageStartPatch(
	patch: Record<string, unknown>,
	stored: Pick<SetupStageRow, "start_trigger_type" | "start_dependency_stage_id"> | undefined,
	above: BatchId | null,
	drafts: ReadonlyMap<string, BatchId> = new Map(),
): Record<string, unknown> {
	if (!("start_trigger_type" in patch) && !("start_dependency_stage_id" in patch)) return patch;
	const next = { ...patch };
	const named = next.start_dependency_stage_id;
	if (typeof named === "string" && named.startsWith(DRAFT_STAGE_PREFIX)) {
		next.start_dependency_stage_id = drafts.get(named) ?? null;
	}
	const trigger = "start_trigger_type" in next
		? next.start_trigger_type
		: stored?.start_trigger_type ?? "on_project_start";
	if (trigger !== "dependent_on_stage") return next;
	const predecessor =
		("start_dependency_stage_id" in next
			? next.start_dependency_stage_id
			: stored?.start_dependency_stage_id) as BatchId | null | undefined;
	if (predecessor !== null && predecessor !== undefined) return next;
	const start = resolveStageStart<BatchId>("sequential", null, above);
	next.start_trigger_type = fromStageDependency(start.dependency);
	next.start_dependency_stage_id = start.startsWithId;
	return next;
}

/**
 * The full permutation a stage reconcile sends `reorder_stages`, and whether the order moved at all.
 *
 * `reorder_stages` takes a FULL permutation of the live stages (audit X17). A PATCH names only the
 * stages it touched, so the stored ones it left out keep their relative order after the ones it
 * placed: a PATCH never removes a stage. `stored` is the list read AT SAVE TIME, so a stage the
 * server has deleted (Remove, PROJECTS ST2) is not in it and is never named again.
 *
 * The orders are compared as joined lists. The separator only has to be a character a uuid cannot
 * contain, so two different orders can never render as one string; a comma is enough and, unlike a
 * NUL, it leaves the file readable to grep and to a diff.
 */
export function stageOrderPlan(
	stored: readonly string[],
	ordered: readonly BatchId[],
	keep: ReadonlySet<string>,
	replace: boolean,
): { full: BatchId[]; reordered: boolean } {
	const asKey = (ids: readonly BatchId[]) =>
		ids.map((id) => (typeof id === "string" ? id : `ref:${id.$ref}`)).join(",");
	const reordered = replace
		? asKey(ordered) !== asKey(stored)
		: asKey(ordered) !== asKey(stored.filter((id) => keep.has(id)));
	const full = replace ? [...ordered] : [...ordered, ...stored.filter((id) => !keep.has(id))];
	return { full, reordered };
}

/**
 * The stage a Task is left with once a save lands: the one `projects.sanitize_single_room_topology`
 * keeps, lowest in the order the save leaves. A stage this save creates is placed first, and a `PUT`
 * leaves only what it names. A `PATCH` naming a stored stage moves nothing ({@link stageOrderPlan}), so
 * the first STORED stage stays, whichever one was named.
 */
export function taskRootStage(
	stored: readonly string[],
	planned: readonly BatchId[] | null,
	replace: boolean,
): BatchId | null {
	const first = planned?.[0] ?? null;
	if (first !== null && (replace || typeof first !== "string")) return first;
	return stored[0] ?? first;
}

/**
 * Reconcile the form's stage list against the stored one.
 *
 * Create, update, remove and reorder, in that order, and the order matters: a stage created in this
 * pass has to exist before it can be named in the reorder, and a stage removed before the reorder
 * must not be named in it at all. Removal goes through `projects.delete_stage` rather than a raw
 * DELETE because that function releases escrow on any claimed ticket sitting in the stage first —
 * a raw delete would strand the money.
 *
 * Nothing is sent from here: every write is planned into `batch`, which the caller runs as one
 * transaction (DL S7). A stage created in this pass is named by a batch reference, so the extras, its
 * roles and the reorder can all point at it before it exists. Returns the planned stage order (stored
 * ids and references) so a later section of the same save can find the root stage, or why the stages
 * cannot be saved ({@link seatRefusal}), before anything is planned.
 */
async function reconcileStages(
	actor: ReadActor & { accessToken: string },
	batch: WriteBatch,
	projectRowId: string,
	stages: NonNullable<UpdateProject["stages"]>,
	/**
	 * Whether stages omitted from the payload should be DELETED.
	 *
	 * False for a `PATCH`, and that is the whole point: a PATCH sends the section that changed, so
	 * treating an absent stage as "remove it" turns a title-only save into a pipeline wipe — and
	 * `delete_stage` releases escrow before it deletes. Only `PUT`, which means "here is the whole
	 * resource", may remove anything.
	 */
	replace: boolean,
): Promise<BatchId[] | WriteRefusal> {
	const existing = await fetchSetupStages(actor, projectRowId);
	// ONE read for every stored role on the project, grouped once, rather than a read per stage: the
	// per-stage reconciliation below needs the ids that are CURRENTLY stored, and a query inside the
	// loop would be N round trips on a form that submits its whole stage list at a time. Skipped
	// outright when no stage in the payload moves its roles or seats, because then nothing consults it.
	const rolesByStage = stages.some(movesSeats)
		? groupRolesByStage(await fetchStaffingRoles(actor, existing.map((row) => row.id)))
		: new Map<string, StaffingRoleRow[]>();
	const keep = new Set<string>();
	const ordered: BatchId[] = [];

	// "The stage above" is the stage above in the order this save LEAVES (Decision #593): the payload's
	// own order when the save reorders, which it does whenever it creates a stage, else the stored one.
	// Placeholder references stand in for the stages not created yet; they only need to be distinct.
	const storedById = new Map(existing.map((row) => [row.id, row]));
	const overrun = seatRefusal(stages, storedById, rolesByStage);
	if (overrun) return overrun;
	const payloadIds: BatchId[] = stages.map((stage, index) =>
		isExistingId(stage.id, DRAFT_STAGE_PREFIX) ? stage.id : { $ref: `stage-above-${index}` }
	);
	const payloadOrder = stageOrderPlan(
		existing.map((row) => row.id),
		payloadIds,
		new Set(payloadIds.filter((id): id is string => typeof id === "string")),
		replace,
	).reordered;
	const storedAbove = (id: string): BatchId | null => {
		const at = existing.findIndex((row) => row.id === id);
		return at > 0 ? existing[at - 1].id : null;
	};
	const drafts = new Map<string, BatchId>();

	for (const [index, stage] of stages.entries()) {
		const html = clamp(stage.description ?? "", RICH_TEXT_MAX);
		const name = clampOr(stage.name, NAME_MAX, `Stage ${index + 1}`);
		if (isExistingId(stage.id, DRAFT_STAGE_PREFIX)) {
			// Conditional, like every other field on this patch. Writing `name` unconditionally meant a
			// PATCH that did not mention it RENAMED the stage to `Stage <n>` — the `clampOr` fallback —
			// and the ordinal came from the payload's index rather than the stage's own order, so a
			// one-stage edit renamed whichever stage it touched to "Stage 1". The create arm below still
			// needs the fallback: a new stage must be named something.
			const patch: Record<string, unknown> = {};
			if (stage.name !== undefined) patch.name = name;
			if (stage.description !== undefined) {
				patch.description = { html };
				patch.description_text = flattenRichText(html);
			}
			if (stage.unitPriceCents !== undefined) patch.unit_price_cents = stage.unitPriceCents;
			if (stage.milestone !== undefined) patch.milestone = clamp(stage.milestone, 240);
			if (stage.skills !== undefined) patch.skills = stage.skills;
			const above = payloadOrder ? ordered[ordered.length - 1] ?? null : storedAbove(stage.id);
			Object.assign(
				patch,
				stageStartPatch(stageTermsPatch(stage), storedById.get(stage.id), above, drafts),
			);
			// An EMPTY patch is now reachable — a payload naming a stage only to fix its position carries
			// no column at all — and it must not be sent. PostgREST turns an empty body into an update
			// that touches nothing and returns no rows, which {@link notWritten} would then read as a
			// policy refusal and fail the whole save. The stage is still kept and still ordered below.
			if (Object.keys(patch).length > 0) batch.update("project_stages", stage.id, patch, "stages");
			// After the stage's own columns, so a save that the stage write was going to refuse cannot
			// leave its roles rewritten behind it.
			// A personal stage (Decision #779) hires nobody, so it keeps no roles: turning it personal
			// clears them, and the database refuses a new one.
			if (stage.personal === true) {
				planStageRoleWrites(batch, stage.id, [], rolesByStage.get(stage.id) ?? []);
			} else if (stage.roles !== undefined) {
				planStageRoleWrites(batch, stage.id, stage.roles, rolesByStage.get(stage.id) ?? []);
			}
			keep.add(stage.id);
			ordered.push(stage.id);
			continue;
		}

		// `create_stage` provisions the stage's room in the same transaction. That is not a
		// convenience: a stage with no channel is omitted from the channel tree, so a stage inserted
		// directly would be invisible in the sidebar that is supposed to show it.
		//
		// Its optional `p_payload` is deliberately not used: that argument reads the stage's OLD column
		// vocabulary (`seat_limit`, `allowed_file_categories`, `nda_override`), and the setup form now
		// speaks the renamed one — a patch sent through it would be silently ignored and the save would
		// look like it had landed. The terms follow as their own statement instead.
		const newId = batch.rpc(
			"create_stage",
			{
				p_project_id: projectRowId,
				p_name: name,
				p_description: { html },
				p_description_text: flattenRichText(html),
				p_unit_price_cents: stage.unitPriceCents ?? null,
			},
			"stages",
			true,
		)!;
		// `create_stage` takes neither skills nor a milestone, so both are a follow-up write rather than
		// a widened RPC signature — the function is `SECURITY DEFINER` and its argument list is a schema
		// decision. One statement for the pair, because two would be two chances to half-write a stage.
		if (stage.id) drafts.set(stage.id, newId);
		const extras: Record<string, unknown> = {
			...stageStartPatch(
				stageTermsPatch(stage),
				undefined,
				ordered[ordered.length - 1] ?? null,
				drafts,
			),
		};
		if (stage.skills?.length) extras.skills = stage.skills;
		if (stage.milestone) extras.milestone = clamp(stage.milestone, 240);
		if (Object.keys(extras).length > 0) batch.update("project_stages", newId, extras, "stages");
		// A role is keyed to `project_stage_id`, so it points at the reference `create_stage` will fill.
		// A stage minted in this pass has no stored roles, so the plan is resolved against an empty set
		// rather than against a read that can only come back empty.
		if (stage.roles !== undefined && stage.personal !== true) {
			planStageRoleWrites(batch, newId, stage.roles, []);
		}
		ordered.push(newId);
	}

	if (replace) {
		for (const row of existing) {
			if (keep.has(row.id)) continue;
			batch.rpc("delete_stage", { p_project_id: projectRowId, p_stage_id: row.id }, "stages");
		}
	}

	// Only when the ORDER actually moved.
	//
	// `fn_stage_reorder_lock` raises on any project with a started or claimed stage, so calling this
	// unconditionally makes every save on a live project fail — including a save that never touched
	// the stage list. Comparing first means the lock is only ever met by a caller who really is
	// trying to reorder, which is the case it exists to refuse.
	const { full, reordered } = stageOrderPlan(existing.map((row) => row.id), ordered, keep, replace);
	if (ordered.length > 0 && reordered) {
		// A refusal here is the started-stage lock, which is a rule the owner can act on rather than a
		// fault. It is reported against `stages` so the form can say which section did not land.
		batch.rpc("reorder_stages", { p_project_id: projectRowId, p_ordered_ids: full }, "stages");
	}

	return replace ? ordered : full;
}

/**
 * Reconcile the Direct Deliverable's staffing roles.
 *
 * `stage_staffing_roles.budget_amount_cents` is `NOT NULL`, so an UNPRICED role is not representable
 * — and mapping `null` to zero would satisfy the pricing ladder with a number nobody typed, which is
 * exactly the distinction {@link ProjectRoleSetupSchema} exists to keep. An unpriced role is
 * therefore refused with a field error rather than silently stored as free.
 */
async function reconcileRoles(
	actor: ReadActor & { accessToken: string },
	batch: WriteBatch,
	projectRowId: string,
	roles: NonNullable<UpdateProject["roles"]>,
	/** Whether roles omitted from the payload are DELETED — a full replace only. See `reconcileStages`. */
	replace: boolean,
	/** The stage order this same save already planned, when it carried a stage list. */
	plannedStages: readonly BatchId[] | null,
): Promise<void> {
	const stored = plannedStages ? [] : await fetchSetupStages(actor, projectRowId);
	let stageId: BatchId | undefined = plannedStages?.[0] ?? stored[0]?.id;
	if (stageId === undefined) {
		// A Direct Deliverable is one stage and one ticket (`fn_enforce_structure_variation`), and its
		// roles have nowhere to hang until that stage exists. Creating it here rather than refusing
		// keeps the form's first save from failing on a row the form never asked the owner about.
		stageId = batch.rpc(
			"create_stage",
			{
				p_project_id: projectRowId,
				p_name: "Delivery",
				p_description: { html: "" },
				p_description_text: "",
				p_unit_price_cents: null,
			},
			"roles",
			true,
		)!;
	}

	const existing = typeof stageId === "string" ? await fetchStaffingRoles(actor, [stageId]) : [];
	const keep = new Set<string>();

	for (const role of roles) {
		const patch = {
			role_title: clampOr(role.name, NAME_MAX, "Role"),
			skills: role.skills?.map((skill) => clamp(skill, 60)).filter((s) => s.length > 0) ?? [],
			additional_instructions: clamp(role.description ?? "", ROLE_INSTRUCTIONS_MAX),
			// `null`, not `0`, and no longer refused upstream: the figure is a BONUS on top of the
			// engagement's own price rather than the role's budget, so most roles legitimately carry
			// none. Zero stays distinguishable from absent — it is a bonus somebody set to nothing.
			budget_amount_cents: role.budgetCents ?? null,
		};
		if (isExistingId(role.id, DRAFT_ROLE_PREFIX)) {
			batch.update("stage_staffing_roles", role.id, patch, "roles");
			keep.add(role.id);
			continue;
		}
		batch.insert("stage_staffing_roles", { ...patch, project_stage_id: stageId }, "roles");
	}

	if (replace) {
		for (const row of existing) {
			if (keep.has(row.id)) continue;
			batch.delete("stage_staffing_roles", { id: row.id }, "roles");
		}
	}
}

// #region Stage staffing roles
/**
 * What a stage's role list asks for, resolved WITHOUT touching the database.
 *
 * Separated from the write because the RULE is the only half of a reconciliation that can be
 * asserted. Everything in {@link planStageRoleWrites} below is RLS-scoped PostgREST I/O, which this
 * repository cannot exercise (root CLAUDE.md §8 Decision #67(a) — no Docker, no psql), so the part
 * that decides create-versus-update-versus-remove is pinned by unit test and the statements are
 * reviewed at the site that issues them.
 */
export interface StageRolePlan {
	/** Roles with no stored row behind them — an INSERT each. */
	create: StageStaffingRole[];
	/** Roles whose id already names a row — an UPDATE each. */
	update: StageStaffingRole[];
	/** Stored ids the payload no longer names — a DELETE each. */
	remove: string[];
}

/**
 * Resolve a stage's submitted role list against what is stored.
 *
 * The same three-way rule {@link UpdateProjectSchema} documents and {@link reconcileStages} already
 * applies to stages: an id that is absent, `role-draft-` prefixed, or not a uuid is a CREATE; a real
 * id is an UPDATE; a stored id the payload does not name is a REMOVE.
 *
 * A uuid-shaped id that names nothing is deliberately still an UPDATE rather than being re-classified
 * as a create. It affects zero rows and is reported through {@link notWritten}, which refuses the
 * save — where treating it as a create would answer a stale client by silently duplicating the role
 * it thought it was editing, and a duplicate role is a second seat somebody can be hired into.
 *
 * A repeated id inside one payload is folded to a single update: the client has one editor per row,
 * so two entries claiming one id is a client fault, and issuing both statements would race them.
 */
export function planStageRoles(
	existingIds: readonly string[],
	roles: readonly StageStaffingRole[],
): StageRolePlan {
	const plan: StageRolePlan = { create: [], update: [], remove: [] };
	const named = new Set<string>();
	for (const role of roles) {
		if (!isExistingId(role.id, DRAFT_ROLE_PREFIX)) {
			plan.create.push(role);
			continue;
		}
		if (named.has(role.id)) continue;
		named.add(role.id);
		plan.update.push(role);
	}
	for (const id of existingIds) {
		if (!named.has(id) && !plan.remove.includes(id)) plan.remove.push(id);
	}
	return plan;
}

/**
 * Write one stage's staffing roles.
 *
 * Takes the client rather than an actor because its caller has already built one, and takes `existing`
 * rather than reading it because {@link reconcileStages} fetches every stage's roles in a single
 * request — a read here would be one round trip per stage on a form that submits all of them.
 *
 * There is no `replace` flag, and its absence is deliberate. The flag exists on stages and on the
 * project's roles because an omitted entry there might mean "unchanged", and a stage deleted by
 * mistake releases escrow. Here the payload's shape settles it: `StageSetup.roles` is a whole array
 * or nothing at all, so a stage that carries the key is stating its complete list, and a stage that
 * omits it is skipped by the caller before this function is reached. Nothing else in the schema
 * references `stage_staffing_roles` — no foreign key, no function, no trigger — so removing one
 * strands no assignment and moves no money.
 */
/**
 * One named role's columns, for both the update and the insert arm.
 *
 * `budget_amount_cents` is written through verbatim, INCLUDING `null`, and that is the change of rule
 * this pass carries: the figure is a BONUS on top of the stage's ticket price rather than the role's
 * budget, so an absent one is an ordinary answer — most roles earn no bonus — and the two guards that
 * used to refuse an unpriced role here are gone. The required figure is `project_stages.unit_price_cents`,
 * which is what `finance.fn_hold_ticket_escrow` actually reads, and the ladder's `pricingSatisfied`
 * row is what asks for it before the owner may publish (client-side, in `publishSetup`; the server's
 * `projects.set_project_status` checks only a title and one stage).
 *
 * `null` is never coerced to `0`: zero is a bonus somebody deliberately set to nothing, and the
 * column is nullable precisely so the two stay distinguishable.
 */
function stageRolePatch(role: StageStaffingRole): Record<string, unknown> {
	return {
		role_title: clampOr(role.name, NAME_MAX, "Role"),
		quantity: Math.min(Math.max(role.quantity, 1), 99),
		// `NOT NULL DEFAULT ''` on the column, so an emptied field is `''` and never null — the same
		// rule `milestone` follows, and writing null would abort the statement.
		additional_instructions: clamp(role.description ?? "", ROLE_INSTRUCTIONS_MAX),
		budget_amount_cents: role.budgetCents ?? null,
	};
}

function planStageRoleWrites(
	batch: WriteBatch,
	stageId: BatchId,
	roles: readonly StageStaffingRole[],
	existing: readonly StaffingRoleRow[],
): void {
	const plan = planStageRoles(existing.map((row) => row.id), roles);
	// An UPDATE the policy filters out affects zero rows; the batch refuses it as `not_written`.
	for (const role of plan.update) {
		batch.update("stage_staffing_roles", role.id!, stageRolePatch(role), "stages");
	}
	for (const role of plan.create) {
		batch.insert(
			"stage_staffing_roles",
			{ ...stageRolePatch(role), project_stage_id: stageId },
			"stages",
		);
	}
	for (const id of plan.remove) batch.delete("stage_staffing_roles", { id }, "stages");
}
// #endregion

// #region Project attachments
/** Which links a desired attachment set adds and which it drops. */
export interface AttachmentPlan {
	/** `files.items` ids with no link row yet. */
	attach: string[];
	/** Linked ids the desired set no longer names. */
	detach: string[];
}

/**
 * Resolve the submitted attachment list against the links that are stored.
 *
 * A set difference rather than the three-way create/update/remove the stages use, because
 * `project_attachments` has no updatable column: every column is part of its primary key, so
 * re-pointing a link is a delete and an insert. That is also why its policies are split into INSERT
 * and DELETE rather than written `FOR ALL`.
 *
 * A repeated id folds to ONE link. The primary key is `(project_id, attachment_id)`, so sending the
 * same file twice is not two attachments — it is one row and a duplicate-key error on the insert that
 * would abort a save the owner has no way to correct from the form.
 */
export function planAttachments(
	existingIds: readonly string[],
	desired: readonly ProjectAttachment[],
): AttachmentPlan {
	const stored = new Set(existingIds);
	const want = new Set<string>();
	const attach: string[] = [];
	for (const attachment of desired) {
		if (want.has(attachment.id)) continue;
		want.add(attachment.id);
		if (!stored.has(attachment.id)) attach.push(attachment.id);
	}
	const detach: string[] = [];
	for (const id of stored) {
		if (!want.has(id)) detach.push(id);
	}
	return { attach, detach };
}

/**
 * Reconcile the project's reference files.
 *
 * ## Detaching removes the ASSOCIATION and never the asset
 *
 * Nothing here touches `files.items`. An attachment is carried BY REFERENCE
 * ({@link ProjectAttachmentSchema}): the row is one asset with one owner and one privacy scope, and a
 * project attachment is a SECOND surface onto it — the same file may simultaneously be a submission
 * deliverable, a message attachment and a profile banner. Deleting the asset because one project
 * stopped citing it would remove it from every other surface that still does, and from the owner's
 * own library. So this deletes the join row and stops, which is the same reasoning the
 * "Owner detaches project references" policy is written with, and it is why detaching is not the hard
 * deletion root CLAUDE.md §5 forbids.
 *
 * ## The incoming list is the DESIRED SET, on both verbs
 *
 * There is no `replace` flag here for the reason {@link planStageRoleWrites} has none: `attachments`
 * is a whole array or an absent key, so a payload that carries it is stating the complete list. The
 * flag guards `reconcileStages` because deleting a stage releases escrow and an omitted stage might
 * only mean "unchanged"; neither is true of a link row that owns nothing.
 */
async function reconcileAttachments(
	db: SupabaseClient,
	batch: WriteBatch,
	projectRowId: string,
	attachments: readonly ProjectAttachment[],
): Promise<WriteRefusal | null> {
	// Deliberately UNLIMITED, where the read projection caps at {@link MAX_PROJECT_ATTACHMENTS}. That
	// cap is a display rule; a limited read here would leave any row past the tenth invisible to the
	// difference below and therefore permanently attached.
	const { data, error } = await db
		.from("project_attachments")
		.select("attachment_id")
		.eq("project_id", projectRowId);
	if (error) return refusalFrom(error.message, "attachments");

	const existingIds = (data ?? [])
		.map((row) => (row as { attachment_id?: unknown }).attachment_id)
		.filter((id): id is string => typeof id === "string");
	const plan = planAttachments(existingIds, attachments);

	// An INSERT the policy refuses RAISES, failing the batch.
	for (const id of plan.attach) {
		batch.insert(
			"project_attachments",
			{ project_id: projectRowId, attachment_id: id },
			"attachments",
		);
	}
	// `expect`, and load-bearing here: a DELETE the policy filters out removes zero rows and raises
	// nothing, so a caller who may read the project but not edit it would be told the file was detached
	// while it is still on the brief the work is judged against.
	for (const id of plan.detach) {
		batch.delete(
			"project_attachments",
			{ project_id: projectRowId, attachment_id: id },
			"attachments",
			true,
		);
	}
	return null;
}
// #endregion

/**
 * Everything about a patch that can be refused WITHOUT asking the database.
 *
 * The save itself is one transaction (`projects.apply_write_batch`, DL S7), so a refusal from the
 * database leaves nothing behind. These checks still run first because they answer with a specific
 * field error before any read or write is spent, where the database answers with a sentence.
 */
function validateUpdate(input: UpdateProject): WriteRefusal | null {
	// Role pricing is NOT checked here, and its absence is the rule rather than an omission: a named
	// role's figure is a bonus on top of the stage's ticket price, so an unpriced role is the ordinary
	// case. The two guards that used to stand here refused it, which made a bonus feel mandatory and
	// contradicted the ladder beside them — `setupSteps` never counted a role's budget toward pricing.
	//
	// What IS required is the primary figure escrow reads, and that is a PUBLISH gate rather than a
	// save gate: a draft must stay savable long before it is costed, or the form cannot be filled in
	// over two sittings. The ladder's `pricingSatisfied` row asks for it before publishing — enforced
	// by the client's `publishSetup`, not re-checked by `projects.set_project_status`.
	for (const stage of input.stages ?? []) {
		if (stage.startsWithId && stage.id && stage.startsWithId === stage.id) {
			return {
				status: 422,
				message: "A stage cannot wait for itself.",
				errors: { stages: "self_dependency" },
			};
		}
	}
	// `project_attachments.attachment_id` is `uuid`, and PostgREST CASTS the operand rather than
	// missing: a non-uuid id raises `22P02` in the middle of a save. It is refused instead of being
	// filtered out, because dropping it silently would report "Saved" over a file the owner can see
	// listed in the form and that is not attached to anything.
	const contractDocument = input.rules?.contractDocumentId;
	if (contractDocument && !UUID_RE.test(contractDocument)) {
		return {
			status: 422,
			message: "That contract is not a stored file.",
			errors: { contract: "unknown_file" },
		};
	}
	if (input.attachments?.some((attachment) => !UUID_RE.test(attachment.id))) {
		return {
			status: 422,
			message: "One of those attachments is not a stored file.",
			errors: { attachments: "unknown_file" },
		};
	}
	return null;
}

/**
 * Whether a payload could possibly touch a field the post-onboarding locks govern.
 *
 * A cheap pure pre-test, so a save that changes only the title or the terms does not pay for the two
 * extra reads {@link fetchLockState} costs. It is deliberately generous — every field the locks could
 * refuse, tested only for PRESENCE — because the price of a false positive is two queries and the
 * price of a false negative is the guard silently not running.
 */
export function touchesLockableFields(input: UpdateProject): boolean {
	if (input.format !== undefined || input.structure !== undefined) return true;
	if (input.budget?.amountCents !== undefined) return true;
	return (input.stages ?? []).some((stage) => stage.unitPriceCents !== undefined);
}

/** What the stored engagement looks like to the post-onboarding locks. */
export interface LockState {
	format: ProjectFormat;
	structure: ProjectStructure;
	onboardedCount: number;
	budgetAmountCents: number | null;
	/**
	 * Every stored stage's current price, so an unchanged figure is never mistaken for an edit. Keyed in
	 * `sort_order`, so the first key is the root stage.
	 */
	priceById: Map<string, number | null>;
	/** The stages whose price is frozen — {@link lockedStagePriceIds} over the STORED shape. */
	lockedStageIds: ReadonlySet<string>;
}

/**
 * Read the engagement as the locks see it, from the database rather than from the payload.
 *
 * Every input is stored state on purpose. The locks decide what the caller may CHANGE, so resolving
 * them from the same request that is trying to make the change would let a payload that reshapes the
 * project also reshape the rule about whether it may — a caller could send `structure: "single_task"`
 * and have the price lock evaluated against an engagement that does not exist yet.
 *
 * The stored structure is always the right basis, in both directions: while the project is unstaffed
 * nothing is locked at all, and once it is staffed {@link shapeLocked} is what stops the structure
 * moving.
 */
async function fetchLockState(
	actor: ReadActor & { accessToken: string },
	row: SetupProjectRow,
): Promise<LockState> {
	const stages = await fetchSetupStages(actor, row.id);
	const onboarded = await fetchOnboardedCounts(actor, stages.map((stage) => stage.id));
	const ordered = [...stages].sort((a, b) => a.sort_order - b.sort_order);
	const structure = row.structure_variation as ProjectStructure;
	return {
		format: row.format as ProjectFormat,
		structure,
		onboardedCount: onboarded.total,
		budgetAmountCents: row.budget_amount_cents,
		priceById: new Map(ordered.map((stage) => [stage.id, stage.unit_price_cents])),
		// Sorted first: the flat branch locks the ROOT stage, and "root" means `sort_order` 0, not
		// whichever row PostgREST happened to return first.
		lockedStageIds: lockedStagePriceIds(
			{ structure, onboardedCount: onboarded.total },
			ordered.map((stage) => ({
				id: stage.id,
				onboardedCount: onboarded.byStage.get(stage.id) ?? 0,
			})),
		),
	};
}

/**
 * The same {@link LockState}, built from an already-resolved projection instead of from a database
 * read — the stub write path's route in.
 *
 * It exists so the gate-off path enforces the identical rule rather than a second one that looks
 * like it. `PROJECTS_BACKEND_LIVE` ships OFF, so the stub IS the default behaviour: a lock the form
 * draws and the stub write then accepts would be a control that lies in exactly the configuration
 * most people run.
 *
 * The projection's stages are ALREADY in `sort_order` (both `toSetup` and the fixtures sort before
 * projecting), so the flat branch's "root stage" resolves to the same row here as it does there.
 */
export function lockStateOf(setup: ProjectSetup): LockState {
	return {
		format: setup.format,
		structure: setup.structure,
		onboardedCount: setup.onboardedCount,
		budgetAmountCents: setup.budget.amountCents,
		priceById: new Map(setup.stages.map((stage) => [stage.id, stage.unitPriceCents])),
		lockedStageIds: lockedStagePriceIds(setup, setup.stages),
	};
}

/** The 422 a frozen field earns. One shape, so every locked field refuses the same way. */
function lockRefusal(field: string, message: string): WriteRefusal {
	return { status: 422, message, errors: { [field]: FIELD_LOCKED_POST_ONBOARDING } };
}

/**
 * Refuse a payload that would change a term somebody has already been hired against.
 *
 * The server half of the post-onboarding immutability rules, and the half that actually holds: the
 * form disables the same controls, but a disabled input is a courtesy to the person using the form
 * and not a guarantee about the endpoint behind it.
 *
 * **A field sent UNCHANGED is never refused**, and that is load-bearing rather than a nicety. This
 * surface's `toPayload` sends the WHOLE form on every save, so `format`, `structure` and every stage
 * price are present on a request that only renamed the project. Refusing on presence would make a
 * staffed project unsavable in any respect the moment its first freelancer joined.
 *
 * Every rule is read from the SSOT rather than restated here, so the control the form disables, the
 * sentence the dialog promises and the write this refuses are one decision. A second copy of
 * "`onboardedCount > 0`" living in this file is how the form comes to disable a control the server
 * would have allowed, or — worse — allow one the server refuses.
 */
export function onboardingLockRefusal(
	input: UpdateProject,
	stored: LockState,
): WriteRefusal | null {
	if (shapeLocked(stored)) {
		if (input.format !== undefined && input.format !== stored.format) {
			return lockRefusal("format", SHAPE_LOCK_REASON);
		}
		// The has-stages toggle writes `structure`, not `format`, so a guard on the format alone is one
		// a caller could walk around — turning a staffed pipeline flat strands every provider hired
		// onto stages 2..n. `shapeLocked`'s docblock is where that reasoning lives.
		if (input.structure !== undefined && input.structure !== stored.structure) {
			return lockRefusal("structure", SHAPE_LOCK_REASON);
		}
	}

	if (
		projectPriceLocked(stored) && input.budget?.amountCents !== undefined &&
		input.budget.amountCents !== stored.budgetAmountCents
	) {
		return lockRefusal("budget", PROJECT_PRICE_LOCK_REASON);
	}

	for (const stage of input.stages ?? []) {
		if (stage.unitPriceCents === undefined) continue;
		// A stage with no id is a CREATE, and a stage the stored set does not know is not this
		// project's to lock — `reconcileStages` is what refuses that one, with a better sentence.
		// Nobody can have been onboarded onto either, so neither can be carrying a frozen price.
		if (!stage.id || !stored.priceById.has(stage.id)) continue;
		if (!stored.lockedStageIds.has(stage.id)) continue;
		if (stage.unitPriceCents === stored.priceById.get(stage.id)) continue;
		return lockRefusal("stages", STAGE_PRICE_LOCK_REASON);
	}

	return null;
}

/** The outcome of a write: the new projection, a refusal, or `null` for "no such project". */
export type WriteOutcome<T> = { data: T } | { refusal: WriteRefusal } | null;

/** A refusal from the screen or the acting-user check, as the setup writes answer it. */
function writeRefusalOf(
	result: { status: number; message?: string; errors?: FieldErrors },
): WriteRefusal {
	return {
		status: result.status,
		message: result.message ?? "That didn't save.",
		...(result.errors ? { errors: result.errors } : {}),
	};
}

/** Every word a screening list shows a freelancer, one phrase a line, for the public-copy screen. */
function screeningQuestionsText(fields: readonly IntakeField[]): string {
	return fields.flatMap((field) => [
		field.label,
		field.hint ?? "",
		field.placeholder ?? "",
		field.unit ?? "",
		...field.options.map((option) => option.label),
	]).filter((text) => text.trim().length > 0).join("\n");
}

// #region The brief door (T&S SN4; Decisions #621 (C), #650 (B))
/** The brief's columns: written by `projects.save_project_brief` alone, never by the write batch. */
const BRIEF_COLUMNS = ["title", "description", "description_text", "screening_questions"] as const;

/** Take the brief's columns out of a project patch: what the brief door writes, or `null`. */
export function takeBrief(patch: Record<string, unknown>): Record<string, unknown> | null {
	const brief: Record<string, unknown> = {};
	for (const column of BRIEF_COLUMNS) {
		if (column in patch) {
			brief[column] = patch[column];
			delete patch[column];
		}
	}
	return Object.keys(brief).length > 0 ? brief : null;
}

/**
 * Write a brief through its door, as `service_role` for the verified acting user, stale-checked against
 * `expected` when given. Answers the row's new version, or the refusal in the batch's own words.
 */
async function saveBrief(
	actorId: string,
	projectId: string,
	brief: Record<string, unknown>,
	expected: string | null,
): Promise<{ updatedAt: string } | { refusal: WriteRefusal }> {
	const { data, error } = await getServiceClient().schema("projects").rpc("save_project_brief", {
		p_actor: actorId,
		p_project: projectId,
		p_patch: brief,
		p_expected_updated_at: expected,
	});
	if (error) {
		const code = (error as { code?: string }).code;
		if (code === "PW403") return { refusal: notWritten("form") };
		if (error.message === STALE_SETUP_MESSAGE) {
			return { refusal: staleSetupRefusal((error as { details?: string | null }).details ?? "") };
		}
		if (code === "55000") {
			return {
				refusal: {
					status: 409,
					message: "This project is archived. Restore it before making changes.",
					errors: { form: "archived" },
				},
			};
		}
		return {
			refusal: refusalFrom(error.message, "title", (error as { details?: string | null }).details),
		};
	}
	const updatedAt = (data as { updated_at?: string } | null)?.updated_at;
	if (!updatedAt) {
		return { refusal: refusalFrom("save_project_brief returned no version", "title") };
	}
	return { updatedAt };
}
// #endregion

// #region Project create
/**
 * The name the auto-provisioned root stage takes, per format.
 *
 * A pipeline is numbered because more stages follow it; a one-off is named for what it IS, because
 * "Stage 1" on an engagement that will only ever have one stage describes a sequence that does not
 * exist. Neither is a placeholder the owner has to clear: both are the honest first entry on a stage
 * list, and the Stage-2 surface renames them in place.
 */
const ROOT_STAGE_NAME: Record<ProjectCreateFormat, string> = {
	one_off: "Delivery",
	pipeline: "Stage 1",
};

/**
 * The `projects.create_project` payload for a Quick-Init draft.
 *
 * The root stage is sent explicitly rather than left to the RPC's implicit one, which is always named
 * "Delivery" and copies the project's brief. A pipeline's baseline is a per-ticket rate, so it prices
 * the stage only; a one-off's is the whole escrow figure, so it is also the project budget.
 *
 * A `business` scope bills the draft to that business (`client_business_id` — a business console's
 * Create project, Decision #724); the door checks the creator's active seat, `manage_projects` and a
 * published business. A personal project is never billed to anyone, so it never carries one.
 */
export function createProjectPayload(
	input: CreateProject,
	link: ResolvedLink | null = null,
): Record<string, unknown> {
	const columns = createFormatToColumns(input.format, input.hasStages);
	const descriptionHtml = plainTextToHtml(input.description);
	const billedTo = input.scopeType === "business" && input.personal !== true &&
			UUID_RE.test(input.scopeId)
		? input.scopeId
		: null;
	return {
		...(billedTo ? { client_business_id: billedTo } : {}),
		// The pipeline (and ticket) it is born linked to (Decision #678); the door checks it again. With a
		// ticket, the files the creator ticked from it (Decision #679), checked again by step 10b.
		...(link
			? {
				source_project_id: link.projectId,
				...(link.ticketId ? { source_ticket_id: link.ticketId } : {}),
				...(link.ticketId && input.source?.fileIds?.length
					? { carry_file_ids: [...new Set(input.source.fileIds)] }
					: {}),
			}
			: {}),
		title: clamp(input.title.trim(), TITLE_MAX),
		format: columns.format,
		structure_variation: columns.structure,
		...(descriptionHtml
			? {
				description: { html: descriptionHtml },
				description_text: flattenRichText(descriptionHtml),
			}
			: {}),
		currency: input.currency,
		is_personal: input.personal === true,
		budget_type: "fixed_price",
		budget_amount_cents: input.format === "one_off" && !input.personal
			? input.baselineAmountCents
			: null,
		stages: [{
			name: ROOT_STAGE_NAME[input.format],
			description: { html: "" },
			description_text: "",
			unit_price_cents: input.baselineAmountCents,
		}],
	};
}

/**
 * Mint the draft, its root stage, that stage's room and the project-wide Discussion room in ONE
 * transaction through `projects.create_project`.
 *
 * Any failure rolls the whole create back, so a project without its stage or rooms cannot exist. The
 * RPC owns the row as `auth.uid()`, pins `status = 'draft'` / `visibility = 'unlisted'` (what
 * `liveVisibilityFor("draft", …)` derives; `publish_visibility` keeps its `'public'` default, which is
 * `CREATED_PUBLISH_VISIBILITY`), mints the opaque `prj-` slug and retries its own collisions.
 */
export async function insertProject(
	actor: ReadActor & { accessToken: string },
	input: CreateProject,
	deps: PublicCopyWriteDeps = {},
): Promise<WriteOutcome<CreatedProject>> {
	// Every brief is public copy (T&S SN4; Decisions #621 (C), #650 (C)): screened, then the door is
	// called as `service_role` for the verified owner.
	// A link is resolved under the creator's own JWT first: a pipeline or ticket they cannot read is
	// refused before anything is screened or written (Decision #678).
	let link: ResolvedLink | null = null;
	if (input.source) {
		const resolved = await resolveLinkSource(actor, input.source);
		if ("refusal" in resolved) return { refusal: resolved.refusal };
		link = resolved.link;
	}
	const payload = createProjectPayload(input, link);
	const cleared = await clearPublicCopyWrite(actor, "project_brief", {
		title: payload.title as string,
		description: (payload.description_text as string | undefined) ?? null,
	}, deps);
	if (!cleared.ok) return { refusal: writeRefusalOf(cleared.refusal) };
	const { data, error } = await getServiceClient().schema("projects").rpc("create_project", {
		p_actor: cleared.actorId,
		payload,
	});
	if (error) {
		return {
			refusal: linkSourceRefusal(error.message, error.details) ??
				refusalFrom(error.message, "title", error.details),
		};
	}
	const created = CreatedProjectSchema.safeParse(data);
	if (!created.success) {
		return { refusal: refusalFrom("create_project returned no project", "title") };
	}
	return { data: created.data };
}
// #endregion

/**
 * Apply the setup form's patch and return the RE-DERIVED projection.
 *
 * Re-derived rather than echoed: the ladder, the percentage and the gate are functions of what is
 * now stored, and returning the caller's own payload folded over the old projection would report a
 * completeness the database does not agree with.
 *
 * Status goes through `projects.set_project_status` rather than a column write, because that
 * function owns the legality of a transition and the audit row that records it.
 */
export async function applyProjectUpdate(
	actor: ReadActor & { accessToken: string },
	projectId: string,
	input: UpdateProject,
	replace = false,
): Promise<WriteOutcome<ProjectSetup>> {
	const row = await fetchSetupProject(actor, projectId);
	if (!row) return null;
	const db = projectsDb(actor);

	// Before anything is written, so a section that was always going to be refused cannot leave the
	// earlier sections committed behind it. It needs the stored row because two of the refusals are
	// about the POST-write pair — a deadline bonus is legal or not depending on a format this same
	// payload may be changing.
	const invalid = validateUpdate(input);
	if (invalid) return { refusal: invalid };

	// An archived project is a soft-deleted one. Editing it would let content change underneath a
	// decision that has already been recorded — and the setup projection has nowhere to SAY it is
	// archived, so the surface could not even warn the owner it was happening.
	if (row.archived_at) {
		return {
			refusal: {
				status: 409,
				message: "This project is archived. Restore it before making changes.",
				errors: { form: "archived" },
			},
		};
	}

	// Before any write, so a payload that was always going to be refused cannot leave the sections
	// ahead of it committed — the reasoning `validateUpdate` is placed for, applied to the rules that
	// need the STORED row to decide.
	//
	// AFTER the archive check, because the more specific answer should win: an archived project
	// refuses every field, and telling its owner that one price is frozen would send them looking for
	// a freelancer instead of at the banner already on their screen.
	//
	// Skipped entirely when the payload could not touch a frozen field, so an ordinary title save
	// still costs the one read it always did.
	//
	// Publishing reads it too: a Task goes live with its stage at its Budget, whatever the payload held.
	const publishing = input.status === "active" && row.status === "draft";
	const locks = touchesLockableFields(input) || publishing
		? await fetchLockState(actor, row)
		: null;
	if (locks) {
		const locked = onboardingLockRefusal(input, locks);
		if (locked) return { refusal: locked };
	}

	// Every write below is PLANNED into one batch and sent once, at the end, to
	// `projects.apply_write_batch`, which runs it in a single transaction (DL S7): a refusal anywhere
	// leaves nothing of the save behind. The order of the plan is the order the statements run in, so
	// every ordering argument below still holds — inside one transaction instead of across several.
	const batch = new WriteBatch();
	// The copy this save was made from (ST1). The batch checks it against the row it locks, in the same
	// transaction as the writes; a save that writes nothing is checked against the row read above, so a
	// no-op save can never hand a stale copy the current version.
	const expected = input.expectedUpdatedAt ?? "";
	batch.version(row.id, expected, "form");

	const patch = projectColumnPatch(input);
	// The brief is public copy, written by its own door after the screen, never by the batch (T&S SN4;
	// Decisions #621 (C), #650 (B)).
	const brief = takeBrief(patch);
	// An UPDATE whose RLS `USING` arm matches nothing affects zero rows and raises nothing; the batch
	// refuses that as `not_written`, so a caller who may READ the row but not write it is never told
	// "Saved" over a row that never changed.
	if (Object.keys(patch).length > 0) batch.update("projects", row.id, patch);

	// The contract row (Decision #671), upserted by its own door: a project has no terms row until the
	// first save that touches its contract. Before the status transition, so a contract attached in the
	// same save as Publish is the one the publish guard below sees.
	const termsPatch = termsColumnPatch(input.rules);
	if (Object.keys(termsPatch).length > 0) {
		// Tier 1 (T&S P2c; PRD-D21): a contact or payment detail in the additional terms the other side
		// agrees to is refused before anything is written; Tier 2 masks whatever reaches the row another
		// way.
		const addendum = termsPatch.contract_addendum as string | null | undefined;
		const leaked = await screenSurface(
			[{ field: "contractAddendum", text: addendum }],
			surfacePorts(actor, "project_terms", "project", row.id),
		);
		if (leaked) return { refusal: leaked };
		batch.rpc("save_project_terms", { p_project_id: row.id, p_patch: termsPatch }, "contract");
	}

	// A project that chose its own contract publishes only with it attached — the same rule and the
	// same sentence as the client's `publishSetup`, re-checked here because the button is not the door.
	if (input.status === "active" && row.status === "draft") {
		const stored = termsToRules(await fetchProjectTerms(actor, row.id));
		const contractDocumentId = input.rules?.contractDocumentId !== undefined
			? input.rules.contractDocumentId
			: stored.contractDocumentId;
		// A stored confirmation covers only the document it was stamped for; this same batch stamps
		// one the client confirms now, through the terms door above (Decision #778).
		const kept = contractDocumentId === stored.contractDocumentId &&
			stored.contractAcknowledged === true;
		const refusal = contractPublishRefusal({
			contractSource: input.rules?.contractSource ?? stored.contractSource,
			contractDocumentId,
			contractAcknowledged: kept || input.rules?.contractAcknowledged === true,
		});
		if (refusal) {
			return {
				refusal: { status: 422, message: refusal.message, errors: { contract: refusal.code } },
			};
		}
	}

	if (input.status !== undefined && input.status !== row.status) {
		batch.rpc("set_project_status", {
			p_project_id: row.id,
			p_to_status: input.status,
			p_reason: null,
		}, "status");
	}

	// AFTER the transition, deliberately, and this ordering is the whole safety property.
	//
	// `projectColumnPatch` never writes `visibility` — it writes the INTENT. Promoting the intent to
	// the live column has to happen after `set_project_status` has actually succeeded, because that
	// function owns whether a transition is legal at all: folding the promotion into the earlier
	// column patch would publish the row first and then discover the transition was refused, leaving a
	// public project that is still a draft and that nothing later corrects.
	//
	// It runs on every save, not only on a transition, so an ALREADY-live project's visibility change
	// takes effect immediately — a project that is published is past the moment intent and state were
	// separate facts, and making its owner perform a status change to hide it would be absurd. On a
	// draft the same call is a no-op that re-asserts `unlisted`, which is also the repair path for any
	// row whose two columns have fallen out of step.
	const effectiveStatus = (input.status ?? row.status) as ProjectStatus;
	const effectiveIntent = (input.rules?.visibility ??
		row.publish_visibility ?? row.visibility) as ProjectRules["visibility"];
	const live = liveVisibilityFor(effectiveStatus, effectiveIntent);
	if (live !== row.visibility) batch.update("projects", row.id, { visibility: live }, "rules");

	// Before the stages, deliberately. Two join-table statements own nothing and undo cleanly, where
	// the stage reconciliation provisions channels and can release escrow on a delete — so the part of
	// a save that cannot be taken back runs last, and a refusal there leaves less behind it.
	if (input.attachments) {
		const refusal = await reconcileAttachments(db, batch, row.id, input.attachments);
		if (refusal) return { refusal };
	}
	const shape = {
		format: (input.format ?? row.format) as ProjectFormat,
		structure: (input.structure ?? row.structure_variation) as ProjectStructure,
	};
	const singleRoom = isSingleRoomEngagement(shape);
	// What a Task's one stage costs is its Budget, so the Budget this save leaves is what sets it, and the
	// price the payload's own stage carries is dropped below: the form's copy of it is whatever the stage
	// last held (Decision #783).
	const taskPrice = locks
		? taskStagePriceCents({
			structure: shape.structure,
			onboardedCount: locks.onboardedCount,
			amountCents: input.budget?.amountCents !== undefined
				? input.budget.amountCents
				: row.budget_amount_cents,
			bought: Boolean(row.source_blueprint_id),
		})
		: undefined;
	let plannedStages: BatchId[] | null = null;
	if (input.stages) {
		// A Task holds one stage. A draft still carrying the stages a previous shape left behind sends
		// them all; only the root is reconciled, so a retired stage is never re-created against the
		// one-stage cap — the sanitizer below retires the rest.
		const kept = singleRoom && isTaskProject(shape.format, shape.structure)
			? [...input.stages].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).slice(0, 1)
			: input.stages;
		const stages = taskPrice === undefined
			? kept
			: kept.map((stage) => ({ ...stage, unitPriceCents: undefined }));
		const planned = await reconcileStages(actor, batch, row.id, stages, replace);
		if (!Array.isArray(planned)) return { refusal: planned };
		plannedStages = planned;
	}
	// In the batch, unlike the milestone roll-up after it: this is the figure escrow charges, so it lands
	// with the Budget or neither does.
	if (locks && taskPrice !== undefined) {
		const root = taskRootStage([...locks.priceById.keys()], plannedStages, replace);
		if (root !== null && (typeof root !== "string" || locks.priceById.get(root) !== taskPrice)) {
			batch.update("project_stages", root, { unit_price_cents: taskPrice }, "budget");
		}
	}
	if (input.roles) {
		await reconcileRoles(actor, batch, row.id, input.roles, replace, plannedStages);
	}

	// A Task or Session presents one room, so whatever a previous shape left behind — extra stages,
	// stage-bound rooms — is retired: deleted when it carries no history, archived when it does
	// (`projects.sanitize_single_room_topology`). Last of the structural writes, so it sees the stages
	// this same save just reconciled.
	if (singleRoom) batch.rpc("sanitize_single_room_topology", { p_project_id: row.id }, "stages");

	if (batch.empty && !brief && isStaleSetupWrite(expected, row.updated_at)) {
		return { refusal: staleSetupRefusal(row.updated_at) };
	}
	// The brief first, through its door (#650 (B)): screened, stale-checked against the copy this save
	// was made from, then the batch at the version the brief left. A batch refused after it puts the
	// old brief back, so a refused save still leaves nothing of itself behind.
	let restore: { actorId: string; previous: Record<string, unknown>; updatedAt: string } | null =
		null;
	if (brief) {
		// The screening questions are brief copy too (Decision #779): a freelancer reads every word of them.
		const briefText = [
			typeof brief.description_text === "string" ? brief.description_text : "",
			Array.isArray(brief.screening_questions)
				? screeningQuestionsText(brief.screening_questions as IntakeField[])
				: "",
		].filter((part) => part.length > 0).join("\n");
		const cleared = await clearPublicCopyWrite(actor, "project_brief", {
			title: input.title,
			description: briefText.length > 0 ? briefText : undefined,
		});
		if (!cleared.ok) return { refusal: writeRefusalOf(cleared.refusal) };
		const saved = await saveBrief(cleared.actorId, row.id, brief, expected || null);
		if ("refusal" in saved) return { refusal: saved.refusal };
		batch.rebase(row.id, saved.updatedAt);
		const stored = row as unknown as Record<string, unknown>;
		restore = {
			actorId: cleared.actorId,
			previous: Object.fromEntries(Object.keys(brief).map((k) => [k, stored[k] ?? null])),
			updatedAt: saved.updatedAt,
		};
	}
	const ran = await runWriteBatch(db, batch);
	if ("refusal" in ran) {
		if (restore) {
			const undone = await saveBrief(restore.actorId, row.id, restore.previous, restore.updatedAt);
			if ("refusal" in undone) {
				console.error(
					`[projects:setup] the brief of ${row.id} could not be put back after a refused save`,
				);
			}
		}
		return { refusal: ran.refusal };
	}

	// AFTER the batch has committed: the one write outside the transaction. It is a derived figure
	// every save recomputes, so a failure here leaves a stale total the next save repairs, never a
	// half-applied form.
	//
	// AFTER the stages, and re-read rather than computed from the payload. The project's own budget is
	// the sum of its stage prices, so it can only be right once the stage writes have landed — and a
	// total taken from the request body would be a figure the client chose for a column the feed, the
	// listing and the ladder all read. Root CLAUDE.md §6: derived facts are re-derived server-side.
	const rolled = await rollUpBudget(actor, row.id);
	if (rolled) return { refusal: rolled };

	// By the ROW ID, not by the slug this function was called with. Both resolve the same row today —
	// a slug is immutable, so it cannot have moved under the write — but the primary key is what this
	// function actually holds, and saying so is what stops the two lookups being confused again.
	const setup = await fetchProjectSetupById(actor, row.id);
	if (!setup) return null;
	return { data: setup };
}

/**
 * Persist the project-level budget as the sum of its MILESTONE fees.
 *
 * `projects.projects.budget_amount_cents` is nullable, so nothing here is rescuing a failing CHECK —
 * the reason is agreement. The column is what the feed card, the public listing and the setup ladder
 * read, and on a milestone run the owner never types into it: they price the milestones. Left alone,
 * it keeps whatever the create modal put there and drifts further from the rows on every edit.
 *
 * Scoped to a one-off, and that scope is the load-bearing part. A one-off stage is a one-ticket stage,
 * so its price is the whole fee and the milestones add up to the engagement. A PIPELINE stage's price
 * is a per-TICKET rate over a stage that may run fifty tickets, so summing those rates yields a figure
 * that is the cost of nothing — and this column is public. The same reasoning excludes a session,
 * whose stage price is the rate for one sitting.
 *
 * A run with NOTHING priced is left untouched rather than written to `null`: clearing it would blank a
 * figure the create modal legitimately collected before any milestone existed.
 *
 * The write is skipped when the stored figure already matches, so an ordinary save does not stamp
 * `last_activity_at` on a project whose budget did not move.
 */
async function rollUpBudget(
	actor: ReadActor & { accessToken: string },
	projectRowId: string,
): Promise<WriteRefusal | null> {
	const row = await fetchSetupProject(actor, projectRowId);
	if (!row) return null;
	if (row.format !== "one_off" || row.structure_variation === "single_task") return null;

	// `pricedStages` and not every row: a FLAT engagement keeps whatever stages a previous staged run
	// left behind — deleting them would take their tickets and submissions with them — while its form
	// collects a price for the root one alone. Summing the remainder would put a figure on the public
	// listing that is partly made of prices the owner can no longer see.
	const stages = await fetchSetupStages(actor, projectRowId);
	const structure = (row.structure_variation ?? "standard") as ProjectStructure;
	const total = cumulativeStageCents(pricedStages(structure, stages.map(toStageSetupShell)));
	if (total === null || total === row.budget_amount_cents) return null;

	const db = projectsDb(actor);
	const { error } = await db
		.from("projects")
		.update({ budget_amount_cents: total })
		.eq("id", projectRowId);
	return error ? refusalFrom(error.message, "budget") : null;
}

/**
 * The one field {@link cumulativeStageCents} reads, as the shape it expects.
 *
 * The SSOT helper takes a `StageSetup` because that is what every other caller holds; passing the
 * price alone would be a second summing rule, and this pass exists partly because two rules for one
 * figure is how they come to disagree. The rest of the shape is filled from
 * {@link DEFAULT_STAGE_SETUP} rather than restated, so a field added to the schema lands here without
 * an edit.
 */
function toStageSetupShell(row: SetupStageRow): StageSetup {
	return {
		...DEFAULT_STAGE_SETUP,
		id: row.id,
		name: row.name,
		order: row.sort_order,
		unitPriceCents: row.unit_price_cents,
	};
}

/**
 * Soft-archive a project. Nothing is hard-deleted (root CLAUDE.md §5).
 *
 * `set_project_status` writes the status; `archived_at` is stamped alongside it because
 * `ck_projects_archived_at` requires the two to agree — a status without its timestamp is a row the
 * CHECK refuses, and a reader that consulted only one column would answer "is this archived?"
 * differently depending on which one it looked at.
 */
export async function archiveProjectRow(
	actor: ReadActor & { accessToken: string },
	projectId: string,
	input: ArchiveProject,
): Promise<WriteOutcome<{ slug: string; archivedAt: string }>> {
	const row = await fetchSetupProject(actor, projectId);
	if (!row) return null;
	if (row.archived_at) {
		// Idempotent: archiving twice returns the ORIGINAL instant rather than restamping it, so a
		// double-press cannot rewrite when the decision was taken.
		return { data: { slug: row.slug, archivedAt: row.archived_at } };
	}

	// Tier 1 (T&S P2c; PRD-D21): a contact or payment detail in the reason is refused before anything
	// is written; Tier 2 masks whatever reaches the row another way.
	const leaked = await screenSurface(
		[{ field: "reason", text: input.reason }],
		surfacePorts(actor, "status_change", "project", row.id),
	);
	if (leaked) return { refusal: leaked };

	const db = projectsDb(actor);
	// ONE call, not a status write followed by a timestamp write. `ck_projects_archived_at` is
	// bidirectional — `(status = 'archived') = (archived_at IS NOT NULL)` — so the two halves have to
	// land in the same statement or the first one is refused before the second can run. The RPC does
	// that, and writes the status-history and activity rows every other transition writes, so an
	// archive is as explicable afterwards as a completion is.
	const { error } = await db.rpc("set_project_status", {
		p_project_id: row.id,
		p_to_status: "archived",
		p_reason: input.reason ? clamp(input.reason, 400) : null,
	});
	if (error) return { refusal: refusalFrom(error.message, "status") };

	// Read the stamp BACK rather than minting one here: the database wrote it, and a second clock
	// would report an instant a millisecond away from the one the row actually carries.
	const stamped = await fetchSetupProjectById(actor, row.id);
	return {
		data: { slug: row.slug, archivedAt: stamped?.archived_at ?? new Date().toISOString() },
	};
}
// #endregion

// #region Tickets
/** Resolve a project slug to its row id, together with the facts a ticket write must check. */
async function fetchTicketProject(
	actor: ReadActor & { accessToken: string },
	projectId: string,
): Promise<{ id: string; allowDeadlines: boolean } | null> {
	const { data, error } = await projectsDb(actor)
		.from("projects")
		.select("id, allow_deadline_bonuses")
		.eq("slug", projectId)
		.maybeSingle();
	if (error) throw new Error(`projects.projects read failed: ${error.message}`);
	if (!data) return null;
	const row = data as unknown as { id: string; allow_deadline_bonuses: boolean };
	return { id: row.id, allowDeadlines: row.allow_deadline_bonuses };
}

/** The `required_stages` jsonb shape the column documents: each stage's order and its own due date. */
function requiredStages(
	stages: CommitTicket["stages"],
): Array<{ stage_id: string; order: number; due_at: string | null }> {
	return stages.map((s) => ({
		stage_id: s.stageId,
		order: s.order,
		due_at: s.dueAt ? s.dueAt.slice(0, 10) : null,
	}));
}

/** The `tasks` jsonb shape the column documents. */
function ticketTasks(tasks: CommitTicket["tasks"]): Array<Record<string, unknown>> {
	return tasks.map((task) => ({
		id: task.id,
		text: task.text,
		done: task.done,
		completed_by: task.completedBy.map((party) => party.handle ?? party.name),
	}));
}

/**
 * Resolve the ticket's client-side accountable seat to a real user id.
 *
 * The client can only ever send a HANDLE: the board projects every party through
 * `ProjectPartySchema`, which is `{name, avatar, handle}` and carries no id at all. So the field is a
 * REFERENCE, and it has to be resolved here — writing it through verbatim put a handle into a `uuid`
 * column and made every save of a ticket that has an owner abort with `22P02`.
 *
 * Resolution is also the authorisation. The reference is matched only against people who actually
 * participate in THIS project, so a caller who may write here cannot name an arbitrary third party as
 * accountable for the work — `owner_user_id` is the seat the ticket modal renders and `board-access`
 * gates editing on, and nothing else validates it.
 */
async function resolveTicketOwner(
	actor: ReadActor & { accessToken: string },
	projectRowId: string,
	reference: string | null,
): Promise<{ id: string | null } | WriteRefusal> {
	if (!reference) return { id: null };

	const org = orgDb(actor);
	const base = org.from("users_public").select("user_id, username");
	const { data, error } = UUID_RE.test(reference)
		? await base.eq("user_id", reference).maybeSingle()
		: await base.eq("username", reference).maybeSingle();
	if (error) return refusalFrom(error.message, "ownerId");

	const found = data as { user_id?: string } | null;
	if (!found?.user_id) {
		return {
			status: 422,
			message: "That person is not on this project.",
			errors: { ownerId: "unknown_owner" },
		};
	}

	// Membership, checked against the project rather than assumed from the reference resolving.
	const { data: participant } = await projectsDb(actor)
		.from("project_participants")
		.select("id")
		.eq("project_id", projectRowId)
		.eq("profile_id", found.user_id)
		.maybeSingle();
	// The owner, or a seller-owned service's buyer (Decision #427), who creates its tickets.
	const { data: owned } = await projectsDb(actor)
		.from("projects")
		.select("id")
		.eq("id", projectRowId)
		.or(`owner_user_id.eq.${found.user_id},client_user_id.eq.${found.user_id}`)
		.maybeSingle();
	if (!participant && !owned) {
		return {
			status: 422,
			message: "That person is not on this project.",
			errors: { ownerId: "not_a_member" },
		};
	}
	return { id: found.user_id };
}

/**
 * Check the ticket's stage set against the project, or say why it is refused.
 *
 * **The stage set is VALIDATED, not trusted.** `current_stage_id` and `required_stages` were written
 * from the payload verbatim, so a ticket could be pointed at a stage belonging to somebody else's
 * project: the board read then drops the unresolvable stage and shows a card with no stage, while
 * `fn_hold_ticket_escrow` reads `current_stage_id` directly and would price the escrow against the
 * foreign stage. `move_ticket` has exactly this check and is skipped for a backlog create.
 *
 * **No price is written.** Every stage of a ticket's chain holds escrow at that stage's own price, and
 * a ticket carries no price of its own (Decision #338 ruling P6; Decision #598, Option B), so the
 * composer never writes `tickets.unit_price_cents`: `projects.fn_ticket_stage_price` reads the
 * stage's rate alone. `costCents` stays a client field the server ignores. A claimed ticket's price is
 * held still by the stage price lock (`trg_stage_price_lock`), and a reservation (#430) keeps the
 * amount it was bought at.
 */
async function ticketStagesRefusal(
	actor: ReadActor & { accessToken: string },
	projectRowId: string,
	stages: CommitTicket["stages"],
	currentStageId: string | null,
): Promise<WriteRefusal | null> {
	if (stages.length === 0 && currentStageId === null) return null;

	const { data, error } = await projectsDb(actor)
		.from("project_stages")
		.select("id")
		.eq("project_id", projectRowId)
		.is("archived_at", null);
	if (error) return refusalFrom(error.message, "stages");

	const known = new Set(((data ?? []) as Array<{ id: string }>).map((row) => row.id));

	// The lane the card lands in is checked alongside the run it declares. It is a separate field, it
	// is what `fn_hold_ticket_escrow` actually prices against, and a ticket can carry one without the
	// other — so validating only `stages` would leave the escrow-bearing column unchecked.
	const referenced = [...stages.map((s) => s.stageId), ...(currentStageId ? [currentStageId] : [])];
	if (referenced.some((id) => !known.has(id))) {
		return {
			status: 422,
			message: "That stage is not part of this project.",
			errors: { stages: "stage_not_in_project" },
		};
	}

	return null;
}

/**
 * The `tickets.description` value for an editor body: the NOT NULL column's own empty `{}` when the
 * body has no text, so `fn_enforce_ticket_checkout_desc` still reads it as empty, else `{ html }`.
 */
export function ticketDescriptionJson(html: string): { html: string } | Record<string, never> {
	return flattenRichText(html).trim().length === 0 ? {} : { html };
}

/**
 * Create or update one ticket, and return its id.
 *
 * The id rather than a card: composing a {@link BoardCard} needs the ticket's history, submissions,
 * attachments and money trail, all of which the board read already assembles. Re-reading the board
 * after the write is therefore both simpler and safer than a second assembler that could disagree
 * with the first.
 *
 * Status is NEVER written as a column here. A ticket is INSERTed in `backlog` and then moved with
 * `projects.move_ticket`, and an existing ticket's status change is the same call — because
 * `trg_ticket_escrow_sync` fires on a status write and releases escrow, and `move_ticket` is where
 * the delivery-authority check and the audit row live.
 */
export async function commitTicketRow(
	actor: ReadActor & { accessToken: string },
	input: CommitTicket,
): Promise<WriteOutcome<string>> {
	const project = await fetchTicketProject(actor, input.projectId);
	if (!project) return null;

	// The ticket is due on the latest of its stage dates when any stage carries one; the trigger
	// derives the column the same way, so the two never disagree.
	const dueDate = ticketDueFromStages(input.stages) ?? input.dueDate;

	// `fn_enforce_ticket_due_date` RAISES when a due date is set on a project that has not agreed to
	// deadline bonus terms. Refusing here, with the reason, is the difference between a form the owner
	// can correct and an aborted save they cannot explain.
	if (dueDate && !project.allowDeadlines) {
		return {
			refusal: {
				status: 422,
				message: "Turn on deadline bonuses for this project before setting a ticket due date.",
				errors: { dueDate: "deadline_bonuses_disabled" },
			},
		};
	}

	// The purchasing gate (PRODUCT_SPEC §Creation & Purchasing Gate). `fn_enforce_ticket_checkout_desc`
	// enforces it, but only fires when `description IS NULL OR = '{}'` — and writing `{"html": ""}`, as
	// this did, satisfies neither, so the trigger never saw an empty description and a ticket could be
	// bought with none. Refused here with the reason, and the empty case is written as the column's own
	// empty value, `{}`, so the database's own guard is armed rather than bypassed.
	const html = clamp(input.description, RICH_TEXT_MAX);
	const descriptionText = flattenRichText(html);
	if (input.status !== "backlog" && descriptionText.trim().length === 0) {
		return {
			refusal: {
				status: 422,
				message: "A ticket needs a description before it can be purchased or claimed.",
				errors: { description: "description_required" },
			},
		};
	}

	// Tier 1 (T&S P2c): inside the protected phase a contact or payment detail in what the other side
	// reads is refused before anything is written. Tier 2 masks whatever reaches the row another way.
	const leaked = await screenSurface(
		[
			{ field: "title", text: input.title },
			{ field: "description", text: html, markup: true },
			...input.tasks.map((task) => ({ field: "tasks", text: task.text })),
		],
		surfacePorts(actor, "ticket", "project", project.id),
	);
	if (leaked) return { refusal: leaked };

	const owner = await resolveTicketOwner(actor, project.id, input.ownerId);
	if ("status" in owner) return { refusal: owner };

	const strayStage = await ticketStagesRefusal(actor, project.id, input.stages, input.stageId);
	if (strayStage) return { refusal: strayStage };

	const db = projectsDb(actor);
	const columns: Record<string, unknown> = {
		title: clamp(input.title, 200),
		description: ticketDescriptionJson(html),
		text_description: descriptionText,
		current_stage_id: input.stageId,
		owner_user_id: owner.id,
		priority: input.priority,
		required_stages: requiredStages(input.stages),
		tasks: ticketTasks(input.tasks),
		due_date: dueDate,
	};

	// The row and its move are one transaction (DL S7): a move the database refuses used to leave the
	// row written behind a form that said nothing was saved.
	const editing = UUID_RE.test(input.clientId);
	const batch = new WriteBatch();
	let ticketId: BatchId;
	if (editing) {
		// `fn_ticket_immutability_guard` locks a claimed ticket's content and money terms to both parties
		// (Decision #291), so its refusal is a real one a reviewer can act on rather than a fault.
		batch.update("tickets", input.clientId, columns, "title");
		ticketId = input.clientId;
	} else {
		ticketId = batch.insert(
			"tickets",
			{ ...columns, project_id: project.id, status: "backlog" },
			"title",
			true,
		)!;
	}

	// The ticket's own files (Decision #679): only what changed since the inspector read it, in the same
	// transaction as the row, so a new ticket and its files land together or not at all. The door checks
	// the caller is the client side and can open each file; an empty change is never sent.
	if (input.attachIds.length > 0 || input.detachIds.length > 0) {
		batch.rpc("change_ticket_attachments", {
			p_ticket_id: ticketId,
			p_attach: input.attachIds,
			p_detach: input.detachIds,
		}, "attachments");
	}

	if (input.status !== "backlog" || editing) {
		batch.rpc("move_ticket", {
			p_ticket_id: ticketId,
			p_to_status: input.status,
			p_to_stage_id: input.stageId,
			p_sort_order: null,
		}, "status");
	}
	const ran = await runWriteBatch(db, batch);
	if ("refusal" in ran) return { refusal: ran.refusal };
	const id = refId(ran.refs, ticketId);
	if (!id) return { refusal: refusalFrom("tickets insert returned no id", "title") };
	return { data: id };
}

/**
 * Move one ticket, and return its id.
 *
 * The whole move goes through `projects.move_ticket` — never a column write. That function checks
 * delivery authority (only the client/owner may drop a card into Done, which is what releases
 * escrow), writes the audit row, and applies `sort_order` only for the backlog lane, where
 * `fn_ticket_ordering_guard` permits it.
 */
export async function moveTicketRow(
	actor: ReadActor & { accessToken: string },
	input: MoveTicket,
): Promise<WriteOutcome<string>> {
	if (!UUID_RE.test(input.ticketId)) return null;
	const { error } = await projectsDb(actor).rpc("move_ticket", {
		p_ticket_id: input.ticketId,
		p_to_status: input.status,
		p_to_stage_id: input.stageId,
		p_sort_order: input.sortOrder,
		// The stale-move check (DL S8): refused 409 when the row changed after the board read it.
		p_expected_updated_at: input.expectedUpdatedAt ?? null,
		// The New lane (Decision #421): backlog with no stage takes the ticket out of the one it has.
		p_clear_stage: input.status === "backlog" && input.stageId === null,
	});
	if (error) return { refusal: refusalFrom(error.message, "status", error.details) };
	return { data: input.ticketId };
}
// #endregion

// #region Messages
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY_MS = 86_400_000;

/**
 * A `h:mm AM` clock in UTC.
 *
 * UTC and fixed English names, never `Intl`: the label is produced here and re-produced by the feed
 * on its next refetch, so anything reading a local zone or a locale makes the sent bubble and the
 * fetched one disagree about when it was sent.
 */
function clockLabel(iso: string): string {
	const at = Date.parse(iso);
	if (Number.isNaN(at)) return "";
	const d = new Date(at);
	const hh = d.getUTCHours();
	const h12 = hh % 12 === 0 ? 12 : hh % 12;
	return `${h12}:${String(d.getUTCMinutes()).padStart(2, "0")} ${hh < 12 ? "AM" : "PM"}`;
}

/** `Today` / `Yesterday` / `Mon, Jul 14`, in UTC for the same reason as {@link clockLabel}. */
function dayLabel(iso: string, now: number): string {
	const at = Date.parse(iso);
	if (Number.isNaN(at)) return "";
	const days = Math.floor(now / DAY_MS) - Math.floor(at / DAY_MS);
	if (days <= 0) return "Today";
	if (days === 1) return "Yesterday";
	const d = new Date(at);
	return `${WD[d.getUTCDay()]}, ${MO[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/**
 * The room a project send addresses — `projectSlug` (the route's `prj-…`) and the channel segment it
 * names (`discussion`, a `stg-…`, a room id) — resolved under the caller's own policies, or `null`
 * when either names nothing the caller can see. A miss, never an outage: a query FAILURE throws.
 *
 * The composer posts to whatever the URL addressed, and for a stage that is a `stg-…` slug rather
 * than a room id. Resolving it needs the project's row id, so the route's own project slug is
 * resolved first.
 */
export async function resolveSendRoom(
	actor: ReadActor & { accessToken: string },
	projectSlug: string,
	channelRef: string,
): Promise<string | null> {
	const projectRow = await projectsDb(actor)
		.from("projects")
		.select("id")
		.eq("slug", projectSlug)
		.maybeSingle();
	if (projectRow.error) {
		throw new Error(`projects.projects read failed: ${projectRow.error.message}`);
	}
	if (!projectRow.data) return null;
	const channelId = await resolveChannelRef(
		actor,
		(projectRow.data as unknown as { id: string }).id,
		channelRef,
	);
	if (!channelId) return null;

	const { data: channel, error: channelError } = await commsDb(actor)
		.from("project_channels")
		.select("id, project_id")
		.eq("id", channelId)
		.maybeSingle();
	if (channelError) throw new Error(`comms.project_channels read failed: ${channelError.message}`);
	return channel ? channelId : null;
}

/**
 * Post one message into a resolved project room ({@link resolveSendRoom}) and return the row as the
 * feed renders it. The one send door, `MessagingBackendService.sendMessage`, resolves first and
 * inserts second, so a pre-filter can sit between the two.
 *
 * Attachments are registered in BOTH places the schema keeps them, and the two speak different
 * vocabularies: `comms.message_attachments.message_table` is schema-qualified
 * (`'comms.project_messages'`) while `comms.channel_files.channel_type` is the bare `'project'`.
 * Matching the wrong one returns zero rows and raises nothing, so the file would simply never appear
 * in the channel's Files tab and nothing would say why.
 *
 * ## The message and its files are one write
 *
 * Both registrations are written by `comms.send_message` (00001300) in the message's own transaction,
 * as the caller, so every policy that guarded the separate inserts still applies. A file the
 * database refuses fails the whole send ({@link sendRefusalFrom}): nothing is delivered, and the
 * composer keeps the draft. A voice memo's length and envelope land on its own file's link row in
 * the same write ({@link sendMessageArgs}), which is what a reload rebuilds the player from.
 *
 * ## A reply is checked before it is written, and again by the database
 *
 * `replyToId` must name a message of THIS channel that the caller can read; anything else is the one
 * {@link replyRefusal}, before any row exists. `comms.tg_guard_message_reply` enforces the same rule
 * on the insert itself, so the pre-check is about answering in the composer's terms (a field error,
 * the original's quote on success) rather than about safety — and the trigger's raise maps onto the
 * identical refusal through {@link refusalFrom} if the two ever disagree.
 *
 * ## The echo is the STORED row
 *
 * The returned message is mapped from the `body` / `body_delta` the insert reads back, never from the
 * payload. `trg_mask_message_pii` may have rewritten the body and dropped the formatting during the
 * project's protected phase, and the stored body may be clamped; the sender's own bubble has to show
 * exactly what everybody else will read, or the masking is invisible to the one person it changed.
 */
export async function insertRoomMessage(
	actor: ReadActor & { accessToken: string },
	channelId: string,
	input: SendMessageInput,
	now: number = Date.now(),
): Promise<WriteOutcome<ChatMessage>> {
	const db = commsDb(actor);

	// The original a reply quotes, read under the caller's own policy and scoped to THIS channel — the
	// scope is the rule, not a filter: an id from another room the caller happens to belong to is a
	// refusal, exactly as the trigger would make it. A malformed id is the same refusal rather than a
	// `22P02` from the uuid column. Soft-deleted originals are deliberately NOT excluded; see the
	// trigger's docblock in 00001300 for why replying to one is allowed.
	let original: ReplyOriginalRow | undefined;
	if (input.replyToId !== null) {
		if (!UUID_RE.test(input.replyToId)) return { refusal: replyRefusal() };
		const read = await db
			.from("project_messages")
			.select(REPLY_ORIGINAL_COLUMNS)
			.eq("channel_id", channelId)
			.eq("id", input.replyToId)
			.maybeSingle();
		if (read.error) throw new Error(`comms.project_messages read failed: ${read.error.message}`);
		if (!read.data) return { refusal: replyRefusal() };
		original = read.data as unknown as ReplyOriginalRow;
	}

	const files = sendFilesOf(input);
	if ("refusal" in files) return files;
	const linkRefusal = await prepareLinkShares(actor, files.links);
	if (linkRefusal) return { refusal: linkRefusal };
	const body = clamp(input.text, RICH_TEXT_MAX);
	// The RESOLVED room, never `input.channelId`: the route segment may be a `stg-…` address or the
	// word `discussion`, and either one in a uuid column fails the write.
	const sent = await db.rpc(
		"send_message",
		sendMessageArgs("room", channelId, body, input, files, {
			replyToId: original?.id ?? null,
			projectId: null,
		}),
	);
	if (sent.error) return { refusal: sendRefusalFrom(sent.error) };
	const messageId = typeof sent.data === "string" ? sent.data : null;
	if (!messageId) return { refusal: refusalFrom("send_message returned no id", "text") };

	// The STORED row: the PII mask may have rewritten the body and the clamp may have shortened it.
	const { data, error } = await db
		.from("project_messages")
		.select("id, created_at, body, body_delta")
		.eq("id", messageId)
		.maybeSingle();
	if (error) throw new Error(`comms.project_messages read failed: ${error.message}`);
	const row = (data ?? { id: messageId }) as {
		id: string;
		created_at?: string;
		body?: string;
		body_delta?: unknown;
	};

	const createdAt = row.created_at ?? new Date(now).toISOString();
	const parties = await fetchParties(actor, [actor.userId, original?.sender_user_id]);
	// Read back through the feed's own loader, so the echo and the next page agree on what each file
	// is called, where it opens, and which one is the memo's player.
	const media = files.copies.length + files.links.length > 0
		? (await fetchMessageAttachments(actor, "comms.project_messages", [row.id])).get(row.id)
		: undefined;
	const text = clamp(row.body ?? body, RICH_TEXT_MAX);
	return {
		data: {
			id: row.id,
			type: "user",
			createdAt,
			timeLabel: clockLabel(createdAt),
			dayLabel: dayLabel(createdAt, now),
			sender: senderOf(actor.userId, parties.get(actor.userId)),
			isOwn: true,
			text,
			// Read off the stored column against the text being returned, so a body the PII trigger
			// rewrote (Delta dropped) or the clamp above shortened renders plain, as it will for everyone.
			delta: messageDeltaFor(row.body_delta, text),
			replyTo: original
				? replyFromRow(
					original.id,
					original,
					clampOr(
						senderOf(original.sender_user_id, parties.get(original.sender_user_id)).name,
						NAME_MAX,
						"Unknown",
					),
					actor.userId,
				)
				: null,
			attachments: media?.attachments ?? [],
			audio: media?.audio ?? null,
			system: null,
			reactions: [],
			pinned: false,
			favorited: false,
		},
	};
}

/** The sentence `comms.send_message` raises (PA422) when any file of a send cannot be linked. */
export const NOT_ATTACHED_MESSAGE =
	"A file could not be attached to this message, so nothing was sent.";

/** A send's files, split the way `comms.send_message` takes them, or the refusal that ends the send. */
export type SendFiles = { copies: string[]; links: string[] };

/**
 * The files of a send, or a refusal. A copy whose id is not a uuid could never be linked, and dropping
 * it would post a message that says "see attached" without the file (the defect CAS M15 names), so it
 * refuses the send instead of thinning the list. Link shares are checked by `prepareLinkShares`,
 * which answers in the link share's own terms.
 */
export function sendFilesOf(
	input: Pick<SendMessageInput, "attachmentIds" | "linkedFileIds">,
): SendFiles | { refusal: WriteRefusal } {
	if (!input.attachmentIds.every((id) => UUID_RE.test(id))) return { refusal: notAttached() };
	return { copies: [...input.attachmentIds], links: [...input.linkedFileIds] };
}

/**
 * The arguments of one `comms.send_message` call: the message, its files and its memo. Pure, so the
 * thread and the room send build the same call. A Delta is passed only when it spells the body being
 * stored (the clamp can shorten a send), and the memo names its own upload with the length and
 * envelope the composer measured.
 */
export function sendMessageArgs(
	kind: "room" | "dm",
	targetId: string,
	body: string,
	input: Pick<SendMessageInput, "delta" | "audio">,
	files: SendFiles,
	extra: { replyToId: string | null; projectId: string | null },
): Record<string, unknown> {
	return {
		p_kind: kind,
		p_target_id: targetId,
		p_body: body,
		p_body_delta: input.delta && messageDeltaText(input.delta) === body ? input.delta : null,
		p_reply_to_id: extra.replyToId,
		p_project_id: extra.projectId,
		p_copies: files.copies,
		p_links: files.links,
		p_audio: input.audio
			? {
				attachmentId: input.audio.attachmentId,
				durationMs: input.audio.durationMs,
				peaks: input.audio.peaks,
			}
			: null,
	};
}

/** The refusal for a file the database would not link: the whole send, named on the attachments. */
function notAttached(): WriteRefusal {
	return { status: 422, message: NOT_ATTACHED_MESSAGE, errors: { attachmentIds: "not_attached" } };
}

/**
 * The SQLSTATE `comms.tg_limit_send_rate` refuses a sender with once they already have
 * `message_rate_per_minute` messages in the last 60 seconds (T&S P2d, SEC G6). DETAIL is the instant
 * the oldest of them leaves the window.
 */
export const SEND_RATE_SQLSTATE = "PR429";

/** What a throttled sender reads: the send door's own limiter says the same (`MESSAGE_SEND_RULE`). */
export const SEND_RATE_MESSAGE =
	"You're sending messages too quickly. Wait a moment, then try again.";

/** The part of a PostgREST error a send refusal reads. */
export interface SendFailure {
	message: string;
	code?: string | null;
	details?: string | null;
}

/**
 * The database's send throttle as the send door's own 429: the same words, and `retryAt` from the
 * instant DETAIL names when it parses (omitted when it does not, never invented).
 */
function sendRateRefusal(detail: string | null | undefined): WriteRefusal {
	const at = detail ? Date.parse(detail) : Number.NaN;
	return {
		status: 429,
		message: SEND_RATE_MESSAGE,
		details: Number.isNaN(at) ? undefined : { retryAt: new Date(at).toISOString() },
	};
}

/**
 * Map a `comms.send_message` failure onto the send's refusal: the database's send throttle (PR429)
 * is a 429 with `retryAt`, a refused file (PA422) names the attachments, a malformed memo (`audio: …`,
 * 22023) names the memo, a refused reply names the reply, and anything else is {@link refusalFrom}'s
 * on the text.
 */
export function sendRefusalFrom(error: SendFailure): WriteRefusal {
	if (error.code === SEND_RATE_SQLSTATE) return sendRateRefusal(error.details);
	const message = error.message;
	if (message.includes(NOT_ATTACHED_MESSAGE)) return notAttached();
	const memo = /^audio:\s*(.+)$/.exec(message.trim());
	if (memo) {
		return {
			status: 422,
			message: clampOr(memo[1], 200, "The voice memo is not valid."),
			errors: { audio: "invalid" },
		};
	}
	const field = message.includes(REPLY_REFUSAL_MESSAGE) ? "replyToId" : "text";
	return refusalFrom(message, field);
}
// #endregion

// #region Submissions
const SUBMISSION_FILE_UNKNOWN =
	"One of the attached files no longer exists — remove it and submit again.";

/**
 * The refusal a submission write deserves, keyed on the review door's own sentences
 * (`submit_deliverable` / `send_submission_draft` / `submission_files`); anything else falls through to
 * {@link refusalFrom}.
 */
export function submissionRefusalFrom(message: string): WriteRefusal {
	if (message.includes("That draft can no longer be submitted")) {
		return {
			status: 409,
			message: "That draft can no longer be submitted.",
			errors: { title: "not_draft" },
		};
	}
	if (
		message.includes("Only the ticket's assignee") ||
		message.includes("You do not have access to submit")
	) {
		return {
			status: 403,
			message: clampOr(message, 200, "You cannot submit work on this ticket."),
			errors: { ticketId: "not_permitted" },
		};
	}
	if (message.includes("is not part of this stage")) {
		return {
			status: 422,
			message: "That ticket is not part of this stage.",
			errors: { ticketId: "ticket_not_in_stage" },
		};
	}
	// The draft's own INSERT policy (PM-WP9): a draft is filed on its ticket's current stage, by the
	// ticket's assignee or a member of the stage seat's team, and nobody else. Postgres names the table
	// in the sentence, so it is matched rather than passed through.
	if (message.includes("row-level security") && message.includes("stage_submissions")) {
		return {
			status: 403,
			message: "Only the ticket's assignee, or their team on this stage, can file work on it.",
			errors: { ticketId: "not_permitted" },
		};
	}
	if (message.includes(SUBMISSION_FILE_UNKNOWN) || message.includes("fk_sub_file_item")) {
		return { status: 422, message: SUBMISSION_FILE_UNKNOWN, errors: { fileIds: "file_unknown" } };
	}
	if (message.includes("is not your file to submit")) {
		return {
			status: 422,
			message: clampOr(message, 200, "One of the attached files is not yours to submit."),
			errors: { fileIds: "file_foreign" },
		};
	}
	if (message.includes("is not a type of file this stage accepts")) {
		return {
			status: 422,
			message: clampOr(message, 200, "One of the attached files is not a type this stage accepts."),
			errors: { fileIds: "file_type" },
		};
	}
	return refusalFrom(message, "title");
}

/**
 * A saved draft as ONE planned write (PM-WP9; audit §3.2): the draft row, kept so each file link can
 * name it, then a link per file. `projects.apply_write_batch` runs it in one transaction under the
 * caller's own INSERT policies, so a link that fails leaves no draft behind. The number is the
 * database's (assigned at INSERT), never the batch's. Pure, so its shape is unit-tested.
 */
export function draftWriteBatch(
	input: Pick<CreateSubmission, "stageId" | "ticketId" | "checkedItemIds">,
	userId: string,
	title: string,
	html: string,
	fileIds: readonly string[],
): { batch: WriteBatch; draft: BatchRef } {
	const batch = new WriteBatch();
	const draft = batch.insert(
		"stage_submissions",
		{
			project_stage_id: input.stageId,
			ticket_id: input.ticketId,
			// Pinned to the caller for the same reason the message sender is: the INSERT policy
			// asserts it, and sending anything else is a value the policy exists to reject.
			submitted_by: userId,
			title,
			description: { html },
			checked_item_ids: input.checkedItemIds,
			status: "draft",
		},
		"title",
		true,
	) as BatchRef;
	for (const fileId of fileIds) {
		batch.insert("submission_files", { submission_id: draft, file_id: fileId }, "fileIds");
	}
	return { batch, draft };
}

/**
 * Create one submission unit and return it as the explorer renders it.
 *
 * Anything bound for review goes through the database's review door, which checks the caller is the
 * ticket's assignee (or on the stage's team), validates every file, resolves open revision rounds and
 * moves the ticket into Review in one transaction: `projects.submit_deliverable` for a new submission,
 * `projects.send_submission_draft` for a draft that already exists. Saving a DRAFT is an INSERT under
 * the caller's own policy, because a draft is not yet a delivery claim, and the draft and its file
 * links are ONE write (`projects.apply_write_batch`, PM-WP9): a link that fails takes the draft with
 * it, so no draft exists without the files it was saved with.
 *
 * The unit comes back addressed as the explorer addresses it (Decision #338, ruling P7): the stage's
 * `stg-…` slug, the submitter's handle and the submission's number, which the database assigns at
 * INSERT.
 *
 * `projects.stage_submissions.ticket_id` is `NOT NULL`, so a submission with no ticket is not
 * representable at all. It is refused with a field error rather than being attached to an arbitrary
 * ticket, which would file somebody's work against work they were not doing.
 */
export async function insertSubmission(
	actor: ReadActor & { accessToken: string },
	input: CreateSubmission,
	now: number = Date.now(),
): Promise<WriteOutcome<SubmissionUnit>> {
	if (!input.ticketId || !UUID_RE.test(input.ticketId)) {
		return {
			refusal: {
				status: 422,
				message: "Pick the ticket this submission delivers against.",
				errors: { ticketId: "ticket_required" },
			},
		};
	}
	if (!UUID_RE.test(input.stageId)) return null;

	if (input.fileIds.some((id) => !UUID_RE.test(id))) {
		return { refusal: submissionRefusalFrom(SUBMISSION_FILE_UNKNOWN) };
	}

	const db = projectsDb(actor);
	const html = clamp(input.description, RICH_TEXT_MAX);
	const fileIds = [...new Set(input.fileIds)];
	const title = clampOr(input.title, 200, "Submission");

	// Tier 1 (T&S P2c): what the reviewer will read is refused while the project is protected if it
	// carries a contact or payment detail, draft or delivery alike; Tier 2 masks the rest.
	const leaked = await screenSurface(
		[{ field: "title", text: title }, { field: "description", text: html, markup: true }],
		surfacePorts(actor, "submission", "stage", input.stageId),
	);
	if (leaked) return { refusal: leaked };

	let submissionId: string | null = null;
	let status: string = input.submit ? "pending_review" : "draft";
	let fileCount = fileIds.length;

	if (input.submit) {
		// A named draft is SENT, never re-filed: `submit_deliverable` always inserts, so routing a draft
		// through it would file the same delivery twice.
		const sending = input.submissionId !== null && UUID_RE.test(input.submissionId);
		const { data, error } = sending
			? await db.rpc("send_submission_draft", {
				p_submission_id: input.submissionId,
				p_checked_item_ids: input.checkedItemIds,
				p_file_ids: fileIds,
			})
			: await db.rpc("submit_deliverable", {
				p_ticket_id: input.ticketId,
				p_stage_id: input.stageId,
				p_title: title,
				p_description: { html },
				p_checked_item_ids: input.checkedItemIds,
				p_file_ids: fileIds,
			});
		if (error) return { refusal: submissionRefusalFrom(error.message) };
		const payload = data as { id?: string; status?: string; files?: unknown[] } | null;
		submissionId = payload?.id ?? null;
		status = payload?.status ?? "pending_review";
		fileCount = Array.isArray(payload?.files) ? payload.files.length : fileCount;
	} else {
		const { batch, draft } = draftWriteBatch(input, actor.userId, title, html, fileIds);
		const { data, error } = await db.rpc("apply_write_batch", { p_ops: batch.ops });
		if (error) {
			return {
				refusal: (error as { code?: string }).code === "PW403"
					? notWritten("title")
					: submissionRefusalFrom(error.message),
			};
		}
		const refs = (data as { refs?: Record<string, unknown> } | null)?.refs ?? {};
		submissionId = refId(refs, draft);
	}

	if (!submissionId) {
		return { refusal: refusalFrom("stage_submissions insert returned no id", "title") };
	}

	const [stage, parties, number] = await Promise.all([
		fetchStageAddress(actor, input.stageId),
		fetchParties(actor, [actor.userId]),
		fetchSubmissionNumber(actor, submissionId),
	]);
	const createdAt = new Date(now).toISOString();
	const submitter = senderOf(actor.userId, parties.get(actor.userId));
	// The unit's address, as the explorer builds it: `stg-…` · handle · number. The UNCOLLAPSED chain
	// is returned: whether the submitter level collapses depends on staffing counts this write does not
	// read, and the explorer's own next read resolves the authoritative path either way.
	const segments = [
		submitter.handle ?? actor.userId,
		number === null ? submissionId : submissionNumberSegment(number),
	];

	return {
		data: {
			id: submissionId,
			path: input.channelId ? segments : [stage?.slug ?? input.stageId, ...segments],
			name: title,
			kind: "custom",
			status: toSubmissionStatus(status),
			submitter,
			stageId: input.stageId,
			stageName: stage?.name ?? null,
			ticketId: input.ticketId,
			// The ticket's title needs its own read, and the explorer resolves it on the next page. A
			// label invented here could disagree with the one the tree draws a moment later.
			ticketTitle: null,
			createdAt,
			dateLabel: dayLabel(createdAt, now),
			fileCount,
			noteCount: 0,
			paidRevision: false,
		},
	};
}

/** The stage's display name and `stg-…` slug, or `null` when the row is withheld. */
async function fetchStageAddress(
	actor: ReadActor & { accessToken: string },
	stageId: string,
): Promise<{ name: string | null; slug: string } | null> {
	const { data, error } = await projectsDb(actor)
		.from("project_stages")
		.select("name, slug")
		.eq("id", stageId)
		.maybeSingle();
	if (error || !data) return null;
	const row = data as { name?: string; slug?: string };
	if (!row.slug) return null;
	return { name: clamp(row.name, NAME_MAX) || null, slug: row.slug };
}

/** The number the database gave a submission at INSERT (its address segment), or `null` unread. */
async function fetchSubmissionNumber(
	actor: ReadActor & { accessToken: string },
	submissionId: string,
): Promise<number | null> {
	const { data, error } = await projectsDb(actor)
		.from("stage_submissions")
		.select("number")
		.eq("id", submissionId)
		.maybeSingle();
	if (error || !data) return null;
	const number = (data as { number?: number | null }).number;
	return typeof number === "number" ? number : null;
}
// #endregion
