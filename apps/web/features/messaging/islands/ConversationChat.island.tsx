import type { JSX } from "preact";
import ChatFeed from "@web/features/projects/islands/ChatFeed.island.tsx";
import { MessagingService } from "../core/MessagingService.ts";
import { useReadWhenSeen } from "../hooks/useReadWhenSeen.ts";
import { markConversationSeen } from "../core/read-marks.ts";
import type { MessagePage } from "../types/messaging-types.ts";

/**
 * ConversationChat — the `/messages/[conversationId]/chat` message stream. A thin wrapper that reuses the
 * project {@link ChatFeed} island verbatim (unified messaging — the same bottom-anchored, window-
 * virtualized feed), supplying a messaging-scoped older-page loader so scroll-up pagination hits
 * `/api/messaging/messages` instead of the project-channel endpoint. The composer is the middle-nav
 * frame's footer band (`conversationFooterFor`), not part of this body.
 *
 * It is also where the thread becomes read: once the latest page has painted in a visible tab, it
 * posts the read mark ({@link useReadWhenSeen}, CAS M10), and again whenever the feed's live poll
 * lands someone else's message, or a reaction to one of the reader's, while the reader is looking
 * (Decision #339, ruling N2; #803). The page's GET writes nothing (PRD-C11).
 */
export default function ConversationChat(
	{ conversationId, initial }: { conversationId: string; initial: MessagePage | null },
): JSX.Element {
	useReadWhenSeen(conversationId, initial !== null);
	return (
		<ChatFeed
			projectId={conversationId}
			channelId={conversationId}
			conversation
			initial={initial}
			loadOlder={(cursor) =>
				MessagingService.messages(conversationId, cursor).then((r) =>
					r.ok && r.data ? r.data.page : null
				)}
			onArrived={() => void markConversationSeen(conversationId)}
			onReacted={() => void markConversationSeen(conversationId)}
		/>
	);
}
