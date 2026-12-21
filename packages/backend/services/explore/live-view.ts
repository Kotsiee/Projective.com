import { getAnonClient } from "../../core/supabase.ts";
import { publicObjectUrl } from "../../core/storage-url.ts";
import { sittingMinutes } from "@projective/types/catalogue";
import { lowestActivePrice } from "@projective/types/explore";
import { resolveSkill } from "./skills.ts";
import {
	acceptsApplications,
	currentStageOf,
	stageSeatsOf,
	stageStatus,
} from "./stage-position.ts";
import type {
	BlueprintRow,
	Catalog,
	CatalogEntity,
	CatalogMedia,
	ProfileRow,
	StageRow,
} from "./live-catalog.ts";
import {
	CATALOG_TTL_MS,
	displayPrice,
	entityKey,
	peekCatalog,
	readArticleBody,
	stampOf,
} from "./live-catalog.ts";
import {
	ANONYMOUS_TENANT,
	answerOf,
	ArcCache,
	cachedRead,
	cacheKey,
	READ_CACHE_MAX_ENTRIES,
	Uncached,
} from "../../core/cache.ts";
import { nearestToEntity } from "../search/embedding-index.ts";
import { reportEmbeddingFallback } from "../search/EmbeddingBackendService.ts";
import {
	type ArticleAsset,
	type ArticleBlock,
	type ArticleTocEntry,
	type ArticleViewExtra,
	BlueprintStageSchema,
	BlueprintTeamRoleSchema,
	buyerPriceOf,
	type EntityMedia,
	type EntityPricing,
	type EntityReview,
	type EntitySeller,
	type EntityView,
	type ExploreItem,
	type ExploreOwner,
	licenceTerms,
	type NearestEntityRow,
	parseSessionPlan,
	parseStoredList,
	type ProductFile,
	type ProductFormat,
	ProductManifestEntrySchema,
	type ProductViewExtra,
	type ProjectMetric,
	type ProjectStage,
	type ProjectStageStatus,
	type ProjectViewExtra,
	type ReviewSummary,
	revisionAllowanceKind,
	serviceBuyerPrice,
	type ServiceItem,
	type ServiceModel,
	type ServiceRole,
	type ServiceViewExtra,
	type SessionPlanItem,
	type StageRevisions,
	type StageRole,
	StoredArticleBlockSchema,
	StoredProductCompatSchema,
	StoredProductSpecSchema,
	type TicketPrice,
	type TrustFact,
} from "@projective/types/explore";
import { IntakeFieldSchema } from "@projective/types/services";
import { executionBands, screeningQuestionsOf } from "@projective/types/projects";
import type { VerificationTier as ProfileTier } from "@projective/types/profile";
import { toMajorUnits, toMinorUnits } from "@projective/types/finance";
import { createAnchorRegistry, slugify as anchorSlug } from "@projective/types/content";

/**
 * live-view — the composed `/view/[id]` page, built from Postgres.
 *
 * The item and its gallery come from the shared discovery load ({@link Catalog}); the one extra read
 * is the item's REVIEWS, which are per-item and would bloat the shared load for no card's benefit.
 * Every section maps from a column: a stage showcase from the blueprint's `stage_template`, a product
 * ledger from `specs` / `file_manifest` / `compatibility`, an article body from `body`, a project's
 * stage flow from its stages, staffing roles and open seats. Where no column backs a section it is
 * EMPTY — an article has no comments table, so its thread is empty; there is no measured reply time,
 * so the lane shows no response badge. The retired fixture filled all of those in.
 */

// #region Formatting primitives

/**
 * A MAJOR-unit amount as the display string, through the currency's own exponent. The corpus carries
 * major units on its numeric price fields (`ticketPrice`, `sessionPrice`, a stage's `TicketPrice`), and
 * `displayPrice` takes minor units — the bridge is `toMinorUnits`, never `× 100`, which reads a ¥5,000
 * ticket as ¥500,000.
 */
function displayMajor(amount: number, currency: string): string {
	return displayPrice(toMinorUnits(amount, currency) ?? 0, currency);
}

/** Minor units → major units in `currency` (0 for an absent amount). */
function majorOf(cents: number | null | undefined, currency: string): number {
	return toMajorUnits(cents ?? 0, currency) ?? 0;
}

/**
 * A per-ticket price: fixed when `min === max`, else a range. Major units in, label pre-formatted, and
 * never rounded: a $74.25 ticket reads `$74.25`, the amount it is charged.
 */
function ticketPrice(min: number, max: number, currency: string, unit = " / ticket"): TicketPrice {
	const label = min === max
		? `${displayMajor(min, currency)}${unit}`
		: `${displayMajor(min, currency)} – ${displayMajor(max, currency)}${unit}`;
	return { min, max, label };
}

/**
 * A per-ticket price a BUYER reads: the seller's price in minor units with the client's service fee in it,
 * and that fee beside it (DMCC Act 2024 s.230, Decision #764).
 */
function buyerTicketPrice(priceMinor: number, currency: string, unit?: string): TicketPrice {
	const price = buyerPriceOf(priceMinor, currency);
	const total = majorOf(price.minor, currency);
	return {
		...ticketPrice(total, total, currency, unit),
		serviceFee: majorOf(price.feeMinor, currency),
	};
}

/** A delivery time as a stage states it: `1 day`, `5 days`. */
function daysLabel(days: number): string {
	return `${days} ${days === 1 ? "day" : "days"}`;
}

/** A human byte size — MB below a gigabyte, one decimal above. Formatted ONCE, here. */
function byteLabel(bytes: number): string {
	const mb = bytes / (1024 * 1024);
	return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.max(1, Math.round(mb))} MB`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** `Mon YYYY` in UTC, so SSR and the client agree about which month a review landed in. */
function monthLabel(iso: string): string {
	const d = new Date(iso);
	return Number.isNaN(d.getTime()) ? "" : `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** `D Mon YYYY` in UTC. */
