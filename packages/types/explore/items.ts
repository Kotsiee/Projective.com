import { z } from "zod";
import { ImagePlaceholderSchema } from "../files/metadata.ts";
import { MediaDimensionsSchema, showcaseAspectOf } from "../files/aspect.ts";
import type { ShowcaseAspect } from "../files/aspect.ts";
import { VerificationStampSchema } from "../org/standing.ts";
import { toMajorUnits, toMinorUnits } from "../finance/wallet.ts";
import { pipelineRange } from "../projects/board.ts";

/**
 * explore.items — the Zod SSOT for the discovery domain shapes (freelancers, teams, users,
 * businesses, services, projects, products, articles) surfaced on `/explore`.
 *
 * These are the shapes the fat {@link ExploreBackendService} returns and the app's cards render. They
 * currently back curated fixtures; when the discovery API/tables land, the same schemas validate the
 * DB reads (root CLAUDE.md §1, the Zod SSOT rule). Only enum/array/object/number/string primitives are
 * used so the schema is stable across Zod majors (matching `org/enterprises.ts`).
 */

// #region Entity taxonomy
/** The eight browseable entity formats — the lowercase-plural tokens used verbatim in `?category=`. */
export const ExploreEntity = z.enum([
	"users",
	"freelancers",
	"teams",
	"businesses",
	"services",
	"projects",
	"products",
	"articles",
]);
export type ExploreEntity = z.infer<typeof ExploreEntity>;

/** The search/category selector vocabulary: every entity plus the neutral `all`. */
export const ExploreCategory = z.enum([
	"all",
	"users",
	"freelancers",
	"teams",
	"businesses",
	"services",
	"projects",
	"products",
	"articles",
]);
export type ExploreCategory = z.infer<typeof ExploreCategory>;

/** The four profile-shaped entities (route to `/[handle]`, not `/view/:id`). */
export const ProfileEntity = z.enum(["users", "freelancers", "teams", "businesses"]);
export type ProfileEntity = z.infer<typeof ProfileEntity>;
// #endregion

// #region Ratings
/** One star track — an average out of five plus the sample size. */
export const RatingTrackSchema = z.object({
	value: z.number(),
	count: z.number(),
});
export type RatingTrack = z.infer<typeof RatingTrackSchema>;

/** Dual-track reputation: `asHelper` = delivery reputation; `asClient` = client-behaviour reputation. */
export const DualRatingSchema = z.object({
	asHelper: RatingTrackSchema.optional(),
	asClient: RatingTrackSchema.optional(),
});
export type DualRating = z.infer<typeof DualRatingSchema>;
// #endregion

// #region Availability + skills
/** A freelancer's current booking load + availability detail. */
export const WorkloadSchema = z.object({
	level: z.number(),
	status: z.string(),
});
export type Workload = z.infer<typeof WorkloadSchema>;

/** The visual skill categories a tag resolves to (drives the category glyph on skill pills). */
export const SkillCategoryId = z.enum([
	"technical",
	"design",
	"motion",
	"content",
	"data",
	"spatial",
	"strategy",
	"other",
]);
export type SkillCategoryId = z.infer<typeof SkillCategoryId>;

/** A resolved skill tag: its display label plus the category it maps to. */
export const SkillRefSchema = z.object({
	label: z.string(),
	category: SkillCategoryId,
});
export type SkillRef = z.infer<typeof SkillRefSchema>;
// #endregion

// #region Owner attribution
/**
 * The person a Message reaches when that is not the entity itself — a team's or a business's owner,
 * because a direct message is person-to-person (PRODUCT_SPEC §Direct & Group Conversations). Read from
 * `org.profiles_index.contact_*` on discovery and from `org.get_profile_view`'s `contact` on a profile
 * (Decisions #244 (C), #422 (b)).
 */
export const MessageTargetSchema = z.object({
	/** The person's canonical `@handle` (the `dm-{handle}` thread). */
	handle: z.string().max(41),
	/** Their display name, for the conversation's title and a menu row's hint. */
	name: z.string().max(120),
});
export type MessageTarget = z.infer<typeof MessageTargetSchema>;

