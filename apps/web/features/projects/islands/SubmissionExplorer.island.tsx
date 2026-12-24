import type { JSX } from "preact";
import { type Signal, untracked, useComputed, useSignal, useSignalEffect } from "@preact/signals";
import { useMemo, useRef } from "preact/hooks";
import "../styles/fx-toolbar.css";
import "../styles/file-explorer.css";
import "../styles/submission-explorer.css";
import "../styles/submission-review.css";
import "../styles/submission-actions.css";
import "../styles/file-card.css";
import "../styles/submission-card.css";
import "../styles/attachment-modal.css";
import { MetaLine, VirtualGrid } from "@projective/ui/display";
import { createModalStack } from "@projective/ui/overlay";
import { InlineNotice, Message, useSkeletonGate } from "@projective/ui/feedback";
import { FilesFrame } from "@features/files/components/FilesFrame.tsx";
import { OFFLINE_NOTICE_TEXT } from "@web/utils/offline.ts";
import { useOfflineStall } from "@web/utils/use-offline-stall.ts";
import AssetPicker from "@web/features/files/islands/AssetPicker.island.tsx";
import type {
	AssetItem,
	FileItem,
	FileKind,
	FileSortDir,
	FileSortKey,
	PaidRevisionRaised,
	SubmissionCrumb,
	SubmissionListPage,
	SubmissionReview,
	SubmissionReviewDecision,
	SubmissionStatus,
	SubmissionTicketOption,
	SubmissionTreeNode,
	SubmissionUnit,
} from "../types/projects-types.ts";
import { ticketHref } from "../types/projects-types.ts";
import { SubmissionsService } from "../core/SubmissionsService.ts";
import { messageGroup } from "../core/file-model.ts";
import {
	explorerKinds,
	explorerQuery,
	explorerSortDir,
	explorerSortKey,
	explorerTitle,
	registerExplorer,
} from "../core/explorer-state.ts";
import {
	FILE_FRAME_TRIGGER,
	type FrameSnapshot,
	openFileFrame,
	seedFrame,
	snapshotFrame,
} from "../core/file-frame.ts";
import {
	acceptsText,
	ancestorKeys,
	childNodesAt,
	deliveryRefusal,
	NODE_ROW_HEIGHT,
	nodeAt,
	nodeShowsChildCards,
	submissionHref,
	submissionsBase,
} from "../core/submission-model.ts";
import {
	composerTickets,
	type DevSeamState,
	effectiveAutoApproveText,
	effectiveFormat,
	effectiveHasTasks,
	effectivePaidRevision,
	effectiveRevisions,
	effectiveUnitStatus,
	fulfilsTickets,
	readDevSeam,
	resolveViewer,
	resolveWorkflowActions,
	UNCLAIMED_SUBMISSION_MESSAGE,
	watchDevSeam,
} from "../core/submission-access.ts";
import {
	closeTasksPanel,
	setTasksAvailable,
	tasksPanelOpen,
} from "../core/submission-workspace.ts";
import {
	buildTaskChecklist,
	type TaskChecklist,
	toggleChecklistItem,
} from "../core/submission-tasks.ts";
import { wantsReview, withoutReviewParam } from "../core/ticket-view.ts";
import { useCtrlWheelZoom } from "@web/features/shell/hooks/useCtrlWheelZoom.ts";
import {
	displayZoom,
	filesZoom,
	gridColWidth,
	listRowHeight,
	listShowsThumbnails,
	viewMode,
} from "../core/view-state.ts";
import { ProjectSkeleton } from "../components/ProjectSkeletons.tsx";
import { FileCard } from "../components/FileCard.tsx";
import { FileTable } from "../components/FileTable.tsx";
import { FreelancerCard } from "../components/FreelancerCard.tsx";
import { SubmissionCard } from "../components/SubmissionCard.tsx";
import { SubmissionNodeList } from "../components/SubmissionNodeList.tsx";
import { ROOT_KEY, SubmissionTree } from "../components/SubmissionTree.tsx";
import { SubmissionBreadcrumbs } from "../components/SubmissionBreadcrumbs.tsx";
import { SubmissionActionBar } from "../components/SubmissionActionBar.tsx";
import { FileFrame } from "../components/FileFrame.tsx";
import { REVIEW_FRAME_KEYS, SubmissionReviewModal } from "../components/SubmissionReviewModal.tsx";
import { ApproveStageDialog } from "../components/ApproveStageDialog.tsx";
import { FairExitDialog } from "../components/FairExitDialog.tsx";
import { PaidRevisionPayDialog } from "../components/PaidRevisionPayDialog.tsx";
import { SettlementService, submissionIdOf } from "../core/SettlementService.ts";
import BuyNowModal from "@features/checkout/islands/BuyNowModal.island.tsx";
import { buyNowOpen, requestBuyNow } from "@features/checkout/core/buy-now-state.ts";
import {
	CreateSubmissionModal,
	type CreateSubmissionPayload,
} from "../components/CreateSubmissionModal.tsx";
import { PRESUBMIT_LIBRARY_TRIGGER, PreSubmitModal } from "../components/PreSubmitModal.tsx";
import { TasksPanel } from "../components/TasksPanel.tsx";
import { ExplorerToolbar } from "../components/ExplorerToolbar.tsx";
import ReportButton from "@features/reports/islands/ReportButton.island.tsx";
import { canReport } from "@features/reports/core/report-form.ts";

/**
 * SubmissionExplorer — the Submissions workspace: the single island the `/submissions` routes mount. It
 * is the File Explorer canvas plus a full-height navigation TREE (left, single vertical hairline) and an
 * interactive BREADCRUMBS bar; the grid⇄list presentation is selected by the shared {@link viewMode} (no
 * toggle button) and both viewports are window-virtualized.
 *
 * On top of the read surface it owns the full role-sensitive submission workflow (root task §2–§6): the
 * effective viewer + submission state are resolved from the real SSR data layered with the (dev-only)
 * Context Switcher overrides ({@link resolveViewer}), so every control live-updates when the developer
 * flips a persona/state (§7). A freelancer's tree/files are isolated to their OWN submissions server-side
 * (an `asFreelancer` refetch on a persona flip). The crumb-bar hosts the action state machine
 * ({@link SubmissionActionBar}) — Review · Create · Upload/Delete/Submit · status badge — and the modals
 * those fire; the footer's Tasks toggle reveals the {@link TasksPanel}, whose checklist is shared with the
 * freelancer's Pre-Submit modal. All transitions are optimistic — persistence lands with the backend.
 */
export interface SubmissionExplorerProps {
	scope: "channel" | "project";
	projectId: string;
	/** The channel id in channel scope; unused in project scope. */
	channelId?: string;
	initial: SubmissionListPage | null;
	/**
	 * The title of the ticket this project was spun off from, when the viewer is its client
	 * (`copyBackTicketOf`, Decision #679): an accepted unit then offers "Copy to ticket". `null` hides it.
	 */
	sourceTicket?: string | null;
}

