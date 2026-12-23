import { z } from "zod";
import { ACCEPT_TOKEN_MAX, MAX_ACCEPT_TOKENS } from "../files/accept.ts";
import { ProjectFormat } from "./summary.ts";
import { MessageSenderSchema } from "./messages.ts";
import { FileItemSchema, FileKind, FileScope, FileSortDir, FileSortKey } from "./files.ts";

/**
 * projects.submissions — the Zod SSOT for the Submissions explorer read (channel scope
 * `/projects/[projectId]/[channelId]/submissions/…` and project scope
 * `/projects/[projectId]/submissions/…`). Where {@link FileListPageSchema} projects a flat channel
 * attachment corpus, this projects the DELIVERABLE hierarchy a client reviews: a navigation TREE
 * (stages → submitters → submission units → directories), the files at the currently-navigated tree
 * node, and — when the node resolves to a submission unit — the review projection the client's review
 * workspace modal renders (stage + ticket details, notes/annotations, guidelines).
 *
 * Like {@link ProjectDetailSchema} / {@link FileListPageSchema} this is a READ projection, not a table
 * row — the fat {@link ProjectBackendService} DERIVES it deterministically from the resolved
 * `ProjectDetail` while `PROJECTS_BACKEND_LIVE` is off (thin-frontend pattern, root CLAUDE.md §10); the
 * live path (RLS-scoped `submissions.*` / `files.*` reads) slots in behind the same gate with no shape
 * churn. Individual file rows reuse the {@link FileItemSchema} shape so the grid/list/preview surfaces
 * are shared verbatim with the File Explorer. Only enum/array/string/number/boolean primitives (plus a
 * single `z.lazy` self-reference for the recursive tree) are used so the schema stays stable across
 * Zod majors (matching the sibling projects schemas).
 */

// #region Enums
/**
 * A submission unit's review lifecycle state — drives the icon-only status glyph on its tree node and
 * the review modal's header. `draft` = not yet sent; `pending_review` = awaiting the client;
 * `revision_requested` = the client returned it for changes; `accepted` = approved (escrow release).
 */
export const SubmissionStatus = z.enum([
	"draft",
	"pending_review",
	"revision_requested",
	"accepted",
]);
export type SubmissionStatus = z.infer<typeof SubmissionStatus>;

/**
 * How a submission unit is named — a freelancer-chosen `custom` label, a `ticket` it fulfils, or a
 * `timestamp` fallback when neither was given (Part 3 tree-hierarchy rule).
 */
export const SubmissionUnitKind = z.enum(["custom", "ticket", "timestamp"]);
export type SubmissionUnitKind = z.infer<typeof SubmissionUnitKind>;

/**
 * Which level of the deliverable hierarchy a tree node represents.
 * - `stage` — a project stage (project-scope root nodes; a clickable Stage system node).
 * - `submitter` — a freelancer who submitted (carries their avatar, Part 3 profile-picture rule).
 * - `unit` — one submission unit (custom name / ticket / timestamp) — the reviewable node.
 * - `dir` — a nested directory path within a submission unit.
 */
export const SubmissionNodeKind = z.enum(["stage", "submitter", "unit", "dir"]);
export type SubmissionNodeKind = z.infer<typeof SubmissionNodeKind>;
// #endregion

// #region The ghosting auto-approve (PM-GH1; Decision #337 ruling P3 D-9 (a), #599)
/**
 * `security.platform_params.submission_auto_approve_days` as seeded (00005001), and the SQL dial's own
 * fallback (`projects.fn_submission_auto_approve_days`): a submission the client neither approves nor
 * disputes is approved automatically this many days after it was SENT. The contract test pins all three.
 */
export const SUBMISSION_AUTO_APPROVE_DAYS = 14;

/**
 * `security.platform_params.submission_reminder_days` as seeded, and `fn_submission_reminder_days`'
 * fallback: the days after sending on which whoever can approve the submission is reminded.
 */
export const SUBMISSION_REMINDER_DAYS: readonly number[] = [7, 13];