/** The owner attribution shown on every card — the individual, team, or business behind the item. */
export const ExploreOwnerSchema = z.object({
	handle: z.string(),
	name: z.string(),
	avatar: z.string(),
	/** What is known about `avatar` before it loads — see `ImagePlaceholderSchema`. */
	avatarPlaceholder: ImagePlaceholderSchema.optional(),
	kind: z.enum(["user", "freelancer", "team", "business"]),
	verified: z.boolean().optional(),
	/**
	 * The owner's verification authority — the same `org.entity_standing` / KYB derivation the profile
	 * read (`org.get_profile_view`) uses, projected by `org.profiles_index`, so a card draws the crest
	 * the owner's profile draws. Absent when the producer cannot see it; renderers then fall back to
	 * `stampForVerifiedOwner` (Decision #155(g)).
	 */
	verificationStamp: VerificationStampSchema.optional(),
	/**
	 * Who a Message to this owner reaches when it is not the owner itself — a team's or a business's
	 * owner. Absent for a person, who is their own recipient, and for an entity whose read names none,
	 * which then offers no Message: `dm-{slug}` reaches nobody (Decision #422 (b)).
	 */
	messageTo: MessageTargetSchema.optional(),
});
export type ExploreOwner = z.infer<typeof ExploreOwnerSchema>;
// #endregion

// #region Items
/** Fields shared by every explore item (the discriminating `type` is added per subtype). */
const itemBase = {
	id: z.string(),
	title: z.string(),
	owner: ExploreOwnerSchema,
	skills: z.array(SkillRefSchema),
	rating: DualRatingSchema.optional(),
	summary: z.string(),
	/** Thumbnail/media URL. ABSENT on projects (projects never carry item media). */
	media: z.string().optional(),
	/**
	 * What is known about `media` before it loads: its BlurHash and average colour, painted beneath
	 * the picture while it travels and kept if it fails. Absent when the producer has not read the
	 * image's bytes — never a plausible default (`files/metadata.ts`).
	 */
	mediaPlaceholder: ImagePlaceholderSchema.optional(),
	/** ISO date — feeds the "Newest" sort. */
	createdAt: z.string(),
};

/** A profile-shaped item (users / freelancers / teams / businesses). */
export const ProfileItemSchema = z.object({
	...itemBase,
	type: ProfileEntity,
	craft: z.string(),
	cover: z.string(),
	/** What is known about `cover` before it loads — see `mediaPlaceholder`. */
	coverPlaceholder: ImagePlaceholderSchema.optional(),
	delivered: z.number(),
	members: z.number().optional(),
	/**
	 * Where the entity is based, as a ready-to-print display string (e.g. `"Manchester, United
	 * Kingdom"`). A single string rather than a `{city, country}` pair: the card prints it verbatim and
	 * never re-orders it, and address order is not universal.
	 */
	location: z.string().optional(),
	/**
	 * Typical first-response time in minutes. Drives the card's "Fast replies" trust chip, which is
	 * gated on a REAL measured signal rather than inferred from booking load — a chip that promises a
	 * reply speed derived from something else is a claim the platform cannot stand behind.
	 */
	responseMinutes: z.number().optional(),
	/** Languages worked in, short codes (e.g. `["EN","FR"]`) — card metadata. */
	languages: z.array(z.string()).optional(),
	/** Freelancers/teams: thumbnail URLs of top-rated work, revealed on hover. */
	highlights: z.array(z.string()).optional(),
	/** Freelancers only: prices of active linked services (the card derives a fenced floor). */
	servicePrices: z.array(z.number()).optional(),
	/**
	 * Freelancers only: the ISO-4217 currency every `servicePrices` entry is quoted in. Absent when
	 * the active services span more than one currency — a floor taken across currencies is not a
	 * price, so a surface that needs one shows none rather than a figure in the wrong money.
	 */
	serviceCurrency: z.string().min(3).max(3).optional(),
	/** Freelancers only: count of currently listed digital products. */
	products: z.number().optional(),
	/** Freelancers only: current booking load + availability detail. */
	workload: WorkloadSchema.optional(),
});
export type ProfileItem = z.infer<typeof ProfileItemSchema>;

/**
 * The five service delivery models. A **Pipeline** is a multi-stage workflow billed per ticket; a
 * **One-Off** is a milestone-based single/multi-stage project delivery; a **Direct Deliverable** is a
 * single standalone scope (optionally with defined team roles — no stages); a **Session** is a booked
 * 1:1 time slot; a **Group Session** is a multi-attendee scheduled workshop/class. Pipeline/One-Off
 * render the stage showcase; Session/Group Session offer the availability-calendar toggle.
 */
