import { cloneElement, type JSX, type RefObject } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import "../styles/channel-header.css";
import { ConfirmDialog, Drawer, Popover, Tooltip } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { CHANNEL_TABS, type ChannelMeta, visibleChannelTabKeys } from "../core/channel-view.ts";
import { readDevSeam, resolveViewer, watchDevSeam } from "../core/submission-access.ts";
import { liveSessionKind, type SessionKind } from "../core/session-model.ts";
import {
	isDiscussionRef,
	openingDayLabel,
	type ProjectFormat,
	stageOpeningLine,
} from "@projective/types/projects";
import { MetaLine } from "@projective/ui/display";
import { applyStageStart, type StageOpening } from "../core/stage-opening.ts";
import { SettlementService } from "../core/SettlementService.ts";
import {
	BellIcon,
	BellOffIcon,
	CalendarIcon,
	DmIcon,
	HashIcon,
	InfoIcon,
	LinkIcon,
	MembersIcon,
	PinIcon,
	SettingsIcon,
	SubmissionsIcon,
	TimelineIcon,
} from "../components/detail-glyphs.tsx";
import { ChatIcon, FilesIcon, PanelIcon } from "../components/channel-glyphs.tsx";
import { KebabIcon, StarIcon, TicketIcon } from "../components/glyphs.tsx";
import { ChatFindButton } from "../components/ChatFindButton.tsx";
import { LocalKeys, readStored, writeStored } from "@web/utils/storage-keys.ts";
import { openPopout } from "@web/features/messaging/core/popout-state.ts";
import { TabStrip, useMediaQuery } from "@projective/ui/navigation";
import {
	CONTEXT_PANEL_INFLOW_QUERY,
	contextPanelDocked,
	toggleContextPanel,
} from "@web/features/shell/core/context-panel-state.ts";
import {
	CHANNEL_PANEL_ID,
	ChannelDetailBody,
	type ChannelDetailInfo,
} from "../components/ChannelDetailBody.tsx";
import { toggleSaved } from "@features/saved/core/saved-state.ts";
import { channelStarOverrides } from "../core/channel-stars.ts";
import { MessagesService } from "../core/MessagesService.ts";

/**
 * ChannelHeader — the contextual header for a project channel/chat engagement
 * (`/projects/[projectId]/[channelId]`). It is the content a route mounts into the middle-nav frame's
 * configurable header band (`.ui-middle-nav__header`, resolved per request by `channelHeaderFor` and
 * threaded through `UserShell`'s `middleNavHeader`). Because it renders INSIDE the frame it shares the
 * `--surface-1` band tone and reads as one strip with the lane header (DESIGN_SYSTEM.md §D.4).
 *
 * It is an ISLAND for three reasons now: (1) it bundles `channel-header.css` (the codebase bundles feature
 * CSS only through island imports); (2) its tab set live-updates from the dev Context Switcher; and (3)
 * its icon actions are interactive (task §1) — the Star toggle persists a per-channel preference, the
 * kebab opens a contextual menu, and the middle "details" control shows the channel's details — on
 * the Chat view from 1280px by toggling the middle-nav frame's docked right panel (`channelPanelFor`
 * registers it, the shell's `context-panel-state` carries the choice), everywhere else by opening a
 * right slide-over `Drawer` with the same {@link ChannelDetailBody}. Dumb island: no DB/Supabase, no `@server`; the star
 * is a `project_channel` bookmark written through `/api/saved` (Decision #181), while mute and pin
 * still persist to `localStorage` until the live backend owns them.
 *
 * The three-region flow is a left identity block (flex 1) · centred underlined view tabs · right icon
 * actions (flex 1) so the tab strip stays visually centred. Tabs are real anchors — the active underline
 * is URL-driven (`data-active`), so it survives refresh and deep-links (§B.4 underlined tabs, no pills).
 * When the strip would meet the actions, the shared {@link TabStrip} collapses it to the active tab as a
 * ghost dropdown between circular prev/next chevrons (DESIGN_SYSTEM.md §D.4 "Compact tab strip").
 */

