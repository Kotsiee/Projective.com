import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import type { JSX } from "preact";
import "../styles/projects-lane.css";
import { Icon } from "@projective/ui/icons";
import {
	CanvasContextMenu,
	LaneFilterPopover,
	MiddleLane,
	useLaneState,
} from "@projective/ui/navigation";
import { openSettings } from "@features/settings/core/settings-bridge.ts";
import { laneCollapse } from "@web/features/shell/core/lane-collapse.tsx";
import { LaneSearchField } from "@features/shortcuts/components/LaneSearchField.tsx";
import { ProjectCard } from "../components/ProjectCard.tsx";
import { PROJECT_LANE_SORTS, projectLaneMenu } from "../core/project-lane-menu.ts";
import { type ProjectChange, useProjectActions } from "../hooks/useProjectActions.tsx";
import { RoleToggle } from "../components/RoleToggle.tsx";
import { ServiceModifier } from "../components/ServiceModifier.tsx";
import { UtilityShortcuts } from "../components/UtilityShortcuts.tsx";
import { FilterPanel } from "../components/FilterPanel.tsx";
import { SearchIcon, SlidersIcon } from "../components/glyphs.tsx";
import {
	projectCreate,
	ProjectRailRow,
	ProjectsEmpty,
	ProjectsFailure,
	projectTabs,
} from "../components/ProjectLaneParts.tsx";
import { ProjectSidebarService } from "../core/ProjectSidebarService.ts";
import { defaultProjectSortDir } from "../types/projects-types.ts";
import { laneToggleRows } from "@web/utils/canvas-menu-rows.ts";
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
	isFeedNarrowed,
	laneFilterCount,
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
import { onCreated, openCreateModal } from "@web/features/shell/core/create-bridge.ts";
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
 * ProjectsLane — the `/projects` middle-nav feed, on the shared `MiddleLane` (Decisions #782, #785). THIN: no
 * query logic — first paint comes from the SSR `initial` {@link ProjectFeedPayload}, and every
 * refinement is fetched from `/api/projects/*` via the dumb {@link ProjectSidebarService}; the fat
 * `ProjectBackendService` owns filtering, sorting and grouping.
 *
 * Projects | Services head the lane for an account that can offer services; a client or business
 * account has no Services side, so it has no tabs and the feed stays on `projects`. The Services tab
 * puts its service queue under them. Then the search beside one Filter action (facets, sort and
 * direction live in the shared `LaneFilterPopover`), and a wrapping row of quick filters: the ownership
 * switch (All · Owner · Working) and the shortcuts (Saved · Unread · New tickets · Revision requested ·
 * Pending review). A compact or closed lane folds that row into the popover, whose trigger then carries
 * the number of filters on.
 *
 * The footer is the create, which follows the tab; Invitations and requests, a toggle that holds the
 * feed to what waits on the reader; and notification settings. Applied filters are cached per context id
 * (the Continuity rule).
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
	/** Pathname at SSR — seeds the focused-card highlight. */
	path: string;
	/**
	 * Why the SSR read of the first page failed (a lapsed session, an unreachable database), or
	 * `null`. While it is set and no row is on screen, the list says so with a retry rather than
	 * "Nothing here yet" (PRD-B1).
	 */
	initialError?: string | null;
}

