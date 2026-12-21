import type { MenuItem } from "@ui/types/mod.ts";
import { composeMenu, copyLinkRow, linkOpenItem } from "@ui/navigation/core/link-actions.ts";
import { menuActions } from "@ui/navigation/core/menu-actions.ts";
import { canvasActions, canvasMenu } from "@ui/navigation/core/canvas-actions.ts";
import type { ConversationSummary, InboxFolder } from "../types/messaging-types.ts";

/**
 * conversation-menu — the ONE menu a conversation has, in the inbox and in the lane beside an open
 * thread, by its `…` and by right-click; and the menu of the empty space around either list
 * ({@link inboxAreaMenu}). A verb a surface leaves out is a row that is not drawn.
 *
 * There is no Mark as unread: the read mark is a watermark the server only moves forward (CAS M10).
 *
 * Pure: no DOM, no signals.
 */

// #region One conversation
/** The person a 1-1 conversation is with. */
export interface MenuCounterpart {
	handle: string;
	name: string;
}

/** What a conversation's menu does. */
export interface ConversationMenuActions {
	/** The conversation's own address; omitted, there are no link rows. */
	href?: string;
	copied?: (ok: boolean) => void;
	/** Offered on an unread row only. */
	markRead?: () => void;
	toggleStar: () => void;
	toggleMute?: () => void;
	move: (to: InboxFolder) => void;
	/** Block or unblock the other person, once the viewer's own blocks are known. */
	block?: { who: MenuCounterpart; blocked: boolean; onSelect: () => void };
	remove: () => void;
}

interface FolderMove {
	to: InboxFolder;
	label: string;
	icon: string;
}

/** The folder moves a conversation in `folder` offers, in menu order. */
export function folderMoves(folder: InboxFolder): FolderMove[] {
	if (folder === "archived") return [{ to: "primary", label: "Unarchive", icon: "inbox" }];
	const archive: FolderMove = { to: "archived", label: "Archive", icon: "archive-box" };
	return folder === "requests"
		? [{ to: "primary", label: "Move to Primary", icon: "inbox" }, archive]
		: [archive];
}

/**
 * The split Open (Open · Open in new tab · Open in new window) | Mark as read · Favourite · Mute |
 * the folder moves · Copy link | Block · Delete conversation.
 */
export function conversationMenu(
	c: ConversationSummary,
	act: ConversationMenuActions,
): MenuItem[] {
	const { href, markRead, toggleMute, block } = act;
	return composeMenu(
		href ? [linkOpenItem({ href, label: "Open", copy: false })] : [],
		[
			...(markRead && c.unread
				? [{ key: "read", label: "Mark as read", icon: "check", command: markRead }]
				: []),
			{
				key: "star",
				label: c.starred ? "Remove favourite" : "Favourite",
				icon: "star",
				command: act.toggleStar,
			},
			...(toggleMute
				? [{
					key: "mute",
					label: c.muted ? "Unmute" : "Mute notifications",
					icon: c.muted ? "bell" : "bell-off",
					command: toggleMute,
				}]
				: []),
		],
		[
			...folderMoves(c.folder).map((move): MenuItem => ({
				key: `move-${move.to}`,
				label: move.label,
				icon: move.icon,
				command: () => act.move(move.to),
			})),
			...(href ? [copyLinkRow({ href, onCopied: act.copied })] : []),
		],
		[
			...(block
				? [{
					key: "block",
					label: `${block.blocked ? "Unblock" : "Block"} ${block.who.name}`,
					icon: "user-minus",
					danger: !block.blocked,
					command: block.onSelect,
				}]
				: []),
			menuActions.delete({ label: "Delete conversation", onSelect: act.remove }),
		],
	);
}
// #endregion

// #region The empty space
/** The one-press narrowings the empty-area menu offers. */
export type InboxShow = "all" | "unread" | "archived";

const SHOWS: readonly { value: InboxShow; label: string }[] = [
	{ value: "all", label: "All" },
	{ value: "unread", label: "Unread" },
	{ value: "archived", label: "Archived" },
];

/**
 * What the list shows now, in the menu's own three words. Requests is a place of its own, reached by
 * its own row, so while it is on screen none of the three is ticked.
 */
export function inboxShowOf(folder: InboxFolder, unreadOnly: boolean): InboxShow | null {
	if (folder === "requests") return null;
	if (folder === "archived") return "archived";
	return unreadOnly ? "unread" : "all";
}

/** Where a pick in that menu takes the list. */
export function inboxOf(show: InboxShow): { folder: InboxFolder; unreadOnly: boolean } {
	return { folder: show === "archived" ? "archived" : "primary", unreadOnly: show === "unread" };
}

/** What an inbox's empty-area menu reads and does. */
export interface InboxAreaInput {
	compose: () => void;
	folder: InboxFolder;
	unreadOnly: boolean;
	onFolder: (folder: InboxFolder, unreadOnly: boolean) => void;
	/** The middle lane's own row, empty where there is no lane. */
	lane: readonly MenuItem[];
}

/** New message · Message requests | Filter: All · Unread · Archived | the lane's toggle. */
export function inboxAreaMenu(input: InboxAreaInput): MenuItem[] {
	const show = inboxShowOf(input.folder, input.unreadOnly);
	return canvasMenu({
		create: [
			{ key: "new", label: "New message", icon: "edit", command: input.compose },
			...(input.folder === "requests" ? [] : [{
				key: "requests",
				label: "Message requests",
				icon: "inbox",
				command: () => input.onFolder("requests", false),
			}]),
		],
		filter: canvasActions.choice<InboxShow | "requests">({
			label: "Filter",
			icon: "filter",
			options: SHOWS,
			value: show ?? "requests",
			onSelect: (next) => {
				if (next === "requests") return;
				const to = inboxOf(next);
				input.onFolder(to.folder, to.unreadOnly);
			},
		}),
		view: input.lane,
	});
}
// #endregion