export const ServiceType = z.enum([
	"Pipeline",
	"One-Off",
	"Direct Deliverable",
	"Session",
	"Group Session",
]);
export type ServiceType = z.infer<typeof ServiceType>;

/** A fixed-price, buy-now service offering (grid, with media). */
export const ServiceItemSchema = z.object({
	...itemBase,
	type: z.literal("services"),
	/** Headline display price as a buyer reads it, with the service fee in it. The structured fields below
	 * are the seller's price without it; a surface that shows a figure reads `serviceBuyerPrice`. */
	price: z.string(),
	delivery: z.string(),
	category: z.string(),
	serviceType: ServiceType,
	/**
	 * Pipeline services only — the standard per-ticket price. A pipeline sold at tiered intensity is
	 * billed per ticket at the client's chosen intensity (PRODUCT_SPEC §The Weighting Engine, intensity
	 * pricing: Low 0.75× · Standard 1× · High 1.5×), so the card and the search drawer quote its
	 * Low-intensity FLOOR ("From …"); one sold at a single fixed intensity quotes this one price.
	 */
	ticketPrice: z.number().optional(),
	/**
	 * Pipeline services only — whether a client picks Low / Standard / High per ticket
	 * (`service_blueprints.allow_tiered_intensity`). Absent or `false`: sold at one fixed intensity
	 * and price, so it is quoted at {@link ticketPrice} alone ({@link pipelineTicketSpan}).
	 */
	tieredIntensity: z.boolean().optional(),
	/**
	 * Session / Group Session services only — the per-slot price. A **Session** shows it as `$X /
	 * session`; a **Group Session** shows it as `$X / seat` (billed per attendee seat).
	 */
	sessionPrice: z.number().optional(),
	/**
	 * Session / Group Session only, and only when the listing sells by the hour (SC10): then
	 * {@link sessionPrice} is an hourly rate and the card prints `$X / hour`. Absent means per session.
	 */
	sessionPricingUnit: z.literal("per_hour").optional(),
	/**
	 * How many revision rounds the seller includes at no extra cost, **per stage**.
	 *
	 * Declared by the seller rather than derived, because it is a commitment they make and not a
	 * property of the listing's shape — two identical four-stage sprints can honestly offer one
	 * revision each and three each. It is the single source the trust row, the stage ledger and the
	 * conversion lane all read, so a buyer cannot be told "2 included" in one region and "1 free" in
	 * another eighteen inches away.
	 *
	 * Optional: a listing that has not declared one falls back to the corpus default rather than
	 * asserting zero, which would read as "revisions are not offered" — a materially different claim.
	 */
	freeRevisions: z.number().int().min(0).optional(),
	/**
	 * What one revision costs once the free allowance is spent — MAJOR units in {@link currency},
	 * matching `ticketPrice`/`sessionPrice`.
	 *
	 * `0` is a meaningful, distinct value: it means unlimited revisions at no charge, which is a real
	 * offer some sellers make. `undefined` means the seller has not priced them.
	 */
	extraRevisionPrice: z.number().min(0).optional(),
	/**
	 * The seller's headline price as STRUCTURED money — integer minor units plus its ISO-4217 currency,
	 * without the service fee a buyer pays on it.
	 *
	 * Additive alongside the pre-formatted `price` string, not a replacement: `price` is what a
	 * surface that has not yet adopted `MoneyView` still renders, while this is what makes the figure
	 * convertible into the viewer's display currency. A formatted string cannot be converted without
	 * being parsed back into a number, and parsing a localised currency string is exactly the kind of
	 * round-trip that turns "$1,800" into 1.8 in some locale.
	 *
	 * Optional so a fixture or a legacy row without it degrades to the string rather than to zero.
	 */
	priceMinor: z.number().int().optional(),
	/**
	 * A One-Off sold in milestones only: the client's service fee on the whole engagement, in minor units.
	 * Each milestone is held on its own and its fee is capped on its own, so this is the sum over them and
	 * not the fee on {@link priceMinor}. Absent, the fee is worked out on the price (`serviceBuyerPrice`).
	 */
	serviceFeeMinor: z.number().int().min(0).optional(),
	/** The ISO-4217 currency the priced fields are quoted in. Defaults to USD across the corpus. */
	currency: z.string().min(3).max(3).optional(),
});
export type ServiceItem = z.infer<typeof ServiceItemSchema>;