const GRID_GAP = 16;
const CARD_META = 62;
/** Placeholder extent floor/ceiling — enough to fill a viewport without drawing a whole corpus. */
const SKELETON_MIN = 8;
const SKELETON_MAX = 24;

/**
 * The explorer's own modal chain. The preview, the review workspace, the pre-submit review and the
 * Asset Picker render only as its top frame, so a preview opened from a review, or the picker opened
 * from the pre-submit review, REPLACES that modal (one scrim) and dismissing it restores the modal
 * with its state.
 */
type ExplorerModal = "review" | "file" | "presubmit" | "picker";

/** The Asset Picker routing key for the pre-submit review's library picks. */
const PRESUBMIT_PICKER_ID = "presubmit-library";

// #region Workspace view (zoom-reactive body)
interface WorkspaceViewProps {
	items: FileItem[];
	/** The current node's child nodes to render as drill-down cards (Part 3); empty when showing files. */
	nodes: SubmissionTreeNode[];
	/** Whether to render child-node cards (Freelancers/Submissions) instead of the file grid. */
	showNodes: boolean;
	isEmpty: boolean;
	hasFilters: boolean;
	sortKey: Signal<string>;
	sortDir: Signal<FileSortDir>;
	onSort: (key: FileSortKey) => void;
	onOpen: (file: AssetItem) => void;
	onOpenNode: (node: SubmissionTreeNode) => void;
	onReachEnd: () => void;
	loadingMore: boolean;
	/** A unit card's auto-approve words, the dev `autoApprove` axis applied (Decision #599). */
	clockText: (node: SubmissionTreeNode) => string | null;
	/** A refine has been pending long enough to be worth drawing (the delay gate, not the raw flag). */
	loading: boolean;
	/** How many placeholders to draw — the outgoing item count, so a refine redraws at that extent. */
	skeletonCount: number;
}

/** Dispatch a child node to its card by kind (submitter → Freelancer, otherwise Submission/stage/dir). */
function nodeCard(
	node: SubmissionTreeNode,
	onOpen: (n: SubmissionTreeNode) => void,
	clockText: (n: SubmissionTreeNode) => string | null,
): JSX.Element {
	return node.kind === "submitter"
		? <FreelancerCard node={node} onOpen={onOpen} />
		: <SubmissionCard node={node} onOpen={onOpen} clockText={clockText(node)} />;
}

/**
 * The loading placeholder, resolved through the SAME two branches the real body is
 * ({@link showNodes} then {@link viewMode}) and configured from the same expressions — so whichever
 * viewport is about to render, the placeholder standing in for it occupies an identical box.
 */
function workspaceSkeleton(p: WorkspaceViewProps): JSX.Element {
	if (viewMode.value === "grid") {
		// Node cards and file cards share the VirtualGrid parameters AND the 62px meta strip, so one
		// grid placeholder is exact for both.
		return (
			<ProjectSkeleton
				shape="grid"
				label="Loading submissions…"
				count={p.skeletonCount}
				colWidth={gridColWidth(displayZoom.value)}
				gap={GRID_GAP}
				metaHeight={CARD_META}
			/>
		);
	}
	if (p.showNodes) {
		return (
			<ProjectSkeleton
				shape="node-list"
				label="Loading submissions…"
				count={p.skeletonCount}
				rowHeight={NODE_ROW_HEIGHT}
			/>
		);
	}
	return (
		<ProjectSkeleton
			shape="list"
			label="Loading submissions…"
			count={p.skeletonCount}
			rowHeight={listRowHeight(displayZoom.value)}
			thumbnails={listShowsThumbnails(displayZoom.value)}
		/>
	);
}

function WorkspaceView(p: WorkspaceViewProps): JSX.Element {
	if (p.loading) return workspaceSkeleton(p);

	// Drill-down mode: the current node's children are shown as navigable cards / rows.
	if (p.showNodes) {
		if (p.nodes.length === 0) {
			return (
				<div class="fx-empty" role="status">
					<p class="fx-empty__title">Nothing submitted yet</p>
					<p class="fx-empty__note">
						{p.hasFilters
							? "No submissions match the current search and filters."
							: "Freelancers who submit deliverables will appear here."}
					</p>
				</div>
			);
		}
		if (viewMode.value === "grid") {
			return (
				<VirtualGrid
					items={p.nodes}
					minColWidth={gridColWidth(displayZoom.value)}
					fit="exact"
					rowHeight={(w) => w + CARD_META + GRID_GAP}
					gap={GRID_GAP}
					useWindow
					overscan={3}
					getItemKey={(n) => n.segment}
					aria-label="Submissions"
					itemTemplate={(n) => nodeCard(n, p.onOpenNode, p.clockText)}
				/>
			);
		}
		return <SubmissionNodeList nodes={p.nodes} onOpen={p.onOpenNode} />;
	}

	// Leaf mode: the node's deliverable files.
	if (p.isEmpty) {
		return (
			<div class="fx-empty" role="status">
				<p class="fx-empty__title">No files here</p>
				<p class="fx-empty__note">
					{p.hasFilters
						? "No files match the current search and filters."
						: "Deliverables submitted to this node will appear here."}
				</p>
			</div>
		);
	}
	if (viewMode.value === "grid") {
		return (
			<VirtualGrid
				items={p.items}
				minColWidth={gridColWidth(displayZoom.value)}
				fit="exact"
				rowHeight={(w) => w + CARD_META + GRID_GAP}
				gap={GRID_GAP}
				useWindow
				overscan={3}
				onReachEnd={p.onReachEnd}
				loading={p.loadingMore}
				getItemKey={(f) => f.id}
				aria-label="Submitted files"
				itemTemplate={(f) => <FileCard file={f} onOpen={p.onOpen} />}
			/>
		);
	}
	return (
		<FileTable
			items={p.items}
			sortKey={p.sortKey}
			sortDir={p.sortDir}
			onSort={p.onSort}
			onOpen={p.onOpen}
			onReachEnd={p.onReachEnd}
			loading={p.loadingMore}
		/>
	);
}
// #endregion

