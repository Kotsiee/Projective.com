import type { ComponentChildren, JSX, TargetedMouseEvent } from "preact";
import { Avatar } from "@projective/ui/display";
import { Icon } from "@projective/ui/icons";
import { Tooltip } from "@projective/ui/feedback";
import { LaneSection, LaneSections } from "@projective/ui/navigation";
import { BusinessIcon, DmIcon, HashIcon, TeamsIcon } from "./detail-glyphs.tsx";
import { ChatIcon } from "./channel-glyphs.tsx";
import { PlusIcon } from "./glyphs.tsx";
import { StageStatusIcon } from "./StageStatusIcon.tsx";
import type { ChannelFilterKey } from "./ChannelQuickFilters.tsx";
import { channelHref } from "../core/chat-context.ts";
import type { SidebarStageRow } from "../core/sidebar-overlay.ts";
import type { ProjectViewStatus } from "../core/nav-activity-model.ts";
import { conditionalChannelGroups, dmChannelLabel } from "@projective/types/projects";
import type { DmChannel, ProjectChannel, ProjectDetail } from "../types/projects-types.ts";
import { UserAvatar } from "@web/components/UserAvatar.tsx";
import { isChannelStarred } from "../core/channel-stars.ts";

/**
 * ChannelTree — the staged engagement's contextual body in the Project Details lane: its Discussion
 * and — only when the viewer has something in them — Teams, Business and Private Messages. Each group
 * collapses/expands independently. Every channel row is a real anchor into the project at
 * `/projects/{slug}/{channelId}` (see {@link channelHref}), so the conversation opens in-context; the
 * channel's unified `chatId` remains the shared thread identity the destination page loads
 * (PRODUCT_SPEC §Unified Messaging).
 *
 * Group specifics:
 *   - **Discussion** (expanded by default): **General** first — the project-wide room at
 *     `/projects/{slug}/discussion`, the address the top tier's Discussion link opens on every other
 *     archetype, carrying that link's activity mark — then every stage's `#` channel. The
 *     client/creator gets an inline "＋" on the header to open Create New Stage (gated on
 *     `viewerIsClient`, re-derived server-side); each stage shows a tiny icon-only
 *     {@link StageStatusIcon} for its actionable state (new ticket / revision / stage-join request).
 *     The top tier draws no Discussion link beside it, so the room is never two destinations at once.
 *   - **Teams**: rendered only for a member of a team the engagement hired
 *     ({@link conditionalChannelGroups}). A team can hold several stages and the viewer can be on
 *     several teams; a team whose room nobody has opened yet still shows who it is and what it holds.
 *   - **Business**: rendered only on the client side of a business-client engagement — the business's
 *     private room on each stage (PROJECTS CH2), each row named by its stage.
 *   - **Private Messages**: rendered only when the viewer has a thread with a project member that
 *     carries messages sent inside this project.
 *
 * The two conditional groups are decided by the SSR-resolved projection, so there is no loading window
 * in which either can flash in and then disappear.
 */

// #region Accordion group shell
/**
 * Shared accordion-group props. Exported alongside {@link AccordionGroup} so the session sidebars
 * (the group-session channel tree) reuse the same collapsible group shell rather than re-deriving it.
 */
export interface GroupProps {
	id: string;
	icon: JSX.Element;
	label: string;
	open: boolean;
	onToggle: () => void;
	/** Optional inline control rendered in the header (e.g. the Stages "＋" for the client). */
	action?: ComponentChildren;
	/** Live-state dot on the header when something inside is unread. */
	hasUnread?: boolean;
	children: ComponentChildren;
}

/**
 * AccordionGroup — a domain adapter over the shared `@projective/ui/navigation` {@link LaneSection}.
 * The disclosure chevron, uppercase group label, unread dot, and the `grid-template-rows: 0fr → 1fr`
 * reveal (with `inert` while closed) are all owned by the package, so a project channel group and a
 * `/messages` conversation group are ONE collapsible section rather than two lookalikes.
 */
export function AccordionGroup(
	{ id, icon, label, open, onToggle, action, hasUnread, children }: GroupProps,
): JSX.Element {
	return (
		<LaneSection
			id={`chan-${id}`}
			icon={icon}
			label={label}
			open={open}
			onToggle={onToggle}
			action={action}
			hasUnread={hasUnread}
		>
			{children}
		</LaneSection>
	);
}
// #endregion

