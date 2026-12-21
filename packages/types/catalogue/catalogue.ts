import { z } from "zod";
import { ListingTakedownSchema } from "../ops/copyright.ts";
import { ExploreOwnerSchema, ServiceType, SkillRefSchema } from "../explore/items.ts";
import { EntityPricingSchema } from "../explore/view.ts";
import { INTAKE_FIELDS_MAX, IntakeFieldSchema, intakeListRefusal } from "../services/intake.ts";
import { CreateCategory } from "../org/standing.ts";
import { minStagePriceFor } from "../finance/fee.ts";
import { displayPrice } from "../finance/format.ts";
import { toMajorUnits, toMinorUnits } from "../finance/wallet.ts";
import { isSettlementCurrency, SETTLEMENT_CURRENCIES } from "../finance/fx.ts";
import { type FormArchetype, formArchetypeOf } from "./archetype.ts";
import { coverOf, ListingMediaSlotsSchema } from "./media.ts";
import {
	ListingAvailabilityBindingSchema,
	type ListingOffer,
	ListingOfferSchema,
} from "./offer.ts";
import { ListingSeoSchema, ListingTagsSchema } from "./seo.ts";
import { cheapestTicketPrice } from "./ticket-price.ts";

// Re-export the reused delivery-model enum so `@projective/types/catalogue` is self-sufficient for the
// service delivery model (the catalogue reuses `ServiceType` verbatim — never forked).
export { ServiceType } from "../explore/items.ts";

/**
 * catalogue — the Zod SSOT for the seller-side product & service management surface (`/catalogue` and
 * the per-item manage page `/catalogue/[id]`).
 *
 * This is the platform's FIRST write-oriented thin/fat surface: the read projections a seller browses
 * (the listing LIST + a single listing's editable detail + light analytics) plus the mutation payloads
 * that create / update / publish a listing. The fat `CatalogueBackendService` reads the seller's own
 * `catalogue.listings` under RLS and writes through the `catalogue.create_listing` /
 * `save_listing` / `set_listing_status` doors, which keep each listing and its product or service
 * blueprint in step in one transaction. A listing's address is its subject's slug (`svc-…`/`prd-…`),
 * the same one its public `/view/[id]` page uses.
 *
 * Pricing is NOT forked: the service delivery model reuses {@link ServiceType}, the display projection
 * reuses {@link EntityPricingSchema} (from the Entity View domain), and the numeric per-unit prices are
 * the same `ticketPrice`/`sessionPrice` fields the discovery `ServiceItem` carries. Only
 * enum/array/object/number/string/boolean primitives are used so the schema stays stable across Zod
 * majors (matching the sibling domains).
 */

// #region Kind + lifecycle
/** Whether a listing is a digital/physical **product** or a **service** offering. */
export const CatalogueKind = z.enum(["product", "service"]);
export type CatalogueKind = z.infer<typeof CatalogueKind>;

/**
 * A listing's lifecycle state. Nothing is ever hard-deleted (root CLAUDE.md §5) — a retired listing is
 * `archived`, never removed. `draft` is the pre-publish working state a create yields; `published` is
 * live on the marketplace; `paused` is temporarily delisted (recoverable); `archived` is retired.
 * These are presentation/visibility states of ONE listing entity, not a new lifecycle state-machine
 * (they do not gate escrow/stage transitions), so no `PRODUCT_MANAGEMENT.md` state-machine change.
 */
export const ListingStatus = z.enum(["draft", "published", "paused", "archived"]);
export type ListingStatus = z.infer<typeof ListingStatus>;

/** The type-segment filter the console + lane switch on (`?type=`). `all` = the combined catalogue. */
export const CatalogueTypeFilter = z.enum(["all", "product", "service"]);
export type CatalogueTypeFilter = z.infer<typeof CatalogueTypeFilter>;

/** The property the console sorts listings on. */
export const CatalogueSort = z.enum([
	"recent",
	"title",
	"best-selling",
	"views",
	"price",
	"rating",
	"status",
]);
export type CatalogueSort = z.infer<typeof CatalogueSort>;

/** Sort direction (the `SortControl` asc/desc toggle). */
export const CatalogueSortDir = z.enum(["asc", "desc"]);
export type CatalogueSortDir = z.infer<typeof CatalogueSortDir>;

/**
 * The window the console's KPI strip reports sales over. The figures are COUNTED for the window from
 * completed orders — never a 30-day figure scaled up or down, which would print a number nobody sold.
 */
export const CataloguePeriod = z.enum(["7d", "30d", "90d"]);
export type CataloguePeriod = z.infer<typeof CataloguePeriod>;