export default function SubmissionExplorer(props: SubmissionExplorerProps): JSX.Element {
	const { scope, projectId, channelId, initial } = props;
	const base = submissionsBase(scope, projectId, channelId);
	/** The stage this scope anchors deliveries to — scope-constant, so it is read once, not tracked. */
	const stageAnchor = initial?.stageId ?? null;

	// #region State
	const items = useSignal<FileItem[]>(initial?.items ?? []);
	// The navigation tree + root labelling are scope-constant (filter-independent counts) — set on reload.
	const tree = useSignal<SubmissionTreeNode[]>(initial?.tree ?? []);
	const rootLabel = initial?.scope === "channel" ? "Submissions" : "All stages";

	const path = useSignal<string[]>(initial?.path ?? []);
	/** In project scope, the stage the current path is inside, as the server resolved it (its uuid). */
	const pathStageId = useSignal<string | null>(initial?.stageId ?? null);
	/** The file types the anchored stage accepts, as stored; empty accepts any (Decision #799). */
	const acceptedKinds = useSignal<readonly string[]>(initial?.acceptedKinds ?? []);
	const breadcrumbs = useSignal<SubmissionCrumb[]>(initial?.breadcrumbs ?? []);
	const activeUnit = useSignal<SubmissionUnit | null>(initial?.activeUnit ?? null);
	const review = useSignal<SubmissionReview | null>(initial?.review ?? null);
	/** The viewer's open tickets in this scope — the Create Submission dropdown (read, not invented). */
	const pageTickets = useSignal<SubmissionTicketOption[]>(initial?.tickets ?? []);
	/** A paid revision's Buy Now is open from this review; its close re-reads the page. */
	const buyingRevision = useSignal(false);
	/** The raised round the pay dialog is paying for (Decision #199), with the address it was raised on. */
	const payingRound = useSignal<
		| {
			round: PaidRevisionRaised;
			stageId: string;
			submissionId: string;
			sellerName: string | null;
		}
		| null
	>(null);
	const payRoundOpen = useSignal(false);
	const cursor = useSignal<string | null>(initial?.nextCursor ?? null);
	const hasMore = useSignal<boolean>(initial?.hasMore ?? false);
	const total = useSignal<number>(initial?.total ?? 0);
	// Viewer identity + role — updated on every reload (an `asFreelancer` refetch flips them).
	const viewerId = useSignal<string>(initial?.viewerId ?? "viewer");
	const viewerIsClient = useSignal<boolean>(initial?.viewerIsClient ?? false);
	const projectTitle = initial?.projectTitle ?? "this project";
	const baseFormat = initial?.format ?? "pipeline";

	const expanded = useSignal<Set<string>>(
		new Set([ROOT_KEY, ...ancestorKeys(initial?.path ?? [])]),
	);

	// The query intent is shared with the header band, where it carries the toolbar on the project's own
	// Submissions route (Decision #317).
	const query = explorerQuery;
	const sortKey = explorerSortKey;
	const sortDir: Signal<FileSortDir> = explorerSortDir;
	const filterKinds = explorerKinds;

	const loading = useSignal(false);
	const loadingMore = useSignal(false);
	const modals = useMemo(() => createModalStack<ExplorerModal, undefined>(), []);
	/**
	 * The placeholder gate. `loading` still suppresses the empty state the moment a request starts;
	 * this only decides whether the wait has been long enough to draw, so the stubbed backend (which
	 * resolves within a tick) never strobes a skeleton on every debounced keystroke or tree click.
	 */
	const skeleton = useSkeletonGate();

	// The DEV Context Switcher override (null = the real session); tracked so capabilities live-update.
	const seam = useSignal<DevSeamState | null>(null);
	// The freelancer's in-progress, self-created draft submission (before it exists in the tree).
	/**
	 * The submission currently being assembled.
	 *
	 * `id` is null only while the row does not exist yet — the modal opens a placeholder before the
	 * create round-trips. Once the server answers, its id is held here, because "send this for review"
	 * has to name the draft it is sending: without an id the endpoint can only insert, and the same
	 * delivery is filed twice.
	 *
	 * `ticketId` is the ticket the draft was filed against. Sending names it again, because the send
	 * door refuses a submission with no ticket, and the draft just created is sent from its stage,
	 * where no unit is open to say which ticket it delivers (Decision #751 (c)).
	 */
	const localDraft = useSignal<
		{ id: string | null; name: string; status: SubmissionStatus; ticketId: string | null } | null
	>(null);
	// The shared stage/ticket task checklist (bound by both the Tasks panel and the Pre-Submit modal).
	const checklist = useSignal<TaskChecklist>(buildTaskChecklist(base, { hasTickets: true }));

	// Workflow modal / dialog visibility (the review and pre-submit review are frames of `modals`).
	const createOpen = useSignal(false);
	/**
	 * Deliverables picked from the freelancer's own library in the pre-submit review.
	 *
	 * Held HERE rather than inside the modal because this island owns what will be submitted: a modal
	 * that staged its own picks would show a file the submission does not contain, and the count in its
	 * summary would stop being a fact. Session-local and optimistic like every other write on this
	 * surface, pending `PROJECTS_BACKEND_LIVE`.
	 */
	const libraryPicks = useSignal<AssetItem[]>([]);
	/** A create/submit write is in flight — held so one press cannot become two submissions. */
	const workflowBusy = useSignal(false);
	/**
	 * Why the last create/submit did not land.
	 *
	 * Rendered in the sticky bar rather than as a toast: a refused delivery leaves the surface looking
	 * exactly as it did when it succeeded, so the statement has to stay on screen next to the control
	 * that produced it until the person dismisses it.
	 */
	const workflowError = useSignal<string | null>(null);
	/** What the last reviewer decision recorded, stated in the bar until dismissed. */
	const workflowNotice = useSignal<string | null>(null);
	/** A submission verdict is in flight — the review modal's decision controls are disabled. */
	const reviewBusy = useSignal(false);
	/** Why the last verdict did not land — shown inside the review modal, beside its controls. */
	const reviewError = useSignal<string | null>(null);
	/** The stage-approval confirmation's visibility (ConfirmDialog is signal-first). */
	const approveOpen = useSignal(false);
	/** A stage approval is in flight. */
	const approveBusy = useSignal(false);
	/** A copy-back to the source ticket is in flight (Decision #679). */
	const copyBusy = useSignal(false);
	/** Where the last copy-back landed, stated with a link to the ticket until dismissed. */
	const copied = useSignal<{ text: string; href: string | null } | null>(null);
	/** The Fair Exit confirmation's visibility; the dialog owns its own read and write (Decision #198). */
	const endStageOpen = useSignal(false);

	/** The workspace a dismissed review left (draft feedback), restored when that unit reopens. */
	const reviewDraft = useRef<{ unit: string; snapshot: FrameSnapshot } | null>(null);
	const reqId = useRef(0);
	const workspaceRef = useRef<HTMLDivElement>(null);
	// #endregion

	// #region Effective workflow (SSR baseline ⊕ dev override)
	const viewer = resolveViewer(viewerIsClient.value, seam.value);
	const format = effectiveFormat(baseFormat, seam.value);
	// The active submission: a real tree unit (dev status override applies) OR a self-created draft.
	const hasActiveUnit = activeUnit.value !== null || localDraft.value !== null;
	const effStatus: SubmissionStatus | null = activeUnit.value
		? effectiveUnitStatus(activeUnit.value.status, viewer, seam.value)
		: (localDraft.value ? localDraft.value.status : null);
	const scopeStageId = activeStageId();
	const workflow = resolveWorkflowActions({
		viewer,
		hasActiveUnit,
		effectiveStatus: effStatus,
		hasStage: scopeStageId !== null,
		spunOff: !!props.sourceTicket,
	});

	const rootCount = (tree.value ?? []).reduce((s, n) => s + n.fileCount, 0);
	// The active stage's name — a real stage crumb (the synthetic root crumb also carries kind "stage"
	// but a zero-length path, so it must be excluded).
	const currentStageName =
		breadcrumbs.value.find((c) => c.kind === "stage" && c.path.length > 0)?.label ?? null;
	const tickets = composerTickets(format, pageTickets.value, activeStageId()).picker;
	const revisions = effectiveRevisions(review.value?.revisions ?? null, seam.value);
	// The freelancer's side of a paid round (Decision #167): its escrow is held, so the work can start.
	const paidRoundOpen = viewer.isFreelancer && effStatus === "revision_requested" &&
		effectivePaidRevision(activeUnit.value?.paidRevision ?? false, seam.value);
	const draftName = localDraft.value?.name ?? activeUnit.value?.name ?? "Submission";
	// The ghosting auto-approve's words for the unit in view (Decision #599): the server's clock, or the
	// dev `autoApprove` stand-in. A draft the viewer is composing has none.
	const clockText = localDraft.value
		? null
		: effectiveAutoApproveText(activeUnit.value, seam.value);
	// What the stage takes, said to whoever is about to deliver on it.
	const accepts = acceptsText(acceptedKinds.value);
	const refusalOf = (file: AssetItem): string | null => deliveryRefusal(acceptedKinds.value, file);
	const cardClockText = (node: SubmissionTreeNode): string | null =>
		node.kind === "unit" ? effectiveAutoApproveText(node, seam.value) : null;
	// #endregion

	// #region Data loading
	/** The isolation flag to send: under a dev override, follow the simulated freelancer/reviewer role. */
	function asFreelancerParam(): boolean | undefined {
		return seam.value ? resolveViewer(viewerIsClient.value, seam.value).isFreelancer : undefined;
	}

	function baseParams(nextPath: string[], nextCursor: string | null) {
		return {
			projectId,
			channelId: scope === "channel" ? (channelId ?? null) : null,
			path: nextPath.length ? nextPath : undefined,
			// An empty key is the 3rd sort state ("none") — omit `sort` for the backend default order.
			sort: sortKey.value ? (sortKey.value as FileSortKey) : undefined,
			dir: sortDir.value,
			kinds: filterKinds.value.length ? (filterKinds.value as FileKind[]) : undefined,
			query: query.value || undefined,
			asFreelancer: asFreelancerParam(),
			cursor: nextCursor,
		};
	}

	async function reload(nextPath: string[]): Promise<void> {
		const my = ++reqId.current;
		loading.value = true;
		skeleton.begin();
		const res = await SubmissionsService.list(baseParams(nextPath, null));
		// A superseded request leaves both flags alone: the request that replaced it owns them, and
		// clearing here would drop the placeholder back to stale rows mid-flight.
		if (my !== reqId.current) return;
		loading.value = false;
		// Cleared BEFORE the payload check, so a failed refine surfaces its stale rows again rather
		// than leaving the placeholder up for the life of the page.
		skeleton.end();
		if (res.ok && res.data) {
			const page = res.data.page;
			items.value = page.items;
			tree.value = page.tree;
			breadcrumbs.value = page.breadcrumbs;
			activeUnit.value = page.activeUnit;
			review.value = page.review;
			pageTickets.value = page.tickets;
			cursor.value = page.nextCursor;
			hasMore.value = page.hasMore;
			total.value = page.total;
			viewerId.value = page.viewerId;
			viewerIsClient.value = page.viewerIsClient;
			pathStageId.value = page.stageId;
			acceptedKinds.value = page.acceptedKinds;
			// The server's resolved path. A segment that names nothing is a 404 (Decision #338, ruling
			// P7), which leaves the explorer where it was rather than on a shorter path.
			path.value = page.path;
		}
	}

	async function loadMore(): Promise<void> {
		if (
			loadingMore.value || stall.blocked.value || loading.value || !hasMore.value || !cursor.value
		) {
			return;
		}
		const my = reqId.current;
		loadingMore.value = true;
		const res = await SubmissionsService.list(baseParams(path.value, cursor.value));
		loadingMore.value = false;
		if (my !== reqId.current) return;
		if (res.ok && res.data) {
			items.value = [...items.value, ...res.data.page.items];
			cursor.value = res.data.page.nextCursor;
			hasMore.value = res.data.page.hasMore;
		}
		stall.settle(res.ok);
	}
	const stall = useOfflineStall(loadMore);
	// #endregion

	// #region Navigation (tree + breadcrumbs → refetch + pushState)
	function navigate(nextPath: string[], push = true): void {
		path.value = nextPath;
		expanded.value = new Set([ROOT_KEY, ...expanded.value, ...ancestorKeys(nextPath)]);
		if (push && typeof history !== "undefined") {
			history.pushState({ subm: nextPath }, "", submissionHref(base, nextPath));
		}
		void reload(nextPath);
	}

	function pathFromUrl(): string[] {
		if (typeof location === "undefined") return path.value;
		let rest = location.pathname;
		if (rest.startsWith(base)) rest = rest.slice(base.length);
		return rest.split("/").map((s) => s.trim()).filter(Boolean).map(decodeURIComponent);
	}
	// #endregion

	// #region Toolbar handlers
	// The toolbar — in the header band or above the grid — writes the shared intent and asks for a
	// re-read of the node in view through here; unmounting resets that intent.
	useSignalEffect(() => registerExplorer(() => void reload(path.peek())));

	// The header band titles the node in view; publishing the SSR node on mount is a no-op repaint.
	useSignalEffect(() => {
		explorerTitle.value = nodeAt(tree.value, path.value)?.label ?? rootLabel;
	});

	// 3-state single-column sort: asc → desc → none (multi-column sort stays disabled for Submissions).
	function applySort(key: FileSortKey): void {
		if (sortKey.value === key) {
			if (sortDir.value === "asc") sortDir.value = "desc";
			else sortKey.value = ""; // desc → none: clear the active column (default order)
		} else {
			sortKey.value = key;
			sortDir.value = "asc";
		}
		void reload(path.value);
	}
	// #endregion

	// #region Modal chain
	function open(file: AssetItem): void {
		const row = items.value.find((f) => f.id === file.id);
		if (!row) return;
		openFileFrame(modals, "file", undefined, messageGroup(items.value, row), row.id, "open");
	}
	/** Open a file of the review's selection as a frame that replaces the review. */
	function openFromReview(fileId: string): boolean {
		openFileFrame(modals, "file", undefined, items.value, fileId);
		return true;
	}
	function openReview(): void {
		const unit = review.value?.unit.path.join("/") ?? "";
		const frame = modals.open("review", unit);
		const draft = reviewDraft.current;
		if (draft && draft.unit === unit) seedFrame(modals, frame.uid, draft.snapshot);
	}
	function openPreSubmit(): void {
		modals.open("presubmit", "presubmit");
	}
	/** Replace the pre-submit review with the Asset Picker; focus returns to its trigger on the pop. */
	function openLibrary(): void {
		const top = modals.top.peek();
		if (top?.kind !== "presubmit") return;
		modals.write(top.uid, FILE_FRAME_TRIGGER, PRESUBMIT_LIBRARY_TRIGGER);
		modals.push("picker", PRESUBMIT_PICKER_ID);
	}
	/** The draft bar's Add Files: the same picker, whose Upload source takes files from this device. */
	function openFilePicker(): void {
		modals.open("picker", PRESUBMIT_PICKER_ID);
	}
	/** Dismiss the top frame, restoring the one beneath it. */
	function popModal(): void {
		if (!modals.back()) modals.close();
	}
	function renameFile(id: string, name: string): void {
		items.value = items.value.map((f) => (f.id === id ? { ...f, name } : f));
	}
	/** Mirror a star the file frame persisted (or rolled back) into this list. */
	function toggleStar(id: string, starred: boolean): void {
		items.value = items.value.map((f) => (f.id === id ? { ...f, starred } : f));
	}
	// #endregion

	// #region Review flow (reviewer)
	function updateActiveStatus(status: SubmissionUnit["status"]): void {
		if (activeUnit.value) activeUnit.value = { ...activeUnit.value, status };
		if (review.value) {
			review.value = { ...review.value, unit: { ...review.value.unit, status } };
		}
	}

	/**
	 * Record a verdict on the active unit.
	 *
	 * NOT optimistic: a verdict is a decision about somebody's work and, on acceptance, their payout —
	 * the ticket completes and its held escrow is released (Decision #194) — so the surface reports
	 * what the server recorded rather than what was pressed. While it is in flight the modal's controls are disabled; a refusal — a 403 when this
	 * viewer may not review, a 409 when someone already did — stays in the modal footer as an alert,
	 * next to the controls that produced it. On success the page is re-read so the tree, the unit and
	 * the review notes all show the recorded state.
	 */
	async function decide(decision: SubmissionReviewDecision, notes: string): Promise<void> {
		const unit = activeUnit.value;
		if (!unit || reviewBusy.value) return;
		const submissionId = submissionIdOf(unit);
		if (!submissionId || !unit.stageId) {
			reviewError.value = "This submission cannot be reviewed from here.";
			return;
		}
		reviewBusy.value = true;
		reviewError.value = null;
		const res = await SettlementService.reviewSubmission(
			projectId,
			unit.stageId,
			submissionId,
			decision,
			notes,
		);
		reviewBusy.value = false;
		if (!res.ok || !res.data) {
			reviewError.value = res.message ?? "Your decision couldn't be recorded. Try again.";
			return;
		}
		updateActiveStatus(res.data.status);
		reviewDraft.current = null;
		modals.close();
		workflowNotice.value = res.message ?? null;
		void reload(path.value);
	}
	function onRequestRevision(payload: { notes: string }): void {
		void decide("request_revision", payload.notes);
	}

	/**
	 * Buy a revision once the stage's free rounds are used (Decision #167): raise the round
	 * `awaiting_payment`, then let the client pay for it from the wallet, by card, or through the basket
	 * (Decision #199). Nothing is sent back to the freelancer until that payment holds the round's escrow.
	 */
	async function onBuyRevision(payload: { notes: string }): Promise<void> {
		const unit = activeUnit.value;
		const submissionId = unit ? submissionIdOf(unit) : null;
		if (!unit || !submissionId || !unit.stageId || reviewBusy.value) return;
		reviewBusy.value = true;
		reviewError.value = null;
		const res = await SettlementService.requestPaidRevision(
			projectId,
			unit.stageId,
			submissionId,
			payload.notes,
		);
		reviewBusy.value = false;
		if (!res.ok || !res.data) {
			reviewError.value = res.message ?? "That revision couldn't be prepared. Try again.";
			return;
		}
		closeReview();
		payingRound.value = {
			round: res.data,
			stageId: unit.stageId,
			submissionId,
			sellerName: unit.submitter.name,
		};
		payRoundOpen.value = true;
	}
	function closePayRound(): void {
		payRoundOpen.value = false;
		payingRound.value = null;
	}
	function onRoundFunded(message: string): void {
		closePayRound();
		workflowError.value = null;
		workflowNotice.value = message;
		void reload(path.value);
	}
	function addRoundToBasket(): void {
		const paying = payingRound.peek();
		if (!paying) return;
		closePayRound();
		buyingRevision.value = true;
		requestBuyNow({
			itemId: paying.round.revisionId,
			itemType: "paid_revision",
			title: paying.round.title,
			sellerName: paying.sellerName,
			signInHref: "/login",
		}, true);
	}
	function onAccept(): void {
		void decide("accept", "");
	}
	function closeReview(): void {
		const top = modals.top.peek();
		if (top?.kind === "review") {
			reviewDraft.current = {
				unit: top.id,
				snapshot: snapshotFrame(modals, top.uid, REVIEW_FRAME_KEYS),
			};
		}
		modals.close();
		reviewError.value = null;
	}

	/**
	 * Approve the active unit's stage — releasing any escrow still held on it and closing it — after
	 * the confirmation.
	 *
	 * The result is stated in the bar either way: a refusal through the same danger message every
	 * workflow write uses, a success as a notice naming what happened.
	 */
	async function approveActiveStage(): Promise<void> {
		const stageId = activeUnit.value?.stageId ?? null;
		if (!stageId || approveBusy.value) return;
		approveBusy.value = true;
		workflowError.value = null;
		workflowNotice.value = null;
		const res = await SettlementService.approveStage(projectId, stageId);
		approveBusy.value = false;
		if (!res.ok) {
			workflowError.value = res.message ?? "The stage couldn't be approved. Try again.";
			return;
		}
		workflowNotice.value = res.message ?? "Stage approved.";
		void reload(path.value);
	}

	/**
	 * Copy the accepted unit's files onto the ticket this project was spun off from (Decision #679). The
	 * client's explicit act, separate from the stage approval: it moves no money and changes nothing
	 * here, so there is nothing to reload. The notice links to the ticket the files landed on.
	 */
	async function copyToTicket(): Promise<void> {
		const unit = activeUnit.value;
		const submissionId = unit ? submissionIdOf(unit) : null;
		const stageId = unit?.stageId ?? null;
		if (!submissionId || !stageId || copyBusy.value) return;
		copyBusy.value = true;
		workflowError.value = null;
		copied.value = null;
		const res = await SettlementService.copyDeliverablesToTicket(projectId, stageId, submissionId);
		copyBusy.value = false;
		if (!res.ok || !res.data) {
			workflowError.value = res.message ??
				"The files could not be copied to the ticket. Try again.";
			return;
		}
		const ticket = res.data.ticket;
		copied.value = {
			text: res.message ?? "Copied to the ticket.",
			href: ticket ? ticketHref(ticket.projectSlug, ticket.ticketSlug) : null,
		};
	}
	// #endregion

	// #region Freelancer workflow actions (create · upload · delete · submit)
	/**
	 * The stage a new submission is anchored to.
	 *
	 * In CHANNEL scope it is the server-resolved anchor. A channel id and a stage id are different
	 * identifiers — the URL carries `stage-2` while `projects.stage_submissions.stage_id` wants the
	 * stage's own uuid — so this cannot be inferred from the route, and passing the channel id here
	 * refused every create. It is null on a general channel, which has no deliverables to anchor.
	 *
	 * In PROJECT scope it is the stage the current path is inside, as the server resolved it: the path's
	 * first segment is the stage's `stg-…` slug (Decision #338, ruling P7), which the create door does
	 * not take, so the page carries the stage's id beside it. The resolved unit's own stage is the
	 * fallback.
	 */
	function activeStageId(): string | null {
		if (scope === "channel") return stageAnchor ?? activeUnit.value?.stageId ?? null;
		return pathStageId.value ?? activeUnit.value?.stageId ?? null;
	}

	/** The checklist lines this delivery claims to satisfy — completion is claimed here, not on the ticket. */
	function checkedItemIds(): string[] {
		return [...checklist.value.stage, ...checklist.value.ticket]
			.filter((item) => item.done)
			.map((item) => item.id);
	}

	/**
	 * Adopt the unit the server created, replacing the local draft that stood in for it.
	 *
	 * The tree is reloaded rather than patched: a new unit changes the navigator, the file counts and
	 * the crumb trail, and a surface that showed the submission only in the one place this tab happened
	 * to write it would be telling the freelancer their delivery exists in a way nobody else can see.
	 */
	function adoptUnit(unit: SubmissionUnit): void {
		// The unit's own id, which the send door names; its path ends in its number, not its id.
		localDraft.value = {
			id: unit.id,
			name: unit.name,
			status: unit.status,
			ticketId: unit.ticketId,
		};
		void reload(path.value);
	}

	/**
	 * Create the submission unit.
	 *
	 * `submit: false` — this is a private working copy. The draft appears immediately so the freelancer
	 * can start attaching to it, and is withdrawn again if the write is refused, because a draft nobody
	 * can add a file to is worse than no draft at all.
	 */
	async function onCreateSubmission(payload: CreateSubmissionPayload): Promise<void> {
		createOpen.value = false;
		if (workflowBusy.value) return;
		const stageId = activeStageId();
		if (!stageId) {
			workflowError.value = "Open a stage before creating a submission.";
			return;
		}
		// A One-Off shows no dropdown: its submission files against the viewer's ticket on this stage.
		const ticketId = payload.ticketId ??
			composerTickets(format, pageTickets.peek(), stageId).implied;
		if (!ticketId && !fulfilsTickets(format)) {
			workflowError.value = UNCLAIMED_SUBMISSION_MESSAGE;
			return;
		}
		localDraft.value = { id: null, name: payload.name, status: "draft", ticketId };
		workflowError.value = null;
		workflowBusy.value = true;
		const res = await SubmissionsService.create({
			projectId,
			channelId: scope === "channel" ? channelId ?? null : null,
			stageId,
			ticketId,
			title: payload.name,
			description: "",
			submissionId: null,
			checkedItemIds: [],
			fileIds: [],
			submit: false,
		});
		workflowBusy.value = false;
		if (res.ok && res.data) {
			adoptUnit(res.data.unit);
			return;
		}
		localDraft.value = null;
		workflowError.value = res.message ?? "That submission could not be created.";
	}
	/**
	 * Stage picked or freshly uploaded assets onto the pending submission, ignoring ones already staged.
	 * They are linked when the draft is sent: saving a draft cannot add files to an existing row.
	 */
	function addLibraryPicks(assets: AssetItem[]): void {
		if (assets.length === 0) return;
		const known = new Set([
			...items.value.map((f) => f.id),
			...libraryPicks.value.map((a) => a.id),
		]);
		const next = assets.filter((a) => !known.has(a.id));
		if (next.length === 0) return;
		stagePicks([...libraryPicks.value, ...next]);
	}
	/** Set what is staged, and say how much there is; nothing staged says nothing. */
	function stagePicks(picks: AssetItem[]): void {
		libraryPicks.value = picks;
		workflowNotice.value = picks.length === 0
			? null
			: `${picks.length} file${
				picks.length === 1 ? "" : "s"
			} ready to go with this submission when you submit it.`;
	}
	/** Take one staged file back out. */
	function dropLibraryPick(id: string): void {
		stagePicks(libraryPicks.value.filter((a) => a.id !== id));
	}

	/**
	 * Submit for review — the delivery claim that starts the client's clock.
	 *
	 * The staged picks travel as `fileIds`; they are already `files.items` ids (the picker uploads a
	 * device file before handing it back), so nothing uploads here.
	 *
	 * A draft that already exists server-side is sent by NAMING it (`submissionId`), which the endpoint
	 * turns into a status transition. Posting without the id inserts, so the same delivery would be
	 * filed twice — once as the draft and once as the submission. A draft this tab did not create (one
	 * reopened from the tree) is named by its unit's own id (`SubmissionUnit.id`).
	 */
	async function onConfirmSubmit(): Promise<void> {
		modals.close();
		if (workflowBusy.value) return;
		const unit = activeUnit.value;
		const draft = localDraft.value ??
			(unit?.status === "draft"
				? { id: unit.id, name: unit.name, status: unit.status, ticketId: unit.ticketId }
				: null);
		if (!draft) {
			workflowError.value = "Open your draft before submitting it.";
			return;
		}

		const stageId = activeStageId();
		if (!stageId) {
			workflowError.value = "Open a stage before submitting.";
			return;
		}
		// Held rather than dropped: a refused submission has to be able to put them back, or the
		// freelancer re-picks every deliverable to retry.
		const picks = libraryPicks.value;
		libraryPicks.value = [];
		localDraft.value = { ...draft, status: "pending_review" };
		workflowError.value = null;
		workflowBusy.value = true;
		const res = await SubmissionsService.create({
			projectId,
			channelId: scope === "channel" ? channelId ?? null : null,
			stageId,
			ticketId: draft.ticketId ?? activeUnit.value?.ticketId ?? null,
			// Present once the draft exists server-side, which turns this into a transition. Null only for
			// a placeholder whose create never landed, where inserting is the correct thing to do.
			submissionId: draft.id,
			title: draft.name,
			description: "",
			checkedItemIds: checkedItemIds(),
			fileIds: picks.map((asset) => asset.id),
			submit: true,
		});
		workflowBusy.value = false;
		if (res.ok && res.data) {
			adoptUnit(res.data.unit);
			return;
		}
		localDraft.value = draft;
		libraryPicks.value = picks;
		workflowError.value = res.message ?? "That submission could not be sent for review.";
		// The stage's types changed after these were picked: read what it takes now, so the pre-submit
		// review can say which file is in the way.
		if (res.errors?.fileIds === "file_type") void reload(path.value);
	}
	function toggleTask(id: string): void {
		checklist.value = toggleChecklistItem(checklist.value, id);
	}
	// #endregion

	// #region Effects
	// Restore zoom + Ctrl+wheel over the workspace.
	useCtrlWheelZoom(workspaceRef, filesZoom);

	// Back/forward — re-scope to the URL's path without pushing a new entry.
	useSignalEffect(() => {
		const onPop = () => navigate(pathFromUrl(), false);
		globalThis.addEventListener("popstate", onPop);
		return () => globalThis.removeEventListener("popstate", onPop);
	});

	// Track the DEV Context Switcher: recompute capabilities live, and re-fetch with the new isolation
	// when the effective freelancer/reviewer perspective changes (root task §2 + §7). Untracked: the
	// subscription is made once, and the signals `sync` reads must not re-run it.
	useSignalEffect(() =>
		untracked(() => {
			const sync = () => {
				const prev = seam.value;
				const next = readDevSeam();
				const prevFree = prev
					? resolveViewer(viewerIsClient.value, prev).isFreelancer
					: !viewerIsClient.value;
				const nextFree = next
					? resolveViewer(viewerIsClient.value, next).isFreelancer
					: !viewerIsClient.value;
				seam.value = next;
				if (prevFree !== nextFree) {
					localDraft.value = null; // a role flip discards any in-progress simulated draft
					void reload(path.value);
				}
			};
			sync();
			return watchDevSeam(sync);
		})
	);

	// A paid revision's Buy Now closing — paid or not — re-reads the page, so the unit shows what the
	// payment did (the round opened and the work sent back) rather than the state before it.
	useSignalEffect(() => {
		const open = buyNowOpen.value;
		if (buyingRevision.peek() && !open) {
			buyingRevision.value = false;
			untracked(() => void reload(path.peek()));
		}
	});

	// Rebuild the task checklist when the node / format changes (resets the freelancer's ticks).
	// Computed, so a seam change that leaves the key and format equal does not reset the ticks.
	const checklistSeed = useComputed(() =>
		`${projectId}:${channelId ?? ""}:${path.value.join("/")}`
	);
	const checklistFormat = useComputed(() => effectiveFormat(baseFormat, seam.value));
	useSignalEffect(() => {
		checklist.value = buildTaskChecklist(checklistSeed.value, {
			hasTickets: fulfilsTickets(checklistFormat.value),
		});
	});

	/*
	 * The hand-off from the ticket modal (root CLAUDE.md §8 Decision #65). A review opened inside a
	 * ticket rewrites the URL to this route with `?review=1`, so a link copied mid-review REOPENS the
	 * review here rather than merely landing on the submission. The marker is then stripped from the
	 * URL, because it describes an arrival and re-running it on every Back would be wrong — the marker
	 * alone: every other parameter (`?tkv=` among them) and the hash stay (`withoutReviewParam`).
	 *
	 * Gated on the resolved reviewer role, so a freelancer following the same link sees their files
	 * rather than a review workspace they cannot act in.
	 */
	const reviewUnitKey = useComputed(() => review.value?.unit.path.join("/"));
	const reviewerRole = useComputed(() =>
		resolveViewer(viewerIsClient.value, seam.value).isReviewer
	);
	useSignalEffect(() => {
		void reviewUnitKey.value; // re-run when the review lands on another unit
		const isReviewer = reviewerRole.value;
		if (typeof location === "undefined") return;
		if (!wantsReview(location.search)) return;
		if (!review.peek() || !isReviewer) return;
		untracked(openReview);
		history.replaceState(
			history.state,
			"",
			withoutReviewParam(location.pathname + location.search + location.hash),
		);
	});

	// Publish Tasks-panel availability to the footer toggle; reset on unmount.
	const tasksOn = useComputed(() => effectiveHasTasks(true, seam.value));
	useSignalEffect(() => {
		setTasksAvailable(tasksOn.value);
	});
	useSignalEffect(() => () => {
		setTasksAvailable(false);
		closeTasksPanel();
	});
	// #endregion

	const isEmpty = items.value.length === 0 && !loading.value;
	const hasFilters = !!(query.value || filterKinds.value.length);

	// Part 3 drill-down: at the scope root / a stage / a freelancer, render the current node's children
	// as Freelancer/Submission cards; a unit or dir shows its files. An active search/filter falls back
	// to the flattened file results at any level so search still finds matching files.
	const currentNode = nodeAt(tree.value, path.value);
	const showNodes = nodeShowsChildCards(currentNode) && !hasFilters;
	const childNodes = showNodes ? childNodesAt(tree.value, path.value) : [];

	const modalTop = modals.top.value;

	const workspaceView = (
		<WorkspaceView
			items={items.value}
			nodes={childNodes}
			showNodes={showNodes}
			isEmpty={isEmpty}
			hasFilters={hasFilters}
			sortKey={sortKey}
			sortDir={sortDir}
			onSort={applySort}
			onOpen={open}
			onOpenNode={(n) => navigate([...path.value, n.segment])}
			onReachEnd={loadMore}
			loadingMore={loadingMore.value}
			clockText={cardClockText}
			loading={skeleton.visible.value}
			skeletonCount={Math.min(
				Math.max(showNodes ? childNodes.length : items.value.length, SKELETON_MIN),
				SKELETON_MAX,
			)}
		/>
	);

	return (
		<div class="subm-explorer" data-scope={scope}>
			<FilesFrame
				asideLabel="Submission navigator"
				aside={
					<SubmissionTree
						tree={tree.value}
						rootLabel={rootLabel}
						rootCount={rootCount}
						currentPath={path.value}
						expanded={expanded}
						onNavigate={(p) => navigate(p)}
					/>
				}
				trailing={tasksPanelOpen.value
					? (
						<TasksPanel
							checklist={checklist.value}
							onToggle={toggleTask}
							onClose={closeTasksPanel}
						/>
					)
					: null}
			>
				<div class="subm-bar">
					<div class="subm-crumbbar">
						<div class="subm-crumbbar__trail">
							<SubmissionBreadcrumbs
								crumbs={breadcrumbs.value}
								base={base}
								onNavigate={(p) => navigate(p)}
							/>
						</div>
						{
							/* Report the open submission (T&S R2): anyone in the room but its submitter. */
						}
						{activeUnit.value && canReport(viewerId.value, activeUnit.value.submitter.id) && (
							<ReportButton subjectType="stage_submission" subjectId={activeUnit.value.id} />
						)}
						<SubmissionActionBar
							actions={workflow}
							onReview={openReview}
							onCreate={() => (createOpen.value = true)}
							onUpload={openFilePicker}
							onSubmit={openPreSubmit}
							onApproveStage={() => (approveOpen.value = true)}
							approveBusy={approveBusy.value}
							onEndStage={() => (endStageOpen.value = true)}
							onCopyBack={() => void copyToTicket()}
							copyBusy={copyBusy.value}
							copyTarget={props.sourceTicket ?? null}
						/>
					</div>
					{
						/* The project's own route carries the toolbar in its header band (Decision #317); a
						   channel's band is its header, so there the toolbar stays under the trail. */
					}
					{scope === "channel" && <ExplorerToolbar noun="submissions" />}
					{workflowError.value && (
						<Message
							severity="danger"
							variant="subtle"
							size="sm"
							closable
							onClose={() => (workflowError.value = null)}
						>
							{workflowError.value}
						</Message>
					)}
					{paidRoundOpen && (
						<Message severity="success" variant="subtle" size="sm">
							Paid revision, funded, you can start.
						</Message>
					)}
					{!workflowError.value && workflowNotice.value && (
						<Message
							severity="success"
							variant="subtle"
							size="sm"
							closable
							onClose={() => (workflowNotice.value = null)}
						>
							{workflowNotice.value}
						</Message>
					)}
					{!workflowError.value && copied.value && (
						<Message
							severity="success"
							variant="subtle"
							size="sm"
							closable
							onClose={() => (copied.value = null)}
						>
							{copied.value.text}
							{copied.value.href && (
								<>
									{" "}
									<a class="subm-copied__link ui-hit-line" href={copied.value.href}>
										Open the ticket
									</a>
								</>
							)}
						</Message>
					)}
				</div>
				<div class="fx-workspace" ref={workspaceRef}>
					{accepts && (workflow.create || workflow.draftEdit) && (
						<MetaLine class="subm-workspace__accepts" items={[{ text: accepts }]} />
					)}
					{clockText && (
						<MetaLine
							class="subm-workspace__clock"
							items={[{ text: clockText, tabular: true }]}
						/>
					)}
					{workspaceView}
					{stall.stalled.value && (
						<InlineNotice
							text={OFFLINE_NOTICE_TEXT}
							actionLabel="Retry"
							onAction={stall.retry}
							busy={stall.retrying.value}
						/>
					)}
				</div>
			</FilesFrame>

			{modalTop?.kind === "file"
				? (
					<FileFrame
						key={modalTop.uid}
						stack={modals}
						uid={modalTop.uid}
						viewerId={viewerId.value}
						projectId={projectId}
						context={{ kind: "submission" }}
						notesMode
						onClose={popModal}
						onRename={renameFile}
						onToggleStar={toggleStar}
					/>
				)
				: null}

			{modalTop?.kind === "review"
				? (
					<SubmissionReviewModal
						key={modalTop.uid}
						open
						frame={{ stack: modals, uid: modalTop.uid }}
						onOpenFile={openFromReview}
						review={review.value}
						files={items.value}
						tree={tree.value}
						rootLabel={rootLabel}
						rootCount={rootCount}
						currentPath={path.value}
						expanded={expanded}
						viewerId={viewerId.value}
						onClose={closeReview}
						onNavigate={(p) => navigate(p)}
						onRequestRevision={onRequestRevision}
						onAccept={onAccept}
						revisions={revisions}
						onBuyRevision={(payload) => void onBuyRevision(payload)}
						autoApproveText={clockText}
						busy={reviewBusy.value}
						error={reviewError.value}
					/>
				)
				: null}

			<ApproveStageDialog
				open={approveOpen}
				stageName={activeUnit.value?.stageName ?? currentStageName}
				onClose={() => (approveOpen.value = false)}
				onConfirm={() => void approveActiveStage()}
			/>

			<FairExitDialog
				open={endStageOpen}
				projectId={projectId}
				stageId={scopeStageId}
				stageName={activeUnit.value?.stageName ?? currentStageName}
				onExited={(_, message) => {
					workflowError.value = null;
					workflowNotice.value = message ?? "Stage ended under Fair Exit.";
					void reload(path.value);
				}}
			/>

			<PaidRevisionPayDialog
				open={payRoundOpen}
				round={payingRound.value?.round ?? null}
				projectId={projectId}
				stageId={payingRound.value?.stageId ?? null}
				submissionId={payingRound.value?.submissionId ?? null}
				onClose={closePayRound}
				onFunded={onRoundFunded}
				onAddToBasket={addRoundToBasket}
			/>

			{/* The paid revision's checkout (Decision #167). The workspace mounts no other Buy Now host. */}
			<BuyNowModal host="body" />

			<CreateSubmissionModal
				open={createOpen}
				projectTitle={projectTitle}
				stageName={currentStageName}
				tickets={tickets}
				onClose={() => (createOpen.value = false)}
				onCreate={(payload) => void onCreateSubmission(payload)}
			/>

			{modalTop?.kind === "presubmit"
				? (
					<PreSubmitModal
						key={modalTop.uid}
						open
						frame={{ stack: modals, uid: modalTop.uid }}
						submissionName={draftName}
						files={[...items.value, ...libraryPicks.value]}
						checklist={checklist.value}
						onToggle={toggleTask}
						onClose={popModal}
						onConfirm={() => void onConfirmSubmit()}
						onOpenLibrary={openLibrary}
						accepts={accepts}
						staged={libraryPicks.value}
						onRemove={dropLibraryPick}
						refusalOf={refusalOf}
					/>
				)
				: null}

			{modalTop?.kind === "picker"
				? (
					<AssetPicker
						key={modalTop.uid}
						requesterId={PRESUBMIT_PICKER_ID}
						frame={{ stack: modals, uid: modalTop.uid }}
						mode="multi"
						title="Add from your files"
						note={accepts}
						refuse={(file) => deliveryRefusal(acceptedKinds.peek(), file)}
						onPick={addLibraryPicks}
					/>
				)
				: null}
		</div>
	);
}
