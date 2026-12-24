import type { JSX } from "preact";
import { cloneElement } from "preact";
import { useSignal } from "@preact/signals";
import { useRef } from "preact/hooks";
import "../styles/message-edit.css";
import { Tooltip } from "@projective/ui/feedback";
import { MetaLine } from "@projective/ui/display";
import type { MessageDelta } from "@projective/types/projects";
import type { MessageRow } from "../core/message-model.ts";
import type { RowBinding } from "../hooks/useMessageSelection.ts";
import { profileHref } from "../core/routing.ts";
import { emojiOnly } from "../core/emoji-only.ts";
import { MessageMedia } from "./MessageMedia.tsx";
import { MessageAudioPlayer } from "./MessageAudioPlayer.tsx";
import { MessageActions } from "./MessageActions.tsx";
import { MessageContextMenu } from "./MessageContextMenu.tsx";
import { MessageReplyQuote } from "./MessageReplyQuote.tsx";
import { MessageBody } from "./MessageBody.tsx";
import { MessageEditor } from "./MessageEditor.tsx";
import { MessageDelivery } from "./MessageDelivery.tsx";
import type { BubbleDelivery } from "../core/chat-outbox.ts";
import { ReplyIcon, WonkyStarIcon } from "./chat-glyphs.tsx";
import { PinIcon } from "./channel-glyphs.tsx";
import { UserAvatar } from "@web/components/UserAvatar.tsx";
import { MessageLinkPreviews } from "@web/features/links/components/MessageLinks.tsx";
import { QuoteThreadCard } from "@web/features/quotes/components/QuoteThreadCard.tsx";

/**
 * MessageBubble — one authored message in the feed (task §2/§3). Composes:
 *
 *   - **Alignment** — own messages align right, others left (`data-own`).
 *   - **Sender metadata** — a small avatar + name on the FIRST message of a same-author group (avatar
 *     + name both link to the canonical `/@handle`, Decision #3). Hidden entirely for the viewer's own
 *     messages, and for grouped continuation messages (only the first of a run carries it).
 *   - **Grouping geometry** — `data-pos` (single/first/middle/last) drives reduced separation + the
 *     corner masking (§2): for others the LEFT corners toward the group sharpen; for own the RIGHT.
 *   - **The line** — the bubble and, literally beside it, a side rail holding the ghost
 *     {@link MessageActions} toolbar with the viewer's own sent time directly beneath it. Both are
 *     always in the DOM and only fade in on hover, so revealing them never shifts the feed.
 *   - **Content** — a reply's {@link MessageReplyQuote}, the body with its inline formatting
 *     ({@link MessageBody} — inline, collapsed to four lines with Show more, or a card that opens a
 *     dialog, by length) and a preview row per link, a {@link MessageMedia} attachment layout,
 *     a {@link MessageAudioPlayer} memo, an emoji reaction row, the custom "wonky star" mark on the
 *     bubble's outer top corner when favourited, and a muted pin on its inner top corner when
 *     pinned. A standalone body of only emoji ({@link emojiOnly})
 *     drops the bubble fill and draws the emoji large, stepping down as the count grows.
 *   - **Selection** — when its surface runs `useMessageSelection`, the row carries that binding's
 *     state (`data-selected` / `data-focused`, which the surface CSS turns into the highlight-mode
 *     glow and blur), its click / context-menu / touch-gesture handlers, and — while it holds the
 *     keyboard cursor in highlight mode — the {@link MessageContextMenu}, led by the link actions when
 *     the right-click landed on a link or a link card. A swipe reveals the reply cue at the row's edge.
 *   - **Edits and deletes** (PROJECTS CH1) — Edit and Delete for everyone in both menus while the
 *     surface passes them (the author's own message, allowed now); the body becomes the inline
 *     {@link MessageEditor} while it is being edited; an edited message carries an "Edited" MetaLine
 *     beneath it, and a deleted one is a "Message deleted" tombstone with nothing to act on.
 *   - **Delivery** (Decision #684) — while the page's outbox holds the viewer's own message, the row
 *     carries `data-delivery` and a {@link MessageDelivery} line under the bubble (sending · sent ·
 *     failed · flagged). A copy that is not stored yet has nothing to act on: no actions, no menu, no
 *     selection, and its files open nowhere until the stored row replaces it.
 */