const DAY_MS = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * When a submission sent at `sentAt` (a row sent before `sent_at` existed passes its `created_at`) is
 * approved automatically: `days` later, as an ISO instant. The SAME rule as the sweep's
 * `COALESCE(sent_at, created_at) + days` and the serializer's `autoApproveAt`. The server calls it to
 * fill the DTO; an island never does. `null` for an unparseable instant.
 */
export function submissionAutoApproveAt(
	sentAt: string,
	days: number = SUBMISSION_AUTO_APPROVE_DAYS,
): string | null {
	const ms = Date.parse(sentAt);
	if (Number.isNaN(ms)) return null;
	return new Date(ms + Math.max(1, Math.trunc(days)) * DAY_MS).toISOString();
}

/**
 * "Dec 12, 2026" — an auto-approve date in UTC, the one clock the server render and the island's
 * refetch share, so both write the same label for the same row. `null` for an unparseable instant.
 */
export function formatAutoApproveDate(iso: string): string | null {
	const ms = Date.parse(iso);
	if (Number.isNaN(ms)) return null;
	const d = new Date(ms);
	return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

/**
 * The words a surface writes for a unit's auto-approve, from the server's label: "Approves
 * automatically on Dec 12, 2026" while it awaits review, "Approved automatically on …" once the
 * platform accepted it, else `null`.
 */
export function autoApproveText(
	unit: {
		status?: SubmissionStatus | null;
		autoApproveLabel?: string | null;
		autoApproved?: boolean;
	},
): string | null {
	if (!unit.autoApproveLabel) return null;
	if (unit.status === "pending_review") return `Approves automatically on ${unit.autoApproveLabel}`;
	if (unit.status === "accepted" && unit.autoApproved) {
		return `Approved automatically on ${unit.autoApproveLabel}`;
	}
	return null;
}
// #endregion

// #region Tree node (recursive)
/**
 * One node of the submissions navigation tree. `segment` is the node's URL-safe id, unique among its
 * siblings — a node's full path is the chain of ancestor `segment`s (the catch-all route + breadcrumbs
 * address a node by that path). Container nodes carry `children`; the workspace shows the files under
 * whichever node is selected. Submitters carry `avatar`/`handle`; units carry `status`.
 */
export interface SubmissionTreeNode {
	segment: string;
	kind: SubmissionNodeKind;
	label: string;
	/** A muted secondary line (e.g. a unit's stage, a submitter's role). */
	sublabel?: string | null;
	/** Submitter avatar (Unsplash face crop, §C.4) — rendered on `submitter` nodes; null → initials. */
	avatar?: string | null;
	/** Submitter `@handle` → the canonical `/@handle` profile link; null → no link. */
	handle?: string | null;
	/** A submission unit's review status (icon-only glyph on the node); null on containers. */
	status?: SubmissionStatus | null;
	/**
	 * A unit's auto-approve date as the server formatted it ({@link formatAutoApproveDate}): when it is
	 * approved automatically while it awaits review, or when it was, once the platform accepted it.
	 * Absent or null otherwise (Decision #599).
	 */
	autoApproveLabel?: string | null;
	/** The platform accepted this unit (the ghosting auto-approve), not a reviewer. */
	autoApproved?: boolean;
	/** Total files under this node (a muted count, not an in-row status). */
	fileCount: number;
	children: SubmissionTreeNode[];
}

/** Recursive Zod schema for {@link SubmissionTreeNode} (single `z.lazy` self-reference). */
export const SubmissionTreeNodeSchema: z.ZodType<SubmissionTreeNode> = z.lazy(() =>
	z.object({
		segment: z.string().min(1).max(120),
		kind: SubmissionNodeKind,
		label: z.string().min(1).max(200),
		sublabel: z.string().max(200).nullable().optional(),
		avatar: z.string().max(600).nullable().optional(),
		handle: z.string().max(40).nullable().optional(),
		status: SubmissionStatus.nullable().optional(),
		autoApproveLabel: z.string().max(28).nullable().optional(),
		autoApproved: z.boolean().optional(),
		fileCount: z.number().int().min(0),
		children: z.array(SubmissionTreeNodeSchema),
	})
);
// #endregion

// #region Breadcrumb crumb
/** One breadcrumb in the trail to the current tree node — its label + the full path that selects it. */
export const SubmissionCrumbSchema = z.object({
	label: z.string().min(1).max(200),
	kind: SubmissionNodeKind,
	/** The path (segment chain) this crumb navigates to; `[]` is the scope root ("All submissions"). */
	path: z.array(z.string().max(120)),
});
export type SubmissionCrumb = z.infer<typeof SubmissionCrumbSchema>;
// #endregion

// #region Addresses (Decision #338, ruling P7; audit D14)
/**
 * A uuid in a submissions address. Uuids do not route (Decision #88): the tree is addressed by the
 * stage's `stg-…` slug, the submitter's `@handle` and the submission's per-stage number, so a uuid
 * segment names nothing and the address is a 404, before any read.
 */
export function isUuidSegment(segment: string): boolean {
	return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment);
}