/** The days a {@link CataloguePeriod} spans. */
export function periodDays(period: CataloguePeriod): number {
	return period === "7d" ? 7 : period === "90d" ? 90 : 30;
}

/** The analytics window: every {@link CataloguePeriod} plus a trailing twelve months. */
export const AnalyticsPeriod = z.enum([...CataloguePeriod.options, "12m"]);
export type AnalyticsPeriod = z.infer<typeof AnalyticsPeriod>;

/** The days an {@link AnalyticsPeriod} spans. */
export function analyticsPeriodDays(period: AnalyticsPeriod): number {
	return period === "12m" ? 365 : periodDays(period);
}

/**
 * The direction a sort key reads most naturally in first. Magnitudes open at their largest (newest,
 * best-selling, most-viewed, highest-rated); a name and a lifecycle read forwards.
 */
export function defaultSortDir(sort: CatalogueSort): CatalogueSortDir {
	return sort === "recent" || sort === "best-selling" || sort === "views" || sort === "rating"
		? "desc"
		: "asc";
}
// #endregion

// #region Metrics (light inline analytics)
/**
 * The light per-listing analytics shown inline on the owner card + rolled up into the console's KPI
 * strip. Deliberately shallow — a few counters — the deep analytics dashboard is a separate future
 * surface (the console links out to it, it is not built here).
 */
export const ListingMetricsSchema = z.object({
	/**
	 * Lifetime views — the listing's own counter. There is no per-day view record, so this is never
	 * presented as a figure for a window.
	 */
	views: z.number().int().min(0),
	/** Completed orders and bookings (confirmed or invoiced) to date. */
	orders: z.number().int().min(0),
	/** Gross from those orders, in the listing's own currency (whole units). */
	revenue: z.number().min(0),
	/** Pre-formatted revenue label ("$1,240") so SSR and the client render identically. */
	revenueLabel: z.string().max(24),
	/** Average review score (0–5); `0` when there are no reviews yet. */
	avgRating: z.number().min(0).max(5),
	/** Number of reviews behind {@link avgRating}. */
	ratingCount: z.number().int().min(0),
	/** Reserved for a per-listing series; empty until one is recorded. */
	trend: z.array(z.number()).max(24),
});
export type ListingMetrics = z.infer<typeof ListingMetricsSchema>;
// #endregion

// #region Listing summary (list row / card)
/**
 * A listing's currency: one of the currencies Projective settles in (Decision #423 (B); FA C11), the
 * set DB9's trigger `trg_listings_settlement_currency` (`org.trg_settlement_currency`) holds every
 * listing row to.
 */
const listingCurrency = z.string().regex(/^[A-Z]{3}$/).refine(isSettlementCurrency, {
	message: `Price in a currency Projective settles in: ${SETTLEMENT_CURRENCIES.join(", ")}.`,
});

/**
 * One listing row in the console grid/table + the lane list. The `price` is the resolved display
 * projection (reusing {@link EntityPricingSchema}); the editable numeric config lives on
 * {@link ListingDetailSchema}. `needsAttention` flags a listing that wants the seller's eye (e.g. a
 * long-idle draft, or a published listing missing media) — surfaced iconographically, never as prose.
 */
export const ListingSummarySchema = z.object({
	id: z.string().min(1).max(120),
	/** The acting seller's `@handle` this listing is owned by (handle-scoped, RLS's eventual subject). */
	ownerId: z.string().max(40),
	kind: CatalogueKind,
	/** The service delivery model (services only); `null` for products. */
	serviceType: ServiceType.nullable(),
	title: z.string().min(1).max(200),
	category: z.string().max(80),
	status: ListingStatus,
	/** The ISO-4217 currency the listing is priced (and charged) in: a settlement currency. */
	currency: listingCurrency.default("USD"),
	/** Cover thumbnail (the first media asset); `null` → the card renders a kind glyph. */
	cover: z.string().max(600).nullable(),
	/** The resolved display price block (fixed / pipeline range / per-session). */
	price: EntityPricingSchema,
	metrics: ListingMetricsSchema,
	/** ISO last-edited timestamp — the default `recent` sort key. */
	updatedAt: z.string(),
	/** ISO time the listing first went live, else when it was created — the discovery "Newest" key. */
	listedAt: z.string().optional(),
	/** Pre-formatted last-edited label ("Edited 2 days ago"). */
	updatedLabel: z.string().max(40),
	/** Whether the listing carries a promoted/sponsored placement. */
	promoted: z.boolean(),
	/** Whether the listing needs the seller's attention (idle draft / missing media / etc.). */
	needsAttention: z.boolean(),
	/**
	 * Whether the viewer may hard-delete it: they created it and no buyer has engaged with it
	 * (`catalogue.get_listing_engagement`, Decision #221). Otherwise it can only be archived.
	 */
	deletable: z.boolean().default(false),
});
export type ListingSummary = z.infer<typeof ListingSummarySchema>;
// #endregion