// #region Tab icons (mapped from the pure tab keys in channel-view.ts, which stays JSX-free)
// Each glyph is a shared inline-SVG VNode constant that other subtrees also reference (the ProjectSidebar
// island in the lane reuses Members/Submissions/Calendar/Star/Kebab). Reusing one VNode object in two
// render positions is the documented Preact reuse hazard, so every glyph is `cloneElement`-copied at its
// usage site (matching the Project Details rail, §8 Decision #25).
const TAB_ICONS: Record<string, JSX.Element> = {
	chat: ChatIcon,
	files: FilesIcon,
	members: MembersIcon,
	submissions: SubmissionsIcon,
	calendar: CalendarIcon,
	tasks: TicketIcon,
	// Not optional. Below the label tier `.ui-tabstrip__label` is hidden and the glyph is the whole
	// control, and `cloneElement` throws on an absent entry — so a tab key with no icon here does not
	// degrade, it takes the header island down on every channel route the tab is visible on.
	details: SettingsIcon,
	timeline: TimelineIcon,
};
// #endregion

export type { ChannelDetailInfo } from "../components/ChannelDetailBody.tsx";

export interface ChannelHeaderProps {
	/** A personal project (Decision #192): the room has no Members tab. */
	personal: boolean;
	/** The channel base path — `/projects/{projectId}/{channelId}`. Tab hrefs hang off this. */
	base: string;
	/** The resolved channel identity (title · sub-line · kind). */
	meta: ChannelMeta;
	/** The active view tab key (from `activeTabOf`) — drives the underline. */
	activeTab: string;
	/** Whether the engagement is starred by the actor (drives the Star toggle's on-state). */
	starred?: boolean;
	/**
	 * The SSR-resolved visible tab keys (Stage Access + Session matrix) — rendered on first paint so it
	 * matches the server byte, then re-derived live from the dev Context Switcher after hydration.
	 */
	visibleTabs: string[];
	/** The real session's client/reviewer flag — the baseline the dev override layers onto. */
	viewerIsClient: boolean;
	/**
	 * Whether the REAL session may configure this engagement — its owner, or a platform admin.
	 *
	 * Resolved server-side and never re-derived here, because neither fact is in the seam's gift: the
	 * Dev Context Switcher can simulate which SIDE of the market somebody is on, but it cannot make a
	 * viewer the owner of a project they do not own. The seam still narrows it below — flipping to a
	 * freelancer persona correctly hides the tab — it simply cannot widen it.
	 */
	canConfigure: boolean;
	/** The SSR-resolved service archetype baseline — re-resolved live from the seam after hydration. */
	sessionKind: SessionKind;
	/**
	 * Whether the engagement is a Task — a stored fact, not a seam axis, so it is carried as-is into the
	 * live recompute and a persona flip can never bring back the Timeline or Calendar tab.
	 */
	isTask: boolean;
	/** The engagement's stored format — with `isTask` and the live session kind, its tab set's type. */
	format: ProjectFormat;
	/** The resolved summary for the details drawer. */
	detailInfo: ChannelDetailInfo;
}

/** The leading identity mark — a DM shows a chat bubble; every other channel reads as a `#` channel. */
function MarkGlyph({ kind }: { kind: ChannelMeta["kind"] }): JSX.Element {
	return cloneElement(kind === "dm" ? DmIcon : HashIcon);
}

// #region Channel preference persistence (mute / pin — the star is server state, Decision #181)
interface ChannelPref {
	muted?: boolean;
	pinned?: boolean;
}

/** Read the whole persisted per-channel preference map (client-only). */
function readPrefs(): Record<string, ChannelPref> {
	const raw = readStored("local", LocalKeys.PROJECT_CHANNEL_PREFS);
	if (!raw) return {};
	try {
		return JSON.parse(raw) as Record<string, ChannelPref>;
	} catch {
		return {};
	}
}

