import { z } from "zod";
import { PromotionSlotOutcomeSchema, PromotionTierSchema } from "../explore/promotions.ts";

/**
 * Promoted placements, the seller's side (Decisions #454, #764, #770) — a separately labelled "Promoted" slot
 * on Explore, measured in qualified clicks whatever funds it: the seller's plan, their Standing, a budget
 * they set aside, or a share of what it sells. Organic ranking is never for sale: the slot sits at a fixed
 * position outside the ranked order and never moves an organic result.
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
 * `marketplace.promoted_placements.allocation` — what funds a flight: the plan's, one of the Standing rung's
 * for the quarter, clicks bought at the niche's posted price, or (`sale_share`, products only) a higher
 * commission on what it sells. A buyer sees the same label on all four.
 */
export const PlacementAllocationSchema = z.enum(["plan", "earned", "paid", "sale_share"]);
export type PlacementAllocation = z.infer<typeof PlacementAllocationSchema>;

/**
 * Where a flight stands (`marketplace.fn_promotion_state`): waiting for its niche to have room, running,
 * held, then finished because its clicks were delivered, its time ran out, or it was stopped.
 */
export const PromotionFlightStateSchema = z.enum([
	"queued",
	"live",
	"paused",
	"delivered",
	"ended",
	"stopped",
]);
export type PromotionFlightState = z.infer<typeof PromotionFlightStateSchema>;

/** Why a flight is paused: an abnormal click rate, or a budget a recovery shrank. */
export const PromotionPauseSchema = z.enum(["click_rate", "budget"]);
export type PromotionPause = z.infer<typeof PromotionPauseSchema>;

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
	niche: z.string().min(1).max(160),
	queued_at: z.string(),
	/** When the niche had room for it; `null` while it waits. */
	admitted_at: z.string().nullable(),
	paused_at: z.string().nullable(),
	paused_reason: PromotionPauseSchema.nullable(),
	/** The clicks it delivers before it ends; `null` for a `sale_share` flight, which only its time ends. */
	clicks_quota: z.number().int().positive().nullable(),
	clicks_delivered: z.number().nonnegative(),
	delivered_at: z.string().nullable(),
	price_per_click_cents: z.number().int().positive().nullable(),
	budget_cents: z.number().int().positive().nullable(),
	pot_id: z.string().uuid().nullable(),
	settled_at: z.string().nullable(),
	created_at: z.string(),
	updated_at: z.string(),
});
export type PromotedPlacementRow = z.infer<typeof PromotedPlacementRowSchema>;

/** The longest category a niche names. */
const NICHE_CATEGORY_MAX = 120;

/**
 * The niche a listing sells in, `<kind>:<category>`: the twin of `marketplace.fn_promotion_niche`, so a slot
 * the server counts and a flight the database admits are in the same niche.
 */
export function promotionNicheOf(
	kind: "service" | "product",
	category: string | null | undefined,
): string {
	const name = (category ?? "").trim().toLowerCase().slice(0, NICHE_CATEGORY_MAX);
	return `${kind}:${name || "other"}`;
}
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

/** How a seller pays: their plan or Standing, a budget of clicks, or a share of what it sells. */
export const PromotionFundingSchema = z.enum(["included", "paid", "sale_share"]);
export type PromotionFunding = z.infer<typeof PromotionFundingSchema>;

/** One flight as its seller sees it (`marketplace.fn_promotion_view`). */
export const ListingPromotionFlightSchema = z.object({
	placementId: z.string().uuid(),
	state: PromotionFlightStateSchema,
	pausedReason: PromotionPauseSchema.nullable(),
	surface: PromotionSurfaceSchema,
	allocation: PlacementAllocationSchema,
	startsAt: z.string(),
	endsAt: z.string(),
	clicksQuota: z.number().int().positive().nullable(),
	/** Qualified clicks so far; a click on a related search counts as half. */
	clicksDelivered: z.number().nonnegative(),
	views: z.number().int().nonnegative(),
	/** Every click, a guest's and a repeat included. */
	clicks: z.number().int().nonnegative(),
	/** Purchases of the listing within the attribution window of a click. */
	orders: z.number().int().nonnegative(),
	pricePerClickMinor: z.number().int().positive().nullable(),
	budgetMinor: z.number().int().positive().nullable(),
	spendMinor: z.number().int().nonnegative(),
	currency: z.string().regex(/^[A-Z]{3}$/),
});
export type ListingPromotionFlight = z.infer<typeof ListingPromotionFlightSchema>;

