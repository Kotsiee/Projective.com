import type { SupabaseClient } from "supabaseClient";
import { getAnonClient, getServiceClient, getUserClient } from "../../core/supabase.ts";
import { publicObjectUrl } from "../../core/storage-url.ts";
import { bumpCacheVersion, cacheVersionTag } from "../../core/kv.ts";
import { resolveSkill } from "./skills.ts";
import { currentStageOf, stageFiltersOf, type TakenSeats } from "./stage-position.ts";
import {
	byScore,
	discoveryTurn,
	priorMeanOf,
	type RankingWeights,
	type RankSignals,
	resolveWeights,
	scoreItem,
} from "./ranking.ts";
import { type DeliveryInputs, profileJobDays, serviceJobDays } from "./deadline.ts";
import {
	type ArticleItem,
	BlueprintStageSchema,
	type DeliveryRecord,
	type DiscoveryEntityKind,
	displayPrice,
	type DualRating,
	ExploreEntity,
	type ExploreItem,
	type ExploreOwner,
	listingCardItem,
	type ListingCardSource,
	type MessageTarget,
	parseStoredList,
	type ProductItem,
	type ProfileItem,
	type ProjectItem,
	type RankingWeightRow,
	serviceBuyerPrice,
	type ServiceItem,
	type ServiceType,
	type SkillRef,
	stagesTurnaroundDays,
	type StarterBoostInputs,
	StarterBoostInputsSchema,
	type TrendingEntityRow,
} from "@projective/types/explore";
import {
	DISCOVERY_LISTING_COLUMNS,
	type DiscoveryListingRow,
	DiscoveryListingRowSchema,
} from "@projective/types/catalogue";
import type { ImagePlaceholder, MediaRef } from "@projective/types/files";
import { toMajorUnits } from "@projective/types/finance";
import { CLIENT_TRUST_WARN_BELOW, isClientTrustWarned } from "@projective/types/reviews";
import { type VerificationStamp, VerificationStampSchema } from "@projective/types/org";
import { LIVE_SEAT_STATUSES, type StageAssignmentStatus } from "@projective/types/projects";
import { fetchPublicMedia } from "../files/public-media.ts";
import {
	shownRefs,
	viewerWithholdsSuggestive,
	viewerWithholdsSuggestiveNow,
} from "../files/suggestive-media.ts";
import {
	LISTING_MEDIA_COLUMNS,
	listingMediaFileIds,
	type ListingMediaRow,
	listingMediaSlots,
	mediaRowsByListing,
} from "../catalogue/listing-media.ts";
import { checkListingRow } from "../catalogue/listing-rows.ts";
import { LogBackendService } from "../logging/LogBackendService.ts";

export { displayPrice } from "@projective/types/explore";

/**
 * live-catalog — the discovery corpus, read from Postgres.
 *
 * ## One load, every discovery surface
 *
 * `/explore` (search and home), the `/view/[id]` pages, the landing showcase and the profile's
 * Services/Products rows all render the same thing — the PUBLIC marketplace — so they share one read
 * of it. {@link loadCatalog} fetches every published listing, product, article, public project and
 * listed profile, maps each onto the `ExploreItem` shape the cards already render, and keeps the
 * result until a write bumps the catalogue's version ({@link invalidateCatalog}) or
 * {@link CATALOG_TTL_MS} passes. The pure query layer (`./query.ts`) then filters, ranks and groups
 * that list exactly as it always has; only the SOURCE of the list changed.
 *
 * ## Why the anon client
 *
 * Everything here is public by definition, so it is read as `anon`: the answer is the same for every
 * viewer, which is what makes one process-wide cache entry correct. Reading it with a viewer's token
 * would let their own drafts leak into a cache every other visitor is served from. RLS still decides
 * what `anon` sees (00002020 · 00002011 · 00002018), and the profile directory is the column-level
 * definer view `org.profiles_index` (00003001) — this module never touches `org.users_public`.
 *
 * Three reads are the service role's: the discovery penalty cache
 * (`search.profiles_index.discovery_penalty`), which no guest or other user may read (G15, Decisions
 * #340 (i), #629); who may stand on the curated people rails (Decision #670); and whose portfolio earns
 * the starter boost (`search.fn_starter_boost_inputs()`, Decision #772). Each is the same for every viewer
 * and only orders or filters the list — no item carries it — so the shared cache entry stays correct.
 *
 * ## Ranked at load
 *
 * The same load reads the ranking signals — active discovery-rank penalties (`search.profiles_index`),
 * the coefficients (`search.ranking_weights()`) and the k-anonymous Trending aggregate
 * (`search.trending_entities()`) — and scores every item once (`./ranking.ts`), so `items` arrives in
 * recommended order and no request re-scores. Each is the same for every viewer (a cache the
 * platform reads with the service role, a definer door projecting coefficients, an aggregate floored
 * at three people), which is what keeps this load's cache shared. Anything about ONE viewer belongs
 * to the viewer pass (`./viewer-signals.ts`), read under that viewer's own token and never cached
 * here.
 *
 * ## Pictures withheld from a viewer under 18
 *
 * The one per-viewer fact the shared load cannot hold is whether this viewer may see a picture with
 * the suggestive mark (Decision #686). The load carries the mark (`org.profiles_index`'s
 * `*_suggestive` columns, `suggestive` on a `files.get_public_media` reference), and
 * {@link loadCatalog} / {@link peekCatalog} hand a withheld viewer {@link withheldCatalog}: the same
 * load assembled again with every marked picture left out, derived once per load and shared by every
 * withheld viewer. It keeps the full load's ranking, so leaving a picture out never reorders a list.
 *
 * ## Never invent
 *
 * A field no column backs is ABSENT, not guessed: there is no measured reply time, so
 * `responseMinutes` is omitted; an owner with no avatar gets `""` and the card draws their initials;
 * a listing with no reviews carries no rating. The previous corpus filled every one of those in, and
 * every filled-in value was a claim nobody could stand behind.
 *
 * ## Scale
 *
 * Load-then-filter is right for a marketplace of this size and wrong for a large one: past a few
 * thousand listings the filtering belongs in SQL (the `search.*_index` tables and their `fts`
 * vectors exist for exactly that). The seam is {@link loadCatalog} — the query layer consumes a list
 * and does not care where it came from. Every load that lands is measured ({@link measureCatalog}:
 * its items per type, its JSON size and its read time) and logged at debug, and held to
 * {@link CATALOG_BUDGET}: 32 MiB of JSON, or a 1 s p95 reload over the last twelve loads. Past
 * either, the isolate warns the ops log once a day that the switch to per-query search is due
 * (Decision #341, ruling E1 Q12; Decision #740).
 */

// #region Row shapes (the columns this module selects)

/**
 * A directory row's `verification_stamp`, parsed. An unknown value is ABSENT, never `none`, so the
 * renderer falls back to `stampForVerifiedOwner` rather than erasing a crest it cannot read.
 */
export function stampOf(raw: string | null | undefined): VerificationStamp | undefined {
	const parsed = VerificationStampSchema.safeParse(raw);
	return parsed.success ? parsed.data : undefined;
}

/**
 * Who a Message to a directory row reaches when it is not the row itself: a team's or a business's
 * owner, as `org.profiles_index.contact_*` names them (Decision #422 (b)). `undefined` for a person,
 * who is their own recipient, and for an entity whose row names nobody — never the entity's own slug.
 */
export function messageTargetOf(
	row: Pick<ProfileRow, "entity_type" | "contact_handle" | "contact_name">,
): MessageTarget | undefined {
	if (row.entity_type !== "team" && row.entity_type !== "business") return undefined;
	const handle = row.contact_handle?.trim();
	if (!handle) return undefined;
	return { handle: `@${handle}`, name: row.contact_name?.trim() || handle };
}

/** One row of the public profile directory (`org.profiles_index`). */
export interface ProfileRow {
	entity_id: string;
	entity_type: "user" | "freelancer" | "team" | "business";
	handle: string;
	name: string;
	headline: string | null;
	languages: string[] | null;
	location: string | null;
	city: string | null;
	rating_as_client: number | string | null;
	reviews_as_client: number | null;
	rating_as_freelancer: number | string | null;
	reviews_as_freelancer: number | null;
	active_project_count: number | null;
	total_project_count: number | null;
	member_count: number | null;
	listed: boolean;
	avatar_bucket: string | null;
	avatar_path: string | null;
	banner_bucket: string | null;
	banner_path: string | null;
	verified: boolean;
	skills: string[] | null;
	joined_at: string;
	/** The attained verification level (1–3) once verified, else null. */
	verification_tier: number | null;
	/** Language codes (`EN`), strongest first. */
	language_codes: string[] | null;
	/** Stages this entity has delivered (completed assignments). */
	delivered_count: number | null;
	/**
	 * Showcase slot 1 — the profile's primary thumbnail, which every card of it leads with (the
	 * profile owner chooses it in the editor). `null` when the slot is empty; the card falls back to
	 * the banner.
	 */
	showcase_bucket: string | null;
	showcase_path: string | null;
	/**
	 * A seller's earned Standing rung (a freelancer or a team) — level 1 "New" until one is computed;
	 * `null` for a buyer, which has no seller standing.
	 */
	standing_level: number | null;
	standing_label: string | null;
	/** The rung's discovery multiplier in basis points (10000 = 1.0×); `null` for a buyer. */
	discovery_weight_bp: number | null;
	/**
	 * A seller's delivery record (Decision #769), as `org.entity_standing` measured it: when the work they
	 * hold should be finished (`null` with none in hand), the promised days they get through in one, and how
	 * long a job takes them beside what they promised. A team's pace is its members' added up. `null` for a
	 * buyer. The figures are `numeric`, so PostgREST may send them as text.
	 */
	busy_until: string | null;
	delivery_pace: number | string | null;
	delivery_ratio: number | string | null;
	/** The owner's verification crest — the same derivation `org.get_profile_view` uses. */
	verification_stamp: string | null;
	/** A team's or a business's owner — who its Message reaches; `null` for a person. */
	contact_handle?: string | null;
	contact_name?: string | null;
	/**
	 * A seller's delivery-efficiency composite, 0–1 (`org.entity_standing.reliability_efficiency`, at
	 * Standing's baseline below its minimum history); a team's is its active members' mean. `null` for
	 * a buyer. `numeric`, so PostgREST may send it as text.
	 */
	reliability_efficiency?: number | string | null;
	/**
	 * The suggestive mark on the avatar, banner and showcase picture (Decision #686): the load is shared,
	 * so {@link withheldCatalog} leaves a marked one out for a viewer under 18. Absent reads as unmarked.
	 */
	avatar_suggestive?: boolean | null;
	banner_suggestive?: boolean | null;
	showcase_suggestive?: boolean | null;
}

/**
 * One `catalogue.listings` row, as the discovery load selects it: `DiscoveryListingRowSchema`
 * (`@projective/types/catalogue`), a pick of the table's pinned row schema.
 */
export type ListingRow = DiscoveryListingRow;

/**
 * A single-listing read made AS ITS OWNER: their token, so RLS shows them their own draft or paused
 * listing, and `owns` decides that this listing is theirs to see before anything maps.
 */
export interface OwnerRead {
	accessToken: string;
	owns(listing: { owner_user_id: string; owner_team_id: string | null }): boolean;
	/** The session client to read with; defaults to one bound to `accessToken` (a test passes a stub). */
	client?: SupabaseClient;
}

/** The blueprint columns every discovery surface and the view page read. */
export interface BlueprintRow {
	id: string;
	slug: string;
	owner_type: string;
	owner_team_id: string | null;
	freelancer_profile_id: string;
	delivery_model: "pipeline" | "one_off" | "direct_deliverable" | "session" | "group_session";
	price_cents: number;
	ticket_price_cents: number | null;
	session_price_cents: number | null;
	currency: string;
	free_revisions: number | null;
	extra_revision_price_cents: number | null;
	max_seats_per_cohort: number;
	intake_fields: unknown;
	stage_template: unknown;
	team_roles: unknown;
	deliverables: string[] | null;
	session_minutes: number | null;
	session_count: number | null;
	session_plan: unknown;
	session_rolling: boolean | null;
	/** `per_session` or `per_hour` (SC10); optional for a row read before the column. */
	pricing_unit?: string | null;
	/** A One-Off's or a Direct Deliverable's delivery time in days; a Pipeline states one per stage. */
	turnaround_days?: number | null;
	rating_average: number | string | null;
	rating_count: number | null;
}