function longDate(iso: string): string {
	const d = new Date(iso);
	return Number.isNaN(d.getTime())
		? ""
		: `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** A URL-safe anchor from a heading. */
function slugify(text: string): string {
	return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}

// #endregion

// #region Gallery, pricing, trust

/** The catalogue gallery as the view's media strip. There is no separate thumbnail rendition yet. */
function galleryOf(catalog: Catalog, item: ExploreItem): EntityMedia[] {
	const frames: CatalogMedia[] = catalog.galleryById.get(item.id) ?? [];
	return frames.map((f, i) => ({
		src: f.src,
		placeholder: f.placeholder,
		thumb: f.thumb,
		thumbPlaceholder: f.placeholder,
		alt: f.alt || `${item.title} — view ${i + 1}`,
		kind: f.kind,
	}));
}

/**
 * The lane's price block, at the figures the card that linked here prints (`serviceBuyerPrice`): the total
 * a buyer pays, with the service fee in it. A Pipeline is per ticket, a Session per session, a Group Session
 * per seat, everything else its fixed price.
 */
function pricingFor(item: ExploreItem): EntityPricing {
	switch (item.type) {
		case "services": {
			const currency = item.currency ?? "USD";
			const total = serviceBuyerPrice(item);
			const price = total ? displayPrice(total.price.minor, currency) : item.price;
			if (total?.unit === "ticket") {
				return {
					mode: "pipeline",
					display: `${total.isFloor ? "From " : ""}${price} / ticket`,
					caption: total.isFloor
						? "Per ticket · each stage has its own price"
						: "Per ticket · the same price for every ticket",
				};
			}
			const hourly = item.sessionPricingUnit === "per_hour";
			if (item.serviceType === "Session" && total?.unit) {
				return {
					mode: "session",
					display: `${price} / ${hourly ? "hour" : "session"}`,
					caption: hourly
						? "Per hour · each session priced at its length"
						: "Billed per booked session",
				};
			}
			if (item.serviceType === "Group Session" && total?.unit) {
				return {
					mode: "session",
					display: `${price} / ${hourly ? "hour" : "seat"}`,
					caption: hourly
						? "Per seat, per hour · a seat covers every session"
						: "Per attendee seat · booked per session",
				};
			}
			if (item.serviceType === "Direct Deliverable") {
				return { mode: "fixed", display: price, caption: "Fixed scope · one payment" };
			}
			return { mode: "fixed", display: price, caption: "One-off fixed price" };
		}
		case "products":
			return { mode: "fixed", display: item.price, caption: "One-time purchase" };
		case "freelancers": {
			const low = item.servicePrices?.length ? lowestActivePrice(item.servicePrices) : null;
			return low === null ? { mode: "quote", display: "Contact for pricing" } : {
				mode: "quote",
				display: `from ${displayMajor(low, item.serviceCurrency ?? "USD")}`,
				caption: "Across active services",
			};
		}
		case "projects":
			return item.budget
				? { mode: "quote", display: item.budget, caption: "Project budget" }
				: { mode: "quote", display: "Budget on request" };
		case "articles":
			return { mode: "quote", display: "Free to read", caption: `${item.readMinutes} min read` };
		default:
			return { mode: "quote", display: "Contact for pricing" };
	}
}

/**
 * The listing's declared revision allowance as the trust row states it, or null if undeclared. An extra round
 * costs its own price or, unpriced, what the stage it revises does (`stagePrice`), as a buyer pays it.
 */
function revisionsOf(item: ServiceItem, stagePrice: TicketPrice): StageRevisions | null {
	if (item.freeRevisions === undefined && item.extraRevisionPrice === undefined) return null;
	const extra = item.extraRevisionPrice;
	const currency = item.currency ?? "USD";
	return {
		free: item.freeRevisions ?? 0,
		extraPrice: extra === 0
			? { min: 0, max: 0, label: "Free" }
			: extra !== undefined
			? buyerTicketPrice(toMinorUnits(extra, currency) ?? 0, currency)
			: {
				...ticketPrice(stagePrice.min, stagePrice.min, currency),
				serviceFee: stagePrice.serviceFee,
			},
	};
}

/** One sentence per revision offer, classified by the SSOT so the trust row and the ledger agree. */
function revisionValue(revisions: StageRevisions): string {
	switch (revisionAllowanceKind(revisions)) {
		case "unlimited":
			return "Unlimited";
		case "metered":
			return "Billed per round";
		default:
			return `${revisions.free} included per stage`;
	}
}

/**
 * The operational facts under the lane's CTAs. Each is a fact the platform can stand behind: a
 * delivery window the seller declared, a revision offer they priced, a verification that happened,
 * and the escrow protection that is platform policy for every staged engagement. There is no reply
 * time — nothing measures one yet — and no refund window for products, because none is published.
 */
function trustFor(item: ExploreItem): TrustFact[] {
	const facts: TrustFact[] = [];
	if (item.type === "services") {
		if (item.delivery) facts.push({ icon: "delivery", label: "Delivery", value: item.delivery });
		const ticket = item.ticketPrice ?? 0;
		const revisions = revisionsOf(item, { min: ticket, max: ticket, label: "" });
		if (revisions) {
			facts.push({ icon: "revisions", label: "Revisions", value: revisionValue(revisions) });
		}
	} else if (item.type === "products") {
		facts.push({ icon: "delivery", label: "Access", value: "Instant download" });
	} else if (item.type === "projects" && item.stage) {
		facts.push({ icon: "delivery", label: "Stage", value: item.stage });
	}
	const topRated = (item.rating?.asHelper?.value ?? 0) >= 4.8 &&
		(item.rating?.asHelper?.count ?? 0) >= 3 && !!item.owner.verified;
	facts.push({
		icon: "seller",
		label: "Seller",
		value: topRated
			? "Top Rated · verified"
			: item.owner.verified
			? "Verified seller"
			: "Active seller",
	});
	if (item.type === "services" || item.type === "projects") {
		facts.push({ icon: "escrow", label: "Protection", value: "Funds held in escrow" });
	}
	return facts;
}

// #endregion

// #region Rails

/**
 * Other items by the same creator — the "More by …" rail.
 *
 * A SELLER's rail is their catalogue (services, products, articles). A CLIENT's rail is their other
 * open briefs: a freelancer weighing one project asks what else this client is hiring for, and the
 * answer to that is projects — the client's articles and the services they happen to sell are a
 * different relationship with them, and a cross-sell of those beside a brief is the wrong question.
 */
function moreByOwner(catalog: Catalog, item: ExploreItem): ExploreItem[] {
	const sameOwner = (it: ExploreItem) => it.owner.handle === item.owner.handle && it.id !== item.id;
	if (item.type === "projects") {
		return catalog.items.filter((it) => sameOwner(it) && it.type === "projects").slice(0, 8);
	}
	return catalog.items
		.filter((it) =>
			sameOwner(it) && (it.type === "services" || it.type === "products" || it.type === "articles")
		)
		.slice(0, 8);
}

const SIMILAR_LIMIT = 8;

/** The lower-cased skill labels an item lists — the overlap key the project "Similar" rail ranks on. */
function skillKeys(it: ExploreItem): Set<string> {
	return new Set(it.skills.map((s) => s.label.trim().toLowerCase()).filter((k) => k.length > 0));
}

/**
 * Same type, same category first, a different owner preferred — the "Similar" rail.
 *
 * A project carries no category column, so its similarity is the SKILLS it hires for: shared skills
 * dominate the score (two points each) and the same classification (pipeline / one-off) is the
 * tie-break that keeps a long engagement from recommending a one-day job. This client's own briefs are
 * excluded — the "More by" rail directly above already lists them, and one card in both rails is one
 * recommendation counted twice. A brief that shares no skill at all is not similar and is dropped
 * rather than padded in.
 */
function similarTo(catalog: Catalog, item: ExploreItem): ExploreItem[] {
	if (item.type === "projects") {
		const mine = skillKeys(item);
		return catalog.items
			.filter((it): it is Extract<ExploreItem, { type: "projects" }> =>
				it.type === "projects" && it.owner.handle !== item.owner.handle
			)
			.map((it) => {
				let shared = 0;
				for (const key of skillKeys(it)) if (mine.has(key)) shared++;
				return {
					it,
					shared,
					score: shared * 2 + (it.classification === item.classification ? 1 : 0),
				};
			})
			.filter((s) => s.shared > 0)
			.sort((a, b) => b.score - a.score)
			.slice(0, SIMILAR_LIMIT)
			.map((s) => s.it);
	}
	const category = (it: ExploreItem) =>
		it.type === "services" || it.type === "products" ? it.category : null;
	return catalog.items
		.filter((it) => it.id !== item.id && it.type === item.type)
		.map((it) => ({
			it,
			score: (category(it) !== null && category(it) === category(item) ? 2 : 0) +
				(it.owner.handle !== item.owner.handle ? 1 : 0) +
				(it.owner.verified ? 1 : 0),
		}))
		.sort((a, b) => b.score - a.score)
		.slice(0, SIMILAR_LIMIT)
		.map((s) => s.it);
}

/**
 * The Similar rail's neighbours, held under the ANONYMOUS tenant (D-17; Decision #341, ruling E1
 * Q11): `search.fn_nearest_to_entity` runs as `anon` over public index rows and answers ids and
 * scores, the same for every viewer. An entry is keyed by the entity and by the catalogue load it was
 * read against (`Catalog.loadedAt`), so a published change — which bumps the catalogue's version and
 * so reloads it — re-keys every entry, and it lives no longer than that load ({@link CATALOG_TTL_MS}).
 * The excluded ids are the owner's items in that same load, so the entity and the load name them.
 */
const nearestReads = new ArcCache<unknown>({
	maxEntries: READ_CACHE_MAX_ENTRIES,
	ttlMs: CATALOG_TTL_MS,
});

/**
 * `entity`'s nearest neighbours of its own kind, less `owned`, through {@link nearestReads}:
 * concurrent views of one item share one search. An empty neighbourhood (no vector yet) is answered
 * but never stored, so the rail turns semantic as soon as the item is embedded; a failure rejects.
 * `read` is the search (a test's fake). Exported for tests.
 */
export function nearestNeighbours(
	catalog: Pick<Catalog, "loadedAt">,
	entity: CatalogEntity,
	owned: readonly string[],
	read: typeof nearestToEntity = nearestToEntity,
): Promise<NearestEntityRow[]> {
	const key = cacheKey(ANONYMOUS_TENANT, "explore.nearest-to-entity", {
		kind: entity.kind,
		id: entity.id,
		loadedAt: catalog.loadedAt,
	});
	return answerOf(cachedRead(nearestReads, key, async () => {
		const rows = await read(entity, [entity.kind], owned, SIMILAR_LIMIT * 2);
		if (rows.length === 0) throw new Uncached(rows);
		return rows;
	}));
}

/**
 * The "Similar" rail from voyage-4 vectors (Decision #179): the same type's public items nearest this
 * item's STORED vector (`search.fn_nearest_to_entity`), excluding the item and everything its owner
 * published, best first, topped up from {@link similarTo} under the same exclusions. `null` — the
 * caller then keeps the heuristic rail — when the item has no vector yet or any read fails (logged).
 */
export async function semanticSimilarTo(
	catalog: Catalog,
	item: ExploreItem,
): Promise<ExploreItem[] | null> {
	const entity = catalog.entityById.get(item.id);
	if (!entity) return null;
	const sameOwner = (it: ExploreItem) => it.owner.handle === item.owner.handle;
	try {
		const owned = catalog.items.filter(sameOwner).flatMap((it) => {
			const e = catalog.entityById.get(it.id);
			return e ? [e.id] : [];
		});
		const rows = await nearestNeighbours(catalog, entity, owned);
		const picks: ExploreItem[] = [];
		for (const row of rows) {
			const id = catalog.itemIdByEntity.get(entityKey(row.entity_type, row.entity_id));
			const it = id ? catalog.byId.get(id) : undefined;
			if (it && it.id !== item.id && it.type === item.type && !sameOwner(it)) picks.push(it);
			if (picks.length === SIMILAR_LIMIT) break;
		}
		if (picks.length === 0) return null;
		const chosen = new Set(picks.map((it) => it.id));
		const topUp = similarTo(catalog, item).filter((it) => !chosen.has(it.id) && !sameOwner(it));
		return [...picks, ...topUp].slice(0, SIMILAR_LIMIT);
	} catch (error) {
		reportEmbeddingFallback("the Similar rail", error);
		return null;
	}
}

// #endregion

// #region Reviews

interface ReviewRow {
	id: string;
	reviewer_user_id: string;
	reviewer_business_id: string | null;
	project_id: string | null;
	cohort_membership_id: string | null;
	order_line_id: string | null;
	rating: number | string;
	title: string | null;
	comment: string;
	created_at: string;
	reply_comment: string | null;
	replied_at: string | null;
	reply_edited_at: string | null;
}

/** The target's public reply under a review, or nothing (Decision #487). */
function replyOf(
	body: string | null | undefined,
	at: string | null | undefined,
	edited: boolean,
): EntityReview["reply"] {
	if (!body || !at) return undefined;
	return { body, repliedAt: at, dateLabel: monthLabel(at), edited };
}

/** The review subject a view item is scored under, or null for items nobody reviews directly. */
function reviewSubject(catalog: Catalog, item: ExploreItem): { id: string; type: string } | null {
	if (item.type === "services") {
		const bp = catalog.blueprintBySlug.get(item.id);
		return bp ? { id: bp.id, type: "service_blueprint" } : null;
	}
	if (item.type === "products") {
		const pr = catalog.productBySlug.get(item.id);
		return pr ? { id: pr.id, type: "product" } : null;
	}
	return null;
}

/** The directory row as a review byline; a reviewer outside the public directory stays anonymous. */
function authorOf(row: ProfileRow | undefined): ExploreOwner {
	if (!row) return { handle: "", name: "Projective member", avatar: "", kind: "user" };
	return {
		handle: `@${row.handle}`,
		name: row.name,
		avatar: publicObjectUrl(row.avatar_bucket, row.avatar_path) ?? "",
		kind: row.entity_type,
		verified: row.verified,
		verificationStamp: stampOf(row.verification_stamp),
	};
}

/**
 * `project:client` keys for the engagements among `rows` on which the client party was reviewed back
 * (Decision #486), read through the same public policy, so a blind or withdrawn review counts for none.
 */
async function answeredClients(rows: readonly ReviewRow[]): Promise<Set<string>> {
	const anchors = [...new Set(rows.map((r) => r.project_id).filter((id): id is string => !!id))];
	if (!anchors.length) return new Set();
	const { data, error } = await getAnonClient()
		.schema("reviews")
		.from("entity_reviews")
		.select("project_id, target_entity_id")
		.in("project_id", anchors)
		.in("target_entity_type", ["user", "business"]);
	if (error) throw new Error(`explore view: reading reviews back failed — ${error.message}`);
	return new Set(
		((data ?? []) as Array<{ project_id: string; target_entity_id: string }>)
			.map((o) => `${o.project_id}:${o.target_entity_id}`),
	);
}

async function reviewsFor(
	catalog: Catalog,
	item: ExploreItem,
): Promise<{ summary: ReviewSummary; list: EntityReview[] }> {
	if (item.type === "projects") return clientReviewsFor(catalog, item);
	const empty = { summary: { average: 0, count: 0, distribution: [0, 0, 0, 0, 0] }, list: [] };
	const subject = reviewSubject(catalog, item);
	if (!subject) return empty;
	// A service listing reads the reviews of its provider bought through it (`service_blueprint_id`,
	// Decision #487) beside any written of the listing itself; a product reads its own. The policy
	// returns visible reviews only, so a withdrawn or hidden one never arrives.
	const base = getAnonClient()
		.schema("reviews")
		.from("entity_reviews")
		.select(
			"id, reviewer_user_id, reviewer_business_id, project_id, cohort_membership_id, order_line_id, rating, title, comment, created_at, reply_comment, replied_at, reply_edited_at",
		);
	const scoped = subject.type === "service_blueprint"
		? base.or(
			`service_blueprint_id.eq.${subject.id},and(target_entity_type.eq.service_blueprint,target_entity_id.eq.${subject.id})`,
		)
		: base.eq("target_entity_id", subject.id).eq("target_entity_type", subject.type);
	const { data, error } = await scoped.order("created_at", { ascending: false }).limit(100);
	if (error) throw new Error(`explore view: reading reviews failed — ${error.message}`);
	const rows = (data ?? []) as ReviewRow[];
	if (!rows.length) return empty;
	const answered = await answeredClients(rows);

	const distribution = [0, 0, 0, 0, 0];
	let total = 0;
	const list: EntityReview[] = rows.map((r) => {
		const rating = Number(r.rating);
		total += rating;
		distribution[Math.min(4, Math.max(0, Math.round(rating) - 1))]++;
		return {
			id: r.id,
			author: authorOf(catalog.profileById.get(r.reviewer_user_id)),
			rating,
			track: subject.type === "product" ? "product" as const : "helper" as const,
			title: r.title ?? "",
			body: r.comment,
			createdAt: r.created_at,
			dateLabel: monthLabel(r.created_at),
			// The provider reviewed this client back on the same engagement, and it shows (#486).
			reciprocal: r.project_id !== null &&
				answered.has(`${r.project_id}:${r.reviewer_business_id ?? r.reviewer_user_id}`),
			// Every review rests on an anchor its author completed (Decision #487).
			verifiedEngagement: r.project_id !== null || r.cohort_membership_id !== null ||
				r.order_line_id !== null,
			reply: replyOf(r.reply_comment, r.replied_at, r.reply_edited_at !== null),
		};
	});
	const average = Math.round((total / rows.length) * 100) / 100;
	return {
		summary: {
			average,
			count: rows.length,
			distribution,
			// A product is no helper: its reviews carry no person's track.
			...(subject.type === "product" ? {} : { asHelper: { value: average, count: rows.length } }),
		},
		list,
	};
}

/** One row of `org.get_profile_reviews` — the profile's received reviews, with the stance resolved. */
interface ProfileReviewRow {
	id: string;
	rating: number | string;
	title: string | null;
	comment: string;
	created_at: string;
	/** The AUTHOR's side of the engagement: `freelancer` means the profile was reviewed as a client. */
	author_role: "client" | "freelancer";
	author_handle: string | null;
	author_name: string | null;
	/** NULL unless the engagement's project is `public` — the database does the redaction. */
	context_title: string | null;
	reply_comment?: string | null;
	replied_at?: string | null;
	reply_edited_at?: string | null;
	/** Both sides reviewed each other on the engagement, and both show (Decision #486). */
	reciprocal?: boolean;
	edited_at?: string | null;
}

/**
 * A project's reviews: what freelancers said about its OWNER AS A CLIENT.
 *
 * A brief is not itself reviewed — nobody rates a job posting — so the reputation a freelancer needs
 * beside one is the client's: whether they paid, whether the brief they wrote was the job they
 * wanted. That is the client track of the owner's received reviews, and only that track: a client who
 * also sells services carries a second, unrelated helper track, and mixing the two would let a
 * freelancer's glowing service reviews launder a client's late payments.
 *
 * Read through `org.get_profile_reviews` rather than the table, because that definer function is
 * where the visibility rule already lives: it returns the engagement's title only when the project is
 * `public`, so an unlisted or private engagement is never named here and cannot be by mistake.
 */
async function clientReviewsFor(
	catalog: Catalog,
	item: ExploreItem,
): Promise<{ summary: ReviewSummary; list: EntityReview[] }> {
	const empty = { summary: { average: 0, count: 0, distribution: [0, 0, 0, 0, 0] }, list: [] };
	const handle = item.owner.handle.replace(/^@/, "");
	if (!handle) return empty;
	const { data, error } = await getAnonClient().schema("org").rpc("get_profile_reviews", {
		p_handle: handle,
		p_limit: 100,
	});
	if (error) throw new Error(`explore view: reading client reviews failed — ${error.message}`);
	const rows = ((data ?? []) as ProfileReviewRow[]).filter((r) => r.author_role === "freelancer");
	if (!rows.length) return empty;

	const distribution = [0, 0, 0, 0, 0];
	let total = 0;
	const list: EntityReview[] = rows.map((r) => {
		const rating = Number(r.rating);
		total += rating;
		distribution[Math.min(4, Math.max(0, Math.round(rating) - 1))]++;
		const profile = r.author_handle
			? catalog.profileByHandle.get(`@${r.author_handle}`)
			: undefined;
		const author = profile ? authorOf(profile) : {
			handle: r.author_handle ? `@${r.author_handle}` : "",
			name: r.author_name?.trim() || "Projective member",
			avatar: "",
			kind: "freelancer" as const,
		};
		return {
			id: r.id,
			author,
			rating,
			track: "client" as const,
			title: r.title ?? "",
			body: r.comment,
			createdAt: r.created_at,
			dateLabel: monthLabel(r.created_at),
			reciprocal: r.reciprocal === true,
			// Every review carries the anchor its author completed (`ck_entity_reviews_one_anchor`,
			// Decision #487), so each one is a verified engagement even where the RPC withholds its title.
			verifiedEngagement: true,
			contextTitle: r.context_title?.trim() || undefined,
			reply: replyOf(r.reply_comment, r.replied_at, !!r.reply_edited_at),
		};
	});
	const average = Math.round((total / rows.length) * 100) / 100;
	return {
		summary: {
			average,
			count: rows.length,
			distribution,
			asClient: { value: average, count: rows.length },
		},
		list,
	};
}

// #endregion

// #region Seller

/** The attained tier label. A verified entity with no recorded level has no tier to disclose. */
function tierOf(row: ProfileRow | undefined): ProfileTier | null {
	if (!row?.verified || !row.verification_tier) return null;
	const tier = `L${Math.min(3, Math.max(1, row.verification_tier))}` as ProfileTier;
	return tier;
}

/** The provider line's facts, from the same directory row the profile header reads. */
function sellerFor(catalog: Catalog, item: ExploreItem): EntitySeller {
	const row = catalog.profileByHandle.get(item.owner.handle);
	if (!row) return { headline: "", tier: null, standing: null };
	// The rung comes from the public directory row, under the profile's own rule: a seller with no
	// computed standing reads as "New", and a buyer has none.
	const level = Number(row.standing_level);
	const standing = Number.isInteger(level) && level >= 1 && level <= 5 && row.standing_label
		? { level, label: row.standing_label.slice(0, 40) }
		: null;
	return { headline: (row.headline ?? "").slice(0, 160), tier: tierOf(row), standing };
}

// #endregion

// #region Service extension

const SERVICE_MODEL: Record<ServiceItem["serviceType"], ServiceModel> = {
	"Pipeline": "pipeline",
	"One-Off": "one-off",
	"Direct Deliverable": "direct",
	"Session": "session",
	"Group Session": "group-session",
};

function serviceViewFor(catalog: Catalog, item: ServiceItem): ServiceViewExtra | undefined {
	const bp = catalog.blueprintBySlug.get(item.id);
	if (!bp) return undefined;
	const model = SERVICE_MODEL[item.serviceType];
	const isPipeline = model === "pipeline";
	const showcaseStages = model === "pipeline" || model === "one-off";
	const bookable = model === "session" || model === "group-session";
	const group = model === "group-session";
	const currency = item.currency ?? "USD";

	const template = parseStoredList(BlueprintStageSchema, bp.stage_template);
	const stages: ProjectStage[] = showcaseStages
		? template.map((st, i) => {
			const price: TicketPrice = st.priceCents === undefined
				? { min: 0, max: 0, label: "Priced on scope" }
				: buyerTicketPrice(st.priceCents, currency, isPipeline ? undefined : "");
			const revisions = revisionsOf(item, price);
			return {
				id: `stage-${i + 1}-${slugify(st.name)}`,
				index: i + 1,
				name: st.name,
				description: st.description,
				status: "upcoming" as ProjectStageStatus,
				seatKind: "seats" as const,
				openSeats: 0,
				seatsTotal: 0,
				seatsFilled: 0,
				roles: [],
				price,
				skills: st.skills.map(resolveSkill),
				deliverables: st.deliverables,
				turnaround: st.turnaroundDays ? daysLabel(st.turnaroundDays) : undefined,
				dependency: i > 0 ? `After ${template[i - 1].name}` : undefined,
				revisions: revisions ?? undefined,
			};
		})
		: [];

	const roles: ServiceRole[] = model === "direct"
		? parseStoredList(BlueprintTeamRoleSchema, bp.team_roles).map((r) => ({
			name: r.name,
			summary: r.summary,
			skills: r.skills.map(resolveSkill),
			count: r.count,
		}))
		: [];

	const seatsPerSession = group ? bp.max_seats_per_cohort : undefined;
	const sessionMinutes = bookable ? bp.session_minutes ?? undefined : undefined;
	const sessionRolling = model === "session" && bp.session_rolling === true;
	const sessionCount = model === "session"
		? (sessionRolling ? 1 : bp.session_count ?? 1)
		: undefined;
	const sessionPlan = bookable && !sessionRolling ? sessionPlanOf(bp) : undefined;
	const lengths = (sessionPlan ?? []).map((s) => s.minutes ?? sessionMinutes ?? 60);
	const varied = lengths.some((m) => m !== lengths[0]);
	const bookingSummary = bookable
		? group
			? `${item.delivery}${seatsPerSession ? ` · up to ${seatsPerSession} seats` : ""}`
			: sessionRolling && sessionMinutes
			? `Ongoing · ${sessionMinutes} min sessions`
			: varied
			? `${lengths.length} sessions of ${Math.min(...lengths)}–${Math.max(...lengths)} min`
			: (sessionCount ?? 1) > 1 && sessionMinutes
			? `${sessionCount} × ${sessionMinutes} min sessions`
			: item.delivery
		: undefined;

	return {
		model,
		modelLabel: item.serviceType,
		showcaseStages,
		stages,
		roles,
		bookable,
		group,
		seatsPerSession,
		bookingSummary,
		sessionCount,
		sessionMinutes,
		sessionRolling: model === "session" ? sessionRolling : undefined,
		sessionPlan,
		intake: parseStoredList(IntakeFieldSchema, bp.intake_fields),
	};
}

/**
 * A fixed-count listing's sittings, one entry per sitting and numbered from 1, each with how long it
 * runs. Absent for a single sitting the seller did not describe on a listing sold per session, where
 * a one-row breakdown would say nothing; a listing sold by the hour always has it, because each
 * sitting's length is its price (SC10).
 */
function sessionPlanOf(bp: BlueprintRow): SessionPlanItem[] | undefined {
	const count = Math.min(52, Math.max(1, bp.session_count ?? 1));
	const stored = parseSessionPlan(bp.session_plan).slice(0, count);
	const perHour = bp.pricing_unit === "per_hour";
	if (count === 1 && !perHour && !stored.some((s) => s.title || s.description)) return undefined;
	const minutes = bp.session_minutes ?? 60;
	return Array.from({ length: count }, (_, i) => ({
		index: i + 1,
		title: stored[i]?.title ?? "",
		description: stored[i]?.description ?? "",
		minutes: sittingMinutes(stored, i, minutes),
	}));
}

// #endregion

// #region Product extension

/**
 * The template the product page previews with. The stored `format` is the delivery taxonomy
 * (`catalogue.product_format`: download, template, preset, source_code, …); the view's format is the
 * PREVIEW taxonomy (3D, audio, video preset, code kit, …). A `download` or `bundle` says nothing about
 * what is inside, so its category decides; every other stored format maps directly.
 */
function viewFormatOf(stored: string, category: string, title: string): ProductFormat {
	switch (stored) {
		case "template":
			return "template";
		case "source_code":
			return "code-kit";
		case "preset":
			return /motion|video|lut|grade/i.test(`${category} ${title}`) ? "video-preset" : "graphic";
		case "font":
		case "ebook":
			return "template";
		case "course":
			return "video-preset";
	}
	const haystack = `${category} ${title}`;
	if (/3d|model|blender|render|scene/i.test(haystack)) return "asset-3d";
	if (/audio|sound|music|stem|sample/i.test(haystack)) return "audio";
	return "graphic";
}

const FORMAT_LABEL: Record<ProductFormat, string> = {
	"template": "Template",
	"asset-3d": "3D asset",
	"audio": "Audio stems",
	"video-preset": "Video preset",
	"code-kit": "Code kit",
	"graphic": "Graphic pack",
};

function productViewFor(
	catalog: Catalog,
	item: Extract<ExploreItem, { type: "products" }>,
): ProductViewExtra | undefined {
	const pr = catalog.productBySlug.get(item.id);
	if (!pr) return undefined;
	const format = viewFormatOf(pr.format, pr.category, item.title);
	const files: ProductFile[] = parseStoredList(ProductManifestEntrySchema, pr.file_manifest).map(
		(f) => ({
			extension: f.extension,
			label: f.label,
			bytes: f.bytes,
			sizeLabel: byteLabel(f.bytes),
		}),
	);
	const payloadBytes = files.reduce((sum, f) => sum + f.bytes, 0);
	const cover = catalog.galleryById.get(item.id)?.find((m) => m.kind === "image");
	return {
		format,
		formatLabel: FORMAT_LABEL[format],
		files,
		payloadBytes,
		payloadLabel: payloadBytes > 0 ? byteLabel(payloadBytes) : "",
		specs: parseStoredList(StoredProductSpecSchema, pr.specs),
		compatibility: parseStoredList(StoredProductCompatSchema, pr.compatibility),
		licence: licenceTerms(pr.licence, pr.attribution_required),
		// The one artefact that genuinely exists is the cover; an audio clip or a code excerpt would
		// have to be invented, so the canvas shows the picture the seller uploaded.
		preview: cover ? { kind: "image", src: cover.src } : undefined,
	};
}

// #endregion

// #region Article extension

function articleViewFor(
	catalog: Catalog,
	item: Extract<ExploreItem, { type: "articles" }>,
	body: unknown,
): ArticleViewExtra | undefined {
	const row = catalog.articleBySlug.get(item.id);
	if (!row) return undefined;
	const stored = parseStoredList(StoredArticleBlockSchema, body);
	const toc: ArticleTocEntry[] = [];
	const assets: ArticleAsset[] = [];
	// Heading anchors follow the editorial content rules (`@projective/types/content` anchors), so an
	// article's `#fragment` is the same here and on its canonical `/articles/<slug>` page: explicit
	// ids kept as written and reserved first, the rest slugified (accents folded, `&` read as "and")
	// and de-duplicated `-2`, `-3`.
	const anchors = createAnchorRegistry();
	for (const b of stored) {
		if ((b.type === "heading" || b.type === "subheading") && b.id) anchors.reserve(b.id);
	}
	const blocks: ArticleBlock[] = stored.flatMap((b): ArticleBlock[] => {
		switch (b.type) {
			case "heading":
			case "subheading": {
				const id = b.id ?? anchors.claim(anchorSlug(b.text));
				toc.push({ id, text: b.text, level: b.type === "heading" ? 2 : 3 });
				return [{ type: b.type, id, text: b.text }];
			}
			case "paragraph":
			case "quote":
				return [{ type: b.type, text: b.text }];
			case "list":
				return [{ type: "list", items: b.items }];
			case "image": {
				const src = publicObjectUrl(b.bucket, b.path);
				if (!src) return [];
				assets.push({ kind: "image", src, thumb: src, label: b.alt || item.title });
				return [{ type: "image", src, thumb: src, alt: b.alt, caption: b.caption }];
			}
		}
	});
	const publishedAt = row.published_at ?? row.created_at;
	return {
		thumbnail: item.media ?? "",
		publishedAt,
		publishedLabel: longDate(publishedAt),
		readMinutes: row.read_minutes,
		topic: row.topic,
		blocks,
		toc,
		assets,
		// There is no comments table; the discussion section renders its empty state.
		comments: [],
	};
}

