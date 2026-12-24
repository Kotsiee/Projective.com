import { batch, useSignal, useSignalEffect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import type { ComponentChildren, VNode } from "preact";
import { Drawer, ErrorBoundary, InlineNotice, topLoader } from "@projective/ui/feedback";
import { displayCurrency, hydrateFromDom, useCurrencyView } from "@projective/ui/display/money";
import { EmptyState } from "@projective/ui/utils";
import { PLATFORM_BASE_CURRENCY } from "@projective/types/finance";
import { useMediaQuery } from "@projective/ui/hooks";
import { useFoldPane } from "@ui/navigation/hooks/useFoldPane.ts";
import { useTabletShell } from "@ui/navigation/hooks/useTabletShell.ts";
import { MIDDLE_LANE_TOGGLE_EVENT } from "@web/utils/lane-events.ts";
import { OFFLINE_NOTICE_TEXT } from "@web/utils/offline.ts";
import { logger } from "@web/utils/logger.ts";
import { readCache, writeCache } from "@web/utils/query-cache.ts";
import { useOfflineStall } from "@web/utils/use-offline-stall.ts";
import { FilterPanel } from "../components/FilterPanel.tsx";
import { ResultsBar, type ResultsBarFilters } from "../components/ResultsBar.tsx";
import { ResultsHeader } from "../components/ResultsHeader.tsx";
import { ResultsGroupRow } from "../components/ResultsGroupRow.tsx";
import { EntityCard } from "../components/cards/EntityCard.tsx";
import { ProductMasonryGrid } from "../components/collections/ProductMasonryGrid.tsx";
import { ProjectsList } from "../components/collections/ProjectsList.tsx";
import { ArticlesGrid } from "../components/collections/ArticlesGrid.tsx";
import { FeedGrid } from "../components/collections/FeedGrid.tsx";
import { ResultDetailDrawer } from "../components/ResultDetailDrawer.tsx";
import { CardSkeletonGrid, ResultsGroupsSkeleton } from "../components/CardSkeleton.tsx";
import { PromoSlot } from "../components/promos/PromoSlot.tsx";
import { promotedInRail } from "../core/promo-model.ts";
import { adjacentScope, DRAWER_SCOPES, resultOrder } from "../core/detail-nav.ts";
import { activeFilterConfigs, rebaseMoneyFilters } from "../core/filter-config.ts";
import { ExploreService } from "../core/ExploreService.ts";
import { EXPLORE_SEARCH_TTL_MS, exploreSearchKey } from "../core/explore-cache.ts";
import { bridgeCommit, bridgeFacets, bridgeParams } from "../core/filter-bridge.ts";
import { type FilterSurface, filterSurfaceFor } from "../core/filter-surface.ts";
import { filtersHidden, setFiltersHidden, syncFiltersHidden } from "../core/filter-visibility.ts";
import {
	activeFilterCount,
	type ExploreParams,
	isIsolatedCategory,
	parseExploreParams,
	serializeExploreParams,
	sortDirOf,
	withFilter,
	withQuery,
	withSort,
	withSortDir,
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

/**
 * How long a refinement with nothing cached may run before its results area is swapped for
 * placeholders — a fast answer replaces the previous results directly, with no placeholder flash.
 */
const SKELETON_DELAY_MS = 200;

/** Human title for the Dribbble-style results header when there is no free-text query. */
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
 * shareable), the filter surface (a guest's pinned filter column beside the results, a drawer over
 * them on a tablet, an iOS bottom-sheet on mobile, and — for a signed-in viewer — the bridge to the
 * shell's middle-nav lane),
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

/** The locale the numeric filter boxes format in — fixed so SSR and the client print the same figure. */
const FIGURE_LOCALE = "en-US";

// The money facets are read in the display currency from the first client render: seed the shared
// store from the document's pre-paint contract now, rather than whenever the shell's bootstrap island
// happens to hydrate. Otherwise the store's platform-base default is what this island first sees, and
// the bootstrap that follows reads as a currency SWITCH, re-scaling a price the URL already carried in
// the viewer's own currency. A no-op on the server.
hydrateFromDom();

/** Open the signed-in shell's filter lane over the page, where the lane is a drawer (§D.2). */
function openFilterLane(): void {
	globalThis.dispatchEvent(
		new CustomEvent(MIDDLE_LANE_TOGGLE_EVENT, { detail: { collapsed: false } }),
	);
}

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

/** What the dashboard's first render paints, and where it came from. */
interface ResultsSeed {
	data: SearchPayload;
	/** A cache hit past its TTL: painted, then re-read quietly behind it. */
	stale: boolean;
	/** The server's own first page: written through to the cache, never re-read. */
	fromServer: boolean;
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
	// #region Results state
	/**
	 * The first render paints the server's first page; without one (the server's read failed), this
	 * tab's cached answer for the URL's search, painted in the FIRST client render; without either,
	 * nothing — the one case that renders the placeholder grid, from the first byte. Resolved once.
	 */
	const seed = useRef<ResultsSeed | null | undefined>(undefined);
	if (seed.current === undefined) {
		if (initial) seed.current = { data: initial, stale: false, fromServer: true };
		else {
			const hit = readCache<SearchPayload>(exploreSearchKey(initialParams, displayCurrency.peek()));
			seed.current = hit ? { data: hit.data, stale: hit.stale, fromServer: false } : null;
		}
	}
	const params = useSignal<ExploreParams>(initialParams);
	const payload = useSignal<SearchPayload>(seed.current?.data ?? EMPTY_PAYLOAD);
	/** Isolated-feed accumulated items (the first page painted, appended as pages load). */
	const items = useSignal<ExploreItem[]>(seed.current?.data.items ?? []);
	/** Whether the filters opened on demand are open: the phone's sheet, or a guest's tablet drawer. */
	const filtersOpen = useSignal(false);
	/** True only while a feed page is actively being appended — gates the infinite-scroll spinner. */
	const loadingMore = useSignal(false);
	/** The last refinement's failure; the results area shows it in place of stale results. */
	const searchError = useSignal<string | null>(null);
	/** A first-page read is in flight — a refinement, or a quiet re-read behind cached results. */
	const searching = useSignal(false);
	/**
	 * The results area shows placeholders: nothing has been painted yet, or a refinement with nothing
	 * cached has been in flight past {@link SKELETON_DELAY_MS}. Results already on screen for the
	 * current search are never swapped for placeholders.
	 */
	const showSkeleton = useSignal(seed.current === null);
	// #endregion
	/** Bumped per refinement; an answer (or appended page) for an older one is dropped. */
	const searchSeq = useRef(0);
	const searchAbort = useRef<AbortController | null>(null);

	const isMobile = useMediaQuery("(max-width: 767.98px)");
	const tablet = useTabletShell();
	const paned = useFoldPane();
	// The viewer's display currency (SSR scope on the server, the shared store in the browser): the
	// money ranges are drawn — and their URL figures read by the query — in it.
	const currency = useCurrencyView({}, PLATFORM_BASE_CURRENCY);
	const money = {
		currency: currency.displayCurrency,
		table: currency.table,
		locale: FIGURE_LOCALE,
	};

	// #region URL sync + fetching
	/**
	 * The cache key of `p`'s first page, in the display currency a request made NOW is read in. Read
	 * from the store at call time: the popstate listener and the lane's bridged commit were bound by
	 * the first render, and must not key a search by the currency that render saw.
	 */
	function searchKey(p: ExploreParams): string {
		return exploreSearchKey(p, displayCurrency.peek());
	}

	/** Paint a first page: the results, the feed's first items, no failure. */
	function show(data: SearchPayload) {
		payload.value = data;
		items.value = data.items;
		searchError.value = null;
	}

	/**
	 * Show the result set for `next` params, optionally pushing a shareable URL. Stale-while-
	 * revalidate through the query cache (`explore-cache.ts`): a search this tab has already read
	 * paints at once — a fresh entry is not re-read, a stale one is re-read quietly behind the painted
	 * results (no placeholders, no progress line, and a failed re-read keeps them). A search with no
	 * entry keeps the previous results up for {@link SKELETON_DELAY_MS}, then shows placeholders. Every
	 * successful first page is written back.
	 *
	 * A newer call aborts this one, and an answer that lands after a newer call started is dropped, so
	 * a slow response can never repaint results for a query the reader has already left.
	 *
	 * A read with nothing to paint drives the app's top progress line (`topLoader.track`, Decision
	 * #672). A refinement is a same-document `pushState`, so the navigation bridge never sees it and
	 * this island reports it itself. Every refinement path lands here: the results header, the guest
	 * column, the signed-in lane through `bridgeCommit`, Back/Forward and Retry. A superseded call's
	 * job ends when its aborted fetch settles, after the newer call's job is already open, so the line
	 * runs on.
	 */
	async function runSearch(next: ExploreParams, push: boolean) {
		params.value = next;
		// Marked so Back onto the page's own first entry swaps results in place, not reloads it.
		if (push && typeof globalThis.history !== "undefined") {
			pushInPlaceEntry(serializeExploreParams(next));
		}
		const id = ++searchSeq.current;
		searchAbort.current?.abort();
		searchAbort.current = null;
		const key = searchKey(next);
		const hit = readCache<SearchPayload>(key);
		if (hit) {
			batch(() => {
				show(hit.data);
				searching.value = hit.stale;
				showSkeleton.value = false;
			});
			if (!hit.stale) return;
		}
		const ac = new AbortController();
		searchAbort.current = ac;
		searching.value = true;
		if (!hit) {
			setTimeout(() => {
				if (id === searchSeq.current && searching.value) showSkeleton.value = true;
			}, SKELETON_DELAY_MS);
		}
		const request = ExploreService.search(next, undefined, ac.signal);
		const res = await (hit ? request : topLoader.track(request));
		if (id !== searchSeq.current || ac.signal.aborted) return;
		searchAbort.current = null;
		batch(() => {
			searching.value = false;
			showSkeleton.value = false;
			if (res.ok && res.data) {
				show(res.data);
				writeCache(key, res.data, EXPLORE_SEARCH_TTL_MS);
			} else if (!hit) {
				searchError.value = res.message ?? "Search is unavailable right now.";
			}
		});
	}

	/**
	 * Signed in, the shell's filter lane exists only while a scope is picked (`exploreFilterLaneFor`),
	 * and the shell is server-rendered — so a move into or out of "All" is a real navigation.
	 */
	function crossesLane(next: ExploreParams): boolean {
		return authed && isIsolatedCategory(next) !== isIsolatedCategory(params.peek());
	}

	/** Commit a refinement: fetch + push a shareable URL, remembering a new free-text query. */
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

	// The server's first page is written through, so Back onto this entry after a refinement paints
	// at once. A cached seed past its TTL is re-read quietly; no seed at all is read now, behind the
	// placeholders the first byte already carried.
	useEffect(() => {
		const first = seed.current;
		if (first?.fromServer) writeCache(searchKey(initialParams), first.data, EXPLORE_SEARCH_TTL_MS);
		else if (!first || first.stale) void runSearch(initialParams, false);
	}, []);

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
	function setSortDir(dir: "asc" | "desc") {
		commit(withSortDir(params.value, dir));
	}
	// #endregion

	// #region Display currency
	/**
	 * A currency switched on the page (the footer, the settings) re-scales the money ranges at once,
	 * but a figure already in the URL was set in the OLD currency. Carry it across at the rate, onto
	 * the new track, in place (`replaceState`: a currency change is not a step a reader goes Back
	 * through), then re-run the search — the request now resolves the new currency, so the money
	 * facets and the price order are read in it.
	 */
	const seenCurrency = useRef(money.currency);
	useEffect(() => {
		const from = seenCurrency.current;
		seenCurrency.current = money.currency;
		if (from === money.currency) return;
		const now = params.peek();
		const scaled = activeFilterConfigs(now.category, payload.peek().facets, money);
		const next = rebaseMoneyFilters(now, from, scaled, money);
		const moneyActive = next !== now || now.sort === "price_asc";
		if (!moneyActive) return;
		if (next !== now && typeof globalThis.history !== "undefined") {
			globalThis.history.replaceState(globalThis.history.state, "", serializeExploreParams(next));
		}
		void runSearch(next, false);
	}, [money.currency]);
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
	 * It waits out a first-page read: a page appended to cached results would be dropped again when
	 * their re-read lands, shrinking the feed under the reader. The settled read re-renders the feed,
	 * whose sentinel observer then fires again.
	 */
	async function loadMore() {
		const pl = payload.value;
		// A stalled feed waits for Retry (or the reconnection) rather than re-firing on every
		// intersection change of a sentinel that is still in view.
		if (
			loadingMore.value || searching.peek() || stall.blocked.value || !pl.isolated || !pl.hasMore
		) return;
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
	const placeholders = showSkeleton.value;
	// Results on screen while a first page is read — a quiet re-read, or a refinement inside its
	// placeholder delay — keep painting, and the area says it is busy.
	const refreshing = searching.value && !placeholders;
	const facets = activeFilterConfigs(p.category, pl.facets, money);
	const activeCount = activeFilterCount(p, facets);
	const headTitle = p.q || CATEGORY_TITLE[p.category];
	// Every filter surface needs a SCOPE: "All" carries only the shared reputation pair and no
	// vocabulary of its own, so it renders no column, no lane, no sheet and no toggle — the rule the
	// signed-in lane has followed since Decision #359, now the guest's too. The guest column and its
	// toggle exist together or not at all (ONE rule, `filterSurfaceFor`), so the toggle can never point
	// (`aria-controls`) at a column that is not there. The column is guest-only — the authed lane belongs
	// to the shell — and desktop-only: a tablet and a phone open their filters over the page. Every width
	// is `false` on the server, so the column SSRs and the panels do not; the stylesheet hides the column
	// below the desktop cusp for the moment before hydration removes it.
	const scoped = isIsolatedCategory(p);
	const surface = filterSurfaceFor({
		scoped,
		authed,
		phone: isMobile,
		tablet: tablet.value,
		paned: paned.value,
	});
	const onDemand = surface === "sheet" || surface === "drawer";
	// A panel left open does not come back when the window returns to its width.
	useEffect(() => {
		if (!onDemand) filtersOpen.value = false;
	}, [onDemand]);
	const filterToggle = toggleFor(surface);

	/** What the results bar's filter button does here, or nothing where there is nothing to open. */
	function toggleFor(at: FilterSurface): ResultsBarFilters | undefined {
		switch (at) {
			case "column": {
				const hidden = filtersHidden.value;
				return {
					mode: "column",
					open: !hidden,
					activeCount,
					onToggle: () => setFiltersHidden(!hidden),
				};
			}
			case "lane":
				return { mode: "lane", open: false, activeCount, onToggle: openFilterLane };
			case "sheet":
			case "drawer":
				return {
					mode: "dialog",
					open: filtersOpen.value,
					activeCount,
					onToggle: () => (filtersOpen.value = true),
				};
			default:
				return undefined;
		}
	}

	// A fresh element per call — never share one VNode instance across render locations, or Preact skips
	// the second render (the mobile drawer body would come up empty). Used by the guest column, the
	// guest's tablet drawer AND the mobile filter sheet; the signed-in filters render in the shell's
	// middle-nav lane via the separate ExploreFilterLane island.
	const renderFilters = (titled = true) => (
		<FilterPanel
			facets={facets}
			values={p.filters}
			onChange={setFacet}
			onClear={clearFilters}
			activeCount={activeCount}
			locale={FIGURE_LOCALE}
			titled={titled}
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
				{!authed && surface === "column" && (
					<aside class="ex-dash__aside" id="explore-filter-lane" aria-label="Search filters">
						<div class="ex-filters-lane">{renderFilters()}</div>
					</aside>
				)}
				<div class="ex-dash__content">
					{
						/* One row: the filter toggle at the inline-start edge (the guest column, the signed-in
					    lane or, on a phone, the bottom sheet — absent on "All"), the count beside it, the sort
					    pair at the inline-end edge. */
					}
					<ResultsBar
						count={searchError.value || pl === EMPTY_PAYLOAD ? null : pl.count}
						query={p.q}
						filters={filterToggle}
						sort={p.sort}
						dir={sortDirOf(p)}
						onSort={setSort}
						onDir={setSortDir}
					/>
					{/* Mounted from the first byte so the wait is announced when placeholders swap in. */}
					<p class="ui-visually-hidden" role="status" aria-live="polite">
						{placeholders ? "Loading results…" : ""}
					</p>

					<div class="ex-dash__grid">
						<div class="ex-dash__main" aria-busy={refreshing ? "true" : undefined}>
							{placeholders
								? (scoped ? <CardSkeletonGrid category={p.category} /> : <ResultsGroupsSkeleton />)
								: searchError.value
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
										promoted={promotedInRail(pl.promoted, p.category)}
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
												promoted={promotedInRail(pl.promoted, g.primary)}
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

			{surface === "drawer" && (
				<Drawer
					visible={filtersOpen}
					position="left"
					header="Filters"
					size="var(--ex-aside-w)"
					class="ex-filterdrawer"
				>
					{renderFilters(false)}
				</Drawer>
			)}

			{surface === "sheet" && (
				<Drawer
					visible={filtersOpen}
					position="bottom"
					closable={false}
					size="min(82dvb, 40rem)"
					class="ex-sheet"
					onVisibleChange={(v) => (filtersOpen.value = v)}
				>
					{/* The sheet's own header already says "Filters"; the panel keeps only its count + Clear all. */}
					<FilterSheet onClose={() => (filtersOpen.value = false)}>
						{renderFilters(false)}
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
		/** The labelled "Promoted" slots before the feed (Decision #454); the feed itself is organic. */
		promoted: readonly SponsoredPromo[];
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
		// The card entities' fill grid — the same `FeedGrid` the loading placeholders are laid out in.
		body = (
			<FeedGrid type={type} label="Search results">
				{items.map((it) => (
					<div role="listitem" key={it.id}>
						<EntityCard item={it} ctx={ctx} onSelect={onSelect} authed={authed} />
					</div>
				))}
			</FeedGrid>
		);
	}

	return (
		<div class="ex-uni">
			{promoted.map((slot) => (
				<div class="ex-uni__promoted" key={slot.id}>
					<PromoSlot slot={slot} />
				</div>
			))}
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
