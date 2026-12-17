import type { JSX, RefObject } from "preact";
import { type Signal, useSignal } from "@preact/signals";
import type { IconName } from "@projective/ui/icons";
import {
	ActionMenu,
	type ActionMenuProps,
	composeMenu,
	linkActionItems,
	linkOpenItem,
	type MenuItem,
} from "@projective/ui/navigation";
import { MessagingIcon } from "./messaging-glyphs.tsx";
import { BlockDialog, type BlockTarget } from "@features/blocks/components/BlockDialog.tsx";
import { blockedNow, ensureBlockList } from "@features/blocks/core/blocks-store.ts";
import type { ConversationSummary, InboxFolder } from "../types/messaging-types.ts";

/**
 * ConversationMenu — the overflow (`…`) trigger and the conversation-state menu it opens, shared by the
 * lane row ({@link ConversationRow}) and the phone inbox row ({@link InboxRow}) so both offer the same
 * actions in the same order: the split Open row (it unfolds Open · Open in new tab · Open in new
 * window) · Copy link (both when the row has an href) · Favourite · Mute · the folder moves the row's
 * folder allows · Block or Unblock the other person of a 1-1 conversation (Decision #749) · Delete.
 * Right-clicking the row's `surface` opens the same rows at the pointer.
 */

// #region Props
export interface ConversationMenuProps {
	conversation: ConversationSummary;
	/** The row owns the open state so it can reflect it on its own surface. */
	open: Signal<boolean>;
	/** The trigger's class — each row positions its trigger in its own layout. */
	triggerClass: string;
	/** The conversation's canonical href; omitted, the menu offers no link rows. */
	href?: string;
	/** The row element; right-click, the ContextMenu key and Shift+F10 on it open this menu. */
	surface?: ActionMenuProps["surface"];
	onToggleStar: (id: string) => void;
	onMove: (id: string, folder: InboxFolder) => void;
	onDelete: (id: string) => void;
	/** Omitted where the row does not offer muting. */
	onToggleMute?: (id: string) => void;
	/** Told whether Copy link reached the clipboard. */
	onCopied?: (ok: boolean) => void;
}
// #endregion

interface FolderMove {
	to: InboxFolder;
	label: string;
	icon: IconName;
}

const SHELL_AVOID = [".ui-app-shell__sidebar"] as const;

/** The folder moves a conversation in `folder` offers, in menu order. */
export function folderMoves(folder: InboxFolder): FolderMove[] {
	if (folder === "archived") return [{ to: "primary", label: "Unarchive", icon: "inbox" }];
	const archive: FolderMove = { to: "archived", label: "Archive", icon: "archive-box" };
	return folder === "requests"
		? [{ to: "primary", label: "Move to Primary", icon: "inbox" }, archive]
		: [archive];
}

/**
 * The other person of a 1-1 conversation (a DM or a service inquiry), when the row names their handle:
 * the one a Block row acts on (Decision #749). `null` for a group, a channel, or a row with no handle.
 */
export function blockCounterpart(c: ConversationSummary): BlockTarget | null {
	if (c.kind !== "dm" && c.kind !== "service_inquiry") return null;
	if (c.participants.length !== 1) return null;
	const other = c.participants[0];
	return other.handle ? { handle: other.handle, name: other.name } : null;
}

function stateRows(
	props: ConversationMenuProps,
	onBlock: (who: BlockTarget, blocked: boolean) => void,
): MenuItem[] {
	const { conversation: c, onToggleMute } = props;
	const rows: MenuItem[] = [{
		key: "star",
		label: c.starred ? "Remove favourite" : "Favourite",
		icon: "star",
		command: () => props.onToggleStar(c.id),
	}];
	if (onToggleMute) {
		rows.push({
			key: "mute",
			label: c.muted ? "Unmute" : "Mute notifications",
			icon: c.muted ? "bell" : "bell-off",
			command: () => onToggleMute(c.id),
		});
	}
	for (const move of folderMoves(c.folder)) {
		rows.push({
			key: `move-${move.to}`,
			label: move.label,
			icon: move.icon,
			command: () => props.onMove(c.id, move.to),
		});
	}
	// Block or Unblock, once the viewer's own blocks are known (the trigger loads them on approach).
	const who = blockCounterpart(c);
	const blocked = who ? blockedNow(who.handle) : undefined;
	if (who && blocked !== undefined) {
		rows.push({
			key: "block",
			label: blocked ? `Unblock ${who.name}` : `Block ${who.name}`,
			icon: "user-minus",
			danger: !blocked,
			command: () => onBlock(who, blocked),
		});
	}
	rows.push({
		key: "delete",
		label: "Delete conversation",
		icon: "trash",
		danger: true,
		command: () => props.onDelete(c.id),
	});
	return rows;
}

export function ConversationMenu(props: ConversationMenuProps): JSX.Element {
	const { conversation: c, href } = props;
	const blockOpen = useSignal(false);
	/** The person and action the open dialog asks about, fixed at the press. */
	const blockAsk = useSignal<{ who: BlockTarget; action: "block" | "unblock" } | null>(null);
	const counterpart = blockCounterpart(c);
	/** Load the viewer's blocks as the menu is approached, so its Block row is there when it opens. */
	const warm = () => {
		if (counterpart) void ensureBlockList();
	};
	const model = composeMenu(
		href
			? [
				linkOpenItem({ href, label: "Open", copy: false }),
				...linkActionItems({
					href,
					title: c.title,
					include: ["copy-link"],
					onCopied: props.onCopied,
				}),
			]
			: [],
		stateRows(props, (who, blocked) => {
			blockAsk.value = { who, action: blocked ? "unblock" : "block" };
			blockOpen.value = true;
		}),
	);

	return (
		<>
			<ActionMenu
				model={model}
				open={props.open}
				onOpenChange={(open) => {
					if (open) warm();
				}}
				surface={props.surface}
				placement="bottom-end"
				avoid={SHELL_AVOID}
				aria-label={`Actions for ${c.title}`}
				trigger={(api) => (
					<button
						type="button"
						ref={api.ref as RefObject<HTMLButtonElement | null>}
						class={props.triggerClass}
						data-open={api.expanded ? "true" : undefined}
						aria-haspopup="menu"
						aria-label={`Actions for ${c.title}`}
						aria-expanded={api.expanded}
						aria-controls={api.panelId}
						onClick={api.toggle}
						onPointerEnter={warm}
						onFocus={warm}
					>
						<MessagingIcon name="meatball" />
					</button>
				)}
			/>
			{blockAsk.value && (
				<BlockDialog open={blockOpen} target={blockAsk.value.who} action={blockAsk.value.action} />
			)}
		</>
	);
}
