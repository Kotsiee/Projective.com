/**
 * emit-catalogue.ts — `04_marketplace.sql` (service blueprints) and `05_catalogue.sql` (products,
 * articles, the seller listings over both, their galleries and skills, the reviews buyers left on
 * them, and the promotions behind the "Promoted" slots).
 *
 * Everything here comes from `./corpus.ts` — seed-only data, frozen once from the retired runtime
 * fixtures — plus `./reviews.ts`. The running app reads these rows back; it never sees the corpus.
 */

import { promotionNicheOf } from "@projective/types/catalogue";
import { plainTextToHtml } from "@projective/types/richtext";
import {
	ARTICLES,
	type CorpusArticleBlock,
	type CorpusService,
	PRODUCTS,
	SERVICES,
} from "./corpus.ts";
import { ago, ahead, arr, HEADER, id, insert, jsonb, num, q, slugFor, uuidFor } from "./sql.ts";
import type { Asset, Principal, World } from "./resolve.ts";
import { SALE_FILES, SKILLS } from "./world.ts";

// #region Helpers

/** Rich-text documents are stored as `{ html }`, the shape every editor on the platform writes. */
function richText(text: string): string {
	return jsonb({ html: plainTextToHtml(text) });
}

/** The corpus owner handle resolved to the account (and entity) that owns the row. */
function ownerOf(world: World, handle: string): Principal {
	const principal = world.principals.get(handle);
	if (!principal) throw new Error(`catalogue: no principal owns "${handle}"`);
	return principal;
}

/**
 * Whether a listing that earns without a ticket — a product, or a service sold as sessions — may be
 * seeded `published` (Decision #337, ruling M4): its person owner is KYC-verified with a payout
 * account. A team listing is judged by the publish gate itself (`catalogue.trg_listings_publish_payout_gate`,
 * every shareholder), so a team seed that breaks the rule fails the reset instead of passing here.
 */
function payable(world: World, owner: Principal): boolean {
	if (owner.kind === "team" || owner.kind === "business") return true;
	const p = [...world.personas.values()].find((x) => x.userId === owner.accountUserId);
	return p?.kyc === "verified" && p.payoutReady === true;
}

/** The skill vocabulary seeded into `org.skills` (`world.ts` SKILLS); every listing skill must name one. */
const SKILL_SLUGS = new Set(SKILLS.map(([slug]) => slug));

const DELIVERY_MODEL_PRICING: Record<string, string> = {
	pipeline: "flat_fee",
	one_off: "flat_fee",
	direct_deliverable: "flat_fee",
	session: "per_seat",
	group_session: "per_seat",
};

/**
 * Refuse, at generate time, the terms the catalogue door would refuse on save
 * (`catalogue.save_listing`): a stage's delivery time outside 1–90 whole days (Decision #769), and a
 * session plan only on a fixed-count Session, one entry per sitting at most, each within the 80 /
 * 600-character limits (Decision #411).
 */
function assertServiceTerms(s: CorpusService): void {
	for (const st of s.stages) {
		const days = st.turnaroundDays;
		if (days !== undefined && (!Number.isInteger(days) || days < 1 || days > 90)) {
			throw new Error(`catalogue: ${s.key} stage "${st.name}" needs 1–90 whole days`);
		}
	}
	const stated = s.stages.reduce((sum, st) => sum + (st.turnaroundDays ?? 0), 0);
	if (stated > 0 && stated !== promisedDays(s)) {
		throw new Error(
			`catalogue: ${s.key} says "${s.delivery}" but its stages add up to ${stated} days`,
		);
	}
	if (!s.sessionPlan?.length) return;
	if (s.model !== "session" && s.model !== "group_session") {
		throw new Error(`catalogue: ${s.key} has a session plan but is not a session listing`);
	}
	if (s.sessionPlan.length > (s.sessionCount ?? 1)) {
		throw new Error(
			`catalogue: ${s.key} plans ${s.sessionPlan.length} sessions for a block of ${
				s.sessionCount ?? 1
			}`,
		);
	}
	for (const entry of s.sessionPlan) {
		if (entry.title.length > 80 || entry.description.length > 600) {
			throw new Error(
				`catalogue: ${s.key} session "${entry.title}" is over the 80 / 600-character limits`,
			);
		}
	}
}

