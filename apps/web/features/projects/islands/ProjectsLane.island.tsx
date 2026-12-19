import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import type { JSX } from "preact";
import "../styles/projects-lane.css";
import { Message, Toast, useToast } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import {
	LaneBar,
	LaneCollapseButton,
	LaneEmpty,
	LaneFilterPopover,
	type LaneFilterSortOption,
	LaneFooterSlots,
	LaneHead,
	LaneList,
} from "@projective/ui/navigation";
import { LaneSearchField } from "@features/shortcuts/components/LaneSearchField.tsx";
import { type CardMenuAction, ProjectCard } from "../components/ProjectCard.tsx";
import { ArchiveProjectDialog } from "../components/ArchiveProjectDialog.tsx";
import { CancelProjectDialog } from "../components/CancelProjectDialog.tsx";
import { DeleteProjectDialog } from "../components/DeleteProjectDialog.tsx";
import { isSettleFirstRefusal } from "../core/project-cancel-model.ts";
import { LaneTabs } from "../components/LaneTabs.tsx";
import { RoleToggle } from "../components/RoleToggle.tsx";
import { ServiceModifier } from "../components/ServiceModifier.tsx";
import { UtilityShortcuts } from "../components/UtilityShortcuts.tsx";
import { IncomingRequests } from "../components/IncomingRequests.tsx";
import { FilterPanel } from "../components/FilterPanel.tsx";
import { CreateMenu } from "../components/CreateMenu.tsx";
import { ProjectCreateModal } from "../components/ProjectCreateModal.tsx";
import { PlusIcon, SearchIcon, SlidersIcon } from "../components/glyphs.tsx";
import { SidebarToggleIcon } from "@web/features/shell/core/nav-icons.tsx";
import { MIDDLE_LANE_TOGGLE_EVENT } from "@web/utils/lane-events.ts";
import { ProjectSidebarService } from "../core/ProjectSidebarService.ts";
import { canCancelEngagement, defaultProjectSortDir } from "../types/projects-types.ts";
import { readCachedParams, writeCachedParams } from "../core/filter-cache.ts";
import {
	FEED_CACHE_TTL_MS,
	feedCacheKey,
	laneListMode,
	PROJECTS_CACHE_PREFIX,
} from "../core/feed-cache.ts";
import { ProjectCardPlaceholders } from "../components/ProjectCardPlaceholders.tsx";
import { invalidateCache, readCache, writeCache } from "@web/utils/query-cache.ts";
import {
	DEFAULT_PROJECT_PARAMS,
	popoverActiveCount,
	serializeProjectParams,
	toSearchParams,
} from "../core/projects-state.ts";
import type { ProjectFeedParams } from "../core/projects-state.ts";
import type {
	ProjectFeedPayload,
	ProjectInvolvement,
	ProjectQuickFilter,
	ProjectSort,
	ProjectSortDir,
	ProjectSummary,
	ProjectTypeChoice,
	ProjectView,
	ScopeOption,
} from "../types/projects-types.ts";
import { IS_DEV } from "@web/utils/dev.ts";
import { useRestricted } from "@web/features/shell/hooks/useRestricted.ts";
import { logger } from "@web/utils/logger.ts";
import { toggleSaved } from "@features/saved/core/saved-state.ts";
import {
	type DevPersona,
	type DevSeamState,
	personaCanProvide,
	readDevSeam,
	subscribeDevSeam,
} from "@web/utils/dev-seam.ts";

