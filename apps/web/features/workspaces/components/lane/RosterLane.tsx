import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { CanvasContextMenu, LaneEmpty, LaneRow, MiddleLane } from "@projective/ui/navigation";
import { Icon, type IconName } from "@projective/ui/icons";
import { LaneSearchField } from "@features/shortcuts/components/LaneSearchField.tsx";
import { openSettings } from "@features/settings/core/settings-bridge.ts";
import { laneCollapse } from "@web/features/shell/core/lane-collapse.tsx";
import { laneToggleRows } from "@web/utils/canvas-menu-rows.ts";
import { LaneRowMenu } from "@web/components/LaneRowMenu.tsx";
import {
	type IncomingInvite,
	kindCopy,
	workspaceHref,
	type WorkspaceKind,
	type WorkspaceRoster,
	type WorkspaceSummary,
} from "@projective/types/workspace";
import { isWithinPath, type RosterTab } from "../../core/workspace-model.ts";
import {
	laneEntityFacts,
	laneInviteFacts,
	type LanePartition,
	lanePartition,
	laneRosterList,
	laneZones,
	type RosterList,
} from "../../core/lane-model.ts";
import { rosterMenu, workspaceMenu } from "../../core/workspace-menu.ts";
import {
	liveRoster,
	openCreate,
	rosterAsk,
	rosterFirstRun,
	rosterTabOr,
	selectRosterTab,
} from "../../core/workspace-state.ts";
import { isFirstRun } from "../../core/roster-model.ts";
import { cloneGlyph, InvitationsGlyph, SearchGlyph } from "../../core/workspace-glyphs.tsx";
import { EntityMark } from "../EntityMark.tsx";
import { isActingEntity, resolveActingId } from "../ContextSwitchControl.tsx";

/** What each tab shows where its words are folded away. */
function tabIcon(kind: WorkspaceKind, tab: LanePartition): IconName {
	switch (tab) {
		case "all":
			return kind === "business" ? "building" : "members";
		case "owned":
			return "user";
		case "member":
			return "members";
		case "invitations":
			return "mail";
	}
}

/** Where the lane's settings open: the reader's own list of this kind. */
const SETTINGS_ANCHOR: Record<WorkspaceKind, string> = { team: "teams", business: "businesses" };

/** Props for {@link RosterLane}. */
export interface RosterLaneProps {
	kind: WorkspaceKind;
	/** Absent when the read failed; the canvas says so, and the lane keeps its controls. */
	roster?: WorkspaceRoster;
	/** The partition the address asks for, so the server's markup and the first hydrated frame agree. */
	tab: RosterTab;
	path: string;
}

/**
 * RosterLane — the `/teams` and `/businesses` index lane: the viewer's entities, or the invitations
 * addressed to them, on the shared `MiddleLane`. What it holds is `laneZones`.
 *
 * The partition is ONE value with the canvas's filter (`rosterTab`), read through {@link lanePartition}.
 * The search is the lane's own and filters its rows in place. The closed lane shows no search, so it
 * lists every row of the tab whatever the field holds: rows hidden by a filter the reader cannot see
 * would look like rows that are gone.
 */