/** The product columns every discovery surface and the view page read. */
export interface ProductRow {
	id: string;
	slug: string;
	owner_user_id: string;
	owner_team_id: string | null;
	format: string;
	category: string;
	price_cents: number;
	currency: string;
	licence: string;
	attribution_required: boolean;
	file_manifest: unknown;
	compatibility: unknown;
	specs: unknown;
	span: number;
	rating_average: number | string | null;
	rating_count: number | null;
}

/** The article columns every discovery surface and the view page read. */
export interface ArticleRow {
	id: string;
	slug: string;
	owner_user_id: string;
	owner_team_id: string | null;
	title: string;
	topic: string;
	summary: string;
	cover_file_id: string | null;
	read_minutes: number;
	status: ListingRow["status"];
	published_at: string | null;
	created_at: string;
	updated_at: string;
}

/** The public project columns every discovery surface and the view page read. */
export interface ProjectRow {
	id: string;
	slug: string;
	owner_user_id: string;
	owner_team_id: string | null;
	client_business_id: string | null;
	title: string;
	description_text: string;
	format: string;
	structure_variation: string;
	currency: string;
	budget_type: string | null;
	budget_amount_cents: number | null;
	/** Whether an NDA governs the work — the default a stage's own `nda_required` overrides. */
	nda_required?: boolean | null;
	/** The screening questions an applicant answers (Decision #779); public brief copy, parsed on use. */
	screening_questions?: unknown;
	created_at: string;
}

/** A public project's stage, as the discovery card and the project view read it. */
export interface StageRow {
	id: string;
	project_id: string;
	name: string;
	slug: string;
	description_text: string | null;
	sort_order: number;
	status: string;
	skills: string[] | null;
	unit_price_cents: number | null;
	/** `unlimited`, or `limited` to `seat_count` people. */
	capacity?: string | null;
	seat_count: number | null;
	/**
	 * How the stage starts, the column the setup form writes and publish reads: `on_project_start`
	 * runs alongside the stage above it, every other member waits (Decision #593). The `parallel`
	 * column is not read: nothing writes it from the setup and no SQL reads it (Decision #777).
	 */
	start_trigger_type?: string | null;
	/** The stage a waiting stage waits for, by id (Decision #593). */
	start_dependency_stage_id?: string | null;
	/** The day a `fixed_date` stage is set to start. */
	fixed_start_date?: string | null;
	/** When the first ticket on the stage entered work (PM-WP4a); null until one does. */
	started_at?: string | null;
	/** Whether the stage is hiring at all — `projects.apply_to_project` refuses a stage with it off. */
	hire_trigger_active: boolean | null;
	/** The stage's NDA override: `null` inherits the project's. Optional so an older fixture parses. */
	nda_required?: boolean | null;
	/** The Chain Reaction: hold this stage's escrow the moment the one before it is approved. */
	chain_reaction?: boolean | null;
	/** The stage's default checklist, `[{ id, text }]`: what a ticket on it delivers. */
	default_tasks?: unknown;
	/** A personal stage (Decision #779): the client side works it; no price, no hire. */
	is_personal?: boolean | null;
}

/** A named staffing role on a public project's stage. */
export interface StaffingRoleRow {
	id: string;
	project_stage_id: string;
	role_title: string;
	quantity: number | null;
	budget_amount_cents: number | null;
	skills: string[] | null;
	/** Whether the role takes proposals — only such a role can be named by an application. */
	allow_proposals: boolean | null;
}

/** An open seat on a public project's stage. */
export interface OpenSeatRow {
	id: string;
	project_stage_id: string;
	description_of_need: string | null;
	budget_min_cents: number | null;
	budget_max_cents: number | null;
	status: string | null;
}

/** Who holds a seat on a stage, as a count reads it: the stage and the seat's status, never the person. */
export interface TakenSeatRow {
	project_stage_id: string;
	status: StageAssignmentStatus;
}

/** One search tag of a listing (`catalogue.listing_tags`). */
export interface ListingTagRow {
	listing_id: string;
	tag: string;
}

/** The stored-object facts an image URL and its placeholder are built from. */
export interface FileRow {
	id: string;
	bucket_id: string | null;
	storage_path: string | null;
	metadata: Record<string, unknown> | null;
}

/** A penalised entity's active discovery-rank severity (`search.profiles_index`, positive rows only). */
export interface PenaltyRow {
	entity_id: string;
	discovery_penalty: number | string;
}

/**
 * A seller who may stand on the curated people rails (`search.discovery_readiness`, `rail_eligible`
 * rows only, Decision #670): the person's `user_id` or the team's `id`.
 */
export interface RailReadyRow {
	subject_id: string;
}

/** A shown Client Trust Score (`reviews.client_trust_scores`, from 3 reviews, Decision #486). */
export interface ClientTrustRow {
	subject_id: string;
	score: number | string;
	review_count: number;
}

// #endregion

// #region The loaded catalogue

/** One gallery frame of a listing, resolved to a URL. */
export interface CatalogMedia {
	/** The full view: an image's large tier, or the video itself. */
	src: string;
	/** The tile still: an image's small tier, or a video's poster. */
	thumb: string;
	kind: "image" | "video";
	alt: string;
	placeholder?: ImagePlaceholder;
	width: number | null;
	height: number | null;
}

/** What a listing is FOUND by beyond its card: its search tags and its search-result description. */
export interface ListingSearchTerms {
	tags: string[];
	/** The seller's search-result description; empty when they kept the fallback. */
	seoDescription: string;
}

/** The database entity behind a discovery item, in the discovery-signal vocabulary (views, saves). */
export interface CatalogEntity {
	kind: DiscoveryEntityKind;
	/** The entity's uuid — a blueprint, product, article, project, or profile entity id. */
	id: string;
}

/** Where a listing or an article stands, as its own row says, and when that row last changed. */
export interface CatalogPublication {
	status: ListingRow["status"];
	updatedAt: string;
}

/** The lookup key {@link Catalog.itemIdByEntity} is keyed by. */
export function entityKey(kind: string, id: string): string {
	return `${kind}:${id}`;
}

/** Everything a discovery surface reads, loaded once and shared. */
export interface Catalog {
	/**
	 * Every discoverable item, in RECOMMENDED order — best discovery score first (`./ranking.ts`), so a
	 * filter over it keeps that order and a stable sort's ties fall back to it.
	 */
	items: ExploreItem[];
	/** Item id → its discovery quality score. */
	scoreById: Map<string, number>;
	/** The coefficients that score was computed with — the viewer pass ranks with the same ones. */
	weights: RankingWeights;
	/**
	 * Item id → what its likely delivery date is worked out from (`./deadline.ts`): every seller's profile
	 * and every service that is delivered. Not a session, which happens when it is booked.
	 */
	deliveryById: ReadonlyMap<string, DeliveryInputs>;
	/** Item id → the database entity behind it. */
	entityById: Map<string, CatalogEntity>;
	/** {@link entityKey} → item id: resolves a view, a save or a trending row back to a live item. */
	itemIdByEntity: Map<string, string>;
	/**
	 * What three or more people opened or saved in the last {@link TRENDING_WINDOW_DAYS} days, most
	 * active first, as item ids (`search.trending_entities`). Anything no longer published is dropped.
	 */
	trending: string[];
	/** Item id (slug / handle) → item. */
	byId: Map<string, ExploreItem>;
	/** Service item id → its blueprint row (the view page's service extension reads it). */
	blueprintBySlug: Map<string, BlueprintRow>;
	/** Product item id → its product row. */
	productBySlug: Map<string, ProductRow>;
	/** Article item id → its article row. */
	articleBySlug: Map<string, ArticleRow>;
	/** Project item id → its project row, stages, staffing roles, posted seats and the seats taken. */
	projectBySlug: Map<
		string,
		{
			row: ProjectRow;
			stages: StageRow[];
			roles: StaffingRoleRow[];
			seats: OpenSeatRow[];
			taken: TakenSeats;
		}
	>;
	/** Item id → its ordered gallery (listings and articles). */
	galleryById: Map<string, CatalogMedia[]>;
	/** Item id → the catalogue listing id behind it (services and products). */
	listingIdById: Map<string, string>;
	/** Item id → the listing's search terms (services and products), for the embedding text. */
	listingTermsById: Map<string, ListingSearchTerms>;
	/** Item id → its row's status and last change (services, products and articles; the sitemap). */
	publicationById: Map<string, CatalogPublication>;
	/** Owner `@handle` → the profile row (for seller facts on the view page). */
	profileByHandle: Map<string, ProfileRow>;
	/** Entity id (user / team / business uuid) → the profile row (review authors, project clients). */
	profileById: Map<string, ProfileRow>;
	/** Every `org.skills` label — the skills typeahead matches against it without a read of its own. */
	skillLabels: string[];
	/**
	 * The profile entity ids (a freelancer's `user_id`, a team's `id`) that pass Discovery Readiness's
	 * gate and threshold (Decision #670) — who the Home's curated people rails may show
	 * ({@link onCuratedPeopleRail}). It never orders anything, and nothing else filters by it.
	 */
	railReady: ReadonlySet<string>;
	/** When this load completed. */
	loadedAt: number;
}

/**
 * How long one load serves every request while no write bumps the catalogue's version. The version
 * key is the freshness path ({@link invalidateCatalog}); this TTL is the backstop for writes made
 * outside the services (the SQL console, a cron job) and for the derived figures no writer bumps
 * (ratings, work in hand, Standing, Trending), so it sits at the low end of the 5-15 min band for public
 * read models (Decision #341, ruling E1 Q11).
 */
export const CATALOG_TTL_MS = 5 * 60_000;

/** The catalogue's version scope: `["cache","v","catalogue"]` in the store (Decision #339, ruling N2). */
const CATALOG_VERSION = ["catalogue"];

/**
 * The catalogue's version as a cache-key part (`cacheVersionTag`), for a cache derived from the
 * catalogue: a write that changes what is published re-keys it on every isolate within a second.
 * `"v0"` until the first bump, and without a store this isolate's own bump.
 */
export function catalogVersionTag(): Promise<string> {
	return cacheVersionTag(CATALOG_VERSION);
}

/** How long a load waits on the store for the version; past it, the entry is judged by its TTL alone. */
export const VERSION_WAIT_MS = 100;

/** The Trending window, in days. */
export const TRENDING_WINDOW_DAYS = 7;

/** How many trending entities one load asks for — more than a rail shows, since some may be unpublished. */
const TRENDING_READ_LIMIT = 48;

/** Logged once per process, not once per load: a database seeded before a coefficient existed. */
let reportedMissingWeights = false;

/** A cache entry, with the catalogue version it was loaded under (absent: judged by its TTL alone). */
interface CacheEntry {
	at: number;
	version?: string;
	value: Promise<Catalog>;
}

let cached: CacheEntry | null = null;
/** The last catalogue that loaded successfully — served by {@link peekCatalog} even once expired. */
let latest: Catalog | null = null;
/** The one read in flight, shared by every caller that waits on it. */
let inflight: Promise<Catalog> | null = null;
/** Bumped by {@link invalidateCatalog}, so a read that started before a write is never cached. */
let generation = 0;
/** The one version check in flight: no read waits on it, and a slow store is asked once, not per read. */
let versionCheck: Promise<void> | null = null;
/** The corpus read — {@link readCatalog}, or a test's fake ({@link setCatalogReaderForTesting}). */
let reader: () => Promise<Catalog> = readCatalog;

/**
 * The catalogue's version (`cacheVersionTag`), or `undefined` when the store has not answered within
 * {@link VERSION_WAIT_MS}: a slow store holds a load that long at most, and never a cached read.
 */
