import { z } from "zod";

/**
 * messaging.folders — the inbox folder a conversation sits in for ONE participant
 * (`comms.dm_participants.inbox_folder`), and the two rules that move it. The database holds the
 * authoritative copies (`comms.send_request_message`, `comms.fn_promote_thread_on_reply`); these
 * pure twins are what the stub path and the lane's optimistic overlay apply, so all three agree.
 */

// #region Folder
/** Primary · Requests · Archived. `archived` is a folder, not a flag beside one. */
export const InboxFolder = z.enum(["primary", "requests", "archived"]);
export type InboxFolder = z.infer<typeof InboxFolder>;

/** Every folder, in tab order. */
export const INBOX_FOLDERS: readonly InboxFolder[] = InboxFolder.options;

/** Display names for the lane's folder tabs. */
export const INBOX_FOLDER_LABELS: Record<InboxFolder, string> = {
	primary: "Primary",
	requests: "Requests",
	archived: "Archived",
};
// #endregion

// #region Write
/** `POST /api/messaging/conversations/[id]/folder` — move a conversation between the caller's folders. */
export const SetConversationFolderSchema = z.object({ folder: InboxFolder });
export type SetConversationFolder = z.infer<typeof SetConversationFolderSchema>;

/** The answer to a folder move. */
export interface ConversationFolderSet {
	id: string;
	folder: InboxFolder;
}

/**
 * `POST /api/messaging/conversations/[id]/mute` — mute or unmute a conversation for the caller only
 * (`comms.set_dm_muted`, Decision #308).
 */
export const SetConversationMutedSchema = z.object({ muted: z.boolean() });
export type SetConversationMuted = z.infer<typeof SetConversationMutedSchema>;

/**
 * The answer to `POST /api/messaging/conversations/[id]/delete`: the conversation is deleted for the
 * caller only (`comms.set_dm_deleted`, COMMS MS5). Nothing is hard-deleted: the caller's own participant
 * row is stamped `deleted_at`, which also ends their access. A one-to-one conversation returns with the
 * other person's next message, or when the caller opens it again; a group only when a member adds them
 * back; an entity channel is never deleted this way (leaving it means leaving its team or business,
 * Decision #306).
 */
export interface ConversationDeleted {
	id: string;
	deleted: true;
}

/**
 * The answer to marking a conversation read for the caller (`comms.mark_dm_read`, CAS M10): whether
 * the caller's own `comms.dm_participants.last_read_at` watermark moved. `false` means nothing was
 * unread, or the fixture backend, which keeps its corpus's own flags.
 */
export const ConversationReadMarkedSchema = z.object({ moved: z.boolean() });
export type ConversationReadMarked = z.infer<typeof ConversationReadMarkedSchema>;

/**
 * A conversation id as it arrives in a route segment (`/api/messaging/conversations/[id]/…`): a
 * unified `dm-{handle}` / `grp-…` id or a `comms.dm_threads` uuid. The bound is the send payload's
 * own on `conversationId`; the character set is the one those ids are spelled in, so a segment
 * carrying whitespace, a slash or a control character is refused before a service sees it.
 */
export const ConversationIdSchema = z
	.string()
	.min(1)
	.max(120)
	.regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/, "Expected a conversation id.");
export type ConversationId = z.infer<typeof ConversationIdSchema>;
// #endregion

// #region Rules
/**
 * A participant's folder after a message is posted into the thread. A reply accepts a request: the
 * SENDER's own copy leaves Requests for Primary. Every other participant's folder is untouched, so a
 * requester following up can never pull the thread out of the recipient's Requests.
 */
export function folderAfterSend(folder: InboxFolder, isSender: boolean): InboxFolder {
	return isSender && folder === "requests" ? "primary" : folder;
}

/** What {@link requestRouting} needs to know about the thread a hiring request lands in. */
export interface RequestRoutingInput {
	/** The request created the thread, found it empty, or restored it from the recipient's deletion. */
	opens: boolean;
	/** The two follow each other (`org.profile_follows`, both directions). */
	mutualFollow: boolean;
}

/**
 * Where a hiring request files the thread it opens: the sender keeps it in Primary and the recipient
 * gets it in Requests unless the two follow each other. `null` when the conversation was already under
 * way — a request never re-files an existing conversation.
 */
export function requestRouting(
	input: RequestRoutingInput,
): { sender: InboxFolder; recipient: InboxFolder } | null {
	if (!input.opens) return null;
	return { sender: "primary", recipient: input.mutualFollow ? "primary" : "requests" };
}

/** Unread conversations per folder — the lane's tab indicators. */
export function folderUnreadCounts(
	list: readonly { folder: InboxFolder; unread: boolean }[],
): Record<InboxFolder, number> {
	const counts: Record<InboxFolder, number> = { primary: 0, requests: 0, archived: 0 };
	for (const c of list) if (c.unread) counts[c.folder] += 1;
	return counts;
}
// #endregion