/**
 * ProjectsLane — the spacious, tactile `/projects` middle-nav feed. THIN: no query logic — first
 * paint comes from the SSR `initial` {@link ProjectFeedPayload}, and every refinement is fetched from
 * `/api/projects/*` via the dumb {@link ProjectSidebarService}; the fat `ProjectBackendService` owns
 * filtering/sorting/grouping.
 *
 * The header is deliberately calm: friendly `Projects | Services` tabs at the peak (shown only for
 * accounts that can offer services — a client/business account has no Services side, so the tabs are
 * hidden and the feed stays on `projects`), then a growing search with a single Filter action (the
 * facets, sort and direction live in the shared `LaneFilterPopover`, so the list keeps its breathing
 * room). A permanent service-queue modifier appears on the Services tab. Below sits the **involvement
 * row**: a prominent ownership toggle (All · Owner · Working — owner/client/admin vs. worker engagements)
 * paired with the permanent quick-filter shortcuts (Starred · Unread · New tickets · Revision requested
 * · Pending review). A **sticky sidebar footer** carries the incoming-request toggles, the Create
 * action, and a lane collapse/expand toggle (dispatched to the shell splitter via
 * {@link MIDDLE_LANE_TOGGLE_EVENT}). Applied filters are cached per context id (the Continuity rule).
 *
 * Every feed read is stale-while-revalidate through `feed-cache` (the client query cache): the SSR
 * first page is written through under its params, and a param set read before in this tab paints at
 * once and is re-read behind the rows without a dim. A param set with no entry keeps the outgoing rows
 * up, dimmed and `aria-busy`, or, with no card on screen, draws {@link ProjectCardPlaceholders} at the
 * real card geometry, never "Nothing here yet" for an answer that has not arrived.
 */

const SEARCH_DEBOUNCE_MS = 220;

/**
 * Higher-level layout zones the lane's `bottom-end` menus must never slide under. The 19rem Smart
 * Filter panel, right-aligned to a trigger near the far edge of the ~280px middle-nav lane, otherwise
 * clamps only to the viewport and overlaps the primary site sidebar. Passed to the {@link Popover}
 * edge-detection so the panel shifts right, clearing the rail; re-measured live, so a
 * collapsed/expanded sidebar stays honoured.
 */
const SHELL_AVOID = [".ui-app-shell__sidebar"] as const;

const SORT_OPTS: readonly LaneFilterSortOption<ProjectSort>[] = [
	{ value: "recent", label: "Recent" },
	{ value: "priority", label: "Priority" },
	{ value: "alphabetical", label: "A–Z" },
];

/**
 * DEV-ONLY. The default feed scope/filtering a simulated {@link DevPersona} lands on — the "Initial
 * Project Scope & Filtering" rule the Dev Tools Context Switcher drives:
 *
 *  - **client**            → all available user projects (`involvement: all`, active context).
 *  - **business**          → scoped to the projects that business owns (`involvement: owner`, the
 *                            business workspace pinned as `scopeId`; the specific workspace is the
 *                            simulated `activeEntity` when it names one, else the first business scope).
 *  - **freelancer / team** → the freelancing context: active assignments (`involvement: worker`).
 *
 * Pure — no `IS_DEV` gate needed here (it is only ever reached from the `IS_DEV`-guarded seam effect,
 * so the whole path tree-shakes out of production).
 */
function personaDefaultParams(
	persona: DevPersona,
	scopes: readonly ScopeOption[],
	entity: string,
): ProjectFeedParams {
	const base = { ...DEFAULT_PROJECT_PARAMS };
	switch (persona) {
		case "business": {
			const named = entity ? scopes.find((s) => s.id === entity || s.handle === entity) : undefined;
			const biz = named ?? scopes.find((s) => s.type === "business");
			return {
				...base,
				view: "projects",
				involvement: "owner",
				scope: "context",
				scopeType: biz?.type ?? null,
				scopeId: biz?.id ?? "",
			};
		}
		case "freelancer":
		case "team":
			return { ...base, view: "projects", involvement: "worker" };
		case "client":
		default:
			return { ...base, view: "projects", involvement: "all" };
	}
}