export default function ProjectsLane(props: ProjectsLaneProps): JSX.Element {
	const params = useSignal<ProjectFeedParams>(props.initialParams);
	const payload = useSignal<ProjectFeedPayload>(props.initial);
	const queryText = useSignal<string>(props.initialParams.q);
	const loading = useSignal<boolean>(false);
	/** The last feed read's refusal while the lane holds no rows to keep up — see {@link run}. */
	const loadError = useSignal<string | null>(props.initialError ?? null);
	const currentPath = useSignal<string>(props.path);
	const createOpen = useSignal<boolean>(false);
	const filterOpen = useSignal<boolean>(false);
	const laneRef = useRef<HTMLDivElement>(null);
	const width = useLaneState(laneRef);
	/** DEV-ONLY. The active simulated persona (from the Dev Tools Context Switcher), or `null` for the
	 * real session. Drives the Projects/Services tabs + ownership toggle visibility. Always `null` in
	 * production (the seam is never written and `readDevSeam` returns `null`). */
	const devPersona = useSignal<DevPersona | null>(null);
	const { actionsFor, notify, dialogs } = useProjectActions({ onChanged });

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

	// A project created over this page joins the feed as it is filtered now.
	useEffect(() =>
		onCreated((record) => {
			if (record.entity === "project") void run(params.peek(), false, true);
		}), []);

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

	/**
	 * A card's menu ended its project (`useProjectActions`). Re-read the feed rather than patch the row:
	 * counts and groups are the server's. The engagement open in the body reloads when it was cancelled,
	 * so every view in it shows the ended state, and leaves for the bare feed when it was archived or
	 * deleted, since that page now addresses a project nobody can reach.
	 */
	function onChanged(item: ProjectSummary, change: ProjectChange, message: string): void {
		if (currentPath.peek() === `/projects/${item.slug}`) {
			if (change === "cancelled") globalThis.location.reload();
			else globalThis.location.href = "/projects";
			return;
		}
		notify("success", message);
		void run(params.peek(), false);
	}

	function resetFilters(): void {
		queryText.value = "";
		// Every filter the Filter trigger counts. The tab is where the reader is, so it stays.
		apply({ ...DEFAULT_PROJECT_PARAMS, view: params.value.view });
	}

	/** Open the app's one New project modal (Decision #788) on the type picked here. */
	function openCreate(kind: ProjectTypeChoice): void {
		createOpen.value = false;
		openCreateModal({ entity: "project", type: kind });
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
	const view: ProjectView = isServices ? "engagements" : "projects";
	const folded = width.value === "compact" || width.value === "rail";
	const showingRequests = active.requests.length > 0;
	const isActiveCard = (slug: string) => currentPath.value === `/projects/${slug}`;
	const listMode = laneListMode({
		count: feed.count,
		loading: loading.value,
		loadError: loadError.value,
	});
	// The dim and `aria-busy` belong to content left on screen while a read is in flight. The
	// placeholder region carries its own `aria-busy` and must not be dimmed.
	const busy = loading.value && listMode !== "placeholder";
	const standIn = () =>
		listMode === "failure"
			? (
				<ProjectsFailure
					message={loadError.value ?? ""}
					loading={loading.value}
					onRetry={() => void run(params.value)}
				/>
			)
			: listMode === "placeholder"
			? <ProjectCardPlaceholders />
			: listMode === "empty"
			? (
				<ProjectsEmpty
					view={view}
					requests={showingRequests}
					narrowed={isFeedNarrowed(active)}
					onClear={showingRequests ? onToggleIncoming : resetFilters}
				/>
			)
			: null;

	return (
		<div class="proj-lane" ref={laneRef}>
			<MiddleLane
				label="Projects"
				tabs={canProvide ? projectTabs(active.view, onSelectView) : undefined}
				context={isServices && (
					<ServiceModifier
						services={feed.services}
						value={active.serviceId}
						onSelect={onServiceQueue}
					/>
				)}
				search={
					<LaneSearchField
						value={queryText.value}
						placeholder={isServices ? "Search services & clients" : "Search projects"}
						label="Search"
						icon={SearchIcon}
						onInput={onSearch}
					/>
				}
				tools={
					<LaneFilterPopover
						open={filterOpen}
						active={laneFilterCount(active)}
						icon={SlidersIcon}
						avoid={SHELL_AVOID}
						onReset={resetFilters}
						sort={{
							options: PROJECT_LANE_SORTS,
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
							folded={folded}
							canProvide={canProvide}
							onApply={apply}
						/>
					</LaneFilterPopover>
				}
				filters={
					<>
						{
							/* Owner or worker is only a question for an account that does both. A client or
						    business acts as an owner throughout, so it has no switch, as it has no tabs. */
						}
						{canProvide && <RoleToggle value={active.involvement} onSelect={onSelectInvolvement} />}
						<UtilityShortcuts quick={active.quick} onToggleQuick={onQuick} />
					</>
				}
				busy={busy}
				rail={standIn() ?? feed.items.map((item) => (
					<ProjectRailRow
						key={item.id}
						item={item}
						active={isActiveCard(item.slug)}
						actions={actionsFor(item)}
					/>
				))}
				primary={projectCreate(view, createOpen, openCreate)}
				secondary={{
					label: "Invitations and requests",
					icon: <Icon name="inbox" />,
					count: feed.incomingCount,
					pressed: showingRequests,
					onClick: onToggleIncoming,
				}}
				settings={{
					label: "Notification settings",
					onClick: () => openSettings("notifications", "routing"),
				}}
				collapse={laneCollapse()}
			>
				{standIn() ?? feed.items.map((item) => (
					<ProjectCard
						key={item.id}
						item={item}
						active={isActiveCard(item.slug)}
						folded={width.value === "compact"}
						onToggleStar={onToggleStar}
						actions={actionsFor(item)}
					/>
				))}
			</MiddleLane>

			<CanvasContextMenu
				surface="lane"
				aria-label="Projects lane actions"
				model={() =>
					projectLaneMenu({
						params: params.value,
						canOfferServices: canProvide,
						create: () => openCreate("pipeline"),
						onSort,
						onDirection,
						onStatuses: (statuses) => apply({ ...params.value, statuses }),
						lane: laneToggleRows(),
					})}
			/>

			{dialogs}
		</div>
	);
}