// #endregion

// #region Project extension

/**
 * Whether a stage runs alongside the one above it, read the way the setup form reads it (live-writes'
 * `toStageDependency`, Decision #593): only `on_project_start` runs alongside, and every other
 * trigger waits for something. The `parallel` column is not read: the setup never writes it and no SQL
 * function reads it, so it could say "after" where the owner's rail says "alongside" (Decision #777).
 */
function runsAlongside(stage: { start_trigger_type?: string | null }): boolean {
	return stage.start_trigger_type === "on_project_start";
}

/**
 * The day a stage is set to start, or `undefined` for a stage with no set day. The column holds an
 * instant and no zone, so the day is its UTC one, as every other date on the view reads. "Start date"
 * rather than "Starts": the day may have passed, and nothing here says work began on it.
 */
function setDayOf(stage: RunStage): string | undefined {
	if (stage.start_trigger_type !== "fixed_date" || !stage.fixed_start_date) return undefined;
	const day = longDate(stage.fixed_start_date);
	return day ? `Start date ${day}` : undefined;
}

/** The columns {@link stageRunFacts} reads from a stage row. */
export type RunStage = Pick<
	StageRow,
	| "id"
	| "name"
	| "start_trigger_type"
	| "start_dependency_stage_id"
	| "fixed_start_date"
	| "is_personal"
