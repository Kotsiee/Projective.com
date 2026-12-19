import type {
	ApplyListingMediaInput,
	BatchInput,
	BatchOutcome,
	CatalogueListParams,
	CataloguePage,
	CreateListingInput,
	ListingDetail,
	ListingMediaSlot,
	ListingPromotion,
	PromoteListingInput,
	ReorderListingMediaInput,
	SaveListingShowcaseInput,
	SetListingStatusInput,
	UpdateListingInput,
} from "@projective/types/catalogue";
import type { EntityView, SkillRef } from "@projective/types/explore";
import type { CounterNotice, CounterNoticeFiled } from "@projective/types/ops";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { getUserClient, isMocksForced, MOCKS_FORCED_MESSAGE } from "../../core/supabase.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import { invalidateCatalog, loadCatalog } from "../explore/live-catalog.ts";
import { forgetBoard } from "../promotions/placement-board.ts";
import { resolveListing } from "../explore/listing-source.ts";
import { buildLiveViewPage } from "../explore/live-view.ts";
import { resolveSkills } from "../explore/skills.ts";
import { reembedInBackground } from "../search/embedding-sync.ts";
import {
	listingDetail,
	listingIntakeAnswers,
	listListings,
	ownedListing,
} from "./live-catalogue.ts";
import { CopyrightBackendService } from "../moderation/CopyrightBackendService.ts";
import {
	applyListingMedia,
	batchListings,
	createListing,
	deleteListing,
	duplicateListing,
	reorderListingMedia,
	saveListingShowcase,
	setListingStatus,
	updateListing,
} from "./live-catalogue-writes.ts";
import { matchSkillLabels } from "./skill-match.ts";
import { promoteListing, readListingPromotion, stopListingPromotion } from "./listing-promotion.ts";

/**
 * CatalogueBackendService — the FAT half of the seller-side Catalogue surface (`/catalogue` +
 * `/catalogue/[id]`). It owns the listing LIST read, a single listing's editable detail, the owner's
 * buyer simulation, and every listing write — create, update, showcase media, lifecycle, batch and
 * duplicate — each returning a transport-agnostic {@link ServiceResult}. The thin `/api/catalogue/*`
 * routes parse + Zod-validate + delegate here; islands never reach it.
 *
 * Everything runs LIVE as the signed-in seller: reads under the catalogue policies (`live-catalogue`),
 * writes through the `catalogue.*` doors (`live-catalogue-writes`). A guest gets a 401 and an
 * unexpected failure a 503 — never a sample catalogue.
 */

type Result<T> = ServiceResult<T>;

const SIGNED_OUT = "Sign in to manage your catalogue.";
const UNREACHABLE = "We couldn't reach your catalogue just now. Try again in a moment.";

/**
 * After a successful write: drop the public catalogue's cache in every isolate (a publish, a pause or
 * a save to a live listing changes what discovery shows, and a seller who publishes and opens their
 * listing must not be told it does not exist for a TTL), and re-embed what changed in the background.
 */
function afterWrite<T>(
	result: Result<T>,
	itemIds: (data: T) => string[],
	reason: string,
): Result<T> {
	if (!result.ok || result.data === undefined) return result;
	invalidateCatalog();
	reembedInBackground(itemIds(result.data), reason);
	return result;
}

/** After a promotion starts or stops: this server's next search reads the new set of flights. */
function afterPromotion<T>(result: Result<T>): Result<T> {
	if (result.ok) forgetBoard();
	return result;
}

async function guarded<T>(
	label: string,
	actor: ReadActor,
	run: (actor: ReadActor & { accessToken: string }) => Promise<Result<T>>,
): Promise<Result<T>> {
	if (!canReadLive(actor)) return fail(401, { message: SIGNED_OUT });
	try {
		return await run(actor);
	} catch (error) {
		// `USE_MOCKS`: the environment has no database, so nothing failed.
		if (isMocksForced(error)) return fail(503, { message: MOCKS_FORCED_MESSAGE });
		console.error(`[catalogue:${label}]`, error instanceof Error ? error.message : error);
		return fail(503, { message: UNREACHABLE });
	}
}

const listingId = (data: { listing: ListingDetail }) => [data.listing.id];