/**
 * One segment of a submissions address: `stg-…` (a stage), a handle (a submitter) or a number (a
 * submission), and on the stub path a directory inside a unit. Never empty, never a uuid.
 */
export const SubmissionSegmentSchema = z.string().min(1).max(120).refine(
	(segment) => !isUuidSegment(segment),
	{ message: "A uuid does not address a submission (Decision #88)." },
);

/** A submission unit's segment: its per-stage number (`projects.stage_submissions.number`). */
export function submissionNumberSegment(number: number): string {
	return String(number);
}

/**
 * Walk `path` from `roots`, matching each segment among the current level's children. The whole
 * chain, or `null` when any segment names nothing there: an unknown trailing segment is a 404, never a
 * shorter path (audit §3.1). The one resolver both reads use, so the stub and the live path agree.
 */
export function resolveSubmissionPath<T extends { segment: string; children: readonly T[] }>(
	roots: readonly T[],
	path: readonly string[],
): T[] | null {
	const chain: T[] = [];
	let level: readonly T[] = roots;
	for (const segment of path) {
		if (isUuidSegment(segment)) return null;
		const found = level.find((node) => node.segment === segment);
		if (!found) return null;
		chain.push(found);
		level = found.children;
	}
	return chain;
}

/**
 * Whether the explorer shows a submission to this viewer: a draft only to the person who filed it,
 * anything sent to whoever may read the engagement (Decision #338, ruling P5 (d)). The read-side twin
 * of the "View submissions" policy, applied by both reads so a reviewer's tree never holds a draft.
 * The policy also lets the submitter's team read the draft; the explorer isolates a freelancer to
 * their own work, so the team arm adds nothing here.
 */
export function submissionVisibleTo(
	row: { status: SubmissionStatus; submittedBy: string },
	viewerId: string,
): boolean {
	return row.status !== "draft" || row.submittedBy === viewerId;
}
// #endregion

