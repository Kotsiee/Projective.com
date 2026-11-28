import type { JSX } from "preact";
import type { Signal } from "@preact/signals";
import { ConfirmDialog } from "@projective/ui/feedback";
import { deleteConfirmCopy } from "../core/conversation-overlays.ts";
import type { ConversationSummary } from "../types/messaging-types.ts";

/**
 * DeleteConversationDialog — the confirmation a row's "Delete conversation" asks before it deletes a
 * conversation for the viewer (COMMS MS5). Deleting is real now — it ends the viewer's access on every
 * device — and a group does not come back by itself, so the dialog says, by kind, exactly what happens
 * and what brings it back ({@link deleteConfirmCopy}). Dismissing it keeps the conversation.
 */
export interface DeleteConversationDialogProps {
	/** Whether the dialog is open; the row's Delete opens it. */
	open: Signal<boolean>;
	/** The conversation being deleted; kept while the dialog closes so its copy does not blink. */
	conversation: ConversationSummary | null;
	onAccept: (conversation: ConversationSummary) => void;
}

export function DeleteConversationDialog(props: DeleteConversationDialogProps): JSX.Element {
	const c = props.conversation;
	const copy = c ? deleteConfirmCopy(c) : { header: "Delete this conversation?", message: "" };
	return (
		<ConfirmDialog
			visible={props.open}
			header={copy.header}
			message={copy.message}
			acceptLabel="Delete"
			rejectLabel="Keep"
			acceptSeverity="danger"
			onAccept={() => {
				if (c) props.onAccept(c);
			}}
		/>
	);
}
