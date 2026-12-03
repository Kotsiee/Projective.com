import { batch, useSignal, useSignalEffect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import type { ComponentChildren, VNode } from "preact";
import { Grid } from "@projective/ui/layout";
import { Button } from "@projective/ui/fields";
import { Drawer, ErrorBoundary, InlineNotice, topLoader } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { EmptyState } from "@projective/ui/utils";
import { useMediaQuery } from "@projective/ui/hooks";
import { OFFLINE_NOTICE_TEXT } from "@web/utils/offline.ts";
import { logger } from "@web/utils/logger.ts";
import { useOfflineStall } from "@web/utils/use-offline-stall.ts";
import { FilterPanel } from "../components/FilterPanel.tsx";
import { SortControl } from "../components/SortControl.tsx";
import { ResultsHeader } from "../components/ResultsHeader.tsx";
import { ResultsGroupRow } from "../components/ResultsGroupRow.tsx";
import { EntityCard } from "../components/cards/EntityCard.tsx";
import { ProductMasonryGrid } from "../components/collections/ProductMasonryGrid.tsx";
import { ProjectsList } from "../components/collections/ProjectsList.tsx";
import { ArticlesGrid } from "../components/collections/ArticlesGrid.tsx";
import { ResultDetailDrawer } from "../components/ResultDetailDrawer.tsx";
import { CardSkeletonGrid } from "../components/CardSkeleton.tsx";
import { PromoSlot } from "../components/promos/PromoSlot.tsx";
import { adjacentScope, DRAWER_SCOPES, resultOrder } from "../core/detail-nav.ts";
import { activeFilterConfigs } from "../core/filter-config.ts";
import { ExploreService } from "../core/ExploreService.ts";
import { bridgeCommit, bridgeFacets, bridgeParams } from "../core/filter-bridge.ts";
import { filtersHidden, setFiltersHidden, syncFiltersHidden } from "../core/filter-visibility.ts";
import {
	activeFilterCount,
	type ExploreParams,
	isIsolatedCategory,
	parseExploreParams,
	serializeExploreParams,
	withFilter,
	withQuery,
	withSort,
} from "../core/explore-state.ts";
import { pushInPlaceEntry } from "../core/history-entry.ts";
import type { HrefContext } from "../core/routing.ts";
import { recordSearch } from "../core/search-history.ts";
import { useDetailRoute } from "../hooks/useDetailRoute.ts";
import type {
	ArticleItem,
	ExploreCategory,
	ExploreEntity,
	ExploreItem,
	ProductItem,
	ProjectItem,
	SearchPayload,
	SponsoredPromo,
} from "../types/explore-types.ts";

/** Human title for the Dribbble-style results header when there is no free-text query. */
/** How long a refinement may run before its results area is swapped for skeletons. */
const SKELETON_DELAY_MS = 200;

const CATEGORY_TITLE: Record<ExploreCategory, string> = {
	all: "Everything",
	users: "People & Businesses",
	freelancers: "Freelancers & Teams",
	teams: "Teams",
	businesses: "Businesses",
	services: "Services",
	projects: "Projects",
	products: "Products",
	articles: "Articles",
};

/**
 * SearchDashboard — the State B orchestrator (the one heavy island). Owns the results dashboard: a
 * `params` signal synced to the URL (`history.pushState` + `popstate`, so refining is instant and
 * shareable), the filter surface (a guest's pinned filter column beside the results, an iOS
 * bottom-sheet on mobile, and — for a signed-in viewer — the bridge to the shell's middle-nav lane),
 * the two feed modes (grouped rows, or a window-scrolled infinite feed for an isolated category),
 * and the split-pane detail drawer. THIN: it holds no discovery logic — first paint comes from the
 * SSR `initial` {@link SearchPayload}, and every refinement/page is fetched from `/api/explore/*`
 * via the dumb {@link ExploreService}. The fat {@link ExploreBackendService} owns all
 * ranking/grouping/paging.
 *
 * **Where the filters render is decided by the shell a viewer is in.** The authenticated frame keeps
 * its middle-nav lane (the `ExploreFilterLane` island, fed through `filter-bridge.ts`) — a full-height
 * column beside the content pane, where that frame keeps every laned surface's navigation. A GUEST's
 * column is this island's own: the inline-start column of `.ex-dash__body`, so it starts exactly
 * where the results bar starts and the results head above spans the whole page. The guest shell's
 * floating aside could only ever sit beside the whole body, head included, which is why the page
 * declines that slot (`exploreFilterLaneFor`) and renders the column itself — the `/view`
 * conversion rail precedent.
 */

// #region Layout constants
/** Items requested per page in the isolated infinite feed. */
const FEED_PAGE = 18;

/**
 * Minimum card track width per entity for the isolated feed's fill grid (library {@link Grid} auto-fit,
 * capped by {@link FEED_MAX_COLS}). The wide banner/talent entities want a roomier floor than the media
 * cards so they never squeeze; below each floor the grid stays fully responsive. Products render as a
 * masonry and projects and articles as the two-column pair grid, so they are absent here.
 */
const FEED_MIN_WIDTH: Partial<Record<ExploreEntity, string>> = {
	users: "20rem",
	freelancers: "20rem",
	teams: "20rem",
	businesses: "20rem",
	services: "18rem",
};

/** Upper bound on the isolated feed's grid columns — keeps cards comfortably wide on large viewports. */
const FEED_MAX_COLS = 4;

/** The locale the numeric filter boxes format in — fixed so SSR and the client print the same figure. */
const FIGURE_LOCALE = "en-US";

/** A safe empty payload when SSR data is unexpectedly absent (keeps the island renderable). */
const EMPTY_PAYLOAD: SearchPayload = {
	count: 0,
	isolated: false,
	items: [],
	poolTotal: 0,
	groups: [],
	related: [],
	hasMore: false,
	promoted: [],
};
// #endregion

interface SearchDashboardProps {
	initialParams: ExploreParams;
	initial?: SearchPayload;
	ctx?: HrefContext;
	authed?: boolean;
	/** The item `?item=` addressed, resolved by the route — the drawer opens on it in the first byte. */
	initialItem?: ExploreItem;
}

export default function SearchDashboard(props: SearchDashboardProps) {
	return (
		<ErrorBoundary
			message="Search results couldn’t be shown."
			onError={(error, info) =>
				logger.error("SearchDashboard render failed", {
					scope: "explore.search",
					message: error instanceof Error ? error.message : String(error),
					stack: error instanceof Error ? error.stack : undefined,
					componentStack: info.componentStack,
				})}
		>
			<SearchDashboardView {...props} />
		</ErrorBoundary>
	);
}

function SearchDashboardView(
	{ initialParams, initial, ctx = { scope: "explore" }, authed = false, initialItem }:
		SearchDashboardProps,
) {
	const params = useSignal<ExploreParams>(initialParams);
	const payload = useSignal<SearchPayload>(initial ?? EMPTY_PAYLOAD);
	/** Isolated-feed accumulated items (first page from SSR, appended as pages load). */
	const items = useSignal<ExploreItem[]>(initial?.items ?? []);
	const mobileFilters = useSignal(false);
	/** True only while a feed page is actively being appended — gates the infinite-scroll spinner. */
	const loadingMore = useSignal(false);
	/** The last refinement's failure; the results area shows it in place of stale results. */
	const searchError = useSignal<string | null>(null);
	const searching = useSignal(false);
	/** Set once a refinement has been in flight past {@link SKELETON_DELAY_MS}; swaps results for skeletons. */
	const showSkeleton = useSignal(false);
	/** Bumped per refinement; an answer (or appended page) for an older one is dropped. */
	const searchSeq = useRef(0);
	const searchAbort = useRef<AbortController | null>(null);

	const isMobile = useMediaQuery("(max-width: 767.98px)");

	// #region URL sync + fetching
	/**
	 * Fetch a fresh result set for `next` params, optionally pushing a shareable URL. A newer call
	 * aborts this one, and an answer that lands after a newer call started is dropped, so a slow
	 * response can never repaint results for a query the reader has already left.
	 *
	 * The fetch drives the app's top progress line (`topLoader.track`, Decision #672). A refinement is
	 * a same-document `pushState`, so the navigation bridge never sees it and this island reports it
	 * itself. Every refinement path lands here: the results header, the guest column, the signed-in
	 * lane through `bridgeCommit`, Back/Forward and Retry. A superseded call's job ends when its
	 * aborted fetch settles, after the newer call's job is already open, so the line runs on.
	 */
	async function runSearch(next: ExploreParams, push: boolean) {
		params.value = next;
		// Marked so Back onto the page's own first entry swaps results in place, not reloads it.
		if (push && typeof globalThis.history !== "undefined") {
			pushInPlaceEntry(serializeExploreParams(next));
		}
		const id = ++searchSeq.current;
		searchAbort.current?.abort();
		const ac = new AbortController();
		searchAbort.current = ac;
		searching.value = true;
		setTimeout(() => {
			if (id === searchSeq.current && searching.value) showSkeleton.value = true;
		}, SKELETON_DELAY_MS);
		const res = await topLoader.track(ExploreService.search(next, undefined, ac.signal));
		if (id !== searchSeq.current || ac.signal.aborted) return;
		searchAbort.current = null;
		batch(() => {
			searching.value = false;
			showSkeleton.value = false;
			if (res.ok && res.data) {
				payload.value = res.data;
				items.value = res.data.items;
				searchError.value = null;
			} else {
				searchError.value = res.message ?? "Search is unavailable right now.";
			}
		});
	}

	/** Commit a refinement: fetch + push a shareable URL, remembering a new free-text query. */
	/**
	 * Signed in, the shell's filter lane exists only while a scope is picked (`exploreFilterLaneFor`),
	 * and the shell is server-rendered — so a move into or out of "All" is a real navigation.
	 */
	function crossesLane(next: ExploreParams): boolean {
		return authed && isIsolatedCategory(next) !== isIsolatedCategory(params.peek());
	}

	function commit(next: ExploreParams) {
		if (next.q && next.q !== params.peek().q) recordSearch(next.q);
		if (crossesLane(next)) {
			globalThis.location.assign(serializeExploreParams(next));
			return;
		}
		void runSearch(next, true);
	}

	function retrySearch() {
		void runSearch(params.peek(), false);
	}

	useEffect(() => () => searchAbort.current?.abort(), []);

	// Keep signals in step with browser back/forward. A traversal that only opens or closes the drawer
	// (`?item=`) leaves the result set as it is — `useDetailRoute` answers that one.
	useEffect(() => {
		const onPop = () => {
			const next = parseExploreParams(globalThis.location.search);
			if (serializeExploreParams(next) === serializeExploreParams(params.peek())) return;
			if (crossesLane(next)) {
				globalThis.location.reload();
				return;
			}
			void runSearch(next, false);
		};
		globalThis.addEventListener("popstate", onPop);
		return () => globalThis.removeEventListener("popstate", onPop);
	}, []);
	// #endregion

	// #region Filter bridge
	// For a signed-in viewer the facet filters render in the shell's middle-nav lane as a separate
	// island. Publish the live params (so the lane reflects state in real time) and this island's commit
	// (so a facet change there fetches through the SAME path) across the shared filter-bridge signals.
	// A guest's column is rendered below, in this island, and needs no bridge; publishing is harmless
	// there (nothing reads it), and keeping one path keeps the two shells from drifting.
	useSignalEffect(() => {
		bridgeParams.value = params.value;
	});
	useSignalEffect(() => {
		bridgeFacets.value = payload.value.facets ?? null;
	});
	useEffect(() => {
		bridgeCommit.value = commit;
		syncFiltersHidden();
		return () => {
			bridgeCommit.value = null;
		};
	}, []);
	// #endregion

	// #region Filter/sort handlers
	function setFacet(id: string, values: string[]) {
		commit(withFilter(params.value, id, values));
	}
	function clearFilters() {
		commit({ ...params.value, filters: {} });
	}
	function setSort(value: string) {
		commit(withSort(params.value, value));
	}
	// #endregion

	// #region Selection
	// A drawer open — and each step to another result — is a "view" that feeds the Home's "Because you
	// viewed" rail (Decision #178).
	const detail = useDetailRoute({
		initial: initialItem ?? null,
		resolve: (id) =>
			items.peek().find((it) => it.id === id) ??
				payload.peek().groups.flatMap((g) => g.items).find((it) => it.id === id),
		onView: (item) => {
			if (authed) ExploreService.recordView(item.id);
		},
	});
	function onSelect(item: ExploreItem) {
		detail.open(item);
	}

	const switchingScope = useRef(false);

	/**
	 * Ctrl/Cmd + arrow from the drawer on a single-category feed: move the page to the neighbouring
	 * entity scope (the scope menu's order, looping) and open its first result. The grouped feed
	 * declines — the drawer steps its sections itself.
	 */
	function switchScope(dir: -1 | 1): Promise<ExploreItem | null> | null {
		if (!payload.peek().isolated || switchingScope.current) return null;
		switchingScope.current = true;
		return probeScopes(params.peek(), dir).finally(() => {
			switchingScope.current = false;
		});
	}

	/** Walk the neighbouring scopes until one has a result to open; restore the start when none does. */
	async function probeScopes(start: ExploreParams, dir: -1 | 1): Promise<ExploreItem | null> {
		let category = start.category;
		for (let i = 1; i < DRAWER_SCOPES.length; i++) {
			category = adjacentScope(category, dir);
			const next: ExploreParams = { ...start, category, filters: {} };
			await runSearch(next, false);
			if (params.peek() !== next || searchError.peek()) return null;
			const first = resultOrder(payload.peek(), items.peek())[0];
			if (first) {
				pushInPlaceEntry(serializeExploreParams(next));
				detail.open(first);
				return first;
			}
		}
		await runSearch(start, false);
		return null;
	}
	// #endregion

	// #region Infinite feed paging
	/**
	 * Append the next feed page from `/api/explore/search`. Flips `loadingMore` for the duration so the
	 * spinner is mounted ONLY while a page is genuinely in flight. Guards against overlapping loads and
	 * stops when the fat service reports no more pages. It does not drive the top progress line: an
	 * append is not a navigation, and its spinner sits at the feed's tail, where the reader is looking.
	 */
	async function loadMore() {
		const pl = payload.value;
		// A stalled feed waits for Retry (or the reconnection) rather than re-firing on every
		// intersection change of a sentinel that is still in view.
		if (loadingMore.value || stall.blocked.value || !pl.isolated || !pl.hasMore) return;
		loadingMore.value = true;
		const id = searchSeq.current;
		const res = await ExploreService.search(params.value, {
			offset: items.value.length,
			limit: FEED_PAGE,
		});
		if (id !== searchSeq.current) {
			loadingMore.value = false;
			stall.settle(res.ok);
			return;
		}
		if (res.ok && res.data) {
			items.value = [...items.value, ...res.data.items];
			payload.value = { ...pl, hasMore: res.data.hasMore, poolTotal: res.data.poolTotal };
		}
		loadingMore.value = false;
		stall.settle(res.ok);
	}
	const stall = useOfflineStall(loadMore);
	// #endregion

	// Derived (re-computed on any signal read below).
	const p = params.value;
	const pl = payload.value;
	const facets = activeFilterConfigs(p.category, pl.facets);
	const activeCount = activeFilterCount(p, facets);
	const headTitle = p.q || CATEGORY_TITLE[p.category];
	// The guest filter column and its show/hide toggle exist together or not at all: ONE predicate,
	// so the toggle can never point (`aria-controls`) at a column that is not there. Guest-only —
	// the authed lane belongs to the shell — and desktop-only, where the mobile sheet is the filter
	// surface. `isMobile` is `false` on the server, so the column SSRs and the sheet does not; the
	// stylesheet hides the column below the phone cusp for the moment before hydration removes it.
	const guestSidebar = !authed && !isMobile;
	// Signed in, the same toggle drives the shell's filter lane, which renders only with a scope picked.
	const laneToggle = guestSidebar || (authed && !isMobile && isIsolatedCategory(p));
	const sidebarHidden = filtersHidden.value;
	const toggleLabel = `${sidebarHidden ? "Show" : "Hide"} filters${
		activeCount > 0 ? ` (${activeCount})` : ""
	}`;

	// A fresh element per call — never share one VNode instance across render locations, or Preact skips
	// the second render (the mobile drawer body would come up empty). Used by the guest column AND
	// the mobile filter sheet; the signed-in desktop filters render in the shell's middle-nav lane via
	// the separate ExploreFilterLane island.
	const renderFilters = () => (
		<FilterPanel
			facets={facets}
			values={p.filters}
			onChange={setFacet}
			onClear={clearFilters}
			activeCount={activeCount}
			locale={FIGURE_LOCALE}
		/>
	);

	return (
		<div class="ex-dash">
			<ResultsHeader
				title={headTitle}
				query={p.q}
				category={p.category}
				related={pl.related}
				onSearch={(q, category) =>
					// A new scope has its own facet vocabulary, so the old scope's selections do not travel.
					commit({
						...withQuery(p, q),
						category,
						filters: category === p.category ? p.filters : {},
					})}
				onRelated={(term) => commit(withQuery(p, term))}
			/>

			<div class="ex-dash__body">
				{
					/* The guest's pinned filter column — the results body's inline-start column, so its top
				    is the results bar's top. Same controlled FilterPanel as the sheet; the `.ex-filters-lane`
				    inner box owns the scroll while the aside clips and rounds (explore-results.css). The id
				    is what the toggle's `aria-controls` names. */
				}
				{guestSidebar && (
					<aside class="ex-dash__aside" id="explore-filter-lane" aria-label="Search filters">
						<div class="ex-filters-lane">{renderFilters()}</div>
					</aside>
				)}
				<div class="ex-dash__content">
					<div class="ex-dash__bar">
						<div class="ex-dash__lead">
							{!searchError.value && (
								<p class="ex-dash__count" aria-live="polite">
									<strong>{pl.count}</strong> {pl.count === 1 ? "result" : "results"}
									{p.q && (
										<>
											{" "}
											<span class="ex-muted">for "{p.q}"</span>
										</>
									)}
								</p>
							)}
							{
								/* The desktop filter toggle sits directly beside the count as a quiet ghost control — the
					    label carries the state and the applied count, so it needs neither a Tooltip nor the
					    Button's corner badge. A guest sees the label; signed in it is a round icon-only button
					    (the label becomes its name) over the shell's lane. */
							}
							{laneToggle && (
								<Button
									class="ex-dash__sidebar-toggle"
									variant="text"
									severity="secondary"
									size="sm"
									iconOnly={authed}
									rounded={authed}
									icon={<Icon name={sidebarHidden ? "filter-off" : "filter"} size="2xs" />}
									label={toggleLabel}
									aria-label={authed ? toggleLabel : undefined}
									title={authed ? toggleLabel : undefined}
									aria-pressed={!sidebarHidden}
									aria-controls="explore-filter-lane"
									onClick={() => setFiltersHidden(!sidebarHidden)}
								/>
							)}
						</div>
						<div class="ex-dash__tools">
							{/* Desktop filters are the guest column or the signed-in shell lane; a phone has neither and opens a bottom sheet. */}
							{isMobile && (
								<button
									type="button"
									class="ex-dash__filter-btn"
									onClick={() => (mobileFilters.value = true)}
									aria-haspopup="dialog"
								>
									Filters{activeCount > 0 ? ` (${activeCount})` : ""}
								</button>
							)}
							<SortControl value={p.sort} query={p.q} onChange={setSort} />
						</div>
					</div>

					<div class="ex-dash__grid">
						<div class="ex-dash__main">
							{showSkeleton.value ? <CardSkeletonGrid /> : searchError.value
								? (
									<InlineNotice
										text={searchError.value}
										actionLabel="Retry"
										onAction={retrySearch}
										busy={searching.value}
									/>
								)
								: pl.count === 0
								? (
									<EmptyState
										title="No results yet"
										description="Try a broader search, clear some filters, or explore a different category."
									/>
								)
								: pl.isolated
								? (
									<UnifiedFeed
										items={items.value}
										promoted={pl.promoted.find((s) => s.rail === p.category)}
										type={p.category as ExploreEntity}
										loading={loadingMore.value}
										tail={stall.stalled.value
											? (
												<InlineNotice
													text={OFFLINE_NOTICE_TEXT}
													actionLabel="Retry"
													onAction={stall.retry}
													busy={stall.retrying.value}
												/>
											)
											: null}
										onReachEnd={loadMore}
										onSelect={onSelect}
										ctx={ctx}
										authed={authed}
									/>
								)
								: (
									<div class="ex-dash__groups">
										{pl.groups.map((g) => (
											<ResultsGroupRow
												key={g.key}
												group={g}
												promoted={pl.promoted.find((s) => s.rail === g.primary)}
												showAllHref={serializeExploreParams({ ...p, category: g.primary })}
												onSelect={onSelect}
												ctx={ctx}
												authed={authed}
											/>
										))}
									</div>
								)}
						</div>
					</div>
				</div>
			</div>

			{isMobile && (
				<Drawer
					visible={mobileFilters}
					position="bottom"
					closable={false}
					size="min(82vh, 40rem)"
					class="ex-sheet"
					onVisibleChange={(v) => (mobileFilters.value = v)}
				>
					<FilterSheet onClose={() => (mobileFilters.value = false)}>
						{renderFilters()}
					</FilterSheet>
				</Drawer>
			)}

			<ResultDetailDrawer
				route={detail}
				order={resultOrder(payload.value, items.value)}
				ctx={ctx}
				authed={authed}
				sheet={isMobile}
				onSwitchScope={switchScope}
			/>
		</div>
	);
}

// #region Unified feed
/**
 * The isolated single-category feed. Renders the accumulated `items` (SSR first page + fetched pages)
 * with a NATIVE, entity-appropriate layout — a responsive fill grid for card entities, a CSS masonry
 * for products (variable-height cards interlock with no overlap), and the container-queried two-to-
 * one-column pair grid for projects and articles. Native layout means every card computes its own
 * height, so rows never overlap or strand whitespace (the failure mode of a fixed-row virtual grid).
 * Infinite loading is driven by an IntersectionObserver on a tail sentinel that calls `onReachEnd`
 * (the parent guards + pages).
 */
function UnifiedFeed(
	{ items, promoted, type, loading, tail, onReachEnd, onSelect, ctx, authed }: {
		items: ExploreItem[];
		/** The labelled "Promoted" slot before the feed (Decision #454); the feed itself is organic. */
		promoted?: SponsoredPromo;
		type: ExploreEntity;
		/** Whether a page is actively loading — drives the spinner. */
		loading: boolean;
		/** A notice for the foot of the feed (the offline stall), rendered after the sentinel. */
		tail?: VNode | null;
		onReachEnd: () => void;
		onSelect: (item: ExploreItem) => void;
		ctx: HrefContext;
		authed: boolean;
	},
): VNode {
	const sentinelRef = useRef<HTMLDivElement>(null);

	// Fire `onReachEnd` when the tail sentinel nears the viewport. Re-observes when the handler
	// identity changes; the parent's `loadMore` is idempotent (guards on loading/hasMore).
	useEffect(() => {
		const el = sentinelRef.current;
		if (!el || typeof IntersectionObserver === "undefined") return;
		const io = new IntersectionObserver(
			(entries) => {
				if (entries.some((e) => e.isIntersecting)) onReachEnd();
			},
			{ rootMargin: "800px 0px" },
		);
		io.observe(el);
		return () => io.disconnect();
	}, [onReachEnd]);

	let body: VNode;
	if (type === "products") {
		body = (
			<ProductMasonryGrid
				items={items.filter((it): it is ProductItem => it.type === "products")}
				ctx={ctx}
				onSelect={onSelect}
				authed={authed}
				label="Search results"
			/>
		);
	} else if (type === "projects") {
		// Projects and articles hold the two-column pair grid rather than joining the auto-fit track
		// below: both cards are bounded blocks of text, so their heights are predictable and two equal
		// columns pack them cleanly — and the grid collapses to one on its own width, not the viewport's.
		body = (
			<ProjectsList
				items={items.filter((it): it is ProjectItem => it.type === "projects")}
				ctx={ctx}
				onSelect={onSelect}
				authed={authed}
				label="Search results"
			/>
		);
	} else if (type === "articles") {
		body = (
			<ArticlesGrid
				items={items.filter((it): it is ArticleItem => it.type === "articles")}
				ctx={ctx}
				authed={authed}
				label="Search results"
			/>
		);
	} else {
		body = (
			<Grid
				class="ex-feed-grid"
				minChildWidth={FEED_MIN_WIDTH[type] ?? "18rem"}
				maxCols={FEED_MAX_COLS}
				gap={5}
				role="list"
				aria-label="Search results"
			>
				{items.map((it) => (
					<div role="listitem" key={it.id}>
						<EntityCard item={it} ctx={ctx} onSelect={onSelect} authed={authed} />
					</div>
				))}
			</Grid>
		);
	}

	return (
		<div class="ex-uni">
			{promoted && (
				<div class="ex-uni__promoted">
					<PromoSlot slot={promoted} />
				</div>
			)}
			{body}
			<div ref={sentinelRef} class="ex-uni__sentinel" aria-hidden="true" />
			{tail}
			{loading && (
				<div class="ex-uni__loader" role="status" aria-live="polite">
					<span class="ex-uni__spinner" aria-hidden="true" />
				</div>
			)}
		</div>
	);
}
// #endregion

// #region Mobile bottom sheet
/**
 * FilterSheet — the iOS-style bottom-sheet body: a grab-handle bar the user can swipe down to dismiss,
 * a compact title row, and the filter panel below. The swipe transforms the enclosing `.ui-drawer`
 * (found via `closest`) live, then either dismisses past a threshold or springs back. Pointer-based, so
 * it works for touch + mouse; the library still owns the backdrop, focus trap, and reduced-motion.
 */
function FilterSheet(
	{ onClose, children }: { onClose: () => void; children: ComponentChildren },
): VNode {
	const rootRef = useRef<HTMLDivElement>(null);
	const drag = useRef<{ startY: number; dy: number; sheet: HTMLElement | null } | null>(null);

	function sheetEl(): HTMLElement | null {
		return (rootRef.current?.closest(".ui-drawer") as HTMLElement | null) ?? null;
	}
	function onDown(e: PointerEvent) {
		const sheet = sheetEl();
		if (!sheet) return;
		drag.current = { startY: e.clientY, dy: 0, sheet };
		sheet.style.transition = "none";
		(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
	}
	function onMove(e: PointerEvent) {
		const d = drag.current;
		if (!d?.sheet) return;
		d.dy = Math.max(0, e.clientY - d.startY);
		d.sheet.style.transform = `translateY(${d.dy}px)`;
	}
	function onUp() {
		const d = drag.current;
		drag.current = null;
		if (!d?.sheet) return;
		d.sheet.style.transition = "";
		d.sheet.style.transform = "";
		if (d.dy > 90) onClose();
	}

	return (
		<div class="ex-sheet__inner" ref={rootRef}>
			<div
				class="ex-sheet__grip"
				onPointerDown={onDown}
				onPointerMove={onMove}
				onPointerUp={onUp}
				onPointerCancel={onUp}
			>
				<span class="ex-sheet__handle" aria-hidden="true" />
				<div class="ex-sheet__grip-row">
					<span class="ex-sheet__title">Filters</span>
					<button type="button" class="ex-sheet__done" onClick={onClose}>Done</button>
				</div>
			</div>
			<div class="ex-sheet__body">{children}</div>
		</div>
	);
}
// #endregion
