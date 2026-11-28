import { z } from "zod";

/**
 * messaging.reactions — the one set of emoji a message can be reacted with (COMMS MS5; CAS M16;
 * SEC L7). Every surface that offers reactions (the hover toolbar, the context menu and the long-press
 * bubble) offers exactly these, and `comms.message_reactions` refuses anything else with a CHECK
 * (`message_reactions_emoji_set`, 00000016), held to this list by `reactions.contract.test.ts`. A fixed
 * set is what keeps the column from carrying words: free text there would be a second, unmasked
 * message body.
 */

// #region The set
/** The reactions on offer, in the order every picker shows them. */
export const REACTION_EMOJI = ["👍", "❤️", "😂", "🎉", "👀", "✅"] as const;

/** One reaction emoji. */
export const ReactionEmojiSchema = z.enum(REACTION_EMOJI);
export type ReactionEmoji = z.infer<typeof ReactionEmojiSchema>;

/** Whether `value` is one of {@link REACTION_EMOJI}. */
export function isReactionEmoji(value: unknown): value is ReactionEmoji {
	return ReactionEmojiSchema.safeParse(value).success;
}
// #endregion

// #region Answer
/** What `POST|DELETE /api/messages/[id]/reactions` answers: the caller's own reaction after the write. */
export const MessageReactionSetSchema = z.object({
	emoji: ReactionEmojiSchema,
	reacted: z.boolean(),
});
export type MessageReactionSet = z.infer<typeof MessageReactionSetSchema>;
// #endregion
