import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import type { JSX, TargetedMouseEvent } from "preact";
import "../styles/project-sidebar.css";
import { SidebarHeader, type SidebarMenuAction } from "../components/SidebarHeader.tsx";
import { ProjectContextCard } from "../components/ProjectContextCard.tsx";
import { type ChannelFilterKey, ChannelQuickFilters } from "../components/ChannelQuickFilters.tsx";
import { ChannelTree } from "../components/ChannelTree.tsx";
import { NormalSessionPanel } from "../components/NormalSessionPanel.tsx";
import { GroupSessionPanel } from "../components/GroupSessionPanel.tsx";
import { SessionDisputes } from "../components/SessionDisputes.tsx";
import { SessionForfeits } from "../components/SessionForfeits.tsx";
import { SessionAnswers } from "../components/SessionAnswers.tsx";
import { SessionSeatCancel } from "../components/SessionSeatCancel.tsx";
import { previewSeatCancel } from "../core/seat-cancel-view.ts";
import { SessionSittings } from "../components/SessionSittings.tsx";
import { SessionFiles } from "../components/SessionFiles.tsx";
import { SittingRoomLink } from "../components/SittingRoomLink.tsx";
import { previewDisputes } from "../core/dispute-view.ts";
import { ProjectNavSection } from "../components/ProjectNavSection.tsx";
import { ProjectRail } from "../components/ProjectRail.tsx";
import { CreateStagePopover, type StageAnchor } from "../components/CreateStagePopover.tsx";
import { stagesCreatedEpoch } from "../core/stage-events.ts";
import { ArchiveProjectDialog } from "../components/ArchiveProjectDialog.tsx";
import { CancelProjectDialog } from "../components/CancelProjectDialog.tsx";
import { DeleteProjectDialog } from "../components/DeleteProjectDialog.tsx";
import { CompleteProjectDialog } from "../components/CompleteProjectDialog.tsx";
import { ReopenProjectDialog } from "../components/ReopenProjectDialog.tsx";
import { projectCompleteCopy } from "../core/project-complete-model.ts";
import { SettlementService } from "../core/SettlementService.ts";
import {
	effectiveServiceRole,
	isSettleFirstRefusal,
	OPEN_PROJECT_CANCEL_EVENT,
	projectCancelCopy,
} from "../core/project-cancel-model.ts";
import {
	projectNavArchetype,
	projectViewLinks,
	viewLinkCurrent,
} from "../components/detail-glyphs.tsx";
import type { GeneralChannel } from "../components/ChannelTree.tsx";
import { isStagedArchetype } from "@projective/types/projects";
import {
	LaneBackLink,
	LaneCollapseButton,
	LaneFooter,
	LaneFooterActions,
	LaneIconButton,
} from "@projective/ui/navigation";
import { Toast, useToast } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { logger } from "@web/utils/logger.ts";
import { SidebarToggleIcon } from "@web/features/shell/core/nav-icons.tsx";
import {
	type DevSeamState,
	emptyWorkspace,
	groupSessionView,
	liveSessionKind,
	normalSessionView,

	previewWorkspace,
	readDevSeam,
	type SessionKind,
	subscribeDevSeam,
} from "../core/session-model.ts";
import type { SessionWorkspace } from "@projective/types/projects";
import { MIDDLE_LANE_TOGGLE_EVENT } from "@web/utils/lane-events.ts";
import { LocalKeys, readStored, writeStored } from "@web/utils/storage-keys.ts";
import { activeChannelIdOf } from "../core/chat-context.ts";
import { projectSidebarProjection } from "../core/sidebar-overlay.ts";
import { chatReadMarks, detailWithChatReads } from "../core/chat-read-marks.ts";
import { setupBaseline, setupCommitEpoch, setupDraft } from "../core/setup-store.ts";
import { ProjectSidebarService } from "../core/ProjectSidebarService.ts";
import { isTaskDetail } from "../core/task-project.ts";
import { resolveBoardAccess } from "../core/board-access.ts";
import {
	canArchiveEngagement,
	canCancelEngagement,
	canCopyOrDeleteEngagement,
	canReopenEngagement,
	deleteReplacesArchive,
	QUIET_NAV_ACTIVITY,
} from "../types/projects-types.ts";
import type { ProjectDetail, ProjectNavActivity } from "../types/projects-types.ts";
import { currentNavView } from "../core/nav-activity-model.ts";
import { toggleSaved } from "@features/saved/core/saved-state.ts";