>;

/** Where one stage sits in the run, as the project view states it. */
export interface StageRunFact {
	/**
	 * "Start date 4 Jan 2027", "Runs alongside X" or "After X"; absent on a first stage with no set
	 * day, which waits for nothing.
	 */
	dependency?: string;
	/** Outside the first paid execution band, so its escrow is held as it opens, not before work starts. */
	laterPaidBand: boolean;
}

/**
 * The run as the owner's rail draws it (Decision #777), for stages in `sort_order`. A stage that runs
 * alongside joins the band of the stage above it (`executionBands`) and names that band's first stage;
 * a waiting stage names the stage it waits for (Decision #593), else the one above it; a stage set to
 * start on a day waits for no stage, so it states the day, wherever it sits in the run. Money is held
 * band by band over the paid stages only, so a personal stage (Decision #779) never opens a band and
 * never counts as a later one.
 */
export function stageRunFacts(stages: readonly RunStage[]): StageRunFact[] {
	const bandLead = new Map<string, RunStage>();
	for (const band of executionBands(stages.map((s) => ({ s, parallel: runsAlongside(s) })))) {
		for (const { s } of band) bandLead.set(s.id, band[0].s);
	}
	const laterPaidBand = new Set<string>();
	executionBands(
		stages.filter((s) => s.is_personal !== true).map((s) => ({ s, parallel: runsAlongside(s) })),
	).forEach((band, b) => {
		if (b > 0) { for (const { s } of band) laterPaidBand.add(s.id); }
	});
	const byId = new Map(stages.map((s) => [s.id, s]));
	return stages.map((s, i) => {
		const lead = bandLead.get(s.id) ?? stages[i - 1];
		const waitsFor = byId.get(s.start_dependency_stage_id ?? "") ?? stages[i - 1];
		const setDay = setDayOf(s);
		return {
			...(setDay ? { dependency: setDay } : i === 0 ? {} : {
				dependency: runsAlongside(s) ? `Runs alongside ${lead.name}` : `After ${waitsFor.name}`,
			}),
			laterPaidBand: laterPaidBand.has(s.id),
		};
	});
}