export interface ProjectsLaneProps {
	/** SSR-resolved initial query. */
	initialParams: ProjectFeedParams;
	/** SSR-resolved first page of the feed. */
	initial: ProjectFeedPayload;
	/** The actor's active context id — the cache partition key. */
	activeContextId: string;
	/** Human label of the active context. */
	activeContextLabel: string;
	/**
	 * Whether the acting account can offer/deliver services (freelancer/seller capability). When
	 * `false` (a client/business account) the Projects/Services tab split is redundant — every
	 * engagement is a client-side project — so the tabs and the service-queue modifier are hidden and
	 * the feed stays pinned to the `projects` view.
	 */
	canOfferServices: boolean;
	/**
	 * The currency a newly created project is SEEDED in — the viewer's resolved money context,
	 * threaded from SSR rather than read in the browser so the Quick-Init modal opens already showing
	 * the currency the server would store, never one it corrects a moment later.
	 */
	defaultCurrency: string;
	/** Pathname at SSR — seeds the focused-card highlight. */
	path: string;
	/** The viewer is a restricted (13–17) account, as the server resolved it (Decision #192). */
	restricted: boolean;
	/**
	 * Why the SSR read of the first page failed (a lapsed session, an unreachable database), or
	 * `null`. While it is set and no row is on screen, the list says so with a retry rather than
	 * "Nothing here yet" (PRD-B1).
	 */
	initialError?: string | null;
}