/** SSR default open-set — the highest-traffic groups (Discussion/Sub-groups) lead expanded. */
const DEFAULT_GROUPS: Record<string, boolean> = {
	discussion: true,
	subgroups: true,
	teams: false,
	dms: false,
};

/**
 * ProjectSidebar — the contextual middle-nav sidebar for the Project Details page
 * (`/projects/[projectId]`). Icon-heavy + minimalist: it replaces the `/projects` feed in the lane
 * whenever a single engagement is open. It has two presentations, switched purely by the splitter's
 * density (`.ui-splitter[data-mode]`, driven by width) so BOTH a drag and the toggle flip it:
 *
 *   - **Expanded** — four vertical zones, top to bottom:
 *       1. the project header — a sticky row (Back + Star + kebab) over the card-less identity header;
 *       2. the **top tier** ({@link ProjectNavSection}) — the engagement's primary views as full nav
 *          rows: Overview first (the engagement's root, Decision #144), then Discussion, the
 *          archetype's Board / Timeline / Calendar, Files, Submissions and Members
 *          ({@link projectViewLinks}). On a staged engagement (a pipeline or a milestone one-off)
 *          Discussion leaves this tier for the body's Discussion group, whose General row opens the
 *          same room; the collapsed rail keeps its Discussion icon either way;
 *       3. the **contextual body**, which adapts to the archetype (below);
 *       4. a **utility footer** — the collapse toggle and, for the owner, Project details (the
 *          engagement's configuration at `/details`), nothing else.
 *   - **Collapsed** — a single clean vertical icon rail ({@link ProjectRail}) mirroring the same views.
 *
 * The contextual body is **archetype-aware** (task §3), resolved from the SSR `sessionKind` baseline
 * layered with the dev Context Switcher (`liveSessionKind`), exactly like the channel header:
 *
 *   - **One-off / pipeline** (`none`) — the channel tree: a collapsible DISCUSSION section — General
 *     (the project-wide room) then every stage's `#` channel, the owner's inline ＋ opening Create
 *     Stage — plus Teams and Private Messages when the viewer has something in them, under the quick
 *     filters.
 *   - **Normal (1-1) session** (`normal`) — {@link NormalSessionPanel}: a mini-calendar + upcoming-
 *     session widget + session counter + shared-resources links (no stage tree).
 *   - **Group session** (`group`) — {@link GroupSessionPanel}: Sub-groups + Private-messages tree,
 *     cohort vote alert, and a 1-1 continuation CTA.
 *   - **Task** (a standard engagement whose type is Task) — NO body (Decision #164). Its one
 *     conversation and its roster are top-tier links and its status and parties are on the
 *     Overview, so the lane ends at the top tier. Keyed on the engagement with the
 *     draft folded on, so switching an unsaved form's type drops the body AND swaps the top tier
 *     live; a session archetype still wins, so the dev switcher can simulate one on any row.
 *
 * Both presentations are rendered; CSS reveals exactly one, so no client width-observer is needed and
 * the collapse toggles are deterministic (the footer always collapses, the rail always expands).
 *
 * ## Live sync with the owner's setup form
 *
 * On `/projects/{slug}` the owner edits the engagement in the BODY, which is a different hydration
 * root. Both read one store — `core/setup-store.ts` — so the identity the lane draws tracks the form
 * as it is typed: the title (falling back to "Untitled Project"), the description, the engagement
 * type, and the stage list including adds, removals, renames and reorders. Nothing is copied between
 * the two regions and nothing is pushed: the form writes the draft, this island reads it, and
 * {@link projectSidebarProjection} is the ONE place the fold is expressed.
 *
 * The draft is what is drawn, never the server's acknowledgement, so a save landing mid-sentence
 * cannot flicker the sidebar back one edit. What the acknowledgement does trigger is a re-read of the
 * engagement, and only when the projection says one would change something — which is how a stage
 * created in the form acquires the channel it needs before the lane can offer a link to it.
 *
 * THIN: first paint comes from the SSR-resolved `detail`; it owns only view state (star, accordion
 * open-set, quick-filters, the Create-Stage modal) + the reactive session projection. Persistence lands
 * with the live backend behind `PROJECTS_BACKEND_LIVE` — the star, booking, and continuation are
 * optimistic/stubbed for now.
 */