export interface MessageBubbleProps {
	row: MessageRow;
	canPin: boolean;
	onReply: (id: string) => void;
	onReact: (id: string, emoji: string) => void;
	onCopy: (id: string) => void;
	onTogglePin: (id: string) => void;
	onToggleFavorite: (id: string) => void;
	/** Jump to a quoted original (a reply's quote was pressed). */
	onJump: (id: string) => void;
	/**
	 * Open the file preview on one of this message's attachments; `trigger` is the tile focus returns
	 * to. Absent where a surface has no preview: tiles then open in a new tab.
	 */
	onOpenAttachment?: (messageId: string, index: number, trigger: HTMLElement) => void;
	/** The surface's selection binding for this row; absent where a surface has no highlight mode. */
	selection?: RowBinding;
	/** How many messages are selected — the context menu's multi-message form reads it. */
	selectionCount?: number;
	/** Open this message in the inline editor; passed only while its author may edit it. */
	onEdit?: (id: string) => void;
	/** Ask to delete this message for everyone; passed only while its author may delete it. */
	onDelete?: (id: string) => void;
	/**
	 * Report this message (T&S R2, Decision #635). The bubble offers it only on someone else's message
	 * that still has its content, so the surface may pass it unconditionally.
	 */
	onReport?: (id: string) => void;
	/** This message is open in the inline editor. */
	editing?: boolean;
	/** Its edit is being saved. */
	saving?: boolean;
	onSaveEdit?: (id: string, text: string, delta: MessageDelta | null) => void;
	onCancelEdit?: () => void;
	/**
	 * The viewer's own message's delivery while the page's outbox holds it (`deliveryOf`), else null:
	 * a local copy's sending / failed / flagged, or a just-stored row's sent.
	 */
	delivery?: BubbleDelivery | null;
}

