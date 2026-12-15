import {
	type BoardCard,
	type BoardListParams,
	type BoardPage,
	type BoardStageRef,
	type BoardView,
	type BoardWorkloadReport,
	buildBoardColumns,
	engagementArchetype,
	type FileItem,
	formatTicketMoney,
	HELD_TICKET_STATUSES,
	isTaskProject,
	isWorkStatus,
	type PinCandidate,
	type ProjectDetail,
	type ProjectParty,
	type StageAssignmentMode,
	type StageChannel,
	stageCostCents,
	stageDisplayFromTickets,
	type SubmissionTreeNode,
	type TicketHistoryEntry,
	type TicketHistoryKind,
	type TicketIntensity,
	type TicketPaymentEntry,
	type TicketPriority,
	type TicketStageRef,
	type TicketStatus,
	type TicketSubmissionFiles,
	type TicketTask,
	ticketTotalCents,
	workloadIntensity,
} from "@projective/types/projects";
import { messageAttachmentFacets } from "@projective/types/files";
import {
	buyerTotalFor,
	clientFeeFor,
	formatPercentBp,
	publishedFeeTerms,
	stageFeeBp,
	stageFeeFor,
} from "@projective/types/finance";
import type { ContextType } from "@projective/types/auth";
import { findProjectDetail, fixtureStageSettlement } from "./detail-fixtures.ts";
import { allProjects } from "./fixtures.ts";
import { mockCover } from "../../mocks/assets.ts";
import { SLUG_ALPHABET, SLUG_BODY_LENGTH, SLUG_PREFIXES } from "@projective/types/slugs";
import {
	expandChannelRef,
	findStageChannel,
	providerVisibleCards,
	ticketPaidHere,
	type TicketPaymentScope,
	ticketStartCents,
} from "@projective/types/projects";
import type { FundingStatus } from "@projective/types/finance";
import type { CreateCategory } from "@projective/types/org";
import {
	deriveFundingState,
	fundingAskOf,
	type FundingReader,
	holdMinorFor,
	rollupFundingState,
} from "../finance/funding-state.ts";
import { CLIENT_STAGE_TERMS, type StageTerms } from "./stage-terms.ts";

/**
 * The stub path's `deriveFundingState`, read off the card's own facts: the corpus has no
 * `payment_status`, so held escrow stands for `escrow_funded` and a completed ticket for `released`.
 * The amount starts from the current stage's cost — or, in the New lane, the first stage's, as the live
 * read quotes it — and is stated to `side` as the live read states it: the whole hold to the client who
 * pays it, the price to the seller ({@link holdMinorFor}).
 */
export function fixtureFunding(
	card: Pick<
		BoardCard,
		"status" | "escrowHeld" | "hasDescription" | "budgetCents" | "stageId" | "stages" | "paymentScope" | "paidStageIds"
	>,
	side: FundingReader["side"],
): FundingStatus {
	return deriveFundingState({
		status: card.status,
		paymentStatus: card.status === "completed" ? "released" : card.escrowHeld ? "escrow_funded" : "unpaid",
		hasDescription: card.hasDescription,
		amountMinor: holdMinorFor(
			ticketStartCents(card.stages, card.stageId) ?? card.budgetCents,
			"USD",
			{ side },
		),
		currency: "USD",
		// The corpus carries purchases made ahead of a claim — a prepaid escrow on the live path (#197).
		paidAhead: ticketPaidHere(card),
	});
}

/**
 * projects board fixtures — the fat {@link ProjectBackendService}'s in-memory answer for the Kanban
 * board read (`/projects/[projectId]/board`) and the stage-level Tasks board
 * (`/projects/[projectId]/[channelId]/tasks`) while `PROJECTS_BACKEND_LIVE` is off (thin-frontend
 * pattern, root CLAUDE.md §10). Like the sibling reads it DERIVES a deterministic ticket corpus from the
 * resolved {@link ProjectDetail}'s stages (unsigned slug/stage hashes, a fixed reference clock, no RNG)
 * so the board always agrees with the sidebar/card that opened it. Columns map 1:1 to `ticket_status`
 * (New=backlog · Ready=todo · In Progress=in_progress[+claimed] · Review=in_review · Completed=completed).
 * The live path (RLS-scoped `projects.tickets` / `project_stages`, `move_ticket` / `reorder_stages` RPCs)
 * replaces this builder behind the same gate with zero shape churn (the projection is already
 * {@link BoardPageSchema}).
 */

