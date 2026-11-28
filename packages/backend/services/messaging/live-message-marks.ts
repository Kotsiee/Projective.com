import type { MessageReactionSet, ReactionEmoji } from "@projective/types/messaging";
import type { ReadActor } from "../read-actor.ts";
import type { WriteOutcome } from "../projects/live-writes.ts";
import { UUID_RE } from "../projects/live-support.ts";
import { commsClient } from "./live-queries.ts";

/**
 * live-message-marks — the per-message marks a reader sets: a PIN (`comms.message_pins`, shared by
 * everyone in the room), a REACTION (`comms.message_reactions`, the caller's own, seen by every reader)
 * and a FAVOURITE (`comms.message_favorites`, the caller's own, listed on `/saved`). The tables are
 * polymorphic over the two message tables, so a write first finds which one holds the id — as the
 * caller, so a message they cannot read is a miss (`null`, a 404).
 */

// #region Message lookup

/** The `message_table` discriminator the two mark tables carry. */
export type MessageTable = "comms.dm_messages" | "comms.project_messages";

/** Which table holds a live message the caller can read, or `null`. */
export async function messageTableOf(
	actor: ReadActor & { accessToken: string },
	messageId: string,
): Promise<MessageTable | null> {
	if (!UUID_RE.test(messageId)) return null;
	const db = commsClient(actor);
	const [dm, project] = await Promise.all([
		db.from("dm_messages").select("id").eq("id", messageId).is("deleted_at", null).maybeSingle(),
		db.from("project_messages").select("id").eq("id", messageId).is("deleted_at", null)
			.maybeSingle(),
	]);
	if (dm.error) throw new Error(`comms.dm_messages read failed: ${dm.error.message}`);
	if (project.error) {
		throw new Error(`comms.project_messages read failed: ${project.error.message}`);
	}
	if (dm.data) return "comms.dm_messages";
	return project.data ? "comms.project_messages" : null;
}

/**
 * The project a message belongs to (a room message's channel, or a DM's stamp), or `null` — what a
 * pin bumps so every party's room read shows it (ST6). A failed read is `null`: the TTL then clears it.
 */
export async function messageProjectIdOf(
	actor: ReadActor & { accessToken: string },
	messageId: string,
): Promise<string | null> {
	const db = commsClient(actor);
	const [dm, room] = await Promise.all([
		db.from("dm_messages").select("project_id").eq("id", messageId).maybeSingle(),
		db.from("project_messages").select("channel_id").eq("id", messageId).maybeSingle(),
	]);
	const stamped = (dm.data as { project_id?: string | null } | null)?.project_id;
	if (stamped) return stamped;
	const channelId = (room.data as { channel_id?: string } | null)?.channel_id;
	if (!channelId) return null;
	const { data } = await db.from("project_channels").select("project_id").eq("id", channelId)
		.maybeSingle();
	return (data as { project_id?: string } | null)?.project_id ?? null;
}

// #endregion

// #region Writes

/** Pin or unpin a message for the whole room. Idempotent both ways. */
export async function setMessagePin(
	actor: ReadActor & { accessToken: string },
	messageId: string,
	pinned: boolean,
): Promise<WriteOutcome<{ pinned: boolean }>> {
	const table = await messageTableOf(actor, messageId);
	if (!table) return null;
	const pins = commsClient(actor).from("message_pins");
	const { error } = pinned
		? await pins.upsert(
			{ message_table: table, message_id: messageId, pinned_by_user_id: actor.userId },
			{ onConflict: "message_table,message_id", ignoreDuplicates: true },
		)
		: await pins.delete().eq("message_table", table).eq("message_id", messageId);
	if (error) {
		if (error.code === "42501") {
			return { refusal: { status: 403, message: "You can't pin messages here." } };
		}
		throw new Error(`comms.message_pins write failed: ${error.message}`);
	}
	return { data: { pinned } };
}

/**
 * Add or take back the caller's own reaction (COMMS MS5; CAS M16), under their JWT through the table's
 * own policies: `react_as_self_on_readable_messages` admits a row only as the caller on a message they
 * can read, and `remove_own_reaction` deletes only their own. The emoji is one of `REACTION_EMOJI`,
 * which `message_reactions_emoji_set` holds the table to (23514 otherwise). Idempotent both ways. A
 * reaction to someone else's message tells them (`comms.tg_notify_reaction`).
 */
export async function setMessageReaction(
	actor: ReadActor & { accessToken: string },
	messageId: string,
	emoji: ReactionEmoji,
	reacted: boolean,
): Promise<WriteOutcome<MessageReactionSet>> {
	const table = await messageTableOf(actor, messageId);
	if (!table) return null;
	const reactions = commsClient(actor).from("message_reactions");
	const { error } = reacted
		? await reactions.upsert(
			{ message_table: table, message_id: messageId, user_id: actor.userId, emoji },
			{ onConflict: "message_table,message_id,user_id,emoji", ignoreDuplicates: true },
		)
		: await reactions.delete().eq("message_table", table).eq("message_id", messageId)
			.eq("user_id", actor.userId).eq("emoji", emoji);
	if (error) {
		if (error.code === "42501") {
			return { refusal: { status: 403, message: "You can't react to this message." } };
		}
		if (error.code === "23514") {
			return { refusal: { status: 422, message: "Pick one of the reactions on offer." } };
		}
		throw new Error(`comms.message_reactions write failed: ${error.message}`);
	}
	return { data: { emoji, reacted } };
}

/** Favourite or un-favourite a message for the caller only. Idempotent both ways. */
export async function setMessageFavourite(
	actor: ReadActor & { accessToken: string },
	messageId: string,
	favourite: boolean,
): Promise<WriteOutcome<{ favourite: boolean }>> {
	const table = await messageTableOf(actor, messageId);
	if (!table) return null;
	const favourites = commsClient(actor).from("message_favorites");
	const { error } = favourite
		? await favourites.upsert(
			{ user_id: actor.userId, message_table: table, message_id: messageId },
			{ onConflict: "user_id,message_table,message_id", ignoreDuplicates: true },
		)
		: await favourites.delete().eq("user_id", actor.userId).eq("message_table", table).eq(
			"message_id",
			messageId,
		);
	if (error) {
		if (error.code === "42501") return null;
		throw new Error(`comms.message_favorites write failed: ${error.message}`);
	}
	return { data: { favourite } };
}

// #endregion