export class CatalogueBackendService {
	/**
	 * A filtered, sorted, paged page of the acting seller's listings + the KPI roll-up for the chosen
	 * window. `display` is the viewer's display currency — used only when their sales span currencies.
	 */
	static list(
		params: CatalogueListParams,
		actor: ReadActor,
		display: string,
	): Promise<Result<{ page: CataloguePage }>> {
		return guarded(
			"list",
			actor,
			async (a) => ok({ page: await listListings(params, a, display) }),
		);
	}

	/** A single listing's full editable detail (the manage page), addressed by its `svc-`/`prd-` slug. */
	static detail(id: string, actor: ReadActor): Promise<Result<{ listing: ListingDetail }>> {
		return guarded("detail", actor, async (a) => {
			const listing = await listingDetail(id, a);
			return listing ? ok({ listing }) : fail(404, { message: "No such listing." });
		});
	}

	/**
	 * How many answer sets a service listing's buyer questions hold (Decision #780), addressed by its
	 * `svc-` slug: the Buyer questions builder notes that its edits leave those answers as they were.
	 * 404 when the listing is not the caller's or not a service.
	 */
	static intakeAnswers(id: string, actor: ReadActor): Promise<Result<{ answered: number }>> {
		return guarded("intake-answers", actor, async (a) => {
			const answered = await listingIntakeAnswers(id, a);
			return answered === null ? fail(404, { message: "No such listing." }) : ok({ answered });
		});
	}

	/** Create a Draft listing from the modal's fields; the client routes to `/catalogue/[id]`. */
	static create(
		input: CreateListingInput,
		actor: ReadActor,
	): Promise<Result<{ listing: ListingDetail }>> {
		return guarded("create", actor, (a) => createListing(input, a));
	}

	/**
	 * Persist an editable patch over a listing (autosave / manual save). A patch made against a stale
	 * `expectedUpdatedAt` is a 409 whose `details.current` is the listing's current `updatedAt`.
	 */
	static update(
		patch: UpdateListingInput,
		actor: ReadActor,
	): Promise<Result<{ listing: ListingDetail }>> {
		return guarded(
			"update",
			actor,
			async (a) => afterWrite(await updateListing(patch, a), listingId, "a listing save"),
		);
	}

	/**
	 * Place library assets into a listing's six-slot showcase: each is cut into its 16:10 rendition,
	 * then the showcase is written (and slot 1 mirrored to the cover) in one door call.
	 */
	static applyMedia(
		input: ApplyListingMediaInput,
		actor: ReadActor,
	): Promise<Result<ListingMediaSlot[]>> {
		return guarded(
			"media",
			actor,
			async (a) =>
				afterWrite(await applyListingMedia(input, a), () => [input.listingId], "a showcase change"),
		);
	}

	/** Reorder a listing's showcase between its filled slots; a video never becomes the cover. */
	static reorderMedia(
		input: ReorderListingMediaInput,
		actor: ReadActor,
	): Promise<Result<ListingMediaSlot[]>> {
		return guarded(
			"media-reorder",
			actor,
			async (a) =>
				afterWrite(
					await reorderListingMedia(input, a),
					() => [input.listingId],
					"a showcase reorder",
				),
		);
	}

	/**
	 * Save the showcase as a whole: empty a slot, move items, or edit alt text. Only items already in
	 * the showcase can be kept; a new one goes through {@link CatalogueBackendService.applyMedia}.
	 */
	static saveShowcase(
		input: SaveListingShowcaseInput,
		actor: ReadActor,
	): Promise<Result<ListingMediaSlot[]>> {
		return guarded(
			"media-save",
			actor,
			async (a) =>
				afterWrite(
					await saveListingShowcase(input, a),
					() => [input.listingId],
					"a showcase change",
				),
		);
	}

	/**
	 * The `org.skills` labels matching a typed prefix, as the skill refs a listing stores. Public
	 * reference data, so no seller session is needed. Matched against the shared catalogue's taxonomy
	 * rather than a read per keystroke; an unreachable taxonomy is a 503, never an invented list.
	 */
	static async skills(query: string): Promise<Result<{ skills: SkillRef[] }>> {
		try {
			const { skillLabels } = await loadCatalog();
			return ok({ skills: resolveSkills(matchSkillLabels(skillLabels, query)) });
		} catch {
			return fail(503, { message: "Skills aren't available." });
		}
	}

