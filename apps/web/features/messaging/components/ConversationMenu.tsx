import type { JSX, RefObject, VNode } from "preact";
import { type Signal, useSignal } from "@preact/signals";
import { ActionMenu, type ActionMenuProps } from "@projective/ui/navigation";
import { MessagingIcon } from "./messaging-glyphs.tsx";
import { BlockDialog, type BlockTarget } from "@features/blocks/components/BlockDialog.tsx";
import { blockedNow, ensureBlockList } from "@features/blocks/core/blocks-store.ts";
import { conversationMenu } from "../core/conversation-menu.ts";
import type { ConversationSummary, InboxFolder } from "../types/messaging-types.ts";

/**
 * ConversationMenu — the overflow (`…`) trigger of a conversation row and its right-click, shared by the
 * lane row ({@link ConversationRow}) and the inbox row ({@link InboxRow}). The rows are
 * `core/conversation-menu.ts`; what lives here is the trigger, and Block or Unblock for the other person
 * of a 1-1 conversation (Decision #749), whose dialog opens from the menu.
 */

// #region Props
export interface ConversationMenuProps {
	conversation: ConversationSummary;
	/** The row owns the open state so it can reflect it on its own surface. */
	open: Signal<boolean>;
	/** The trigger's class — each row positions its trigger in its own layout. */
	triggerClass: string;
	/** The trigger's glyph (default: the horizontal dots). */
	triggerIcon?: VNode;
	/** The conversation's canonical href; omitted, the menu offers no link rows. */
	href?: string;
	/** The row element; right-click, the ContextMenu key and Shift+F10 on it open this menu. */
	surface?: ActionMenuProps["surface"];
	onToggleStar: (id: string) => void;
	onMove: (id: string, folder: InboxFolder) => void;
	onDelete: (id: string) => void;
	onToggleMute: (id: string) => void;
	/** Mark an unread conversation read without opening it. */
	onMarkRead: (conversation: ConversationSummary) => void;
	/** Told whether Copy link reached the clipboard. */
	onCopied?: (ok: boolean) => void;
}
// #endregion

const SHELL_AVOID = [".ui-app-shell__sidebar"] as const;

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
	const model = () => {
		const blocked = counterpart ? blockedNow(counterpart.handle) : undefined;
		return conversationMenu(c, {
			href,
			copied: props.onCopied,
			markRead: () => props.onMarkRead(c),
			toggleStar: () => props.onToggleStar(c.id),
			toggleMute: () => props.onToggleMute(c.id),
			move: (to) => props.onMove(c.id, to),
			block: counterpart && blocked !== undefined
				? {
					who: counterpart,
					blocked,
					onSelect: () => {
						blockAsk.value = { who: counterpart, action: blocked ? "unblock" : "block" };
						blockOpen.value = true;
					},
				}
				: undefined,
			remove: () => props.onDelete(c.id),
		});
	};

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
						{props.triggerIcon ?? <MessagingIcon name="meatball" />}
					</button>
				)}
			/>
			{blockAsk.value && (
				<BlockDialog open={blockOpen} target={blockAsk.value.who} action={blockAsk.value.action} />
			)}
		</>
	);
}
