import { cloneElement, type JSX, type RefObject, type TargetedKeyboardEvent } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { Tooltip } from "@projective/ui/feedback";
import { ActionMenu, type MenuItem } from "@projective/ui/navigation";
import type { ChatMessage } from "../types/projects-types.ts";
import { FlagIcon, KebabIcon, StarIcon, TrashIcon } from "./glyphs.tsx";
import { PinIcon } from "./channel-glyphs.tsx";
import { CopyIcon, EditIcon, ReactIcon, ReplyIcon } from "./chat-glyphs.tsx";
import { makeId } from "../core/composer-model.ts";
import { REACTION_EMOJI } from "@projective/types/messaging";
import { MESSAGE_MENU_OPEN_EVENT, type MessageMenuOpenDetail } from "@web/utils/lane-events.ts";

/**
 * MessageActions — the on-hover quick actions + overflow menu for a message bubble (task §3).
 *
 * A GHOST toolbar (Reply · React · Copy · `…`) that sits literally beside the bubble, in the row's
 * side rail, with the viewer's own sent time directly beneath it. No fill, no border, no shadow: the
 * buttons are the only interactive surface, so only they take a tint, on hover. The rail is always in
 * the layout and only its opacity changes, so revealing it never reflows the feed.
 *
 * The meatball opens an ActionMenu with Pin · Favourite · Edit · Delete · Report; React opens an
 * ActionMenu whose one row is the emoji quick-picker ({@link ReactionRow}).
 * In highlight mode the same actions render as {@link MessageContextMenu} instead, and the feed hides
 * this toolbar, so a message never shows two menus.
 *
 * "One message menu at a time" holds across the page: opening either popover announces itself on
 * {@link MESSAGE_MENU_OPEN_EVENT}, and an open one closes when it hears another menu open — the
 * pop-out window and the page feed are different islands, so no shared signal could do this.
 *
 * Pin permission (task §3): `canPin` is server-derived — anyone in a private DM, but only an
 * owner-granted viewer in a project/team channel — so the Pin item is hidden when the viewer cannot
 * pin. `onOpenChange` lets the bubble keep the toolbar visible while a menu is open (the row has lost
 * `:hover` to the portaled panel).
 */

export interface MessageActionsProps {
	message: ChatMessage;
	/** Whether the viewer may pin in this channel (gates the Pin menu item). */
	canPin: boolean;
	own: boolean;
	onReply: () => void;
	onReact: (emoji: string) => void;
	onCopy: () => void;
	onTogglePin: () => void;
	onToggleFavorite: () => void;
	/**
	 * Edit and Delete for everyone (PROJECTS CH1): passed only while the viewer may do them to this
	 * message (their own, inside the window for an edit, in a room nothing freezes), so an item that
	 * renders always works.
	 */
	onEdit?: () => void;
	onDelete?: () => void;
	/**
	 * Report message (T&S R2, Decision #635): passed only for someone else's message that still has
	 * its content, so the item never renders on the viewer's own message or a deleted one.
	 */
	onReport?: () => void;
	/** Fired when any owned popover opens/closes so the parent can pin the toolbar visible. */
	onOpenChange: (open: boolean) => void;
}

/**
 * The quick reactions offered everywhere a message can be reacted to: exactly `REACTION_EMOJI`, the
 * set `comms.message_reactions` admits (COMMS MS5), so a picker can never offer one the server refuses.
 */
export const QUICK_EMOJI = REACTION_EMOJI;

// #region Reaction row
/**
 * The emoji quick-picker, as the one row of the React menu. Each emoji is a `menuitem` named for what
 * it does; Left and Right (mirrored right-to-left), Home and End move along the row inside the menu,
 * and a pick closes the menu before it reacts, so focus is back on the React button.
 */
function ReactionRow(
	{ onPick }: { onPick: (emoji: string) => void },
): JSX.Element {
	const row = useRef<HTMLDivElement>(null);

	function onKeyDown(e: TargetedKeyboardEvent<HTMLElement>, index: number): void {
		if (e.key === "Enter" || e.key === " ") {
			e.stopPropagation();
			return;
		}
		const cells = row.current?.querySelectorAll<HTMLElement>("button");
		if (!cells) return;
		const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
		const last = cells.length - 1;
		const target = e.key === "Home"
			? 0
			: e.key === "End"
			? last
			: e.key === "ArrowRight"
			? index + (rtl ? -1 : 1)
			: e.key === "ArrowLeft"
			? index + (rtl ? 1 : -1)
			: undefined;
		if (target === undefined) return;
		e.preventDefault();
		e.stopPropagation();
		cells[(target + cells.length) % cells.length]?.focus();
	}

	return (
		<div class="msg-react" ref={row}>
			{QUICK_EMOJI.map((emoji, index) => (
				<button
					key={emoji}
					type="button"
					role="menuitem"
					class="msg-react__emoji"
					aria-label={`React with ${emoji}`}
					tabIndex={-1}
					onClick={() => onPick(emoji)}
					onKeyDown={(e) => onKeyDown(e, index)}
				>
					{emoji}
				</button>
			))}
		</div>
	);
}
// #endregion