// #region Editable body
const PRICE_BELOW_ZERO = "Enter a price of 0 or more.";
const SEATS_OUT_OF_RANGE = "Enter between 1 and 500 seats.";
const REVISIONS_OUT_OF_RANGE = "Enter between 0 and 99 revisions.";

/**
 * The editable per-unit pricing config. Reuses the discovery `ServiceItem`'s numeric fields verbatim —
 * `amount` is the fixed engagement fee (One-Off / Direct Deliverable / product), `ticketPrice` the
 * per-ticket standard for a **Pipeline** (the card renders a 0.5×–2.0× range around it), `sessionPrice`
 * the per-slot fee for a **Session** / **Group Session**. The display projection is derived by
 * {@link resolveListingPricing}, mirroring the Entity View `servicePricing` helper so a listing agrees
 * with the card + `/view/[id]` it links to.
 */
export const ListingPricingSchema = z.object({
	amount: z.number().min(0, PRICE_BELOW_ZERO),
	ticketPrice: z.number().min(0, PRICE_BELOW_ZERO).nullable(),
	sessionPrice: z.number().min(0, PRICE_BELOW_ZERO).nullable(),
	/** Group Session only — attendee cap per session (drives the `$X / seat` presentation). */
	seatsPerSession: z.number().int().min(1, SEATS_OUT_OF_RANGE).max(500, SEATS_OUT_OF_RANGE)
		.nullable(),
	/**
	 * Revision rounds included at no extra cost, **per stage** — the seller's own commitment, mirrored
	 * from the discovery `ServiceItem` field of the same name so the manage page edits the value the
	 * `/view` stage ledger renders rather than a second copy of it.
	 *
	 * `null` means the seller has not declared one and the corpus default applies; `0` is the distinct
	 * claim that no rounds are included.
	 */
	freeRevisions: z.number().int().min(0, REVISIONS_OUT_OF_RANGE).max(99, REVISIONS_OUT_OF_RANGE)
		.nullable(),
	/**
	 * The per-round cost once the free allowance is spent, in the listing's currency. `0` means further
	 * rounds are free — a real offer, and not the same as `null`, which means nothing was priced. `0` is
	 * how the editor's **Unlimited revisions** is stored ({@link revisionsUnlimited}); a positive price
	 * is at most half the price it revises ({@link revisionPriceRefusal}, Decision #525).
	 */
	extraRevisionPrice: z.number().min(0, PRICE_BELOW_ZERO).nullable(),
});
export type ListingPricing = z.infer<typeof ListingPricingSchema>;

/**
 * A single listing's full editable detail — the summary plus the deep body the item workspace edits:
 * the rich description, the six-slot media showcase, taxonomy (CREATE category + skills + search
 * tags), the pricing config, the archetype's offer, SEO overrides, the session availability binding,
 * and collection membership. `owner` is resolved for the live card (the REAL `ServiceCard` /
 * `ProductCard`). It is the READ projection the workspace seeds from and the WRITE target updates
 * fold into; `updatedAt` doubles as the optimistic-concurrency token an update echoes back.
 */
