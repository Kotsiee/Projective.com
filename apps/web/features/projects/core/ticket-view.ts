import { createModalStack, type ModalFrame } from "@ui/overlay/core/modal-stack.ts";
import type { IconName } from "@ui/icons/core/paths.tsx";
import { clientFeeFor } from "@projective/types/finance/fee";
import { FILE_FRAME_TRIGGER, openFileFrame } from "./file-frame.ts";
import type {
	AssetItem,
	BoardCard,
	BoardPage,
	BoardStageRef,
	FileItem,
	SubmissionReview,
	SubmissionTreeNode,
	TicketStageRef,
} from "../types/projects-types.ts";
import { laneHasView } from "./view-sets.ts";
import {
	engagementArchetype,
	executionBands,
	formatTicketMoney,
	isTaskProject,
	stageCostCents,
	ticketSpentCents,
	workloadIntensity,
} from "../types/projects-types.ts";

/**
 * ticket-view — the pure model behind the View Ticket modal: its tab vocabulary, its footer metrics,
 * the ticket-scoped submission projections, and the ONE modal stack every ticket surface routes
 * through.
 *
 * No JSX and no DOM, so SSR, the board island and the modal itself derive identical answers. The
 * money side delegates entirely to the Zod SSOT ({@link ticketCostLines} / {@link stageCostCents}) —
 * a ticket's price is the sum of its stages at their chosen difficulty, and this file re-states none
 * of that arithmetic.
 */

// #region The modal stack
/**
 * Which surface a frame renders. They form a chain rather than a pile: opening a review from inside
 * a ticket REPLACES the ticket rather than covering it, so one backdrop blur is ever composited, and
 * dismissing the review restores the ticket at the tab and scroll offset it was left at.
 */
export type TicketFrameKind = "ticket" | "review" | "file" | "picker" | "buy" | "dispute";

/** Open-time input for a frame. Live UI state lives in the stack's cache, not here. */
export interface TicketFrameInput {
	/** For a `review`/`file` frame: the submission tree path it was opened at. */
	path?: string[];
	/** For a `file` frame: which file in the unit to open on. */
	fileId?: string;
	/** The ticket the chain started from — a review frame still needs it to go back. */
	ticketId?: string;
	/**
	 * The ticket's `tkt-…` address, when it has one — what the global deep-link host writes into the
	 * URL as `?tkv=` while this frame is on top. Absent on a draft being composed and on an
	 * optimistic row awaiting the server, which is exactly why those are never linkable: the host
	 * withholds the parameter rather than inventing an address.
	 */
	slug?: string;
	/**
	 * `true` when the frame was opened by the deep-link host on a page that holds no board of its own,
	 * so the HOST renders it from the page it fetched. A board or timeline island renders only frames
	 * WITHOUT this flag — one frame, one renderer, never two modals for one chain.
	 */
	standalone?: boolean;
	/**
	 * `create` when the frame is composing a ticket that does not exist yet.
	 *
	 * Carried on the frame rather than held beside the stack so the posture survives a review round
	 * trip with everything else — a chain restored into the wrong mode would offer Save on a ticket
	 * nobody has created.
	 */
	mode?: TicketMode;
	/**
	 * For a `dispute` frame (PROJECTS EX2): the case to read, or — absent — the stage whose money a new
	 * one would contest and where that money stands, as `finance.ticket_dispute_state` said.
	 */
	dispute?: {
		disputeId: string | null;
		stageId: string | null;
		window: "held" | "pending" | null;
		ticketTitle: string;
	};
}

/**
 * The board's single modal chain. Module-level because the board body, the ticket modal and the
 * review modal are the same hydration root but different component subtrees, and a chain that only
 * one of them can reach is not a chain.
 */
export const ticketStack = createModalStack<TicketFrameKind, TicketFrameInput>();
// #endregion