export function RosterLane({ kind, roster: initial, tab, path }: RosterLaneProps): JSX.Element {
	const copy = kindCopy(kind);
	const roster = liveRoster.value ?? initial;
	const items = roster?.items ?? [];
	const invitations = roster?.invitations ?? [];
	const actingId = roster ? resolveActingId(roster) : null;
	const current = lanePartition(kind, rosterTabOr(tab));
	const search = useSignal("");
	const searching = search.value.trim().length > 0;

	// The canvas publishes its reading once it has one; until then the same rule runs over this lane's
	// own roster. One that failed to load is never a first run.
	const firstRun = rosterFirstRun.value ?? (roster !== undefined && isFirstRun({
		loaded: true,
		entityCount: items.length,
		invitationCount: invitations.length,
	}));
	const { header, footer } = laneZones({
		view: "roster",
		kind,
		invitationCount: invitations.length,
		canCreate: roster?.canCreate ?? true,
		createBlockedReason: roster?.createBlockedReason,
		firstRun,
	});
	const waiting = footer.invitations.waiting;
	const onInvitations = current === "invitations";

	const rows = (list: RosterList): JSX.Element[] =>
		list.mode === "invitations"
			? list.rows.map((invite) => <InviteRow key={invite.id} invite={invite} />)
			: list.rows.map((entity) => (
				<EntityRow
					key={entity.id}
					entity={entity}
					acting={isActingEntity(entity.id, actingId)}
					active={isWithinPath(path, workspaceHref(kind, entity.handle))}
				/>
			));
	const found = rows(laneRosterList(items, invitations, current, search.value));

	return (
		<div class="wsp-lane" data-kind={kind}>
			<MiddleLane<LanePartition>
				label={copy.Plural}
				tabs={{
					label: header.tabs.label,
					activeKey: current,
					onSelect: selectRosterTab,
					panelId: `wsp-roster-${kind}`,
					items: header.tabs.options.map(({ value, label }) => ({
						key: value,
						label,
						icon: <Icon name={tabIcon(kind, value)} />,
						dot: value === "invitations" && waiting > 0,
						hint: value === "invitations" && waiting > 0 ? `${waiting} waiting` : undefined,
					})),
				}}
				search={
					<LaneSearchField
						value={search.value}
						placeholder={header.search.placeholder}
						label={header.search.label}
						icon={cloneGlyph(SearchGlyph)}
						onInput={(value) => (search.value = value)}
					/>
				}
				rail={searching ? rows(laneRosterList(items, invitations, current)) : undefined}
				footnote={footer.note && <p class="wsp-lane__footnote">{footer.note}</p>}
				primary={footer.create ? { ...footer.create, onClick: () => openCreate(kind) } : undefined}
				secondary={{
					label: footer.invitations.label,
					icon: cloneGlyph(InvitationsGlyph),
					count: waiting,
					pressed: onInvitations,
					onClick: () => selectRosterTab(onInvitations ? "all" : "invitations"),
				}}
				settings={{
					label: "Workspace settings",
					onClick: () => openSettings("workspaces", SETTINGS_ANCHOR[kind]),
				}}
				collapse={laneCollapse()}
			>
				{found.length > 0
					? found
					: <RosterLaneEmpty kind={kind} partition={current} searching={searching} />}
			</MiddleLane>
			<CanvasContextMenu
				surface="lane"
				aria-label={`${copy.Plural} lane actions`}
				model={() =>
					rosterMenu({
						kind,
						createBlocked: roster?.canCreate === false
							? roster.createBlockedReason ?? `You can't create another ${copy.noun} yet.`
							: null,
						create: () => openCreate(kind),
						tab: current,
						onTab: selectRosterTab,
						tabs: header.tabs.options,
						lane: laneToggleRows(),
					})}
			/>
		</div>
	);
}

// #region Rows
/**
 * One entity: its mark, its name and its facts. Acting is a tint, a leading rule and the word itself,
 * decided ONLY by {@link isActingEntity}. Its menu is the card's (`core/workspace-menu.ts`), run by the
 * canvas ({@link rosterAsk}).
 */
function EntityRow(
	{ entity, acting, active }: { entity: WorkspaceSummary; acting: boolean; active: boolean },
): JSX.Element {
	return (
		<LaneRowMenu
			label={entity.name}
			model={() =>
				workspaceMenu(entity, {
					run: (action, summary) => (rosterAsk.value = { action, summary }),
					copied: (copied, summary) => (rosterAsk.value = { copied, summary }),
				})}
		>
			<LaneRow
				class={acting ? "wsp-lane__acting" : undefined}
				label={entity.name}
				subtitle={laneEntityFacts(entity, acting)}
				leading={
					<EntityMark
						name={entity.name}
						handle={entity.handle}
						kind={entity.kind}
						image={entity.avatar}
						size="sm"
					/>
				}
				compactLeading
				dot={entity.hasUpdate}
				hint={entity.hasUpdate ? "Unseen activity" : undefined}
				href={workspaceHref(entity.kind, entity.handle)}
				current={active}
			/>
		</LaneRowMenu>
	);
}

/**
 * One incoming invitation. It links to the entity's public profile, not to an accept: answering happens
 * in the canvas's invitation strip, and a second place to answer would split one decision in two.
 */
function InviteRow({ invite }: { invite: IncomingInvite }): JSX.Element {
	return (
		<LaneRow
			label={invite.workspaceName}
			subtitle={laneInviteFacts(invite)}
			leading={
				<EntityMark
					name={invite.workspaceName}
					handle={invite.workspaceHandle}
					kind={invite.kind}
					image={invite.workspaceAvatar}
					size="sm"
				/>
			}
			compactLeading
			href={`/@${invite.workspaceHandle}`}
		/>
	);
}

/** Nothing to list: a search that found nothing, no invitation, or no entity in the tab. */
function RosterLaneEmpty(
	{ kind, partition, searching }: {
		kind: WorkspaceKind;
		partition: LanePartition;
		searching: boolean;
	},
): JSX.Element {
	const copy = kindCopy(kind);
	if (searching) {
		return (
			<LaneEmpty
				icon={<Icon name="search" />}
				title="No matches"
				note="Try a different name or handle."
			/>
		);
	}
	if (partition === "invitations") {
		return (
			<LaneEmpty
				icon={<Icon name="mail" />}
				title="No invitations"
				note={`Invitations to join a ${copy.noun} appear here.`}
			/>
		);
	}
	return (
		<LaneEmpty
			icon={<Icon name={tabIcon(kind, partition)} />}
			title="Nothing here yet"
			note={partition === "owned"
				? `${copy.Plural} you create appear here.`
				: partition === "member"
				? `${copy.Plural} you join appear here.`
				: `${copy.Plural} you create or join appear here.`}
		/>
	);
}
// #endregion