/**
 * The stage's own terms an applicant weighs (Decision #777): an NDA (the stage's override, else the
 * project's), and its escrow held the moment the stage before it is approved — a Chain Reaction on a
 * stage outside the first paid execution band, which is held before any work starts. `laterPaidBand`
 * comes from the same banding the owner's rail funds by (`executionBands` over the paid stages), so
 * the two never disagree. A personal stage (Decision #779) carries no terms: nobody is hired onto it.
 */
function stageFlags(
	stage: {
		nda_required?: boolean | null;
		chain_reaction?: boolean | null;
		is_personal?: boolean | null;
	},
	project: { nda_required?: boolean | null },
	laterPaidBand: boolean,
): NonNullable<ProjectStage["flags"]> {
	const flags: NonNullable<ProjectStage["flags"]> = [];
	if (stage.is_personal === true) return flags;
	if (stage.nda_required ?? project.nda_required ?? false) flags.push("nda");
	if (laterPaidBand && stage.chain_reaction !== false) {
		flags.push("funded_on_arrival");
	}
	return flags;
}

/**
 * A stage's default checklist as the deliverables its expanded row lists: the text of each
 * `{ id, text }` the column holds. The column is `jsonb` with no shape constraint, so anything else is
 * skipped rather than trusted. The text is public copy already: `security.tg_refuse_public_pii` guards
 * the column on every write.
 */
