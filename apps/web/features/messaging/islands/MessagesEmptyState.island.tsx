import type { JSX } from "preact";
import "../styles/messages-root.css";
import { Button } from "@projective/ui/fields";
import { EmptyState } from "@projective/ui/utils";
import { MessagingIcon } from "../components/messaging-glyphs.tsx";
import { openNewConversation } from "../core/messaging-state.ts";

/**
 * MessagesEmptyState — the `/messages` ROOT body on desktop, where no conversation is open: the shared
 * {@link EmptyState}, centred on the canvas, with one sentence pointing at the conversation list in the
 * lane and the two ways to start something new (a message, a group). Both open the ranked people picker
 * the lane's `MessagesSidebar` mounts, through the shared `messaging-state` bridge — this island owns no
 * modal of its own, so the root and an open conversation offer exactly one picker.
 */
export default function MessagesEmptyState(): JSX.Element {
	return (
		<EmptyState
			icon={<MessagingIcon name="chat" />}
			title="Your messages"
			heading={1}
			description="Choose a conversation from the list to read it here, or start a new one."
			actions={
				<>
					<Button
						label="New message"
						icon={<MessagingIcon name="compose" />}
						onClick={() => openNewConversation()}
					/>
					<Button
						label="New group"
						variant="outlined"
						severity="secondary"
						icon={<MessagingIcon name="members" />}
						onClick={() => openNewConversation({ group: true })}
					/>
				</>
			}
		/>
	);
}