// #region File frames
/**
 * The input of a `file` frame pushed over `beneath`: it inherits the ticket, the browsed path and
 * the `standalone` posture, so the host that drew the frame beneath draws the preview too.
 */
export function ticketFileInput(
	beneath: TicketFrameInput | null | undefined,
	fileId: string,
): TicketFrameInput {
	const input: TicketFrameInput = { fileId };
	if (beneath?.ticketId) input.ticketId = beneath.ticketId;
	if (beneath?.slug) input.slug = beneath.slug;
	if (beneath?.path) input.path = [...beneath.path];
	if (beneath?.standalone) input.standalone = true;
	return input;
}

/**
 * The frame whose address the URL carries: the nearest frame under any file, picker or buy frames. None
 * writes the URL, so `?tkv=` (or a review's own address) stays while a preview, the picker or Buy Now
 * shows.
 */
export function addressingFrame<K extends string, I>(
	frames: readonly ModalFrame<K, I>[],
): ModalFrame<K, I> | null {
	for (let i = frames.length - 1; i >= 0; i--) {
		const k = frames[i].kind;
		if (k !== "file" && k !== "picker" && k !== "buy" && k !== "dispute") return frames[i];
	}
	return null;
}

const fileHosts = { board: 0, standalone: 0 };

/**
 * Declare that this island renders `file` and `picker` frames for chains of the given posture (board
 * or timeline: `false`; the deep-link host: `true`). Returns the release.
 */
export function registerTicketFileHost(standalone: boolean): () => void {
	const key = standalone ? "standalone" : "board";
	fileHosts[key]++;
	let live = true;
	return () => {
		if (!live) return;
		live = false;
		fileHosts[key]--;
	};
}

/** Whether a mounted host renders `file` frames over a ticket of this posture. */
export function ticketFileHosted(standalone: boolean): boolean {
	return fileHosts[standalone ? "standalone" : "board"] > 0;
}

/**
 * Open a file from inside the ticket chain as a `file` frame that replaces the frame on top.
 * Returns `false` (and opens nothing) when no frame is open or no host renders file frames for it,
 * so the caller can fall back to a new tab.
 */
export function openTicketFile(files: readonly AssetItem[], fileId: string): boolean {
	const top = ticketStack.top.peek();
	if (!top || !ticketFileHosted(top.input?.standalone === true)) return false;
	openFileFrame(ticketStack, "file", ticketFileInput(top.input, fileId), files, fileId);
	return true;
}
// #endregion

// #region Buy frames
/**
 * Replace the ticket with Buy Now (§B.10.9 — a second modal replaces the first). The `buy` frame carries
 * the ticket's address so `?tkv=` stays; the Buy Now modal itself is the frame's one surface, and its
 * host pops the frame when it closes. Refuses unless a ticket is on top.
 */
export function pushTicketBuy(): boolean {
	const top = ticketStack.top.peek();
	if (!top || top.kind !== "ticket") return false;
	const input: TicketFrameInput = {};
	if (top.input?.ticketId) input.ticketId = top.input.ticketId;
	if (top.input?.slug) input.slug = top.input.slug;
	if (top.input?.standalone) input.standalone = true;
	ticketStack.push("buy", "buy-now", input);
	return true;
}
// #endregion

/**
 * Replace the ticket with its dispute (PROJECTS EX2; §B.10.9 — a second modal replaces the first): the
 * case dialog, or the form that raises one, is the frame's one surface, and closing it goes back to the
 * ticket. It carries the ticket's address so `?tkv=` stays. Refuses unless a ticket is on top.
 */
export function pushTicketDispute(dispute: NonNullable<TicketFrameInput["dispute"]>): boolean {
	const top = ticketStack.top.peek();
	if (!top || top.kind !== "ticket") return false;
	const input: TicketFrameInput = { dispute };
	if (top.input?.ticketId) input.ticketId = top.input.ticketId;
	if (top.input?.slug) input.slug = top.input.slug;
	if (top.input?.standalone) input.standalone = true;
	ticketStack.push("dispute", "dispute", input);
	return true;
}
// #endregion