function stageDeliverables(tasks: unknown): string[] | undefined {
	if (!Array.isArray(tasks)) return undefined;
	const texts = tasks
		.map((task) => (task && typeof task === "object" ? (task as { text?: unknown }).text : null))
		.filter((text): text is string => typeof text === "string" && text.trim() !== "")
		.map((text) => text.trim());
	return texts.length > 0 ? texts : undefined;
}

function projectViewFor(
	catalog: Catalog,
	item: Extract<ExploreItem, { type: "projects" }>,
): ProjectViewExtra | undefined {
	const entry = catalog.projectBySlug.get(item.id);
	if (!entry) return undefined;
	const { row, stages, roles, seats, taken } = entry;
	const currency = row.currency;
	const owner = catalog.profileByHandle.get(item.owner.handle);

	const run = stageRunFacts(stages);
	const flow: ProjectStage[] = stages.map((s, i) => {
		// A personal stage (Decision #779) is worked by the client side: no seats, roles or price to show.
		const personal = s.is_personal === true;
		const offered = stageSeatsOf(s, taken);
		const stageRoles = personal ? [] : roles.filter((r) => r.project_stage_id === s.id);
		const openSeatRows = personal
			? []
			: seats.filter((o) => o.project_stage_id === s.id && o.status !== "filled");
		const unit = majorOf(s.unit_price_cents, currency);
		const roleList: StageRole[] = stageRoles.map((r) => {
			const each = majorOf(r.budget_amount_cents ?? s.unit_price_cents, currency);
			return {
				...(r.allow_proposals !== false ? { id: r.id } : {}),
				name: r.role_title,
				// A hire records its stage and not its role, so a role offers no more than its stage has left.
				openSeats: !offered
					? 0
					: Math.min(Math.max(1, r.quantity ?? 1), offered.unlimited ? Infinity : offered.open),
				price: ticketPrice(each, each, currency),
			};
		});
		const seatKind = roleList.length ? "roles" as const : "seats" as const;
		const seatPrice = openSeatRows.length
			? ticketPrice(
				Math.min(
					...openSeatRows.map((o) => majorOf(o.budget_min_cents ?? s.unit_price_cents, currency)),
				),
				Math.max(
					...openSeatRows.map((o) => majorOf(o.budget_max_cents ?? s.unit_price_cents, currency)),
				),
				currency,
			)
			: ticketPrice(unit, unit, currency);
		const price = seatKind === "roles" && roleList.length
			? ticketPrice(
				Math.min(...roleList.map((r) => r.price.min)),
				Math.max(...roleList.map((r) => r.price.max)),
				currency,
			)
			: seatPrice;
		return {
			id: s.slug,
			index: i + 1,
			name: s.name,
			description: s.description_text ?? "",
			status: stageStatus(s),
			acceptingApplications: acceptsApplications(s),
			seatKind,
			seatSummary: seatKind === "seats"
				? openSeatRows[0]?.description_of_need ?? undefined
				: undefined,
			...(offered?.unlimited ? { unlimitedSeats: true } : {}),
			openSeats: offered?.open ?? 0,
			seatsTotal: offered?.total ?? 0,
			seatsFilled: offered ? offered.total - offered.open : 0,
			roles: roleList,
			price,
			skills: (s.skills ?? []).map(resolveSkill),
			deliverables: stageDeliverables(s.default_tasks),
			dependency: run[i].dependency,
			flags: stageFlags(s, row, run[i].laterPaidBand),
			...(personal ? { personal: true } : {}),
		};
	});

	const openSeats = flow.reduce((sum, s) => sum + s.openSeats, 0);
	const totalSeats = flow.reduce((sum, s) => sum + s.seatsTotal, 0);
	const unlimitedSeats = flow.some((s) => s.unlimitedSeats);
	const priced = flow.filter((s) => s.price.max > 0);
	const projectTicket = priced.length
		? ticketPrice(
			Math.min(...priced.map((s) => s.price.min)),
			Math.max(...priced.map((s) => s.price.max)),
			currency,
		)
		: { min: 0, max: 0, label: "Priced per stage" };
	const classification = item.classification;
	const current = currentStageOf(stages);
	const metrics: ProjectMetric[] = [
		{ icon: "type", label: "Type", value: classification === "pipeline" ? "Pipeline" : "One-Off" },
		{ icon: "stages", label: "Stages", value: String(flow.length) },
		{
			icon: "seats",
			label: "Open seats",
			value: unlimitedSeats ? "Any number" : String(openSeats),
		},
	];
	if (projectTicket.max > 0) {
		metrics.push({ icon: "ticket", label: "Ticket", value: projectTicket.label });
	}
	if (item.roles.length) {
		metrics.push({ icon: "roles", label: "Roles", value: String(item.roles.length) });
	}

	return {
		banner: owner ? publicObjectUrl(owner.banner_bucket, owner.banner_path) ?? "" : "",
		ownerHeadline: owner?.headline ?? "",
		ownerVerified: !!owner?.verified,
		classification,
		classificationLabel: classification === "pipeline" ? "Pipeline" : "One-Off",
		stage: classification === "pipeline" ? current?.name : undefined,
		stages: flow,
		finance: { ticketPrice: projectTicket, unlimitedSeats, openSeats, totalSeats, currency },
		metrics,
		screeningQuestions: screeningQuestionsOf(row.screening_questions),
	};
}