// #region Reference clock + deterministic helpers
/** Fixed reference "now" (no `Date.now()`), matching the sibling fixtures. */
const NOW = Date.parse("2026-07-17T16:20:00Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/**
 * The fixture corpus's reference instant, exported for the reads that project THIS corpus onto a
 * clock — the timeline's "today" rule must sit where these cards' due dates were placed relative
 * to, or every fixture ticket reads as years overdue the day the corpus is opened.
 */
export const BOARD_FIXTURE_NOW = NOW;

/** A tiny stable hash → non-negative int (no RNG; SSR/resume stable — keep every index UNSIGNED). */
function hash(s: string): number {
	let h = 0;
	for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
	return h;
}

/**
 * An avalanche over {@link hash}, so nearby seeds do not produce nearby outputs. `hash` multiplies by
 * 31, and 31 ≡ 1 (mod 3), so ids differing by a trailing digit walk a small modulus in lockstep —
 * the fixture defect Decision #88 records; mixing before taking a modulus is what breaks the stride.
 */
function mix32(h: number): number {
	h = Math.imul(h ^ (h >>> 16), 0x21f0aaad) >>> 0;
	h = Math.imul(h ^ (h >>> 15), 0x735a2d97) >>> 0;
	return (h ^ (h >>> 15)) >>> 0;
}

/**
 * A deterministic, WELL-FORMED `tkt-…` address for a fixture ticket — the ticket twin of the
 * detail fixtures' `fixtureStageSlug`.
 *
 * Drawn from {@link SLUG_ALPHABET} at {@link SLUG_BODY_LENGTH} symbols so it satisfies the same
 * pattern `ck_tickets_slug_shape` enforces and `isSlug` tests. A fixture slug of a shape the database
 * would refuse makes the stub MORE permissive than production, and a deep link that resolves all
 * through development then 404s the day the gate is turned on (the Decision #88 lesson).
 *
 * Seeded per symbol from the card's own id, which is already unique across the corpus (it embeds
 * the project slug), so two tickets cannot share an address and the corpus is stable across SSR and
 * resume.
 */
function fixtureTicketSlug(cardId: string): string {
	let body = "";
	for (let i = 0; i < SLUG_BODY_LENGTH; i++) {
		const seed = mix32(hash(`${cardId}:ticket:${i}`));
		body += SLUG_ALPHABET[seed % SLUG_ALPHABET.length];
	}
	return `${SLUG_PREFIXES.ticket}-${body}`;
}

const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** `Jul 14 · 2:30 PM` (UTC components — server-tz-independent, so SSR == the island refetch). */
function fmtDateTime(ms: number): string {
	const d = new Date(ms);
	let h = d.getUTCHours();
	const m = d.getUTCMinutes();
	const ampm = h < 12 ? "AM" : "PM";
	h = h % 12 || 12;
	return `${MO[d.getUTCMonth()]} ${d.getUTCDate()} · ${h}:${m.toString().padStart(2, "0")} ${ampm}`;
}
// #endregion

// #region Vocabulary
const TITLES = [
	"Refine the onboarding flow",
	"Homepage hero exploration",
	"Design token audit",
	"Wire the checkout API",
	"Motion pass on the nav",
	"Accessibility sweep",
	"Empty-state illustrations",
	"Pricing page copy",
	"Dashboard chart polish",
	"Mobile menu redesign",
	"Component library docs",
	"Dark-mode contrast fixes",
	"Search relevance tuning",
	"Notification preferences UI",
	"Settings information architecture",
	"Marketing email template",
];
const PRIORITIES: readonly TicketPriority[] = ["low", "normal", "normal", "high", "urgent"];
const INTENSITIES: readonly TicketIntensity[] = [
	"standard",
	"standard",
	"low",
	"standard",
	"high",
];

/** Stage briefs — one line of real intent each, so the pipeline card's truncation has something to cut. */
const STAGE_BRIEFS = [
	"Establish the direction and agree the constraints before any production work starts.",
	"Produce the working files against the agreed direction, with sources attached.",
	"Review, revise and sign off, then hand over the production-ready assets.",
	"Instrument, measure and tune what shipped against the agreed targets.",
];

const ASSIGNMENT_MODES: readonly StageAssignmentMode[] = [
	"open_pull",
	"open_pull",
	"round_robin",
	"manual",
];

/** Steps a ticket's task list is built from. */
const TASK_TEXTS = [
	"Collect the reference material",
	"Draft the first pass",
	"Review against the acceptance criteria",
	"Apply the feedback",
	"Attach the working files",
	"Hand over for sign-off",
];

const VIEWER_ID = "viewer";

/** A rotating provider cast used when a fixture engagement has no assigned freelancers. */
const CAST: readonly ProjectParty[] = [
	{ name: "Ivy Chen", avatar: null, handle: "ivy" },
	{ name: "Marcus Lee", avatar: null, handle: "marcus" },
	{ name: "Aria Novak", avatar: null, handle: "aria" },
];
// #endregion

// #region Derivation
/** Whether a stage's column reorder is locked (started/claimed) — `fn_stage_reorder_lock` analogue. */
function stageLocked(stage: StageChannel): boolean {
	return stage.status !== "draft";
}

/** The provider cast eligible as assignees (non-owner / non-client members), or a stable fallback. */
function assigneePool(detail: ProjectDetail): ProjectParty[] {
	const providers = detail.members
		.filter((m) => m.role !== "owner" && m.role !== "client")
		.map((m) => m.party);
	return providers.length ? providers : [...CAST];
}

/**
 * A stage's derived commercial facts. Resolved ONCE per stage and read by both the board's stage
 * list and every ticket's stage refs, so a ticket can never quote a rate the pipeline disagrees
 * with — the drift the composer's derived total would otherwise expose.
 */
function stageEconomics(stage: StageChannel): {
	unitPriceCents: number | null;
	description: string;
	assignmentMode: StageAssignmentMode;
	maxConcurrentIntensity: number | null;
} {
	const h = hash(`${stage.id}:econ`);
	return {
		// One stage in eight carries no rate yet — the "not priced" path has to be reachable.
		unitPriceCents: h % 8 === 3 ? null : (12 + (h % 14)) * 2500,
		description: STAGE_BRIEFS[stage.order % STAGE_BRIEFS.length],
		assignmentMode: ASSIGNMENT_MODES[h % ASSIGNMENT_MODES.length],
		maxConcurrentIntensity: h % 3 === 0 ? null : 2 + (h % 3),
	};
}

const TIERED_SERVICE_SLUGS: ReadonlySet<string> = new Set(["prj-xmvjo9wga8"]);

const LOCKED_INTENSITIES: readonly TicketIntensity[] = ["standard", "high", "standard", "low"];

const CREATE_CATEGORIES: readonly (CreateCategory | null)[] = ["advise", "create", "create", "test", null];

function fixtureStageTerms(detail: ProjectDetail, stage: StageChannel): StageTerms {
	const createCategory = CREATE_CATEGORIES[stage.order % CREATE_CATEGORIES.length];
	if (detail.kind !== "service" || detail.format !== "pipeline") {
		return { ...CLIENT_STAGE_TERMS, createCategory };
	}
	if (TIERED_SERVICE_SLUGS.has(detail.slug)) {
		const unit = stageEconomics(stage).unitPriceCents;
		return {
			...CLIENT_STAGE_TERMS,
			highPriceCents: stage.order === 1 && unit !== null ? Math.round(unit * 1.8) : null,
			createCategory,
		};
	}
	return {
		defaultIntensity: LOCKED_INTENSITIES[stage.order % LOCKED_INTENSITIES.length],
		intensityLocked: true,
		lowPriceCents: null,
		highPriceCents: null,
		createCategory,
	};
}

/** One stage's scheduled window, in the shape {@link BoardStageRef} carries. */
interface StageWindow {
	startAt: string | null;
	endAt: string | null;
	dependsOnStageId: string | null;
}

/**
 * Deterministic scheduled windows for every stage of an engagement, keyed by stage id.
 *
 * Laid out as a SEQUENCE anchored on the reference clock so the windows agree with the statuses
 * the detail fixtures already assign: every completed stage ends before now, the first
 * non-completed stage is partway through, every later stage starts after now. Each stage after the
 * first depends on the one before it — a pipeline, not a pile — with a small lag between them. One
 * stage in eight carries NO window at all, so the "not scheduled yet" lane the timeline draws for
 * a real stage with no dates is reachable in the stub and not only in production.
 */
function stageWindows(detail: ProjectDetail): Map<string, StageWindow> {
	const stages = [...detail.channels.stages].sort((a, b) => a.order - b.order);
	const out = new Map<string, StageWindow>();
	if (stages.length === 0) return out;

	const durations = stages.map((s) => (7 + (hash(`${s.id}:dur`) % 10)) * DAY);
	const lags = stages.map((s, i) => (i === 0 ? 0 : hash(`${s.id}:lag`) % 3) * DAY);
	// The stage the clock sits inside: the first that has not finished. When every stage has
	// finished the whole run sits in the past.
	const current = stages.findIndex((s) => s.status !== "completed" && s.status !== "cancelled");
	let elapsed = 0;
	for (let i = 0; i < stages.length; i++) {
		if (current !== -1 && i >= current) break;
		elapsed += durations[i] + lags[i];
	}
	elapsed += current === -1 ? 3 * DAY : Math.floor(durations[current] * 0.45) + lags[current];
	let cursor = NOW - elapsed;

	stages.forEach((stage, i) => {
		cursor += lags[i];
		const start = cursor;
		const end = cursor + durations[i];
		cursor = end;
		const unscheduled = hash(`${stage.id}:sched`) % 8 === 5;
		out.set(stage.id, {
			startAt: unscheduled ? null : new Date(start).toISOString(),
			endAt: unscheduled ? null : new Date(end).toISOString(),
			dependsOnStageId: i === 0 ? null : stages[i - 1].id,
		});
	});
	return out;
}

/**
 * A deterministic task list of `n` steps, seeded from the ticket.
 *
 * `completers` are the people who could have satisfied a step — the freelancer who claimed the work,
 * and the client when nobody has. A DONE step always carries at least one, because a step ticked off
 * by nobody is a state the product does not have: completion happens at the submission level, so
 * somebody submitted it.
 */
function taskList(
	seed: number,
	n: number,
	doneUpTo: number,
	prefix: string,
	completers: readonly ProjectParty[] = [],
): TicketTask[] {
	const out: TicketTask[] = [];
	for (let i = 0; i < n; i++) {
		const done = i < doneUpTo;
		// Occasionally two people satisfy the same step (parallel bands), so the stacked-avatar path
		// is reachable rather than theoretical.
		const many = completers.length > 1 && hash(`${prefix}:${i}:pair`) % 4 === 0;
		out.push({
			id: `${prefix}-task-${i}`,
			text: TASK_TEXTS[(seed + i) % TASK_TEXTS.length],
			done,
			completedBy: done && completers.length > 0
				? completers.slice(0, many ? 2 : 1).map((p) => ({ ...p }))
				: [],
		});
	}
	return out;
}

/**
 * Mark the leading `doneUpTo` steps of an existing list complete, attributing each to whoever
 * delivered it. Used for the stage-scoped lists, whose structure is built before the ticket's status
 * (and therefore its progress) is known.
 */
function completeUpTo(
	tasks: readonly TicketTask[],
	doneUpTo: number,
	completers: readonly ProjectParty[],
	prefix: string,
): TicketTask[] {
	return tasks.map((t, i) => {
		const done = i < doneUpTo;
		const many = completers.length > 1 && hash(`${prefix}:${i}:pair`) % 4 === 0;
		return {
			...t,
			done,
			completedBy: done && completers.length > 0
				? completers.slice(0, many ? 2 : 1).map((p) => ({ ...p }))
				: [],
		};
	});
}

/** The stages a ticket requires, from `startOrder` onward, capped — feeds the composer's pipeline. */
function stageRefs(
	stages: StageChannel[],
	terms: ReadonlyMap<string, StageTerms>,
	startOrder: number,
	count: number,
	intensity: TicketIntensity,
	seed: number,
	ticketId: string,
): TicketStageRef[] {
	const slice = stages.filter((s) => s.order >= startOrder).slice(0, Math.max(1, count));
	const chosen = slice.length > 0 ? slice : stages.slice(0, 1);
	return chosen.map((s, i) => {
		const econ = stageEconomics(s);
		const term = terms.get(s.id) ?? CLIENT_STAGE_TERMS;
		const own = term.intensityLocked ? term.defaultIntensity : intensity;
		// A middle stage occasionally runs alongside the one before it, so the composer's execution
		// bands (and the detail modal's "at the same time" line) have a real case to render.
		const parallel = i > 0 && hash(`${ticketId}:${s.id}:par`) % 5 === 0;
		return {
			stageId: s.id,
			name: s.name,
			order: i,
			status: s.status,
			required: true,
			brief: econ.description,
			intensity: own,
			tasks: taskList(seed + i, 2 + ((seed >>> (i + 1)) % 2), 0, `${ticketId}-s${i}`),
			parallel,
			costCents: stageCostCents(econ.unitPriceCents, own, term),
			unitPriceCents: econ.unitPriceCents,
		};
	});
}

// #region Ticket contents (attachments · history · submissions)
const FILE_NAMES: readonly { name: string; ext: string; kind: string; category: string }[] = [
	{ name: "direction-board.png", ext: "png", kind: "image", category: "image" },
	{ name: "wireframes-v2.pdf", ext: "pdf", kind: "pdf", category: "pdf" },
	{ name: "handoff-notes.md", ext: "md", kind: "doc", category: "document" },
	{ name: "component-audit.csv", ext: "csv", kind: "doc", category: "spreadsheet" },
	{ name: "walkthrough.mp4", ext: "mp4", kind: "video", category: "video" },
];

const UNSPLASH = mockCover("photo-1558655146-9f40138edfeb", 600, undefined, 60);

/** A deterministic {@link FileItem} for a ticket attachment or a submitted deliverable. */
function makeFile(
	seed: number,
	i: number,
	id: string,
	sender: ProjectParty,
	channel: string,
): FileItem {
	const spec = FILE_NAMES[(seed + i) % FILE_NAMES.length];
	const bytes = (120 + ((seed >>> (i + 1)) % 900)) * 1024;
	const visual = spec.kind === "image" || spec.kind === "video";
	const at = NOW - (((seed + i) % 60) * HOUR);
	return {
		id,
		// The kinds/categories are the files domain's own vocabulary; the casts keep this fixture from
		// re-declaring those enums locally.
		kind: spec.kind as FileItem["kind"],
		category: spec.category as FileItem["category"],
		name: spec.name,
		ext: spec.ext,
		url: visual ? UNSPLASH : "#",
		thumbnailUrl: visual ? UNSPLASH : null,
		sizeBytes: bytes,
		sizeLabel: `${(bytes / (1024 * 1024)).toFixed(1)} MB`,
		width: visual ? 1600 : null,
		height: visual ? 1000 : null,
		durationLabel: spec.kind === "video" ? "1:24" : null,
		channelId: channel,
		channelName: "Ticket",
		channelKind: "stage",
		messageId: `${id}-msg`,
		messageText: "",
		messageAudioUrl: null,
		sender: {
			id: sender.handle ?? sender.name,
			name: sender.name,
			avatar: sender.avatar,
			handle: sender.handle,
		},
		createdAt: new Date(at).toISOString(),
		timeLabel: fmtDateTime(at).split(" · ")[1] ?? "",
		dayLabel: fmtDateTime(at).split(" · ")[0] ?? "",
		dateLabel: fmtDateTime(at),
		starred: false,
		// A ticket attachment / submitted deliverable sits in a semi-private review context, so it is
		// `link`-visible by construction — the same rule a channel attachment follows.
		...messageAttachmentFacets(sender.handle ?? sender.name),
	};
}

/** The ticket's audit log — one entry per transition it has actually been through. */
function makeHistory(
	id: string,
	seed: number,
	status: TicketStatus,
	assignee: ProjectParty | null,
	intensity: TicketIntensity,
	client: ProjectParty,
	/** The first submission unit's tree path, so the submission entry can be followed to it. */
	submissionPath: string[],
): TicketHistoryEntry[] {
	const steps: {
		kind: TicketHistoryKind;
		summary: string;
		detail: string | null;
		actor: ProjectParty | null;
		target?: string[];
	}[] = [
		{ kind: "created", summary: "created this ticket", detail: null, actor: client },
	];
	if (intensity !== "standard") {
		steps.push({
			kind: "intensity",
			summary: `set the intensity to ${intensity === "high" ? "High" : "Low"}`,
			detail: intensity === "high"
				? "Doubles the stage rate and the capacity it consumes."
				: "Halves the stage rate and the capacity it consumes.",
			actor: client,
		});
	}
	if (assignee) {
		steps.push({ kind: "assigned", summary: `claimed this ticket`, detail: null, actor: assignee });
	}
	if (status === "in_progress" || status === "in_review" || status === "completed") {
		steps.push({
			kind: "status",
			summary: "moved it to In Progress",
			detail: null,
			actor: assignee,
		});
	}
	if (status === "in_review" || status === "completed") {
		steps.push({
			kind: "submission",
			summary: "submitted work for review",
			detail: "2 files attached to the submission.",
			actor: assignee,
			target: submissionPath,
		});
	}
	if (status === "completed") {
		steps.push({
			kind: "status",
			summary: "approved the submission and closed the ticket",
			detail: "Escrow released to the freelancer.",
			actor: client,
		});
	}
	// Newest first — the log answers "what just happened" before "how did we get here".
	// The two most recent events on a ticket the viewer has not closed out read as unread, so the
	// footer's counter and the History rail's markers have a real case to draw.
	const unreadFrom = status === "completed" ? steps.length : Math.max(1, steps.length - 1);
	return steps.map((s, i) => {
		const at = NOW - ((steps.length - i) * 9 + (seed % 11)) * HOUR;
		return {
			id: `${id}-h${i}`,
			kind: s.kind,
			actor: s.actor,
			summary: s.summary,
			detail: s.detail,
			at: new Date(at).toISOString(),
			dateLabel: fmtDateTime(at),
			unread: i >= unreadFrom,
			targetPath: s.target ?? [],
		};
	}).reverse();
}

/**
 * The deliverable tree submitted against a ticket, plus the files under each unit.
 *
 * The hierarchy is deliberately **stage → submitter → unit**, matching the Submissions explorer's own
 * project-scope shape. That is not cosmetic: it makes a node's segment path identical to the review
 * route `/projects/[projectId]/submissions/[stageId]/[submitterId]/[submissionId]`, so the ticket
 * modal can hand a path straight to the explorer's addressing without a translation layer that would
 * be one more place for the two surfaces to disagree.
 */
function makeSubmissions(
	id: string,
	seed: number,
	status: TicketStatus,
	assignee: ProjectParty | null,
	stages: TicketStageRef[],
): { tree: SubmissionTreeNode[]; files: TicketSubmissionFiles[] } {
	if (!assignee || (status !== "in_review" && status !== "completed")) {
		return { tree: [], files: [] };
	}
	const submitter = assignee.handle ?? "submitter";
	// Work is submitted against the stages the ticket has already reached — the first two at most, so
	// a multi-stage ticket exercises the tree's stage level rather than always collapsing to one root.
	const submittedStages = stages.slice(0, Math.min(2, 1 + (seed % 2)));
	const files: TicketSubmissionFiles[] = [];
	const roots: SubmissionTreeNode[] = [];

	submittedStages.forEach((stage, s) => {
		const unitCount = 1 + ((seed >>> (s + 1)) % 2);
		const units: SubmissionTreeNode[] = [];
		for (let u = 0; u < unitCount; u++) {
			const segment = `${id}-s${s}-v${u + 1}`;
			const fileCount = 2 + ((seed >>> (u + 2)) % 2);
			const accepted = status === "completed" && s === submittedStages.length - 1 &&
				u === unitCount - 1;
			units.push({
				segment,
				kind: "unit",
				label: `${stage.name} · v${u + 1}`,
				sublabel: assignee.name,
				status: accepted ? "accepted" : "pending_review",
				fileCount,
				children: [],
			});
			files.push({
				path: [stage.stageId, submitter, segment],
				files: Array.from(
					{ length: fileCount },
					(_, i) =>
						makeFile(seed + (s * 5 + u) * 3, i, `${id}-s${s}u${u}-f${i}`, assignee, "submissions"),
				),
			});
		}
		const unitFiles = units.reduce((n, u) => n + u.fileCount, 0);
		roots.push({
			segment: stage.stageId,
			kind: "stage",
			label: stage.name,
			sublabel: "Stage",
			fileCount: unitFiles,
			children: [{
				segment: submitter,
				kind: "submitter",
				label: assignee.name,
				sublabel: "Freelancer",
				avatar: assignee.avatar,
				handle: assignee.handle,
				fileCount: unitFiles,
				children: units,
			}],
		});
	});

	return { tree: roots, files };
}

/** The path of the FIRST submission unit in a ticket's tree — where a submission event points. */
function firstUnitPath(tree: SubmissionTreeNode[]): string[] {
	const path: string[] = [];
	let nodes = tree;
	while (nodes.length > 0) {
		const node = nodes[0];
		path.push(node.segment);
		if (node.kind === "unit") return path;
		nodes = node.children;
	}
	return [];
}
// #endregion

// #region Money trail
/**
 * The ticket's escrow movements. Derived from the lifecycle it has actually been through, so the
 * Finances tab's audit history and the card's status can never tell different stories: nothing is
 * held before a claim, the seller's commission is cut at each stage's release by the SSOT's
 * `stageFeeFor` (a new client's brackets, its position moving on with every release — Decision #764),
 * and an off-standard intensity leaves the adjustment that re-priced the hold. The client reads each hold
 * whole, with the service fee that stays with Projective as its own row; the seller reads the price held
 * for them and no service fee.
 */
function makePayments(
	id: string,
	seed: number,
	status: TicketStatus,
	intensity: TicketIntensity,
	assignee: ProjectParty | null,
	client: ProjectParty,
	stages: TicketStageRef[],
	totalCents: number | null,
	side: FundingReader["side"],
): TicketPaymentEntry[] {
	if (totalCents === null || !assignee) return [];
	const claimed = isWorkStatus(status) || status === "completed";
	if (!claimed) return [];

	const rows: Omit<TicketPaymentEntry, "id" | "at" | "dateLabel">[] = [];
	for (const s of stages) {
		if (s.costCents === null) continue;
		rows.push({
			kind: "hold",
			state: status === "completed" ? "settled" : "held",
			label: `Escrow held · ${s.name}`,
			amountCents: side === "payer" ? buyerTotalFor(s.costCents, "USD") : s.costCents,
			stageId: s.stageId,
			party: client,
		});
	}
	if (intensity !== "standard" && stages.length > 0) {
		rows.push({
			kind: "adjustment",
			state: "settled",
			label: `Re-priced at ${intensity === "high" ? "High" : "Low"} intensity`,
			amountCents: 0,
			stageId: stages[0].stageId,
			party: client,
		});
	}
	if (status === "completed") {
		const terms = publishedFeeTerms("USD");
		const rates = new Set<number | null>();
		let released = 0;
		let fee = 0;
		let serviceFee = 0;
		for (const s of stages) {
			const price = s.costCents ?? 0;
			if (price <= 0) continue;
			fee += stageFeeFor(price, released, terms);
			rates.add(stageFeeBp(price, released, terms));
			serviceFee += clientFeeFor(price, "USD");
			released += price;
		}
		if (side === "payer") {
			rows.push({
				kind: "fee",
				state: "settled",
				label: "Service fee",
				amountCents: -serviceFee,
				stageId: null,
				party: null,
			});
		}
		// A rate is named only when every stage was charged at that one rate.
		const rate = rates.size === 1 ? [...rates][0] : null;
		rows.push({
			kind: "fee",
			state: "settled",
			label: rate === null ? "Commission" : `Commission (${formatPercentBp(rate)})`,
			amountCents: -fee,
			stageId: null,
			party: null,
		});
		rows.push({
			kind: "release",
			state: "settled",
			label: "Released to freelancer",
			amountCents: totalCents - fee,
			stageId: null,
			party: assignee,
		});
	}

	return rows.map((r, i) => {
		const at = NOW - ((rows.length - i) * 11 + (seed % 7)) * HOUR;
		return { ...r, id: `${id}-p${i}`, at: new Date(at).toISOString(), dateLabel: fmtDateTime(at) };
	}).reverse();
}

/** Everyone who has actually touched the ticket, de-duplicated, in the order they first appear. */
function contributorsOf(history: TicketHistoryEntry[]): ProjectParty[] {
	const seen = new Set<string>();
	const out: ProjectParty[] = [];
	// The log is newest-first; walk it oldest-first so the cascade reads in involvement order.
	for (let i = history.length - 1; i >= 0; i--) {
		const actor = history[i].actor;
		if (!actor) continue;
		const key = actor.handle ?? actor.name;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(actor);
	}
	return out;
}
// #endregion

interface CardSeed {
	id: string;
	title: string;
	stageId: string | null;
	status: TicketStatus;
	assignee: ProjectParty | null;
	hasDesc: boolean;
	seed: number;
	sortOrder: number;
	stages: TicketStageRef[];
	intensity: TicketIntensity;
	client: ProjectParty;
	/** The client-side member accountable for it; `null` on a personally-owned engagement. */
	owner: ProjectParty | null;
	frozen?: boolean;
	revision?: boolean;
}

/**
 * The frozen fixture card's open workload report (PM-WP5a): its window ends 30 hours out, and its
 * viewer flags are stamped per viewer by the stub board read (`withStubWorkloadFlags`), as the live
 * read stamps them from the database.
 */
function fixtureWorkloadReport(seed: number, workload: number): BoardWorkloadReport {
	const hex = (seed >>> 0).toString(16).padStart(12, "0").slice(-12);
	return {
		reportId: `00000000-0000-4000-8000-${hex}`,
		status: "open",
		hiddenUntil: new Date(Date.now() + 30 * 3_600_000).toISOString(),
		claimedIntensity: workload > 0 ? workload : null,
		reportedIntensity: workload > 0 ? Math.min(99.99, workload + 1) : null,
		reason: "The brief asks for two rounds of research the W_i does not count.",
		resolvedAt: null,
		viewerIsReporter: false,
		viewerCanAnswer: false,
	};
}

/** A ticket's funding scope plus, for `per_stage`, the stages the client has paid for. */
interface TicketFunding {
	scope: TicketPaymentScope;
	paidStageIds: string[];
}

/**
 * How the client has PAID for a ticket, derived from the lifecycle it has actually been through.
 *
 * The invariants the escrow engine imposes are honoured first: a claimed or completed ticket has
 * escrow against the stage it sits in, so it is always paid at least THERE (fully, or per stage
 * with its current stage in the list); a title-only draft cannot be bought at all (the purchasing
 * gate), so it is `unpaid`. Everything else is spread so every state the board can render is
 * reachable in the stub — unpaid; paid per stage and sitting in a paid stage (claimable); paid per
 * stage but sitting in a stage NOBODY paid for (the "moved into an unpaid stage" badge, hidden from
 * every freelancer); and paid in full.
 */
function fundingOf(c: CardSeed, claimed: boolean): TicketFunding {
	if (!c.hasDesc) return { scope: "unpaid", paidStageIds: [] };
	const ticketStages = c.stages.map((s) => s.stageId);
	const here = c.stageId;
	if (c.status === "completed") {
		return c.seed % 2 === 0
			? { scope: "full", paidStageIds: [] }
			: { scope: "per_stage", paidStageIds: ticketStages };
	}
	if (claimed) {
		if (c.seed % 3 === 0) return { scope: "full", paidStageIds: [] };
		// Escrow is held against the current stage; an earlier stage in the run may be paid too.
		const paid = ticketStages.filter((id, i) => id === here || i === 0);
		return {
			scope: "per_stage",
			paidStageIds: here && !paid.includes(here) ? [...paid, here] : paid,
		};
	}
	switch (c.seed % 4) {
		case 0:
			return { scope: "unpaid", paidStageIds: [] };
		case 1:
			// Paid for the stage it sits in — claimable by anyone onboarded there.
			return { scope: "per_stage", paidStageIds: here ? [here] : ticketStages.slice(0, 1) };
		case 2: {
			// Paid for a stage OTHER than the one it sits in: the badge reads Unpaid here, and a drag
			// back into the paid stage flips it to Paid with no write.
			const other = ticketStages.find((id) => id !== here) ?? null;
			return { scope: "per_stage", paidStageIds: other ? [other] : [] };
		}
		default:
			return { scope: "full", paidStageIds: [] };
	}
}

/** One card, its figures stated to `side` of the engagement. */
function makeCard(c: CardSeed, side: FundingReader["side"]): BoardCard {
	const claimed = isWorkStatus(c.status) || c.status === "completed";
	const escrowHeld = claimed && c.status !== "completed";
	const funding = fundingOf(c, claimed);
	const checklistTotal = 3 + (c.seed % 4);
	/*
	 * A step is ticked off at the SUBMISSION level, so completion implies somebody submitted. An
	 * unclaimed ticket therefore has no completed steps — not as a display rule, but because there is
	 * nobody the completion could be attributed to, and a checklist showing progress with no face
	 * beside it is a state the product does not have.
	 */
	const checklistDone = !claimed
		? 0
		: c.status === "completed"
		? checklistTotal
		: c.status === "in_review"
		? checklistTotal - 1
		: (c.seed >>> 2) % (checklistTotal + 1);
	const activity = c.revision
		? "revision_requested" as const
		: c.status === "backlog" && c.stageId === null && c.seed % 4 === 0
		? "new_ticket" as const
		: null;
	const updatedAt = NOW - ((c.seed % 96) * HOUR);
	/*
	 * When the work was picked up. A completed ticket was claimed some days before its last update;
	 * anything else being worked was claimed within the last fortnight. Derived from the same seed
	 * as the due date so a bar never runs backwards by accident of two independent draws.
	 */
	const claimedAt = !claimed
		? null
		: c.status === "completed"
		? new Date(updatedAt - (3 + (c.seed % 10)) * DAY).toISOString()
		: new Date(NOW - (1 + (c.seed % 14)) * DAY).toISOString();

	// Money and capacity are SUMMED from the stages, never invented for the card — the same rule the
	// composer's footer follows, so a card and the modal that opens it can never quote different totals.
	const budgetCents = ticketTotalCents(c.stages);
	const workload = Math.round(
		c.stages.reduce(
			(sum, s) => sum + workloadIntensity(s.intensity),
			0,
		) * 100,
	) / 100;

	// Three tickets in five carry a date; one of those is already past, so the overdue tone is
	// reachable. A claimed ticket's date sits a little further out, so its span has a width.
	const dueOffsetDays = (c.seed % 5) - 1 + (claimed ? 2 + (c.seed % 6) : 0);
	const dated = c.seed % 5 < 3 && c.status !== "completed";
	const dueMs = NOW + dueOffsetDays * DAY;
	/*
	 * Who could have ticked a step off. The freelancer who claimed the work leads, because completion
	 * is claimed at the submission level and that is who submits; the client follows, for the steps a
	 * reviewer signs off. Nobody at all until the ticket is claimed — which is exactly why an
	 * unclaimed ticket has no completed steps.
	 */
	const completers: ProjectParty[] = c.assignee ? [c.assignee, c.client] : [];
	const tasks = taskList(c.seed, checklistTotal, checklistDone, c.id, completers);
	// Stage steps track the ticket's own progress: everything on a delivered ticket, most of one in
	// review, about half of one being worked, none of one nobody has started.
	const stageProgress = c.status === "completed"
		? 1
		: c.status === "in_review"
		? 0.75
		: c.status === "in_progress"
		? 0.5
		: 0;
	const stages = c.stages.map((s, i) => ({
		...s,
		tasks: completeUpTo(
			s.tasks,
			Math.round(s.tasks.length * stageProgress),
			completers,
			`${c.id}-s${i}`,
		),
	}));
	const attachmentCount = (c.seed >>> 5) % 4;
	const submissions = makeSubmissions(c.id, c.seed, c.status, c.assignee, c.stages);
	const history = makeHistory(
		c.id,
		c.seed,
		c.status,
		c.assignee,
		c.intensity,
		c.client,
		firstUnitPath(submissions.tree),
	);

	return {
		id: c.id,
		slug: fixtureTicketSlug(c.id),
		title: c.title,
		description: c.hasDesc
			? `${c.title}. Deliver against the task list with the agreed acceptance criteria, and attach the working files for review.`
			: null,
		hasDescription: c.hasDesc,
		status: c.status,
		stageId: c.stageId,
		assignee: c.assignee,
		owner: c.owner,
		contributors: contributorsOf(history),
		claimed,
		claimedAt,
		escrowHeld,
		paymentScope: funding.scope,
		paidStageIds: funding.paidStageIds,
		funding: fixtureFunding({
			status: c.status,
			escrowHeld,
			hasDescription: c.hasDesc,
			budgetCents,
			stageId: c.stageId,
			stages,
			paymentScope: funding.scope,
			paidStageIds: funding.paidStageIds,
		}, side),
		priority: PRIORITIES[c.seed % PRIORITIES.length],
		intensity: c.intensity,
		workload,
		dueDate: dated ? new Date(dueMs).toISOString() : null,
		dueLabel: dated ? fmtDateTime(dueMs).split(" · ")[0] : null,
		budgetCents,
		budgetLabel: budgetCents === null ? null : formatTicketMoney(budgetCents, "USD"),
		currency: "USD",
		activity,
		frozen: !!c.frozen,
		workloadReport: c.frozen ? fixtureWorkloadReport(c.seed, workload) : null,
		commentCount: (c.seed >>> 4) % 6,
		attachmentCount,
		checklistDone,
		checklistTotal,
		stages,
		tasks,
		attachments: Array.from(
			{ length: attachmentCount },
			(_, i) => ({
				...makeFile(c.seed, i, `${c.id}-a${i}`, c.assignee ?? c.client, "ticket"),
				origin: "attached" as const,
			}),
		),
		history,
		submissions: submissions.tree,
		submissionFiles: submissions.files,
		payments: makePayments(
			c.id,
			c.seed,
			c.status,
			c.intensity,
			c.assignee,
			c.client,
			c.stages,
			budgetCents,
			side,
		),
		unreadCount: history.filter((h) => h.unread).length,
		updatedAt: new Date(updatedAt).toISOString(),
		dateLabel: fmtDateTime(updatedAt),
		sortOrder: c.sortOrder,
	};
}

/**
 * The client-side seats a ticket can be handed to inside a shared workspace. Empty on a personal
 * engagement, where there is nobody to hand it to and the selector therefore does not exist.
 */
function clientMemberPool(detail: ProjectDetail): ProjectParty[] {
	if (detail.scopeType === "personal") return [];
	const seats = detail.members
		.filter((m) => m.role === "client" || m.role === "owner")
		.map((m) => m.party);
	if (seats.length > 1) return seats;
	// A fixture engagement often records only one client seat; the workspace it belongs to has more,
	// so the rest of the buying side is derived from the same cast the rest of the board uses.
	const extra = CAST.filter((c) =>
		!seats.some((s) => (s.handle ?? s.name) === (c.handle ?? c.name))
	);
	return [...seats, ...extra.slice(0, 2)];
}

/** Build the whole engagement's ticket corpus (both boards select/filter from this). */
function buildCards(detail: ProjectDetail): BoardCard[] {
	const cards: BoardCard[] = [];
	const side = detail.viewerIsClient ? "payer" : "payee";
	const add = (c: CardSeed) => cards.push(makeCard(c, side));
	const seed = hash(detail.slug);
	const stages = detail.channels.stages;
	const pool = assigneePool(detail);
	const pick = (h: number): ProjectParty => pool[h % pool.length];
	const client = detail.members.find((m) => m.role === "client" || m.role === "owner")?.party ??
		{ name: "The client", avatar: null, handle: null };
	// Inside a shared workspace a ticket carries an accountable client-side seat; roughly one in four
	// is left unassigned, so the "not yet assigned" state of the header selector is reachable.
	const clientSeats = clientMemberPool(detail);
	const ownerOf = (h: number): ProjectParty | null =>
		clientSeats.length === 0 || h % 4 === 0 ? null : clientSeats[h % clientSeats.length];
	let n = 0;
	const nextId = () => `${detail.slug}-t${++n}`;
	const intensityOf = (h: number): TicketIntensity => INTENSITIES[h % INTENSITIES.length];
	const terms = new Map(stages.map((s) => [s.id, fixtureStageTerms(detail, s)]));

	// 1) Project backlog pool (the New bookend) — some are title-only drafts (the purchasing gate demo).
	const backlogCount = 3 + (seed % 3);
	for (let i = 0; i < backlogCount; i++) {
		const h = hash(`${detail.slug}:new:${i}`);
		const id = nextId();
		const intensity = intensityOf(h);
		add({
			id,
			title: TITLES[h % TITLES.length],
			stageId: null,
			status: "backlog",
			assignee: null,
			hasDesc: i % 3 !== 0,
			seed: h,
			sortOrder: i,
			intensity,
			client,
			owner: ownerOf(h),
			stages: stageRefs(stages, terms, 0, 1 + (h % 3), intensity, h, id),
		});
	}
	// A frozen (reported_hidden) workload-report card, resting in New.
	{
		const h = hash(`${detail.slug}:frozen`);
		const id = nextId();
		add({
			id,
			title: TITLES[(h + 5) % TITLES.length],
			stageId: null,
			status: "reported_hidden",
			// A suspended ticket keeps its assignee and its held escrow (Decision #290).
			assignee: pick(h),
			hasDesc: true,
			seed: h,
			sortOrder: backlogCount,
			intensity: "high",
			client,
			owner: ownerOf(h),
			stages: stageRefs(stages, terms, 0, 1, "high", h, id),
			frozen: true,
		});
	}

	// 2) Per-stage tickets.
	for (const stage of stages) {
		const span = 1 + (hash(`${detail.slug}:${stage.id}:span`) % 2);
		if (stage.status === "draft") {
			// Not started — a couple stage-local "New" (backlog) tickets awaiting a freelancer.
			const c = 1 + (hash(`${detail.slug}:${stage.id}:dc`) % 2);
			for (let i = 0; i < c; i++) {
				const h = hash(`${detail.slug}:${stage.id}:d${i}`);
				const id = nextId();
				const intensity = intensityOf(h);
				add({
					id,
					title: TITLES[h % TITLES.length],
					stageId: stage.id,
					status: "backlog",
					assignee: null,
					hasDesc: true,
					seed: h,
					sortOrder: i,
					intensity,
					client,
					owner: ownerOf(h),
					stages: stageRefs(stages, terms, stage.order, span, intensity, h, id),
				});
			}
			continue;
		}
		const statuses: TicketStatus[] = stage.status === "completed"
			? ["completed", "completed", "in_review"]
			: ["todo", "claimed", "in_progress", "in_review"];
		const count = 3 + (hash(`${detail.slug}:${stage.id}:c`) % 3);
		for (let i = 0; i < count; i++) {
			const h = hash(`${detail.slug}:${stage.id}:${i}`);
			const status = statuses[i % statuses.length];
			const assigned = status !== "todo";
			const id = nextId();
			const intensity = intensityOf(h);
			add({
				id,
				title: TITLES[h % TITLES.length],
				stageId: stage.id,
				status,
				assignee: assigned ? pick(h) : null,
				hasDesc: true,
				seed: h,
				sortOrder: i,
				intensity,
				client,
				owner: ownerOf(h),
				stages: stageRefs(stages, terms, stage.order, span, intensity, h, id),
				revision: status === "in_review" && h % 4 === 0,
			});
		}
	}

	// 3) A couple fully completed tickets (the Completed bookend).
	const last = stages[stages.length - 1];
	if (last) {
		for (let i = 0; i < 2; i++) {
			const h = hash(`${detail.slug}:done:${i}`);
			const id = nextId();
			const intensity = intensityOf(h);
			add({
				id,
				title: TITLES[(h + 2) % TITLES.length],
				stageId: last.id,
				status: "completed",
				assignee: pick(h),
				hasDesc: true,
				seed: h,
				sortOrder: i,
				intensity,
				client,
				owner: ownerOf(h),
				stages: stageRefs(stages, terms, last.order, 1, intensity, h, id),
			});
		}
	}
	return cards;
}
// #endregion

// #region Filtering + board title
function matches(card: BoardCard, params: BoardListParams): boolean {
	if (params.query && !card.title.toLowerCase().includes(params.query.toLowerCase())) return false;
	if (params.assignee && card.assignee?.handle !== params.assignee) return false;
	if (params.priority && card.priority !== params.priority) return false;
	return true;
}

function boardTitle(detail: ProjectDetail, kind: "project" | "stage"): string {
	if (kind === "stage") return "Tasks";
	const archetype = engagementArchetype(detail.format, detail.structure);
	if (archetype === "session") return "Calendar";
	if (archetype === "pipeline") return "Pipeline";
	return "Timeline";
}
// #endregion

// #region Public builder
/**
 * The corpus cards for an engagement — every derived ticket, or a Task's ONE.
 *
 * `fn_enforce_structure_variation` holds a `single_task` project to exactly one ticket, so a Task
 * whose board carried the generator's dozen would be a stub the database could never have produced —
 * and the lane, which reads a Task's task lists off its one ticket, would have to choose among
 * cards that cannot coexist. The claimed stage ticket is kept, so the Task reads as work under way.
 *
 * The ONE place the fixture board decides which cards exist: the board read and the deep-link walker
 * both call it, so a ticket the walker resolves is always a ticket the board then contains.
 */
function corpusCards(detail: ProjectDetail): BoardCard[] {
	const cards = buildCards(detail);
	if (!isTaskProject(detail.format, detail.structure)) return cards;
	const staged = cards.filter((card) => card.stageId !== null && !card.frozen);
	const kept = staged.find((card) => card.claimed) ?? staged[0] ?? cards[0];
	return kept ? [kept] : [];
}

/**
 * A fixture stage's pin candidates (Decision #547): its roster, each under a stable stub user id
 * (`fx-<handle>`), with the $W_i$ they hold on the stage. The live read lists live seats the same way.
 */
function fixturePinCandidates(
	stageId: string,
	members: readonly ProjectParty[],
	cards: readonly BoardCard[],
): PinCandidate[] {
	return members.map((party, i) => ({
		userId: `fx-${party.handle ?? i}`,
		party,
		load: cards
			.filter((c) =>
				c.stageId === stageId && c.assignee?.name === party.name &&
				HELD_TICKET_STATUSES.has(c.status)
			)
			.reduce((sum, c) => sum + c.workload, 0),
	}));
}

/** Resolve a board page for the params, or `null` when the project doesn't exist (→ 404). */
export function findBoardPage(params: BoardListParams): BoardPage | null {
	const detail = findProjectDetail(params.projectId);
	if (!detail) return null;

	const channelId = params.channelId ?? null;
	const kind: "project" | "stage" = channelId ? "stage" : "project";
	const view: BoardView = params.view ?? "stages";

	const all = corpusCards(detail);
	let cards = all;
	if (kind === "stage") {
		// `discussion` on a Task is its one stage, so the discussion's Tasks view is that stage's board.
		const stage = findStageChannel(
			detail.channels.stages,
			channelId ? expandChannelRef(detail, channelId) : channelId,
		);
		cards = stage ? all.filter((c) => c.stageId === stage.id) : [];
	}
	cards = cards.filter((c) => matches(c, params));

	/*
	 * The provider side is onboarded to every stage that has started — the corpus's roster rotates
	 * the whole provider cast onto every non-draft stage, and the acting viewer is one of them. A
	 * draft stage has no roster yet, so nobody is onboarded to it. The client side is onboarded to
	 * nothing: it is not a seat on a stage, and the filter below never applies to it.
	 */
	const viewerStageIds = detail.viewerIsClient
		? []
		: detail.channels.stages.filter((s) => s.status !== "draft").map((s) => s.id);
	// Freelancers never see unpaid tickets, nor tickets in a stage they are not onboarded to. Applied
	// HERE, on the read, and not only in the island — a client that hides a card it was handed is
	// not withholding it (root task §5).
	if (!detail.viewerIsClient) cards = providerVisibleCards(cards, viewerStageIds);
	const visible = detail.viewerIsClient ? all : providerVisibleCards(all, viewerStageIds);

	const pool = assigneePool(detail);
	const windows = stageWindows(detail);
	const canPin = detail.viewerIsClient && detail.personal !== true;
	const stages: BoardStageRef[] = detail.channels.stages.map((s) => {
		const econ = stageEconomics(s);
		const window = windows.get(s.id) ?? { startAt: null, endAt: null, dependsOnStageId: null };
		const h = hash(`${s.id}:roster`);
		// Rotate a deterministic slice of the provider cast onto each stage. Capped at the cast size —
		// a longer run would wrap and list the same person twice, and a roster that repeats a name is
		// worse than one that is simply short.
		const size = s.status === "draft" ? 0 : 1 + (h % pool.length);
		const members = Array.from({ length: size }, (_, i) => pool[(h + i) % pool.length]);
		const onStage = all.filter((c) => c.stageId === s.id);
		return {
			id: s.id,
			slug: s.slug,
			name: s.name,
			order: s.order,
			status: s.status,
			// The live read's rule over the stub's own cards on the stage (stub parity, PM-S3).
			display: stageDisplayFromTickets(
				fixtureStageSettlement(s.status),
				onStage.map((c) => ({
					status: c.status,
					needsFunding: c.funding?.state === "needs_funding",
				})),
			),
			locked: stageLocked(s),
			description: econ.description,
			unitPriceCents: econ.unitPriceCents,
			members,
			pinnable: canPin ? fixturePinCandidates(s.id, members, all) : [],
			ticketCount: onStage.length,
			// Over what this viewer may see before the list filters narrow the page, like the live board.
			funding: rollupFundingState(
				visible.flatMap((c) => (c.stageId === s.id && c.funding ? [c.funding] : [])),
			),
			fundingAsk: fundingAskOf(visible.filter((c) => c.stageId === s.id)),
			assignmentMode: econ.assignmentMode,
			maxConcurrentIntensity: econ.maxConcurrentIntensity,
			chainReaction: true,
			...fixtureStageTerms(detail, s),
			startAt: window.startAt,
			endAt: window.endAt,
			dependsOnStageId: window.dependsOnStageId,
			// The fixture stages are open; the Dev Context Switcher's `stageStart` simulates a waiting one.
			waitingFor: null,
			opensAt: null,
		};
	});
	const columns = buildBoardColumns(stages, view, kind);

	return {
		scope: channelId ? "channel" : "project",
		kind,
		projectId: params.projectId,
		channelId,
		format: detail.format,
		structure: detail.structure,
		dueDatesEnabled: true,
		title: boardTitle(detail, kind),
		currency: "USD",
		view,
		viewerIsClient: detail.viewerIsClient,
		canPin,
		engagementKind: detail.kind,
		viewerStageIds,
		columns,
		cards,
		fundingAsk: fundingAskOf(cards),
		stages,
		assignees: assigneePool(detail),
		workspaceKind: detail.scopeType as ContextType,
		workspaceLabel: detail.scopeLabel,
		clientMembers: clientMemberPool(detail),
		viewerId: VIEWER_ID,
		total: cards.length,
	};
}
// #endregion

// #region Ticket lookup (the deep link)
/**
 * The `prj-…` slug of the fixture engagement a ticket belongs to, by the ticket's `tkt-…` slug, or
 * `null` when no fixture ticket carries it.
 *
 * Walks every corpus project and derives its cards, which is the cost of an address being GLOBALLY
 * unique with no project alongside it — exactly the shape the deep link arrives in. Deterministic
 * derivation makes it cheap enough: a few dozen engagements, each a few dozen cards.
 *
 * Deliberately NOT the archived/created overlays' concern: a ticket written through the stub store
 * is found by `write-store`'s own lookup, and the service consults both.
 */
export function findTicketProjectSlug(ticketSlug: string): string | null {
	for (const row of allProjects()) {
		const detail = findProjectDetail(row.slug);
		if (!detail) continue;
		if (corpusCards(detail).some((card) => card.slug === ticketSlug)) return row.slug;
	}
	return null;
}
// #endregion
