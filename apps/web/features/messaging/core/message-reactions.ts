import { apiFetch } from "@web/utils/api-client.ts";
import type { MessageReaction } from "@projective/types/projects";
import type { ReactionEmoji } from "@projective/types/messaging";
import { optimistic, type ToggleOutcome } from "@features/saved/core/optimistic.ts";
import type { MessageChat } from "./message-edits.ts";

/**
 * message-reactions — the client half of reacting to a message (COMMS MS5; CAS M16): the caller's own
 * reaction is written to `comms.message_reactions` through `POST|DELETE /api/messages/[id]/reactions`,
 * naming the chat as an edit does. Optimistic, with the same discipline as a pin or a save: the chip
 * moves at once and moves back with the server's reason if it refuses. Shared by the page feed and the
 * pop-out chat, so both draw a reaction the same way.
 */

const FAILED = "That reaction didn't save. Try again.";

// #region Pure
/** Whether the viewer has reacted to a message with `emoji`. */
export function hasMyReaction(reactions: readonly MessageReaction[], emoji: string): boolean {
	return reactions.some((r) => r.emoji === emoji && r.mine);
}

/**
 * The message's reaction buckets with the viewer's own `emoji` reaction set to `mine`: a bucket gains or
 * loses the viewer, and a bucket nobody is left in goes (a count is never zero). A no-op when the
 * viewer is already where `mine` asks.
 */
export function withMyReaction(
	reactions: readonly MessageReaction[],
	emoji: string,
	mine: boolean,
): MessageReaction[] {
	const bucket = reactions.find((r) => r.emoji === emoji);
	if (!bucket) return mine ? [...reactions, { emoji, count: 1, mine: true }] : [...reactions];
	if (bucket.mine === mine) return [...reactions];
	if (!mine && bucket.count <= 1) return reactions.filter((r) => r.emoji !== emoji);
	return reactions.map((r) =>
		r.emoji === emoji ? { ...r, count: r.count + (mine ? 1 : -1), mine } : r
	);
}
// #endregion

// #region Write
/**
 * Add (`next`) or take back the viewer's `emoji` reaction to message `id` in `chat`. `apply` draws the
 * new state at once and is called again with the old one if the server refuses.
 */
export function toggleMessageReaction(
	id: string,
	chat: MessageChat,
	emoji: ReactionEmoji,
	next: boolean,
	apply: (reacted: boolean) => void,
): Promise<ToggleOutcome> {
	return optimistic(`react:${id}:${emoji}`, next, apply, async () => {
		try {
			const res = await apiFetch(`/api/messages/${encodeURIComponent(id)}/reactions`, {
				method: next ? "POST" : "DELETE",
				headers: { "content-type": "application/json", accept: "application/json" },
				body: JSON.stringify({ ...chat, emoji }),
			});
			const body = await res.json().catch(() => null) as { message?: string } | null;
			return { ok: res.ok, message: res.ok ? "" : body?.message ?? FAILED };
		} catch {
			return { ok: false, message: FAILED };
		}
	}, "");
}
// #endregion