// #region Picker frames
/** The Asset Picker routing key for a ticket's attachments. */
export const TICKET_PICKER_ID = "ticket-attachments";

/** The trigger a ticket frame records when it opens the picker, for focus return to "From library". */
export const TICKET_LIBRARY_TRIGGER = "control:library";

/**
 * Replace the ticket with the library picker. Refuses (returns `false`) unless that ticket is the top
 * frame and a mounted host renders picker frames for it. The picker inherits the ticket's address,
 * so hosts and capability-loss guards still resolve the ticket while it shows.
 */
export function pushTicketPicker(ticketUid: number): boolean {
	const top = ticketStack.top.peek();
	if (!top || top.uid !== ticketUid || top.kind !== "ticket") return false;
	if (!ticketFileHosted(top.input?.standalone === true)) return false;
	const input: TicketFrameInput = {};
	if (top.input?.ticketId) input.ticketId = top.input.ticketId;
	if (top.input?.slug) input.slug = top.input.slug;
	if (top.input?.standalone) input.standalone = true;
	if (top.input?.mode) input.mode = top.input.mode;
	ticketStack.write(ticketUid, FILE_FRAME_TRIGGER, TICKET_LIBRARY_TRIGGER);
	ticketStack.push("picker", TICKET_PICKER_ID, input);
	return true;
}
// #endregion

// #region Tabs
/** The View Ticket modal's left-hand tabs, in order. History is pinned last and icon-only. */
export type TicketTab =
	| "details"
	| "submissions"
	| "stages"
	| "timeline"
	| "finances"
	| "attachments"
	| "history";

/** One tab as the strip renders it. */
export interface TicketTabSpec {
	key: TicketTab;
	label: string;
	icon: IconName;
	/** A count worth surfacing on the trigger, or `null` when the tab is not a collection. */
	count: number | null;
	/**
	 * Whether the trigger drops its label and shows only its glyph. History is the one — it is an
	 * archive rather than a working view, so it sits apart at the far end (§B.6 icon-first).
	 */
	iconOnly: boolean;
}

/** Which job the modal is doing. One surface, two postures — never two components. */
export type TicketMode = "create" | "view";

/**
 * Whether the stages of a ticket being CREATED are composed in the side pane beside its details —
 * true exactly when the side pane exists (wide enough to show one). Then the Stages tab is not
 * offered: the pane IS that surface, moved beside the brief, never duplicated (§D.7.4).
 */
export function stagesInPane(mode: TicketMode, wide: boolean): boolean {
	return mode === "create" && wide;
}

/**
 * The tab strip for a ticket.
 *
 * On a SAVED ticket every tab is always present: one with no attachments still HAS an attachments
 * tab, because its emptiness is a fact about the ticket the viewer came to learn, and a strip whose
 * tabs appear and vanish per ticket cannot be navigated by memory.
 *
 * A ticket being CREATED is the one exception, and not for tidiness. Submissions and History are
 * archives of things that have happened, and nothing has happened to a ticket that does not exist
 * yet — an empty archive on a new ticket would not be reporting emptiness, it would be inviting the
 * reader to wonder what they had missed. Its stages are composed in the side pane beside the details
 * when there is room for one ({@link stagesInPane}), so the Stages tab is offered only without it.
 *
 * The Timeline tab is the other exception, and it is decided by the ENGAGEMENT rather than the ticket:
 * a Task's ticket has one stage, so its timeline would be one bar beside the ticket's own due date.
 * See {@link boardHasTimeline}.
 */