export const ListingDetailSchema = ListingSummarySchema.extend({
	/** The owner attribution the live preview card renders (resolved server-side). */
	owner: ExploreOwnerSchema,
	/** Rich description (semantic HTML from the editor). */
	description: z.string().max(20000),
	/** Plain-text description snippet (the card/summary blurb + SEO). */
	descriptionText: z.string().max(4000),
	/** The media showcase: up to six file-backed slots, slot 1 the cover still. */
	media: ListingMediaSlotsSchema,
	skills: z.array(SkillRefSchema).max(24),
	/** Search tags (indexed for search and embeddings). */
	tags: ListingTagsSchema,
	/** The listing's CREATE category (`org.create_category`); `null` until chosen. */
	createCategory: CreateCategory.nullable(),
	pricing: ListingPricingSchema,
	/** Turnaround / delivery label ("5-day delivery", "60-minute session"). */
	delivery: z.string().max(120),
	/** What is sold, shaped by the listing's form archetype. */
	offer: ListingOfferSchema,
	/** Search-result overrides; empty fields fall back to the title and description. */
	seo: ListingSeoSchema,
	/** Which availability preset bookings use (Session / Group Session only); `null` otherwise. */
	availabilityBinding: ListingAvailabilityBindingSchema.nullable(),
	/** Collections/bundles this listing belongs to (names). */
	collections: z.array(z.string().max(80)).max(24),
	/**
	 * The seller's own intake — the questions a buyer answers in the Service Detail modal on the way
	 * to purchase (`marketplace.service_blueprints.intake_fields`, Decision #108). Edited here, read
	 * on `/view/[id]` as `ServiceView.intake` through the SAME `IntakeFieldSchema`, and enforced on
	 * every booking write by `intakeRefusal`. A product carries none.
	 */
	intake: z.array(IntakeFieldSchema).max(INTAKE_FIELDS_MAX).default([]),
	/** A product's masonry cell weight on discovery (`catalogue.products.span`); 1 for a service. */
	span: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(1),
	/**
	 * When the listing first went live, kept through a pause, an archive and a restore to draft;
	 * `null` while it never has. Once set, the currency is fixed ({@link hasBeenPublished}); the
	 * buyer questions stay editable (Decision #780).
	 */
	publishedAt: z.string().nullable().default(null),
	/**
	 * An operator's takedown hold on a copyright claim (MARKETPLACE SC8, Decision #496 (B)): the
	 * listing is paused and cannot be published until a reviewer lifts it. `null` with no hold.
	 */
	takedown: ListingTakedownSchema.nullable().default(null),
});
export type ListingDetail = z.infer<typeof ListingDetailSchema>;
// #endregion

// #region Revision and delivery-model rules (Decision #525)
/** Why a positive extra-round price is refused. */
export const EXTRA_REVISION_CAP_MESSAGE =
	"An extra revision round can cost at most half the price.";

/** Why an extra-round price is refused before the listing has a price to halve. */
export const EXTRA_REVISION_UNPRICED_MESSAGE =
	"Set the price before pricing an extra revision round.";

/** Why a Direct Deliverable's offer is refused when it carries milestones. */
export const DIRECT_DELIVERABLE_MILESTONES_MESSAGE =
	"A Direct Deliverable is one piece of work, delivered once, so it has no milestones.";

/**
 * Whether the allowance is unlimited: further rounds cost nothing, so the free count no longer
 * matters. The same reading `revisionAllowanceKind` gives the `/view` ledger and the one the stage
 * instantiation copies (`extra_revision_price_cents = 0`).
 */
export function revisionsUnlimited(pricing: Pick<ListingPricing, "extraRevisionPrice">): boolean {
	return pricing.extraRevisionPrice === 0;
}

/**
 * The price a revision round revises, in whole units: a Pipeline's baseline ticket, a One-Off's or a
 * Direct Deliverable's fee. Archetype `null` takes the larger of the two (the archetype-blind check a
 * patch can make on its own). `null` when there is no price yet, or the archetype sells no revisions.
 */
export function revisionBasePrice(
	pricing: Pick<ListingPricing, "amount" | "ticketPrice">,
	archetype: FormArchetype | null,
): number | null {
	if (archetype === "pipeline") return pricing.ticketPrice;
	if (archetype === "one_off") return pricing.amount > 0 ? pricing.amount : null;
	if (archetype !== null) return null;
	const base = Math.max(pricing.amount, pricing.ticketPrice ?? 0);
	return base > 0 ? base : null;
}

/**
 * The most one extra round may cost, in whole units: half the price it revises, floored to the
 * currency's minor unit (`floor(baseMinor / 2)`). `null` while there is no price to halve.
 */
export function extraRevisionCap(
	pricing: Pick<ListingPricing, "amount" | "ticketPrice">,
	archetype: FormArchetype | null,
	currency: string,
): number | null {
	const base = toMinorUnits(revisionBasePrice(pricing, archetype), currency);
	return base === null || base <= 0 ? null : toMajorUnits(Math.floor(base / 2), currency);
}

/** Whether a form archetype sells revision rounds (a One-Off, a Direct Deliverable, a Pipeline). */
export function sellsRevisions(archetype: FormArchetype): boolean {
	return archetype === "one_off" || archetype === "pipeline";
}

/**
 * Why the extra-round price cannot be saved, or `null`. Unpriced (`null`) and free (`0`, unlimited)
 * always save; a positive price needs a price to revise and may be at most half of it. An archetype
 * that sells no revisions is not judged. Checked by the Pricing section, the update schema,
 * `CatalogueBackendService` and `catalogue.save_listing`.
 */