	/**
	 * Transition a listing's lifecycle state (publish / pause / archive / restore). Publishing enforces
	 * the gate in the database and answers 422 with what is missing.
	 */
	static setStatus(
		input: SetListingStatusInput,
		actor: ReadActor,
	): Promise<Result<{ listing: ListingDetail }>> {
		return guarded(
			"status",
			actor,
			async (a) =>
				afterWrite(await setListingStatus(input, a), listingId, "a listing status change"),
		);
	}

	/**
	 * Apply one action to up to 100 listings. Always `ok` once the request is accepted: the answer is
	 * one {@link BatchOutcome} per listing, because each passes or fails on its own.
	 */
	static batch(input: BatchInput, actor: ReadActor): Promise<Result<BatchOutcome[]>> {
		return guarded(
			"batch",
			actor,
			async (a) =>
				afterWrite(
					await batchListings(input, a),
					(outcomes) => outcomes.filter((o) => o.ok).map((o) => o.id),
					"a batch change",
				),
		);
	}

	/**
	 * Hard-delete a listing no buyer has engaged with, and its product or service (Decision #221). One
	 * with history answers 409: it can only be archived ({@link setStatus}). Nothing is re-embedded —
	 * the subject is gone with its search row.
	 */
	static remove(id: string, actor: ReadActor): Promise<Result<{ id: string }>> {
		return guarded(
			"delete",
			actor,
			async (a) => afterWrite(await deleteListing(id, a), () => [], "a delete"),
		);
	}

	/**
	 * Answer a takedown with a counter-notice (MARKETPLACE SC8, Decision #496): the listing, addressed
	 * by its slug, is found under the seller's own JWT; the door asks `catalogue.fn_manages_listing`
	 * and records it once on the claim; the claimant is mailed a copy.
	 */
	static counterNotice(
		id: string,
		counter: CounterNotice,
		actor: ReadActor,
	): Promise<Result<CounterNoticeFiled>> {
		return guarded("counter-notice", actor, async (a) => {
			const listing = await ownedListing(getUserClient(a.accessToken), id, a);
			if (!listing) return fail(404, { message: "No such listing." });
			return CopyrightBackendService.fileCounterNotice(a, listing.id, counter);
		});
	}

	/** Copy a listing as a new draft — every term, and its showcase by file id. */
	static duplicate(id: string, actor: ReadActor): Promise<Result<{ listing: ListingDetail }>> {
		return guarded(
			"duplicate",
			actor,
			async (a) => afterWrite(await duplicateListing(id, a), listingId, "a duplicate"),
		);
	}

	/**
	 * What the listing's Promote control shows (Decisions #454, #770): how it can be promoted and what
	 * that costs, why it cannot when it cannot, its open flight and its last one, and the seller's flight
	 * on another listing.
	 */
	static promotion(id: string, actor: ReadActor): Promise<Result<{ promotion: ListingPromotion }>> {
		return guarded("promotion", actor, (a) => readListingPromotion(id, a));
	}

	/**
	 * Start a promotion: the plan's or an earned one, clicks bought at the posted price, or one that pays
	 * when it sells. 402 with neither a plan, an earned one nor the money; 409 with the reason when one is
	 * already running, waiting, resting or not offered.
	 */
	static promote(
		input: PromoteListingInput,
		actor: ReadActor,
	): Promise<Result<{ promotion: ListingPromotion }>> {
		return guarded("promote", actor, async (a) => afterPromotion(await promoteListing(input, a)));
	}

	/** Stop the listing's open flight now; what it delivered stays on the ledger. */
	static stopPromotion(
		id: string,
		actor: ReadActor,
	): Promise<Result<{ promotion: ListingPromotion }>> {
		return guarded(
			"promotion-stop",
			actor,
			async (a) => afterPromotion(await stopListingPromotion(id, a)),
		);
	}

	/**
	 * The owner's buyer simulation: the SAME composed {@link EntityView} `/view/[id]` renders, built by
	 * the same assembler from the listing as its seller sees it now — draft and paused included. A
	 * listing that is not the caller's is a 404, worded exactly as a missing one, so the answer never
	 * reveals that it exists.
	 */
	static previewView(id: string, actor: ReadActor): Promise<Result<EntityView>> {
		return guarded("preview", actor, async (a) => {
			const resolved = await resolveListing(id, { as: "owner", actor: a });
			if (resolved === undefined) throw new Error(`the listing source could not read ${id}`);
			if (resolved === null) return fail(404, { message: "No such listing." });
			return ok(await buildLiveViewPage(resolved.catalog, resolved.item));
		});
	}
}