/** Merge one channel's preference back into the persisted map. */
function writePref(channelId: string, patch: ChannelPref): void {
	const all = readPrefs();
	all[channelId] = { ...all[channelId], ...patch };
	writeStored("local", LocalKeys.PROJECT_CHANNEL_PREFS, JSON.stringify(all));
}
// #endregion

export default function ChannelHeader(props: ChannelHeaderProps): JSX.Element {
	const {
		base,
		meta,
		activeTab,
		starred = false,
		visibleTabs,
		viewerIsClient,
		canConfigure,
		detailInfo,
	} = props;

	// Seed from the SSR-resolved set (no hydration mismatch), then track the dev Context Switcher so the
	// tab set live-updates when the developer flips persona / stage assignment / service type (task §2).
	const tabKeys = useSignal<string[]>(visibleTabs);
	// Interactive action state — the Star reflects the persisted preference (layered after hydration),
	// the details drawer opens on the middle control.
	const isStarred = useSignal<boolean>(starred);
	/** The last star outcome, for the polite live region. */
	const said = useSignal("");
	const isMuted = useSignal<boolean>(false);
	const isPinned = useSignal<boolean>(false);
	const detailsOpen = useSignal<boolean>(false);
	// The frame panel exists only on the Chat view (`channelPanelFor`), and docks only from 1280px.
	const inflow = useMediaQuery(CONTEXT_PANEL_INFLOW_QUERY);
	const panelDocks = activeTab === "chat" && inflow;
	const menuOpen = useSignal<boolean>(false);
	const copied = useSignal<boolean>(false);
	/** The take-out confirm (a pair DM seen through the project only, Decision #560). */
	const takeOutOpen = useSignal<boolean>(false);
	const canTakeOut = meta.kind === "dm" && meta.group === false;
	/** The server's opening for a waiting stage (PM-D7b) — the baseline the `stageStart` axis overlays. */
	const serverOpening: StageOpening = meta.opening ?? { waitingFor: null, opensAt: null };
	const opening = useSignal<StageOpening>(serverOpening);
	/** Whether this viewer may open the waiting stage now (#608 (b)): review authority, server-resolved. */
	const canOpenStage = useSignal<boolean>(meta.canOpenStage === true);
	const openStageOpen = useSignal<boolean>(false);

	useEffect(() => {
		const recompute = () => {
			const seam = readDevSeam();
			const viewer = resolveViewer(viewerIsClient, seam);
			tabKeys.value = visibleChannelTabKeys({
				channelKind: meta.kind,
				sessionKind: liveSessionKind(props.sessionKind, seam),
				...viewer,
				// The server's answer AND the seam's, because the two constrain different things and the
				// narrower one has to win. `canConfigure` is ownership, which the seam cannot grant;
				// `isReviewer` is which side of the market the viewer is simulating, and a client simulating
				// a freelancer must lose a tab that edits the terms they would be working under. A service's
				// seller configures from the provider side (Decision #427), so only a real client is clamped.
				canConfigure: canConfigure && (!viewerIsClient || viewer.isReviewer),
				isTask: props.isTask,
				format: props.format,
				isDiscussion: isDiscussionRef(meta.ref),
				personal: props.personal,
			});
			if (meta.kind === "stage") {
				const override = seam?.stageStart;
				opening.value = applyStageStart(serverOpening, override);
				// The seam narrows the server's answer to the simulated side; a simulated wait offers the door
				// to a reviewer so the dialog can be seen, and the database still answers the real POST.
				const simulated = override === "waiting" || override === "opening_scheduled";
				canOpenStage.value = opening.value.waitingFor !== null && viewer.isReviewer &&
					(simulated || meta.canOpenStage === true);
			}
		};
		recompute();
		return watchDevSeam(recompute);
	}, [
		meta.kind,
		meta.ref,
		viewerIsClient,
		canConfigure,
		props.sessionKind,
		props.isTask,
		props.format,
	]);

	// Layer the persisted mute/pin preference on after hydration (never during SSR).
	useEffect(() => {
		const pref = readPrefs()[meta.channelId];
		if (!pref) return;
		if (pref.muted !== undefined) isMuted.value = pref.muted;
		if (pref.pinned !== undefined) isPinned.value = pref.pinned;
	}, [meta.channelId]);

	const shownTabs = CHANNEL_TABS.filter((t) => tabKeys.value.includes(t.key));

	/** Star or unstar the room — a `project_channel` bookmark (Decision #181), optimistic with rollback. */
	async function toggleStar(): Promise<void> {
		const out = await toggleSaved("project_channel", meta.channelId, !isStarred.value, (v) => {
			isStarred.value = v;
			channelStarOverrides.value = { ...channelStarOverrides.value, [meta.channelId]: v };
		});
		if (out.message) said.value = out.message;
	}

	function toggleMute(): void {
		isMuted.value = !isMuted.value;
		writePref(meta.channelId, { muted: isMuted.value });
	}

	function togglePin(): void {
		isPinned.value = !isPinned.value;
		writePref(meta.channelId, { pinned: isPinned.value });
	}

	function copyLink(): void {
		const url = typeof location !== "undefined" ? `${location.origin}${base}` : base;
		try {
			navigator.clipboard?.writeText(url);
			copied.value = true;
			setTimeout(() => (copied.value = false), 1600);
		} catch { /* clipboard blocked — non-fatal */ }
	}

	/** Pop the active channel conversation out into the floating draggable chat popover (task §1). */
	function popOut(): void {
		const projectId = base.split("/")[2] ?? "";
		openPopout({
			scope: "project",
			projectId,
			channelId: meta.channelId,
			title: meta.title,
			href: base,
		});
	}

	/**
	 * Take this conversation out of the project for both people (PROJECTS CH3, Decision #560), then go
	 * to it in Messages, where it stays with all its history. A refusal is said in the live region.
	 */
	async function takeOut(): Promise<void> {
		const projectId = base.split("/")[2] ?? "";
		const res = await MessagesService.takeDmOut(projectId, meta.ref);
		if (res.ok) {
			globalThis.location.assign(`/messages/${meta.ref}`);
			return;
		}
		said.value = res.message ?? "That conversation could not be taken out of the project.";
	}

	/**
	 * Open this waiting stage now (PM-D7b, Decision #608 (b)), then reload so the board, the Timeline
	 * and this line all read the opened stage. A refusal is said in the live region.
	 */
	async function openStageNow(): Promise<void> {
		const projectId = base.split("/")[2] ?? "";
		if (!meta.stageId) return;
		const res = await SettlementService.openStage(projectId, meta.stageId);
		if (res.ok) {
			globalThis.location.reload();
			return;
		}
		said.value = res.message ?? "That stage could not be opened.";
	}

	/** Show the details: toggle the docked frame panel where one stands, else open the drawer. */
	function showDetails(): void {
		if (panelDocks) toggleContextPanel();
		else detailsOpen.value = true;
	}
	const detailsShown = panelDocks ? contextPanelDocked.value : detailsOpen.value;

	const isStage = meta.kind === "stage";
	/** "Starts when … completes" or "Opens 3 Dec" — from the DTO, never derived here (PM-D7b). */
	const openingLine = isStage ? stageOpeningLine(opening.value, openingDayLabel) : null;
	const detailsLabel = props.isTask
		? "Task details"
		: isStage
		? "Stage details"
		: "Channel details";

	return (
		<header class="chan-header">
			{/* Left — channel identity */}
			<div class="chan-header__meta">
				<span class="chan-header__mark" aria-hidden="true">
					<MarkGlyph kind={meta.kind} />
				</span>
				<div class="chan-header__idblock">
					<h1 class="chan-header__title">{meta.title}</h1>
					<p class="chan-header__sub">
						{openingLine
							? (
								<MetaLine
									as="span"
									items={[
										// The opening leads: when the row runs short it is the project's name that truncates,
										// not the one fact that says why nobody can start work here.
										{
											text: openingLine,
											tabular: opening.value.opensAt !== null,
											title: openingLine,
										},
										meta.sub,
									]}
								/>
							)
							: meta.sub}
					</p>
				</div>
			</div>

			{
				/* Centre — underlined view tabs (URL-driven active state; stage/session-gated set), collapsing
			    to a single stepped tab when the strip would meet the actions */
			}
			<TabStrip
				label="Channel views"
				activeKey={activeTab}
				items={shownTabs.map((tab) => ({
					key: tab.key,
					label: tab.label,
					href: tab.seg ? `${base}/${tab.seg}` : base,
					icon: TAB_ICONS[tab.key],
				}))}
			/>

			{/* Right — icon-only actions (§1: star toggle · details drawer · kebab menu) */}
			<div class="chan-header__actions">
				<span class="ui-visually-hidden" role="status" aria-live="polite">{said.value}</span>
				<button
					type="button"
					class="chan-action chan-action--star chan-action--desktop"
					data-on={isStarred.value ? "true" : undefined}
					aria-pressed={isStarred.value}
					aria-label={isStarred.value ? "Unstar channel" : "Star channel"}
					onClick={toggleStar}
				>
					{cloneElement(StarIcon)}
				</button>

				{activeTab === "chat" && <ChatFindButton />}

				<Tooltip content="Pop out chat" placement="bottom">
					<button
						type="button"
						class="chan-action chan-action--desktop"
						aria-label="Pop out chat"
						onClick={popOut}
					>
						<Icon name="external-link" size="md" />
					</button>
				</Tooltip>

				<Tooltip content={detailsLabel} placement="bottom">
					<button
						type="button"
						class="chan-action"
						data-on={detailsShown ? "true" : undefined}
						aria-label={detailsLabel}
						aria-haspopup={panelDocks ? undefined : "dialog"}
						aria-expanded={detailsShown}
						aria-controls={panelDocks ? CHANNEL_PANEL_ID : undefined}
						onClick={showDetails}
					>
						{cloneElement(PanelIcon)}
					</button>
				</Tooltip>

				<Popover
					open={menuOpen}
					placement="bottom-end"
					class="chan-menu-pop"
					trigger={(api) => (
						<button
							type="button"
							ref={api.ref as RefObject<HTMLButtonElement>}
							class="chan-action"
							data-on={api.expanded ? "true" : undefined}
							aria-haspopup="menu"
							aria-label="More actions"
							aria-expanded={api.expanded}
							aria-controls={api.panelId}
							onClick={api.toggle}
						>
							{cloneElement(KebabIcon)}
						</button>
					)}
				>
					<div class="chan-menu" role="menu" aria-label="Channel actions">
						{
							/*
							 * Star and Pop-out live here only below `--bp-md`, where their dedicated buttons drop
							 * out of the trailing tray. Both copies are always in the DOM and the visible one is
							 * chosen by `@media` alone — no JS breakpoint, so there is no hydration mismatch and
							 * neither action is ever present twice (Part D.3).
							 */
						}
						<button
							type="button"
							role="menuitemcheckbox"
							aria-checked={isStarred.value}
							class="ui-menu-item chan-menu__item chan-menu__item--mobile"
							onClick={() => {
								toggleStar();
								menuOpen.value = false;
							}}
						>
							<span class="ui-menu-item__icon chan-menu__icon" aria-hidden="true">
								{cloneElement(StarIcon)}
							</span>
							<span class="chan-menu__label">
								{isStarred.value ? "Unstar channel" : "Star channel"}
							</span>
						</button>
						<button
							type="button"
							role="menuitem"
							class="ui-menu-item chan-menu__item chan-menu__item--mobile"
							onClick={() => {
								popOut();
								menuOpen.value = false;
							}}
						>
							<span class="ui-menu-item__icon chan-menu__icon" aria-hidden="true">
								<Icon name="external-link" />
							</span>
							<span class="chan-menu__label">Pop out chat</span>
						</button>
						<button
							type="button"
							role="menuitemcheckbox"
							aria-checked={isMuted.value}
							class="ui-menu-item chan-menu__item"
							onClick={() => {
								toggleMute();
								menuOpen.value = false;
							}}
						>
							<span class="ui-menu-item__icon chan-menu__icon" aria-hidden="true">
								{cloneElement(isMuted.value ? BellIcon : BellOffIcon)}
							</span>
							<span class="chan-menu__label">
								{isMuted.value ? "Unmute notifications" : "Mute notifications"}
							</span>
						</button>
						<button
							type="button"
							role="menuitemcheckbox"
							aria-checked={isPinned.value}
							class="ui-menu-item chan-menu__item"
							onClick={() => {
								togglePin();
								menuOpen.value = false;
							}}
						>
							<span class="ui-menu-item__icon chan-menu__icon" aria-hidden="true">
								{cloneElement(PinIcon)}
							</span>
							<span class="chan-menu__label">
								{isPinned.value ? "Unpin channel" : "Pin channel"}
							</span>
						</button>
						<button
							type="button"
							role="menuitem"
							class="ui-menu-item chan-menu__item"
							onClick={() => {
								menuOpen.value = false;
								// "Channel info" only ever OPENS — on a docked view it never shuts the panel.
								if (!panelDocks) detailsOpen.value = true;
								else if (!contextPanelDocked.value) toggleContextPanel();
							}}
						>
							<span class="ui-menu-item__icon chan-menu__icon" aria-hidden="true">
								{cloneElement(InfoIcon)}
							</span>
							<span class="chan-menu__label">Channel info</span>
						</button>
						<button
							type="button"
							role="menuitem"
							class="ui-menu-item chan-menu__item"
							onClick={() => {
								copyLink();
								menuOpen.value = false;
							}}
						>
							<span class="ui-menu-item__icon chan-menu__icon" aria-hidden="true">
								{cloneElement(LinkIcon)}
							</span>
							<span class="chan-menu__label">{copied.value ? "Link copied" : "Copy link"}</span>
						</button>
						{canOpenStage.value && (
							<button
								type="button"
								role="menuitem"
								class="ui-menu-item chan-menu__item"
								onClick={() => {
									menuOpen.value = false;
									openStageOpen.value = true;
								}}
							>
								<span class="ui-menu-item__icon chan-menu__icon" aria-hidden="true">
									{cloneElement(CalendarIcon)}
								</span>
								<span class="chan-menu__label">Open this stage now</span>
							</button>
						)}
						{canTakeOut && (
							<button
								type="button"
								role="menuitem"
								class="ui-menu-item chan-menu__item"
								onClick={() => {
									menuOpen.value = false;
									takeOutOpen.value = true;
								}}
							>
								<span class="ui-menu-item__icon chan-menu__icon" aria-hidden="true">
									{cloneElement(DmIcon)}
								</span>
								<span class="chan-menu__label">Take out of this project</span>
							</button>
						)}
					</div>
				</Popover>
			</div>

			<Drawer
				visible={detailsOpen}
				position="right"
				size="21rem"
				header={detailsLabel}
				class="chan-detail-drawer"
			>
				<ChannelDetailBody title={meta.title} isStage={isStage} info={detailInfo} />
			</Drawer>

			{canOpenStage.value && (
				<ConfirmDialog
					visible={openStageOpen}
					header="Open this stage now"
					message={`${meta.title} starts now instead of when ${
						opening.value.waitingFor ?? "the stage before it"
					} completes. Its team is told and can start work, and if it funds itself on opening, its waiting tickets are held from your wallet now.`}
					acceptLabel="Open now"
					rejectLabel="Keep waiting"
					onAccept={() => void openStageNow()}
				/>
			)}

			{canTakeOut && (
				<ConfirmDialog
					visible={takeOutOpen}
					header="Take out of this project"
					message={`Your conversation with ${meta.title} will no longer show in ${meta.sub}, for either of you. It stays in Messages with all its history, and either of you can bring it back with Message on the project's Members.`}
					acceptLabel="Take it out"
					rejectLabel="Keep it here"
					onAccept={() => void takeOut()}
				/>
			)}
		</header>
	);
}