/**
 * The whole days a service's card promises ("10-day delivery" → 10, "2-week delivery" → 14); `null` for
 * a session, which is booked rather than delivered.
 */
function promisedDays(s: CorpusService): number | null {
	const m = /^(\d+)-(day|week) delivery$/.exec(s.delivery);
	return m ? Number(m[1]) * (m[2] === "week" ? 7 : 1) : null;
}

/** The longest a promotion runs (`promo_flight_max_days`). */
const FLIGHT_DAYS = 28;

/**
 * The showcase a listing opens with: its own cover first, then other pictures by the SAME owner — the
 * owner's banner and the covers of their other listings. Never someone else's work: a gallery that
 * borrowed another seller's image would be showing a buyer something this seller did not make.
 * Every frame is a seeded `files.items` image, and there are never more than the six showcase slots
 * `catalogue.listing_media` allows (Decision #217(e)).
 */
function galleryOf(world: World, handle: string, cover: Asset | undefined): Asset[] {
	const owner = ownerOf(world, handle);
	const frames: Asset[] = [];
	const push = (a: Asset | undefined) => {
		if (a && !frames.some((f) => f.id === a.id)) frames.push(a);
	};
	push(cover);
	if (owner.entityKey) push(world.entityBanner.get(owner.entityKey));
	else {
		for (const p of world.personas.values()) {
			if (p.userId === owner.accountUserId) push(world.personaBanner.get(p.key));
		}
	}
	for (const s of SERVICES) if (s.owner === handle) push(world.serviceCover.get(s.key));
	for (const p of PRODUCTS) if (p.owner === handle) push(world.productCover.get(p.key));
	return frames.slice(0, 5);
}

// #endregion

// #region 04 — marketplace

export function emitMarketplace(world: World): string {
	const out: string[] = [
		HEADER(
			"04_marketplace.sql — service blueprints",
			"marketplace.service_blueprints owns HOW a service is delivered and priced: its stage template, its team, its session format and its intake questions. Its publication (gallery, taxonomy, promotion) is catalogue.listings, seeded in 05. Team-owned services carry owner_type='team' and are keyed to the team owner's freelancer profile.",
		),
	];

	const rows = SERVICES.map((s, i) => {
		const owner = ownerOf(world, s.owner);
		const isTeam = owner.kind === "team";
		const isSession = s.model === "session" || s.model === "group_session";
		for (const slug of s.skills) {
			if (!SKILL_SLUGS.has(slug)) {
				throw new Error(`catalogue: ${s.key} names unknown skill "${slug}"`);
			}
		}
		assertServiceTerms(s);
		return [
			id(world.serviceId(s.key)),
			q(isTeam ? "team" : "freelancer"),
			id(isTeam ? owner.entityId : null),
			id(owner.accountUserId),
			q(s.title),
			q(slugFor("svc", s.key)),
			richText(s.summary),
			q(s.summary),
			q(s.model),
			q(DELIVERY_MODEL_PRICING[s.model]),
			String(s.priceMinor),
			num(s.ticketPriceMinor ?? null),
			num(s.sessionPriceMinor ?? null),
			q(s.currency),
			q(s.category),
			id(world.serviceCover.get(s.key)?.id),
			num(s.freeRevisions ?? null),
			num(s.extraRevisionPriceMinor ?? null),
			String(!isSession),
			String(s.model === "group_session" ? s.seatsPerSession ?? 12 : 1),
			String(s.model === "group_session"),
			jsonb(s.intake),
			jsonb(
				s.stages.map((st) => ({
					name: st.name,
					description: st.description,
					deliverables: st.deliverables,
					turnaroundDays: st.turnaroundDays,
					priceCents: st.priceMinor,
					skills: st.skills,
				})),
			),
			jsonb(s.teamRoles),
			arr(s.deliverables),
			num(isSession ? s.sessionMinutes ?? null : null),
			num(s.model === "session" ? s.sessionCount ?? 1 : null),
			jsonb(s.sessionPlan ?? []),
			num(s.model === "one_off" || s.model === "direct_deliverable" ? promisedDays(s) : null),
			"true",
			ago(90 - i * 3),
		];
	});

	out.push(
		insert(
			"marketplace.service_blueprints",
			[
				"id",
				"owner_type",
				"owner_team_id",
				"freelancer_profile_id",
				"title",
				"slug",
				"description",
				"description_text",
				"delivery_model",
				"pricing_model",
				"price_cents",
				"ticket_price_cents",
				"session_price_cents",
				"currency",
				"category",
				"cover_file_id",
				"free_revisions",
				"extra_revision_price_cents",
				"requires_upfront_escrow",
				"max_seats_per_cohort",
				"allow_continuous_enrollment",
				"intake_fields",
				"stage_template",
				"team_roles",
				"deliverables",
				"session_minutes",
				"session_count",
				"session_plan",
				"turnaround_days",
				"is_published",
				"created_at",
			],
			rows,
		),
	);
	return out.join("\n");
}

