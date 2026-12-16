import { z } from "zod";

/**
 * Promoted cards as a buyer meets them (Decision #770): why one is there, and what the browser reports
 * back about it. The seller's side is `@projective/types/catalogue` `promotion.ts`.
 */

// #region Tiers
/**
 * Why a promoted listing may fill a slot (`marketplace.promotion_events.tier`): `match` answers the search
 * itself, `related` sits beside a search it does not answer and says so, `personal` follows what the viewer
 * has looked at (Explore Home only).
 */
export const PromotionTierSchema = z.enum(["match", "related", "personal"]);
export type PromotionTier = z.infer<typeof PromotionTierSchema>;

/** What came of one slot (`marketplace.promotion_slots.outcome`). */
export const PromotionSlotOutcomeSchema = z.enum([
	...PromotionTierSchema.options,
	/** Nobody promotes anything relevant enough. */
	"no_supply",
	/** Something relevant is promoted, but this viewer's caps or the flight's daily ceiling hold it. */
	"held",
	/** Nothing may be promoted beside this search: it found nothing, or nothing close. */
	"suppressed",
]);
export type PromotionSlotOutcome = z.infer<typeof PromotionSlotOutcomeSchema>;
// #endregion

// #region Events
/** What a visitor did with a promoted card: saw it for a second, opened it, or asked not to see it. */
export const PromotionEventKindSchema = z.enum(["view", "click", "hide"]);
export type PromotionEventKind = z.infer<typeof PromotionEventKindSchema>;

/** The most events one beacon carries. */
export const PROMOTION_BATCH_MAX = 20;

/**
 * `POST /api/explore/promotions` — what happened to the promoted cards on a page. Each names its card by the
 * signed `token` the server put on it, so a browser can only report a card it was given.
 */
export const PromotionEventBatchSchema = z.object({
	/** This tab's anonymous key, as on the discovery events (`discoverySessionId`). */
	sessionId: z.string().min(8).max(64),
	events: z.array(z.object({
		token: z.string().min(1).max(1200),
		kind: PromotionEventKindSchema,
	})).min(1).max(PROMOTION_BATCH_MAX),
});
export type PromotionEventBatch = z.infer<typeof PromotionEventBatchSchema>;
// #endregion

// #region The viewer's choice
/** `GET /api/user/promotions` — whether a person's own activity may choose what is promoted to them. */
export const PromotionPreferenceSchema = z.object({
	/** Whether anybody's activity is used today; while it is not, there is nothing to choose. */
	offered: z.boolean(),
	/** The person's choice (`org.user_preferences.personalised_promotions`). */
	personalised: z.boolean(),
});
export type PromotionPreference = z.infer<typeof PromotionPreferenceSchema>;

/** `PATCH /api/user/promotions`. */
export const PromotionPreferenceInputSchema = z.object({ personalised: z.boolean() }).strict();
export type PromotionPreferenceInput = z.infer<typeof PromotionPreferenceInputSchema>;
// #endregion