// #endregion

// #region Deliverables

/** The "what you get" list: the seller's own words, never a restatement of the listing's metadata. */
function deliverablesFor(catalog: Catalog, item: ExploreItem): string[] {
	if (item.type === "services") {
		const bp = catalog.blueprintBySlug.get(item.id);
		const declared = bp?.deliverables ?? [];
		if (declared.length) return declared;
		return parseStoredList(BlueprintStageSchema, bp?.stage_template).flatMap((s) => s.deliverables)
			.slice(0, 8);
	}
	if (item.type === "products") {
		const pr = catalog.productBySlug.get(item.id);
		return parseStoredList(ProductManifestEntrySchema, pr?.file_manifest).map((f) =>
			`${f.label} (${f.extension})`
		);
	}
	if (item.type === "projects") return item.roles;
	return [];
}

// #endregion

/**
 * The composed page for an item from the most recently LOADED catalogue, synchronously and without
 * reviews — for the synchronous booking and instantiate paths, which resolved the item from that same
 * snapshot a line earlier. `null` only when no catalogue has loaded in this process.
 */
export function composeLoadedViewPage(item: ExploreItem): EntityView | null {
	const catalog = peekCatalog();
	return catalog ? composeViewPage(catalog, item) : null;
}

/** The reviews block for an item with none loaded — what a caller that needs no reviews passes. */
export const NO_REVIEWS: EntityView["reviews"] = {
	summary: { average: 0, count: 0, distribution: [0, 0, 0, 0, 0] },
	list: [],
};

