import {
	cloneElement,
	h,
	type JSX,
	type RefObject,
	render,
	type TargetedKeyboardEvent,
} from "preact";
import { useSignal } from "@preact/signals";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import "../styles/message-interactions.css";
import { segmentAround, viewportSegments } from "@ui/core/viewport-segments.ts";
import { withinPane } from "@ui/hooks/useFloating.ts";
import { BodyPortal } from "@projective/ui/overlay";
import { useDismiss, useOverlayStack } from "@projective/ui/hooks";
import { Kbd } from "@projective/ui/utils";
import { Icon, type IconName } from "@projective/ui/icons";
import { Toast, useToast } from "@projective/ui/feedback";
import { messageLinkInfo, openMessageLink } from "@web/features/links/core/link-actions.ts";
import { LinkSafetyDetails } from "@web/features/links/components/LinkSafetyDetails.tsx";
import type { ChatMessage } from "../types/projects-types.ts";
import { placeMenu } from "../core/message-selection.ts";
import { FlagIcon, StarIcon, TrashIcon } from "./glyphs.tsx";
import { PinIcon } from "./channel-glyphs.tsx";
import { CopyIcon, EditIcon, ReplyIcon } from "./chat-glyphs.tsx";
import { QUICK_EMOJI } from "./MessageActions.tsx";

/**
 * MessageContextMenu — a message's actions shown as a menu while its feed is in highlight mode (a
 * right-click, or the arrow keys with the composer unfocused). The highlight-mode form of
 * {@link MessageActions}: the same actions, labelled, with the reaction row inline.
 *
 * Portalled to `document.body` and placed with fixed coordinates beside the bubble
 * ({@link placeMenu}), because the rows around it are blurred — a filter on an ancestor would both
 * blur the menu and re-base its fixed position — and because the pop-out window's scroller would clip
 * it. It follows the bubble on scroll and resize.
 *
 * Keyboard: focus stays on the MESSAGE so the arrows keep walking the feed; Tab moves into the menu,
 * where Up/Down rove the items and Escape (or Shift+Tab off the first item) hands focus back to the
 * message. With several messages selected, Reply is shown disabled with the reason — replying to
 * several at once is not supported — and Copy copies them all; the single-message actions step aside.
 *
 * That Escape is an Escape-stack layer claimed only while focus is INSIDE the menu: it is then the
 * newest layer, so the press hands focus back and goes no further — not to the selection (which a
 * second Escape from the row ends) and not to a modal the feed is shown in.
 *
 * A right-click on a link or a link card (`link`) leads the menu with the link section — Open link
 * (the road a click takes: straight out only when known safe, else `/exit`), Copy link, Copy domain
 * and Safety details — above a hairline, for a single message only. Safety details turns the same
 * portalled surface into a small dialog of what is known about the link ({@link LinkSafetyDetails});
 * its Back button and Escape return to the actions. A right-click on plain text shows the menu as it
 * was (Decision #682).
 */

interface LinkAction {
	key: "open" | "copy" | "domain" | "safety";
	icon: IconName;
	label: string;
	run: () => void;
}

export interface MessageContextMenuProps {
	message: ChatMessage;
	/** How many messages are selected (this one included). */
	count: number;
	canPin: boolean;
	/** The bubble the menu sits beside. */
	anchorRef: RefObject<HTMLElement | null>;
	/** The message row, which takes focus back when the menu is left. */
	rowRef: RefObject<HTMLElement | null>;
	onReply: () => void;
	onReact: (emoji: string) => void;
	onCopy: () => void;
	onTogglePin: () => void;
	onToggleFavorite: () => void;
	/** Edit and Delete for everyone (PROJECTS CH1): passed only while the viewer may do them. */
	onEdit?: () => void;
	onDelete?: () => void;
	/** Report message (T&S R2): passed only for someone else's message that still has its content. */
	onReport?: () => void;
	/** The link the right-click landed on (the URL as written); the menu then leads with link actions. */
	link?: string | null;
	/** Leave highlight mode once a link action is finished with the message. */
	onDismiss?: () => void;
}