// #region Channel rows
/** A generic channel row (General / Team channels) — a hash-marked link into the project channel. */
export function ChannelRow(
	{ channel, slug, activeChannelId }: {
		channel: ProjectChannel;
		slug: string;
		activeChannelId?: string | null;
	},
): JSX.Element {
	const active = activeChannelId === channel.id;
	return (
		<a
			class="proj-chan"
			href={channelHref(slug, channel.id)}
			data-active={active ? "true" : undefined}
			aria-current={active ? "page" : undefined}
		>
			<span class="proj-chan__glyph" aria-hidden="true">{HashIcon}</span>
			<span class="proj-chan__name">{channel.name}</span>
			{channel.sublabel && <span class="proj-chan__sub">{channel.sublabel}</span>}
			{channel.unread && <span class="proj-chan__dot" role="status" aria-label="unread" />}
		</a>
	);
}

/**
 * What the pending mark says — the sole place the words appear, per §B.6: an in-row state is a glyph,
 * and its explanation lives in the tooltip and the accessible name.
 *
 * Two reasons, two sentences, because they are different facts and only one of them asks the reader
 * to do anything. An `unsaved` stage is lost if they navigate away; an `unlinked` one is stored and
 * merely has no room yet, and telling its owner it is unsaved would be a false claim about work they
 * have already done — the state every stage of a saved project is in until somebody opens it.
 */
const PENDING_STAGE_LABEL: Record<"unsaved" | "unlinked", string> = {
	unsaved: "Not saved yet — save to open its channel",
	unlinked: "No channel yet — it opens when this stage's conversation starts",
};

/**
 * A stage row — a hash (`#`) channel mark + the stage name, plus a tiny icon-only status signal (new
 * ticket / revision / stage-join request) when the stage has one. Stage channels read as ordinary
 * `#` channels (matching General/Team rows); their lifecycle state surfaces through the trailing
 * status signal + unread dot rather than a leading colour dot. Links into the stage channel.
 *
 * A row whose stage has NO channel yet — one the owner has just added in the setup form, or a saved
 * stage whose room the server has not provisioned — renders as a non-navigable row carrying the
 * pending mark. It is not an anchor, because an anchor here would be a link into a conversation that
 * does not exist (root CLAUDE.md §3 gate 11), and it is not omitted, because the owner has just
 * created the stage and would watch the sidebar ignore it.
 */
function StageRow(
	{ row, slug, activeChannelId }: {
		row: SidebarStageRow;
		slug: string;
		activeChannelId?: string | null;
	},
): JSX.Element {
	const stage = row.channel;

	if (!stage) {
		const label = PENDING_STAGE_LABEL[row.pending ?? "unlinked"];
		return (
			<div class="proj-chan proj-chan--stage proj-chan--pending" data-status="draft">
				<span class="proj-chan__glyph" aria-hidden="true">{HashIcon}</span>
				<span class="proj-chan__name">{row.name}</span>
				<span class="proj-chan__status">
					<Tooltip content={label} placement="top">
						{/* Focusable so the explanation is reachable by keyboard: the row itself is not. */}
						<span class="proj-chan__pending" role="img" aria-label={label} tabIndex={0}>
							<Icon name="hourglass" size="2xs" />
						</span>
					</Tooltip>
				</span>
			</div>
		);
	}

	// The stage's OWN address, not its room's id. `stage.id` is a `comms.project_channels` uuid on the
	// live path, so a link built from it says nothing about what it opens and dies if the room is ever
	// re-provisioned; the slug is minted with the stage and pinned immutable by the database.
	const active = activeChannelId === stage.slug;
	return (
		<a
			class="proj-chan proj-chan--stage"
			href={channelHref(slug, stage.slug)}
			data-status={stage.display.status}
			data-active={active ? "true" : undefined}
			aria-current={active ? "page" : undefined}
		>
			<span class="proj-chan__glyph" aria-hidden="true">{HashIcon}</span>
			<span class="proj-chan__name">{row.name}</span>
			{stage.activity && (
				<span class="proj-chan__status">
					<StageStatusIcon activity={stage.activity} />
				</span>
			)}
			{stage.channel.unread && <span class="proj-chan__dot" role="status" aria-label="unread" />}
		</a>
	);
}

/** The Discussion group's lead row: the project-wide room, and what the lane knows waits in it. */
export interface GeneralChannel {
	/** `/projects/{slug}/discussion`. */
	href: string;
	/** The Discussion view's activity mark; `null` when nothing waits or the room is open now. */
	status: ProjectViewStatus | null;
	/** `page` on the room itself, `true` on a page beneath it (its Files, Members, … tabs). */
	current: "page" | "true" | null;
}