export function ticketTabs(
	card: BoardCard,
	mode: TicketMode = "view",
	hasTimeline = true,
	wide = true,
): TicketTabSpec[] {
	const tabs: TicketTabSpec[] = [
		{ key: "details", label: "Details", icon: "document", count: null, iconOnly: false },
	];
	if (mode === "view") {
		tabs.push({
			key: "submissions",
			label: "Submissions",
			icon: "submission",
			count: countUnits(card.submissions),
			iconOnly: false,
		});
	}
	if (!stagesInPane(mode, wide)) {
		tabs.push(
			{ key: "stages", label: "Stages", icon: "stages", count: card.stages.length, iconOnly: false },
		);
	}
	if (hasTimeline) {
		// The same stages on a time axis: which of them is scheduled when, and where the ticket's own
		// claim-to-deadline sits against them. Present in create mode too — a stage's window is a fact
		// about the stage, and choosing stages is when a client wants to see one.
		tabs.push({
			key: "timeline",
			label: "Timeline",
			icon: "timeline",
			count: null,
			iconOnly: false,
		});
	}
	// A personal project's ticket (Decision #192) has no money to show.
	if (!card.personal) {
		tabs.push({ key: "finances", label: "Finances", icon: "wallet", count: null, iconOnly: false });
	}
	tabs.push(
		{
			key: "attachments",
			label: "Attachments",
			icon: "attachment",
			count: card.attachments.length,
			iconOnly: false,
		},
	);
	if (mode === "view") {
		tabs.push({ key: "history", label: "History", icon: "history", count: null, iconOnly: true });
	}
	return tabs;
}

/**
 * Whether the tickets on a board get a Timeline tab — false exactly on a Task, which has no time axis
 * to draw (`isTaskProject`). Asked of the BOARD, because the ticket alone cannot say which engagement
 * type it belongs to, and every host that mounts the modal already holds the board it came from.
 */
export function boardHasTimeline(page: Pick<BoardPage, "format" | "structure">): boolean {
	return !isTaskProject(page.format, page.structure);
}

/**
 * Whether the engagement a board came from has a project board (`/board`) — a pipeline only
 * (`LANE_VIEW_MATRIX`). The ticket's Copy link points there from off the engagement, and at the
 * engagement itself where this is false.
 */
export function boardHasBoard(page: Pick<BoardPage, "format" | "structure">): boolean {
	return laneHasView(engagementArchetype(page.format, page.structure), "board");
}

/**
 * Whether a tab hosts a side panel, and what that panel is for.
 *
 * On a saved ticket only two do, and they answer different questions: Details is being READ, so the
 * panel carries the recent activity that gives it context; Stages is being WORKED, so the panel
 * carries the stage the reader has selected. A ticket being CREATED has no activity to show, so its
 * Details tab carries the stage `composer` instead — which stages the ticket needs and each one's
 * settings, beside the brief they are priced against. Everywhere else the content is the whole point
 * — a submissions tree, a breakdown table, a file grid — and a persistent column beside it would be
 * taking width from the thing the reader opened the tab for.
 *
 * `wide` is false where the modal has no room for a side panel at all; the stages are then worked
 * inside the Stages tab itself, the inspector included.
 */
export type TicketPanelKind = "activity" | "stage" | "composer" | null;

export function panelFor(tab: TicketTab, mode: TicketMode = "view", wide = true): TicketPanelKind {
	if (!wide) return null;
	if (mode === "create") return tab === "details" ? "composer" : null;
	if (tab === "details") return "activity";
	if (tab === "stages") return "stage";
	return null;
}
// #endregion

// #region Submission projections (ticket-scoped)
/** Every `unit` node under a tree, depth-first. */
export function submissionUnits(tree: readonly SubmissionTreeNode[]): SubmissionTreeNode[] {
	const out: SubmissionTreeNode[] = [];
	const walk = (nodes: readonly SubmissionTreeNode[]) => {
		for (const n of nodes) {
			if (n.kind === "unit") out.push(n);
			else walk(n.children);
		}
	};
	walk(tree);
	return out;
}

