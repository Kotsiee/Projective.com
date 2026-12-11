import type { JSX, RefObject } from "preact";
import { useComputed, useSignal, useSignalEffect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import "../styles/board.css";
import "../styles/ticket-pipeline.css";
import "../styles/ticket-view.css";
// The ticket's Attachments tab mounts the `/files` cards, table and empty state, so this island is
// their carrier here (shared CSS only reaches a page through an island bundle — Decision #39). The
// rich-text editor's own sheet rides along with the component itself.
import "../styles/file-explorer.css";
// The ticket view mounts the SAME submission tree, cards and file cards `/submissions` does, so it
// needs their stylesheets. Shared `@projective/ui` CSS only reaches a page through an island bundle
// (root CLAUDE.md §8 Decision #39), and this island is the ticket surface's only carrier.
import "../styles/submission-explorer.css";
import "../styles/submission-card.css";
import "../styles/file-card.css";
import "../styles/submission-review.css";
import { KanbanBoard, type KanbanColumnModel, type KanbanItemMove } from "@projective/ui/kanban";
import type { KanbanColumnMove } from "@projective/ui/kanban";
import { ActionMenu } from "@projective/ui/navigation";
import { Button, InputText, MultiSelect, SortControl } from "@projective/ui/fields";
import {
	type BoardCard,
	type BoardColumn,
	type BoardPage,
	type BoardStageRef,
	type BoardView,
	buildBoardColumns,
	formatTicketMoney,
	isPinnable,
	PINNED_BY_CLIENT_LABEL,
	providerVisibleCards,
	type ShippingAssignmentMode,
	STALE_MOVE_MESSAGE,
	ticketWorkLocked,
} from "../types/projects-types.ts";
import {
	assigneeOptions,
	BOARD_SORT_OPTIONS,
	boardCardColumn,
	boardDropRefusal,
	classifyMove,
	columnTarget,
	filterCards,
	cardCanMove,
	isClaimDrop,
	moveRuleRefusal,
	PRIORITY_OPTIONS,
	sortCards,
	viewerCanClaim,
} from "../core/board-model.ts";
import { withStageStarts } from "../core/stage-opening.ts";
import {
	checkoutOpen,
	createTicketOpen,
	groupingOf,
	publishBoardCaps,
	resetBoardState,
	viewModeOf,
} from "../core/board-state.ts";
import {
	BOARD_SEARCH_MAX,
	type BoardQuery,
	boardQuerySearch,
	BoardSortKey,
} from "@projective/types/projects";
import { BoardService } from "../core/BoardService.ts";
import { ProjectSkeleton } from "../components/ProjectSkeletons.tsx";
import { SearchIcon } from "../components/file-glyphs.tsx";
import { TICKET_ASSIGNEE_PX, TicketCard } from "../components/TicketCard.tsx";
import { claimCapacityLine } from "../core/workload-copy.ts";
import { effectiveWorkload, ensureWorkload, refreshWorkload } from "../core/workload-state.ts";
import { BoardColumnHeader } from "../components/BoardColumnHeader.tsx";
import { BoardEmptyColumn } from "../components/BoardEmptyColumn.tsx";
import { DeleteTicketDialog } from "../components/DeleteTicketDialog.tsx";
import { ticketDeleteMode } from "../core/ticket-delete-model.ts";
import { AssignTicketDialog } from "../components/AssignTicketDialog.tsx";
import { ProjectCreateModal } from "../components/ProjectCreateModal.tsx";
import { useRestricted } from "@web/features/shell/hooks/useRestricted.ts";
import { ClaimTicketDialog } from "../components/ClaimTicketDialog.tsx";
import { columnMenuModel, ticketMenuModel } from "../core/board-menus.ts";
import { channelHref } from "../core/chat-context.ts";
import { TicketListView } from "../components/TicketListView.tsx";
import { CreateStagePopover, type StageAnchor } from "../components/CreateStagePopover.tsx";
import { lastCreatedStage, stagesCreatedEpoch, withCreatedStage } from "../core/stage-events.ts";
import { recentPress } from "@web/features/files/core/press-point.ts";
import { usePressTracking } from "@web/features/files/hooks/use-press-tracking.ts";
import { type BoardWarningKind, BoardWarnings } from "../components/BoardWarnings.tsx";
import { TicketView } from "../components/ticket/TicketView.tsx";
import { TicketDisputeFrame } from "../components/TicketDisputeFrame.tsx";
import { SubmissionReviewModal } from "../components/SubmissionReviewModal.tsx";
import { TicketFileFrame } from "../components/ticket/TicketFileFrame.tsx";
import { TicketPickerFrame } from "../components/ticket/TicketPickerFrame.tsx";
import { SettlementService, submissionIdOf } from "../core/SettlementService.ts";
import type {
	SubmissionReviewDecision,
	SubmissionTreeNode,
	SubmissionUnit,
} from "../types/projects-types.ts";
import { newTicketCard, reconcileCard, ticketCommitPayload } from "../core/ticket-model.ts";
import {
	boardHasBoard,
	boardHasTimeline,
	filesAtPath,
	firstUnitUnder,
	openTicketFile,
	pushTicketBuy,
	pushTicketDispute,
	registerTicketFileHost,
	reviewForPath,
	stageSubmissionsHref,
	type TicketMode,
	ticketStack,
	ticketSubmissionHref,
} from "../core/ticket-view.ts";
import { registerTicketSurface, withTicketParam } from "../core/ticket-link.ts";
import {
	type BoardAccess,
	readDevSeam,
	resolveBoardAccess,
	watchDevSeam,
} from "../core/board-access.ts";
import { resolveSessionKind } from "../core/session-model.ts";
import { checkoutStepHref } from "@web/features/checkout/core/basket-model.ts";
import { BasketService } from "@web/features/checkout/core/BasketService.ts";
import {
	applyBasket,
	basketTicketIds,
	currentCheckoutContext,
	notifyBasketChanged,
	openBasketDrawer,
} from "@web/features/checkout/core/basket-state.ts";
import { buyNowOpen, requestBuyNow } from "@web/features/checkout/core/buy-now-state.ts";
import BuyNowModal from "@web/features/checkout/islands/BuyNowModal.island.tsx";
import { InlineNotice, Tooltip, useSkeletonGate } from "@projective/ui/feedback";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import { fundingAskSentence, prepaidRefundNotice, previewFunding } from "../core/funding-ui.ts";
import { PaymentsService } from "@web/features/payments/core/PaymentsService.ts";
import { FundStageDialog } from "@web/features/payments/components/FundStageDialog.tsx";
import {
	type FundingAsk,
	PAYOUT_SETUP_ACTION,
	readPayoutGateDetails,
} from "@projective/types/finance";
import {
	type LegalAcceptanceRequired,
	type LegalCommitStamp,
	readLegalAcceptanceRequired,
} from "@projective/types/legal";
import { CommitAcceptanceDialog } from "@web/features/legal/components/CommitAcceptanceDialog.tsx";
import { useSearchTarget } from "@features/shortcuts/hooks/useSearchTarget.ts";
import { useNewTicketShortcut } from "../hooks/useTicketShortcuts.ts";

/**
 * ProjectBoard — the single island the Kanban board routes mount, for the project pipeline
 * (`/projects/[projectId]/board`) and the stage-level Tasks board
 * (`/projects/[projectId]/[channelId]/tasks`). It hosts the toolbar (search · Priority · Assignee ·
 * Sort — the /files toolbar layout), the Kanban⁄List surface, and the modal flows: the 2-panel ticket
 * modal, the Create-Stage modal, and the three move warnings (reorder · claimed · revision).
 *
 * THIN: first paint is the SSR-resolved board; the island owns view state and refines client-side (the
 * full card set is loaded — search/priority/assignee filter + Stages⁄Status grouping rebuild locally via
 * the shared column builder). The view (surface · grouping · search · sort) is the ADDRESS
 * (`?view=&group=&q=&sort=&dir=`, Decision #338 ruling P7): seeded from the server's parse and written
 * back on every change with `replaceState`, never a reload; the priority and assignee filters stay
 * signals. Moves are OPTIMISTIC (persistence lands behind `PROJECTS_BACKEND_LIVE`);
 * the board is controlled, so a consequential move is committed only after its confirmation modal.
 *
 * Every card and column carries a right-click menu (`ActionMenu` on the package's card/column root,
 * so the ContextMenu key and Shift+F10 work too): a card's rows are {@link ticketMenuModel}'s, a
 * column's {@link columnMenuModel}'s, and each row runs the same handler its on-screen control does —
 * a Move to goes through `onItemMove` and its warnings, a Delete through a confirmation. An empty
 * column the viewer may create in offers a muted Create ticket beneath its drop hint.
 */
export interface ProjectBoardProps {
	scope: "project" | "channel";
	projectId: string;
	channelId?: string;
	initial: BoardPage | null;
	/**
	 * The board's address as the server parsed it (`?view=&group=&q=&sort=&dir=`, already canonical:
	 * the route answers `303` to correct one). The view signals are seeded from it, so the first paint
	 * is exactly what the URL names, and every change is written back with `history.replaceState`.
	 */
	query: BoardQuery;
	/**
	 * The viewer is a restricted (13–17) account (Decision #192), as the server resolved it: a project
	 * they create from a ticket is a personal one.
	 */
	restricted?: boolean;
}

interface PendingWarning {
	kind: BoardWarningKind;
	label: string;
	/**
	 * What the warning authorises.
	 *
	 * Widened to an optional promise because the consequential moves are the ones that MOVE MONEY —
	 * crossing into a new stage charges the ticket, confirming Done releases escrow — so the persist
	 * has to live inside the acceptance rather than beside it. A synchronous closure could only ever
	 * mutate the board and let the write race the confirmation.
	 */
	apply: () => void | Promise<void>;
}

/**
 * Whether this column is the manual-order lane.
 *
 * `sort_order` is writable only while a ticket is in `backlog` (`trg_ticket_ordering_guard` raises
 * otherwise), so a position sent for any other lane would be dropped server-side at best and refuse
 * the whole statement at worst.
 */
function isManualLane(col: BoardColumn): boolean {
	return col.kind === "new" || (col.kind === "status" && col.status === "backlog");
}

// #region Per-card move queue
/**
 * One card's in-flight moves. Moves of the same card are sent one at a time, each against the card's
 * last server-confirmed reading, so a chained second drag never reads as stale against the first.
 * Plain state, not render state: the board renders `cards`, never this.
 */
interface CardMoveQueue {
	/** Settles when the last queued move of this card has been answered. */
	tail: Promise<void>;
	/** Moves queued and not yet answered. */
	pending: number;
	/** The card as the server last confirmed it (the `expectedUpdatedAt` source and the refusal restore). */
	confirmed: BoardCard;
	/** Where the confirmed card sat in the board array before its first queued move. */
	index: number;
	/** A move was refused: the rest of this queue is dropped, never sent. */
	refused: boolean;
}

/** Card id → its move queue; present only while that card has a move in flight. */
const moveQueues = new Map<string, CardMoveQueue>();
// #endregion

/** How long the board waits after a card's funding facts move before it re-reads the server's ask. */
const FUNDING_ASK_REREAD_MS = 400;

/**
 * The funding facts the server's ask is summed from, one string per page of cards: a change means the
 * held `fundingAsk` may be stale. A fingerprint only — nothing here adds an amount.
 */
function fundingFactsOf(cards: readonly BoardCard[]): string {
	return cards.map((c) =>
		c.funding
			? `${c.id}:${c.funding.state}:${c.funding.nextAction}:${c.funding.amountMinor}:${c.funding.currency}`
			: c.id
	).join("|");
}

/** The ticket as the commit endpoint wants it — the card's own fields, never a re-derived total. */
export default function ProjectBoard(props: ProjectBoardProps): JSX.Element {
	const { scope, channelId, initial } = props;
	/** The address the server parsed — what every view signal falls back to until the viewer changes it. */
	const address = props.query;
	/** The board's money sentence names totals, so it is masked while screen sharing (Decision #297). */
	const maskFigures = useMaskFigures();

	// #region State
	const cards = useSignal<BoardCard[]>(initial?.cards ?? []);
	const stages = useSignal<BoardStageRef[]>(initial?.stages ?? []);
	const currency = useSignal(initial?.currency ?? "USD");
	/**
	 * What still needs BUYING, as the server summed it (`BoardPage.fundingAsk`, O·WP6 / audit L-08): per
	 * currency, over what this viewer may see. The island states it and never re-adds the cards.
	 */
	const fundingAsk = useSignal<FundingAsk | null>(initial?.fundingAsk ?? null);
	/** The card funding facts the held ask was read for; a change re-reads it. */
	const askedFor = useRef(fundingFactsOf(initial?.cards ?? []));
	const assigneesList = initial?.assignees ?? [];
	const boardKind: "project" | "stage" = initial?.kind ??
		(scope === "channel" ? "stage" : "project");
	const boardTitle = initial?.title ?? "Board";
	const boardStageId = scope === "channel" ? channelId ?? null : null;
	const restricted = useRestricted(props.restricted ?? false);
	/**
	 * The ticket a "Create project from ticket…" opened the create modal for (Decision #678), or
	 * `null` while it is closed. Offered on a pipeline, to its client side; the door re-checks.
	 */
	const linkFrom = useSignal<string | null>(null);

	/**
	 * The placeholder gate for the ONE fetch this board makes — the defensive fallback taken when SSR
	 * produced no page. Every other narrowing on this surface is client-side over `cards`, so there is
	 * nothing else to wait for and no per-refine placeholder to draw.
	 */
	const skeleton = useSkeletonGate();
	/**
	 * Why the board could not be read (a lapsed session, an unreachable database), or `null`. Set only
	 * by a failed fallback read, so the empty columns below it are never mistaken for "no tickets"
	 * (PRD-B1).
	 */
	const loadError = useSignal<string | null>(null);

	const query = useSignal(address.q ?? "");
	const priorityFilter = useSignal<string[]>([]);
	const assigneeFilter = useSignal<string[]>([]);
	const sortKey = useSignal<string>(address.sort ?? "manual");
	const sortDir = useSignal<"asc" | "desc">(address.dir ?? "asc");

	/**
	 * The ticket being composed, if any.
	 *
	 * It is a real {@link BoardCard} rather than a separate draft shape, because the modal that
	 * composes it is the modal that reads it — one surface over one shape. It lives beside `cards`
	 * rather than in it: an unsaved ticket must not appear on the board, be dragged between columns or
	 * be counted in the basket until the client presses Create.
	 */
	const composing = useSignal<BoardCard | null>(null);
	const savingId = useSignal<string | null>(null);
	/** A Start work write is in flight — the funding line's control shows its spinner. */
	const starting = useSignal(false);
	/** The prepaid stage whose refund is in flight — its Refund control shows the spinner. */
	const refundingStage = useSignal<string | null>(null);
	/** The ticket a Claim write is in flight for — its control shows the spinner, the others wait. */
	const claimingId = useSignal<string | null>(null);
	/** A claim the earning gate refused: the sentence and the viewer's own fix link. */
	const claimGate = useSignal<{ message: string; href: string } | null>(null);
	/** A first paid claim asked for the IP Transfer Deed (LG3): what the door asked, and for which card. */
	const deedAsk = useSignal<LegalAcceptanceRequired | null>(null);
	const claimAsked = useSignal<BoardCard | null>(null);
	/**
	 * The claim dialog (PM-WP5b, Decision #597 (B)): the ticket being claimed, the optional delivery
	 * estimate it carries (kept for the deed's second claim) and the claim's refusal, shown beside it.
	 */
	const claimOpen = useSignal(false);
	const claimTarget = useSignal<BoardCard | null>(null);
	const claimEstimate = useSignal<string | undefined>(undefined);
	const claimError = useSignal<string | null>(null);
	/** The Create stage popover a column menu's Add stage opens, and where it stands. */
	const stageOpen = useSignal(false);
	const stageAnchor = useSignal<StageAnchor | null>(null);
	const stageCurrency = useComputed(() =>
		cards.value.some((c) => c.personal === true) ? null : currency.value
	);
	const seenStageEpoch = useRef(stagesCreatedEpoch.peek());
	usePressTracking();
	const fundStageOpen = useSignal(false);
	/** Expanded tree keys for the review modal's own navigator (its own state, not the ticket's). */
	const reviewExpanded = useSignal<Set<string>>(new Set());
	/** A submission verdict is in flight from the review frame. */
	const reviewBusy = useSignal(false);
	/** Why the last verdict did not land — shown in the review modal's footer. */
	const reviewError = useSignal<string | null>(null);
	/**
	 * The board's own address: its path, the view it shows NOW, and the params it arrived with that it
	 * does not name. The chain rewrites the URL while a review is open and restores this on the way
	 * back; reading `location` at restore time would read whatever the chain itself last wrote.
	 */
	const boardPath = scope === "channel" && channelId
		? `/projects/${encodeURIComponent(props.projectId)}/${encodeURIComponent(channelId)}/tasks`
		: `/projects/${encodeURIComponent(props.projectId)}/board`;
	// The arrival's other params, WITHOUT any `?tkv=`: the deep-link host re-adds the parameter for
	// whichever ticket is on top when the chain returns here, so a stale one baked in would put the
	// wrong address back after a review.
	const arrival = useRef(
		new URLSearchParams(
			typeof location === "undefined" ? "" : withTicketParam(location.search, null),
		),
	).current;
	/** The view as an address — `null` for every default, so an untouched board's URL stays bare. */
	const viewQuery = useComputed((): BoardQuery => {
		const sort = BoardSortKey.safeParse(sortKey.value);
		return {
			view: viewModeOf(address) === "list" ? "list" : null,
			group: scope === "project" && groupingOf(address) === "statuses" ? "statuses" : null,
			q: query.value.trim().slice(0, BOARD_SEARCH_MAX) || null,
			sort: sort.success ? sort.data : null,
			dir: sort.success && sortDir.value === "desc" ? "desc" : null,
		};
	});
	const boardHref = useComputed(() => {
		const search = boardQuerySearch(viewQuery.value, arrival);
		return `${boardPath}${search ? `?${search}` : ""}`;
	});
	/*
	 * Every view change is written into the address bar — `replaceState`, never a reload and never a
	 * history entry per keystroke — keeping every param the board does not name as it stands NOW
	 * (`tkv` is the deep-link host's, a `notice` its host's). Not on mount: the server already
	 * answered with the canonical address. Not while a review has the URL: the chain owns it then and
	 * restores {@link boardHref} on the way back.
	 */
	const addressArmed = useRef(false);
	useSignalEffect(() => {
		const view = viewQuery.value;
		if (!addressArmed.current) {
			addressArmed.current = true;
			return;
		}
		if (typeof location === "undefined" || location.pathname !== boardPath) return;
		const search = boardQuerySearch(view, new URLSearchParams(location.search));
		const next = `${boardPath}${search ? `?${search}` : ""}${location.hash}`;
		if (next !== location.pathname + location.search + location.hash) {
			history.replaceState(history.state, "", next);
		}
	});
	const pending = useSignal<PendingWarning | null>(null);
	const warningVisible = useSignal(false);
	/** The card a right-click Delete is confirming, and the dialog that confirms it. */
	const deleteTarget = useSignal<BoardCard | null>(null);
	const deleteOpen = useSignal(false);
	/** The ticket the "Assign to…" picker is open for (Decision #547), and the pick in flight. */
	const assignTarget = useSignal<BoardCard | null>(null);
	const assignOpen = useSignal(false);
	const assignBusy = useSignal<string | null>(null);
	const assignError = useSignal<string | null>(null);
	/** The stage whose routing switch is in flight. */
	const routingStage = useSignal<string | null>(null);
	const notice = useSignal("");
	const newIdRef = useRef(0);
	const searchRef = useRef<HTMLDivElement>(null);
	useSearchTarget({ role: "page", scopeRef: searchRef });

	/*
	 * Effective capabilities, not the raw SSR flag.
	 *
	 * The server paints one baseline and the Dev Context Switcher can simulate any seat on top of it,
	 * so every gate below reads this signal rather than `initial.viewerIsClient`. It is seeded on mount
	 * (the seam only exists client-side, so SSR must paint the server's own answer or the first frame
	 * would disagree with itself) and re-resolved on every `pj:devcontext` change.
	 */
	const ssrBaseline = {
		viewerIsClient: initial?.viewerIsClient ?? false,
		sessionKind: resolveSessionKind(initial?.format ?? "pipeline", null),
		engagementKind: initial?.engagementKind ?? "project",
		viewerSeated: (initial?.viewerStageIds.length ?? 0) > 0,
	};
	const access = useSignal<BoardAccess>(resolveBoardAccess(ssrBaseline, null));
	/** The Dev Context Switcher's forced funding state — it drives the column lock as it does the line. */
	const forcedFunding = useSignal(readDevSeam()?.fundingState);
	/** The Dev Context Switcher's forced ticket history — Delete or Archive on every ticket (PM-WP4b). */
	const forcedHistory = useSignal(readDevSeam()?.ticketHistory);
	/**
	 * The Dev Context Switcher's forced stage opening (PM-D7b): a waiting stage offers no Claim, so the
	 * claim gate reads the stages with it laid over them. The database still refuses a real claim.
	 */
	const forcedStageStart = useSignal(readDevSeam()?.stageStart);
	const claimStages = useComputed(() => withStageStarts(stages.value, forcedStageStart.value));

	useEffect(() => {
		const apply = () => {
			const seam = readDevSeam();
			access.value = resolveBoardAccess(ssrBaseline, seam);
			forcedFunding.value = seam?.fundingState;
			forcedHistory.value = seam?.ticketHistory;
			forcedStageStart.value = seam?.stageStart;
		};
		apply();
		return watchDevSeam(apply);
	}, [
		ssrBaseline.viewerIsClient,
		ssrBaseline.sessionKind,
		ssrBaseline.engagementKind,
		ssrBaseline.viewerSeated,
	]);
	// #endregion

	// #region Derived (grouping + columns + filtered cards)
	const grouping: BoardView = boardKind === "project" ? groupingOf(address) : "statuses";
	const sortActive = sortKey.value !== "manual";
	const laneOf = (c: BoardCard) => boardCardColumn(c, grouping, boardKind);

	/** The viewer as the move rule needs it, for {@link cardMoveTargets}. */
	const moveViewer = () => ({
		isClient: access.value.isClient,
		isFreelancer: access.value.isFreelancer,
		simulated: access.value.simulated,
	});

	/**
	 * Whether the viewer may pick this card up — the server's `canMove` flag (PM-WP6 step 4), the rule
	 * `projects.move_ticket` applies over the viewer's own authority: a claimed ticket moves for its
	 * freelancer and the client's project managers (never while the freelancer is working it, #94), an
	 * unclaimed one for the client. A frozen card never moves, and the project pipeline stays the client's
	 * to arrange: a provider progresses their own work on a stage's Tasks board.
	 */
	const canDrag = (c: BoardCard): boolean => {
		if (c.frozen) return false;
		if (!access.value.isClient && boardKind === "project") return false;
		return cardCanMove(c, moveViewer());
	};

	/**
	 * Why `col` refuses this card for this viewer, or `null` ({@link boardDropRefusal}): the column lock
	 * (PRODUCT_MANAGEMENT §3.6), the client-only lanes, the claim-only In Progress, and New for a ticket
	 * something has happened to. The board marks each refusing column locked while the card is in
	 * flight. Read through the forced funding state so the Dev Context Switcher can show the lock.
	 */
	const dropRefusal = (c: BoardCard, col: BoardColumn): string | null => {
		const funding = c.funding ? previewFunding(c.funding, forcedFunding.value) : null;
		return boardDropRefusal({ ...c, funding }, col, {
			isClient: access.value.isClient,
			boardKind,
		}) ?? moveRuleRefusal(c, col, moveViewer());
	};

	const boardColumns = buildBoardColumns(stages.value, grouping, boardKind);
	const kanbanColumns: KanbanColumnModel<BoardColumn>[] = boardColumns.map((col) => ({
		id: col.id,
		title: col.title,
		reorderable: col.reorderable,
		sortable: col.sortable && !sortActive,
		wipLimit: col.wipLimit,
		data: col,
	}));

	/*
	 * Provider visibility, re-applied on the client. The server already withheld what this viewer may
	 * not see, but an optimistic move can carry a per-stage-paid ticket into an unpaid stage, and the
	 * card has to leave the board at once rather than on the next fetch. Under the Dev Context
	 * Switcher the simulated `stageAssignment` stands in for the server's onboarding list — the seam
	 * is a client surface the server never sees (assigned → every stage, unassigned → none). The
	 * client side is never filtered: a client sees every ticket, paid or not.
	 */
	const providerStageIds: readonly string[] = access.value.isClient
		? []
		: access.value.simulated
		? (access.value.stageAssigned ? stages.value.map((s) => s.id) : [])
		: initial?.viewerStageIds ?? [];
	const scoped = access.value.isClient
		? cards.value
		: providerVisibleCards(cards.value, providerStageIds);

	const visible = sortCards(
		filterCards(scoped, {
			query: query.value,
			priorities: priorityFilter.value,
			assignees: assigneeFilter.value,
		}),
		sortActive ? sortKey.value : "",
		sortDir.value,
	);

	// #endregion

	// #region Cross-island coordination (publish caps · consume footer intents · cleanup)
	useSignalEffect(() => {
		// Re-read the ask + `access` so the footer republishes as tickets change AND as the developer
		// flips a persona — the rig is a separate hydration root and this signal is its only input.
		const basket = fundingAsk.value?.count ?? 0;
		const a = access.value;
		publishBoardCaps({
			isClient: a.isClient,
			canAddStage: a.canAddStage,
			isProjectBoard: boardKind === "project",
			basketCount: a.hasTickets ? basket : 0,
			hasTickets: a.hasTickets,
			projectId: props.projectId,
			stageCurrency: stageCurrency.value,
		});
	});
	useSignalEffect(() => {
		if (createTicketOpen.value) {
			createTicketOpen.value = false;
			if (access.value.isClient && access.value.hasTickets) openCompose(boardStageId);
		}
	});
	useNewTicketShortcut({
		canCreate: () =>
			access.peek().isClient && access.peek().hasTickets && !ticketStack.top.peek(),
		onCreate: () => openCompose(boardStageId),
	});
	useSignalEffect(() => {
		const epoch = stagesCreatedEpoch.value;
		if (epoch <= seenStageEpoch.current) return;
		seenStageEpoch.current = epoch;
		const created = lastCreatedStage.peek();
		if (created && created.projectId === props.projectId) {
			stages.value = withCreatedStage(stages.peek(), created.stage);
		}
	});
	// Buy Now closed over a ticket: restore the ticket it replaced.
	useSignalEffect(() => {
		const open = buyNowOpen.value;
		if (!open && ticketStack.top.value?.kind === "buy") ticketStack.back();
	});
	useSignalEffect(() => {
		if (checkoutOpen.value) {
			checkoutOpen.value = false;
			doCheckout();
		}
	});
	// A seat that loses the client capability mid-flight should not be left sitting in a composer it
	// can no longer submit from. A ticket that already EXISTS stays open — reading one was never the
	// gated part, and the modal degrades to its read-only presentation on its own.
	useSignalEffect(() => {
		const a = access.value;
		if (!a.isClient || !a.hasTickets) {
			if (composing.value) {
				const id = composing.value.id;
				composing.value = null;
				if (ticketStack.top.value?.input?.ticketId === id) ticketStack.close();
			}
		}
		if (!a.canAddStage && stageOpen.value) stageOpen.value = false;
	});
	// Reset the shared board signals + defensively load if SSR produced no page.
	useSignalEffect(() => {
		if (!initial) void loadFallback();
		return () => resetBoardState();
	});

	/*
	 * Volunteer as the page's ticket surface for the `?tkv=` deep link. A link opened on this page
	 * lands on THIS board's chain, with this board's cards, so a save made through it updates the
	 * card beside the modal rather than a detached copy; the host only fetches when no surface holds
	 * the slug. `cards` is peeked because the server has already withheld what this viewer may not
	 * see — a slug it does not find here is one the host will resolve (and be refused) itself.
	 */
	useEffect(() =>
		registerTicketSurface({
			openBySlug: (slug) => {
				const card = cards.peek().find((c) => c.slug === slug);
				if (!card) return false;
				openDetail(card);
				return true;
			},
		}), []);

	// The chain is page-local state; leaving the page discards it (and its caches) rather than
	// leaking frames into whatever mounts next.
	useEffect(() => () => ticketStack.close(), []);
	// This island draws the chain's file previews, so a ticket tab opens a file in place.
	useEffect(() => registerTicketFileHost(false), []);
	// #endregion

	// #region Actions
	function toast(msg: string): void {
		notice.value = msg;
		setTimeout(() => {
			if (notice.value === msg) notice.value = "";
		}, 3200);
	}

	/**
	 * Record a verdict on the submission the review frame shows, through the same settlement route
	 * the Submissions explorer uses. Not optimistic: the modal holds its controls disabled while the
	 * write is in flight and keeps a refusal (403 for a non-reviewer, 409 when it was already decided)
	 * in its footer; only a recorded verdict updates the card's tree and closes the frame. An acceptance
	 * also completes the ticket and releases its escrow (Decision #194), so the card is re-read and
	 * leaves Review with the payment state the server settled.
	 */
	async function decideReview(
		unit: SubmissionUnit,
		decision: SubmissionReviewDecision,
		notes: string,
	): Promise<void> {
		if (reviewBusy.value) return;
		const submissionId = submissionIdOf(unit);
		if (!submissionId || !unit.stageId) {
			reviewError.value = "This submission cannot be reviewed from here.";
			return;
		}
		reviewBusy.value = true;
		reviewError.value = null;
		const res = await SettlementService.reviewSubmission(
			props.projectId,
			unit.stageId,
			submissionId,
			decision,
			notes,
		);
		reviewBusy.value = false;
		if (!res.ok || !res.data) {
			reviewError.value = res.message ?? "Your decision could not be recorded — please try again.";
			return;
		}
		const status = res.data.status;
		const mark = (node: SubmissionTreeNode): SubmissionTreeNode => ({
			...node,
			status: node.kind === "unit" && node.segment === submissionId ? status : node.status,
			children: node.children.map(mark),
		});
		cards.value = cards.value.map((card) =>
			card.id === unit.ticketId ? { ...card, submissions: card.submissions.map(mark) } : card
		);
		toast(res.message ?? "Decision recorded.");
		popFrame();
		const settled = decision === "accept"
			? cards.value.find((c) => c.id === unit.ticketId)
			: undefined;
		if (settled) void reread(settled);
	}

	/** Re-read the board after money moved, keeping the cards on screen while it loads. */
	async function refreshBoard(): Promise<void> {
		const res = await BoardService.list({ projectId: props.projectId, channelId: boardStageId });
		if (res.ok && res.data) {
			askedFor.current = fundingFactsOf(res.data.page.cards);
			fundingAsk.value = res.data.page.fundingAsk ?? null;
			cards.value = res.data.page.cards;
			stages.value = res.data.page.stages;
		}
	}

	/**
	 * Re-read only what the board asks the client to pay (O·WP6), when a card's funding facts moved — a
	 * price, a hold, a ticket added or removed. The cards and stages on screen are kept, so an optimistic
	 * change in flight is never overwritten; only each stage's ask is taken from the read.
	 */
	async function rereadFundingAsk(facts: string): Promise<void> {
		const res = await BoardService.list({ projectId: props.projectId, channelId: boardStageId });
		askedFor.current = facts;
		if (!res.ok || !res.data) return;
		const page = res.data.page;
		fundingAsk.value = page.fundingAsk ?? null;
		const asks = new Map(page.stages.map((s) => [s.id, s.fundingAsk]));
		stages.value = stages.value.map((s) =>
			asks.has(s.id) ? { ...s, fundingAsk: asks.get(s.id) } : s
		);
	}
	useSignalEffect(() => {
		const facts = fundingFactsOf(cards.value);
		if (facts === askedFor.current) return;
		const timer = setTimeout(() => void rereadFundingAsk(facts), FUNDING_ASK_REREAD_MS);
		return () => clearTimeout(timer);
	});

	async function loadFallback(): Promise<void> {
		skeleton.begin();
		const res = await BoardService.list({ projectId: props.projectId, channelId: boardStageId });
		// Cleared BEFORE the payload check, so a failed fallback lands on the board's own empty state
		// rather than leaving the placeholder up for the life of the page — under a notice that says
		// the read failed, so the empty columns are not read as "no tickets".
		skeleton.end();
		if (res.ok && res.data) {
			askedFor.current = fundingFactsOf(res.data.page.cards);
			fundingAsk.value = res.data.page.fundingAsk ?? null;
			cards.value = res.data.page.cards;
			stages.value = res.data.page.stages;
			currency.value = res.data.page.currency;
			loadError.value = null;
			return;
		}
		loadError.value = res.message ?? "This board couldn't be loaded — please try again.";
	}

	/**
	 * Put each unfunded ticket in the basket as its own line (Decision #166), then hand the buyer to
	 * the checkout narrowed to this project's lines (`?project_id=`), leaving the rest of their basket
	 * intact. The board commits no escrow itself: the server prices each line from its ticket and the
	 * payment rails settle it. Adding a ticket already in the basket re-selects it, so a second press
	 * adds nothing twice; if no ticket could be added the refusal is said here and nothing navigates.
	 */
	async function doCheckout(): Promise<void> {
		const ids = fundingAsk.value?.ids ?? [];
		if (ids.length === 0) {
			toast("Nothing to check out yet — add tickets with a description.");
			return;
		}
		const ctx = currentCheckoutContext();
		const added = await Promise.all(
			ids.map((id) => BasketService.addTicket(id, props.projectId, ctx)),
		);
		const refused = added.filter((res) => !res.ok);
		if (refused.length === added.length) {
			toast(refused[0]?.message ?? "Those tickets couldn't be added to your basket — try again.");
			return;
		}
		globalThis.location.assign(
			checkoutStepHref("basket", null, null, { projectId: props.projectId }),
		);
	}

	// #region Funding actions (the ticket modal's FundingStatus)
	/**
	 * Open Buy Now on one ticket. It REPLACES the ticket in the chain (a `buy` frame, §B.10.9) and the
	 * ticket comes back when it closes; when the payment settles the card is re-read, so the funding
	 * line moves on in place with the server's answer.
	 */
	function buyTicket(card: BoardCard): void {
		// Open first: the frame-pop effect below reads a `buy` frame with Buy Now closed as "just closed".
		requestBuyNow({
			itemId: props.projectId,
			itemType: "project_ticket",
			title: card.title,
			sellerName: card.assignee?.name ?? null,
			signInHref: "/login",
			ticket: {
				ticketId: card.id,
				ref: card.slug ?? card.id,
				projectId: props.projectId,
				onSettled: () => void reread(card),
			},
		}, true);
		pushTicketBuy();
	}

	/** Add a ticket's stage lines; `true` once they landed, so the control settles and reads In basket. */
	async function basketTicket(card: BoardCard, stageIds?: readonly string[]): Promise<boolean> {
		const res = await BasketService.addTicket(card.id, props.projectId, currentCheckoutContext(), stageIds);
		if (res.ok && res.data) {
			applyBasket(res.data);
			notifyBasketChanged();
		}
		toast(
			res.ok ? `${card.title} is in your basket.` : res.message ?? "That ticket couldn't be added.",
		);
		return res.ok;
	}

	/** The payer takes one prepaid stage back (Decision #556 (d)); the card is re-read, so the line moves on. */
	async function refundPrepaid(card: BoardCard, stageId: string): Promise<void> {
		refundingStage.value = stageId;
		const res = await PaymentsService.refundPrepaidStage({
			project: props.projectId,
			ticket: card.slug ?? card.id,
			stageId,
		});
		refundingStage.value = null;
		toast(prepaidRefundNotice(card, stageId, res));
		if (res.ok) await reread(card);
	}

	/** In basket: close the ticket chain (one overlay at a time) and open the basket. */
	function openBasket(): void {
		ticketStack.close();
		if (!openBasketDrawer()) {
			globalThis.location.assign(checkoutStepHref("basket", null, null, { projectId: props.projectId }));
		}
	}

	/** Replace one card with the server's current reading of it (its funding state included). */
	async function reread(card: BoardCard): Promise<void> {
		if (!card.slug) return;
		const res = await BoardService.ticket(card.slug);
		if (res.ok && res.data) {
			const fresh = res.data.card;
			cards.value = cards.value.map((c) => (c.id === fresh.id ? fresh : c));
		}
	}

	/**
	 * The payee starts work on a funded ticket — the `funded → in_progress` step, written as the same
	 * status move a stage board's drag makes. The server refuses an unheld ticket (#165), and says why.
	 */
	async function startWork(card: BoardCard): Promise<void> {
		starting.value = true;
		const res = await BoardService.move({
			projectId: props.projectId,
			ticketId: card.id,
			status: "in_progress",
			stageId: card.stageId,
			sortOrder: null,
			expectedUpdatedAt: card.updatedAt,
		});
		starting.value = false;
		if (res.ok && res.data) {
			const saved = res.data.card;
			cards.value = cards.value.map((c) => (c.id === saved.id ? saved : c));
			return;
		}
		toast(res.message ?? "Work couldn't be started.");
	}

	/**
	 * A freelancer self-claims an `open_pull` ticket through `claim_ticket` — never `move_ticket`, which
	 * cannot set the assignee the escrow hold needs. Not optimistic: the claim takes an escrow hold, so
	 * the card moves only when the server's claimed card comes back. A refusal is said in the server's
	 * words; the earning gate's keeps its fix link on screen, and a needs-funding answer re-reads the
	 * card, whose funding state the refused hold has just changed. A first paid claim is asked for the
	 * IP Transfer Deed (LG3): the dialog's Accept claims again carrying the version it showed, and the
	 * same delivery estimate (PM-WP5b). While the claim dialog is open, a refusal stays beside its
	 * control rather than in a toast.
	 */
	async function claimTicket(
		card: BoardCard,
		legalAcceptance?: LegalCommitStamp,
		estimatedDeliveryAt?: string,
	): Promise<void> {
		if (claimingId.value) return;
		claimingId.value = card.id;
		claimGate.value = null;
		claimError.value = null;
		claimEstimate.value = estimatedDeliveryAt;
		const res = await BoardService.claim({
			projectId: props.projectId,
			ticketId: card.id,
			legalAcceptance,
			estimatedDeliveryAt,
		});
		claimingId.value = null;
		if (res.ok && res.data) {
			claimOpen.value = false;
			const saved = res.data.card;
			cards.value = cards.value.map((c) => (c.id === saved.id ? saved : c));
			void refreshWorkload();
			toast(res.message ?? "Ticket claimed.");
			return;
		}
		const ask = readLegalAcceptanceRequired(res.details);
		if (ask) {
			claimOpen.value = false;
			claimAsked.value = card;
			deedAsk.value = ask;
			return;
		}
		const gate = readPayoutGateDetails(res.details);
		if (gate?.href) {
			const message = res.message ?? "Set up payouts to claim paid work.";
			// The gate's sentence and fix link are the board's banner, so the dialog steps aside for it.
			claimOpen.value = false;
			claimGate.value = { message, href: gate.href };
			if (ticketStack.top.peek()) toast(message);
			return;
		}
		if (res.errors?.ticket === "needs_funding") void reread(card);
		if (claimOpen.peek()) {
			claimError.value = res.message ?? "That ticket couldn't be claimed.";
			return;
		}
		toast(res.message ?? "That ticket couldn't be claimed.");
	}

	/** Every Claim opens the claim dialog, which asks for the optional delivery estimate first. */
	function requestClaim(card: BoardCard): void {
		claimTarget.value = card;
		claimError.value = null;
		claimOpen.value = true;
	}
	// #endregion

	// #region Manual assignment (Decision #547)
	function stageOfCard(card: BoardCard): BoardStageRef | undefined {
		return stages.value.find((s) => s.id === card.stageId);
	}

	/** The server's `canPin` on the effective client seat, over the ticket's own pin gate. */
	function viewerCanPin(card: BoardCard): boolean {
		return (initial?.canPin ?? false) && access.value.isClient &&
			isPinnable(card, stageOfCard(card));
	}

	function requestAssign(card: BoardCard): void {
		assignTarget.value = card;
		assignError.value = null;
		assignOpen.value = true;
	}

	/** Pin the picked seat holder. Not optimistic: the card changes when the server's answer lands. */
	async function pickAssignee(userId: string): Promise<void> {
		const card = assignTarget.peek();
		if (!card || assignBusy.value) return;
		assignBusy.value = userId;
		assignError.value = null;
		const res = await BoardService.assign({
			projectId: props.projectId,
			ticketId: card.id,
			assigneeId: userId,
		});
		assignBusy.value = null;
		if (!res.ok || !res.data) {
			assignError.value = res.message ?? "That ticket couldn't be assigned.";
			return;
		}
		const saved = res.data.card;
		cards.value = cards.value.map((c) => (c.id === saved.id ? saved : c));
		assignOpen.value = false;
		assignTarget.value = null;
		toast(res.message ?? "Ticket assigned.");
	}

	async function declinePin(card: BoardCard): Promise<void> {
		const res = await BoardService.declinePin({ projectId: props.projectId, ticketId: card.id });
		if (!res.ok || !res.data) {
			toast(res.message ?? "That assignment couldn't be declined.");
			return;
		}
		const saved = res.data.card;
		cards.value = cards.value.map((c) => (c.id === saved.id ? saved : c));
		toast(res.message ?? "Declined.");
	}

	/** Route one stage by open pull or by hand; leaving Manual clears its pins, as the door does. */
	async function routeStage(stageId: string, mode: ShippingAssignmentMode): Promise<void> {
		if (routingStage.value) return;
		routingStage.value = stageId;
		const res = await BoardService.setAssignmentMode({ projectId: props.projectId, stageId, mode });
		routingStage.value = null;
		if (!res.ok) {
			toast(res.message ?? "That stage's routing couldn't be changed.");
			return;
		}
		stages.value = stages.value.map((s) => (s.id === stageId ? { ...s, assignmentMode: mode } : s));
		if (mode !== "manual") {
			cards.value = cards.value.map((c) =>
				c.stageId === stageId && c.pinnedTo ? { ...c, pinnedTo: null, pinnedToViewer: false } : c
			);
		}
		toast(res.message ?? "Routing saved.");
	}

	// The provider side's own load, read once, for the capacity line beside every Claim (PROJECTS ST4).
	useSignalEffect(() => {
		if (!access.value.isClient) ensureWorkload();
	});

	/**
	 * Whether Claim is offered on a card, and what it would do to the viewer's own load: the open rule,
	 * withdrawn by the server's `claimable` flag (O·WP6) unless the load line explains the refusal
	 * beside it (PROJECTS ST4, #550). `claim_ticket` answers the claim itself either way.
	 */
	function claimOffer(
		c: BoardCard,
	): { offered: boolean; load: ReturnType<typeof claimCapacityLine> } {
		const load = access.value.isClient ? null : claimCapacityLine(
			effectiveWorkload.value,
			c.workload,
			c.stageId,
			stageOfCard(c)?.maxConcurrentIntensity ?? null,
		);
		const offered = viewerCanClaim(c, claimStages.value, providerStageIds, access.value.isClient, {
			simulated: access.value.simulated,
			overCap: load?.verdict.allowed === false,
		});
		return { offered, load };
	}

	/**
	 * A card's action slot: Claim (Accept, on a ticket pinned to the viewer), or on a manual stage's open
	 * ticket the line that says who routes it — the client, or for the client who it is waiting on.
	 * Claim carries what it would do to the viewer's own load; past a cap it opens the ticket instead,
	 * where check_ticket_capacity's sentence stands beside a disabled Claim (PROJECTS ST4).
	 */
	function itemAction(c: BoardCard): JSX.Element | null {
		const { offered, load } = claimOffer(c);
		if (offered) {
			const verb = c.pinnedToViewer ? "Accept" : "Claim";
			const refusal = load && !load.verdict.allowed ? load.text : null;
			const button = (
				<Button
					variant="outlined"
					size="sm"
					rounded
					label={verb}
					aria-label={refusal ? `${verb} ${c.title}: ${refusal}` : `${verb} ${c.title}`}
					loading={claimingId.value === c.id}
					disabled={claimingId.value !== null && claimingId.value !== c.id}
					onClick={() => (refusal ? openDetail(c) : requestClaim(c))}
				/>
			);
			return load ? <Tooltip content={load.text}>{button}</Tooltip> : button;
		}
		if (c.claimed || stageOfCard(c)?.assignmentMode !== "manual") return null;
		if (access.value.isClient) {
			return c.pinnedTo ? <span class="brd-pin">Waiting on {c.pinnedTo.name}</span> : null;
		}
		return <span class="brd-pin">{PINNED_BY_CLIENT_LABEL}</span>;
	}
	// #endregion

	/**
	 * Splice the card into its new lane, optimistically.
	 *
	 * `sortOrder` is written onto the card only for the manual lane, so the number the board renders
	 * and the number the server is asked to store are the same one.
	 */
	function applyItemMove(move: KanbanItemMove, sortOrder: number | null): void {
		const card = cards.value.find((c) => c.id === move.itemId);
		const col = boardColumns.find((c) => c.id === move.toColumn);
		if (!card || !col) return;
		const target = columnTarget(card, col);
		const updated: BoardCard = sortOrder === null
			? { ...card, ...target }
			: { ...card, ...target, sortOrder };
		const rest = cards.value.filter((c) => c.id !== move.itemId);
		const dest = rest.filter((c) => laneOf(c) === move.toColumn);
		let at: number;
		if (dest.length === 0) at = rest.length;
		else if (move.toIndex >= dest.length) {
			at = rest.findIndex((c) => c.id === dest[dest.length - 1].id) + 1;
		} else at = rest.findIndex((c) => c.id === dest[move.toIndex].id);
		cards.value = [...rest.slice(0, at), updated, ...rest.slice(at)];
	}

	/**
	 * Move a ticket and persist it.
	 *
	 * The board splices first so the drag lands under the pointer, then asks the server. On the way
	 * back the RETURNED card replaces the optimistic one wholesale: a move can change claim state,
	 * escrow and ordering, and the board has no standing to guess any of them.
	 *
	 * Moves are serialised per card (`moveQueues`): each request carries `expectedUpdatedAt`, the
	 * card's last server-confirmed `updatedAt`, so the server refuses a move made against a reading
	 * someone else has since changed (409, `STALE_MOVE_MESSAGE`) while a chained move of the same card
	 * is checked against the answer to the one before it. While more moves of the card are queued a
	 * success only records the confirmed card; the last answer puts the server's card on the board.
	 * On refusal ONLY this card goes back to its last confirmed reading at its prior position — other
	 * cards' in-flight moves are untouched — its remaining queued moves are dropped, a stale refusal
	 * re-reads the card, and the reason is stated.
	 */
	function commitMove(move: KanbanItemMove): Promise<void> {
		const card = cards.value.find((c) => c.id === move.itemId);
		const col = boardColumns.find((c) => c.id === move.toColumn);
		if (!card || !col) return Promise.resolve();

		const target = columnTarget(card, col);
		const sortOrder = isManualLane(col) ? move.toIndex : null;
		let queue = moveQueues.get(card.id);
		if (!queue) {
			queue = {
				tail: Promise.resolve(),
				pending: 0,
				confirmed: card,
				index: cards.value.indexOf(card),
				refused: false,
			};
			moveQueues.set(card.id, queue);
		}
		const q = queue;
		q.pending++;
		applyItemMove(move, sortOrder);

		q.tail = q.tail.then(async () => {
			if (q.refused) {
				q.pending--;
				return;
			}
			const res = await BoardService.move({
				projectId: props.projectId,
				ticketId: card.id,
				status: target.status,
				stageId: target.stageId,
				sortOrder,
				expectedUpdatedAt: q.confirmed.updatedAt,
			});
			q.pending--;
			if (res.ok && res.data) {
				q.confirmed = res.data.card;
				if (q.pending > 0) return;
				moveQueues.delete(card.id);
				const saved = res.data.card;
				cards.value = cards.value.map((c) => (c.id === saved.id ? saved : c));
				return;
			}
			q.refused = true;
			if (moveQueues.get(card.id) === q) moveQueues.delete(card.id);
			const rest = cards.value.filter((c) => c.id !== card.id);
			const at = Math.min(q.index, rest.length);
			cards.value = [...rest.slice(0, at), q.confirmed, ...rest.slice(at)];
			if (res.errors?.ticket === "stale" || res.message === STALE_MOVE_MESSAGE) {
				void reread(q.confirmed);
			}
			toast(res.message ?? "That move could not be saved.");
		});
		return q.tail;
	}

	function warn(
		kind: PendingWarning["kind"],
		label: string,
		apply: () => void | Promise<void>,
	): void {
		pending.value = { kind, label, apply };
		warningVisible.value = true;
	}

	function onItemMove(move: KanbanItemMove): void {
		const card = cards.value.find((c) => c.id === move.itemId);
		const to = boardColumns.find((c) => c.id === move.toColumn);
		if (!card || !to) return;
		// The refusals `itemDropRefusal` draws, re-checked here: a keyboard drop, a Move to row, a drag
		// armed before a persona flip and a stale board all reach this without the highlight.
		const refusal = dropRefusal(card, to);
		if (refusal) {
			toast(refusal);
			return;
		}
		// Work starts with a claim, and only a claim sets the assignee its escrow is held against. A
		// personal project moves no money, so its owner's drag stays an ordinary move.
		if (isClaimDrop(card, to) && !card.personal) {
			requestClaim(card);
			return;
		}
		const kind = classifyMove(card, move.fromColumn, move.toColumn, boardColumns);
		if (kind === "free") {
			void commitMove(move);
			return;
		}
		// The card does not move and nothing is written until the warning is accepted — the whole point
		// of these three is that the consequence is irreversible once it happens.
		warn(kind === "revision" ? "revision" : "claimed", card.title, () => commitMove(move));
	}

	function applyColumnMove(move: KanbanColumnMove): void {
		// Column indices → stage indices (the New bookend is column 0).
		const fromStage = move.fromIndex - 1;
		let toStage = move.toIndex - 1;
		if (fromStage < 0 || fromStage >= stages.value.length) return;
		toStage = Math.max(0, Math.min(stages.value.length - 1, toStage));
		const arr = stages.value.slice();
		const [moved] = arr.splice(fromStage, 1);
		arr.splice(toStage, 0, moved);
		stages.value = arr.map((s, i) => ({ ...s, order: i }));
	}

	function onColumnMove(move: KanbanColumnMove): void {
		const col = boardColumns.find((c) => c.id === move.columnId);
		warn("reorder", col?.title ?? "stage", () => applyColumnMove(move));
	}

	// #region Modal chain (the ticket → review chain, one blurred backdrop for all of it)
	/**
	 * Opening a card starts a NEW chain rather than pushing onto whatever is left over. Reading a
	 * ticket is always an entry point, and inheriting a stale chain would leave a "back" that returns
	 * to a ticket the viewer was never looking at.
	 */
	function openDetail(card: BoardCard): void {
		// The slug rides the frame so the deep-link host can write `?tkv=` for it; a card without one
		// (an optimistic row) opens with no address and the host withholds the parameter.
		ticketStack.open("ticket", card.id, { ticketId: card.id, slug: card.slug });
	}

	/**
	 * Start composing a ticket, optionally seeded with the stage column it was opened from.
	 *
	 * It opens the SAME modal a saved ticket opens, on the same chain, in `create` posture — so a
	 * client who composes a ticket and then reads it back is never handed a different surface, and the
	 * chain's own state cache keeps a half-written brief alive across anything that replaces it.
	 *
	 * The stage seed is {@link seedStageSelection}'s: a stage column seeds itself, and the New lane —
	 * which carries no origin — seeds the WHOLE pipeline for an owning seat and nothing for anyone
	 * else. `canEditTicket` is the ownership signal, not `isClient`, and it is the nearest one this
	 * board actually holds: `BoardPage` carries no `owner_id`, only the server-derived
	 * `viewerIsClient` (live: `viewerRole` ∈ owner|admin|client), which {@link resolveBoardAccess}
	 * narrows to ownership-or-admin inside a shared workspace. It is also the right question — the
	 * seat that may rewrite a ticket's terms is the seat whose default terms these are. A narrower
	 * client seat still composes freely; it just starts from an empty pipeline rather than one it did
	 * not choose.
	 */
	function openCompose(stageId: string | null): void {
		const blank = newTicketCard(stageId, stages.value, currency.value, null, {
			selectAllStages: access.value.canEditTicket,
		});
		composing.value = blank;
		ticketStack.open("ticket", blank.id, { ticketId: blank.id, mode: "create" });
	}

	/**
	 * Open a submission's review workspace. The ticket frame is not unmounted-and-forgotten but
	 * REPLACED: its tab, scroll offset, open stages and browsed path stay in the frame cache, so
	 * dismissing the review restores exactly the surface the viewer left. The URL follows the review
	 * to the canonical `/submissions/[stage]/[submitter]/[unit]` address, so the deep link a viewer
	 * copies mid-review addresses the submission and not the board.
	 */
	function openSubmission(ticketId: string, rawPath: string[]): void {
		const card = cards.value.find((c) => c.id === ticketId);
		if (!card) return;
		const path = firstUnitUnder(card.submissions, rawPath);
		if (reviewForPath(card, path) === null) return;
		reviewExpanded.value = new Set(path.map((_, i) => path.slice(0, i + 1).join("/")));
		ticketStack.push("review", path.join("/"), { path, ticketId });
		setUrl(ticketSubmissionHref(props.projectId, path, { review: true }));
	}

	/** Pop one frame, restoring the one beneath it with its cached state. */
	function popFrame(): void {
		if (!ticketStack.back()) {
			ticketStack.close();
			return;
		}
		// The board's address PLUS the restored ticket's `?tkv=`. The deep-link host writes that
		// parameter the instant `back()` lands, synchronously, onto the review's URL — so this write,
		// which runs after it, has to carry the parameter itself or it would strip what the host just
		// put there.
		const restored = ticketStack.top.peek();
		const slug = restored?.kind === "ticket" ? restored.input?.slug ?? null : null;
		setUrl(withTicketParam(boardHref.peek(), slug));
	}

	/**
	 * Point the address bar at whatever the chain is showing — REPLACING the entry rather than
	 * pushing one.
	 *
	 * The obvious design was `pushState` on open and `history.back()` on dismiss, so the browser's
	 * Back button would close the review. Measured, that is unsafe: `history.back()` from a pushState
	 * entry was observed reloading the document, which destroys the whole chain and every cached
	 * frame with it — a Back that loses the ticket is far worse than a Back that simply leaves the
	 * board. Replacing keeps the URL honest (a link copied mid-review still addresses the submission
	 * and reopens it, via `?review=1`) while making it structurally impossible for a traversal to tear
	 * the chain down. Escape, the close button and the review's own actions dismiss it.
	 */
	function setUrl(href: string): void {
		if (typeof history === "undefined") return;
		history.replaceState(history.state, "", href);
	}

	/**
	 * Start a submission against a stage.
	 *
	 * It routes to the Submissions explorer at that stage rather than opening a third create modal
	 * here. Creating a deliverable is a workflow with its own pre-submit checks, task checklist and
	 * upload flow, all of which already exist there — a second implementation inside the ticket would
	 * be the same flow with different rules, which is how two surfaces come to disagree about what a
	 * valid submission is.
	 */
	function onCreateSubmission(stageId: string): void {
		const href = stageSubmissionsHref(props.projectId, stageId, stages.value);
		if (typeof globalThis.location !== "undefined") globalThis.location.href = href;
	}
	// #endregion
	function openCreateForColumn(col: BoardColumn): void {
		openCompose(col.kind === "stage" ? col.stageId : boardStageId);
	}

	/** The same gate the column header's ＋ draws: a client seat, a ticket-bearing board, a creatable column. */
	function canCreateIn(col: BoardColumn | undefined): col is BoardColumn {
		return !!col && access.value.isClient && access.value.hasTickets && col.canCreateTicket;
	}

	/**
	 * A Move to row — the keyboard-free twin of a drag, appended to the end of its destination and sent
	 * through {@link onItemMove}, so it meets every refusal and confirmation a drop meets.
	 */
	function moveToColumn(card: BoardCard, columnId: string): void {
		const toIndex = visible.filter((c) => laneOf(c) === columnId).length;
		onItemMove({ itemId: card.id, fromColumn: laneOf(card), toColumn: columnId, toIndex });
	}

	function requestDelete(card: BoardCard): void {
		deleteTarget.value = card;
		deleteOpen.value = true;
	}

	/**
	 * Delete the confirmed ticket. Not optimistic: the card leaves the board once the server has deleted
	 * or archived it (PM-WP4b: the door decides which), and a ticket open in the modal chain closes with
	 * it. A refusal stays on the board and says why; the toast says what happened to the money.
	 */
	async function deleteTicket(): Promise<void> {
		const card = deleteTarget.peek();
		deleteTarget.value = null;
		if (!card) return;
		const res = await BoardService.remove({ projectId: props.projectId, ticketId: card.id });
		if (!res.ok) {
			toast(res.message ?? "That ticket couldn't be deleted.");
			return;
		}
		cards.value = cards.value.filter((c) => c.id !== card.id);
		if ((ticketStack.top.peek()?.input?.ticketId ?? null) === card.id) ticketStack.close();
		toast(res.message ?? "Ticket deleted.");
	}

	/** The stage channel a stage column is, or `null` for the New, Completed and status lanes. */
	function stageHrefOf(col: BoardColumn): string | null {
		if (col.kind !== "stage" || !col.stageId) return null;
		const stage = stages.value.find((s) => s.id === col.stageId);
		return stage ? channelHref(props.projectId, stage.slug) : null;
	}

	function ticketMenu(c: BoardCard, surface: RefObject<HTMLElement>): JSX.Element {
		const model = ticketMenuModel({
			card: c,
			columns: boardColumns,
			currentColumnId: laneOf(c),
			isClient: access.value.isClient,
			isFreelancer: access.value.isFreelancer,
			boardHref: boardHref.value,
			canClaim: claimOffer(c).offered,
			canPin: viewerCanPin(c),
			canMove: canDrag(c),
			dropRefusal: (col) => dropRefusal(c, col),
			deleteMode: ticketDeleteMode(c, forcedHistory.value),
		}, {
			open: () => openDetail(c),
			claim: () => requestClaim(c),
			startWork: () => void startWork(c),
			submitWork: onCreateSubmission,
			fund: () => buyTicket(c),
			moveTo: (columnId) => moveToColumn(c, columnId),
			copied: (ok) => toast(ok ? "Ticket link copied." : "That link couldn't be copied."),
			remove: () => requestDelete(c),
			assign: () => requestAssign(c),
			declinePin: () => void declinePin(c),
		});
		return <ActionMenu model={model} surface={surface} aria-label={`Actions for ${c.title}`} />;
	}

	function columnMenu(
		col: KanbanColumnModel<BoardColumn>,
		surface: RefObject<HTMLElement>,
	): JSX.Element | null {
		const data = col.data;
		if (!data) return null;
		const model = columnMenuModel({
			column: data,
			canCreate: canCreateIn(data),
			canAddStage: access.value.canAddStage && boardKind === "project" && grouping === "stages",
			stageHref: stageHrefOf(data),
		}, {
			createTicket: () => openCreateForColumn(data),
			addStage: () => openStageFrom(surface.current),
		});
		return (
			<ActionMenu
				model={model}
				surface={surface}
				aria-label={`${col.title} column actions`}
			/>
		);
	}

	/**
	 * Re-point the open ticket frame at a different id, keeping whatever sits beneath it.
	 *
	 * A ticket's identity changes twice on the way from composer to board — draft id → optimistic id →
	 * the server's — and the frame was opened on the first of them, so without this the modal would
	 * resolve to a ticket that no longer exists and unmount under the reader. Guarded on the frame
	 * still SHOWING the id being replaced: by the time the server answers the reader may have closed
	 * the modal or opened another ticket, and re-pointing then would haul them back.
	 */
	function repointFrame(fromId: string, toId: string, mode: TicketMode, slug?: string): void {
		const top = ticketStack.top.value;
		if (!top || top.kind !== "ticket") return;
		if ((top.input?.ticketId ?? top.id) !== fromId) return;
		// The address arrives only with the server's card — a draft and an optimistic row have none,
		// so re-pointing at either leaves the frame unaddressed and the URL without a parameter.
		ticketStack.replace(
			"ticket",
			toId,
			mode === "create" ? { ticketId: toId, mode } : { ticketId: toId, slug },
		);
	}

	/**
	 * Commit the modal's working copy — the one write path for both postures.
	 *
	 * The optimistic card is derived through the SAME {@link reconcileCard} the modal's own footer
	 * used, so between the press and the answer the board shows the figure the client agreed to and
	 * not a second one rounded differently. The answer then REPLACES it verbatim: a saved ticket's id,
	 * dates, claim state and money trail are the server's to state.
	 *
	 * The optimistic id is minted with a prefix that no server row can carry. A bare counter produced
	 * `ticket-1` on the first create of every page load, which is a plausible real ticket id — and an
	 * optimistic row that can be mistaken for a persisted one is a row nothing can safely roll back.
	 *
	 * On refusal the board is restored and the reason is stated. A refused CREATE also puts the
	 * composer back on the reader's own draft: the working copy they typed is the only copy of it, and
	 * discarding it because the network failed would lose work that was never the network's to lose.
	 */
	async function commitTicket(next: BoardCard): Promise<void> {
		const card = reconcileCard({ ...next, updatedAt: new Date().toISOString() }, stages.value);
		const clientId = card.id;
		const existing = cards.value.find((c) => c.id === clientId) ?? null;
		const optimisticId = existing ? clientId : `optimistic-${++newIdRef.current}`;

		if (existing) {
			cards.value = cards.value.map((c) => (c.id === clientId ? card : c));
		} else {
			cards.value = [{ ...card, id: optimisticId, dateLabel: "Just now" }, ...cards.value];
			composing.value = null;
			repointFrame(clientId, optimisticId, "view");
			savingId.value = optimisticId;
		}

		const res = await BoardService.commit(
			ticketCommitPayload(props.projectId, clientId, card, existing),
		);
		if (savingId.peek() === optimisticId) savingId.value = null;
		if (res.ok && res.data) {
			const saved = res.data.card;
			cards.value = cards.value.map((c) => (c.id === optimisticId ? saved : c));
			if (saved.id !== optimisticId) repointFrame(optimisticId, saved.id, "view", saved.slug);
			return;
		}

		if (existing) {
			cards.value = cards.value.map((c) => (c.id === clientId ? existing : c));
		} else {
			cards.value = cards.value.filter((c) => c.id !== optimisticId);
			composing.value = card;
			repointFrame(optimisticId, clientId, "create");
		}
		toast(res.message ?? "That ticket could not be saved.");
	}

	function openStageFrom(column: HTMLElement | null): void {
		const rect = column?.getBoundingClientRect();
		const point = recentPress() ?? (rect ? { x: rect.left, y: rect.top } : null);
		if (!point) return;
		stageAnchor.value = { kind: "point", point };
		stageOpen.value = true;
	}

	function acceptWarning(): void {
		// The dialog closes on acceptance rather than on completion: the move is optimistic, so holding
		// the warning up until the round trip returns would make an accepted decision look undecided.
		const accepted = pending.value;
		pending.value = null;
		warningVisible.value = false;
		void accepted?.apply();
	}
	function cancelWarning(): void {
		pending.value = null;
		warningVisible.value = false;
	}
	// #endregion

	const viewMode = viewModeOf(address);
	// The one frame that renders. Resolved by id rather than held by reference, so an in-place edit
	// re-renders the open modal.
	const frame = ticketStack.top.value;
	const framedTicketId = frame?.input?.ticketId ?? frame?.id ?? null;
	// A composed ticket is not on the board yet, so the chain resolves against both places a card can
	// live. Board first: once Create lands, the saved card is the authority.
	const viewing = framedTicketId
		? cards.value.find((c) => c.id === framedTicketId) ??
			(composing.value?.id === framedTicketId ? composing.value : null)
		: null;
	const ticketMode: TicketMode = frame?.input?.mode === "create" ? "create" : "view";
	const reviewPath = frame?.kind === "review" ? frame.input?.path ?? [] : [];
	const review = frame?.kind === "review" && viewing ? reviewForPath(viewing, reviewPath) : null;

	function toolbar(): JSX.Element {
		return (
			<div class="brd-toolbar">
				<div class="brd-toolbar__search" ref={searchRef}>
					<InputText
						type="search"
						variant="bare"
						size="sm"
						block
						placeholder="Search tickets…"
						aria-label="Search tickets"
						value={query}
						start={
							<span class="brd-toolbar__searchicon" aria-hidden="true">
								<SearchIcon size={16} />
							</span>
						}
					/>
				</div>
				<span class="brd-toolbar__spacer" />
				<MultiSelect
					class="ui-field--bare"
					size="sm"
					display="chip"
					placeholder="Priority"
					aria-label="Filter by priority"
					options={PRIORITY_OPTIONS}
					value={priorityFilter}
				/>
				<MultiSelect
					class="ui-field--bare"
					size="sm"
					display="chip"
					placeholder="Assignee"
					aria-label="Filter by assignee"
					options={assigneeOptions(assigneesList)}
					value={assigneeFilter}
				/>
				<SortControl
					size="sm"
					options={BOARD_SORT_OPTIONS}
					value={sortKey}
					direction={sortDir}
				/>
			</div>
		);
	}

	return (
		<div class="brd" data-scope={scope}>
			{toolbar()}
			{claimGate.value
				? (
					<InlineNotice
						class="brd-funding"
						align="start"
						assertive
						text={claimGate.value.message}
						actionLabel={PAYOUT_SETUP_ACTION}
						onAction={() => globalThis.location.assign(claimGate.value?.href ?? "")}
					/>
				)
				: null}
			{
				/*
				 * The board's money sentence: what is waiting on the client before work can start. One quiet line
				 * with one text action — on a stage's board Fund stage funds the whole stage, wallet or card
				 * (FundStageDialog, Decision #197); on the project board Fund all hands the tickets to the basket.
				 */
			}
			{access.value.isClient && (fundingAsk.value?.count ?? 0) > 0
				? (
					<InlineNotice
						class="brd-funding"
						align="start"
						text={maskFigures(fundingAskSentence(fundingAsk.value, formatTicketMoney) ?? "")}
						actionLabel={boardStageId ? "Fund stage" : "Fund all"}
						onAction={() => {
							if (boardStageId) fundStageOpen.value = true;
							else void doCheckout();
						}}
					/>
				)
				: null}
			{loadError.value
				? (
					<InlineNotice
						assertive
						align="start"
						text={loadError.value}
						actionLabel="Try again"
						busy={skeleton.visible.value}
						onAction={() => void loadFallback()}
					/>
				)
				: null}
			<div class="brd-workspace">
				{skeleton.visible.value
					? (
						<ProjectSkeleton
							shape="board"
							label="Loading board…"
							columns={Math.max(kanbanColumns.length, 3)}
							assigneeSize={TICKET_ASSIGNEE_PX}
						/>
					)
					: viewMode === "kanban"
					? (
						<KanbanBoard<BoardCard, BoardColumn>
							columns={kanbanColumns}
							items={visible}
							getItemId={(c) => c.id}
							getItemColumn={laneOf}
							getItemLabel={(c) => c.title}
							renderItem={(c) => (
								<TicketCard
									card={c}
									lockedForClient={access.value.isClient && ticketWorkLocked(c)}
									side={access.value.isClient ? "client" : "provider"}
								/>
							)}
							onItemActivate={openDetail}
							renderItemActions={itemAction}
							renderColumnHeader={(ctx) => (
								<BoardColumnHeader
									ctx={ctx}
									canCreate={canCreateIn(ctx.column.data)}
									onCreate={openCreateForColumn}
								/>
							)}
							renderItemMenu={ticketMenu}
							renderColumnMenu={columnMenu}
							itemDraggable={canDrag}
							itemDropRefusal={(c, col) => (col.data ? dropRefusal(c, col.data) : null)}
							onItemMove={onItemMove}
							onColumnMove={onColumnMove}
							columnsReorderable={boardKind === "project" && grouping === "stages" &&
								access.value.isClient}
							emptyColumn={(col) => {
								const data = col.data;
								return (
									<BoardEmptyColumn
										title={col.title}
										onCreate={canCreateIn(data)
											? () => openCreateForColumn(data)
											: undefined}
									/>
								);
							}}
							ariaLabel={boardTitle}
						/>
					)
					: <TicketListView cards={visible} laneOf={(c) => laneLabel(c)} onOpen={openDetail} />}
			</div>

			{
				/*
				 * The modal CHAIN, not a pile: exactly one frame renders, so a ticket → review round trip
				 * composites ONE blurred backdrop rather than two, and the ticket's state is restored from
				 * the frame cache rather than rebuilt.
				 */
			}
			{frame?.kind === "ticket" && viewing && !frame.input?.standalone
				? (
					<TicketView
						key={frame.uid}
						uid={frame.uid}
						mode={ticketMode}
						card={viewing}
						stages={stages.value}
						cards={cards.value}
						canEdit={access.value.canEditTicket}
						saving={savingId.value === viewing.id}
						isClient={access.value.isClient}
						isFreelancer={access.value.isFreelancer}
						workspaceKind={initial?.workspaceKind ?? "personal"}
						workspaceLabel={initial?.workspaceLabel ?? "Personal"}
						clientMembers={initial?.clientMembers ?? []}
						projectId={props.projectId}
						hasTimeline={initial ? boardHasTimeline(initial) : true}
						hasBoard={initial ? boardHasBoard(initial) : scope === "project"}
						dueDates={initial?.dueDatesEnabled ?? true}
						onClose={() => {
							composing.value = null;
							ticketStack.close();
						}}
						onSubmit={commitTicket}
						onOpenSubmission={(path) => openSubmission(viewing.id, path)}
						onCreateSubmission={onCreateSubmission}
						onBuyNow={(c) => buyTicket(c)}
						onAddToBasket={(c, stageIds) => basketTicket(c, stageIds)}
						inBasket={basketTicketIds.value.has(viewing.slug ?? viewing.id) ||
							basketTicketIds.value.has(viewing.id)}
						onOpenBasket={openBasket}
						onStartWork={(c) => void startWork(c)}
						fundingBusy={starting.value}
						onRefundPrepaid={(c, stageId) => void refundPrepaid(c, stageId)}
						refundingStageId={refundingStage.value}
						onClaim={claimOffer(viewing).offered ? (c) => requestClaim(c) : undefined}
						claimBusy={claimingId.value === viewing.id}
						onRoute={(initial?.canPin ?? false) && access.value.isClient
							? (stageId, mode) => void routeStage(stageId, mode)
							: undefined}
						routingStageId={routingStage.value}
						onDispute={(dispute) => void pushTicketDispute(dispute)}
						onSettled={(c, message) => {
							if (message) toast(message);
							void reread(c);
						}}
						onDelete={access.value.isClient ? (c) => requestDelete(c) : undefined}
						deleteMode={ticketDeleteMode(viewing, forcedHistory.value)}
						onCreateLinked={initial?.format === "pipeline" && access.value.isClient && viewing.slug
							? (c) => (linkFrom.value = c.slug ?? null)
							: undefined}
					/>
				)
				: null}

			{frame?.kind === "dispute" && viewing && frame.input?.dispute && !frame.input?.standalone
				? (
					<TicketDisputeFrame
						key={frame.uid}
						ticketId={viewing.id}
						dispute={frame.input.dispute}
						onClose={() => {
							if (ticketStack.top.peek()?.kind === "dispute") ticketStack.back();
						}}
						onChanged={() => void reread(viewing)}
					/>
				)
				: null}

			{frame?.kind === "review" && viewing && review
				? (
					<SubmissionReviewModal
						key={frame.uid}
						open
						frame={{ stack: ticketStack, uid: frame.uid }}
						review={review}
						files={filesAtPath(viewing, reviewPath)}
						tree={viewing.submissions}
						rootLabel="This ticket"
						rootCount={viewing.submissions.reduce((n, s) => n + s.fileCount, 0)}
						currentPath={reviewPath}
						expanded={reviewExpanded}
						viewerId={initial?.viewerId ?? "viewer"}
						onClose={() => {
							reviewError.value = null;
							popFrame();
						}}
						onNavigate={(path) => openSubmission(viewing.id, path)}
						onOpenFile={(fileId) => openTicketFile(filesAtPath(viewing, reviewPath), fileId)}
						onRequestRevision={({ notes }) =>
							void decideReview(review.unit, "request_revision", notes)}
						onAccept={() => void decideReview(review.unit, "accept", "")}
						busy={reviewBusy.value}
						error={reviewError.value}
					/>
				)
				: null}

			{frame?.kind === "file" && !frame.input?.standalone
				? (
					<TicketFileFrame
						key={frame.uid}
						uid={frame.uid}
						viewerId={initial?.viewerId ?? ""}
						projectId={props.projectId}
					/>
				)
				: null}

			{frame?.kind === "picker" && !frame.input?.standalone
				? <TicketPickerFrame key={frame.uid} uid={frame.uid} />
				: null}

			<BuyNowModal host="body" />

			<ClaimTicketDialog
				open={claimOpen}
				title={claimTarget.value?.title ?? null}
				busy={claimingId.value !== null}
				error={claimError.value}
				onClaim={(estimate) => {
					const card = claimTarget.peek();
					if (card) void claimTicket(card, undefined, estimate);
				}}
			/>

			<CommitAcceptanceDialog
				request={deedAsk}
				onAccept={(stamp) => {
					const card = claimAsked.peek();
					claimAsked.value = null;
					if (card) void claimTicket(card, stamp, claimEstimate.peek());
				}}
			/>

			{boardStageId && access.value.isClient
				? (
					<FundStageDialog
						visible={fundStageOpen}
						project={props.projectId}
						stage={boardStageId}
						onFunded={() => void refreshBoard()}
					/>
				)
				: null}

			<CreateStagePopover
				open={stageOpen}
				projectId={props.projectId}
				currency={stageCurrency.value}
				anchor={stageAnchor.value}
			/>

			<DeleteTicketDialog
				visible={deleteOpen}
				title={deleteTarget.value?.title ?? null}
				mode={deleteTarget.value
					? ticketDeleteMode(deleteTarget.value, forcedHistory.value)
					: "archive"}
				onAccept={() => void deleteTicket()}
			/>

			<AssignTicketDialog
				visible={assignOpen}
				title={assignTarget.value?.title ?? null}
				candidates={(assignTarget.value && stageOfCard(assignTarget.value)?.pinnable) ?? []}
				cap={(assignTarget.value && stageOfCard(assignTarget.value)?.maxConcurrentIntensity) ??
					null}
				workload={assignTarget.value?.workload ?? 0}
				pinnedName={assignTarget.value?.pinnedTo?.name ?? null}
				busyId={assignBusy.value}
				error={assignError.value}
				onPick={(userId) => void pickAssignee(userId)}
			/>

			<ProjectCreateModal
				open={linkFrom.value !== null}
				initialType="task"
				defaultCurrency={currency.value}
				scopeId=""
				restricted={restricted}
				linkPreset={linkFrom.value ? { ticket: linkFrom.value } : undefined}
				onClose={() => (linkFrom.value = null)}
				onCreated={(slug) => {
					linkFrom.value = null;
					try {
						globalThis.location.assign(`/projects/${slug}`);
					} catch { /* no-op */ }
				}}
			/>

			<BoardWarnings
				visible={warningVisible}
				warning={pending.value ? { kind: pending.value.kind, label: pending.value.label } : null}
				onAccept={acceptWarning}
				onCancel={cancelWarning}
			/>

			{notice.value ? <div class="brd-notice" role="status">{notice.value}</div> : null}
		</div>
	);

	/** The human column/lane label a card sits in for the active view (List view). */
	function laneLabel(c: BoardCard): string {
		return boardColumns.find((col) => col.id === laneOf(c))?.title ?? "—";
	}
}