// #endregion

// #region 05 — catalogue

/** Resolve an article's stored body: image blocks point at the seeded OBJECT, never at a URL. */
function articleBody(world: World, key: string, blocks: CorpusArticleBlock[]): unknown[] {
	return blocks.map((b) => {
		if (b.type !== "image") return b;
		const asset = world.articleImage.get(`${key}:${b.asset}`);
		if (!asset) throw new Error(`catalogue: article ${key} image ${b.asset} was not resolved`);
		return {
			type: "image",
			bucket: asset.bucket,
			path: asset.path,
			alt: b.alt ?? "",
			...(b.caption ? { caption: b.caption } : {}),
		};
	});
}

/** The label a seeded sale file carries (`SALE_FILES`), by its download name. */
function saleLabel(productKey: string, name: string): string {
	return SALE_FILES[productKey]?.find((f) => f.name === name)?.label ?? "File";
}

/**
 * A product's manifest when it sells real library files (Decision #488): one `AttachmentRefSchema`
 * entry per file, each naming its `fileId`, in place of the corpus's descriptive bundle. Null when the
 * product sells none, so the corpus manifest stands.
 */
function saleManifest(world: World, productKey: string): unknown[] | null {
	const files = world.productFiles.get(productKey);
	if (!files) return null;
	return files.map((a) => ({
		name: a.displayName,
		label: saleLabel(productKey, a.displayName),
		extension: `.${a.displayName.split(".").pop()}`,
		bytes: a.sizeBytes,
		fileId: a.id,
	}));
}

/** The plain-text twin of an article body, for search and card blurbs. */
function articleText(blocks: CorpusArticleBlock[]): string {
	return blocks
		.flatMap((b) =>
			b.type === "list" ? b.items ?? [] : b.type === "image" ? [] : b.text ? [b.text] : []
		)
		.join("\n\n");
}