async function versionWithin(): Promise<string | undefined> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			cacheVersionTag(CATALOG_VERSION),
			new Promise<undefined>((resolve) =>
				timer = setTimeout(() => resolve(undefined), VERSION_WAIT_MS)
			),
		]);
	} finally {
		clearTimeout(timer);
	}
}

/** Start (or join) the one catalogue read; a success becomes the fresh cache entry. */
function reload(): Promise<Catalog> {
	if (inflight) return inflight;
	const gen = generation;
	// Version first, corpus second: a write that commits mid-read bumps past this entry's version.
	const read: Promise<Catalog> = versionWithin().then(async (version) => {
		const started = performance.now();
		const catalog = await reader();
		recordMeasure(catalog, performance.now() - started);
		if (gen === generation) {
			latest = catalog;
			cached = { at: Date.now(), version, value: Promise.resolve(catalog) };
		}
		return catalog;
	}).finally(() => {
		if (inflight === read) inflight = null;
	});
	inflight = read;
	return read;
}

/**
 * Compare `entry`'s version with the store's in the background (`cacheVersionTag` reads the store at most once a
 * second). Another isolate's bump expires the entry, and it refreshes through the SWR path.
 */
function checkVersion(entry: CacheEntry): void {
	if (entry.version === undefined) return;
	versionCheck ??= cacheVersionTag(CATALOG_VERSION).then((version) => {
		if (cached !== entry || entry.version === version) return;
		entry.at = -Infinity;
		void loadSharedCatalog();
	}).finally(() => {
		versionCheck = null;
	});
}

/**
 * The public discovery catalogue — from cache when fresh, else one load shared by every concurrent
 * caller. Once an entry merely EXPIRES — its TTL passes, or another isolate's write bumps the
 * catalogue's version — callers are served the last good catalogue while one background read
 * refreshes it (stale-while-revalidate), so expiry never blocks a request. An empty or invalidated
 * cache waits for the read. A failed read is not cached: the next request retries.
 *
 * A viewer withheld marked pictures (`viewerWithholdsSuggestive`, the request's own answer) is
 * served {@link withheldCatalog} of that load instead.
 */
export async function loadCatalog(): Promise<Catalog> {
	const [catalog, withhold] = await Promise.all([loadSharedCatalog(), viewerWithholdsSuggestive()]);
	return withhold ? withheldCatalog(catalog) : catalog;
}

/** {@link loadCatalog} before the viewer pass: the one entry every viewer shares. */
function loadSharedCatalog(): Promise<Catalog> {
	if (cached && Date.now() - cached.at < CATALOG_TTL_MS) {
		checkVersion(cached);
		return cached.value;
	}
	const read = reload();
	if (!cached || !latest) return read;
	read.catch((error) => console.warn(`[explore] background catalogue refresh failed: ${error}`));
	return Promise.resolve(latest);
}

/**
 * Drop the cached catalogue — called after a write that changes what is published, once it has
 * committed. This isolate's next read waits for a fresh load, so the writer reads its own write; the
 * bump of the catalogue's shared version (not awaited) expires every other isolate's copy within a second.
 */
export function invalidateCatalog(): void {
	cached = null;
	inflight = null;
	generation++;
	void bumpCacheVersion(CATALOG_VERSION);
}

/**
 * The most recently loaded catalogue, synchronously — or `null` before the first load completes.
 *
 * For the few synchronous callers that cannot await (see `query.ts findItem`). It may be up to one
 * TTL stale, which is acceptable for RESOLVING an id and wrong for RENDERING a list: every surface that
 * shows the catalogue awaits {@link loadCatalog}. A viewer withheld marked pictures — or one whose
 * answer has not settled yet (fail closed) — is answered {@link withheldCatalog}.
 */
export function peekCatalog(): Catalog | null {
	if (!latest) return null;
	return viewerWithholdsSuggestiveNow() ? withheldCatalog(latest) : latest;
}

/**
 * Make sure {@link peekCatalog} has something to answer with — for the routes whose services still
 * resolve a listing synchronously (booking, instantiate, the session schedule). A failure is swallowed:
 * the service then answers "not found" for the listing, which is the correct degraded state of a
 * route whose catalogue could not be read, and the route must not throw instead.
 */
export async function warmCatalog(): Promise<void> {
	try {
		await loadCatalog();
	} catch {
		// Reported by the next awaited read; the sync caller degrades to "not found".
	}
}

/**
 * Install a catalogue as the latest snapshot WITHOUT reading the database — for unit tests only. Build
 * one from rows with {@link assemble}. `null` clears it. By default the next awaited
 * {@link loadCatalog} still reads the database and only {@link peekCatalog} changes; with `serve` the
 * awaited loads answer with it too for one TTL, for service-level tests that must not reach Postgres.
 */
export function primeCatalogForTesting(
	catalog: Catalog | null,
	options: { serve?: boolean } = {},
): void {
	latest = catalog;
	cached = catalog && options.serve ? { at: Date.now(), value: Promise.resolve(catalog) } : null;
	inflight = null;
	generation++;
}

/** Swap the corpus read for a test's fake; `null` restores the database read. Tests only. */
export function setCatalogReaderForTesting(read: (() => Promise<Catalog>) | null): void {
	reader = read ?? readCatalog;
}

/**
 * One published article's stored blocks — the catalogue projection carries no `body`, so the view
 * page reads the one it renders. `null` when the article is gone or unpublished.
 */
export async function readArticleBody(articleId: string): Promise<unknown> {
	const { data, error } = await getAnonClient().schema("catalogue").from("articles").select("body")
		.eq("id", articleId).eq("status", "published").maybeSingle();
	if (error) fail("catalogue.articles", error.message);
	return data?.body ?? null;
}

// #endregion

// #region Load measure

/**
 * What one catalogue load holds, measured after it lands (Decision #341, ruling E1 Q12): the inputs
 * of the in-isolate memory budget and of the switch to per-query search past it.
 */
export interface CatalogMeasure {
	/** Discoverable items per type. */
	items: Record<ExploreEntity, number>;
	/** The rows held beside the items: the profile directory (listed or not) and skills. */
	rows: { profiles: number; skills: number };
	/**
	 * The load as JSON, in UTF-8 bytes ({@link catalogBytes}): a stable proxy for its heap, which
	 * grows with it.
	 */
	bytes: number;
	/** The corpus read's wall time in ms, from the first query to the assembled catalogue. */
	loadMs: number;
	/** When the load completed (`Catalog.loadedAt`). */
	at: number;
}

/** The newest successful load's measure; `null` before the first. */
let lastMeasure: CatalogMeasure | null = null;

/**
 * The load as JSON, in pieces: each field, and each element of a list or map, one string at a time,
 * so no piece is larger than one item. A `Map` is written as its entry array and a `Set` as its
 * values. A field or element already written is written as `0`, because a shared object is held
 * once: the lookup maps (`byId`, `profileById`) share their values with `items` and
 * `profileByHandle`, and would otherwise count most of the load twice. Below that level each piece is
 * plain `JSON.stringify`, which keeps the measure to about half the cost of a full dedupe.
 */
function* catalogPieces(catalog: Catalog): Generator<string> {
	const seen = new WeakSet<object>();
	const once = (value: unknown): string => {
		if (value !== null && typeof value === "object") {
			if (seen.has(value)) return "0";
			seen.add(value);
		}
		return JSON.stringify(value) ?? "null";
	};
	let fields = 0;
	yield "{";
	for (const [key, value] of Object.entries(catalog)) {
		if (value === undefined) continue;
		yield `${fields++ > 0 ? "," : ""}${JSON.stringify(key)}:`;
		if (!(Array.isArray(value) || value instanceof Map || value instanceof Set)) {
			yield once(value);
			continue;
		}
		let elements = 0;
		yield "[";
		for (const element of value) {
			const comma = elements++ > 0 ? "," : "";
			yield value instanceof Map
				? `${comma}[${JSON.stringify(element[0])},${once(element[1])}]`
				: comma + once(element);
		}
		yield "]";
	}
	yield "}";
}

/**
 * The load as one JSON string, exactly as {@link catalogBytes} counts it. For tests and diagnosis:
 * the measure itself never builds it, because at scale it is as large as the load.
 */
export function catalogJson(catalog: Catalog): string {
	return [...catalogPieces(catalog)].join("");
}

/** The UTF-8 byte length of {@link catalogJson}, counted one piece at a time. */
export function catalogBytes(catalog: Catalog): number {
	const encoder = new TextEncoder();
	let bytes = 0;
	for (const piece of catalogPieces(catalog)) bytes += encoder.encode(piece).length;
	return bytes;
}

/** A load's measure: its items per type, the rows beside them, its JSON size and its read time. */
export function measureCatalog(catalog: Catalog, loadMs: number): CatalogMeasure {
	const items = Object.fromEntries(ExploreEntity.options.map((type) => [type, 0])) as Record<
		ExploreEntity,
		number
	>;
	for (const item of catalog.items) items[item.type]++;
	return {
		items,
		rows: {
			profiles: catalog.profileById.size,
			skills: catalog.skillLabels.length,
		},
		bytes: catalogBytes(catalog),
		loadMs,
		at: catalog.loadedAt,
	};
}

/** One debug line: `[explore] catalogue load: 312 ms, 1234567 bytes; items services=… ; rows …`. */
function describeMeasure(m: CatalogMeasure): string {
	const items = Object.entries(m.items).map(([type, n]) => `${type}=${n}`).join(" ");
	const rows = Object.entries(m.rows).map(([kind, n]) => `${kind}=${n}`).join(" ");
	const ms = Math.round(m.loadMs);
	return `[explore] catalogue load: ${ms} ms, ${m.bytes} bytes; items ${items}; rows ${rows}`;
}

/**
 * Measure a load that landed, log it at debug and hold it to the budget ({@link checkBudget}). A
 * measure that throws never fails the load.
 */
function recordMeasure(catalog: Catalog, loadMs: number): void {
	try {
		lastMeasure = measureCatalog(catalog, loadMs);
		console.debug(describeMeasure(lastMeasure));
		checkBudget(lastMeasure);
	} catch (error) {
		console.warn(`[explore] catalogue measure failed: ${error}`);
	}
}

/** The newest successful load's measure ({@link measureCatalog}); `null` before the first load lands. */
export function lastCatalogMeasure(): CatalogMeasure | null {
	return lastMeasure;
}

// #endregion

// #region Load budget

/** The in-isolate catalogue budget's numbers ({@link CATALOG_BUDGET}). */
export interface CatalogBudget {
	/** The JSON size ({@link CatalogMeasure.bytes}) a load reaches the budget at, in bytes. */
	bytes: number;
	/** The reload p95 ({@link reloadP95}) that reaches the budget, in ms. */
	reloadP95Ms: number;
	/** How many recent loads the p95 is taken over; it is judged only once that many have landed. */
	window: number;
}

/**
 * The in-isolate catalogue budget (Decision #740, ruling O·Q12 step 3; Decision #341, ruling E1 Q12):
 * 32 MiB of JSON per isolate, or a 1 s p95 reload over the last twelve loads, whichever comes first.
 * 32 MiB of JSON is about 48 MiB of heap, and about 96 MiB while {@link withheldCatalog}'s variant is
 * held beside it: under a tenth of the 1 GiB container it was sized against. At the seed's mix it is
 * about 11,000 items. Twelve loads are at least an hour at {@link CATALOG_TTL_MS}.
 *
 * A load at or past it still lands and is served. The isolate warns the ops log once a day
 * ({@link LogBackendService.recordServerWarning}) that the switch to per-query search is due, as
 * SYSTEM_ARCHITECTURE.md §Caching Strategy plans it.
 */
export const CATALOG_BUDGET: Readonly<CatalogBudget> = Object.freeze({
	bytes: 32 * 1024 * 1024,
	reloadP95Ms: 1000,
	window: 12,
});

/** One measure at or past its budget, as the warning names it. */
export interface CatalogBudgetBreach {
	measure: "bytes" | "reload_p95_ms";
	value: number;
	budget: number;
}