/**
 * A Pipeline listing's per-ticket price WITHOUT the service fee, in the item's major units: the priced
 * range ({@link pipelineRange}, in minor units of the item's currency, USD when absent) read back
 * into major units, so a $99 ticket spans $74.25 to $148.50. A buyer is shown `serviceBuyerPrice`, which
 * adds the fee to each end. `null` when the listing carries no ticket price.
 */
export function pipelineTicketSpan(
	item: Pick<ServiceItem, "ticketPrice" | "tieredIntensity" | "currency">,
): { low: number; high: number } | null {
	const currency = item.currency ?? "USD";
	const standard = toMinorUnits(item.ticketPrice ?? null, currency);
	if (standard === null) return null;
	const span = pipelineRange(standard, item.tieredIntensity === true);
	return {
		low: toMajorUnits(span.low, currency) ?? 0,
		high: toMajorUnits(span.high, currency) ?? 0,
	};
}

/**
 * The lowest active linked-service price with statistical outliers trimmed by the IQR fence (below
 * `Q1 − 1.5·IQR`): a freelancer's or a team's "From" floor, for the card's figure and for the
 * price sort and filter alike. `null` with no prices; with fewer than four the spread is unreliable,
 * so the raw minimum answers. The ONE floor (Decision #338, ruling P5 (e)).
 */
export function lowestActivePrice(prices: readonly number[]): number | null {
	if (prices.length === 0) return null;
	if (prices.length < 4) return Math.min(...prices);
	const s = [...prices].sort((a, b) => a - b);
	const quantile = (p: number): number => {
		const i = (s.length - 1) * p;
		const lo = Math.floor(i);
		const hi = Math.ceil(i);
		return s[lo] + (s[hi] - s[lo]) * (i - lo);
	};
	const q1 = quantile(0.25);
	const q3 = quantile(0.75);
	const fence = q1 - 1.5 * (q3 - q1);
	const kept = s.filter((v) => v >= fence);
	return kept.length ? kept[0] : s[0];
}

/**
 * A project's engagement classification — a staged **Pipeline** (multiple sequential stages, each
 * recruiting seats/roles at per-ticket prices) or a single **One-Off** deliverable (one stage, one
 * fixed ticket price). Drives the whole `/view/[id]?type=projects` template's tailored presentation.
 */
export const ProjectClassification = z.enum(["pipeline", "one-off"]);
export type ProjectClassification = z.infer<typeof ProjectClassification>;

/** An open project accepting applications (text-forward — projects never carry item media). */
export const ProjectItemSchema = z.object({
	...itemBase,
	type: z.literal("projects"),
	org: z.string(),
	stage: z.string(),
	/** The escrow budget, pre-formatted in its own currency — the fallback when `budgetMinor` is absent. */
	budget: z.string(),
	/**
	 * The escrow budget as STRUCTURED money (integer minor units in {@link currency}), so a surface
	 * renders it through `MoneyView` in the viewer's display currency. Absent when the brief has no
	 * budget yet.
	 */
	budgetMinor: z.number().int().optional(),
	/** The ISO-4217 currency `budgetMinor` is quoted in. */
	currency: z.string().min(3).max(3).optional(),
	/** Pipeline (staged) vs One-Off (single deliverable) — the prominent project classification. */
	classification: ProjectClassification,
	roles: z.array(z.string()),
	phases: z.array(z.string()),
	/**
	 * A picture to frame the brief with — the CLIENT's banner (or the poster's, when a person posted it
	 * for themselves), never a picture of the work: a brief has no media of its own. Optional, and
	 * absent when the client has no banner, so a surface that frames a brief falls back to its tint.
	 * The discovery card does not render it; the landing showcase and the project view do.
	 */
	cover: z.string().optional(),
});
export type ProjectItem = z.infer<typeof ProjectItemSchema>;