export function revisionPriceRefusal(
	pricing: Pick<ListingPricing, "amount" | "ticketPrice" | "extraRevisionPrice">,
	archetype: FormArchetype | null,
	currency: string,
): string | null {
	if (archetype !== null && !sellsRevisions(archetype)) return null;
	const extra = toMinorUnits(pricing.extraRevisionPrice, currency);
	if (extra === null || extra === 0) return null;
	const base = toMinorUnits(revisionBasePrice(pricing, archetype), currency);
	if (base === null || base <= 0) return EXTRA_REVISION_UNPRICED_MESSAGE;
	return extra > Math.floor(base / 2) ? EXTRA_REVISION_CAP_MESSAGE : null;
}

/**
 * Why an offer does not fit its delivery model, or `null`. A Direct Deliverable shares the One-Off
 * form but instantiates as one Delivery stage (`instantiate_service_blueprint`), so milestones on it
 * would promise checkpoints the buyer never gets.
 */
export function offerModelRefusal(
	offer: ListingOffer,
	serviceType: ServiceType | null,
): string | null {
	if (
		serviceType === "Direct Deliverable" && offer.archetype === "one_off" &&
		offer.milestones.length > 0
	) {
		return DIRECT_DELIVERABLE_MILESTONES_MESSAGE;
	}
	return null;
}
// #endregion

// #region List params + page
/** The console/lane list query. */
export const CatalogueListParamsSchema = z.object({
	/** Type segment — `all` (default) / `product` / `service`. */
	type: CatalogueTypeFilter.optional(),
	/** Restrict to these lifecycle states (the lane's status facet); absent or empty = every state. */
	status: z.array(ListingStatus).max(ListingStatus.options.length).optional(),
	/** Restrict services to these delivery models; absent or empty = every model. */
	model: z.array(ServiceType).max(ServiceType.options.length).optional(),
	/** Restrict to these CREATE categories (the console's `?category=` facet). */
	createCategory: z.array(CreateCategory).max(CreateCategory.options.length).optional(),
	/** Free-text search over title + category + tags. */
	search: z.string().max(160).optional(),
	sort: CatalogueSort.optional(),
	dir: CatalogueSortDir.optional(),
	/** The window the header rollups cover (default `30d`) — the Analytics canvas's own window. */
	period: AnalyticsPeriod.optional(),
	/** Icon-only quick filters — needs-attention / promoted / best-selling. */
	needsAttention: z.boolean().optional(),
	promoted: z.boolean().optional(),
	/** Only listings that have sold at least once. */
	bestSelling: z.boolean().optional(),
	/** Opaque paging cursor (the id of the last item of the previous page). */
	cursor: z.string().max(120).nullable().optional(),
	limit: z.number().int().min(1).max(200).optional(),
});
export type CatalogueListParams = z.infer<typeof CatalogueListParamsSchema>;

/**
 * The console header's rollup sentence (`CatalogueRollups`), over the WHOLE catalogue in the active
 * type segment, not the page. The sales figures are NOT a second definition: they are the gross,
 * orders and conversion tiles of the Analytics read (`CatalogueAnalyticsBackendService`) for the same
 * scope and window, copied by `headlineOf` — the same rollups, the same window ending on the last
 * rolled-up day (today excluded), the same `rateOrNull` threshold.
 */
export const CatalogueStatsSchema = z.object({
	/** Published (live) listings. */
	activeListings: z.number().int().min(0),
	/** Every non-archived listing. */
	totalListings: z.number().int().min(0),
	/** Lifetime views across the listings (a counter — never a windowed figure). */
	views: z.number().int().min(0),
	/** The window {@link orders}, {@link revenue} and {@link conversion} were counted over. */
	period: AnalyticsPeriod.default("30d"),
	/** The last rolled-up day (`YYYY-MM-DD`, UTC) the window ends on; `null` before any read. */
	asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
	/** The Orders tile: orders and bookings inside the window. */
	orders: z.number().int().min(0),
	/** The Gross volume tile, whole units of the read's currency. */
	revenue: z.number().min(0),
	/** The Gross volume tile's figure as printed ("$4,820"). */
	revenueLabel: z.string().max(32),
	/** The Gross volume tile's signed % change against the previous window; `null` with no base. */
	revenueChange: z.number().nullable().default(null),
	/** The Conversion tile: orders ÷ views, `null` below `RATE_MIN_DENOMINATOR` views. */
	conversion: z.number().min(0).nullable().default(null),
	avgRating: z.number().min(0).max(5),
});
export type CatalogueStats = z.infer<typeof CatalogueStatsSchema>;