export function emitCatalogue(world: World): string {
	const out: string[] = [
		HEADER(
			"05_catalogue.sql — products, articles, listings, galleries, skills, reviews and placements",
			"catalogue owns the PUBLICATION layer. A listing points at its subject (a service blueprint or a product) rather than restating its price, so the two cannot disagree. Every image is a files.items row seeded in 02; every rating is derived by the review trigger from the rows written here.",
		),
	];

	// #region Products
	out.push(
		insert(
			"catalogue.products",
			[
				"id",
				"slug",
				"owner_user_id",
				"owner_team_id",
				"title",
				"description",
				"description_text",
				"format",
				"category",
				"price_cents",
				"currency",
				"licence",
				"attribution_required",
				"file_manifest",
				"compatibility",
				"specs",
				"span",
				"created_at",
			],
			PRODUCTS.map((p, i) => {
				const owner = ownerOf(world, p.owner);
				return [
					id(world.productId(p.key)),
					q(slugFor("prd", p.key)),
					id(owner.accountUserId),
					id(owner.kind === "team" ? owner.entityId : null),
					q(p.title),
					richText(p.summary),
					q(p.summary),
					q(p.format),
					q(p.category),
					String(p.priceMinor),
					q(p.currency),
					q(p.licence),
					String(p.attributionRequired),
					jsonb(saleManifest(world, p.key) ?? p.files),
					jsonb(p.compatibility),
					jsonb(p.specs),
					String(p.span),
					ago(80 - i * 4),
				];
			}),
		),
	);
	// #endregion

	// #region Product versions (Decision #488)
	// What publishing froze for each product that sells real files: version 1, ready, its bytes copied
	// into `originals/{product}/{version}/{file}` by generate.ts, so a reset can be bought and
	// downloaded end to end. The same shape catalogue.fn_freeze_product_version writes.
	const sold = PRODUCTS.flatMap((p) => world.productFiles.has(p.key) ? [p] : []);
	if (sold.length > 0) {
		out.push(
			insert(
				"catalogue.product_versions",
				["id", "product_id", "version", "manifest", "published_at", "ready_at", "created_at"],
				sold.map((p) => [
					id(world.productVersionId(p.key)),
					id(world.productId(p.key)),
					"1",
					jsonb(world.productFiles.get(p.key)!.map((a) => ({
						fileId: a.id,
						name: a.displayName,
						label: saleLabel(p.key, a.displayName),
						extension: `.${a.displayName.split(".").pop()}`,
						bytes: a.sizeBytes,
						mime: a.mime,
					}))),
					ago(60),
					ago(60),
					ago(60),
				]),
			),
		);
	}
	// #endregion

	// #region Articles
	out.push(
		insert(
			"catalogue.articles",
			[
				"id",
				"slug",
				"owner_user_id",
				"owner_team_id",
				"title",
				"topic",
				"summary",
				"body",
				"body_text",
				"cover_file_id",
				"read_minutes",
				"status",
				"published_at",
				"created_at",
			],
			ARTICLES.map((a, i) => {
				const owner = ownerOf(world, a.owner);
				return [
					id(world.articleId(a.key)),
					q(slugFor("art", a.key)),
					id(owner.accountUserId),
					id(owner.kind === "team" ? owner.entityId : null),
					q(a.title),
					q(a.topic),
					q(a.summary),
					jsonb(articleBody(world, a.key, a.blocks)),
					q(articleText(a.blocks)),
					id(world.articleCover.get(a.key)?.id),
					String(Math.max(1, Math.round(a.readMinutes))),
					"'published'",
					ago(30 + i * 5),
					ago(32 + i * 5),
				];
			}),
		),
	);
	// #endregion

	// #region Listings, galleries, skills, tags
	const listingRows: string[][] = [];
	const mediaRows: string[][] = [];
	const skillRows: string[][] = [];
	const tagRows: string[][] = [];

	const addGallery = (
		listingId: string,
		handle: string,
		cover: Asset | undefined,
		title: string,
	) => {
		galleryOf(world, handle, cover).forEach((asset, index) => {
			mediaRows.push([
				id(uuidFor("listing_media", `${listingId}:${asset.id}`)),
				id(listingId),
				id(asset.id),
				"'image'",
				q(index === 0 ? title : `${title} — view ${index + 1}`),
				String(index + 1),
			]);
		});
	};
	const addSkills = (listingId: string, slugs: string[]) => {
		for (const slug of slugs) {
			skillRows.push([id(listingId), id(uuidFor("skill", slug))]);
		}
	};

	// A seller who is not payout-ready keeps their product as a draft they cannot publish until they are
	// (Juno, KYC pending): it was on sale before the gate, so its `published_at` and its sales stand.
	PRODUCTS.forEach((p, i) => {
		const owner = ownerOf(world, p.owner);
		const listingId = world.listingId(p.key);
		listingRows.push([
			id(listingId),
			id(owner.accountUserId),
			id(owner.kind === "team" ? owner.entityId : null),
			"'product'",
			payable(world, owner) ? "'published'" : "'draft'",
			"NULL",
			id(world.productId(p.key)),
			q(p.title),
			richText(p.summary),
			q(p.summary),
			q(p.category),
			"'Instant download'",
			"NULL",
			String(p.priceMinor),
			q(p.currency),
			"NULL",
			"NULL",
			"NULL",
			"NULL",
			"NULL",
			String(p.sponsored),
			String(120 + i * 37),
			String(3 + i),
			ago(75 - i * 4),
			ago(80 - i * 4),
		]);
		addGallery(listingId, p.owner, world.productCover.get(p.key), p.title);
		addSkills(listingId, p.skills);
		tagRows.push([id(listingId), q(p.category)]);
	});
	SERVICES.forEach((s, i) => {
		const owner = ownerOf(world, s.owner);
		const listingId = world.listingId(s.key);
		if ((s.model === "session" || s.model === "group_session") && !payable(world, owner)) {
			throw new Error(
				`catalogue: "${s.key}" sells sessions, so its owner must be payout-ready (Decision #337, ruling M4)`,
			);
		}
		listingRows.push([
			id(listingId),
			id(owner.accountUserId),
			id(owner.kind === "team" ? owner.entityId : null),
			"'service'",
			"'published'",
			id(world.serviceId(s.key)),
			"NULL",
			q(s.title),
			richText(s.summary),
			q(s.summary),
			q(s.category),
			q(s.delivery),
			q(s.createCategory),
			String(s.priceMinor),
			q(s.currency),
			num(s.ticketPriceMinor ?? null),
			num(s.sessionPriceMinor ?? null),
			s.model === "group_session" ? String(s.seatsPerSession ?? 12) : "NULL",
			num(s.freeRevisions ?? null),
			num(s.extraRevisionPriceMinor ?? null),
			String(s.sponsored),
			String(240 + i * 53),
			String(2 + (i % 5)),
			ago(85 - i * 3),
			ago(90 - i * 3),
		]);
		addGallery(listingId, s.owner, world.serviceCover.get(s.key), s.title);
		addSkills(listingId, s.skills);
		tagRows.push([id(listingId), q(s.category)]);
	});

	out.push(
		insert(
			"catalogue.listings",
			[
				"id",
				"owner_user_id",
				"owner_team_id",
				"kind",
				"status",
				"service_blueprint_id",
				"product_id",
				"title",
				"description",
				"description_text",
				"category",
				"delivery_label",
				"create_category",
				"amount_cents",
				"currency",
				"ticket_price_cents",
				"session_price_cents",
				"seats_per_session",
				"free_revisions",
				"extra_revision_price_cents",
				"promoted",
				"view_count",
				"order_count",
				"published_at",
				"created_at",
			],
			listingRows,
		),
	);

	// The arbiter is named explicitly: `uq_listing_media_position` is DEFERRABLE, and a deferrable
	// unique constraint may not be a conflict arbiter, so a bare ON CONFLICT DO NOTHING fails here.
	out.push(
		insert(
			"catalogue.listing_media",
			["id", "listing_id", "file_id", "kind", "alt_text", "position"],
			mediaRows,
			"(id)",
		),
	);
	out.push(
		insert(
			"catalogue.listing_skills",
			["listing_id", "skill_id"],
			skillRows,
			"(listing_id, skill_id)",
		),
	);
	out.push(insert("catalogue.listing_tags", ["listing_id", "tag"], tagRows, "(listing_id, tag)"));
	// #endregion

	// Reviews are emitted with their anchors in 06_reviews.sql (emit-reviews.ts, Decision #487).

	// #region Promoted placements
	// One running plan-funded flight per sponsored listing, as marketplace.promote_listing writes it
	// (Decisions #454, #770): ten clicks on search results, charged nothing, at most one per seller. None
	// is on Explore Home, which shows promotions only once `promo_personal_enabled` is on.
	const placementRows: string[][] = [];
	const sellersWithFlight = new Set<string>();
	const addPlacement = (
		key: string,
		handle: string,
		type: "service" | "product",
		entityId: string,
		category: string,
	) => {
		if (sellersWithFlight.has(handle)) {
			throw new Error(`seed: ${handle} would run two promotions (a plan gives one at a time)`);
		}
		sellersWithFlight.add(handle);
		const owner = ownerOf(world, handle);
		placementRows.push([
			id(uuidFor("placement", key)),
			id(owner.accountUserId),
			q(type),
			id(entityId),
			q("explore_results"),
			q(promotionNicheOf(type, category)),
			ago(2),
			ahead(FLIGHT_DAYS - 2),
			"0",
			"'GBP'",
		]);
	};
	for (const s of SERVICES) {
		if (s.sponsored) addPlacement(s.key, s.owner, "service", world.serviceId(s.key), s.category);
	}
	for (const p of PRODUCTS) {
		if (p.sponsored) addPlacement(p.key, p.owner, "product", world.productId(p.key), p.category);
	}

	out.push(
		insert(
			"marketplace.promoted_placements",
			[
				"id",
				"sponsor_user_id",
				"entity_type",
				"entity_id",
				"surface",
				"niche",
				"starts_at",
				"ends_at",
				"spend_cents",
				"currency",
			],
			placementRows,
		),
	);
	// #endregion

	return out.join("\n");
}

// #endregion
