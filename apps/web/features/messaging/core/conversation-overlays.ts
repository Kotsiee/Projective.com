import { signal } from "@preact/signals";
import type { ConversationSummary } from "../types/messaging-types.ts";
import { MessagingService } from "./MessagingService.ts";

/**
 * conversation-overlays — the optimistic MUTE and DELETE overlays the conversation header, the inbox
 * body and the inbox lane share (COMMS MS5; Decision #339, ruling N3 (d); CAS M12, M13). Both are
 * server state: a mute is `comms.dm_participants.is_muted` (`comms.set_dm_muted`), a deletion the
 * viewer's own `deleted_at` (`comms.set_dm_deleted`). The overlays only bridge the gap between the
 * press and the next read, are never persisted, and roll back with the server's reason when refused,
 * as `folder-moves` does for a folder.
 */

// #region State
/** Mutes this tab has set, keyed by conversation id, layered over the loaded rows. */
export const muteOverrides = signal<Record<string, boolean>>({});

/** Conversations this tab has deleted for the viewer, hidden before the next read drops them. */
export const deletedConversations = signal<ReadonlySet<string>>(new Set());
// #endregion

// #region Pure
/** The row with this tab's mute applied. */
export function withMute(
	c: ConversationSummary,
	overrides: Record<string, boolean>,
): ConversationSummary {
	const muted = overrides[c.id];
	return muted === undefined || muted === c.muted ? c : { ...c, muted };
}

/** Whether a conversation can be deleted for oneself: every kind but an entity channel (#306). */
export function canDeleteForMe(c: Pick<ConversationSummary, "kind">): boolean {
	return c.kind !== "entity_channel";
}

/**
 * The confirmation a deletion asks, by kind: a one-to-one conversation comes back with the other
 * person's next message, a group only when a member adds the viewer back (PRODUCT_SPEC §Messaging).
 */
export function deleteConfirmCopy(
	c: Pick<ConversationSummary, "kind" | "title">,
): { header: string; message: string } {
	if (c.kind === "group") {
		return {
			header: "Delete this group for you?",
			message:
				`You leave ${c.title}: it disappears from your inbox on every device and you stop getting its messages. Only a member adding you back brings it back. Nobody else's copy changes.`,
		};
	}
	return {
		header: "Delete this conversation?",
		message:
			`It disappears from your inbox on every device. If ${c.title} messages you again, or you open it again, it comes back with its history. Their copy doesn't change.`,
	};
}
// #endregion

// #region Writes
/**
 * Mute or unmute for the viewer: on screen at once, confirmed by the server, rolled back with its reason
 * when refused. Resolves to the server's sentence and whether it saved.
 */
export async function setConversationMuted(
	id: string,
	muted: boolean,
): Promise<{ ok: boolean; message: string }> {
	muteOverrides.value = { ...muteOverrides.value, [id]: muted };
	const res = await MessagingService.setMuted(id, muted);
	if (res.ok) return { ok: true, message: res.message ?? (muted ? "Muted." : "Unmuted.") };
	muteOverrides.value = { ...muteOverrides.value, [id]: !muted };
	return { ok: false, message: res.message ?? "That mute couldn't be saved. Try again." };
}

/**
 * Delete for the viewer: hidden at once, confirmed by the server, shown again with its reason when
 * refused. Resolves to the refusal, or null once deleted.
 */
export async function deleteConversationForMe(id: string): Promise<string | null> {
	deletedConversations.value = new Set([...deletedConversations.value, id]);
	const res = await MessagingService.deleteConversation(id);
	if (res.ok) return null;
	const next = new Set(deletedConversations.value);
	next.delete(id);
	deletedConversations.value = next;
	return res.message ?? "That conversation couldn't be deleted. Try again.";
}
// #endregion