/** A flight of the seller's on another of their listings. */
export const ListingPromotionElsewhereSchema = z.object({
	slug: z.string(),
	title: z.string(),
	endsAt: z.string(),
});
export type ListingPromotionElsewhere = z.infer<typeof ListingPromotionElsewhereSchema>;

/** The promotions the seller's Standing gives them this calendar quarter, and how many have started. */
export const EarnedPromotionsSchema = z.object({
	perQuarter: z.number().int().nonnegative(),
	used: z.number().int().nonnegative(),
	/** The next quarter's first instant, when the count starts again. */
	renewsAt: z.string(),
});
export type EarnedPromotions = z.infer<typeof EarnedPromotionsSchema>;

/** Clicks for sale: the niche's posted price this week and how many one flight may buy. */
export const PaidPromotionOfferSchema = z.object({
	priceMinor: z.number().int().positive(),
	currency: z.string().regex(/^[A-Z]{3}$/),
	minClicks: z.number().int().positive(),
	maxClicks: z.number().int().positive(),
});
export type PaidPromotionOffer = z.infer<typeof PaidPromotionOfferSchema>;

/** A promotion that costs nothing unless it sells: the whole commission, and how long after a click. */
export const SaleShareOfferSchema = z.object({
	commissionBp: z.number().int().positive(),
	withinDays: z.number().int().positive(),
});
export type SaleShareOffer = z.infer<typeof SaleShareOfferSchema>;

/** What the /catalogue Promote control shows for one listing (`marketplace.get_listing_promotion`). */
export const ListingPromotionSchema = z.object({
	/** The listing's `svc-` / `prd-` slug. */
	id: z.string(),
	/** Whether the owning subject's plan holds `promoted_placement`. */
	entitled: z.boolean(),
	/** Whose plan and Standing: the team's for a team listing, else the person's. */
	subject: z.enum(["user", "team"]),
	published: z.boolean(),
	/** Where a promotion may run today. */
	surfaces: z.array(PromotionSurfaceSchema).min(1),
	/** `null` while clicks are not for sale. */
	paid: PaidPromotionOfferSchema.nullable(),
	/** `null` while it is not offered, and for anything but a product with a price. */
	saleShare: SaleShareOfferSchema.nullable(),
	/** What the next included promotion would spend; `null` when none is free, and `refusal` says why. */
	allocation: z.enum(["plan", "earned"]).nullable(),
	refusal: z.enum(["promotion_live", "plan_wait", "earned_used", "not_entitled"]).nullable(),
	/** When an included promotion is next free, for `plan_wait` and `earned_used`. */
	availableAt: z.string().nullable(),
	/** Whether the seller's delivery record is at the level promotions need. */
	qualityOk: z.boolean(),
	/** When this listing may be promoted again after its last promotion, while that is ahead. */
	cooldownUntil: z.string().nullable(),
	/** The clicks an included promotion delivers, and the longest any promotion runs. */
	includedClicks: z.number().int().positive(),
	maxDays: z.number().int().positive(),
	earned: EarnedPromotionsSchema,
	/** The listing's open flight: queued, live or paused. */
	live: ListingPromotionFlightSchema.nullable(),
	/** Its last finished one. */
	last: ListingPromotionFlightSchema.nullable(),
	elsewhere: ListingPromotionElsewhereSchema.nullable(),
});
export type ListingPromotion = z.infer<typeof ListingPromotionSchema>;