// #region Submission unit + review
/** The submission unit resolved from the current path — enables the client's Review Submission flow. */
export const SubmissionUnitSchema = z.object({
	/**
	 * The submission's own row id: what the review, paid-revision and send doors take in their bodies
	 * (#88 governs page URLs, not API bodies). Never a URL segment: the unit's address is {@link path},
	 * which ends in its number.
	 */
	id: z.string().min(1).max(80),
	/** The unit node's path (segment chain from the scope root): `stg-…`, the handle, the number. */
	path: z.array(z.string().max(120)),
	name: z.string().min(1).max(200),
	kind: SubmissionUnitKind,
	status: SubmissionStatus,
	submitter: MessageSenderSchema,
	stageId: z.string().max(80).nullable(),
	stageName: z.string().max(120).nullable(),
	/** The ticket this unit fulfils (when `kind === "ticket"`); null otherwise. */
	ticketId: z.string().max(80).nullable(),
	ticketTitle: z.string().max(200).nullable(),
	/** Pre-formatted submitted-at labels (SSR == client, no locale drift). */
	createdAt: z.string(),
	dateLabel: z.string().max(28),
	fileCount: z.number().int().min(0),
	noteCount: z.number().int().min(0),
	/**
	 * The unit's open revision round is a PAID one whose escrow is held (Decision #167) — the freelancer
	 * is told "Paid revision, funded, you can start."
	 */
	paidRevision: z.boolean().default(false),
	/**
	 * The ghosting auto-approve (Decision #599), computed by the server: while the unit awaits review,
	 * when it is approved automatically (sent + {@link SUBMISSION_AUTO_APPROVE_DAYS}); once the platform
	 * accepted it, when it did. An ISO instant; absent or null otherwise. An island never computes it.
	 */
	autoApproveAt: z.string().max(40).nullable().optional(),
	/** {@link autoApproveAt} formatted by {@link formatAutoApproveDate} (SSR == client). */
	autoApproveLabel: z.string().max(28).nullable().optional(),
	/** The platform accepted this unit, with no reviewer (a ticket_history `auto_approved` row). */
	autoApproved: z.boolean().optional(),
});
export type SubmissionUnit = z.infer<typeof SubmissionUnitSchema>;

/**
 * A stage's revision allotment as the review modal states it (Decision #167): free rounds used of the
 * rounds the stage carries, and what one more costs once they are gone.
 */
export const SubmissionRevisionsSchema = z.object({
	/** Free rounds consumed on the stage (`project_stages.revisions_used`). */
	used: z.number().int().min(0),
	/** Free rounds the stage carries; `null` = unlimited. */
	allowed: z.number().int().min(0).nullable(),
	/** One extra round in minor units; `null` = not for sale, `0` = extra rounds are free. */
	priceMinor: z.number().int().min(0).nullable(),
	currency: z.string().length(3),
	/** `priceMinor` formatted for display ("$120"); `null` when not for sale. */
	priceLabel: z.string().max(40).nullable(),
});
export type SubmissionRevisions = z.infer<typeof SubmissionRevisionsSchema>;

/** Whether the next round is free — the rule `projects.review_submission` applies under its row lock. */
export function revisionIsFree(
	revisions: Pick<SubmissionRevisions, "used" | "allowed" | "priceMinor">,
): boolean {
	return revisions.allowed === null || revisions.used < revisions.allowed ||
		revisions.priceMinor === 0;
}

/** One review note / annotation on a submission (the modal's Notes tab + per-file annotations). */
export const SubmissionNoteSchema = z.object({
	id: z.string().min(1).max(80),
	author: MessageSenderSchema,
	text: z.string().max(4000),
	/** The file this note annotates, or null for a unit-level note. */
	fileId: z.string().max(120).nullable(),
	createdAt: z.string(),
	dateLabel: z.string().max(28),
});
export type SubmissionNote = z.infer<typeof SubmissionNoteSchema>;

/**
 * The deep review projection for the active submission unit — the content the review workspace modal's
 * left context sidebar renders (stage details, ticket details, existing notes). Present only when the
 * current path resolves to a submission unit; null otherwise.
 */
export const SubmissionReviewSchema = z.object({
	unit: SubmissionUnitSchema,
	/** The stage this submission belongs to (Stage Details tab). */
	stageName: z.string().max(120).nullable(),
	stageStatus: z.string().max(40).nullable(),
	stageSummary: z.string().max(1200),
	/** The ticket this submission fulfils (Ticket Details tab), when applicable. */
	ticketTitle: z.string().max(200).nullable(),
	ticketSummary: z.string().max(1200).nullable(),
	/** Existing review notes (Notes tab + the badge counter). */
	notes: z.array(SubmissionNoteSchema),
	/** The stage's revision allotment; `null` when it cannot be read. */
	revisions: SubmissionRevisionsSchema.nullable().default(null),
});
export type SubmissionReview = z.infer<typeof SubmissionReviewSchema>;

