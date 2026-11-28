import type {
	ConversationDeleted,
	ConversationFolderSet,
	ConversationReadMarked,
	InboxFolder,
} from "@projective/types/messaging";
import type { ReadActor } from "../read-actor.ts";
import type { WriteOutcome } from "../projects/live-writes.ts";
import { commsClient } from "./live-queries.ts";
import { resolveThreadRef } from "./live-threads.ts";

/**
 * live-folders — moving a conversation between the caller's own inbox folders through
 * `comms.set_dm_inbox_folder` (`comms.dm_participants` has no client UPDATE policy; the RPC writes
 * exactly the caller's row and exactly that column). A conversation with no thread yet has nothing
 * to file and reads as a miss.
 */
export async function setLiveFolder(
	actor: ReadActor & { accessToken: string },
	conversationId: string,
	folder: InboxFolder,
): Promise<WriteOutcome<ConversationFolderSet>> {
	const ref = await resolveThreadRef(actor, conversationId);
	if (!ref || ref.kind === "virtual") return null;
	const { error } = await commsClient(actor).rpc("set_dm_inbox_folder", {
		p_thread_id: ref.threadId,
		p_folder: folder,
	});
	if (error) {
		if (error.code === "42501") return null;
		if (error.code === "22023") {
			return {
				refusal: {
					status: 422,
					message: "That is not an inbox folder.",
					errors: { folder: "not_a_folder" },
				},
			};
		}
		throw new Error(`comms.set_dm_inbox_folder failed: ${error.message}`);
	}
	return { data: { id: conversationId, folder } };
}

/**
 * Star or unstar a conversation for the caller through `comms.set_dm_starred` (the /saved system,
 * Decision #180). A conversation with no thread yet has nothing to star and reads as a miss.
 */
export async function setLiveStarred(
	actor: ReadActor & { accessToken: string },
	conversationId: string,
	starred: boolean,
): Promise<WriteOutcome<{ starred: boolean }>> {
	const ref = await resolveThreadRef(actor, conversationId);
	if (!ref || ref.kind === "virtual") return null;
	const { error } = await commsClient(actor).rpc("set_dm_starred", {
		p_thread_id: ref.threadId,
		p_starred: starred,
	});
	if (error) {
		if (error.code === "42501") return null;
		throw new Error(`comms.set_dm_starred failed: ${error.message}`);
	}
	return { data: { starred } };
}

/**
 * Mark a conversation read for the caller through `comms.mark_dm_read` (CAS M10), which writes only
 * the caller's own `last_read_at`. `moved` is false when nothing was unread. A conversation with no
 * thread yet has nothing to read and reads as a miss.
 */
export async function markLiveRead(
	actor: ReadActor & { accessToken: string },
	conversationId: string,
): Promise<WriteOutcome<ConversationReadMarked>> {
	const ref = await resolveThreadRef(actor, conversationId);
	if (!ref || ref.kind === "virtual") return null;
	const { data, error } = await commsClient(actor).rpc("mark_dm_read", {
		p_thread_id: ref.threadId,
	});
	if (error) {
		if (error.code === "42501") return null;
		throw new Error(`comms.mark_dm_read failed: ${error.message}`);
	}
	return { data: { moved: data === true } };
}

/**
 * Mute or unmute a conversation for the caller through `comms.set_dm_muted` (Decision #308). A
 * conversation with no thread yet has nothing to mute and reads as a miss.
 */
export async function setLiveMuted(
	actor: ReadActor & { accessToken: string },
	conversationId: string,
	muted: boolean,
): Promise<WriteOutcome<{ muted: boolean }>> {
	const ref = await resolveThreadRef(actor, conversationId);
	if (!ref || ref.kind === "virtual") return null;
	const { error } = await commsClient(actor).rpc("set_dm_muted", {
		p_thread_id: ref.threadId,
		p_muted: muted,
	});
	if (error) {
		if (error.code === "42501") return null;
		throw new Error(`comms.set_dm_muted failed: ${error.message}`);
	}
	return { data: { muted } };
}

/**
 * Delete a conversation for the caller only through `comms.set_dm_deleted` (COMMS MS5), which writes
 * exactly the caller's own `deleted_at`. Delete only: once deleted the caller can no longer resolve the
 * thread under RLS, and a one-to-one conversation comes back by being opened again or by the other
 * person's next message. The door's 22023 is a rule, said in its own words: an entity channel is left by
 * leaving its workspace. A conversation the caller is not in, or that has no thread yet, is a miss.
 */
export async function deleteLiveConversation(
	actor: ReadActor & { accessToken: string },
	conversationId: string,
): Promise<WriteOutcome<ConversationDeleted & { threadId: string }>> {
	const ref = await resolveThreadRef(actor, conversationId);
	if (!ref || ref.kind === "virtual") return null;
	const { error } = await commsClient(actor).rpc("set_dm_deleted", {
		p_thread_id: ref.threadId,
		p_deleted: true,
	});
	if (error) {
		if (error.code === "42501") return null;
		if (error.code === "22023") {
			return { refusal: { status: 409, message: error.message } };
		}
		throw new Error(`comms.set_dm_deleted failed: ${error.message}`);
	}
	return { data: { id: conversationId, deleted: true, threadId: ref.threadId } };
}