/** Writes the day's one warning: the ops log, or a test's capture. */
export type CatalogBudgetWarner = (
	message: string,
	breaches: CatalogBudgetBreach[],
	measure: CatalogMeasure,
) => void;

/**
 * The 95th percentile of `samples`, interpolated between the two nearest ranks (a spreadsheet's
 * `PERCENTILE.INC`). Over twelve loads it sits between the two slowest: one slow load alone moves it
 * by under half its excess, and two set it. `0` for no samples.
 */
export function reloadP95(samples: readonly number[]): number {
	if (samples.length === 0) return 0;
	const sorted = [...samples].sort((a, b) => a - b);
	const rank = 0.95 * (sorted.length - 1);
	const low = Math.floor(rank);
	const high = Math.ceil(rank);
	return sorted[low] + (sorted[high] - sorted[low]) * (rank - low);
}

/**
 * The measures at or past `budget`: the load's JSON size, and the reload p95 over the newest window of
 * `recentLoadMs` once it is full. Empty within budget.
 */
export function catalogBudgetBreaches(
	measure: CatalogMeasure,
	recentLoadMs: readonly number[],
	budget: CatalogBudget = CATALOG_BUDGET,
): CatalogBudgetBreach[] {
	const breaches: CatalogBudgetBreach[] = [];
	if (measure.bytes >= budget.bytes) {
		breaches.push({ measure: "bytes", value: measure.bytes, budget: budget.bytes });
	}
	if (recentLoadMs.length >= budget.window) {
		const p95 = reloadP95(recentLoadMs.slice(-budget.window));
		if (p95 >= budget.reloadP95Ms) {
			breaches.push({
				measure: "reload_p95_ms",
				value: Math.round(p95),
				budget: budget.reloadP95Ms,
			});
		}
	}
	return breaches;
}

/** The budget this isolate holds its loads to: {@link CATALOG_BUDGET}, or a test's. */
let isolateBudget: CatalogBudget = CATALOG_BUDGET;
/** The read times of this isolate's recent loads, newest last, at most one window. */
let recentLoadMs: number[] = [];
/** The UTC day (`YYYY-MM-DD`) this isolate last warned on; `null` before its first warning. */
let warnedOn: string | null = null;

/** The ops-log warning: one `warn` row, `source: "server"`, scope `explore.catalogue`. */
const warnOpsLog: CatalogBudgetWarner = (message, breaches, measure) => {
	void LogBackendService.recordServerWarning(message, {
		scope: "explore.catalogue",
		data: { breaches, measure },
	});
};
let warnBudget: CatalogBudgetWarner = warnOpsLog;

/** The warning's line, naming each measure past its budget and its value. */
function describeBreaches(breaches: CatalogBudgetBreach[]): string {
	const parts = breaches.map((b) =>
		b.measure === "bytes"
			? `${b.value} bytes of JSON (budget ${b.budget})`
			: `a reload p95 of ${b.value} ms over the last ${isolateBudget.window} loads (budget ${b.budget} ms)`
	);
	return `[explore] the catalogue is past its in-isolate budget: ${parts.join("; ")}. ` +
		"The switch to per-query search is due (Decision #341 E1 Q12, #740).";
}

/** Note a landed load's read time, and warn once per UTC day while a load is past the budget. */
function checkBudget(measure: CatalogMeasure): void {
	recentLoadMs.push(measure.loadMs);
	if (recentLoadMs.length > isolateBudget.window) {
		recentLoadMs = recentLoadMs.slice(-isolateBudget.window);
	}
	const breaches = catalogBudgetBreaches(measure, recentLoadMs, isolateBudget);
	if (breaches.length === 0) return;
	const day = new Date(measure.at).toISOString().slice(0, 10);
	if (warnedOn === day) return;
	warnedOn = day;
	warnBudget(describeBreaches(breaches), breaches, measure);
}

/**
 * Swap the budget and the warning's writer for a test's, and forget the recent loads and the day's
 * warning. `null` restores {@link CATALOG_BUDGET} and the ops log. Tests only.
 */
export function setCatalogBudgetForTesting(
	options: { budget?: Partial<CatalogBudget>; warn?: CatalogBudgetWarner } | null,
): void {
	isolateBudget = { ...CATALOG_BUDGET, ...options?.budget };
	warnBudget = options?.warn ?? warnOpsLog;
	recentLoadMs = [];
	warnedOn = null;
}

// #endregion

// #region Reads

/*
 * The project-shaped column lists, named once. Both the public catalogue read and the owner's
 * preview read ({@link readProjectPreview}) select through these, so the brief an owner previews and
 * the brief a freelancer opens are mapped from the same columns by the same {@link assemble} — a
 * second list would be a second mapping, and the preview would drift from the page it promises to
 * mirror the first time one of them gained a column.
 */
const PROJECT_COLUMNS =
	"id, slug, owner_user_id, owner_team_id, client_business_id, title, description_text, format, structure_variation, currency, budget_type, budget_amount_cents, nda_required, screening_questions, created_at";
const STAGE_COLUMNS =
	"id, project_id, name, slug, description_text, sort_order, status, skills, unit_price_cents, capacity, seat_count, start_trigger_type, start_dependency_stage_id, fixed_start_date, started_at, hire_trigger_active, nda_required, chain_reaction, default_tasks, is_personal";
const STAFFING_ROLE_COLUMNS =
	"id, project_stage_id, role_title, quantity, budget_amount_cents, skills, allow_proposals";
const OPEN_SEAT_COLUMNS =
	"id, project_stage_id, description_of_need, budget_min_cents, budget_max_cents, status";

/*
 * The listing-shaped column lists, named once for the same reason: the public catalogue load and the
 * single-listing read ({@link readListing}) map a listing through one {@link assemble}, so they must
 * select the same columns.
 */
const LISTING_COLUMNS = DISCOVERY_LISTING_COLUMNS;
const BLUEPRINT_COLUMNS =
	"id, slug, owner_type, owner_team_id, freelancer_profile_id, delivery_model, price_cents, ticket_price_cents, session_price_cents, currency, free_revisions, extra_revision_price_cents, max_seats_per_cohort, intake_fields, stage_template, team_roles, deliverables, session_minutes, session_count, session_plan, session_rolling, pricing_unit, turnaround_days, rating_average, rating_count";
const PRODUCT_COLUMNS =
	"id, slug, owner_user_id, owner_team_id, format, category, price_cents, currency, licence, attribution_required, file_manifest, compatibility, specs, span, rating_average, rating_count";
const FILE_COLUMNS = "id, bucket_id, storage_path, metadata";

/**
 * The listing rows a discovery read returned, each parsed by `DiscoveryListingRowSchema`. A row the
 * schema refuses is dropped and named in a warning rather than failing the read: the catalogue load is
 * every seller's storefront, and one malformed row must not take it down. The contract test
 * (`catalogue-tables.contract.test.ts`) keeps the schema and the table in step, so a drop is drift
 * that reached a database before the test, never a routine event.
 */
export function discoveryListings(rows: readonly unknown[]): ListingRow[] {
	return rows.flatMap((row) => {
		const checked = checkListingRow(DiscoveryListingRowSchema, row);
		if (checked.ok) return [checked.row];
		console.warn(`[explore] listing dropped from discovery: ${checked.message}`);
		return [];
	});
}

/** Throw a load failure with the table named, so a broken policy is diagnosable from the log. */
function fail(table: string, message: string): never {
	throw new Error(`explore catalogue: reading ${table} failed — ${message}`);
}

/**
 * PostgREST's `max_rows` (`supabase/config.toml`): the most rows one response carries. A longer
 * result is cut to this length WITHOUT an error, so every catalogue read pages under it.
 */
export const PAGE_ROWS = 1000;

/** One keyset page: rows in key order, strictly after `after` (`null` = the first page), at most `limit`. */
export type PageReader = (
	after: string | null,
	limit: number,
) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;

/**
 * Every row a page reader can reach, read in keyset pages so the `max_rows` cap can never silently
 * truncate a table. A page shorter than {@link PAGE_ROWS} is the last one, which is why the page size
 * must equal the server cap: a larger page would come back cut and read as the end.
 */
export async function readAllPages<T>(
	label: string,
	key: keyof T & string,
	page: PageReader,
): Promise<T[]> {
	const out: T[] = [];
	let after: string | null = null;
	for (;;) {
		const { data, error } = await page(after, PAGE_ROWS);
		if (error) fail(label, error.message);
		const rows = (data ?? []) as T[];
		out.push(...rows);
		if (rows.length < PAGE_ROWS) return out;
		after = String(rows[rows.length - 1][key]);
	}
}

/** The slice of a PostgREST filter builder a keyset page needs. */
interface KeysetQuery {
	gt(column: string, value: string): KeysetQuery;
	order(column: string): { limit(count: number): ReturnType<PageReader> };
}

/** Every row of `base()` (a filtered select), paged by its unique `key` column. */
function readTable<T>(label: string, key: keyof T & string, base: () => KeysetQuery): Promise<T[]> {
	return readAllPages<T>(
		label,
		key,
		(after, limit) => (after === null ? base() : base().gt(key, after)).order(key).limit(limit),
	);
}

/**
 * `select … where id in (…)`, chunked so a long id list never exceeds a URL's length, the chunks read
 * in parallel. A chunk that comes back at the row cap may have been cut, so it is halved and re-read.
 */
async function byIds<T>(
	db: SupabaseClient,
	schema: string,
	table: string,
	columns: string,
	column: string,
	ids: readonly string[],
): Promise<T[]> {
	const unique = [...new Set(ids.filter((id) => !!id))];
	const read = async (chunk: string[]): Promise<T[]> => {
		const { data, error } = await db.schema(schema).from(table).select(columns).in(column, chunk);
		if (error) fail(`${schema}.${table}`, error.message);
		const rows = (data ?? []) as T[];
		if (rows.length < PAGE_ROWS) return rows;
		if (chunk.length === 1) fail(`${schema}.${table}`, `over ${PAGE_ROWS} rows for one ${column}`);
		const mid = chunk.length >> 1;
		const halves = await Promise.all([read(chunk.slice(0, mid)), read(chunk.slice(mid))]);
		return halves.flat();
	};
	const chunks: string[][] = [];
	for (let i = 0; i < unique.length; i += 100) chunks.push(unique.slice(i, i + 100));
	return (await Promise.all(chunks.map(read))).flat();
}

/** The seats people hold or held on the limited stages among `stages`; an unlimited one needs no count. */
function readTakenSeats(db: SupabaseClient, stages: readonly StageRow[]): Promise<TakenSeatRow[]> {
	return byIds<TakenSeatRow>(
		db,
		"projects",
		"stage_assignments",
		"project_stage_id, status",
		"project_stage_id",
		stages.filter((s) => s.capacity === "limited").map((s) => s.id),
	);
}