/** Listings per lifecycle status across the whole catalogue — the lane's status facet counts. */
export const CatalogueStatusCountsSchema = z.object({
	draft: z.number().int().min(0),
	published: z.number().int().min(0),
	paused: z.number().int().min(0),
	archived: z.number().int().min(0),
});
export type CatalogueStatusCounts = z.infer<typeof CatalogueStatusCountsSchema>;

const FacetCount = z.number().int().min(0);

/**
 * Listings per delivery model, CREATE category and highlight across the whole catalogue — the lane's
 * remaining facet counts. An absent key is zero.
 */
export const CatalogueFacetCountsSchema = z.object({
	model: z.partialRecord(ServiceType, FacetCount).default({}),
	create: z.partialRecord(CreateCategory, FacetCount).default({}),
	needsAttention: FacetCount.default(0),
	promoted: FacetCount.default(0),
	bestSelling: FacetCount.default(0),
});
export type CatalogueFacetCounts = z.infer<typeof CatalogueFacetCountsSchema>;

/** No listings in any facet. */
export const EMPTY_FACET_COUNTS: CatalogueFacetCounts = {
	model: {},
	create: {},
	needsAttention: 0,
	promoted: 0,
	bestSelling: 0,
};

/** A page of listings plus the rolled-up stats + facet counts + acting-seller identity. */
export const CataloguePageSchema = z.object({
	items: z.array(ListingSummarySchema),
	hasMore: z.boolean(),
	nextCursor: z.string().max(120).nullable(),
	/** Total matched across all pages (drives the "N listings" caption). */
	total: z.number().int().min(0),
	statusCounts: CatalogueStatusCountsSchema,
	facetCounts: CatalogueFacetCountsSchema.default(EMPTY_FACET_COUNTS),
	stats: CatalogueStatsSchema,
	/** The acting seller's `@handle` — the eventual RLS subject; chrome-only today. */
	viewerId: z.string().max(40),
});
export type CataloguePage = z.infer<typeof CataloguePageSchema>;
// #endregion

// #region Mutation payloads
/** What a listing with no title is told: by the create modal, the Edit page and both write routes. */
export const LISTING_TITLE_REQUIRED = "Please enter a title for your listing.";
/** The most characters a listing's title takes. */
export const LISTING_TITLE_MAX = 200;

/** A title a person can read: at least one character that is not a space. */
const ListingTitle = z.string().regex(/\S/, LISTING_TITLE_REQUIRED).max(
	LISTING_TITLE_MAX,
	`Keep the title to ${LISTING_TITLE_MAX} characters or fewer.`,
);

/**
 * The Create-Listing payload — the lightweight modal's minimal fields. `serviceType` is required when
 * `kind === "service"` (the delivery model must be chosen up front); products carry no delivery model.
 * A create yields a Draft and routes to `/catalogue/[id]` for the deep edit.
 */
export const CreateListingInputSchema = z.object({
	title: ListingTitle,
	kind: CatalogueKind,
	/** Required for services; omitted for products. */
	serviceType: ServiceType.optional(),
	/** The CREATE category, when chosen up front. */
	createCategory: CreateCategory.optional(),
	/** The ISO-4217 currency to price in (a settlement currency); the seller's default when omitted. */
	currency: listingCurrency.optional(),
}).refine((v) => v.kind !== "service" || !!v.serviceType, {
	message: "Pick a delivery model.",
	path: ["serviceType"],
});
export type CreateListingInput = z.infer<typeof CreateListingInputSchema>;

/**
 * The Update-Listing payload — a partial patch over the editable body (every field optional but `id`
 * and `expectedUpdatedAt`). Media and the availability binding are not here: each has its own route.
 * `expectedUpdatedAt` is the `updatedAt` the editor last read; a stale one is refused (409) rather
 * than silently overwriting another tab's save.
 */