export interface ProjectSidebarProps {
	/** SSR-resolved engagement, or `null` when the slug matched nothing. */
	detail: ProjectDetail | null;
	/** The routed slug (offers a retry/back even on a miss). */
	slug: string;
	/**
	 * Why the detail could not be READ (a lapsed session, an unreachable database), or absent. With
	 * no detail, the lane then says the project can't be loaded and offers Try again — never "Project
	 * not found", which would tell the reader a project they own does not exist (PRD-B1).
	 */
	loadError?: string | null;
	/** Pathname at SSR — seeds the active view link. */
	path: string;
	/**
	 * The SSR-resolved service archetype baseline (from the engagement `format`). The island re-derives
	 * it live from the dev Context Switcher after hydration, so the first byte matches the real format.
	 */
	sessionKind?: SessionKind;
	/**
	 * The viewer's activity across the lane views since they last opened each, resolved server-side.
	 * The view being opened right now is drawn without its mark and recorded as seen on arrival.
	 */
	navActivity?: ProjectNavActivity;
	/**
	 * The session workspace (Decision #171) — cohorts, sittings, the viewer's seat, the curriculum —
	 * resolved server-side for a `session` engagement; `null` otherwise. A dev-simulated session over a
	 * non-session row shows an empty one rather than invented sittings.
	 */
	sessionWorkspace?: SessionWorkspace | null;
}

