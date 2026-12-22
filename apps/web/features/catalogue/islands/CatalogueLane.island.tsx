import type { JSX } from "preact";
import { useComputed, useSignal, useSignalEffect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import "../styles/lane.css";
import { Skeleton, Toast, useToast } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import {
	CanvasContextMenu,
	LaneSection,
	LaneSections,
	type LaneToggleOption,
	LaneToggleRow,
	MiddleLane,
} from "@projective/ui/navigation";
import { laneToggleRows } from "@web/utils/canvas-menu-rows.ts";
import { LaneSearchField } from "@features/shortcuts/components/LaneSearchField.tsx";
import { laneCollapse } from "@web/features/shell/core/lane-collapse.tsx";
import { CookieKeys, readStored, SessionKeys, writeStored } from "@web/utils/storage-keys.ts";
import {
	CatalogueFilterPopover,
	HIGHLIGHT_FILTERS,
	STATUS_FILTERS,
} from "../components/CatalogueFilterPopover.tsx";
import {
	catalogueTabs,
	ListingsEmpty,
	ListingsFailure,
	newListing,
	sellerSettings,
	serviceRequests,
} from "../components/CatalogueLaneParts.tsx";
import { ListingLaneRow } from "../components/ListingLaneRow.tsx";
import { listingHref } from "../core/catalogue-model.ts";
import { listingLinkMenu, listingMenu, listingsMenu } from "../core/listing-menu.ts";
import { useListingActions } from "../hooks/useListingActions.tsx";
import { onCreated } from "@web/features/shell/core/create-bridge.ts";
import { CatalogueService } from "../core/CatalogueService.ts";
import { reloadListings } from "../core/console-actions.ts";
import {
	consoleReady,
	consoleUrl,
	listingsBusy,
	listingsPage,
	listParamsOf,
	listQueryKey,
	mergeConsoleUrl,
	openCreate,
	searchDraft,
	setConsoleUrl,
	setSearch,
	startConsoleSync,
} from "../core/console-store.ts";
import {
	activeFilterCount,
	type CatalogueLaneMemory,
	type LaneListingsRead,
	laneReadOf,
	OWN_SECTION,
	resetFilterPatch,
	serializeLaneMemory,
	teamSection,
	toggleHighlight,
	toggleStatus,
	visibleTeams,
} from "../core/lane-model.ts";
import {
	catalogueBase,
	type ConsoleHighlight,
	consoleHref,
	type ConsoleUrlState,
	type ListingStatus,
	type ListingSummary,
} from "../types/catalogue-types.ts";

/**
 * CatalogueLane — the one `/catalogue` and `/catalogue/[id]` lane, on the shared `MiddleLane`
 * (Decisions #782, #785). Its head is the console's four views as tabs, then the search beside the
 * shared Filter popover, then an icon quick bar (Status ⟷ Highlights) that a compact or closed lane
 * leaves to the popover. Its body is collapsible sections, Your listings first and then one per team
 * the viewer may sell for; a closed lane lists the same listings as thumbnails. Its footer is New
 * listing, the requests and orders waiting in `/projects`, and payout settings.
 *
 * The two routes differ in where the filter lives, and in the tabs: on `/catalogue` they switch the
 * canvas, beside an open listing they are links to it. On `/catalogue` the filter IS the console's
 * URL state, so the lane, the canvas and a shared link agree, and Your listings is the console's own
 * read. On `/catalogue/[id]` the lane keeps it locally and reads `/api/catalogue/list` itself. Both
 * write the lane memory cookie (`lane-model.ts`), so the server paints the next page's lane with the
 * same filter, team choice and open sections; the list's scroll offset rides in session storage.
 *
 * A row's menu is the console's own (`listing-menu.ts`). A team's rows open and copy only: every
 * listing write names its seat from the page's address, and this page is the reader's own catalogue.
 */

// #region Props
/** A team the viewer may sell for, as the lane names it. */
export interface LaneTeam {
	handle: string;
	name: string;
}

/** Props for {@link CatalogueLane}. */
export interface CatalogueLaneProps {
	/** `console` on `/catalogue`, `outline` on `/catalogue/[id]`. */
	mode: "console" | "outline";
	/** The lane's filter: the address on `/catalogue`, the remembered one on `/catalogue/[id]`. */
	filter: ConsoleUrlState;
	/** Your listings under that filter. */
	own: LaneListingsRead;
	/** The listing the page renders, marked in its row. */
	activeId: string | null;
	teams: LaneTeam[];
	/** The open team sections the server read, by handle. */
	teamReads: Record<string, LaneListingsRead>;
	/** The team sections chosen in the filter popover; empty shows every team. */
	selectedTeams: string[];
	/** The open sections ({@link OWN_SECTION}, {@link teamSection}). */
	open: string[];
}

interface TeamState {
	key: string;
	read: LaneListingsRead | null;
	busy: boolean;
}
// #endregion

const SEARCH_DEBOUNCE_MS = 260;
const MEMORY_MAX_AGE = 60 * 60 * 24 * 180;
const SKELETON_ROWS = 3;

const STATUS_TOGGLES: readonly LaneToggleOption<ListingStatus>[] = STATUS_FILTERS.map((o) => ({
	key: o.value,
	label: o.label,
	icon: o.icon,
}));

const HIGHLIGHT_TOGGLES: readonly LaneToggleOption<ConsoleHighlight>[] = HIGHLIGHT_FILTERS.map((
	o,
) => ({ key: o.value, label: o.label, icon: o.icon }));

function writeLaneMemory(memory: CatalogueLaneMemory): void {
	document.cookie = `${CookieKeys.CATALOGUE_LANE}=${
		encodeURIComponent(serializeLaneMemory(memory))
	}; path=/catalogue; max-age=${MEMORY_MAX_AGE}; samesite=lax`;
}

export default function CatalogueLane(props: CatalogueLaneProps): JSX.Element {
	const onConsole = props.mode === "console";
	const menuOpen = useSignal(false);
	const local = useSignal<ConsoleUrlState>(props.filter);
	const draft = useSignal(props.filter.search);
	const ownRead = useSignal<LaneListingsRead>(props.own);
	const ownBusy = useSignal(false);
	const open = useSignal<string[]>(props.open);
	const chosen = useSignal<string[]>(props.selectedTeams);
	const teamStates = useSignal<Record<string, TeamState>>(
		Object.fromEntries(
			Object.entries(props.teamReads).map((
				[handle, read],
			) => [handle, { key: listQueryKey(props.filter), read, busy: false }]),
		),
	);

	const bodyRef = useRef<HTMLDivElement>(null);
	const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const settleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const lastBase = useRef(listQueryKey({ ...props.filter, search: "" }));
	const ownKey = useRef(listQueryKey(props.filter));
	const ownSeq = useRef(0);

	const toast = useToast();
	/** Mounted only when no other island has already put a stack up (they share one signal). */
	const toastMounted = useSignal(false);
	const actions = useListingActions(() => {
		if (!onConsole) refresh(local.peek(), true);
	});

	const filter = useComputed<ConsoleUrlState>(() =>
		onConsole ? (consoleReady.value ? consoleUrl.value : props.filter) : local.value
	);

	// #region Reads
	async function loadOwn(state: ConsoleUrlState, key: string): Promise<void> {
		ownKey.current = key;
		const seq = ++ownSeq.current;
		ownBusy.value = true;
		const res = await CatalogueService.list(listParamsOf(state));
		if (seq !== ownSeq.current) return;
		ownBusy.value = false;
		ownRead.value = res.ok && res.data
			? laneReadOf(res.data.page)
			: { ok: false, message: res.message ?? "We couldn't load your listings just now." };
	}

	async function loadTeam(handle: string, state: ConsoleUrlState, key: string): Promise<void> {
		const prior = teamStates.peek()[handle]?.read ?? null;
		teamStates.value = { ...teamStates.peek(), [handle]: { key, read: prior, busy: true } };
		const res = await CatalogueService.list(listParamsOf(state), handle);
		if (teamStates.peek()[handle]?.key !== key) return;
		const read: LaneListingsRead = res.ok && res.data
			? laneReadOf(res.data.page)
			: { ok: false, message: res.message ?? "We couldn't load this team's listings just now." };
		teamStates.value = { ...teamStates.peek(), [handle]: { key, read, busy: false } };
	}

	function refresh(state: ConsoleUrlState, force = false): void {
		const key = listQueryKey(state);
		if (!onConsole && (force || ownKey.current !== key)) void loadOwn(state, key);
		for (const team of visibleTeams(props.teams, chosen.peek())) {
			if (!open.peek().includes(teamSection(team.handle))) continue;
			const current = teamStates.peek()[team.handle];
			if (!force && current?.key === key) continue;
			void loadTeam(team.handle, state, key);
		}
	}

	useSignalEffect(() => {
		const state = filter.value;
		const base = listQueryKey({ ...state, search: "" });
		const typing = base === lastBase.current;
		lastBase.current = base;
		if (settleTimer.current) clearTimeout(settleTimer.current);
		if (typing) settleTimer.current = setTimeout(() => refresh(state), SEARCH_DEBOUNCE_MS);
		else refresh(state);
	});

	useSignalEffect(() => {
		open.value;
		chosen.value;
		refresh(filter.peek());
	});

	// A listing created over this page joins whichever of the lane's lists it belongs to.
	useSignalEffect(() =>
		onCreated((record) => {
			if (record.entity === "listing") refresh(filter.peek(), true);
		})
	);

	useSignalEffect(() => {
		writeLaneMemory({ filter: filter.value, teams: chosen.value, open: open.value });
	});
	// #endregion

	useSignalEffect(() => {
		const said = actions.notice.value;
		if (!said) return;
		if (!document.querySelector(".ui-toast")) toastMounted.value = true;
		toast.show({ severity: "info", summary: said, life: 4000 });
	});

	// #region Mount: console sync, scroll position
	useEffect(() => {
		if (onConsole) startConsoleSync();
		const list = bodyRef.current;
		if (!list) return;
		const restore = () => {
			const saved = Number(readStored("session", SessionKeys.CATALOGUE_LANE_SCROLL));
			if (saved > 0) list.scrollTop = saved;
		};
		restore();
		if (document.readyState !== "complete") {
			globalThis.addEventListener("load", restore, { once: true });
		}
		let frame = 0;
		const onScroll = () => {
			if (frame) return;
			frame = requestAnimationFrame(() => {
				frame = 0;
				// The closed lane's column of thumbnails is another list; its place is not the reader's.
				if (list.closest('[data-lane-state="rail"]')) return;
				writeStored(
					"session",
					SessionKeys.CATALOGUE_LANE_SCROLL,
					String(Math.round(list.scrollTop)),
				);
			});
		};
		list.addEventListener("scroll", onScroll, { passive: true });
		return () => {
			list.removeEventListener("scroll", onScroll);
			globalThis.removeEventListener("load", restore);
			cancelAnimationFrame(frame);
		};
	}, []);
	// #endregion

	// #region Actions
	function setFilter(patch: Partial<ConsoleUrlState>): void {
		if (onConsole) setConsoleUrl(patch);
		else local.value = mergeConsoleUrl(local.peek(), patch);
	}

	function onSearch(value: string): void {
		if (onConsole) {
			setSearch(value);
			return;
		}
		draft.value = value;
		if (searchTimer.current) clearTimeout(searchTimer.current);
		searchTimer.current = setTimeout(() => setFilter({ search: value }), SEARCH_DEBOUNCE_MS);
	}

	function toggleSection(key: string): void {
		open.value = open.peek().includes(key)
			? open.peek().filter((k) => k !== key)
			: [...open.peek(), key];
	}

	/** Back to every listing: the filters, the type and the search; the sort goes with them. */
	function clearNarrowing(): void {
		setFilter({ ...resetFilterPatch(), type: "all", search: "" });
		if (onConsole) searchDraft.value = "";
		else draft.value = "";
	}

	function retryOwn(): void {
		if (onConsole) void reloadListings();
		else refresh(filter.peek(), true);
	}
	// #endregion

	const state = filter.value;
	const page = onConsole ? listingsPage.value : null;
	const own = page ? laneReadOf(page) : onConsole ? props.own : ownRead.value;
	const busy = onConsole ? listingsBusy.value : ownBusy.value;
	const shownTeams = visibleTeams(props.teams, chosen.value);
	const narrowed = activeFilterCount(state) > 0 || state.search !== "" || state.type !== "all";
	const ownItems = own.ok ? own.items : [];
	/** Your listings are all there is to say something about, so the lane says it once, centred. */
	const alone = shownTeams.length === 0 && ownItems.length === 0;
	const standIn = () =>
		!alone
			? null
			: own.ok
			? <ListingsEmpty narrowed={narrowed} onClear={clearNarrowing} />
			: <ListingsFailure message={own.message} onRetry={retryOwn} />;
	const ownRow = (l: ListingSummary) => (
		<ListingLaneRow
			key={l.id}
			listing={l}
			href={listingHref(l.id)}
			active={l.id === props.activeId}
			menu={() => listingMenu(l, actions.menu, listingHref(l.id))}
		/>
	);
	const teamRow = (handle: string) => (l: ListingSummary) => (
		<ListingLaneRow
			key={l.id}
			listing={l}
			href={listingHref(l.id, handle)}
			active={false}
			menu={() => listingLinkMenu(listingHref(l.id, handle), actions.menu.copied)}
		/>
	);

	return (
		<div class="cat-lane">
			<MiddleLane
				label="Catalogue"
				tabs={catalogueTabs(
					state.view,
					onConsole ? (view) => setConsoleUrl({ view }) : undefined,
				)}
				search={
					<LaneSearchField
						value={onConsole
							? (consoleReady.value ? searchDraft.value : state.search)
							: draft.value}
						placeholder="Search listings"
						label="Search listings"
						icon={<Icon name="search" />}
						onInput={onSearch}
					/>
				}
				tools={
					<CatalogueFilterPopover
						state={state}
						onChange={setFilter}
						teams={{
							options: props.teams.map((t) => ({ id: t.handle, label: t.name })),
							selected: chosen.value,
							onChange: (handles) => (chosen.value = handles),
						}}
					/>
				}
				filters={
					<LaneToggleRow
						label="Status"
						options={STATUS_TOGGLES}
						active={state.status}
						onToggle={(s) => setFilter({ status: toggleStatus(state.status, s) })}
						trailing={{
							label: "Highlights",
							options: HIGHLIGHT_TOGGLES,
							active: state.highlights,
							onToggle: (h) => setFilter({ highlights: toggleHighlight(state.highlights, h) }),
						}}
					/>
				}
				busy={busy}
				bodyProps={{ ref: bodyRef }}
				rail={standIn() ?? (
					<>
						{ownItems.map(ownRow)}
						{shownTeams.filter((t) => open.value.includes(teamSection(t.handle))).flatMap((t) => {
							const read = teamStates.value[t.handle]?.read;
							return read?.ok ? read.items.map(teamRow(t.handle)) : [];
						})}
					</>
				)}
				primary={newListing(menuOpen)}
				secondary={serviceRequests()}
				settings={sellerSettings()}
				collapse={laneCollapse()}
			>
				{standIn() ?? (
					<LaneSections>
						<LaneSection
							id="cat-lane-own"
							icon={<Icon name="catalogue" />}
							label="Your listings"
							href={consoleHref({})}
							current={onConsole}
							toggleLabel="Your listings contents"
							open={open.value.includes(OWN_SECTION)}
							onToggle={() => toggleSection(OWN_SECTION)}
						>
							<SectionRows
								read={own}
								row={ownRow}
								viewAllHref={consoleHref(state)}
								narrowed={narrowed}
								onRetry={retryOwn}
							/>
						</LaneSection>

						{shownTeams.map((team) => {
							const key = teamSection(team.handle);
							return (
								<LaneSection
									key={team.handle}
									id={`cat-lane-team-${team.handle}`}
									icon={<Icon name="members" />}
									label={`${team.name} listings`}
									href={catalogueBase(team.handle)}
									toggleLabel={`${team.name} listings contents`}
									open={open.value.includes(key)}
									onToggle={() => toggleSection(key)}
								>
									<SectionRows
										read={teamStates.value[team.handle]?.read ?? null}
										row={teamRow(team.handle)}
										viewAllHref={consoleHref({ ...state, team: team.handle })}
										narrowed={narrowed}
										onRetry={() => void loadTeam(team.handle, state, listQueryKey(state))}
									/>
								</LaneSection>
							);
						})}
					</LaneSections>
				)}
			</MiddleLane>

			<CanvasContextMenu
				surface="lane"
				aria-label="Listings lane actions"
				model={() =>
					listingsMenu({
						state: filter.value,
						set: setFilter,
						create: () => openCreate(),
						lane: laneToggleRows(),
					})}
			/>
			{actions.dialog}
			{toastMounted.value && <Toast position="bottom-center" />}
		</div>
	);
}

// #region Section rows
interface SectionRowsProps {
	/** `null` while the first read is in flight. */
	read: LaneListingsRead | null;
	row: (listing: ListingSummary) => JSX.Element;
	viewAllHref: string;
	narrowed: boolean;
	onRetry: () => void;
}

function SectionRows(props: SectionRowsProps): JSX.Element {
	const { read } = props;
	if (!read) {
		return (
			<div class="cat-lane__loading" role="status" aria-label="Loading listings">
				{Array.from({ length: SKELETON_ROWS }, (_, i) => (
					<span key={i} class="cat-lane__skeleton">
						<Skeleton shape="circle" width="1.75rem" />
						<Skeleton shape="text" width={`${70 - i * 12}%`} height="1em" />
					</span>
				))}
			</div>
		);
	}
	if (!read.ok) {
		return (
			<div class="cat-lane__error" role="alert">
				<p class="cat-lane__error-text">{read.message}</p>
				<button type="button" class="cat-lane__retry" onClick={props.onRetry}>Try again</button>
			</div>
		);
	}
	if (read.items.length === 0) {
		return <p class="cat-lane__none">{props.narrowed ? "No listings match" : "No listings yet"}</p>;
	}
	return (
		<>
			{read.items.map(props.row)}
			{read.total > read.items.length && (
				<a class="cat-lane__more" href={props.viewAllHref}>
					View all {read.total.toLocaleString("en-US")} listings
				</a>
			)}
		</>
	);
}
// #endregion
