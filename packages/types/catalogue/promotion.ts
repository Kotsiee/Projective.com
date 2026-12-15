import { z } from "zod";

/**
 * Promoted placements (Decision #454) — a seller's separately labelled "Promoted" slot on Explore, given by
 * their plan or earned by their Standing (Decision #764). Organic ranking is never for sale: the slot sits
 * at a fixed position outside the ranked order and never moves an organic result.
 */

// #region The ledger row
/** `marketplace.promoted_placements.surface` — every inventory slot the ledger accepts. */
export const PlacementSurfaceSchema = z.enum(["explore_home", "explore_results", "view_rail"]);
export type PlacementSurface = z.infer<typeof PlacementSurfaceSchema>;

/** `marketplace.promoted_placements.entity_type`. */
export const PlacementEntityTypeSchema = z.enum([
	"service",
	"product",
	"freelancer",
	"team",
	"project",
]);
export type PlacementEntityType = z.infer<typeof PlacementEntityTypeSchema>;

/**
 * `marketplace.promoted_placements.allocation` — what a placement was spent from: the plan's one live slot, or
 * one of the Standing rung's placements for the quarter. A buyer sees the same label on both.
 */
export const PlacementAllocationSchema = z.enum(["plan", "earned"]);
export type PlacementAllocation = z.infer<typeof PlacementAllocationSchema>;

/** One `marketplace.promoted_placements` row. Written only by the `marketplace.*` promotion doors. */
export const PromotedPlacementRowSchema = z.object({
	id: z.string().uuid(),
	sponsor_user_id: z.string().uuid(),
	entity_type: PlacementEntityTypeSchema,
	entity_id: z.string().uuid(),
	surface: PlacementSurfaceSchema,
	starts_at: z.string(),
	ends_at: z.string(),
	cancelled_at: z.string().nullable(),
	spend_cents: z.number().int().nonnegative(),
	currency: z.string().regex(/^[A-Z]{3}$/),
	allocation: PlacementAllocationSchema,
	created_at: z.string(),
	updated_at: z.string(),
});
export type PromotedPlacementRow = z.infer<typeof PromotedPlacementRowSchema>;
// #endregion

// #region The seller's control
/** The surfaces a seller may promote a listing on (`marketplace.promote_listing`). */
export const PromotionSurfaceSchema = z.enum(["explore_home", "explore_results"]);
export type PromotionSurface = z.infer<typeof PromotionSurfaceSchema>;

/** The words a seller chooses a surface by. */
export const PROMOTION_SURFACE_LABEL: Record<PromotionSurface, string> = {
	explore_home: "Explore home",
	explore_results: "Search results",
};

/** A live placement on the listing the control is about. */
export const ListingPromotionLiveSchema = z.object({
	placementId: z.string().uuid(),
	surface: PromotionSurfaceSchema,
	startsAt: z.string(),
	endsAt: z.string(),
	allocation: PlacementAllocationSchema,
});
export type ListingPromotionLive = z.infer<typeof ListingPromotionLiveSchema>;

/** A live placement of the seller's on another of their listings. */
export const ListingPromotionElsewhereSchema = z.object({
	slug: z.string(),
	title: z.string(),
	endsAt: z.string(),
});
export type ListingPromotionElsewhere = z.infer<typeof ListingPromotionElsewhereSchema>;

/** The placements the seller's Standing gives them this calendar quarter, and how many have started. */
export const EarnedPromotionsSchema = z.object({
	perQuarter: z.number().int().nonnegative(),
	used: z.number().int().nonnegative(),
	/** The next quarter's first instant, when the count starts again. */
	renewsAt: z.string(),
});
export type EarnedPromotions = z.infer<typeof EarnedPromotionsSchema>;

/** What the /catalogue Promote control shows for one listing (`marketplace.get_listing_promotion`). */
export const ListingPromotionSchema = z.object({
	/** The listing's `svc-` / `prd-` slug. */
	id: z.string(),
	/** Whether the owning subject's plan holds `promoted_placement`. */
	entitled: z.boolean(),
	/** Whose plan and Standing: the team's for a team listing, else the person's. */
	subject: z.enum(["user", "team"]),
	published: z.boolean(),
	/** What the next promotion would spend; `null` when no slot is free. */
	allocation: PlacementAllocationSchema.nullable(),
	flightDays: z.number().int().positive(),
	earned: EarnedPromotionsSchema,
	live: ListingPromotionLiveSchema.nullable(),
	elsewhere: ListingPromotionElsewhereSchema.nullable(),
});
export type ListingPromotion = z.infer<typeof ListingPromotionSchema>;

/** `POST /api/catalogue/promotion` — start a flight for the listing on a surface. */
export const PromoteListingInputSchema = z.object({
	id: z.string().min(1).max(64),
	surface: PromotionSurfaceSchema,
});
export type PromoteListingInput = z.infer<typeof PromoteListingInputSchema>;

/** What the control is able to do now, derived from a {@link ListingPromotion}. */
export type PromotionState =
	| { kind: "unpublished" }
	| { kind: "not_entitled"; subject: ListingPromotion["subject"] }
	| { kind: "live"; live: ListingPromotionLive }
	| { kind: "elsewhere"; elsewhere: ListingPromotionElsewhere }
	| { kind: "earned_used"; earned: EarnedPromotions }
	| { kind: "available"; flightDays: number; allocation: PlacementAllocation; earnedLeft: number };

/**
 * The one state a promotion control renders, in priority order: a running flight always shows (so it
 * can be stopped even after a plan lapses), then the offer while a slot is free, then why none is.
 */
export function promotionStateOf(p: ListingPromotion): PromotionState {
	if (p.live) return { kind: "live", live: p.live };
	if (!p.published) return { kind: "unpublished" };
	if (p.allocation) {
		return {
			kind: "available",
			flightDays: p.flightDays,
			allocation: p.allocation,
			earnedLeft: Math.max(0, p.earned.perQuarter - p.earned.used),
		};
	}
	if (p.elsewhere) return { kind: "elsewhere", elsewhere: p.elsewhere };
	if (p.earned.perQuarter > 0) return { kind: "earned_used", earned: p.earned };
	return { kind: "not_entitled", subject: p.subject };
}
// #endregion