async function readCatalog(): Promise<Catalog> {
	const db = getAnonClient();

	const [
		profiles,
		listings,
		articles,
		projects,
		skillRows,
		penalties,
		railReady,
		clientTrust,
		weightsRes,
		starterRes,
		trendingRes,
	] = await Promise
		.all([
			readTable<ProfileRow>(
				"org.profiles_index",
				"entity_id",
				() =>
					db.schema("org").from("profiles_index").select(
						"entity_id, entity_type, handle, name, headline, languages, location, city, rating_as_client, reviews_as_client, rating_as_freelancer, reviews_as_freelancer, active_project_count, total_project_count, member_count, listed, avatar_bucket, avatar_path, banner_bucket, banner_path, verified, skills, joined_at, verification_tier, language_codes, delivered_count, showcase_bucket, showcase_path, standing_level, standing_label, discovery_weight_bp, busy_until, delivery_pace, delivery_ratio, verification_stamp, contact_handle, contact_name, reliability_efficiency, avatar_suggestive, banner_suggestive, showcase_suggestive",
					),
			),
			readTable<{ id: string }>(
				"catalogue.listings",
				"id",
				() =>
					db.schema("catalogue").from("listings").select(LISTING_COLUMNS).eq("status", "published"),
			).then(discoveryListings),
			// No `body`: no card renders it, and the view page reads its one article's (`readArticleBody`).
			readTable<ArticleRow>(
				"catalogue.articles",
				"id",
				() =>
					db.schema("catalogue").from("articles").select(
						"id, slug, owner_user_id, owner_team_id, title, topic, summary, cover_file_id, read_minutes, status, published_at, created_at, updated_at",
					).eq("status", "published"),
			),
			readTable<ProjectRow>(
				"projects.projects",
				"id",
				() =>
					db.schema("projects").from("projects").select(PROJECT_COLUMNS).eq("status", "active")
						.eq("visibility", "public"),
			),
			readTable<{ id: string; slug: string; label: string }>(
				"org.skills",
				"id",
				() => db.schema("org").from("skills").select("id, slug, label"),
			),
			// The trust penalty's denormalised cache (security.fn_recalc_penalty_aggregates keeps it). No
			// client role may read it (G15, Decision #629), so it is read with the service role; it only
			// orders the list and is never put on an item.
			readTable<PenaltyRow>(
				"search.profiles_index",
				"entity_id",
				() =>
					getServiceClient().schema("search").from("profiles_index").select(
						"entity_id, discovery_penalty",
					)
						.gt("discovery_penalty", 0),
			),
			// Who may stand on the curated people rails (Decision #670). The table is private to each
			// seller (no client grant), so it is read with the service role; only the ids leave it, and
			// only the Home's people rails filter by them.
			readTable<RailReadyRow>(
				"search.discovery_readiness",
				"subject_id",
				() =>
					getServiceClient().schema("search").from("discovery_readiness").select("subject_id")
						.eq("rail_eligible", true),
			),
			// Shown scores only (from 3 reviews, the table's policy); a warned one demotes the client's
			// openings (Decision #486 (C)).
			readTable<ClientTrustRow>(
				"reviews.client_trust_scores",
				"subject_id",
				() =>
					db.schema("reviews").from("client_trust_scores").select("subject_id, score, review_count")
						.lt("score", CLIENT_TRUST_WARN_BELOW),
			),
			db.schema("search").rpc("ranking_weights"),
			getServiceClient().schema("search").rpc("fn_starter_boost_inputs"),
			db.schema("search").rpc("trending_entities", {
				p_days: TRENDING_WINDOW_DAYS,
				p_limit: TRENDING_READ_LIMIT,
			}),
		]);
	if (weightsRes.error) fail("search.ranking_weights()", weightsRes.error.message);
	if (starterRes.error) fail("search.fn_starter_boost_inputs()", starterRes.error.message);
	if (trendingRes.error) fail("search.trending_entities()", trendingRes.error.message);

	const weightRows = (weightsRes.data ?? []) as RankingWeightRow[];
	const { missing } = resolveWeights(weightRows);
	if (missing.length > 0 && !reportedMissingWeights) {
		reportedMissingWeights = true;
		console.warn(
			`[explore] search.search_weights holds no row for ${
				missing.join(", ")
			}; those factors score 0 until the reference seed (00005050) is applied.`,
		);
	}

	const blueprintIds = listings.map((l) => l.service_blueprint_id).filter((x): x is string => !!x);
	const productIds = listings.map((l) => l.product_id).filter((x): x is string => !!x);
	const listingIds = listings.map((l) => l.id);
	const projectIds = projects.map((p) => p.id);

	const [blueprints, products, media, listingSkills, stages, requiredSkills, listingTags] =
		await Promise.all([
			byIds<BlueprintRow>(
				db,
				"marketplace",
				"service_blueprints",
				BLUEPRINT_COLUMNS,
				"id",
				blueprintIds,
			),
			byIds<ProductRow>(
				db,
				"catalogue",
				"products",
				PRODUCT_COLUMNS,
				"id",
				productIds,
			),
			byIds<ListingMediaRow>(
				db,
				"catalogue",
				"listing_media",
				LISTING_MEDIA_COLUMNS,
				"listing_id",
				listingIds,
			),
			byIds<{ listing_id: string; skill_id: string }>(
				db,
				"catalogue",
				"listing_skills",
				"listing_id, skill_id",
				"listing_id",
				listingIds,
			),
			byIds<StageRow>(
				db,
				"projects",
				"project_stages",
				STAGE_COLUMNS,
				"project_id",
				projectIds,
			),
			byIds<{ project_id: string; skill_id: string }>(
				db,
				"projects",
				"project_required_skills",
				"project_id, skill_id",
				"project_id",
				projectIds,
			),
			byIds<ListingTagRow>(
				db,
				"catalogue",
				"listing_tags",
				"listing_id, tag",
				"listing_id",
				listingIds,
			),
		]);

	const stageIds = stages.map((s) => s.id);
	const fileIds = articles.map((a) => a.cover_file_id).filter((x): x is string => !!x);
	// The covers ride the media batch for their suggestive mark only; a cover still maps from its row.
	const [roles, seats, takenSeats, files, mediaRefs] = await Promise.all([
		byIds<StaffingRoleRow>(
			db,
			"projects",
			"stage_staffing_roles",
			STAFFING_ROLE_COLUMNS,
			"project_stage_id",
			stageIds,
		),
		byIds<OpenSeatRow>(
			db,
			"projects",
			"stage_open_seats",
			OPEN_SEAT_COLUMNS,
			"project_stage_id",
			stageIds,
		),
		// How full a limited stage is (Decision #777). A visitor holds no grant on the roster, so it is read
		// with the service role: only the number of seats left goes out, never who holds one.
		readTakenSeats(getServiceClient(), stages),
		byIds<FileRow>(db, "files", "items", FILE_COLUMNS, "id", fileIds),
		fetchPublicMedia(db, [...listingMediaFileIds(media), ...fileIds]),
	]);

	return assemble({
		profiles,
		listings,
		blueprints,
		products,
		articles,
		projects,
		stages,
		roles,
		seats,
		takenSeats,
		media,
		mediaRefs,
		files,
		listingSkills,
		listingTags,
		requiredSkills,
		skillRows,
		penalties,
		railReady,
		clientTrust,
		weights: weightRows,
		starter: StarterBoostInputsSchema.parse(starterRes.data),
		trending: (trendingRes.data ?? []) as TrendingEntityRow[],
	});
}

/**
 * One project, read AS ITS OWNER, mapped exactly as the public catalogue maps a project — the source
 * of the owner's brief preview (`/projects/[slug]/preview`).
 *
 * The catalogue cannot answer this: it holds `active` + `public` projects only, so a draft — the very
 * thing an owner previews before publishing — is not in it, and a published brief in it can be up to
 * one TTL behind the edit the owner just made. So this reads the rows fresh with the owner's own token
 * (RLS decides; nothing here widens what they can see) and runs them through {@link assemble} beside
 * the loaded catalogue's profile directory, so the owner, client and skill labels resolve from the
 * same rows a freelancer's page resolves them from.
 *
 * Never cached and never merged into the shared catalogue: it is one viewer's answer, read with one
 * viewer's token, and the module header explains why that must not reach the process-wide entry.
 *
 * `null` when the slug matches no project the token can read.
 */
export async function readProjectPreview(
	accessToken: string,
	slug: string,
	catalog: Catalog,
): Promise<Catalog | null> {
	const db = getUserClient(accessToken);
	const { data, error } = await db.schema("projects").from("projects").select(PROJECT_COLUMNS)
		.eq("slug", slug).maybeSingle();
	if (error) fail("projects.projects", error.message);
	if (!data) return null;
	const project = data as ProjectRow;

	const [stages, requiredSkills, skillsRes] = await Promise.all([
		byIds<StageRow>(db, "projects", "project_stages", STAGE_COLUMNS, "project_id", [project.id]),
		byIds<{ project_id: string; skill_id: string }>(
			db,
			"projects",
			"project_required_skills",
			"project_id, skill_id",
			"project_id",
			[project.id],
		),
		getAnonClient().schema("org").from("skills").select("id, slug, label"),
	]);
	if (skillsRes.error) fail("org.skills", skillsRes.error.message);
	const stageIds = stages.map((s) => s.id);
	const [roles, seats, takenSeats] = await Promise.all([
		byIds<StaffingRoleRow>(
			db,
			"projects",
			"stage_staffing_roles",
			STAFFING_ROLE_COLUMNS,
			"project_stage_id",
			stageIds,
		),
		byIds<OpenSeatRow>(
			db,
			"projects",
			"stage_open_seats",
			OPEN_SEAT_COLUMNS,
			"project_stage_id",
			stageIds,
		),
		readTakenSeats(db, stages),
	]);

	const single = assemble({
		profiles: [...catalog.profileById.values()],
		listings: [],
		blueprints: [],
		products: [],
		articles: [],
		projects: [project],
		stages,
		roles,
		seats,
		takenSeats,
		media: [],
		files: [],
		listingSkills: [],
		requiredSkills,
		skillRows: (skillsRes.data ?? []) as Array<{ id: string; slug: string; label: string }>,
	});
	const item = single.byId.get(project.slug);
	const entry = single.projectBySlug.get(project.slug);
	if (!item || !entry) return null;

	// The loaded catalogue with this one project laid over it — a per-request copy of the two maps the
	// view composer reads a project through, never a write to the shared snapshot.
	return {
		...catalog,
		byId: new Map(catalog.byId).set(item.id, item),
		projectBySlug: new Map(catalog.projectBySlug).set(item.id, entry),
	};
}

/**
 * One PUBLISHED service or product listing, read fresh from Postgres and laid over the loaded
 * catalogue — the source the booking and instantiate paths resolve a listing from when
 * `EXPLORE_BACKEND_LIVE` is on.
 *
 * The shared catalogue is the wrong source for a WRITE: it can be a full TTL behind the seller (a
 * repriced stage, a new intake question, an unpublish), and {@link peekCatalog} serves the last good
 * load indefinitely when reloads fail. A buyer committing against a listing must be validated against
 * the listing as it stands now. This reads the listing row, its subject (blueprint or product), its
 * gallery and its skills — as `anon`, because a listing is public by definition and RLS decides what
 * `anon` sees — and maps them through {@link assemble} beside the catalogue's profile directory, so
 * the item, owner and stage template resolve exactly as the page that showed them did.
 *
 * Never merged into the shared snapshot: the overlay is a per-request copy of the maps the view
 * composer and the booking service read. `null` when the id names no published listing.
 *
 * With `asOwner` the read is the seller's PREVIEW of their own listing instead: their token, any
 * status but archived, and `null` — never a refusal that would confirm the listing exists — when it
 * is not theirs.
 */