/** General — the project-wide room as the first `#` channel of the Discussion group. */
function GeneralRow({ general }: { general: GeneralChannel }): JSX.Element {
	const { status, current } = general;
	return (
		<a
			class="proj-chan proj-chan--general"
			href={general.href}
			data-active={current ? "true" : undefined}
			aria-current={current ?? undefined}
			aria-label={status ? `General, ${status.label}` : undefined}
		>
			<span class="proj-chan__glyph" aria-hidden="true">{HashIcon}</span>
			<span class="proj-chan__name">General</span>
			{status
				? status.count !== null
					? <span class="proj-chan__count" aria-hidden="true">{status.count}</span>
					: <span class={`proj-chan__dot proj-chan__dot--${status.tone}`} aria-hidden="true" />
				: null}
		</a>
	);
}

/**
 * A Private Messages row — a thread with project members, a pair DM or a group; opens it inside the
 * project. A group is named by `dmChannelLabel` (its name, else its members' first names) beside its
 * first other member's avatar.
 */
export function DmRow(
	{ dm, slug, activeChannelId }: {
		dm: DmChannel;
		slug: string;
		activeChannelId?: string | null;
	},
): JSX.Element {
	const active = activeChannelId === dm.chatId;
	const label = dmChannelLabel(dm);
	return (
		<a
			class="proj-chan proj-chan--dm"
			href={channelHref(slug, dm.chatId)}
			data-active={active ? "true" : undefined}
			aria-current={active ? "page" : undefined}
		>
			<UserAvatar image={dm.party.avatar} label={dm.party.name} size={22} shape="circle" />
			<span class="proj-chan__name">{label}</span>
			{dm.unread && <span class="proj-chan__dot" role="status" aria-label="unread" />}
		</a>
	);
}
// #endregion

// #region Tree
export interface ChannelTreeProps {
	detail: ProjectDetail;
	/**
	 * The stage rows to draw, in order — the projection's, not `detail.channels.stages`.
	 *
	 * They are passed in rather than read off `detail` because a row may have no channel yet, which is
	 * a state `StageChannel` cannot express: the owner's unsaved edits reach the lane through
	 * {@link projectSidebarProjection}, which is also what supplies the plain list on every route that
	 * has no draft. One prop, one code path — a live tree and a static tree could drift.
	 */
	stages: SidebarStageRow[];
	/** The Discussion group's General row, or `null` when the engagement has no project-wide room. */
	general: GeneralChannel | null;
	/** Which groups are expanded (keyed `discussion|teams|business|dms`). */
	openGroups: Record<string, boolean>;
	onToggleGroup: (key: string) => void;
	/** Whether the viewer authors stages here (`BoardAccess.canAddStage`, Decision #421). */
	canCreateStage: boolean;
	/** Open the Create stage popover on the pressed button. */
	onCreateStage: (event: TargetedMouseEvent<HTMLButtonElement>) => void;
	/** Active quick-filter facets (OR-combined); empty → show everything. */
	filters: ChannelFilterKey[];
	/** The open channel's route segment — highlights its row; re-derived on Partial navigation. */
	activeChannelId?: string | null;
}

const anyUnread = (chans: { unread: boolean }[]) => chans.some((c) => c.unread);

/** Whether a stage row carries unseen chatter. A row with no channel yet carries none. */
const stageUnread = (row: SidebarStageRow) => row.channel?.channel.unread ?? false;