/** A ready-to-buy digital product (masonry cell, with media). */
export const ProductItemSchema = z.object({
	...itemBase,
	type: z.literal("products"),
	price: z.string(),
	category: z.string(),
	/** Masonry cell weight — drives the staggered column rhythm (1 = short, 3 = tall). */
	span: z.union([z.literal(1), z.literal(2), z.literal(3)]),
	/**
	 * What the cover picture MEASURED — `width` · `height` · `aspectRatio` as the upload extractor
	 * stored them on `files.items.metadata` (`MediaDimensionsSchema`, the flat triple every showcase
	 * tile reads). The product tile is sized from it, clamped to the showcase band; see
	 * {@link productMediaAspect}. Optional so a legacy row degrades to the `span`-derived ratio
	 * rather than to a fabricated size.
	 */
	mediaMeta: MediaDimensionsSchema.optional(),
	/**
	 * The headline price as STRUCTURED money — integer minor units plus its ISO-4217 currency.
	 *
	 * Additive alongside the pre-formatted `price` string, not a replacement: `price` is what a
	 * surface that has not yet adopted `MoneyView` still renders, while this is what makes the figure
	 * convertible into the viewer's display currency. A formatted string cannot be converted without
	 * being parsed back into a number, and parsing a localised currency string is exactly the kind of
	 * round-trip that turns "$1,800" into 1.8 in some locale.
	 *
	 * Optional so a fixture or a legacy row without it degrades to the string rather than to zero.
	 */
	priceMinor: z.number().int().optional(),
	/** The ISO-4217 currency the priced fields are quoted in. Defaults to USD across the corpus. */
	currency: z.string().min(3).max(3).optional(),
});
export type ProductItem = z.infer<typeof ProductItemSchema>;

/**
 * The ratio a product's masonry cell derives from its `span` — the crop each seed is fetched at
 * (1 = 4:3 landscape · 2 = square · 3 = 4:5 portrait), so a row that predates `mediaMeta` still
 * interlocks. Read only as the fallback; a measured picture always wins.
 */
export function productSpanAspect(span: ProductItem["span"]): number {
	return span === 1 ? 4 / 3 : span === 2 ? 1 : 4 / 5;
}

/**
 * The tile a product's cover gets — the ONE derivation the masonry card, the fixed-height rail card,
 * the profile's work tile and the entity viewer all call, so a picture cannot be drawn at two ratios
 * on two surfaces. Measured dimensions first, the span-derived ratio when none were measured, and
 * always clamped into the showcase band (`files/aspect.ts`) — a picture outside it reports
 * `fit: "cover"` so the surface can say the crop out loud.
 */
export function productMediaAspect(
	item: Pick<ProductItem, "span" | "mediaMeta">,
): ShowcaseAspect {
	return showcaseAspectOf(item.mediaMeta ?? productSpanAspect(item.span));
}

/** A help/editorial article (grid/list combo, with a descriptive thumbnail). */
export const ArticleItemSchema = z.object({
	...itemBase,
	type: z.literal("articles"),
	topic: z.string(),
	readMinutes: z.number(),
});
export type ArticleItem = z.infer<typeof ArticleItemSchema>;

/** The union over every explore item, discriminated by `type`. */
export const ExploreItemSchema = z.union([
	ProfileItemSchema,
	ServiceItemSchema,
	ProjectItemSchema,
	ProductItemSchema,
	ArticleItemSchema,
]);
export type ExploreItem = z.infer<typeof ExploreItemSchema>;
// #endregion

// #region Promos
/** The Home sections a promo can join (`sponsored`) or follow (`cta` · `editorial`). */
export const PromoAnchorSchema = z.enum(["services", "freelancers", "projects", "products", "articles"]);
export type PromoAnchor = z.infer<typeof PromoAnchorSchema>;

/** A help/support article listed by an editorial promo. */
export const HelpArticleSchema = z.object({
	id: z.string(),
	title: z.string(),
	minutes: z.number(),
	href: z.string(),
});
export type HelpArticle = z.infer<typeof HelpArticleSchema>;

/**
 * A promoted placement (`marketplace.promoted_placements`, Decision #454): a labelled "Promoted" slot
 * at a fixed position — the head of the Home or results rail named by `rail`, or before an isolated
 * results feed — outside the ranked order. The listing `itemId` names keeps its own organic position,
 * unlabelled; the slot is the only place the disclosure appears.
 */
export const SponsoredPromoSchema = z.object({
	variant: z.literal("sponsored"),
	id: z.string(),
	rail: z.enum(["services", "products"]),
	itemId: z.string(),
	title: z.string(),
	body: z.string(),
	media: z.string(),
	/** What is known about `media` before it loads — see the item base's `mediaPlaceholder`. */
	mediaPlaceholder: ImagePlaceholderSchema.optional(),
	owner: ExploreOwnerSchema,
	href: z.string(),
	cta: z.string(),
});
export type SponsoredPromo = z.infer<typeof SponsoredPromoSchema>;

/**
 * One link on a conversion banner: its words, where a guest goes, and where a signed-in reader goes
 * instead. A guest's road into most commitments starts at `/join`, which a signed-in reader has no
 * use for, so the two can differ (`/join?intent=freelancer` against `/become-partner`).
 */