export default function ProjectsLane(props: ProjectsLaneProps): JSX.Element {
	const restricted = useRestricted(props.restricted);
	const params = useSignal<ProjectFeedParams>(props.initialParams);
	const payload = useSignal<ProjectFeedPayload>(props.initial);
	const queryText = useSignal<string>(props.initialParams.q);
	const loading = useSignal<boolean>(false);
	/** The last feed read's refusal while the lane holds no rows to keep up — see {@link run}. */
	const loadError = useSignal<string | null>(props.initialError ?? null);
	const currentPath = useSignal<string>(props.path);
	const createOpen = useSignal<boolean>(false);
	// The Quick-Init modal's own state. Two signals rather than one nullable format, because the format
	// has to SURVIVE the close: the modal animates out, and clearing the work-flow at the moment the
	// dialog starts leaving would repaint its fields under the reader's cursor on the way.
	const modalOpen = useSignal<boolean>(false);
	const modalType = useSignal<ProjectTypeChoice>("pipeline");
	const filterOpen = useSignal<boolean>(false);
	const collapsed = useSignal<boolean>(false);
	/** DEV-ONLY. The active simulated persona (from the Dev Tools Context Switcher), or `null` for the
	 * real session. Drives the Projects/Services tabs + ownership toggle visibility. Always `null` in
	 * production (the seam is never written and `readDevSeam` returns `null`). */
	const devPersona = useSignal<DevPersona | null>(null);
	/** The card whose kebab asked to archive it — held while the confirmation is up. */
	const archiveTarget = useSignal<ProjectSummary | null>(null);
	const archiveOpen = useSignal<boolean>(false);
	const archiving = useSignal<boolean>(false);
	/**
	 * The card whose kebab asked to cancel it — a brief or a bought service — while the one Cancel
	 * confirmation is up (Decision #467). Also opened by an archive refused over held money.
	 */
	const cancelTarget = useSignal<ProjectSummary | null>(null);
	const cancelOpen = useSignal<boolean>(false);
	/** The card whose kebab asked to delete it permanently, while that dialog is up (Decision #779). */
	const deleteTarget = useSignal<ProjectSummary | null>(null);
	const deleteOpen = useSignal<boolean>(false);
	/** A duplicate in flight, so a double press makes one copy. */
	const duplicating = useSignal<boolean>(false);
	/** Mounted only when no other island has already put a stack up (they share one signal). */
	const toastMounted = useSignal<boolean>(false);
	const toast = useToast();

	// `ReturnType<typeof setTimeout>` keeps this env-agnostic: the modal chain pulls Quill's types
	// (which include `@types/node`), so a browser `setTimeout` may type as `Timeout` here, not `number`.
	const debounce = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const reqId = useRef<number>(0);
	/** DEV-ONLY. The last-applied `persona|entity` seam key, so a mere ownership/role tweak doesn't
	 * needlessly re-scope the feed (only a persona or active-entity change does). */
	const devKey = useRef<string | null>(null);

	/**
	 * Read a param set, guarding against out-of-order responses, and (by default) remember it as the
	 * context's filters. `cache: false` is used for DEV persona-driven scopes so a simulated context
	 * never pollutes the real per-context filter cache (which would leak into a later real-session
	 * reload).
	 *
	 * Stale-while-revalidate through `feed-cache`: a cached answer for the param set is painted at once
	 * with no dim; a fresh one is not re-read unless `revalidate` asks (a read the page makes as it
	 * loads, when the reader expects the server's current answer), and a stale one is re-read behind
	 * it. With no entry, `loading` holds the outgoing rows dimmed — or, with none on screen, the
	 * placeholder cards — until the answer lands. Only a successful read is written to the cache.
	 */
	async function run(next: ProjectFeedParams, cache = true, revalidate = false): Promise<void> {
		params.value = next;
		if (cache) writeCachedParams(props.activeContextId, next);
		const token = ++reqId.current;
		const key = feedCacheKey(next);
		const hit = readCache<ProjectFeedPayload>(key);
		if (hit) {
			payload.value = hit.data;
			loadError.value = null;
		}
		loading.value = hit === null;
		if (hit && !hit.stale && !revalidate) return;
		const res = await ProjectSidebarService.list(next);
		if (token !== reqId.current) return; // a newer request superseded this one
		loading.value = false;
		if (res.ok && res.data) {
			payload.value = res.data;
			loadError.value = null;
			writeCache(key, res.data, FEED_CACHE_TTL_MS);
			return;
		}
		logger.error("Projects feed refine failed", { params: next, message: res.message });
		// With no rows on screen the list itself says the read failed, with a retry: "Nothing here
		// yet" would tell the reader they have no projects, which is a different and false statement.
		if (payload.value.count === 0) {
			loadError.value = res.message ??
				"Your projects can't be loaded right now — please try again.";
			return;
		}
		// Otherwise the previous rows stay up, and the reader is told the filter they chose did not apply.
		notify("danger", res.message ?? "Couldn’t refresh your projects — please try again.");
	}

	/** Push a toast, mounting a stack first when the page has none (they all render one signal). */
	function notify(severity: "success" | "danger", summary: string): void {
		if (!document.querySelector(".ui-toast")) toastMounted.value = true;
		toast.show({ severity, summary, life: severity === "danger" ? 6000 : 3000 });
	}

	function onLinkCopied(ok: boolean): void {
		notify(ok ? "success" : "danger", ok ? "Link copied" : "Couldn't copy the link");
	}

	/** Apply a param change: sync the URL (shareable) then read it (see {@link run}). */
	function apply(next: ProjectFeedParams, cache = true, revalidate = false): void {
		const path = serializeProjectParams(next);
		try {
			globalThis.history?.replaceState(null, "", path);
			currentPath.value = globalThis.location?.pathname ?? currentPath.value;
		} catch { /* SSR / history unavailable — non-fatal */ }
		void run(next, cache, revalidate);
	}

	// The SSR first page is the freshest answer this tab can hold for its params: write it through, so
	// flipping a filter away and back paints it at once. Declared before the effects below, which may
	// re-scope the feed on mount. A refused first read has no answer to remember.
	useEffect(() => {
		if (props.initialError) return;
		writeCache(feedCacheKey(props.initialParams), props.initial, FEED_CACHE_TTL_MS);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	// DEV-ONLY. Consume the Dev Tools Context Switcher persona: reflect the persona's capability into the
	// chrome (tabs / role toggle) and re-scope the feed to the persona's default view when the simulated
	// persona or active entity changes. Reverts to the real-context SSR params when the override is off.
	// The whole effect tree-shakes out of production (guarded by `IS_DEV`; the seam is never written).
	useEffect(() => {
		if (!IS_DEV) return;
		const keyOf = (s: DevSeamState | null) => (s?.enabled ? `${s.persona}|${s.entity}` : null);
		const applySeam = (s: DevSeamState | null) => {
			const key = keyOf(s);
			if (key === devKey.current) return; // ownership/role tweak only — no re-scope needed
			devKey.current = key;
			if (s?.enabled) {
				devPersona.value = s.persona;
				const next = personaDefaultParams(s.persona, payload.value.scopes, s.entity);
				queryText.value = next.q;
				apply(next, false); // dev-simulated scope: do not pollute the real filter cache
			} else {
				devPersona.value = null;
				queryText.value = props.initialParams.q;
				apply(props.initialParams, false);
			}
		};
		const initial = readDevSeam();
		devKey.current = keyOf(initial);
		if (initial?.enabled) {
			devPersona.value = initial.persona;
			const next = personaDefaultParams(initial.persona, payload.value.scopes, initial.entity);
			queryText.value = next.q;
			apply(next, false, true);
		}
		return subscribeDevSeam(applySeam);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	// Continuity: on a bare `/projects` (no query), restore this context's last-applied filters. Their
	// cached answer, when this tab holds one, paints at once; the page has just loaded, so it is always
	// re-read behind the rows.
	useEffect(() => {
		// A live DEV persona owns the initial scope instead (see the seam effect above), so don't also
		// restore the real context's cached filters on top of it.
		if (IS_DEV && readDevSeam()?.enabled) return;
		const bare = toSearchParams(props.initialParams).toString() === "";
		if (!bare) return;
		const cached = readCachedParams(props.activeContextId);
		if (cached && toSearchParams(cached).toString() !== "") {
			queryText.value = cached.q;
			apply(cached, true, true);
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	// The global header's Create menu deep-links here rather than to a page of its own, because the
	// Quick-Init modal is the only create surface and it lives inside this island. The marker is
	// stripped from the URL as soon as it is read: it is an instruction, not a piece of feed state, and
	// leaving it behind would re-open the modal on every reload and on every Back into this entry.
	useEffect(() => {
		try {
			const url = new URL(globalThis.location.href);
			if (url.searchParams.get("create") !== "1") return;
			url.searchParams.delete("create");
			globalThis.history?.replaceState(null, "", `${url.pathname}${url.search}`);
			modalType.value = "pipeline";
			modalOpen.value = true;
		} catch { /* SSR / no location — non-fatal */ }
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	// Seed the collapse toggle's state from the splitter's persisted density so the icon matches on load.
	useEffect(() => {
		try {
			const el = globalThis.document?.querySelector(".ui-splitter");
			collapsed.value = (el as HTMLElement | null)?.dataset.mode === "collapsed";
		} catch { /* no DOM — non-fatal */ }
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	function onSearch(value: string): void {
		queryText.value = value;
		if (debounce.current) clearTimeout(debounce.current);
		debounce.current = setTimeout(
			() => apply({ ...params.value, q: value.trim() }),
			SEARCH_DEBOUNCE_MS,
		);
	}

	function onSelectView(view: ProjectView): void {
		apply({ ...params.value, view });
	}

	/** Switch the ownership axis — owner/client/admin vs. worker/contributor engagements. */
	function onSelectInvolvement(involvement: ProjectInvolvement): void {
		apply({ ...params.value, involvement });
	}

	function onQuick(key: ProjectQuickFilter): void {
		const cur = params.value.quick;
		const quick = cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key];
		apply({ ...params.value, quick });
	}

	/** The footer Incoming toggle: show every inbound request awaiting acceptance, or clear back. */
	function onToggleIncoming(): void {
		const on = params.value.requests.length > 0;
		apply({ ...params.value, requests: on ? [] : ["client_invite", "service_request"] });
	}

	/** Collapse/expand the whole middle-nav lane — mirrors the main-nav rail toggle via the splitter. */
	function onToggleCollapse(): void {
		const next = !collapsed.value;
		collapsed.value = next;
		try {
			globalThis.dispatchEvent(
				new CustomEvent(MIDDLE_LANE_TOGGLE_EVENT, { detail: { collapsed: next } }),
			);
		} catch { /* SSR / no window — non-fatal */ }
	}

	function onSort(sort: ProjectSort): void {
		apply({ ...params.value, sort, dir: defaultProjectSortDir(sort) });
	}

	function onDirection(dir: ProjectSortDir): void {
		apply({ ...params.value, dir });
	}

	function onServiceQueue(serviceId: string): void {
		apply({ ...params.value, serviceId });
	}

	/**
	 * Star or unstar a project through the saved system (Decision #180), optimistic with rollback. The
	 * save is a `/api/saved` write, which the projects transport never sees, so a landed one drops the
	 * lane's cache here: every cached answer, the Starred filter's included, predates it.
	 */
	async function onToggleStar(id: string): Promise<void> {
		const row = payload.value.items.find((r) => r.id === id);
		if (!row) return;
		const set = (starred: boolean) => {
			const rows = (items: ProjectSummary[]) =>
				items.map((r) => (r.id === id ? { ...r, starred } : r));
			payload.value = { ...payload.value, items: rows(payload.value.items) };
		};
		const out = await toggleSaved("project", row.slug, !row.starred, set);
		if (out.ok) invalidateCache(PROJECTS_CACHE_PREFIX);
		if (out.message) notify(out.ok ? "success" : "danger", out.message);
	}

	function onMenuAction(id: string, action: CardMenuAction): void {
		const item = payload.value.items.find((r) => r.id === id);
		if (!item) return;
		if (action === "cancel") {
			cancelTarget.value = item;
			cancelOpen.value = true;
			return;
		}
		if (action === "duplicate") {
			void duplicateProject(item);
			return;
		}
		if (action === "delete") {
			deleteTarget.value = item;
			deleteOpen.value = true;
			return;
		}
		archiveTarget.value = item;
		archiveOpen.value = true;
	}

	/**
	 * Copy the card's project as a new unpublished draft (Decision #779) and open the copy's setup, as a
	 * fresh create does: the owner's next act is to rename and adjust it.
	 */
	async function duplicateProject(item: ProjectSummary): Promise<void> {
		if (duplicating.value) return;
		duplicating.value = true;
		const res = await ProjectSidebarService.duplicate(item.slug);
		duplicating.value = false;
		if (!res.ok || !res.data) {
			notify("danger", res.message ?? "That did not duplicate. Please try again.");
			return;
		}
		invalidateCache(PROJECTS_CACHE_PREFIX);
		if (res.data.slug === item.slug) {
			notify("success", res.message ?? "Project duplicated.");
			return;
		}
		try {
			globalThis.location.assign(`/projects/${res.data.slug}`);
		} catch { /* no-op */ }
	}

	/**
	 * The card's project is gone for good (Decision #779). Deleting the engagement open in the body
	 * leaves for the bare feed, as an archive does; any other re-reads the feed.
	 */
	function onDeleted(slug: string, message: string | null): void {
		deleteTarget.value = null;
		invalidateCache(PROJECTS_CACHE_PREFIX);
		if (isActiveCard(slug)) {
			globalThis.location.href = "/projects";
			return;
		}
		notify("success", message ?? "Project deleted.");
		void run(params.value, false);
	}

	/** A blocked delete handed over to the soft door that fits it. */
	function onDeleteFallback(action: "archive" | "cancel"): void {
		const item = deleteTarget.value;
		deleteTarget.value = null;
		if (!item) return;
		if (action === "cancel") {
			cancelTarget.value = item;
			cancelOpen.value = true;
			return;
		}
		archiveTarget.value = item;
		archiveOpen.value = true;
	}

	/**
	 * The card's engagement was cancelled: its money settled and it reads Cancelled. Re-read the feed,
	 * as an archive does, so the card rests with the server's status; the engagement open in the body
	 * reloads so every view in it shows the ended state.
	 */
	function onCancelled(slug: string, message: string | null): void {
		cancelTarget.value = null;
		if (isActiveCard(slug)) {
			globalThis.location.reload();
			return;
		}
		notify("success", message ?? "Cancelled.");
		void run(params.value, false);
	}

	/**
	 * Soft-archive the confirmed card (root CLAUDE.md §5 — the row and its history survive), then
	 * re-read the feed rather than splicing the row out: counts and groups are the server's, and a
	 * locally patched list is a second filter that eventually disagrees with the first. Archiving the
	 * engagement currently open in the body leaves for the bare feed, since that page now addresses a
	 * project nobody can reach.
	 */
	async function archiveProject(): Promise<void> {
		const target = archiveTarget.value;
		if (!target || archiving.value) return;
		archiving.value = true;
		const res = await ProjectSidebarService.archive(target.slug);
		archiving.value = false;
		archiveTarget.value = null;
		if (!res.ok) {
			// Nothing archives while money is held (Decision #467): Cancel settles it, so offer it.
			if (isSettleFirstRefusal(res.errors)) {
				notify(
					"danger",
					res.message ?? "This project still holds escrow. Cancel it, which settles it first.",
				);
				cancelTarget.value = target;
				cancelOpen.value = true;
				return;
			}
			logger.error("Project archive failed", { slug: target.slug, message: res.message });
			notify("danger", res.message ?? "That did not archive — please try again.");
			return;
		}
		if (isActiveCard(target.slug)) {
			globalThis.location.href = "/projects";
			return;
		}
		notify("success", res.message ?? "Project archived.");
		void run(params.value, false);
	}

	function resetFilters(): void {
		queryText.value = "";
		// Reset every filter but keep the resting view controls (the view tab + ownership axis).
		apply({
			...DEFAULT_PROJECT_PARAMS,
			view: params.value.view,
			involvement: params.value.involvement,
		});
	}

	/**
	 * Launch the create modal (replacing the retired `/projects/create` page) with the picked type
	 * preselected. The kind arrives already narrowed to {@link ProjectTypeChoice} — the three the
	 * product offers — so there is no fold from a wider vocabulary and nothing to guess.
	 */
	// The footer's label is "Create project" on BOTH tabs. This menu only mints projects — a service
	// listing is authored provider-side in the catalogue composer — and a button reading "Create
	// service" while opening a project form names something the surface behind it cannot make.
	function openCreate(kind: ProjectTypeChoice): void {
		createOpen.value = false;
		modalType.value = kind;
		modalOpen.value = true;
	}

	/**
	 * A minted draft — close the modal and route to its Stage-2 workspace by **slug**.
	 *
	 * This used to navigate by uuid, because the owner's first act on that surface is usually to rename
	 * the project and a title-derived slug went stale the moment they did. The slug is minted opaquely
	 * now and the database refuses to let it move, so it cannot go stale — and the uuid no longer
	 * routes, so navigating by it would land a successful create on a 404.
	 */
	function onCreated(slug: string): void {
		modalOpen.value = false;
		try {
			globalThis.location.assign(`/projects/${slug}`);
		} catch { /* no-op */ }
	}

	const feed = payload.value;
	const active = params.value;
	// Whether the acting account can offer/deliver services — from the SSR-resolved real context, OR the
	// DEV Context Switcher persona when one is simulated (freelancer/team can provide; client/business
	// cannot). Drives the Projects/Services tabs, the ownership role toggle, and the service-queue
	// modifier. In production `devPersona` is always `null`, so this is exactly `props.canOfferServices`.
	const canProvide = devPersona.value
		? personaCanProvide(devPersona.value)
		: props.canOfferServices;
	// The Services tab only exists for accounts that can deliver services; otherwise everything is a
	// client-side project (the view is pinned to `projects`).
	const isServices = canProvide && active.view === "engagements";
	const filterCount = popoverActiveCount(active);
	const isActiveCard = (slug: string) => currentPath.value === `/projects/${slug}`;
	const listMode = laneListMode({
		count: feed.count,
		loading: loading.value,
		loadError: loadError.value,
	});
	// The dim and `aria-busy` belong to content left on screen while a read is in flight. The
	// placeholder region carries its own `aria-busy` and must not be dimmed.
	const busy = loading.value && listMode !== "placeholder";

	return (
		<div class="proj-lane" data-loading={busy ? "true" : undefined}>
			<LaneHead>
				{canProvide && <LaneTabs view={active.view} onSelect={onSelectView} />}

				<LaneBar>
					<LaneSearchField
						value={queryText.value}
						placeholder={isServices ? "Search services & clients" : "Search projects"}
						label="Search"
						icon={SearchIcon}
						onInput={onSearch}
					/>

					<LaneFilterPopover
						open={filterOpen}
						active={filterCount}
						icon={SlidersIcon}
						avoid={SHELL_AVOID}
						onReset={resetFilters}
						sort={{
							options: SORT_OPTS,
							value: active.sort,
							direction: active.dir,
							onSort,
							onDirection,
						}}
					>
						<FilterPanel
							view={active.view}
							params={active}
							scopes={feed.scopes}
							services={feed.services}
							onApply={apply}
						/>
					</LaneFilterPopover>

					{/* The lane's one create, in its head (Decision #775): the footer keeps utilities only. */}
					<CreateMenu open={createOpen} icon={PlusIcon} onPick={openCreate} presentation="icon" />
				</LaneBar>

				{isServices && (
					<ServiceModifier
						services={feed.services}
						value={active.serviceId}
						onSelect={onServiceQueue}
					/>
				)}

				<div class="proj-lane__involvement">
					{
						/* The ownership role toggle (owner-as-client vs. worker-as-contributor) is only
					    meaningful for accounts that both own and deliver work — freelancers & teams. A
					    client/business acts purely in an owner/client capacity, so it is hidden for them
					    (mirrors the Projects/Services tab rule). */
					}
					{canProvide && <RoleToggle value={active.involvement} onSelect={onSelectInvolvement} />}
					<UtilityShortcuts quick={active.quick} onToggleQuick={onQuick} />
				</div>
			</LaneHead>

			<LaneList label="Projects" busy={busy}>
				{listMode === "failure"
					? (
						<div class="proj-lane__failure">
							<Message severity="danger" variant="subtle" size="sm">{loadError.value}</Message>
							<Button
								label="Try again"
								severity="neutral"
								variant="outlined"
								size="sm"
								loading={loading.value}
								onClick={() => void run(params.value)}
							/>
						</div>
					)
					: listMode === "placeholder"
					? <ProjectCardPlaceholders />
					: listMode === "empty"
					? (
						<LaneEmpty
							title="Nothing here yet"
							note={filterCount > 0 || active.scope === "global" || active.q
								? "Try clearing a filter or widening your scope."
								: isServices
								? "Services you deliver will appear here."
								: "Projects you own or contribute to will appear here."}
						/>
					)
					: feed.items.map((item) => (
						<ProjectCard
							key={item.id}
							item={item}
							active={isActiveCard(item.slug)}
							onToggleStar={onToggleStar}
							onMenuAction={onMenuAction}
							onCopied={onLinkCopied}
						/>
					))}
			</LaneList>

			<LaneFooterSlots
				collapse={
					<LaneCollapseButton
						collapsed={collapsed.value}
						icon={<SidebarToggleIcon />}
						onToggle={onToggleCollapse}
					/>
				}
				utilities={
					<IncomingRequests
						count={feed.incomingCount}
						active={active.requests.length > 0}
						onToggle={onToggleIncoming}
					/>
				}
			/>

			<ProjectCreateModal
				open={modalOpen.value}
				initialType={modalType.value}
				defaultCurrency={props.defaultCurrency}
				scopeId={props.activeContextId}
				restricted={restricted}
				onClose={() => (modalOpen.value = false)}
				onCreated={onCreated}
			/>

			<ArchiveProjectDialog
				visible={archiveOpen}
				title={archiveTarget.value?.title ?? null}
				onAccept={() => void archiveProject()}
			/>

			<DeleteProjectDialog
				open={deleteOpen}
				slug={deleteTarget.value?.slug ?? null}
				title={deleteTarget.value?.title ?? null}
				canCancel={deleteTarget.value
					? canCancelEngagement(
						deleteTarget.value.kind,
						deleteTarget.value.viewerRole,
						deleteTarget.value.status,
					)
					: false}
				onDeleted={onDeleted}
				onFallback={onDeleteFallback}
			/>

			{cancelTarget.value
				? (
					<CancelProjectDialog
						open={cancelOpen}
						projectId={cancelTarget.value.slug}
						title={cancelTarget.value.title}
						kind={cancelTarget.value.kind}
						onCancelled={(_result, message) => onCancelled(cancelTarget.value?.slug ?? "", message)}
					/>
				)
				: null}

			{toastMounted.value ? <Toast position="bottom-center" /> : null}
		</div>
	);
}