// #region Toast stack
/**
 * Make sure a toast stack is on the page before a link action confirms itself. The menu closes as the
 * copy lands, so it cannot host the stack, and the feed mounts none of its own; this one goes straight
 * on `document.body` (as {@link BodyPortal} does), clear of the blurred, transformed rows, and stays
 * for the page's life. Every `<Toast>` renders the same shared list, so none is added when one exists.
 */
function ensureToastStack(): void {
	if (typeof document === "undefined" || document.querySelector(".ui-toast")) return;
	const host = document.createElement("div");
	host.setAttribute("data-ui-portal", "");
	document.body.appendChild(host);
	render(h(Toast, { position: "bottom-center" }), host);
}
// #endregion

export function MessageContextMenu(props: MessageContextMenuProps): JSX.Element {
	const { message, count, canPin, anchorRef, rowRef } = props;
	const menuRef = useRef<HTMLDivElement>(null);
	const pos = useSignal<{ x: number; y: number } | null>(null);
	const focused = useSignal(false);
	const single = count <= 1;
	const stack = useOverlayStack({ active: true });
	const toast = useToast();
	const toRow = () => rowRef.current?.focus({ preventScroll: true });
	const link = single && props.link ? messageLinkInfo(props.link) : null;
	/** The link whose Safety details are open; a right-click on another link reads as the actions. */
	const safetyFor = useSignal<string | null>(null);
	const showSafety = !!link && safetyFor.value === link.url;
	const backRef = useRef<HTMLButtonElement>(null);
	useDismiss({
		open: focused.value,
		onDismiss: () => (showSafety ? closeSafety() : toRow()),
		panelRef: menuRef,
		closeOnOutside: false,
	});

	// #region Link actions
	function closeSafety(): void {
		safetyFor.value = null;
		setTimeout(() => {
			menuRef.current?.querySelector<HTMLElement>('[data-link-action="safety"]')?.focus();
		}, 0);
	}

	async function copyText(text: string, done: string): Promise<void> {
		ensureToastStack();
		try {
			await navigator.clipboard.writeText(text);
			toast.show({ severity: "success", summary: done, life: 2500 });
		} catch {
			toast.show({ severity: "danger", summary: "Your browser blocked the copy.", life: 4000 });
		}
		props.onDismiss?.();
	}

	const linkActions: LinkAction[] = link
		? [
			{
				key: "open",
				icon: "external-link",
				label: "Open link",
				run: () => {
					openMessageLink(link.url);
					props.onDismiss?.();
				},
			},
			{
				key: "copy",
				icon: "link",
				label: "Copy link",
				run: () => void copyText(link.url, "Link copied"),
			},
			{
				key: "domain",
				icon: "globe",
				label: "Copy domain",
				run: () => void copyText(link.host, "Domain copied"),
			},
			{
				key: "safety",
				icon: link.safety.flagged ? "warning" : "shield",
				label: "Safety details",
				run: () => (safetyFor.value = link.url),
			},
		]
		: [];

	// The Back button takes focus as the view opens, so Escape and Tab keep working inside it.
	useEffect(() => {
		if (showSafety) backRef.current?.focus({ preventScroll: true });
	}, [showSafety]);
	// #endregion

	// #region Placement (beside the bubble; follows scroll and resize)
	useLayoutEffect(() => {
		function place(): void {
			const anchor = anchorRef.current?.getBoundingClientRect();
			const menu = menuRef.current;
			if (!anchor || !menu) return;
			// On a folded screen the bubble's own pane is all the room there is (§D.16).
			const { trigger, viewport, origin } = withinPane(segmentAround(viewportSegments(), anchor), {
				trigger: anchor,
				viewport: { width: globalThis.innerWidth, height: globalThis.innerHeight },
				avoid: [],
				allowOverflow: [],
			});
			const size = { width: menu.offsetWidth, height: menu.offsetHeight };
			const { x, y } = placeMenu(trigger, size, message.isOwn, viewport);
			pos.value = { x: x + origin.left, y: y + origin.top };
		}
		place();
		// Capture, so the pop-out window's own scroller moves the menu too.
		globalThis.addEventListener("scroll", place, true);
		globalThis.addEventListener("resize", place);
		return () => {
			globalThis.removeEventListener("scroll", place, true);
			globalThis.removeEventListener("resize", place);
		};
	}, [message.id, count, link?.url, showSafety]);
	// #endregion

	// #region Keyboard (Tab in from the message, rove, Escape back)
	useEffect(() => {
		function onKeyDown(e: KeyboardEvent): void {
			const menu = menuRef.current;
			if (!menu || e.key !== "Tab" || e.shiftKey) return;
			if (document.activeElement !== rowRef.current) return;
			const first = menu.querySelector<HTMLElement>(
				"[role='menuitem']:not(:disabled), .msg-cmenu__back",
			);
			if (!first) return;
			e.preventDefault();
			first.focus();
		}
		globalThis.addEventListener("keydown", onKeyDown);
		return () => globalThis.removeEventListener("keydown", onKeyDown);
	}, []);

	function onMenuKeyDown(e: TargetedKeyboardEvent<HTMLDivElement>): void {
		const items = Array.from(
			e.currentTarget.querySelectorAll<HTMLElement>("[role='menuitem']:not(:disabled)"),
		);
		const at = items.indexOf(document.activeElement as HTMLElement);
		if (e.key === "ArrowDown" || e.key === "ArrowUp") {
			e.preventDefault();
			const step = e.key === "ArrowDown" ? 1 : -1;
			items[(at + step + items.length) % items.length]?.focus();
		} else if (e.key === "Home" || e.key === "End") {
			e.preventDefault();
			(e.key === "Home" ? items[0] : items[items.length - 1])?.focus();
		} else if (e.key === "Tab" && e.shiftKey && at <= 0) {
			e.preventDefault();
			e.stopPropagation();
			toRow();
		}
	}
	// #endregion

	const place = pos.value;
	return (
		<BodyPortal>
			<div
				ref={menuRef}
				class="ui-menu-surface msg-cmenu"
				role={showSafety ? "dialog" : "menu"}
				aria-label={showSafety
					? "Link safety"
					: single
					? "Message actions"
					: `Actions for ${count} messages`}
				data-msg-ui="true"
				data-view={showSafety ? "safety" : undefined}
				data-placed={place ? "true" : undefined}
				style={place
					? {
						"--ctx-x": `${place.x}px`,
						"--ctx-y": `${place.y}px`,
						"--z-portal": String(stack.zIndex),
					}
					: undefined}
				onKeyDown={onMenuKeyDown}
				onFocusIn={() => (focused.value = true)}
				onFocusOut={(e) => {
					if (!e.currentTarget.contains(e.relatedTarget as Node | null)) focused.value = false;
				}}
			>
				{showSafety && link && (
					<>
						<button
							ref={backRef}
							type="button"
							class="ui-menu-item msg-cmenu__item msg-cmenu__back"
							onClick={closeSafety}
						>
							<span class="ui-menu-item__icon msg-cmenu__icon" aria-hidden="true">
								<Icon name="chevron-left" />
							</span>
							<span class="msg-cmenu__label">Safety details</span>
						</button>
						<LinkSafetyDetails link={link} />
					</>
				)}

				{!showSafety && linkActions.length > 0 && (
					<>
						<div class="msg-cmenu__links" role="group" aria-label="Link">
							{linkActions.map((action) => (
								<button
									key={action.key}
									type="button"
									role="menuitem"
									class="ui-menu-item msg-cmenu__item"
									tabIndex={-1}
									data-link-action={action.key}
									onClick={action.run}
								>
									<span class="ui-menu-item__icon msg-cmenu__icon" aria-hidden="true">
										<Icon name={action.icon} />
									</span>
									<span class="msg-cmenu__label">{action.label}</span>
								</button>
							))}
						</div>
						<div class="ui-menu-separator" role="separator" />
					</>
				)}

				{!showSafety && single && (
					<div class="msg-cmenu__react" role="group" aria-label="React">
						{QUICK_EMOJI.map((emoji) => (
							<button
								key={emoji}
								type="button"
								role="menuitem"
								class="msg-cmenu__emoji"
								aria-label={`React with ${emoji}`}
								tabIndex={-1}
								onClick={() => props.onReact(emoji)}
							>
								{emoji}
							</button>
						))}
					</div>
				)}

				{!showSafety && (
					<>
						<button
							type="button"
							role="menuitem"
							class="ui-menu-item msg-cmenu__item"
							tabIndex={-1}
							disabled={!single}
							aria-keyshortcuts="ArrowLeft ArrowRight"
							onClick={props.onReply}
						>
							<span class="ui-menu-item__icon msg-cmenu__icon" aria-hidden="true">
								{cloneElement(ReplyIcon)}
							</span>
							<span class="msg-cmenu__label">Reply</span>
							<span class="msg-cmenu__hint">
								{single ? <Kbd keys={["←", "→"]} separator="" size="sm" /> : "One at a time"}
							</span>
						</button>

						<button
							type="button"
							role="menuitem"
							class="ui-menu-item msg-cmenu__item"
							tabIndex={-1}
							aria-keyshortcuts="Control+C"
							onClick={props.onCopy}
						>
							<span class="ui-menu-item__icon msg-cmenu__icon" aria-hidden="true">
								{cloneElement(CopyIcon)}
							</span>
							<span class="msg-cmenu__label">{single ? "Copy" : `Copy ${count} messages`}</span>
							<span class="msg-cmenu__hint">Ctrl+C</span>
						</button>

						{single && canPin && (
							<button
								type="button"
								role="menuitem"
								class="ui-menu-item msg-cmenu__item"
								tabIndex={-1}
								onClick={props.onTogglePin}
							>
								<span class="ui-menu-item__icon msg-cmenu__icon" aria-hidden="true">
									{cloneElement(PinIcon)}
								</span>
								<span class="msg-cmenu__label">
									{message.pinned ? "Unpin message" : "Pin message"}
								</span>
							</button>
						)}

						{single && (
							<button
								type="button"
								role="menuitem"
								class="ui-menu-item msg-cmenu__item"
								tabIndex={-1}
								onClick={props.onToggleFavorite}
							>
								<span class="ui-menu-item__icon msg-cmenu__icon" aria-hidden="true">
									{cloneElement(StarIcon)}
								</span>
								<span class="msg-cmenu__label">
									{message.favorited ? "Remove favourite" : "Favourite"}
								</span>
							</button>
						)}

						{single && props.onEdit && (
							<button
								type="button"
								role="menuitem"
								class="ui-menu-item msg-cmenu__item"
								tabIndex={-1}
								onClick={props.onEdit}
							>
								<span class="ui-menu-item__icon msg-cmenu__icon" aria-hidden="true">
									{cloneElement(EditIcon)}
								</span>
								<span class="msg-cmenu__label">Edit message</span>
							</button>
						)}

						{single && props.onDelete && (
							<button
								type="button"
								role="menuitem"
								class="ui-menu-item ui-menu-item--danger msg-cmenu__item"
								tabIndex={-1}
								onClick={props.onDelete}
							>
								<span class="ui-menu-item__icon msg-cmenu__icon" aria-hidden="true">
									{cloneElement(TrashIcon)}
								</span>
								<span class="msg-cmenu__label">Delete for everyone</span>
							</button>
						)}

						{single && props.onReport && (
							<button
								type="button"
								role="menuitem"
								class="ui-menu-item msg-cmenu__item"
								tabIndex={-1}
								onClick={props.onReport}
							>
								<span class="ui-menu-item__icon msg-cmenu__icon" aria-hidden="true">
									{cloneElement(FlagIcon)}
								</span>
								<span class="msg-cmenu__label">Report message</span>
							</button>
						)}
					</>
				)}
			</div>
		</BodyPortal>
	);
}
