import type { JSX } from "preact";
import { Button } from "@projective/ui/fields";
import { EmptyState } from "@projective/ui/utils";
import { MESSAGES_ROOT } from "../core/conversation-model.ts";
import { MessagingIcon } from "./messaging-glyphs.tsx";

/**
 * A calm not-found for a `/messages/[conversationId]` that resolves to nothing.
 *
 * It carries a real way out. The previous copy ended "Pick another from the list" — advice that is
 * unactionable below 767px, where the shell removes the lane the list lives in, and unhelpful above
 * it if the viewer arrived from a stale link. A link back to the inbox works at every width.
 */
export function ConversationNotFound(): JSX.Element {
	return (
		<EmptyState
			icon={<MessagingIcon name="inbox" />}
			title="Conversation not found"
			heading={1}
			description="This conversation doesn’t exist any more, or you no longer have access to it."
			actions={
				<Button
					label="Back to your inbox"
					icon={<MessagingIcon name="back" />}
					href={MESSAGES_ROOT}
				/>
			}
		/>
	);
}