/** How many submissions have been made against the ticket. */
export function countUnits(tree: readonly SubmissionTreeNode[]): number {
	return submissionUnits(tree).length;
}

/** Resolve the node a segment path addresses; `null` for the root or an unknown segment. */
export function nodeAtPath(
	tree: readonly SubmissionTreeNode[],
	path: readonly string[],
): SubmissionTreeNode | null {
	let nodes: readonly SubmissionTreeNode[] = tree;
	let found: SubmissionTreeNode | null = null;
	for (const segment of path) {
		const next = nodes.find((n) => n.segment === segment);
		if (!next) return found;
		found = next;
		nodes = next.children;
	}
	return found;
}

/** The direct children of the node a path addresses (the roots at the ticket's own root). */
export function childrenAtPath(
	tree: readonly SubmissionTreeNode[],
	path: readonly string[],
): SubmissionTreeNode[] {
	const node = nodeAtPath(tree, path);
	return node ? node.children : [...tree];
}

/** The files delivered under one node, addressed by its path. */
export function filesAtPath(card: BoardCard, path: readonly string[]): FileItem[] {
	const match = card.submissionFiles.find(
		(f) => f.path.length === path.length && f.path.every((s, i) => s === path[i]),
	);
	return match ? match.files : [];
}

/**
 * The path of the FIRST unit at or under a node — what "open this submission" resolves to when the
 * viewer clicks a stage or a submitter rather than a unit itself.
 */
export function firstUnitUnder(
	tree: readonly SubmissionTreeNode[],
	path: readonly string[],
): string[] {
	const start = nodeAtPath(tree, path);
	if (start?.kind === "unit") return [...path];
	const walk = (nodes: readonly SubmissionTreeNode[], prefix: string[]): string[] | null => {
		for (const n of nodes) {
			const next = [...prefix, n.segment];
			if (n.kind === "unit") return next;
			const deeper = walk(n.children, next);
			if (deeper) return deeper;
		}
		return null;
	};
	return walk(start ? start.children : tree, [...path]) ?? [...path];
}

/**
 * The canonical deep link for a submission unit inside a ticket:
 * `/projects/{projectSlug}/submissions/{stg-…}/{handle}/{number}` (Decision #338, ruling P7). A stage
 * alone is `[stg-…]`; a uuid segment is a 404 (#88), so a caller holding a stage id maps it to the
 * stage's slug first.
 *
 * The ticket's own tree is built stage → submitter → unit precisely so a node path IS this URL's
 * tail — the ticket modal and the Submissions explorer address the same node the same way, and
 * neither has to translate for the other.
 */
export function ticketSubmissionHref(
	projectId: string,
	path: readonly string[],
	opts: { review?: boolean } = {},
): string {
	const base = `/projects/${encodeURIComponent(projectId)}/submissions`;
	const url = path.length === 0
		? base
		: `${base}/${path.map((s) => encodeURIComponent(s)).join("/")}`;
	// The marker is what makes a copied review link REOPEN the review rather than merely land on the
	// submission. A bare deep link stays a navigation — auto-opening a modal on every arrival would
	// hijack a viewer who only wanted to look at the files.
	return opts.review ? `${url}${REVIEW_PARAM}` : url;
}

/**
 * A stage's own node in the Submissions explorer, where a new submission against it starts. The stage
 * is addressed by its `stg-…` slug (#88): `stageId` is looked up in the board's stage list, and a stage
 * the list does not hold opens the explorer's root rather than a uuid address that would 404.
 */
export function stageSubmissionsHref(
	projectId: string,
	stageId: string,
	stages: readonly { id: string; slug: string }[],
): string {
	const stage = stages.find((s) => s.id === stageId);
	return ticketSubmissionHref(projectId, stage ? [stage.slug] : []);
}

/** The query marker that asks the Submissions explorer to open its review workspace on arrival. */
export const REVIEW_PARAM = "?review=1";