export function MessageBubble(props: MessageBubbleProps): JSX.Element {
	const { row, canPin } = props;
	const m = row.message;
	const delivery = m.isOwn ? props.delivery ?? null : null;
	// A local copy (not stored yet) has no id the server knows: nothing on it can be acted on.
	const pending = delivery !== null && delivery.status !== "sent";
	const selection = pending ? undefined : props.selection;
	const own = m.isOwn;
	const showMeta = !own && row.firstOfGroup;
	const sender = m.sender;
	const href = sender?.handle ? profileHref(sender.handle) : null;
	// Keep the hover toolbar visible while one of its popovers is open (the row lost :hover to the panel).
	const menuActive = useSignal(false);
	const rowRef = useRef<HTMLDivElement>(null);
	const bubbleRef = useRef<HTMLDivElement>(null);

	const deleted = m.deleted === true;
	const editing = !deleted && props.editing === true;
	const hasText = !deleted && m.text.trim().length > 0;
	const quoteEvent = m.quoteEventId ?? null;
	const standalone = !m.replyTo && m.attachments.length === 0 && !m.audio && !quoteEvent;
	const emoji = hasText && standalone && !editing ? emojiOnly(m.text) : null;
	const onEdit = props.onEdit && !deleted ? () => props.onEdit?.(m.id) : undefined;
	const onDelete = props.onDelete && !deleted ? () => props.onDelete?.(m.id) : undefined;
	const onReport = props.onReport && !own && !deleted && sender
		? () => props.onReport?.(m.id)
		: undefined;
	const who = own ? "You" : sender?.name ?? "Unknown";

	return (
		<div
			ref={rowRef}
			class="msg-row"
			role="article"
			aria-label={`${who}, ${m.timeLabel}`}
			data-own={own ? "true" : undefined}
			data-pos={row.groupPos}
			data-active={menuActive.value ? "true" : undefined}
			data-delivery={delivery?.status}
			{...selection?.attrs}
			{...selection?.handlers}
		>
			{/* Left gutter (others only) — the avatar on the first of a group, else the hover time. */}
			{!own && (
				<div class="msg-row__gutter">
					{row.firstOfGroup
						? (href
							? (
								<a class="msg-row__avatar-link ui-hit" href={href} aria-label={sender?.name}>
									<UserAvatar image={sender?.avatar} label={sender?.name ?? "Unknown"} size={30} />
								</a>
							)
							: <UserAvatar image={sender?.avatar} label={sender?.name ?? "Unknown"} size={30} />)
						: <span class="msg-row__gutter-time" aria-hidden="true">{m.timeLabel}</span>}
				</div>
			)}

			<div class="msg-row__main">
				{/* Sender line — name + hover time (others, first of group only). */}
				{showMeta && (
					<div class="msg-meta">
						{href
							? <a class="msg-meta__name" href={href}>{sender?.name}</a>
							: <span class="msg-meta__name">{sender?.name}</span>}
						<span class="msg-meta__time">{m.timeLabel}</span>
					</div>
				)}

				<div class="msg-row__line">
					<div
						ref={bubbleRef}
						class="msg-bubble"
						data-own={own ? "true" : undefined}
						data-pos={row.groupPos}
						data-emoji-only={emoji ? String(emoji.tier) : undefined}
						data-quote={quoteEvent ? "true" : undefined}
						data-deleted={deleted ? "true" : undefined}
						data-editing={editing ? "true" : undefined}
					>
						{deleted && <p class="msg-bubble__tombstone">Message deleted</p>}
						{m.replyTo && <MessageReplyQuote reply={m.replyTo} onJump={props.onJump} />}
						{quoteEvent && <QuoteThreadCard eventId={quoteEvent} text={m.text} />}
						{editing && (
							<MessageEditor
								message={m}
								saving={props.saving === true}
								onSave={(text, delta) => props.onSaveEdit?.(m.id, text, delta)}
								onCancel={() => props.onCancelEdit?.()}
							/>
						)}
						{hasText && !quoteEvent && !editing && (
							<MessageBody
								text={m.text}
								delta={m.delta}
								author={who}
								own={own}
								timeLabel={m.timeLabel}
							/>
						)}
						{hasText && !quoteEvent && !editing && <MessageLinkPreviews text={m.text} />}
						{m.attachments.length > 0 && (
							<MessageMedia
								attachments={m.attachments}
								onOpen={props.onOpenAttachment && !pending
									? (index, trigger) => props.onOpenAttachment?.(m.id, index, trigger)
									: undefined}
							/>
						)}
						{m.audio && <MessageAudioPlayer audio={m.audio} />}
						{/* The Tooltip sits inside each mark: around it, its anchor would join the bubble's flow. */}
						{m.favorited && (
							<span class="msg-bubble__fav" role="img" aria-label="Favourited">
								<Tooltip content="Favourited">{cloneElement(WonkyStarIcon)}</Tooltip>
							</span>
						)}
						{m.pinned && (
							<span class="msg-bubble__pin" role="img" aria-label="Pinned">
								<Tooltip content="Pinned">{cloneElement(PinIcon)}</Tooltip>
							</span>
						)}
					</div>

					{/* The side rail — ghost actions beside the bubble, the own sent time beneath them. */}
					<div class="msg-row__side">
						{!deleted && !editing && !pending && (
							<MessageActions
								message={m}
								canPin={canPin}
								own={own}
								onReply={() => props.onReply(m.id)}
								onReact={(e) => props.onReact(m.id, e)}
								onCopy={() => props.onCopy(m.id)}
								onTogglePin={() => props.onTogglePin(m.id)}
								onToggleFavorite={() => props.onToggleFavorite(m.id)}
								onEdit={onEdit}
								onDelete={onDelete}
								onReport={onReport}
								onOpenChange={(open) => (menuActive.value = open)}
							/>
						)}
						{own && !delivery && (
							<span class="msg-row__own-time" aria-hidden="true">{m.timeLabel}</span>
						)}
					</div>
				</div>

				{delivery && <MessageDelivery id={m.id} delivery={delivery} timeLabel={m.timeLabel} />}

				{m.editedAt && !deleted && (
					<MetaLine class="msg-row__edited" as="span" size="xs" items={["Edited"]} />
				)}

				{m.reactions.length > 0 && !deleted && (
					<div class="msg-reactions" role="group" aria-label="Reactions">
						{m.reactions.map((r) => (
							<button
								key={r.emoji}
								type="button"
								class="msg-reaction"
								data-mine={r.mine ? "true" : undefined}
								onClick={() => props.onReact(m.id, r.emoji)}
							>
								<span class="msg-reaction__emoji">{r.emoji}</span>
								<span class="msg-reaction__count">{r.count}</span>
							</button>
						))}
					</div>
				)}
			</div>

			{/* The swipe-to-reply cue, revealed at the edge the row is dragged away from. */}
			<span class="msg-row__swipe-cue" aria-hidden="true">{cloneElement(ReplyIcon)}</span>

			{selection?.menu && !deleted && !editing && (
				<MessageContextMenu
					message={m}
					count={props.selectionCount ?? 1}
					canPin={canPin}
					anchorRef={bubbleRef}
					rowRef={rowRef}
					onReply={() => props.onReply(m.id)}
					onReact={(e) => props.onReact(m.id, e)}
					onCopy={() => props.onCopy(m.id)}
					onTogglePin={() => props.onTogglePin(m.id)}
					onToggleFavorite={() => props.onToggleFavorite(m.id)}
					onEdit={onEdit}
					onDelete={onDelete}
					onReport={onReport}
					link={selection.link}
					onDismiss={selection.dismiss}
				/>
			)}
		</div>
	);
}