/**
 * A ticket the viewer can fulfil with a new submission (the Create Submission modal's dropdown): their
 * own open ticket in the stage, or a `revision` one the client sent back for changes.
 */
export const SubmissionTicketOptionSchema = z.object({
	id: z.string().min(1).max(80),
	title: z.string().min(1).max(200),
	kind: z.enum(["ticket", "revision"]),
	/**
	 * The stage the ticket sits on now (`projects.tickets.current_stage_id`): a submission files on that
	 * stage only. Absent on an older read; a One-Off's composer reads it to find the master ticket on
	 * the stage it is open on (Decision #751 flag (c)).
	 */
	stageId: z.string().max(80).optional(),
});
export type SubmissionTicketOption = z.infer<typeof SubmissionTicketOptionSchema>;
// #endregion

// #region Request params
/** The submissions query. `path` selects a tree node (segment chain); `[]`/absent = the scope root. */
export const SubmissionListParamsSchema = z.object({
	projectId: z.string().min(1).max(120),
	/** Channel scope narrows to one channel; unset/null = project scope (Stages as tree roots). */
	channelId: z.string().min(1).max(120).nullable().optional(),
	/**
	 * The current tree node path (segment chain): `stg-…` · handle · number in project scope, handle ·
	 * number in a stage room (Decision #338, ruling P7). A uuid segment fails the parse (#88), and the
	 * read answers `null` (a 404) for a segment that names nothing.
	 */
	path: z.array(SubmissionSegmentSchema).max(12).optional(),
	sort: FileSortKey.optional(),
	dir: FileSortDir.optional(),
	/** Restrict to these attachment kinds (the Attachment-Types filter); empty/absent = all. */
	kinds: z.array(FileKind).max(8).optional(),
	/** Free-text filename match. */
	query: z.string().max(120).optional(),
	/**
	 * Viewer perspective override for the deliverable isolation rule (Freelancer View & Submission
	 * Isolation). A freelancer must ONLY ever see their own submissions — never another submitter's — so
	 * when this is `true` the tree + files are pruned to the acting freelancer's own subtree and
	 * `viewerIsClient` is forced off. `false` forces the full client/reviewer view (all submitters).
	 * When absent the backend derives it from the resolved viewer role (a freelancer auto-isolates). It
	 * is re-derived server-side and never grants access — RLS remains the real gate (root CLAUDE.md §6).
	 */
	asFreelancer: z.boolean().optional(),
	/** Opaque paging cursor (the id of the last item of the previous page). */
	cursor: z.string().max(120).nullable().optional(),
	limit: z.number().int().min(1).max(200).optional(),
});
export type SubmissionListParams = z.infer<typeof SubmissionListParamsSchema>;
// #endregion