/** The ghost toolbar beside a message bubble: Reply, React, Copy and the overflow menu. */
export function MessageActions(props: MessageActionsProps): JSX.Element {
	const {
		message,
		canPin,
		own,
		onReply,
		onReact,
		onCopy,
		onTogglePin,
		onToggleFavorite,
	} = props;
	const reactOpen = useSignal(false);
	const menuOpen = useSignal(false);
	const owner = useRef(makeId("msg-actions"));

	function notify(): void {
		const open = reactOpen.value || menuOpen.value;
		if (open) {
			globalThis.dispatchEvent(
				new CustomEvent<MessageMenuOpenDetail>(MESSAGE_MENU_OPEN_EVENT, {
					detail: { owner: owner.current },
				}),
			);
		}
		props.onOpenChange(open);
	}

	useEffect(() => {
		function onOtherMenu(e: Event): void {
			if ((e as CustomEvent<MessageMenuOpenDetail>).detail?.owner === owner.current) return;
			if (!reactOpen.value && !menuOpen.value) return;
			reactOpen.value = false;
			menuOpen.value = false;
			props.onOpenChange(false);
		}
		globalThis.addEventListener(MESSAGE_MENU_OPEN_EVENT, onOtherMenu);
		return () => globalThis.removeEventListener(MESSAGE_MENU_OPEN_EVENT, onOtherMenu);
	}, []);

	const reactModel: MenuItem[] = [{
		key: "react",
		label: "Add reaction",
		content: (close) => (
			<ReactionRow
				onPick={(emoji) => {
					close();
					onReact(emoji);
				}}
			/>
		),
	}];

	const menuModel: MenuItem[] = [
		...(canPin
			? [{
				key: "pin",
				label: message.pinned ? "Unpin message" : "Pin message",
				glyph: cloneElement(PinIcon),
				command: onTogglePin,
			}]
			: []),
		{
			key: "favourite",
			label: message.favorited ? "Remove favourite" : "Favourite",
			glyph: cloneElement(StarIcon),
			command: onToggleFavorite,
		},
		...(props.onEdit
			? [{
				key: "edit",
				label: "Edit message",
				glyph: cloneElement(EditIcon),
				command: props.onEdit,
			}]
			: []),
		...(props.onDelete
			? [{
				key: "delete",
				label: "Delete for everyone",
				glyph: cloneElement(TrashIcon),
				danger: true,
				command: props.onDelete,
			}]
			: []),
		...(props.onReport
			? [{
				key: "report",
				label: "Report message",
				glyph: cloneElement(FlagIcon),
				command: props.onReport,
			}]
			: []),
	];

	return (
		<div class="msg-actions" data-own={own ? "true" : undefined}>
			<Tooltip content="Reply" placement="top">
				<button type="button" class="msg-actions__btn" aria-label="Reply" onClick={onReply}>
					{ReplyIcon}
				</button>
			</Tooltip>

			<ActionMenu
				model={reactModel}
				aria-label="Add reaction"
				placement="top"
				open={reactOpen}
				onOpenChange={() => notify()}
				trigger={(api) => (
					<Tooltip content="Add reaction" placement="top">
						<button
							type="button"
							ref={api.ref as RefObject<HTMLButtonElement | null>}
							class="msg-actions__btn"
							aria-label="Add reaction"
							aria-haspopup="menu"
							aria-expanded={api.expanded}
							aria-controls={api.panelId}
							onClick={api.toggle}
						>
							{ReactIcon}
						</button>
					</Tooltip>
				)}
			/>

			<Tooltip content="Copy" placement="top">
				<button type="button" class="msg-actions__btn" aria-label="Copy message" onClick={onCopy}>
					{CopyIcon}
				</button>
			</Tooltip>

			<ActionMenu
				model={menuModel}
				aria-label="Message actions"
				placement="bottom-end"
				open={menuOpen}
				onOpenChange={() => notify()}
				trigger={(api) => (
					<Tooltip content="More" placement="top">
						<button
							type="button"
							ref={api.ref as RefObject<HTMLButtonElement | null>}
							class="msg-actions__btn"
							aria-label="More actions"
							aria-haspopup="menu"
							aria-expanded={api.expanded}
							aria-controls={api.panelId}
							onClick={api.toggle}
						>
							{KebabIcon}
						</button>
					</Tooltip>
				)}
			/>
		</div>
	);
}
