import type { MenuItem } from "@ui/types/mod.ts";
import { composeMenu, copyLinkRow, linkOpenItem } from "@ui/navigation/core/link-actions.ts";
import { menuActions } from "@ui/navigation/core/menu-actions.ts";
import { canvasActions, canvasMenu } from "@ui/navigation/core/canvas-actions.ts";
import {
	kindCopy,
	presetCapabilities,
	workspaceHref,
	type WorkspaceKind,
	type WorkspaceSummary,
} from "@projective/types/workspace";
import {
	ROSTER_SORTS,
	type RosterSort,
	type RosterSortDir,
	type RosterTab,
} from "./roster-model.ts";

/**
 * workspace-menu — the one menu a team or business has, on its roster card, its table row and its lane
 * row, and the menu of the roster's empty space.
 *
 * There is no Delete: nothing on this surface is hard-deleted (root CLAUDE.md §5), so an owner archives
 * and everybody else leaves.
 */

// #region Item
/** An action a card, a table row or a lane row dispatches to its island. Links resolve in the row. */
export type WorkspaceCardAction =
	| "act"
	| "exit"
	| "profile"
	| "wallet"
	| "archive"
	| "restore";

/** The query flag a menu opens the members page's leave confirmation with. */
export const LEAVE_PARAM = "leave";

/** What an entity's menu runs. */
export interface WorkspaceMenuActions {
	run: (action: WorkspaceCardAction, summary: WorkspaceSummary) => void;
	/** Told whether Copy link reached the clipboard. */
	copied?: (ok: boolean, summary: WorkspaceSummary) => void;
	/** A context switch is in flight, so a second one cannot start. */
	busy?: boolean;
}

/**
 * Edit details and the members row, by what the viewer's preset role grants. A custom role may hold
 * more or less than its preset; each page behind these links checks the real rights again.
 */
function manageRows(summary: WorkspaceSummary): MenuItem[] {
	const { kind, handle, role, status } = summary;
	if (status === "archived") return [];
	const caps = presetCapabilities(role, kind);
	const members = workspaceHref(kind, handle, "members");
	const rows: MenuItem[] = [];
	if (caps.includes("edit_profile") || caps.includes("manage_settings")) {
		rows.push(menuActions.edit({
			label: "Edit details",
			href: `${workspaceHref(kind, handle, "settings")}?view=general`,
		}));
	}
	if (!caps.includes("invite_members")) {
		rows.push({ key: "members", label: "View members", icon: "members", url: members });
	} else if (kind === "team") {
		rows.push({
			key: "members",
			label: "Invite members",
			icon: "user-plus",
			url: `${members}?invite=1`,
		});
	} else {
		rows.push({ key: "members", label: "Manage members", icon: "members", url: members });
	}
	return rows;
}

function actingRow(summary: WorkspaceSummary, act: WorkspaceMenuActions): MenuItem {
	const busy = act.busy ?? false;
	const busyReason = "A switch is already in progress.";
	if (summary.isActing) {
		return {
			key: "exit",
			label: "Return to acting personally",
			icon: "logout",
			disabled: busy,
			disabledReason: busyReason,
			command: () => act.run("exit", summary),
		};
	}
	const archived = summary.status === "archived";
	return {
		key: "act",
		label: `Act as this ${kindCopy(summary.kind).noun}`,
		icon: "switch",
		hint: "Everything you do is attributed to it",
		disabled: busy || archived,
		disabledReason: archived ? "Restore it before acting as it." : busyReason,
		command: () => act.run("act", summary),
	};
}

/** The owner's archive or restore, or a member's way out. */
function endRows(summary: WorkspaceSummary, act: WorkspaceMenuActions): MenuItem[] {
	const { kind, handle } = summary;
	if (!summary.isOwner) {
		return [{
			key: "leave",
			label: `Leave ${kindCopy(kind).noun}`,
			icon: "logout",
			danger: true,
			url: `${workspaceHref(kind, handle, "members")}?${LEAVE_PARAM}=1`,
		}];
	}
	return summary.status === "archived"
		? [{
			key: "restore",
			label: "Restore",
			icon: "history",
			command: () => act.run("restore", summary),
		}]
		: [{
			...menuActions.archive({ onSelect: () => act.run("archive", summary) }),
			hint: "Hidden from your roster; restorable",
		}];
}

/** An entity's rows: open, manage and copy, act as it and see it, then the way out. */
export function workspaceMenu(summary: WorkspaceSummary, act: WorkspaceMenuActions): MenuItem[] {
	const copy = kindCopy(summary.kind);
	const href = workspaceHref(summary.kind, summary.handle);
	return composeMenu(
		[linkOpenItem({ href, label: "Open", copy: false })],
		[
			...manageRows(summary),
			copyLinkRow({ href, onCopied: (ok) => act.copied?.(ok, summary) }),
		],
		[
			actingRow(summary, act),
			{
				key: "profile",
				label: "Public profile",
				icon: "user",
				command: () => act.run("profile", summary),
			},
			{
				key: "wallet",
				label: `Open the ${copy.moneyNoun}`,
				icon: "wallet",
				command: () => act.run("wallet", summary),
			},
		],
		endRows(summary, act),
	);
}
// #endregion

// #region Empty area
/** What the roster's empty-area menu reads and runs. */
export interface RosterMenuInput {
	kind: WorkspaceKind;
	/** Why the reader cannot make another one, or `null` when they can. */
	createBlocked: string | null;
	create: () => void;
	/** The partition, and picking another. */
	tab: RosterTab;
	onTab: (tab: RosterTab) => void;
	/** The partitions this root filters by; absent when the roster has nothing to filter. */
	tabs?: readonly { value: RosterTab; label: string }[];
	/** Absent when the roster has nothing to sort. */
	sort?: {
		by: RosterSort;
		dir: RosterSortDir;
		onSort: (by: RosterSort) => void;
		onDirection: (dir: RosterSortDir) => void;
	};
	/** The middle lane's own row, when the page has a lane. */
	lane: MenuItem[];
}

/** The rows a right-click on the roster's empty space opens. */
export function rosterMenu(input: RosterMenuInput): MenuItem[] {
	const { kind, tab, tabs, onTab, sort } = input;
	return canvasMenu({
		create: [
			{
				key: "new",
				label: `New ${kindCopy(kind).noun}`,
				icon: "plus",
				disabled: input.createBlocked !== null,
				disabledReason: input.createBlocked ?? undefined,
				command: input.create,
			},
			{
				key: "invitations",
				label: "View invitations",
				icon: "mail",
				command: () => onTab("invitations"),
			},
		],
		sort: sort && canvasActions.sortBy({
			options: ROSTER_SORTS,
			value: sort.by,
			onSort: sort.onSort,
			direction: sort.dir,
			onDirection: sort.onDirection,
		}),
		filter: tabs && canvasActions.choice({
			label: "Filter",
			icon: "filter",
			options: tabs,
			value: tab,
			onSelect: onTab,
		}),
		view: input.lane,
	});
}
// #endregion