/** Compose the full `/view/[id]` payload for a catalogue item, reviews included. */
export async function buildLiveViewPage(catalog: Catalog, item: ExploreItem): Promise<EntityView> {
	const articleId = item.type === "articles" ? catalog.articleBySlug.get(item.id)?.id : undefined;
	const [reviews, articleBody] = await Promise.all([
		reviewsFor(catalog, item),
		articleId ? readArticleBody(articleId) : null,
	]);
	return composeViewPage(catalog, item, reviews, articleBody);
}

/**
 * Compose the page SYNCHRONOUSLY from an already-loaded catalogue, with the reviews supplied.
 *
 * The booking and instantiate paths need the listing's service shape (its model, session format,
 * stage template and intake questions) and nothing about its reviews; they call this with
 * {@link NO_REVIEWS} rather than paying for a reviews read they would discard. One composer serves
 * both, so the booking flow validates answers against exactly the intake the page rendered. The
 * article body arrives the same way, since the catalogue projection carries none.
 */
export function composeViewPage(
	catalog: Catalog,
	item: ExploreItem,
	reviews: EntityView["reviews"] = NO_REVIEWS,
	articleBody: unknown = null,
): EntityView {
	return {
		item,
		seller: sellerFor(catalog, item),
		gallery: galleryOf(catalog, item),
		pricing: pricingFor(item),
		trust: trustFor(item),
		deliverables: deliverablesFor(catalog, item),
		moreByOwner: moreByOwner(catalog, item),
		similar: similarTo(catalog, item),
		reviews,
		project: item.type === "projects" ? projectViewFor(catalog, item) : undefined,
		article: item.type === "articles" ? articleViewFor(catalog, item, articleBody) : undefined,
		service: item.type === "services" ? serviceViewFor(catalog, item) : undefined,
		product: item.type === "products" ? productViewFor(catalog, item) : undefined,
	};
}