export default function ProjectSidebar(props: ProjectSidebarProps): JSX.Element {
	const { detail, sessionKind = "none", navActivity = QUIET_NAV_ACTIVITY, sessionWorkspace = null } = props;

	const starred = useSignal<boolean>(detail?.starred ?? false);
	// General + Stages/Sub-groups open by default; Teams + DMs collapsed. SSR paints these defaults; the
	// persisted preference is layered in after hydration (below) to avoid a mismatch.
	const openGroups = useSignal<Record<string, boolean>>({ ...DEFAULT_GROUPS });
	const createStageOpen = useSignal<boolean>(false);
	const stageAnchor = useSignal<StageAnchor | null>(null);
	const currentPath = useSignal<string>(props.path);
	// Active channel-tree quick-filters (OR-combined); empty = show the whole tree.
	const filters = useSignal<ChannelFilterKey[]>([]);
	// The kebab's Archive project confirmation, and the write it guards while in flight.
	const archiveOpen = useSignal<boolean>(false);
	const archiving = useSignal<boolean>(false);
	// The kebab's Cancel confirmation — a brief or a bought service (Decisions #456, #467).
	const cancelOpen = useSignal<boolean>(false);
	// The kebab's Complete and Reopen confirmations (EX1, Decision #546).
	const completeOpen = useSignal<boolean>(false);
	const reopenOpen = useSignal<boolean>(false);
	const reopening = useSignal<boolean>(false);
	// The kebab's permanent Delete, and a Duplicate in flight (Decision #779).
	const deleteOpen = useSignal<boolean>(false);
	const duplicating = useSignal<boolean>(false);
	/** Mounted only when no other island has already put a stack up (they share one signal). */
	const toastMounted = useSignal<boolean>(false);
	const toast = useToast();

	// The effective service archetype — seeded from the SSR baseline (no hydration mismatch), then
	// tracked live from the dev Context Switcher, with the current seam snapshot kept for the derivations.
	const kind = useSignal<SessionKind>(sessionKind);
	const seam = useSignal<DevSeamState | null>(null);

	/**
	 * The freshest server copy of the engagement — the SSR prop until a re-read replaces it.
	 *
	 * Held in a signal rather than read straight off the prop because a write made in the setup form
	 * can create things this projection needs and cannot invent: a stage acquires its channel
	 * server-side, so until the engagement is re-read the lane knows the stage but not the room.
	 */
	const liveDetail = useSignal<ProjectDetail | null>(detail);

	/**
	 * The last unresolved-state key a completed re-read left behind — a `useRef`, not a signal,
	 * because nothing renders it and a re-render on every write would be noise.
	 */
	const settledKey = useRef<string>("");

	/**
	 * How many writes the setup form has had acknowledged, read during render so this island
	 * re-renders when one lands. It is the effect's dependency: a plain number, so the re-read below
	 * fires once per acknowledged write and never once per keystroke.
	 */
	const committed = setupCommitEpoch.value;

	/**
	 * Re-read the engagement after a write, but only when a re-read would change what can be drawn.
	 *
	 * The condition is the projection's own `stale` — a stage with no channel, or a channel for a stage
	 * the draft no longer has. A rename or a reorder is fully expressible from the draft, so those
	 * cost nothing: with auto-save on, a round trip per blur would be a request per field.
	 *
	 * Signals are `peek`ed, never read, so this effect depends on the epoch alone. `cancelled` is what
	 * makes a slow response harmless: a newer epoch tears this closure down first, so an older read can
	 * never land on top of a newer one.
	 *
	 * A FAILED read is deliberately silent. The write that triggered it has already reported its own
	 * outcome, and this one costs nothing the owner can act on — a stage row stays non-navigable until
	 * the next navigation resolves it. A second toast here would interrupt with a problem that has no
	 * remedy but waiting.
	 */
	useEffect(() => {
		if (committed === 0) return;
		const current = liveDetail.peek();
		if (!current) return;
		const { staleKey } = projectSidebarProjection(
			current,
			setupDraft.peek(),
			setupBaseline.peek(),
		);
		// Nothing outstanding, or a read has already come back and left exactly this outstanding — the
		// server cannot currently do better, so asking again would be a round trip per save forever.
		if (staleKey === "" || staleKey === settledKey.current) return;

		let cancelled = false;
		void ProjectSidebarService.detail(current.slug).then((res) => {
			if (cancelled || !res.ok || !res.data) return;
			// Recorded only on a response: a read that FAILED has resolved nothing, and marking it
			// settled would retire the retry along with it.
			settledKey.current = staleKey;
			liveDetail.value = res.data.detail;
		});
		return () => {
			cancelled = true;
		};
	}, [committed]);

	/**
	 * Re-read the engagement whenever a stage is created — here, on the Board or on the Timeline. A new
	 * stage's room exists only server-side until it is read back, so this read is unconditional, unlike
	 * the setup re-read above which first asks whether anything is outstanding. Same `cancelled` guard.
	 */
	const stagesCreated = stagesCreatedEpoch.value;
	useEffect(() => {
		if (stagesCreated === 0) return;
		const current = liveDetail.peek();
		if (!current) return;
		let cancelled = false;
		void ProjectSidebarService.detail(current.slug).then((res) => {
			if (cancelled || !res.ok || !res.data) return;
			liveDetail.value = res.data.detail;
		});
		return () => {
			cancelled = true;
		};
	}, [stagesCreated]);

	// Restore the persisted accordion open/closed preference once, client-side (never during SSR, so
	// the server-rendered defaults stay authoritative for hydration). Merged onto the defaults so a
	// newly-added group without a stored value keeps its default state.
	useEffect(() => {
		const raw = readStored("local", LocalKeys.PROJECT_CHANNEL_GROUPS);
		if (!raw) return;
		try {
			const stored = JSON.parse(raw) as Record<string, boolean>;
			openGroups.value = { ...openGroups.value, ...stored };
		} catch { /* corrupt value — ignore, keep defaults */ }
	}, []);

	/**
	 * Below the lane breakpoint the shell hides this lane, so Cancel moves into the Overview's header
	 * band (`ProjectOverviewHeader`, a server component). Its button carries `data-project-cancel`;
	 * this island — still mounted, only hidden — answers it by opening the one Cancel confirmation,
	 * which renders in a portal and so shows whatever the lane's visibility (Decision #467). The setup
	 * rig's Archive, refused because money is held, asks for it by {@link OPEN_PROJECT_CANCEL_EVENT}.
	 */
	useEffect(() => {
		const onClick = (event: MouseEvent) => {
			const target = event.target as Element | null;
			if (target?.closest?.("[data-project-complete]")) {
				event.preventDefault();
				completeOpen.value = true;
				return;
			}
			if (target?.closest?.("[data-project-reopen]")) {
				event.preventDefault();
				reopenOpen.value = true;
				return;
			}
			if (!target?.closest?.("[data-project-cancel]")) return;
			event.preventDefault();
			cancelOpen.value = true;
		};
		const onOpen = () => (cancelOpen.value = true);
		document.addEventListener("click", onClick);
		globalThis.addEventListener(OPEN_PROJECT_CANCEL_EVENT, onOpen);
		return () => {
			document.removeEventListener("click", onClick);
			globalThis.removeEventListener(OPEN_PROJECT_CANCEL_EVENT, onOpen);
		};
	}, []);

	// Track the dev Context Switcher so the archetype (and thus the whole sidebar body) live-updates when
	// the developer flips the service type — mirrors the ChannelHeader tab-set reactivity (task §2/§4).
	useEffect(() => {
		const sync = () => {
			const s = readDevSeam();
			seam.value = s;
			kind.value = liveSessionKind(sessionKind, s);
		};
		sync();
		return subscribeDevSeam(sync);
	}, [sessionKind]);

	/**
	 * Record the arrival on a lane view so its mark clears for the next navigation. Once per page:
	 * every view change is a full render, so this island mounts afresh on each. A failed write keeps
	 * the mark until the next arrival records it, so it is reported to the log and nowhere else.
	 */
	useEffect(() => {
		if (!detail) return;
		const base = `/projects/${detail.slug}`;
		const links = projectViewLinks(detail, navActivity, kind.peek());
		const here = currentNavView(links, (l) => viewLinkCurrent(props.path, base, l) !== null);
		if (!here) return;
		void ProjectSidebarService.markSeen(detail.slug, here).then((res) => {
			if (res.ok) return;
			logger.warn("Lane view not marked as seen", {
				slug: detail.slug,
				view: here,
				message: res.message,
			});
		});
	}, []);

	// The read failed rather than missed: say so, with a retry, and keep the way back.
	if (!detail && props.loadError) {
		return (
			<div class="proj-detail proj-detail--empty">
				<LaneBackLink href="/projects" label="Back to all projects" />
				<div class="proj-detail__missing" role="alert">
					<p class="proj-detail__missing-title">This project can't be loaded</p>
					<p class="proj-detail__missing-note">{props.loadError}</p>
					<div class="proj-detail__missing-action">
						<Button
							label="Try again"
							severity="neutral"
							variant="outlined"
							size="sm"
							onClick={() => globalThis.location.reload()}
						/>
					</div>
				</div>
			</div>
		);
	}

	// A slug that resolved to nothing — a calm stub with a way back, never a hard error.
	if (!detail) {
		return (
			<div class="proj-detail proj-detail--empty">
				<LaneBackLink href="/projects" label="Back to all projects" />
				<div class="proj-detail__missing">
					<p class="proj-detail__missing-title">Project not found</p>
					<p class="proj-detail__missing-note">
						“{props.slug}” doesn’t match any engagement you can access.
					</p>
				</div>
			</div>
		);
	}

	/** Star or unstar the engagement through the saved system (Decision #180), optimistic with rollback. */
	async function toggleStar(): Promise<void> {
		if (!detail) return;
		const out = await toggleSaved("project", detail.slug, !starred.value, (v) => (starred.value = v));
		if (out.message) notify(out.ok ? "success" : "danger", out.message);
	}

	function toggleGroup(key: string): void {
		const next = { ...openGroups.value, [key]: !openGroups.value[key] };
		openGroups.value = next;
		writeStored("local", LocalKeys.PROJECT_CHANNEL_GROUPS, JSON.stringify(next));
	}

	function openCreateStage(event: TargetedMouseEvent<HTMLButtonElement>): void {
		const element = event.currentTarget;
		const same = stageAnchor.value?.kind === "element" && stageAnchor.value.element === element;
		if (createStageOpen.value && same) {
			createStageOpen.value = false;
			return;
		}
		stageAnchor.value = { kind: "element", element };
		createStageOpen.value = true;
	}

	function toggleFilter(key: ChannelFilterKey): void {
		filters.value = filters.value.includes(key)
			? filters.value.filter((k) => k !== key)
			: [...filters.value, key];
	}

	/**
	 * Drive the whole middle-nav lane's width via the splitter (shared collapse event). Deterministic:
	 * the expanded footer toggle only ever collapses, the collapsed rail toggle only ever expands — each
	 * is visible solely in its own state, so no width-observer/sync is needed.
	 */
	function setLaneCollapsed(next: boolean): void {
		try {
			globalThis.dispatchEvent(
				new CustomEvent(MIDDLE_LANE_TOGGLE_EVENT, { detail: { collapsed: next } }),
			);
		} catch { /* SSR / no window — non-fatal */ }
	}

	function onMenuAction(action: SidebarMenuAction): void {
		// Open and Share resolve inside the header; Archive and Cancel write, after a confirm.
		if (action === "archive") archiveOpen.value = true;
		if (action === "cancel") cancelOpen.value = true;
		if (action === "complete") completeOpen.value = true;
		if (action === "reopen") reopenOpen.value = true;
		if (action === "delete") deleteOpen.value = true;
		if (action === "duplicate") void duplicateProject();
	}

	/** Copy the engagement as a new unpublished draft (Decision #779) and open the copy's setup. */
	async function duplicateProject(): Promise<void> {
		if (duplicating.value || !detail) return;
		duplicating.value = true;
		const res = await ProjectSidebarService.duplicate(detail.slug);
		duplicating.value = false;
		if (!res.ok || !res.data) {
			notify("danger", res.message ?? "That did not duplicate. Please try again.");
			return;
		}
		if (res.data.slug === detail.slug) {
			notify("success", res.message ?? "Project duplicated.");
			return;
		}
		go(`/projects/${res.data.slug}`);
	}

	/** Reopen the completed engagement (EX1), then reload so every view shows it active again. */
	async function reopenProject(): Promise<void> {
		if (reopening.value || !detail) return;
		reopening.value = true;
		const res = await SettlementService.reopenProject(detail.slug);
		reopening.value = false;
		if (!res.ok) {
			logger.error("Project reopen failed", { slug: detail.slug, message: res.message });
			notify("danger", res.message ?? "That did not reopen — please try again.");
			return;
		}
		globalThis.location.reload();
	}

	/** Push a toast, mounting a stack first when the page has none (they all render one signal). */
	function notify(severity: "success" | "danger", summary: string): void {
		if (!document.querySelector(".ui-toast")) toastMounted.value = true;
		toast.show({ severity, summary, life: severity === "danger" ? 6000 : 3000 });
	}

	/**
	 * Soft-archive the engagement (root CLAUDE.md §5 — the row and its history survive) and leave for
	 * the feed, exactly as the setup rig's Archive does: every view in this lane addresses a project
	 * that is no longer in circulation. A refusal stays on the page and says why, in the server's words.
	 * Nothing archives while money is held (Decision #467): that refusal opens Cancel, which settles it.
	 */
	async function archiveProject(): Promise<void> {
		if (archiving.value || !detail) return;
		archiving.value = true;
		const res = await ProjectSidebarService.archive(detail.slug);
		archiving.value = false;
		if (!res.ok) {
			if (isSettleFirstRefusal(res.errors)) {
				notify(
					"danger",
					res.message ?? "This project still holds escrow. Cancel it, which settles it first.",
				);
				cancelOpen.value = true;
				return;
			}
			logger.error("Project archive failed", { slug: detail.slug, message: res.message });
			notify("danger", res.message ?? "That did not archive — please try again.");
			return;
		}
		globalThis.location.href = "/projects";
	}

	/** Best-effort client navigation (the Propose-Time / continuation actions route to the calendar). */
	function go(href: string): void {
		try {
			globalThis.location.assign(href);
		} catch { /* SSR / no window — non-fatal */ }
	}

	const activeKind = kind.value;
	const base = `/projects/${detail.slug}`;
	const detailsCurrent = viewLinkCurrent(currentPath.value, base, { seg: "details" }) !== null;
	const calendarHref = `${base}/calendar`;
	const filesHref = `${base}/files`;

	/*
	 * The engagement as the lane draws it RIGHT NOW: the server's copy with the owner's unsaved edits
	 * folded on. Reading `setupDraft` here is the whole live-sync mechanism — the setup form writes the
	 * store on every keystroke and this island is a subscriber, so the title, description, type and
	 * stage list track the form without either side holding a copy of the other's state.
	 *
	 * On every route that is not the owner's setup surface there is no draft, and the projection hands
	 * back the server's answer unchanged — so this is one code path, not a live one beside a static one.
	 */
	// This tab's read marks go over the server's unread state first (PROJECTS CH3): the chat on screen
	// posts its mark after paint, so the request that drew the tree could not yet know it had been read.
	// They go in before the projection, because the stage rows the tree draws are the projection's.
	const projection = projectSidebarProjection(
		detailWithChatReads(liveDetail.value ?? detail, chatReadMarks.value),
		setupDraft.value,
		setupBaseline.value,
	);
	const view = projection.detail;
	const addsStage = resolveBoardAccess({
		viewerIsClient: view.viewerIsClient,
		sessionKind,
		engagementKind: view.kind,
		viewerSeated: view.viewerRole === "freelancer",
	}, seam.value).canAddStage;

	// The session projection recomputes when the archetype or the dev seam changes (both signals). It
	// derives from the immutable `slug`, so folding the draft in cannot shuffle it as the owner types.
	const now = Date.now();
	const workspace = activeKind === "none"
		? null
		: previewWorkspace(sessionWorkspace ?? emptyWorkspace(view, activeKind), seam.value?.sessionState, now);
	const normalData = activeKind === "normal" && workspace
		? normalSessionView(workspace, view, seam.value, now)
		: null;
	const groupData = activeKind === "group" && workspace ? groupSessionView(workspace, seam.value) : null;
	// The no-show section (Decision #212) reads the same workspace under the dispute dev axis.
	const disputeWorkspace = workspace ? previewDisputes(workspace, seam.value?.disputeState, now) : null;
	// A Task's lane ends at the top tier (Decision #164) — no body, so no divider above one.
	const bodyless = !normalData && !groupData && isTaskDetail(view);
	// The top tier follows the same projection, so an unsaved type switch moves it with the body. The
	// view being opened right now carries no mark: arriving is what clears it.
	const views = projectViewLinks(view, navActivity, activeKind).map((link) =>
		link.status && viewLinkCurrent(currentPath.value, base, link) !== null
			? { ...link, status: null }
			: link
	);
	// A staged engagement files its Discussion under the body's Discussion group as General, so the
	// expanded top tier drops the link; the rail keeps the full set.
	const staged = isStagedArchetype(projectNavArchetype(view, activeKind));
	const discussionLink = staged ? views.find((l) => l.key === "discussion") ?? null : null;
	const topTier = discussionLink ? views.filter((l) => l !== discussionLink) : views;
	const general: GeneralChannel | null = discussionLink
		? {
			href: `${base}/${discussionLink.seg}`,
			status: discussionLink.status,
			current: viewLinkCurrent(currentPath.value, base, discussionLink),
		}
		: null;

	return (
		<div class="proj-detail" data-service={activeKind}>
			{/* Collapsed presentation — CSS reveals it only at the narrow rail density. */}
			<ProjectRail
				detail={view}
				currentPath={currentPath.value}
				sessionKind={activeKind}
				links={views}
				onExpand={() => setLaneCollapsed(false)}
				canCreateStage={addsStage}
				onCreateStage={openCreateStage}
			/>

			{/* Expanded presentation. */}
			<div class="proj-detail__full">
				<SidebarHeader
					slug={view.slug}
					title={view.title}
					starred={starred.value}
					onToggleStar={toggleStar}
					canArchive={canArchiveEngagement(view.kind, view.viewerRole) &&
						!deleteReplacesArchive(view.kind, view.viewerRole, view.status)}
					canCopyOrDelete={canCopyOrDeleteEngagement(view.kind, view.viewerRole)}
					canCancel={canCancelEngagement(
						view.kind,
						effectiveServiceRole(view.kind, view.viewerRole, seam.value?.serviceSide),
						view.status,
					) && !deleteReplacesArchive(view.kind, view.viewerRole, view.status)}
					cancelLabel={projectCancelCopy(view.kind).commit}
					canComplete={view.viewerCanComplete === true}
					canReopen={canReopenEngagement(
						view.kind,
						effectiveServiceRole(view.kind, view.viewerRole, seam.value?.serviceSide),
						view.status,
					)}
					completeLabel={projectCompleteCopy(view.kind).commit}
					reopenLabel={projectCompleteCopy(view.kind).reopen}
					onMenuAction={onMenuAction}
				/>

				<div class="proj-detail__scroll">
					<ProjectContextCard detail={view} />

					<ProjectNavSection links={topTier} base={base} currentPath={currentPath.value} />

					{!bodyless && <hr class="proj-detail__divider" />}

					{normalData
						? (
							<NormalSessionPanel
								data={normalData}
								calendarHref={calendarHref}
								filesHref={filesHref}
							/>
						)
						: groupData
						? (
							<GroupSessionPanel
								detail={view}
								data={groupData}
								openGroups={openGroups.value}
								onToggleGroup={toggleGroup}
								onContinuation={() => go(calendarHref)}
							/>
						)
						: bodyless
						? null
						: (
							<>
								<ChannelQuickFilters active={filters.value} onToggle={toggleFilter} />

								<ChannelTree
									detail={view}
									stages={projection.stages}
									general={general}
									openGroups={openGroups.value}
									onToggleGroup={toggleGroup}
									canCreateStage={addsStage}
									onCreateStage={openCreateStage}
									filters={filters.value}
									activeChannelId={activeChannelIdOf(currentPath.value)}
								/>
							</>
						)}

					{(normalData || groupData) && disputeWorkspace
						? (
							<>
								<SittingRoomLink
									workspace={disputeWorkspace}
									onNotice={(message, severity) =>
										notify(severity === "error" ? "danger" : "success", message)}
								/>
								<SessionSittings
									workspace={disputeWorkspace}
									onNotice={(message, severity) =>
										notify(severity === "error" ? "danger" : "success", message)}
								/>
								<SessionAnswers workspace={disputeWorkspace} />
								<SessionFiles
									workspace={disputeWorkspace}
									preview={seam.value?.sessionFiles}
									onNotice={(message, severity) =>
										notify(severity === "error" ? "danger" : "success", message)}
								/>
								<SessionSeatCancel
									workspace={previewSeatCancel(disputeWorkspace, seam.value?.sessionCancelWindow, now)}
									onNotice={(message, severity) =>
										notify(severity === "error" ? "danger" : "success", message)}
								/>
								<SessionDisputes
									workspace={disputeWorkspace}
									onNotice={(message, severity) =>
										notify(severity === "error" ? "danger" : "success", message)}
								/>
								<SessionForfeits
									workspace={disputeWorkspace}
									onNotice={(message, severity) =>
										notify(severity === "error" ? "danger" : "success", message)}
								/>
							</>
						)
						: null}
				</div>

				{
					/*
					 * Utilities only — the views moved up into the top tier. The collapse toggle docks to the
					 * lane's corner (`LaneCollapseButton`), the same point the collapsed rail's expand toggle
					 * occupies, so collapsing and expanding never move the pointer. Edit project opens the
					 * configuration at `/details` (Decision #144) for review authority only — filled while
					 * that page is open — and is the one way into it on every type, a Task included.
					 */
				}
				<LaneFooter class="proj-detail__footer">
					<LaneCollapseButton
						collapsed={false}
						icon={<SidebarToggleIcon />}
						onToggle={() => setLaneCollapsed(true)}
					/>
					{view.viewerCanConfigure && (
						<LaneFooterActions>
							<LaneIconButton
								href={`${base}/details`}
								icon={<Icon name="square-pen" />}
								label="Edit project"
								tooltipPlacement="top"
								active={detailsCurrent}
								fillWhenActive
							/>
						</LaneFooterActions>
					)}
				</LaneFooter>
			</div>

			<CreateStagePopover
				open={createStageOpen}
				projectId={view.slug}
				currency={view.personal ? null : view.currency ?? null}
				anchor={stageAnchor.value}
			/>

			<ArchiveProjectDialog
				visible={archiveOpen}
				title={view.title}
				onAccept={() => void archiveProject()}
			/>

			<DeleteProjectDialog
				open={deleteOpen}
				slug={view.slug}
				title={view.title}
				canCancel={canCancelEngagement(
					view.kind,
					effectiveServiceRole(view.kind, view.viewerRole, seam.value?.serviceSide),
					view.status,
				)}
				onDeleted={() => (globalThis.location.href = "/projects")}
				onFallback={(action) => {
					if (action === "cancel") cancelOpen.value = true;
					else archiveOpen.value = true;
				}}
			/>

			<CancelProjectDialog
				open={cancelOpen}
				projectId={view.slug}
				title={view.title}
				kind={view.kind}
				onCancelled={() => globalThis.location.reload()}
			/>

			<CompleteProjectDialog
				open={completeOpen}
				projectId={view.slug}
				title={view.title}
				kind={view.kind}
				onCompleted={() => globalThis.location.reload()}
			/>

			<ReopenProjectDialog
				visible={reopenOpen}
				title={view.title}
				kind={view.kind}
				onAccept={() => void reopenProject()}
			/>

			{toastMounted.value ? <Toast position="bottom-center" /> : null}
		</div>
	);
}