export async function readListing(
	itemId: string,
	catalog: Catalog,
	asOwner?: OwnerRead,
): Promise<Catalog | null> {
	const kind = itemId.startsWith("svc-") ? "service" : itemId.startsWith("prd-") ? "product" : null;
	if (!kind) return null;
	const db = asOwner ? asOwner.client ?? getUserClient(asOwner.accessToken) : getAnonClient();

	let blueprint: BlueprintRow | null = null;
	let product: ProductRow | null = null;
	if (kind === "service") {
		const { data, error } = await db.schema("marketplace").from("service_blueprints")
			.select(BLUEPRINT_COLUMNS).eq("slug", itemId).maybeSingle();
		if (error) fail("marketplace.service_blueprints", error.message);
		blueprint = data as BlueprintRow | null;
	} else {
		const { data, error } = await db.schema("catalogue").from("products")
			.select(PRODUCT_COLUMNS).eq("slug", itemId).maybeSingle();
		if (error) fail("catalogue.products", error.message);
		product = data as ProductRow | null;
	}
	const subjectId = blueprint?.id ?? product?.id;
	if (!subjectId) return null;

	let listingQuery = db.schema("catalogue").from("listings")
		.select(LISTING_COLUMNS)
		.eq(kind === "service" ? "service_blueprint_id" : "product_id", subjectId);
	if (!asOwner) listingQuery = listingQuery.eq("status", "published");
	const { data: listingData, error: listingError } = await listingQuery.limit(1);
	if (listingError) fail("catalogue.listings", listingError.message);
	const listing = discoveryListings((listingData ?? []) as unknown[])[0];
	if (!listing) return null;
	if (asOwner && (listing.status === "archived" || !asOwner.owns(listing))) return null;

	const [media, listingSkills, listingTags, skillsRes] = await Promise.all([
		byIds<ListingMediaRow>(db, "catalogue", "listing_media", LISTING_MEDIA_COLUMNS, "listing_id", [
			listing.id,
		]),
		byIds<{ listing_id: string; skill_id: string }>(
			db,
			"catalogue",
			"listing_skills",
			"listing_id, skill_id",
			"listing_id",
			[listing.id],
		),
		byIds<ListingTagRow>(db, "catalogue", "listing_tags", "listing_id, tag", "listing_id", [
			listing.id,
		]),
		db.schema("org").from("skills").select("id, slug, label"),
	]);
	if (skillsRes.error) fail("org.skills", skillsRes.error.message);
	// An anonymous read carries the mark; the request's viewer decides whether a marked frame shows.
	const [refs, withhold] = await Promise.all([
		fetchPublicMedia(db, listingMediaFileIds(media)),
		viewerWithholdsSuggestive(),
	]);
	const mediaRefs = shownRefs(refs, withhold);

	const single = assemble({
		profiles: [...catalog.profileById.values()],
		listings: [listing],
		blueprints: blueprint ? [blueprint] : [],
		products: product ? [product] : [],
		articles: [],
		projects: [],
		stages: [],
		roles: [],
		seats: [],
		media,
		mediaRefs,
		files: [],
		listingSkills,
		listingTags,
		requiredSkills: [],
		skillRows: (skillsRes.data ?? []) as Array<{ id: string; slug: string; label: string }>,
	});
	const item = single.byId.get(itemId);
	if (!item) return null;

	const entity: CatalogEntity = blueprint
		? { kind: "service_blueprint", id: blueprint.id }
		: { kind: "product", id: product!.id };
	return {
		...catalog,
		byId: new Map(catalog.byId).set(item.id, item),
		entityById: new Map(catalog.entityById).set(item.id, entity),
		blueprintBySlug: blueprint
			? new Map(catalog.blueprintBySlug).set(item.id, blueprint)
			: catalog.blueprintBySlug,
		productBySlug: product
			? new Map(catalog.productBySlug).set(item.id, product)
			: catalog.productBySlug,
		galleryById: new Map(catalog.galleryById).set(item.id, single.galleryById.get(item.id) ?? []),
		listingIdById: new Map(catalog.listingIdById).set(item.id, listing.id),
		listingTermsById: new Map(catalog.listingTermsById).set(
			item.id,
			single.listingTermsById.get(item.id) ?? { tags: [], seoDescription: "" },
		),
	};
}

// #endregion

// #region Mapping

/** A numeric column PostgREST may return as a string (`numeric` is serialised as text). */
function num(value: number | string | null | undefined): number {
	const n = typeof value === "string" ? Number(value) : value ?? 0;
	return Number.isFinite(n) ? n : 0;
}

/**
 * Minor units → major units for the corpus's major-unit numeric fields (`ticketPrice`, …), through the
 * currency's own exponent — a JPY listing's `5000` is ¥5,000, not ¥50.
 */
function major(cents: number | null | undefined, currency: string): number | undefined {
	return cents === null || cents === undefined
		? undefined
		: toMajorUnits(cents, currency) ?? undefined;
}

/** The placeholder a stored image's metadata carries, when extraction recorded one. */
export function placeholderOf(file: FileRow | undefined): ImagePlaceholder | undefined {
	const media = file?.metadata && typeof file.metadata === "object"
		? (file.metadata as { media?: { blurhash?: unknown; colors?: unknown } }).media
		: undefined;
	const blurhash = typeof media?.blurhash === "string" ? media.blurhash : undefined;
	return blurhash ? { blurhash } : undefined;
}

/** The measured pixel dimensions a stored image's metadata carries. */
export function dimensionsOf(file: FileRow | undefined): { width: number; height: number } | null {
	const media = file?.metadata && typeof file.metadata === "object"
		? (file.metadata as { media?: { width?: unknown; height?: unknown } }).media
		: undefined;
	const width = typeof media?.width === "number" ? media.width : 0;
	const height = typeof media?.height === "number" ? media.height : 0;
	return width > 0 && height > 0 ? { width, height } : null;
}

const SERVICE_TYPE: Record<BlueprintRow["delivery_model"], ServiceType> = {
	pipeline: "Pipeline",
	one_off: "One-Off",
	direct_deliverable: "Direct Deliverable",
	session: "Session",
	group_session: "Group Session",
};

/** The profile types the discovery taxonomy files each directory row under. */
const PROFILE_TYPE: Record<ProfileRow["entity_type"], ProfileItem["type"]> = {
	user: "users",
	freelancer: "freelancers",
	team: "teams",
	business: "businesses",
};

/** Dual-track reputation from the directory's split ratings; a track with no reviews is absent. */
function dualRating(p: ProfileRow): DualRating | undefined {
	const helperCount = p.reviews_as_freelancer ?? 0;
	const clientCount = p.reviews_as_client ?? 0;
	const rating: DualRating = {};
	if (helperCount > 0) {
		rating.asHelper = { value: num(p.rating_as_freelancer), count: helperCount };
	}
	if (clientCount > 0) rating.asClient = { value: num(p.rating_as_client), count: clientCount };
	return rating.asHelper || rating.asClient ? rating : undefined;
}

/** A product's stored masonry weight, clamped to the three the card draws. */
function spanOf(span: number): 1 | 2 | 3 {
	return span >= 3 ? 3 : span <= 1 ? 1 : 2;
}

/** A seller's {@link DeliveryRecord}; a figure the row does not carry reads as delivering as promised. */
function deliveryRecordOf(p: ProfileRow): DeliveryRecord {
	return {
		busyUntil: p.busy_until,
		pace: num(p.delivery_pace) || 1,
		ratio: num(p.delivery_ratio) || 1,
	};
}

/** The delivery time a service states, in days: its own, or its stages' added up. `null` for a session. */
function turnaroundOf(bp: BlueprintRow): number | null {
	const stages = () =>
		stagesTurnaroundDays(parseStoredList(BlueprintStageSchema, bp.stage_template));
	if (bp.delivery_model === "pipeline") return stages();
	if (bp.delivery_model === "one_off") return bp.turnaround_days ?? stages();
	return bp.delivery_model === "direct_deliverable" ? bp.turnaround_days ?? null : null;
}

/** Whether a service is a job delivered by a date, rather than time booked on a calendar. */
function isDelivered(bp: BlueprintRow): boolean {
	return bp.delivery_model !== "session" && bp.delivery_model !== "group_session";
}

/**
 * A seller's delivery-efficiency composite, 0–1, as Standing stored it (Decision #587). `undefined`
 * for a buyer, or a row read without the column, so the term stays off rather than reading as zero.
 */
function efficiencyOf(p: ProfileRow): number | undefined {
	if (p.entity_type !== "freelancer" && p.entity_type !== "team") return undefined;
	const raw = p.reliability_efficiency;
	if (raw === null || raw === undefined || raw === "") return undefined;
	const value = Number(raw);
	return Number.isFinite(value) ? value : undefined;
}

/** The discovery-signal kind a directory row is viewed and saved as. */
const PROFILE_ENTITY: Record<ProfileRow["entity_type"], DiscoveryEntityKind> = {
	user: "user",
	freelancer: "freelancer",
	team: "team",
	business: "business",
};

const DAY_MS = 86_400_000;

/** The raw reads {@link assemble} maps — exported so a test can build a catalogue from rows. */
export type CatalogInputs = Inputs;

interface Inputs {
	profiles: ProfileRow[];
	listings: ListingRow[];
	blueprints: BlueprintRow[];
	products: ProductRow[];
	articles: ArticleRow[];
	projects: ProjectRow[];
	stages: StageRow[];
	roles: StaffingRoleRow[];
	seats: OpenSeatRow[];
	/** The seats people hold on limited stages; absent = nobody holds one. */
	takenSeats?: TakenSeatRow[];
	media: ListingMediaRow[];
	/**
	 * `files.get_public_media` for the media rows' files and the article covers (the covers for their
	 * suggestive mark); absent = no listing picture is public.
	 */
	mediaRefs?: ReadonlyMap<string, MediaRef>;
	/** Article cover files. */
	files: FileRow[];
	listingSkills: Array<{ listing_id: string; skill_id: string }>;
	/** Search tags; absent = no listing has any. */
	listingTags?: ListingTagRow[];
	requiredSkills: Array<{ project_id: string; skill_id: string }>;
	skillRows: Array<{ id: string; slug: string; label: string }>;
	/** Penalised entities; absent = nobody is penalised. */
	penalties?: PenaltyRow[];
	/** Rail-ready sellers (Decision #670); absent = nobody stands on the curated people rails. */
	railReady?: RailReadyRow[];
	/** Client parties' shown trust scores; absent = no client is warned. */
	clientTrust?: ClientTrustRow[];
	/** `search.ranking_weights()`; absent = every factor off, so every item scores 0. */
	weights?: RankingWeightRow[];
	/** `search.fn_starter_boost_inputs()`; absent = nobody has a verified portfolio, so nobody gets the starter boost. */
	starter?: StarterBoostInputs;
	/** `search.trending_entities()`, most active first; absent = no activity. */
	trending?: TrendingEntityRow[];
}

/** The inputs each assembled catalogue was built from: {@link withheldCatalog} assembles them again. */
const assembledFrom = new WeakMap<Catalog, Inputs>();
/** One withheld variant per catalogue (a variant is its own). */
const withheldVariants = new WeakMap<Catalog, Catalog>();

/** A directory row without its marked pictures. */
function withoutMarkedPictures(p: ProfileRow): ProfileRow {
	if (!p.avatar_suggestive && !p.banner_suggestive && !p.showcase_suggestive) return p;
	return {
		...p,
		...(p.avatar_suggestive ? { avatar_bucket: null, avatar_path: null } : {}),
		...(p.banner_suggestive ? { banner_bucket: null, banner_path: null } : {}),
		...(p.showcase_suggestive ? { showcase_bucket: null, showcase_path: null } : {}),
	};
}

/**
 * The raw reads with every picture that carries the suggestive mark left out: the directory's marked
 * avatar, banner and showcase, every marked listing frame and every marked article cover. `null` when
 * nothing is marked, so the load serves every viewer as it is.
 */
export function withheldInputs(input: Inputs): Inputs | null {
	const refs = input.mediaRefs ?? new Map<string, MediaRef>();
	const marked = new Set([...refs].filter(([, ref]) => ref.suggestive === true).map(([id]) => id));
	const profiles = input.profiles.map(withoutMarkedPictures);
	if (marked.size === 0 && profiles.every((p, i) => p === input.profiles[i])) return null;
	return {
		...input,
		profiles,
		mediaRefs: shownRefs(refs, true),
		files: input.files.filter((f) => !marked.has(f.id)),
	};
}

/**
 * The catalogue as a viewer under 18 may see it (Decision #686): assembled again from the same reads
 * with every marked picture left out ({@link withheldInputs}), so a card, a gallery, a cover, an owner
 * avatar and a seller's highlights fall back exactly as they do for a picture that was never there.
 * The full load's ranking, trending and load time are kept. Derived once per catalogue; a catalogue
 * with nothing marked, or one not built by {@link assemble}, is its own variant.
 */
export function withheldCatalog(catalog: Catalog): Catalog {
	const known = withheldVariants.get(catalog);
	if (known) return known;
	const input = assembledFrom.get(catalog);
	const withheld = input ? withheldInputs(input) : null;
	if (!withheld) {
		withheldVariants.set(catalog, catalog);
		return catalog;
	}
	const variant = assemble(withheld);
	const rank = new Map(catalog.items.map((item, i) => [item.id, i]));
	const at = (id: string) => rank.get(id) ?? Number.MAX_SAFE_INTEGER;
	const items = [...variant.items].sort((a, b) => at(a.id) - at(b.id));
	const out: Catalog = {
		...variant,
		items,
		byId: new Map(items.map((item) => [item.id, item])),
		scoreById: catalog.scoreById,
		trending: catalog.trending,
		loadedAt: catalog.loadedAt,
	};
	withheldVariants.set(catalog, out);
	withheldVariants.set(out, out);
	return out;
}