export const UpdateListingInputSchema = z.object({
	id: z.string().min(1).max(120),
	expectedUpdatedAt: z.string().min(1).max(40),
	title: ListingTitle.optional(),
	category: z.string().max(80).optional(),
	createCategory: CreateCategory.nullable().optional(),
	serviceType: ServiceType.optional(),
	description: z.string().max(20000, "This description is too long. Shorten it to save.")
		.optional(),
	descriptionText: z.string().max(4000).optional(),
	skills: z.array(SkillRefSchema).max(24, "Add up to 24 skills.").optional(),
	tags: ListingTagsSchema.optional(),
	pricing: ListingPricingSchema.optional(),
	delivery: z.string().max(120, "Keep the delivery time to 120 characters or fewer.").optional(),
	offer: ListingOfferSchema.optional(),
	seo: ListingSeoSchema.optional(),
	collections: z.array(z.string().max(80)).max(24, "A listing can sit in up to 24 collections.")
		.optional(),
	/** The ISO-4217 currency to price in (a settlement currency); refused once the listing has been published. */
	currency: listingCurrency.optional(),
	/** The intake field list, replaced wholesale (order is meaning). */
	intake: z.array(IntakeFieldSchema).max(
		INTAKE_FIELDS_MAX,
		`Ask up to ${INTAKE_FIELDS_MAX} questions.`,
	).optional(),
}).refine((p) => p.currency === undefined || p.pricing !== undefined, {
	message: "A currency change carries the prices it re-states.",
	path: ["pricing"],
}).refine((p) => p.intake === undefined || intakeListRefusal(p.intake) === null, {
	message: "A follow-up question must follow a yes/no or choice question above it.",
	path: ["intake"],
}).refine(
	(p) =>
		p.pricing === undefined || revisionPriceRefusal(p.pricing, null, p.currency ?? "USD") === null,
	{ message: EXTRA_REVISION_CAP_MESSAGE, path: ["pricing", "extraRevisionPrice"] },
).refine(
	(p) =>
		p.offer === undefined || p.serviceType === undefined ||
		offerModelRefusal(p.offer, p.serviceType) === null,
	{ message: DIRECT_DELIVERABLE_MILESTONES_MESSAGE, path: ["offer", "milestones"] },
);
export type UpdateListingInput = z.infer<typeof UpdateListingInputSchema>;

/** The Set-Status payload — the lifecycle transition (publish / pause / archive / restore). */
export const SetListingStatusInputSchema = z.object({
	id: z.string().min(1).max(120),
	status: ListingStatus,
});
export type SetListingStatusInput = z.infer<typeof SetListingStatusInputSchema>;

/** The Publish payload (a Set-Status to `published`, isolated so the publish gate is explicit). */
export const PublishListingInputSchema = z.object({
	id: z.string().min(1).max(120),
});
export type PublishListingInput = z.infer<typeof PublishListingInputSchema>;

/** The Duplicate payload (`POST /api/catalogue/duplicate`) — the listing to copy as a new draft. */
export const DuplicateListingInputSchema = z.object({
	id: z.string().min(1).max(120),
});
export type DuplicateListingInput = z.infer<typeof DuplicateListingInputSchema>;
// #endregion

// #region Pure helpers (shared client + server — no fork)
/**
 * `$1,240` / `£1,240` — a whole-unit price in its own currency. A fixed `en-US` locale, so the server
 * render and the client refetch print the same string; an unknown code falls back to `GBP 1,240` rather
 * than borrowing another currency's symbol.
 */
