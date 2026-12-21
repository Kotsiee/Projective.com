import type { JSX } from "preact";
import { useRef } from "preact/hooks";
import { useSignal } from "@preact/signals";
import { Avatar } from "@projective/ui/display";
import { Icon } from "@projective/ui/icons";
import { LaneRow } from "@projective/ui/navigation";
import "@web/components/styles/lane-row-menu.css";
import { MessagingIcon } from "./messaging-glyphs.tsx";
import { ConversationMenu } from "./ConversationMenu.tsx";
import type { ConversationSummary, InboxFolder } from "../types/messaging-types.ts";
import { conversationFallbackImage } from "../core/conversation-model.ts";

// #region Props
/** Props for {@link ConversationRow}. */
export interface ConversationRowProps {
	conversation: ConversationSummary;
	href: string;
	active: boolean;
	onToggleStar: (id: string) => void;
	onMove: (id: string, folder: InboxFolder) => void;
	onToggleMute: (id: string) => void;
	onMarkRead: (conversation: ConversationSummary) => void;
	onDelete: (id: string) => void;
	/** Told whether the menu's Copy link reached the clipboard. */
	onCopied?: (ok: boolean) => void;
}
// #endregion

/**
 * ConversationRow — one conversation in the `/messages` lane, on the shared `LaneRow`: a face in the
 * closed lane, a face and a name when compact, and the time with the last message once the lane is open.
 * Unread is a dot in every state, never a count, and a heavier name.
 *
 * The kebab lies over the row's end exactly as every `LaneRowMenu` does, but the menu is the one the
 * phone's inbox row opens too ({@link ConversationMenu}), which also asks before it blocks someone.
 *
 * `msg-conv__body` marks message text, which screen sharing leaves readable (`screen-share-state.ts`).
 */
export function ConversationRow(props: ConversationRowProps): JSX.Element {
	const { conversation: c, href, active } = props;
	const menuOpen = useSignal(false);
	const rowRef = useRef<HTMLDivElement>(null);
	const last = c.preview || "No messages yet";

	return (
		<div ref={rowRef} class="msg-conv lane-rowmenu" data-unread={c.unread ? "true" : undefined}>
			<LaneRow
				class="msg-conv__body"
				label={c.title}
				subtitle={`${c.lastActivityShort} · ${last}`}
				preview={last}
				meta={c.lastActivityShort}
				leading={
					<span class="msg-conv__avatar">
						<Avatar
							image={c.avatar ?? undefined}
							fallbackImage={conversationFallbackImage(c.kind)}
							label={c.title}
							size="sm"
							shape={c.kind === "group" ? "square" : "circle"}
						/>
						{c.muted && (
							<span class="msg-conv__muted">
								<MessagingIcon name="mute" />
							</span>
						)}
					</span>
				}
				compactLeading
				dot={c.unread}
				hint={c.unread ? "Unread" : undefined}
				href={href}
				current={active}
			/>
			<ConversationMenu
				conversation={c}
				open={menuOpen}
				triggerClass="lane-rowmenu__trigger ui-hit"
				triggerIcon={<Icon name="kebab" size="sm" />}
				href={href}
				surface={rowRef}
				onToggleStar={props.onToggleStar}
				onMove={props.onMove}
				onToggleMute={props.onToggleMute}
				onMarkRead={props.onMarkRead}
				onDelete={props.onDelete}
				onCopied={props.onCopied}
			/>
		</div>
	);
}