/** `POST /api/catalogue/promotion` — start a flight for the listing on a surface. */
export const PromoteListingInputSchema = z.object({
	id: z.string().min(1).max(64),
	surface: PromotionSurfaceSchema,
	funding: PromotionFundingSchema.default("included"),
	/** The clicks to buy, and the price each the seller was shown. `paid` only. */
	clicks: z.number().int().positive().max(10_000).optional(),
	priceMinor: z.number().int().positive().optional(),
}).refine((v) => v.funding !== "paid" || (v.clicks !== undefined && v.priceMinor !== undefined), {
	message: "Choose how many clicks to buy.",
	path: ["clicks"],
});
export type PromoteListingInput = z.infer<typeof PromoteListingInputSchema>;

/** What the control is able to do now, derived from a {@link ListingPromotion}. */
export type PromotionState =
	| { kind: "unpublished" }
	| { kind: "running"; flight: ListingPromotionFlight }
	| { kind: "quality" }
	| { kind: "cooldown"; until: string }
	| { kind: "available"; funding: PromotionFunding[]; earnedLeft: number }
	| { kind: "elsewhere"; elsewhere: ListingPromotionElsewhere }
	| { kind: "plan_wait"; availableAt: string }
	| { kind: "earned_used"; earned: EarnedPromotions }
	| { kind: "not_entitled"; subject: ListingPromotion["subject"] };

/**
 * The one state a promotion control renders, in priority order: an open flight always shows (so it can be
 * stopped even after a plan lapses), then what bars any promotion of this listing, then the offer while
 * there is one, then why none is free.
 */
export function promotionStateOf(p: ListingPromotion): PromotionState {
	if (p.live) return { kind: "running", flight: p.live };
	if (!p.published) return { kind: "unpublished" };
	if (!p.qualityOk) return { kind: "quality" };
	if (p.cooldownUntil) return { kind: "cooldown", until: p.cooldownUntil };
	const funding: PromotionFunding[] = [];
	if (p.allocation) funding.push("included");
	if (p.paid) funding.push("paid");
	if (p.saleShare) funding.push("sale_share");
	if (funding.length > 0) {
		return {
			kind: "available",
			funding,
			earnedLeft: Math.max(0, p.earned.perQuarter - p.earned.used),
		};
	}
	if (p.refusal === "plan_wait" && p.availableAt) {
		return { kind: "plan_wait", availableAt: p.availableAt };
	}
	if (p.elsewhere) return { kind: "elsewhere", elsewhere: p.elsewhere };
	if (p.refusal === "earned_used") return { kind: "earned_used", earned: p.earned };
	return { kind: "not_entitled", subject: p.subject };
}
// #endregion

// #region The operator's report
/** `/admin/promotions` (`marketplace.read_promotion_report`): counts only, never a person. */
export const PromotionReportSchema = z.object({
	as_of: z.string(),
	days: z.number().int().positive(),
	switches: z.object({ paid: z.boolean(), sale_share: z.boolean(), personal: z.boolean() }),
	slots: z.array(z.object({ outcome: PromotionSlotOutcomeSchema, slots: z.number() })),
	tiers: z.array(z.object({
		tier: PromotionTierSchema,
		views: z.number(),
		clicks: z.number(),
		hides: z.number(),
		orders: z.number(),
		/** The mean similarity of what was shown; `null` when only words matched. */
		similarity: z.number().nullable(),
	})),
	uncounted: z.array(z.object({
		reason: z.enum(["ended", "paused", "guest", "own", "repeat", "credited"]),
		clicks: z.number(),
	})),
	flights: z.array(z.object({
		allocation: PlacementAllocationSchema,
		state: PromotionFlightStateSchema,
		flights: z.number(),
		delivered: z.number(),
	})),
	niches: z.array(z.object({
		niche: z.string(),
		slots: z.number(),
		filled: z.number(),
		live: z.number(),
		queued: z.number(),
		price_cents: z.number(),
	})),
	charged: z.array(z.object({ currency: z.string(), amount_cents: z.number() })),
});
export type PromotionReport = z.infer<typeof PromotionReportSchema>;
// #endregion
