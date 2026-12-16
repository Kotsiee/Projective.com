import type { ListingPromotion, PromoteListingInput } from "@projective/types/catalogue";
import { ListingPromotionSchema } from "@projective/types/catalogue";
import { getUserClient } from "../../core/supabase.ts";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import type { ReadActor } from "../read-actor.ts";
import { type DoorError, refusalOf } from "./catalogue-refusals.ts";
import { ownedListing } from "./live-catalogue.ts";

/**
 * listing-promotion — a seller's promotions (Decisions #454, #764, #770): the ones their plan and Standing
 * include, clicks they buy, and the ones that pay only when they sell, through the `marketplace` promotion
 * doors (00001176) as the signed-in seller. Each door re-checks the listing's manager, what is free, the
 * price and the one-at-a-time rules itself, so a refusal from the database is the final word.
 */

type Result<T> = ServiceResult<T>;
type LiveActor = ReadActor & { accessToken: string };

/** The `PC409` refusals a promotion door names in its `HINT`, each the reason the control reads. */
const CONFLICTS: ReadonlySet<string> = new Set([
	"promotion_live",
	"promotion_not_live",
	"plan_wait",
	"earned_used",
	"cooldown",
	"quality",
	"surface_off",
	"funding_off",
	"price_changed",
]);

/** What a door's promotion-specific refusal means; the rest go through {@link refusalOf}. */
function promotionRefusal<T>(error: DoorError & { hint?: string | null }): Result<T> {
	const message = error.message.replace(/\s+/g, " ").trim();
	if (error.code === "PK402") return fail(402, { message, details: { reason: "entitlement" } });
	if (error.code === "PC409") {
		const reason = CONFLICTS.has(error.hint ?? "") ? error.hint! : "promotion_live";
		return fail(409, { message, details: { reason } });
	}
	if (error.code === "PF402") return fail(402, { message, details: { reason: "funds" } });
	if (error.code === "PG422") return fail(422, { message, details: { reason: "unpublished" } });
	return refusalOf(error);
}

interface FlightRow {
	placement_id: string;
	state: string;
	paused_reason: string | null;
	surface: string;
	allocation: string;
	starts_at: string;
	ends_at: string;
	clicks_quota: number | null;
	clicks_delivered: number;
	views: number;
	clicks: number;
	orders: number;
	price_per_click_cents: number | null;
	budget_cents: number | null;
	spend_cents: number;
	currency: string;
}

interface PromotionRow {
	entitled: boolean;
	subject: "user" | "team";
	published: boolean;
	surfaces: string[];
	paid:
		| { price_cents: number; currency: string; min_clicks: number; max_clicks: number }
		| null;
	sale_share: { commission_bp: number; within_days: number } | null;
	allocation: string | null;
	refusal: string | null;
	available_at: string | null;
	quality_ok: boolean;
	cooldown_until: string | null;
	included_clicks: number;
	max_days: number;
	earned: { per_quarter: number; used: number; renews_at: string };
	live: FlightRow | null;
	last: FlightRow | null;
	elsewhere: { slug: string | null; title: string; ends_at: string } | null;
}

function flightOf(row: FlightRow | null) {
	if (!row) return null;
	return {
		placementId: row.placement_id,
		state: row.state,
		pausedReason: row.paused_reason,
		surface: row.surface,
		allocation: row.allocation,
		startsAt: row.starts_at,
		endsAt: row.ends_at,
		clicksQuota: row.clicks_quota,
		clicksDelivered: row.clicks_delivered,
		views: row.views,
		clicks: row.clicks,
		orders: row.orders,
		pricePerClickMinor: row.price_per_click_cents,
		budgetMinor: row.budget_cents,
		spendMinor: row.spend_cents,
		currency: row.currency,
	};
}

function promotionOf(slug: string, row: PromotionRow): ListingPromotion {
	return ListingPromotionSchema.parse({
		id: slug,
		entitled: row.entitled,
		subject: row.subject,
		published: row.published,
		surfaces: row.surfaces,
		paid: row.paid
			? {
				priceMinor: row.paid.price_cents,
				currency: row.paid.currency,
				minClicks: row.paid.min_clicks,
				maxClicks: row.paid.max_clicks,
			}
			: null,
		saleShare: row.sale_share
			? { commissionBp: row.sale_share.commission_bp, withinDays: row.sale_share.within_days }
			: null,
		allocation: row.allocation,
		refusal: row.refusal,
		availableAt: row.available_at,
		qualityOk: row.quality_ok,
		cooldownUntil: row.cooldown_until,
		includedClicks: row.included_clicks,
		maxDays: row.max_days,
		earned: {
			perQuarter: row.earned.per_quarter,
			used: row.earned.used,
			renewsAt: row.earned.renews_at,
		},
		live: flightOf(row.live),
		last: flightOf(row.last),
		elsewhere: row.elsewhere
			? {
				slug: row.elsewhere.slug ?? "",
				title: row.elsewhere.title,
				endsAt: row.elsewhere.ends_at,
			}
			: null,
	});
}

async function listingUuid(slug: string, actor: LiveActor): Promise<string | null> {
	const listing = await ownedListing(getUserClient(actor.accessToken), slug, actor);
	return listing?.id ?? null;
}

const NOT_FOUND = "No such listing.";

/** What the Promote control shows for one listing the actor manages. */
export async function readListingPromotion(
	slug: string,
	actor: LiveActor,
): Promise<Result<{ promotion: ListingPromotion }>> {
	const id = await listingUuid(slug, actor);
	if (!id) return fail(404, { message: NOT_FOUND });
	const { data, error } = await getUserClient(actor.accessToken).schema("marketplace").rpc(
		"get_listing_promotion",
		{ p_listing: id },
	);
	if (error) return promotionRefusal(error);
	return ok({ promotion: promotionOf(slug, data as PromotionRow) });
}

/**
 * Start a flight on the chosen surface, funded as the seller chose, and answer with the state now stored: it
 * runs at once, or waits its turn when its niche has no room yet.
 */
export async function promoteListing(
	input: PromoteListingInput,
	actor: LiveActor,
): Promise<Result<{ promotion: ListingPromotion }>> {
	const id = await listingUuid(input.id, actor);
	if (!id) return fail(404, { message: NOT_FOUND });
	const { error } = await getUserClient(actor.accessToken).schema("marketplace").rpc(
		"promote_listing",
		{
			p_listing: id,
			p_surface: input.surface,
			p_funding: input.funding,
			p_clicks: input.clicks ?? null,
			p_price_cents: input.priceMinor ?? null,
		},
	);
	if (error) return promotionRefusal(error);
	const read = await readListingPromotion(input.id, actor);
	if (!read.ok || !read.data) return read;
	const queued = read.data.promotion.live?.state === "queued";
	return ok(read.data, {
		status: 201,
		message: queued ? "Promotion queued. It starts when there's room." : "Promotion started.",
	});
}

/** Stop the listing's queued, live or paused flight now, and answer with the state now stored. */
export async function stopListingPromotion(
	slug: string,
	actor: LiveActor,
): Promise<Result<{ promotion: ListingPromotion }>> {
	const id = await listingUuid(slug, actor);
	if (!id) return fail(404, { message: NOT_FOUND });
	const { error } = await getUserClient(actor.accessToken).schema("marketplace").rpc(
		"stop_listing_promotion",
		{ p_listing: id },
	);
	if (error) return promotionRefusal(error);
	const read = await readListingPromotion(slug, actor);
	if (!read.ok || !read.data) return read;
	return ok(read.data, { message: "Promotion stopped." });
}