export function money(n: number, currency = "USD"): string {
	const r = Math.round(n);
	try {
		return new Intl.NumberFormat("en-US", {
			style: "currency",
			currency: currency.toUpperCase(),
			maximumFractionDigits: 0,
			minimumFractionDigits: 0,
		}).format(r);
	} catch {
		return `${currency.toUpperCase()} ${r.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
	}
}

/**
 * Resolve a listing's display price projection from its editable pricing config. Mirrors the Entity
 * View `servicePricing` helper (Decision #41/#45) so a catalogue card and the public `/view/[id]` show
 * the SAME figure: a **Pipeline** renders its cheapest stage's price per ticket, "From" when the stages differ, a **Session** `$X / session`, a **Group Session**
 * `$X / seat`, everything else the fixed `amount` — each in the listing's currency.
 * Pure — used by the console list and the manage-page preview.
 */
export function resolveListingPricing(
	input: {
		kind: CatalogueKind;
		serviceType: ServiceType | null;
		pricing: ListingPricing;
		currency?: string;
		/** A session listing sold by the hour (`SessionOffer.pricingUnit`, SC10); absent = per session. */
		perHour?: boolean;
		/** A Pipeline's stages at their own prices, in minor units; `null` takes the baseline ticket. */
		stagePrices?: readonly (number | null)[];
	},
): z.infer<typeof EntityPricingSchema> {
	const { kind, serviceType, pricing } = input;
	const currency = input.currency ?? "USD";
	if (kind === "service" && serviceType === "Pipeline" && pricing.ticketPrice) {
		const baseline = toMinorUnits(pricing.ticketPrice, currency);
		const { minor, varies } = cheapestTicketPrice(input.stagePrices ?? [], baseline);
		const price = money(toMajorUnits(minor, currency) ?? pricing.ticketPrice, currency);
		return {
			mode: "pipeline",
			display: varies ? `From ${price}` : price,
			caption: "per ticket",
		};
	}
	if (kind === "service" && serviceType === "Session" && pricing.sessionPrice) {
		return {
			mode: "session",
			display: money(pricing.sessionPrice, currency),
			caption: input.perHour ? "per hour" : "per session",
		};
	}
	if (kind === "service" && serviceType === "Group Session" && pricing.sessionPrice) {
		return {
			mode: "session",
			display: money(pricing.sessionPrice, currency),
			caption: input.perHour ? "per seat, per hour" : "per seat",
		};
	}
	if (pricing.amount > 0) return { mode: "fixed", display: money(pricing.amount, currency) };
	return { mode: "quote", display: "Set a price" };
}

/** The outcome of the publish-gate check — what (if anything) still blocks going live. */
export interface PublishReadiness {
	ready: boolean;
	/** Short imperatives naming what is missing, in page order (`["Add a title", "Set a price"]`). */
	missing: string[];
}

/** Facts the gate needs that a {@link ListingDetail} does not carry. */
export interface PublishReadinessContext {
	/**
	 * Bookable windows the bound availability preset yields in the next 30 days. `undefined` when not
	 * evaluated (the client before a preview), which skips that check rather than failing it.
	 */
	upcomingWindows?: number;
}

/**
 * Whether a listing has ever been live. From then on its currency is fixed (orders, payouts and
 * analytics are recorded in it), even after it is paused, archived or restored to draft.
 * `save_listing` holds the same line on `published_at`. Its buyer questions stay editable; a version
 * buyers answered is kept in `marketplace.intake_revisions` (Decision #780).
 */
export function hasBeenPublished(listing: Pick<ListingDetail, "publishedAt">): boolean {
	return listing.publishedAt !== null;
}

/**
 * Whether a service is priced below what work can be funded at (`min_stage_price_minor`, Decision #764), so
 * nobody could buy it: a fixed price, a session or a seat at its own figure, a Pipeline at its
 * ticket price. A listing sold by the hour is priced by its sittings' lengths, which checkout judges.
 */
function belowLowestPrice(detail: ListingDetail): boolean {
	if (detail.kind !== "service") return false;
	const { currency, offer, pricing } = detail;
	const perHour = (offer.archetype === "session" || offer.archetype === "cohort") &&
		offer.pricingUnit === "per_hour";
	if (perHour) return false;
	const major = detail.serviceType === "Pipeline"
		? pricing.ticketPrice
		: detail.serviceType === "Session" || detail.serviceType === "Group Session"
		? pricing.sessionPrice
		: pricing.amount;
	const minor = toMinorUnits(major, currency);
	if (minor === null) return false;
	return minor < (minStagePriceFor(currency) ?? 0);
}

/**
 * The publish gate. A listing goes live only with a title (which the SEO title falls back to), a
 * still in cover slot 1, a price the card can show and work can be funded at, and its archetype's minimum: a Pipeline needs a
 * stage, a product a library file to deliver (MK-60), and a Session or Group Session needs
 * availability with a window in the next 30 days. What is missing is listed in the Edit page's order
 * (Decision #525).
 * Shared by the client (to explain what is missing) and the server (defence in depth on every
 * status write).
 */
export function publishReadiness(
	detail: ListingDetail,
	context: PublishReadinessContext = {},
): PublishReadiness {
	const missing: string[] = [];
	const archetype = formArchetypeOf(detail.kind, detail.serviceType);
	if (!detail.title.trim()) missing.push("Add a title");
	if (detail.kind === "service" && !detail.serviceType) missing.push("Choose a delivery model");
	const stages = detail.offer.archetype === "pipeline" ? detail.offer.stages : [];
	if (archetype === "pipeline" && stages.length === 0) missing.push("Add at least one stage");
	const files = detail.offer.archetype === "product" ? detail.offer.attachments : [];
	if (archetype === "product" && !files.some((f) => f.fileId)) {
		missing.push("Attach a file to deliver");
	}
	const price = resolveListingPricing({
		kind: detail.kind,
		serviceType: detail.serviceType,
		pricing: detail.pricing,
		currency: detail.currency,
	});
	if (price.mode === "quote") missing.push("Set a price");
	else if (belowLowestPrice(detail)) {
		const lowest = minStagePriceFor(detail.currency) ?? 0;
		missing.push(`Raise the price to at least ${displayPrice(lowest, detail.currency)}`);
	}
	if (archetype === "session" || archetype === "cohort") {
		const noWindows = context.upcomingWindows === 0;
		if (!detail.availabilityBinding) missing.push("Choose availability");
		else if (noWindows) missing.push("Open a bookable time in the next 30 days");
	}
	if (!coverOf(detail.media)) missing.push("Add a cover image");
	return { ready: missing.length === 0, missing };
}
// #endregion