// #region Page envelope
/** A page of the submissions explorer: the nav tree, the current path's files + trail, and review data. */
export const SubmissionListPageSchema = z.object({
	scope: FileScope,
	projectId: z.string().min(1).max(120),
	/** The engagement's title — the Create/Pre-submit submission modals surface it. */
	projectTitle: z.string().min(1).max(160),
	/**
	 * The engagement's delivery format — drives the Create Submission modal's ticket handling: a
	 * pipeline/session engagement fulfils tickets (a ticket dropdown), a one-off has no tickets.
	 */
	format: ProjectFormat,
	channelId: z.string().max(120).nullable(),
	/**
	 * The stage this scope is anchored to — non-null in CHANNEL scope on a stage channel; in project
	 * scope, the stage the current path is inside (its first segment, a `stg-…` slug), else null; and
	 * null on a non-stage channel, which has no deliverables to anchor.
	 *
	 * It exists because a channel id and a stage id are different identifiers for related things: the
	 * URL carries `stage-2`, `projects.stage_submissions.stage_id` wants the stage's own uuid, and only
	 * the server holds the mapping. Deriving it on the client from a unit already in the tree works
	 * everywhere except the one case that matters — the FIRST submission, where the tree is empty.
	 */
	stageId: z.string().max(80).nullable().default(null),
	/**
	 * The file types the anchored stage accepts, as stored (`../files/accept.ts`): what a delivery is
	 * told before it is sent, and what the review door judges it by. Empty accepts any, and is also what
	 * a page with no stage carries.
	 */
	acceptedKinds: z.array(z.string().max(ACCEPT_TOKEN_MAX)).max(MAX_ACCEPT_TOKENS).default([]),
	/** The full navigation tree for the scope (root nodes; the client navigates it in-memory). */
	tree: z.array(SubmissionTreeNodeSchema),
	/** The resolved current path (may be `[]` for the scope root). */
	path: z.array(z.string().max(120)),
	/** The breadcrumb trail to the current path (root-to-leaf; the root crumb has `path: []`). */
	breadcrumbs: z.array(SubmissionCrumbSchema),
	/** The files under the current path (subtree), already sorted + filtered + cursor-paged. */
	items: z.array(FileItemSchema),
	/** The submission unit the current path resolves to (enables the Review flow); null otherwise. */
	activeUnit: SubmissionUnitSchema.nullable(),
	/** The active unit's review projection (the modal's context sidebar); null when no active unit. */
	review: SubmissionReviewSchema.nullable(),
	hasMore: z.boolean(),
	nextCursor: z.string().max(120).nullable(),
	/** Total files matched under the current path across all pages (drives the "N files" caption). */
	total: z.number().int().min(0),
	/** The acting viewer's sender id — gates the modal's inline rename (own files only). */
	viewerId: z.string().max(80),
	/** Whether the acting viewer is the client/reviewer — gates the Review Submission action. */
	viewerIsClient: z.boolean(),
	/** Whether the single-freelancer override collapsed the submitter level (Part 3). */
	singleFreelancer: z.boolean(),
	/** The viewer's open tickets in the anchored stage(s), revision rounds marked — never invented. */
	tickets: z.array(SubmissionTicketOptionSchema).max(200).default([]),
});
export type SubmissionListPage = z.infer<typeof SubmissionListPageSchema>;
// #endregion

// #region Create payload
/**
 * Create a submission unit against a stage.
 *
 * `submit` is the whole difference between a private working copy and the start of somebody else's
 * clock: a draft stays editable and invisible to the client, while `pending_review` is a delivery
 * claim that puts the engagement in front of a reviewer. Two states rather than an implicit one,
 * because a freelancer must be able to assemble a submission over several sittings without every save
 * reading as "I am finished".
 *
 * `fileIds` are `files.items` ids, uploaded through the files handshake before this call — bytes never
 * transit an application route. `checkedItemIds` are the ticket task lines this delivery satisfies:
 * completion is claimed HERE, where the work that satisfies it is attached and reviewable, and never
 * from the ticket surface (see {@link TicketTaskSchema}).
 */
export const CreateSubmissionSchema = z.object({
	projectId: z.string().min(1).max(120),
	/**
	 * The draft this call is SENDING, when one already exists.
	 *
	 * Null on a create. Set with `submit: true` it makes the call a status transition rather than a
	 * second insert — without it, creating a draft and then sending it filed the same delivery twice,
	 * because stage + ticket + title is not an identity the endpoint can safely reconcile against
	 * (a freelancer may legitimately submit twice against one ticket, and a revision is exactly that).
	 */
	submissionId: z.string().max(80).nullable().default(null),
	channelId: z.string().max(120).nullable().default(null),
	stageId: z.string().min(1).max(80),
	ticketId: z.string().max(80).nullable().default(null),
	title: z.string().min(1).max(200),
	description: z.string().max(8000).default(""),
	checkedItemIds: z.array(z.string().min(1).max(80)).max(200).default([]),
	/** `files.items` ids — uploaded through the files handshake before this call. */
	fileIds: z.array(z.string().min(1).max(120)).max(100).default([]),
	/** Draft vs submit-for-review. A draft is editable; `pending_review` starts the client's clock. */
	submit: z.boolean().default(false),
});
export type CreateSubmission = z.infer<typeof CreateSubmissionSchema>;
// #endregion