/** Whether a location's search string carries the review marker. */
export function wantsReview(search: string): boolean {
	return new URLSearchParams(search).get("review") === "1";
}

/**
 * `href` (`pathname + search [+ hash]`) without the review marker, every other parameter (`tkv`
 * included) and the hash kept as they were — what the explorer writes once it has opened the review
 * the marker asked for.
 */
export function withoutReviewParam(href: string): string {
	const hashAt = href.indexOf("#");
	const hash = hashAt >= 0 ? href.slice(hashAt) : "";
	const beforeHash = hashAt >= 0 ? href.slice(0, hashAt) : href;
	const queryAt = beforeHash.indexOf("?");
	if (queryAt < 0) return href;
	const params = new URLSearchParams(beforeHash.slice(queryAt + 1));
	params.delete("review");
	const search = params.toString();
	return `${beforeHash.slice(0, queryAt)}${search ? `?${search}` : ""}${hash}`;
}

/**
 * Build the review projection for a unit from the ticket's own data.
 *
 * Deliberately assembled client-side rather than fetched: every fact the review workspace needs
 * about the stage and the ticket is already on the card the viewer is looking at, and a second read
 * would introduce a window in which the modal and the ticket behind it disagree about the same
 * submission. `null` when the path does not resolve to a unit.
 */
export function reviewForPath(
	card: BoardCard,
	path: readonly string[],
): SubmissionReview | null {
	const unit = nodeAtPath(card.submissions, path);
	if (!unit || unit.kind !== "unit") return null;

	// A unit's path is [stage, submitter, unit] — the stage is its first segment.
	const stageRef = card.stages.find((s) => s.stageId === path[0]) ?? null;
	const submitterNode = nodeAtPath(card.submissions, path.slice(0, 2));
	const submitter = submitterNode ?? unit;
	const files = filesAtPath(card, path);

	return {
		unit: {
			// The ticket's own tree is the board's projection (empty on the live path, whose tree is the
			// explorer's), so its unit is named by its own segment.
			id: unit.segment,
			path: [...path],
			name: unit.label,
			kind: "custom",
			status: unit.status ?? "pending_review",
			submitter: {
				id: submitter.handle ?? submitter.label,
				name: submitter.label,
				avatar: submitter.avatar ?? null,
				handle: submitter.handle ?? null,
			},
			stageId: stageRef?.stageId ?? null,
			stageName: stageRef?.name ?? null,
			ticketId: card.id,
			ticketTitle: card.title,
			createdAt: card.updatedAt,
			dateLabel: card.dateLabel,
			fileCount: files.length,
			noteCount: 0,
			paidRevision: false,
		},
		stageName: stageRef?.name ?? null,
		stageStatus: stageRef?.status ?? null,
		stageSummary: stageRef?.brief ||
			"No brief was written for this stage on this ticket.",
		ticketTitle: card.title,
		ticketSummary: card.description ??
			"This ticket has no description yet.",
		notes: [],
		// The board card carries no revision terms; the submissions page's review does (Decision #167).
		revisions: null,
	};
}
// #endregion

// #region Footer figures
/**
 * The two money figures the footer leads with.
 *
 * They are lifted out of the badge row deliberately. What a ticket costs and what it has actually
 * cost so far are the two facts a client checks before every decision on this surface, and a
 * currency figure sitting in a row of counts reads as one more count. `spent` is what has genuinely
 * left the client — settled releases and fees, never a held escrow, which is the client's own money
 * ring-fenced against work nobody has accepted yet.
 */
export interface TicketMoney {
	/** The client's whole cost with the service fee in it; the agreed price to everyone else. */
	totalCents: number | null;
	/** The service fee inside the total, formatted; `null` when there is none or the reader is not the client. */
	serviceFeeLabel: string | null;
	/** Pre-formatted total; `null` when no selected stage is priced (never "$0"). */
	totalLabel: string | null;
	spentCents: number;
	spentLabel: string;
	/** `0`–`1` — how much of the price has settled; `null` when there is no price to be a share of. */
	spentShare: number | null;
}