export const CtaActionSchema = z.object({
	label: z.string(),
	href: z.string(),
	/** A signed-in reader's destination; absent means `href` serves both. */
	memberHref: z.string().optional(),
});
export type CtaAction = z.infer<typeof CtaActionSchema>;

/** One stage of the `proof` banner's escrow picture (Decision #669): an illustration, not a record. */
export const CtaProofStageSchema = z.object({
	/** "Stage 1". */
	label: z.string(),
	/** "Discovery". */
	name: z.string(),
	/** `held` is funded and in escrow, `next` is the stage that funds when it closes, `later` waits. */
	state: z.enum(["held", "next", "later"]),
	/** What the stage says beside its name: the held amount, "Next", or nothing. */
	note: z.string().optional(),
});
export type CtaProofStage = z.infer<typeof CtaProofStageSchema>;

/** One member of the `split` banner's sample team: a face and the craft it brings. */
export const CtaRosterMemberSchema = z.object({
	name: z.string(),
	role: z.string(),
	avatar: z.string(),
});
export type CtaRosterMember = z.infer<typeof CtaRosterMemberSchema>;

/** One side of the `split` banner's fork. `ink` is the charcoal side, `tonal` the `--surface-2` one. */
export const CtaTrackSchema = z.object({
	id: z.string(),
	tone: z.enum(["tonal", "ink"]),
	eyebrow: z.string(),
	title: z.string(),
	body: z.string(),
	action: CtaActionSchema,
	/** The sample team drawn above the track's heading; the tonal track carries it. */
	roster: z.array(CtaRosterMemberSchema).optional(),
});
export type CtaTrack = z.infer<typeof CtaTrackSchema>;

/** What every conversion banner carries, whatever its format. */
const ctaPromoBase = {
	variant: z.literal("cta"),
	id: z.string(),
	after: PromoAnchorSchema,
	/** The banner's heading, or, for a `split` banner whose tracks carry the headings, its name. */
	title: z.string(),
	/** `non_freelancers` withholds the slot from a viewer who can already sell. */
	audience: z.enum(["everyone", "non_freelancers"]),
	dismissible: z.boolean(),
};

/**
 * A conversion banner, in one of three formats (Decision #669): `proof` (a charcoal and teal panel
 * whose copy sits beside a picture of a stage held in escrow), `photo` (copy on `--surface-1` beside a
 * photograph masked into it) and `split` (two tracks side by side, a fork before the footer).
 */
export const CtaPromoSchema = z.discriminatedUnion("format", [
	z.object({
		...ctaPromoBase,
		format: z.literal("proof"),
		eyebrow: z.string(),
		/** Non-actionable value points, drawn as one middot line (§B.11). */
		points: z.array(z.string()),
		action: CtaActionSchema,
		secondary: CtaActionSchema.optional(),
		/** The pictured project: its caption and its stages. */
		proof: z.object({ caption: z.string(), stages: z.array(CtaProofStageSchema).min(1) }),
	}),
	z.object({
		...ctaPromoBase,
		format: z.literal("photo"),
		eyebrow: z.string(),
		body: z.string(),
		points: z.array(z.string()),
		action: CtaActionSchema,
		/** The photograph; absent, the panel draws the khatam lattice in its place. */
		media: z.string().optional(),
		/** Its alternative text; empty when the photograph only sets a mood. */
		mediaAlt: z.string().optional(),
	}),
	z.object({
		...ctaPromoBase,
		format: z.literal("split"),
		tracks: z.array(CtaTrackSchema).length(2),
	}),
]);
export type CtaPromo = z.infer<typeof CtaPromoSchema>;

/** An editorial break — a titled list of help reads. */
export const EditorialPromoSchema = z.object({
	variant: z.literal("editorial"),
	id: z.string(),
	after: PromoAnchorSchema,
	lead: z.string(),
	tail: z.string(),
	href: z.string(),
	hrefLabel: z.string(),
	articles: z.array(HelpArticleSchema),
});
export type EditorialPromo = z.infer<typeof EditorialPromoSchema>;

/** One reserved Home promo slot, discriminated by `variant`. */
export const PromoSlotSchema = z.discriminatedUnion("variant", [
	SponsoredPromoSchema,
	CtaPromoSchema,
	EditorialPromoSchema,
]);
export type PromoSlot = z.infer<typeof PromoSlotSchema>;
// #endregion