/** Assemble the mapped catalogue from the raw reads. Pure — every read has already happened. */
export function assemble(input: Inputs): Catalog {
	const catalog = assembleCatalog(input);
	assembledFrom.set(catalog, input);
	return catalog;
}

function assembleCatalog(input: Inputs): Catalog {
	const skillLabelById = new Map(input.skillRows.map((s) => [s.id, s.label]));
	const skillLabelBySlug = new Map(input.skillRows.map((s) => [s.slug, s.label]));
	const fileById = new Map(input.files.map((f) => [f.id, f]));
	const profileById = new Map(input.profiles.map((p) => [p.entity_id, p]));
	const blueprintById = new Map(input.blueprints.map((b) => [b.id, b]));
	const productById = new Map(input.products.map((p) => [p.id, p]));

	const urlOf = (file: FileRow | undefined) =>
		file ? publicObjectUrl(file.bucket_id, file.storage_path) ?? "" : "";

	/** The owner a row credits: its team when team-owned, else the accountable person. */
	const ownerOf = (userId: string, teamId: string | null): ExploreOwner | null => {
		const row = profileById.get(teamId ?? userId);
		if (!row) return null;
		const messageTo = messageTargetOf(row);
		return {
			handle: `@${row.handle}`,
			name: row.name,
			avatar: publicObjectUrl(row.avatar_bucket, row.avatar_path) ?? "",
			kind: row.entity_type,
			verified: row.verified,
			verificationStamp: stampOf(row.verification_stamp),
			...(messageTo ? { messageTo } : {}),
		};
	};

	const galleryById = new Map<string, CatalogMedia[]>();
	const listingIdById = new Map<string, string>();
	const listingTermsById = new Map<string, ListingSearchTerms>();
	const publicationById = new Map<string, CatalogPublication>();
	const tagsByListing = new Map<string, string[]>();
	for (const t of input.listingTags ?? []) {
		const list = tagsByListing.get(t.listing_id) ?? [];
		list.push(t.tag);
		tagsByListing.set(t.listing_id, list);
	}
	const termsOf = (l: ListingRow): ListingSearchTerms => ({
		tags: tagsByListing.get(l.id) ?? [],
		seoDescription: l.seo_description ?? "",
	});
	const mediaByListing = mediaRowsByListing(input.media);
	const mediaRefs = input.mediaRefs ?? new Map<string, MediaRef>();

	const skillsByListing = new Map<string, SkillRef[]>();
	for (const ls of input.listingSkills) {
		const label = skillLabelById.get(ls.skill_id);
		if (!label) continue;
		const list = skillsByListing.get(ls.listing_id) ?? [];
		list.push(resolveSkill(label));
		skillsByListing.set(ls.listing_id, list);
	}

	// #region Services + products (listings)
	const services: ServiceItem[] = [];
	const products: ProductItem[] = [];
	const blueprintBySlug = new Map<string, BlueprintRow>();
	const productBySlug = new Map<string, ProductRow>();
	const servicePricesByOwner = new Map<string, number[]>();
	const serviceCurrenciesByOwner = new Map<string, Set<string>>();
	const productCountByOwner = new Map<string, number>();
	const jobDaysByOwner = new Map<string, number[]>();
	const jobDaysByService = new Map<string, number>();
	const highlightsByOwner = new Map<string, string[]>();
	const highlight = (ownerKey: string, src: string | undefined) => {
		if (!src) return;
		const list = highlightsByOwner.get(ownerKey) ?? [];
		if (list.length < 3) list.push(src);
		highlightsByOwner.set(ownerKey, list);
	};

	for (const l of input.listings) {
		const owner = ownerOf(l.owner_user_id, l.owner_team_id);
		if (!owner) continue;
		const slots = listingMediaSlots(mediaByListing.get(l.id) ?? [], mediaRefs);
		const gallery: CatalogMedia[] = slots.map((s) => ({
			src: s.src,
			thumb: s.thumb,
			kind: s.kind,
			alt: s.alt,
			placeholder: s.placeholder,
			width: s.width ?? null,
			height: s.height ?? null,
		}));
		const source = {
			owner,
			skills: skillsByListing.get(l.id) ?? [],
			descriptionText: l.description_text,
			media: slots,
			delivery: l.delivery_label,
			updatedAt: l.updated_at,
			listedAt: l.published_at ?? l.created_at,
		};
		const ownerKey = owner.handle;

		if (l.kind === "service" && l.service_blueprint_id) {
			const bp = blueprintById.get(l.service_blueprint_id);
			if (!bp) continue;
			const serviceType = SERVICE_TYPE[bp.delivery_model];
			const item = listingCardItem(
				{
					...source,
					id: bp.slug,
					kind: "service",
					serviceType,
					title: l.title,
					category: l.category,
					currency: l.currency,
					pricing: {
						amount: major(l.amount_cents, l.currency) ?? 0,
						ticketPrice: major(bp.ticket_price_cents ?? l.ticket_price_cents, l.currency) ?? null,
						sessionPrice: major(bp.session_price_cents ?? l.session_price_cents, l.currency) ??
							null,
						freeRevisions: bp.free_revisions ?? l.free_revisions,
						extraRevisionPrice:
							major(bp.extra_revision_price_cents ?? l.extra_revision_price_cents, l.currency) ??
								null,
					},
					metrics: { avgRating: num(bp.rating_average), ratingCount: bp.rating_count ?? 0 },
					turnaroundDays: turnaroundOf(bp),
					stagePrices: bp.delivery_model === "one_off" || bp.delivery_model === "pipeline"
						? parseStoredList(BlueprintStageSchema, bp.stage_template).map((s) =>
							s.priceCents ?? null
						)
						: undefined,
					perHour: bp.pricing_unit === "per_hour",
				} satisfies ListingCardSource,
			);
			if (item.type !== "services") continue;
			highlight(ownerKey, item.media);
			services.push(item);
			blueprintBySlug.set(item.id, bp);
			if (isDelivered(bp)) {
				const days = serviceJobDays(item.turnaroundDays);
				jobDaysByService.set(item.id, days);
				jobDaysByOwner.set(ownerKey, [...jobDaysByOwner.get(ownerKey) ?? [], days]);
			}
			galleryById.set(item.id, gallery);
			listingIdById.set(item.id, l.id);
			listingTermsById.set(item.id, termsOf(l));
			publicationById.set(item.id, { status: l.status, updatedAt: l.updated_at });
			// The owner's "From" floor is read by buyers, so each service counts at the total its card shows.
			const price = serviceBuyerPrice(item)?.price;
			const unit = price ? major(price.minor, l.currency) : undefined;
			if (unit !== undefined) {
				const list = servicePricesByOwner.get(ownerKey) ?? [];
				list.push(unit);
				servicePricesByOwner.set(ownerKey, list);
				const currencies = serviceCurrenciesByOwner.get(ownerKey) ?? new Set<string>();
				currencies.add(l.currency.toUpperCase());
				serviceCurrenciesByOwner.set(ownerKey, currencies);
			}
		} else if (l.kind === "product" && l.product_id) {
			const pr = productById.get(l.product_id);
			if (!pr) continue;
			const item = listingCardItem(
				{
					...source,
					id: pr.slug,
					kind: "product",
					serviceType: null,
					title: l.title,
					category: pr.category,
					currency: pr.currency,
					pricing: {
						amount: major(pr.price_cents, pr.currency) ?? 0,
						ticketPrice: null,
						sessionPrice: null,
						freeRevisions: null,
						extraRevisionPrice: null,
					},
					metrics: { avgRating: num(pr.rating_average), ratingCount: pr.rating_count ?? 0 },
					span: spanOf(pr.span),
				} satisfies ListingCardSource,
			);
			if (item.type !== "products") continue;
			highlight(ownerKey, item.media);
			products.push(item);
			productBySlug.set(item.id, pr);
			galleryById.set(item.id, gallery);
			listingIdById.set(item.id, l.id);
			listingTermsById.set(item.id, termsOf(l));
			publicationById.set(item.id, { status: l.status, updatedAt: l.updated_at });
			productCountByOwner.set(ownerKey, (productCountByOwner.get(ownerKey) ?? 0) + 1);
		}
	}
	// #endregion

	// #region Articles
	const articles: ArticleItem[] = [];
	const articleBySlug = new Map<string, ArticleRow>();
	for (const a of input.articles) {
		const owner = ownerOf(a.owner_user_id, a.owner_team_id);
		if (!owner) continue;
		const coverFile = a.cover_file_id ? fileById.get(a.cover_file_id) : undefined;
		const cover = urlOf(coverFile);
		const item: ArticleItem = {
			id: a.slug,
			type: "articles",
			title: a.title,
			owner,
			skills: a.topic ? [resolveSkill(a.topic)] : [],
			summary: a.summary,
			media: cover || undefined,
			mediaPlaceholder: placeholderOf(coverFile),
			createdAt: a.published_at ?? a.created_at,
			topic: a.topic,
			readMinutes: a.read_minutes,
		};
		articles.push(item);
		articleBySlug.set(item.id, a);
		publicationById.set(item.id, { status: a.status, updatedAt: a.updated_at });
		if (cover) {
			const dims = dimensionsOf(coverFile);
			galleryById.set(item.id, [{
				src: cover,
				thumb: cover,
				kind: "image",
				alt: a.title,
				placeholder: placeholderOf(coverFile),
				width: dims?.width ?? null,
				height: dims?.height ?? null,
			}]);
		}
	}
	// #endregion

	// #region Projects
	const projectItems: ProjectItem[] = [];
	const projectBySlug: Catalog["projectBySlug"] = new Map();
	const stagesByProject = new Map<string, StageRow[]>();
	for (const s of input.stages) {
		const list = stagesByProject.get(s.project_id) ?? [];
		list.push(s);
		stagesByProject.set(s.project_id, list);
	}
	const rolesByStage = new Map<string, StaffingRoleRow[]>();
	for (const r of input.roles) {
		const list = rolesByStage.get(r.project_stage_id) ?? [];
		list.push(r);
		rolesByStage.set(r.project_stage_id, list);
	}
	const seatsByStage = new Map<string, OpenSeatRow[]>();
	for (const s of input.seats) {
		const list = seatsByStage.get(s.project_stage_id) ?? [];
		list.push(s);
		seatsByStage.set(s.project_stage_id, list);
	}
	const skillsByProject = new Map<string, string[]>();
	for (const rs of input.requiredSkills) {
		const label = skillLabelById.get(rs.skill_id);
		if (!label) continue;
		const list = skillsByProject.get(rs.project_id) ?? [];
		list.push(label);
		skillsByProject.set(rs.project_id, list);
	}
	const takenByStage = new Map<string, number>();
	for (const seat of input.takenSeats ?? []) {
		if (!LIVE_SEAT_STATUSES.includes(seat.status)) continue;
		takenByStage.set(seat.project_stage_id, (takenByStage.get(seat.project_stage_id) ?? 0) + 1);
	}
	const takenOn = (stages: readonly StageRow[]): TakenSeats =>
		Object.fromEntries(stages.flatMap((s) => {
			const count = takenByStage.get(s.id);
			return count ? [[s.id, count]] : [];
		}));
	for (const p of input.projects) {
		const owner = ownerOf(p.owner_user_id, p.owner_team_id);
		if (!owner) continue;
		const client = p.client_business_id ? profileById.get(p.client_business_id) : undefined;
		const stages = (stagesByProject.get(p.id) ?? []).sort((a, b) => a.sort_order - b.sort_order);
		const stageRoles = stages.flatMap((s) => rolesByStage.get(s.id) ?? []);
		const stageSeats = stages.flatMap((s) => seatsByStage.get(s.id) ?? []);
		const current = currentStageOf(stages);
		const taken = takenOn(stages);
		const skillLabels = new Set<string>(skillsByProject.get(p.id) ?? []);
		for (const s of stages) {
			for (const slug of s.skills ?? []) skillLabels.add(skillLabelBySlug.get(slug) ?? slug);
		}
		const item: ProjectItem = {
			id: p.slug,
			type: "projects",
			title: p.title,
			owner,
			skills: [...skillLabels].slice(0, 8).map(resolveSkill),
			summary: p.description_text,
			createdAt: p.created_at,
			org: client?.name ?? owner.name,
			stage: current?.name ?? "",
			stageFilters: stageFiltersOf(stages, taken),
			budget: p.budget_amount_cents !== null && p.budget_amount_cents !== undefined
				? displayPrice(p.budget_amount_cents, p.currency)
				: "",
			budgetMinor: p.budget_amount_cents ?? undefined,
			currency: p.currency.toUpperCase(),
			classification: p.format === "pipeline" ? "pipeline" : "one-off",
			roles: [...new Set(stageRoles.map((r) => r.role_title))],
			phases: stages.map((s) => s.name),
			cover: (() => {
				const framer = client ?? profileById.get(p.owner_team_id ?? p.owner_user_id);
				return framer
					? publicObjectUrl(framer.banner_bucket, framer.banner_path) ?? undefined
					: undefined;
			})(),
		};
		projectItems.push(item);
		projectBySlug.set(item.id, { row: p, stages, roles: stageRoles, seats: stageSeats, taken });
	}
	// #endregion

	// #region Profiles
	const profileItems: ProfileItem[] = [];
	const profileByHandle = new Map<string, ProfileRow>();
	for (const p of input.profiles) {
		profileByHandle.set(`@${p.handle}`, p);
		if (!p.listed) continue;
		const handle = `@${p.handle}`;
		const type = PROFILE_TYPE[p.entity_type];
		const delivered = p.delivered_count ?? 0;
		const location = [p.city, p.location].filter((x): x is string => !!x && x.length > 0).join(
			", ",
		);
		const skills = (p.skills ?? []).map((slug) => resolveSkill(skillLabelBySlug.get(slug) ?? slug));
		const seller = p.entity_type === "freelancer" || p.entity_type === "team";
		const prices = servicePricesByOwner.get(handle) ?? [];
		const priceCurrencies = serviceCurrenciesByOwner.get(handle);
		const messageTo = messageTargetOf(p);
		const item: ProfileItem = {
			id: p.handle,
			type,
			title: p.name,
			owner: {
				handle,
				name: p.name,
				avatar: publicObjectUrl(p.avatar_bucket, p.avatar_path) ?? "",
				kind: p.entity_type,
				verified: p.verified,
				verificationStamp: stampOf(p.verification_stamp),
				...(messageTo ? { messageTo } : {}),
			},
			skills,
			rating: dualRating(p),
			summary: p.headline ?? "",
			craft: p.headline ?? "",
			cover: publicObjectUrl(p.showcase_bucket, p.showcase_path) ??
				publicObjectUrl(p.banner_bucket, p.banner_path) ?? "",
			delivered,
			members: p.entity_type === "team" || p.entity_type === "business"
				? p.member_count ?? 0
				: undefined,
			location: location || undefined,
			languages: p.language_codes ?? [],
			highlights: seller ? highlightsByOwner.get(handle) : undefined,
			servicePrices: p.entity_type === "freelancer" && prices.length ? prices : undefined,
			serviceCurrency: p.entity_type === "freelancer" && priceCurrencies?.size === 1
				? [...priceCurrencies][0]
				: undefined,
			products: p.entity_type === "freelancer" ? productCountByOwner.get(handle) ?? 0 : undefined,
			createdAt: p.joined_at,
		};
		profileItems.push(item);
	}
	// #endregion

	const unranked: ExploreItem[] = [
		...profileItems,
		...services,
		...projectItems,
		...products,
		...articles,
	];

	// #region Discovery entities + ranking
	const entityById = new Map<string, CatalogEntity>();
	for (const [itemId, bp] of blueprintBySlug) {
		entityById.set(itemId, { kind: "service_blueprint", id: bp.id });
	}
	for (const [itemId, pr] of productBySlug) entityById.set(itemId, { kind: "product", id: pr.id });
	for (const [itemId, a] of articleBySlug) entityById.set(itemId, { kind: "article", id: a.id });
	for (const [itemId, p] of projectBySlug) {
		entityById.set(itemId, { kind: "project", id: p.row.id });
	}
	for (const it of profileItems) {
		const row = profileByHandle.get(`@${it.id}`);
		if (row) entityById.set(it.id, { kind: PROFILE_ENTITY[row.entity_type], id: row.entity_id });
	}
	const itemIdByEntity = new Map(
		[...entityById].map(([itemId, e]) => [entityKey(e.kind, e.id), itemId]),
	);

	const deliveryById = new Map<string, DeliveryInputs>();
	for (const it of services) {
		const owner = profileByHandle.get(it.owner.handle);
		const jobDays = jobDaysByService.get(it.id);
		if (owner && jobDays !== undefined) {
			deliveryById.set(it.id, { jobDays, record: deliveryRecordOf(owner) });
		}
	}
	for (const it of profileItems) {
		const row = profileByHandle.get(it.owner.handle);
		if (!row || !TALENT_TYPES.has(it.type)) continue;
		deliveryById.set(it.id, {
			jobDays: profileJobDays(jobDaysByOwner.get(it.owner.handle) ?? []),
			record: deliveryRecordOf(row),
		});
	}

	const { weights } = resolveWeights(input.weights ?? []);
	const scoreById = scoreCatalog(unranked, {
		profileByHandle,
		profileById,
		projectBySlug,
		penalties: input.penalties ?? [],
		warnedClients: new Set(
			(input.clientTrust ?? [])
				.filter((t) => isClientTrustWarned(num(t.score), t.review_count))
				.map((t) => t.subject_id),
		),
		weights,
		starter: input.starter,
		now: Date.now(),
	});
	const items = [...unranked].sort(byScore(scoreById));
	const trending = (input.trending ?? []).flatMap((t) => {
		const itemId = itemIdByEntity.get(entityKey(t.entity_type, t.entity_id));
		return itemId ? [itemId] : [];
	});
	// #endregion

	return {
		items,
		scoreById,
		weights,
		deliveryById,
		entityById,
		itemIdByEntity,
		trending,
		byId: new Map(items.map((it) => [it.id, it])),
		blueprintBySlug,
		productBySlug,
		articleBySlug,
		projectBySlug,
		galleryById,
		listingIdById,
		listingTermsById,
		publicationById,
		profileByHandle,
		profileById,
		skillLabels: input.skillRows.map((s) => s.label),
		railReady: new Set((input.railReady ?? []).map((r) => r.subject_id)),
		loadedAt: Date.now(),
	};
}