export function ticketMoney(card: BoardCard, payer = false): TicketMoney {
	const spentCents = ticketSpentCents(card.payments);
	const serviceFee = payer ? ticketServiceFeeCents(card) : 0;
	const totalCents = card.budgetCents === null ? null : card.budgetCents + serviceFee;
	return {
		totalCents,
		serviceFeeLabel: totalCents !== null && serviceFee > 0
			? formatTicketMoney(serviceFee, card.currency)
			: null,
		totalLabel: totalCents === null ? null : formatTicketMoney(totalCents, card.currency),
		spentCents,
		spentLabel: formatTicketMoney(spentCents, card.currency),
		spentShare: totalCents === null || totalCents === 0
			? null
			: Math.min(1, spentCents / totalCents),
	};
}

/**
 * The client's service fee across a ticket's priced stages: each stage is its own hold, so each carries
 * its own fee under its own cap.
 */
export function ticketServiceFeeCents(card: Pick<BoardCard, "stages" | "currency">): number {
	return card.stages.reduce(
		(sum, s) => sum + (s.costCents === null ? 0 : clientFeeFor(s.costCents, card.currency)),
		0,
	);
}

/** One icon-first metric badge in the modal footer, after the money. */
export interface TicketMetric {
	key: "submissions" | "updates" | "stages" | "attachments";
	icon: IconName;
	/** The figure itself — the badge's whole content beside the glyph. */
	value: string;
	/** What it counts, for the accessible name and the tooltip. */
	label: string;
	/** The tab clicking it opens; `null` for a read-only figure. */
	target: TicketTab | null;
	/** Whether the figure is currently non-zero and worth drawing attention to. */
	active: boolean;
}

/**
 * The footer's badges, in a fixed order so their positions are learnable. Money is NOT among them —
 * it leads the footer as its own pair of figures ({@link ticketMoney}).
 *
 * `mode` filters the same way the tab strip does: a badge that opens a tab which does not exist on a
 * ticket being created would be a control that cannot be used — so with the stages composed in the
 * side pane the stage count is a figure, not a way in.
 */
export function ticketMetrics(
	card: BoardCard,
	mode: TicketMode = "view",
	wide = true,
): TicketMetric[] {
	const submissions = countUnits(card.submissions);
	const out: TicketMetric[] = [
		{
			key: "stages",
			icon: "stages",
			value: String(card.stages.length),
			label: `${card.stages.length} ${card.stages.length === 1 ? "stage" : "stages"}`,
			target: stagesInPane(mode, wide) ? null : "stages",
			active: card.stages.length > 0,
		},
		{
			key: "attachments",
			icon: "attachment",
			value: String(card.attachments.length),
			label: `${card.attachments.length} ${
				card.attachments.length === 1 ? "attachment" : "attachments"
			}`,
			target: "attachments",
			active: card.attachments.length > 0,
		},
	];
	if (mode === "view") {
		out.unshift({
			key: "submissions",
			icon: "submission",
			value: String(submissions),
			label: `${submissions} ${submissions === 1 ? "submission" : "submissions"}`,
			target: "submissions",
			active: submissions > 0,
		});
		out.push({
			key: "updates",
			icon: "history",
			value: String(card.unreadCount),
			label: `${card.unreadCount} unread ${card.unreadCount === 1 ? "update" : "updates"}`,
			target: "history",
			active: card.unreadCount > 0,
		});
	}
	return out;
}
// #endregion