export function ChannelTree(
	{
		detail,
		stages,
		general,
		openGroups,
		onToggleGroup,
		canCreateStage,
		onCreateStage,
		filters,
		activeChannelId,
	}: ChannelTreeProps,
): JSX.Element {
	const { teams, business, dms } = conditionalChannelGroups(detail.channels);
	const slug = detail.slug;

	// #region Quick-filter application (OR-combined; an active row narrows the tree to its matches)
	const filtering = filters.length > 0;
	const has = (k: ChannelFilterKey) => filters.includes(k);
	// `starred` is the viewer's room star (a `project_channel` bookmark, Decision #181). A project DM is
	// starred as a conversation, not as a room, so it never matches it.
	const matchChannel = (c: ProjectChannel) =>
		!filtering || (has("unread") && c.unread) || (has("starred") && isChannelStarred(c));
	// A stage with no channel yet has no unread, no ticket and no revision, so it matches nothing while
	// a filter is on — which is the right answer rather than a special case: the filters ask what is
	// awaiting the viewer, and nothing can be awaiting them in a conversation that does not exist.
	const matchStage = (row: SidebarStageRow) => {
		if (!filtering) return true;
		const s = row.channel;
		if (!s) return false;
		return (has("unread") && s.channel.unread) ||
			(has("starred") && isChannelStarred(s.channel)) ||
			(has("tickets") && s.activity === "new_ticket") ||
			(has("revisions") && s.activity === "revision_requested");
	};
	const matchDm = (d: DmChannel) => !filtering || (has("unread") && d.unread);

	const fStages = stages.filter(matchStage);
	// General carries the Discussion view's mark, so it answers the Unread facet and nothing else.
	const fGeneral = general && (!filtering || (has("unread") && general.status !== null))
		? general
		: null;
	const discussionCount = fStages.length + (fGeneral ? 1 : 0);
	// Unfiltered, a team stays even with no room yet; filtered, it stays only for a matching room.
	const fTeams = filtering
		? teams
			.map((t) => ({ ...t, channels: t.channels.filter(matchChannel) }))
			.filter((t) => t.channels.length > 0)
		: teams;
	const fBusiness = business.filter(matchChannel);
	const fDms = dms.filter(matchDm);

	// A group shows if we're not filtering (so empty groups keep their own note) or it has matches.
	// When filtering, force the group open so its matches are revealed regardless of the saved state.
	const show = (n: number) => !filtering || n > 0;
	const groupOpen = (key: string) => (filtering ? true : !!openGroups[key]);

	if (
		filtering && discussionCount === 0 && fTeams.length === 0 && fBusiness.length === 0 &&
		fDms.length === 0
	) {
		return (
			<LaneSections>
				<p class="proj-chan-empty">No channels match these filters.</p>
			</LaneSections>
		);
	}
	// #endregion

	return (
		<LaneSections>
			{show(discussionCount) && (
				<AccordionGroup
					id="discussion"
					icon={ChatIcon}
					label="Discussion"
					open={groupOpen("discussion")}
					onToggle={() => onToggleGroup("discussion")}
					hasUnread={(general?.status ?? null) !== null || stages.some(stageUnread)}
					action={!filtering && canCreateStage
						? (
							<button
								type="button"
								class="proj-chan-group__plus"
								aria-label="Create new stage"
								onClick={onCreateStage}
							>
								{PlusIcon}
							</button>
						)
						: undefined}
				>
					{fGeneral ? <GeneralRow general={fGeneral} /> : null}
					{fStages.map((row) => (
						<StageRow key={row.id} row={row} slug={slug} activeChannelId={activeChannelId} />
					))}
				</AccordionGroup>
			)}

			{/* 2 — Teams: only for a member of a hired team */}
			{fTeams.length > 0 && (
				<AccordionGroup
					id="teams"
					icon={TeamsIcon}
					label="Teams"
					open={groupOpen("teams")}
					onToggle={() => onToggleGroup("teams")}
					hasUnread={teams.some((t) => anyUnread(t.channels))}
				>
					{fTeams.map((team) => (
						<div key={team.teamId} class="proj-team">
							<div class="proj-team__head">
								<Avatar
									image={team.avatar ?? undefined}
									label={team.teamName}
									size={20}
									shape="circle"
								/>
								<span class="proj-team__name">{team.teamName}</span>
								<span class="proj-team__stages">{team.assignedStages.join(" · ")}</span>
							</div>
							{team.channels.length === 0
								? <p class="proj-chan-empty">No team channel yet.</p>
								: team.channels.map((c) => (
									<ChannelRow
										key={c.id}
										channel={c}
										slug={slug}
										activeChannelId={activeChannelId}
									/>
								))}
						</div>
					))}
				</AccordionGroup>
			)}

			{/* 3 — Business: only on the client side of a business-client engagement */}
			{fBusiness.length > 0 && (
				<AccordionGroup
					id="business"
					icon={BusinessIcon}
					label="Business"
					open={groupOpen("business")}
					onToggle={() => onToggleGroup("business")}
					hasUnread={anyUnread(business)}
				>
					{fBusiness.map((c) => (
						<ChannelRow key={c.id} channel={c} slug={slug} activeChannelId={activeChannelId} />
					))}
				</AccordionGroup>
			)}

			{/* 4 — Private Messages: only once a thread with a member carries project messages */}
			{fDms.length > 0 && (
				<AccordionGroup
					id="dms"
					icon={DmIcon}
					label="Private Messages"
					open={groupOpen("dms")}
					onToggle={() => onToggleGroup("dms")}
					hasUnread={anyUnread(dms)}
				>
					{fDms.map((dm) => (
						<DmRow key={dm.chatId} dm={dm} slug={slug} activeChannelId={activeChannelId} />
					))}
				</AccordionGroup>
			)}
		</LaneSections>
	);
}
// #endregion