/** The item types the Home's curated people rails carry (Decision #670 ruling C). */
const CURATED_PEOPLE = new Set<ExploreItem["type"]>(["freelancers", "teams"]);

/**
 * Whether a Home curated people rail may show this item: a freelancer or team must pass Discovery
 * Readiness's gate and threshold (Decision #670); every other type passes. Category browse, search,
 * the personal rails and a direct URL never ask.
 */
export function onCuratedPeopleRail(
	catalog: Pick<Catalog, "railReady" | "entityById">,
	item: ExploreItem,
): boolean {
	if (!CURATED_PEOPLE.has(item.type)) return true;
	const entity = catalog.entityById.get(item.id);
	return entity !== undefined && catalog.railReady.has(entity.id);
}

/** Which reputation track speaks for an item: a seller's delivery reviews, or a buyer's client reviews. */
type Track = "helper" | "client";

const CLIENT_TRACK = new Set<ExploreItem["type"]>(["users", "businesses", "projects"]);
const TALENT_TYPES = new Set<ExploreItem["type"]>(["freelancers", "teams", "services"]);
const STANDING_TYPES = new Set<ExploreItem["type"]>([
	"freelancers",
	"teams",
	"services",
	"products",
]);

/**
 * Score every item (`./ranking.ts`) from its own reviews and its owner's directory row: the seller's
 * delivery efficiency, Standing rung and multiplier, tenure, verified portfolio and this turn's share of
 * the starter boost, and active discovery-rank penalty. A project speaks with its CLIENT's reviews and
 * carries the worse of its poster's and its client business's penalty, and a warned client's opening loses `client_trust` (Decision #486 (C)) —
 * "their project posts are de-ranked" (§Reputation & Discovery 3).
 */
function scoreCatalog(
	items: readonly ExploreItem[],
	context: {
		profileByHandle: Map<string, ProfileRow>;
		profileById: Map<string, ProfileRow>;
		projectBySlug: Catalog["projectBySlug"];
		penalties: readonly PenaltyRow[];
		/** Client parties whose Client Trust Score warns, by person or business id. */
		warnedClients: ReadonlySet<string>;
		weights: RankingWeights;
		starter?: StarterBoostInputs;
		now: number;
	},
): Map<string, number> {
	const verified = new Set(context.starter?.verified_ids);
	const starter = context.starter && {
		requiresVerified: context.starter.requires_verified,
		fadeReviews: context.starter.fade_reviews,
	};
	const penaltyById = new Map<string, number>();
	for (const p of context.penalties) {
		const severity = num(p.discovery_penalty);
		penaltyById.set(p.entity_id, Math.max(penaltyById.get(p.entity_id) ?? 0, severity));
	}
	const penaltyOf = (row: ProfileRow | undefined): number =>
		row ? penaltyById.get(row.entity_id) ?? 0 : 0;
	const clientTrack = (row: ProfileRow | undefined) =>
		row && (row.reviews_as_client ?? 0) > 0
			? { value: num(row.rating_as_client), count: row.reviews_as_client ?? 0 }
			: undefined;

	const signals = items.map((item): { item: ExploreItem; track: Track; signals: RankSignals } => {
		const owner = context.profileByHandle.get(item.owner.handle);
		const project = item.type === "projects" ? context.projectBySlug.get(item.id) : undefined;
		const clientId = project?.row.client_business_id;
		const client = clientId ? context.profileById.get(clientId) : owner;
		const joined = owner ? Date.parse(owner.joined_at) : Number.NaN;
		const track: Track = CLIENT_TRACK.has(item.type) ? "client" : "helper";
		const seller = STANDING_TYPES.has(item.type);
		return {
			item,
			track,
			signals: {
				rating: item.type === "projects"
					? clientTrack(client)
					: track === "client"
					? item.rating?.asClient
					: item.rating?.asHelper,
				talent: TALENT_TYPES.has(item.type) && owner !== undefined,
				efficiency: TALENT_TYPES.has(item.type) && owner ? efficiencyOf(owner) : undefined,
				standingLevel: seller ? owner?.standing_level ?? undefined : undefined,
				standingWeightBp: seller ? owner?.discovery_weight_bp ?? undefined : undefined,
				penalty: Math.max(penaltyOf(owner), item.type === "projects" ? penaltyOf(client) : 0),
				clientWarned: item.type === "projects" && !!client &&
					context.warnedClients.has(client.entity_id),
				tenureDays: Number.isFinite(joined)
					? Math.max(0, Math.floor((context.now - joined) / DAY_MS))
					: Number.POSITIVE_INFINITY,
				verifiedPortfolio: owner !== undefined && verified.has(owner.entity_id),
				ownerReviews: owner?.reviews_as_freelancer ?? 0,
				turn: owner &&
					discoveryTurn(owner.entity_id, context.now, context.starter?.turn_hours ?? 0),
			},
		};
	});

	const weights = context.weights;
	const prior = {
		helper: priorMeanOf(signals.filter((s) => s.track === "helper").map((s) => s.signals.rating)),
		client: priorMeanOf(signals.filter((s) => s.track === "client").map((s) => s.signals.rating)),
	};
	return new Map(
		signals.map((s) => [
			s.item.id,
			scoreItem(s.signals, { weights, priorMean: prior[s.track], starter }).total,
		]),
	);
}

// #endregion