// #region Stage resolution (for the right panel, the Stages tab and the pipeline editor)
/** A ticket stage joined to the live board stage, with its band, price and capacity resolved. */
export interface TicketStageView {
	ref: TicketStageRef;
	/** The engagement's own record of the stage; `null` when it has since been removed. */
	stage: BoardStageRef | null;
	/** Position in the ticket's own order. */
	index: number;
	/** 0-based execution band — stages sharing a band start together. */
	band: number;
	/** Whether this stage opens its band (the numbered step) or continues one. */
	opensBand: boolean;
	/** Cost in minor units at the captured rate and the chosen difficulty; `null` when unpriced. */
	costCents: number | null;
	/** The $W_i$ this stage consumes at the chosen multiplier. */
	workload: number;
}

/**
 * Join a ticket's stage refs to the board's live stage records, in the ticket's own order, with
 * execution bands and money resolved.
 *
 * The ticket's captured facts (brief, intensity, tasks, base rate) always win; the live record
 * supplies only what the ticket never captured — the roster, the routing, the cap, the weight. Cost
 * is RE-DERIVED from the captured base rate rather than read off the stored figure, for the same
 * reason the Finances tab re-derives it: a surface that edits the intensity must re-price in the
 * same breath, and a stored total that lags the control the reader just moved is worse than no
 * total at all.
 */
export function resolveTicketStages(
	card: BoardCard,
	stages: readonly BoardStageRef[],
): TicketStageView[] {
	const byId = new Map(stages.map((s) => [s.id, s]));
	const ordered = [...card.stages].sort((a, b) => a.order - b.order);
	const bands = executionBands(ordered);
	const bandOf = new Map<string, number>();
	bands.forEach((band, i) => band.forEach((s) => bandOf.set(s.stageId, i)));

	return ordered.map((ref, i) => {
		const band = bandOf.get(ref.stageId) ?? i;
		const stage = byId.get(ref.stageId) ?? null;
		const cost = stageCostCents(ref.unitPriceCents, ref.intensity, stage);
		return {
			ref,
			stage,
			index: i,
			band,
			opensBand: i === 0 || (bandOf.get(ordered[i - 1].stageId) ?? i - 1) !== band,
			costCents: cost ?? (ref.unitPriceCents === null ? ref.costCents : null),
			workload: workloadIntensity(ref.intensity),
		};
	});
}

/**
 * A stage the ticket does not run through yet, as the inspector reads it: `ref` is the configuration
 * it would join with, priced and weighted like an included stage, with no place in the order
 * (`index` and `band` are `-1`).
 */
export function availableStageView(ref: TicketStageRef, stage: BoardStageRef): TicketStageView {
	return {
		ref,
		stage,
		index: -1,
		band: -1,
		opensBand: true,
		costCents: stageCostCents(ref.unitPriceCents, ref.intensity, stage),
		workload: workloadIntensity(ref.intensity),
	};
}

/**
 * Which stages are ACTIVE for this ticket — the ones a submission would go against right now.
 *
 * The ticket's status decides it, not the stage's: a claimed ticket is being worked in the stage it
 * currently sits in, and everything before that is done. A ticket that has not been routed to a
 * stage yet has no active stage, and a completed one has none either.
 */
export function activeStagesFor(card: BoardCard): TicketStageRef[] {
	if (card.status === "completed" || card.status === "cancelled") return [];
	const ordered = [...card.stages].sort((a, b) => a.order - b.order);
	if (card.stageId) {
		const current = ordered.find((s) => s.stageId === card.stageId);
		if (!current) return ordered.slice(0, 1);
		// Everything in the same execution band is running at the same time, so all of it is active.
		const bands = executionBands(ordered);
		return bands.find((b) => b.some((s) => s.stageId === current.stageId)) ?? [current];
	}
	return [];
}
// #endregion

// #region Labels
/** `×0.75` — the price multiplier as ARITHMETIC, for the Finances tab. Never a badge label. */
export function multiplierLabel(multiplier: number): string {
	if (Number.isInteger(multiplier)) return `×${multiplier}`;
	return `×${multiplier.toFixed(2).replace(/0+$/, "")}`;
}
// #endregion
