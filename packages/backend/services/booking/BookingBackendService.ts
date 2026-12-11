import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import {
	getAnonClient,
	getUserClient,
	isProjectsBackendLive,
	useMocks,
} from "../../core/supabase.ts";
import { fixtureRoadAllowed } from "../../core/fixture-road.ts";
import type {
	AskQuestionInput,
	BookingOutcome,
	ContactAction,
	ContactActionInput,
	ContactActionResult,
	ContactOffer,
	DiscoveryCallRequest,
	PipelineDraft,
	QuoteRequestInput,
	ScopedLineMeta,
	ServiceBookingFormat,
	ServiceBookingOffer,
	ServiceBriefInput,
	SessionBookingInput,
} from "@projective/types/services";
import { intakeRefusal, normaliseIntakeAnswers, resolveCta } from "@projective/types/services";
import { checkIntakeFiles } from "../files/intake-answers.ts";
import {
	type CalendarEvent,
	type CallActionInput,
	type ConferencingProvider,
	dateInZone,
	type PublicCallOffer,
	type SlotGrid,
	type SlotPreview,
	type SlotPreviewInput,
	type SlotQuery,
} from "@projective/types/scheduling";
import { callMinutesOf } from "../scheduling/slot-preview.ts";
import type { AddBasketItem, PurchasableItemKind } from "@projective/types/finance";
import { conversationPath, type CreateConversation } from "@projective/types/messaging";
import type { EntityView, ExploreItem } from "@projective/types/explore";
import { resolveListing } from "../explore/listing-source.ts";
import type { Catalog } from "../explore/live-catalog.ts";
import { canReadLive } from "../read-actor.ts";
import { readServiceDraft } from "../projects/live-instantiate.ts";
import {
	type PreviewListingGrid,
	ScheduleBackendService,
	type SlotGridRequest,
} from "../scheduling/ScheduleBackendService.ts";
import { type ScheduleOwner, scheduleIdOf } from "../scheduling/live-slots.ts";
import { readPublicCallOffer } from "../scheduling/live-call-offer.ts";
import { readCallEvent } from "../scheduling/live-calendar.ts";
import { findDraft } from "../projects/draft-store.ts";
import { BasketBackendService } from "../finance/BasketBackendService.ts";
import type { BasketQuery } from "../finance/basket-query.ts";
import { MessagingBackendService } from "../messaging/MessagingBackendService.ts";
import {
	screenSurface,
	type SurfaceScreenPorts,
	surfacePorts,
	writeMaskScope,
} from "../messaging/surface-screen.ts";
import { countRefusal } from "../messaging/send-screen.ts";
import type { ReadActor } from "../read-actor.ts";
import { SessionBackendService } from "../sessions/SessionBackendService.ts";
import { QuoteBackendService } from "../quotes/QuoteBackendService.ts";
import {
	type CohortOffer,
	type JoinWaitlistInput,
	type ReserveSeatInput,
	type SeatCount,
	seatCount,
	type SeatHold,
	type ViewerWaitlistPlace,
	type WaitlistPlace,
} from "@projective/types/projects";

/**
 * BookingBackendService — the FAT service behind every conversion CTA on a listing page.
 *
 * It is a COMPOSITION service, not a fifth domain. Each booking flow ends somewhere that already
 * exists — a basket line (`finance`), a draft project (`projects`), a discovery call (`scheduling`),
 * a conversation (`comms`), a quote request (`marketplace`) — and this service's job is to decide
 * which, validate the buyer's choices against the listing, and hand off.
 *
 * # Why one service rather than four
 *
 * Because the surface is one decision region. The lane and the ≤767px buy bar render one offer, and a
 * buyer moves between formats by browsing. Splitting the resolution across four services is how a
 * product ends up with four checkouts that price, tax and refund slightly differently.
 *
 * # The rules it owns, and the ones it delegates
 *
 * It owns: which format a listing is, what its CTA says, whether a brief is complete enough to buy
 * against, and what happens after. It delegates every rule that belongs elsewhere — {@link resolveCta}
 * for the control's shape, {@link ScheduleBackendService.resolveSlot} for whether a time can still be
 * taken (the reader that drew the grid), `scheduling.request_discovery_call` for the call itself (the
 * database derives the host, the fee and the status, and its gate judges the slot), and
 * {@link BasketBackendService.addItem} for the line and its money.
 *
 * **It computes no money.** A payload names what is being bought; the basket resolves the price from
 * the listing, and the checkout re-verifies the total against a client-supplied figure.
 *
 * Everything it reads is live: the listing from the discovery catalogue, the seller's call offer and
 * schedule from `scheduling.*`. Writes run as the signed-in buyer, so RLS and the definer RPCs are the
 * real gates.
 */

// #region Actor
/** Who is asking. Chrome-level identity plus the session token every live write is made with. */
export interface BookingActor {
	userId: string | null;
	handle: string | null;
	/** `personal` or `{entity}:{id}` — whose basket a line lands in. */
	owner?: string | null;
	/** The workspace a pipeline instantiates into. */
	workspaceId?: string | null;
	/** The viewer's display currency, threaded to the basket read. */
	display?: string | null;
	/** The raw session token — what RLS evaluates a write with. Absent for a guest. */
	accessToken?: string | null;
}

/** The anonymous actor. Every method defaults to it, so forgetting to pass one grants less, not more. */
export const ANONYMOUS_ACTOR: BookingActor = { userId: null, handle: null };

/** The read-layer identity for the services this one hands off to. */
function readerOf(actor: BookingActor): ReadActor {
	return {
		userId: actor.userId ?? "",
		contextId: actor.userId ?? "",
		contextType: "personal",
		accessToken: actor.accessToken ?? undefined,
	};
}
// #endregion

// #region Listing owner
/** Who a listing belongs to — the schedule it books into, the person who answers for it. */
interface ListingOwner {
	/** The schedule a booking or a call lands on: the team's when team-owned, else the seller's. */
	schedule: ScheduleOwner;
	/** The accountable account — the person a question is addressed to. */
	accountUserId: string;
	/** The blueprint behind a service listing; `null` for a product. */
	blueprintId: string | null;
	/** The `catalogue.listings` row behind the item, which an inquiry names as its subject. */
	listingId: string | null;
}

/**
 * The owner of a listing, from the catalogue the listing was resolved into (`resolveListing`) — the
 * same rows its page composes from, so the owner a question reaches is the owner the page named.
 */
function listingOwner(catalog: Catalog, itemId: string): ListingOwner | null {
	const listingId = catalog.listingIdById.get(itemId) ?? null;
	const blueprint = catalog.blueprintBySlug.get(itemId);
	if (blueprint) {
		return {
			schedule: blueprint.owner_team_id
				? { type: "team", id: blueprint.owner_team_id }
				: { type: "user", id: blueprint.freelancer_profile_id },
			accountUserId: blueprint.freelancer_profile_id,
			blueprintId: blueprint.id,
			listingId,
		};
	}
	const product = catalog.productBySlug.get(itemId);
	if (product) {
		return {
			schedule: product.owner_team_id
				? { type: "team", id: product.owner_team_id }
				: { type: "user", id: product.owner_user_id },
			accountUserId: product.owner_user_id,
			blueprintId: null,
			listingId,
		};
	}
	return null;
}

/**
 * The owner a `@handle` names, through `org.get_profile_owner` — which answers only for a profile the
 * caller may see, so a private profile resolves to nobody. `undefined` when the database could not
 * answer.
 */
async function profileOwner(handle: string): Promise<ScheduleOwner | null | undefined> {
	try {
		const { data, error } = await getAnonClient().schema("org").rpc("get_profile_owner", {
			p_handle: handle,
		});
		if (error) return undefined;
		const owner = data as { owner_type: ScheduleOwner["type"]; owner_id: string } | null;
		return owner ? { type: owner.owner_type, id: owner.owner_id } : null;
	} catch {
		return undefined;
	}
}

/**
 * The public call offer of an owner; `undefined` when the database could not answer, as under
 * `USE_MOCKS`, where no client is handed out.
 */
function callOfferOf(owner: ScheduleOwner): Promise<PublicCallOffer | null | undefined> {
	if (useMocks()) return Promise.resolve(undefined);
	return readPublicCallOffer(getAnonClient(), owner);
}

function unavailable<T>(): ServiceResult<T> {
	return fail(503, { message: "This provider's booking details could not be read. Please try again." });
}

/** A listing resolved for a booking flow: the item, its composed page, and who it belongs to. */
interface BookableListing {
	item: ExploreItem;
	view: EntityView;
	owner: ListingOwner;
}

/**
 * Resolve the listing a flow acts on — LIVE when `EXPLORE_BACKEND_LIVE` is on (the seller's listing as
 * published right now), the catalogue snapshot otherwise (`resolveListing`). A failure the caller
 * returns as-is: `503` when the database could not answer, `404` when there is no such listing.
 */
async function listingOf<T>(
	subjectId: string,
	asOwner?: ReadActor,
): Promise<BookableListing | ServiceResult<T>> {
	// The owner's read (the buyer simulation) sees the listing as its seller does — a draft or a
	// paused listing included — and answers a stranger's id exactly as a missing one.
	const resolved = asOwner
		? await resolveListing(subjectId, { as: "owner", actor: asOwner })
		: await resolveListing(subjectId);
	if (resolved === undefined) return unavailable<T>();
	const owner = resolved ? listingOwner(resolved.catalog, resolved.item.id) : null;
	if (!resolved || !owner) {
		return fail<T>(404, { message: `No listing found for id "${subjectId}".` });
	}
	return { item: resolved.item, view: resolved.view, owner };
}

/** Narrow {@link listingOf}'s answer. */
function isListing<T>(value: BookableListing | ServiceResult<T>): value is BookableListing {
	return "item" in value;
}

/**
 * The buyer's draft of a pipeline listing — what flips "Add to Projects" into "Open project →".
 *
 * Live (`PROJECTS_BACKEND_LIVE` and a session token): `marketplace.get_service_draft`, the same
 * predicate the instantiate door dedupes on, so the control and the write agree. A failed read shows
 * no draft rather than failing the page: "Add to Projects" stays safe to press, because the door
 * returns the existing draft instead of minting a second. Stub otherwise: the draft store, in
 * development only; production answers no draft (LD4). Exported for the registry's production test.
 */
export async function draftOf(
	item: ExploreItem,
	owner: ListingOwner,
	actor: BookingActor,
): Promise<PipelineDraft | null> {
	if (!actor.userId) return null;
	const reader = readerOf(actor);
	if (isProjectsBackendLive()) {
		if (!canReadLive(reader) || !owner.blueprintId) return null;
		try {
			return await readServiceDraft(reader, owner.blueprintId, item.id);
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error);
			console.warn(`[BookingBackendService.offer] draft read failed: ${reason}`);
			return null;
		}
	}
	// Production never reads the stub draft store back (LD4): no draft rather than a fixture one.
	if (!fixtureRoadAllowed()) return null;
	return findDraft(item.id, actor.userId, actor.workspaceId ?? null);
}
// #endregion

// #region Format resolution
/**
 * The listing's booking format.
 *
 * Keyed on the RESOLVED item and its composed service extension, never on `?type=` in the URL: a
 * query string is caller-controlled, so a body that trusted it could be made to render a Buy control
 * for a listing that is not for sale.
 *
 * A `session` model with `sessionCount > 1` is a BLOCK — the purchase SSOT has always had `set_session`
 * beside `service_session` — and it is expressed as a quantity of the fifth delivery model rather
 * than a sixth.
 */
export function formatOf(view: EntityView): ServiceBookingFormat {
	const { item } = view;
	if (item.type === "products") return "product";
	if (item.type !== "services") return "product";

	const model = view.service?.model ??
		({
			"Pipeline": "pipeline",
			"One-Off": "one-off",
			"Direct Deliverable": "direct",
			"Session": "session",
			"Group Session": "group-session",
		} as const)[item.serviceType];

	switch (model) {
		case "pipeline":
			return "pipeline";
		case "one-off":
			return "one_off";
		case "direct":
			return "single_task";
		case "group-session":
			return "cohort";
		case "session":
			return (view.service?.sessionCount ?? 1) > 1 ? "set_session" : "session";
		default:
			return "one_off";
	}
}

/**
 * The `finance.purchasable_item_kind` a format is bought as — the seven booking formats map onto
 * seven of the ten purchase kinds.
 */
export function purchaseKindOf(format: ServiceBookingFormat): PurchasableItemKind | null {
	switch (format) {
		case "product":
			return "digital_product";
		case "pipeline":
			return "service_ticket";
		case "one_off":
			return "one_off_service";
		case "single_task":
			return "single_service_task";
		case "session":
			return "service_session";
		case "set_session":
			return "set_session";
		case "cohort":
			return "course_group_session";
	}
}

/** Whether a format is booked from a schedule. */
function isScheduled(format: ServiceBookingFormat): boolean {
	return format === "session" || format === "set_session" || format === "cohort";
}
// #endregion

// #region Slot-grid inputs
/**
 * The listing's own booking parameters, in the shape the grid wants — the slot length, block size
 * and seat cap the listing page printed. A picker that derived its own would offer 60-minute slots
 * for a service whose page says 90.
 *
 * A session with no stated length is booked at an hour, and the page says so beside it; nothing here
 * invents a second number. A cohort's seats are the cohort's REAL remaining seats (`cohort`), and a
 * group session with no enrolling cohort offers none.
 */
function gridInputFor(
	view: EntityView,
	format: ServiceBookingFormat,
	cohort: CohortOffer | null = null,
): SlotGridRequest {
	const svc = view.service;
	return {
		sessionCount: format === "set_session" ? (svc?.sessionCount ?? 1) : 1,
		durationMinutes: bookingMinutesFor(svc, format),
		seatsPerSession: format === "cohort" ? (cohort?.seats.remaining ?? 0) : null,
	};
}

/**
 * The length a booking's slots are cut at: its longest sitting. A listing sold by the hour may give
 * its sittings lengths of their own (SC10), so cutting at the longest means any time offered fits
 * every sitting the buyer may put there; `fn_book_session_slot` then books each at its own length.
 */
function bookingMinutesFor(
	svc: EntityView["service"] | undefined,
	format: ServiceBookingFormat,
): number {
	const base = svc?.sessionMinutes ?? 60;
	const count = format === "set_session" ? (svc?.sessionCount ?? 1) : 1;
	return Math.max(
		...Array.from({ length: Math.max(1, count) }, (_, i) => svc?.sessionPlan?.[i]?.minutes ?? base),
	);
}

/**
 * The length of a call of the given flavour, from the provider's own settings — the one rule the slot
 * preview cuts a call by too (`callMinutesOf`, Decision #702).
 */
function callDurationFor(offer: PublicCallOffer, callType: "courtesy" | "paid"): number {
	return callMinutesOf(offer, callType);
}
// #endregion

// #region Contact offer
/**
 * What this seller offers by way of pre-purchase contact.
 *
 * **An action the seller does not offer is ABSENT, never disabled.** A seller who takes no calls has
 * no "Book a discovery call" row; a product has no "Request a custom quote" row, because a quote is a
 * proposal against a SERVICE blueprint and there is nothing for a product quote to be recorded
 * against. A group session has none either: it is booked by the seat at the seller's price, and its
 * cohort is the same for everyone in it (Decision #521). The one thing that IS rendered-and-refused
 * is the sign-in bounce, because that is a state the viewer can change.
 */
function contactOfferFor(
	item: ExploreItem,
	signedIn: boolean,
	signInHref: string | null,
	callOffer: PublicCallOffer | null,
	format: ServiceBookingFormat,
): ContactOffer {
	const handle = item.owner.handle.replace(/^@/, "");
	const actions: ContactAction[] = [];
	if (callOffer) {
		actions.push({
			kind: "discovery_call",
			label: callOffer.courtesyEnabled ? "Book a discovery call" : "Book a paid consultation",
			description: callOffer.courtesyEnabled
				? "A free introductory call to see whether this is a fit."
				: "A paid consultation with this provider.",
			href: null,
		});
	}
	actions.push({
		kind: "ask_question",
		label: "Ask a question",
		description: "Start a conversation. This does not commission anything.",
		href: null,
	});
	if (item.type === "services" && format !== "cohort") {
		actions.push({
			kind: "custom_quote",
			label: "Request a custom quote",
			description: "Describe a different scope and let the provider price it.",
			href: null,
		});
	}

	return {
		handle,
		sellerName: item.owner.name,
		sellerAvatar: item.owner.avatar ?? null,
		subjectId: item.id,
		subjectTitle: item.title,
		actions,
		callOffer: callOffer ?? undefined,
		requiresSignIn: !signedIn,
		signInHref: signedIn ? null : signInHref,
	};
}
// #endregion

// #region Capacity
/**
 * The cohort a group-session listing seats into, with its REAL occupancy — paid seats plus unexpired
 * holds (`projects.get_cohort_offer`, Decision #171). `null` for every other format, for a listing
 * with no enrolling cohort, and when the database could not answer (no seat figure beats an invented
 * one). Its `seats.sentence` is the accessible fact the decorative meter stands beside.
 */
async function cohortFor(
	view: EntityView,
	format: ServiceBookingFormat,
	owner: ListingOwner,
): Promise<CohortOffer | null> {
	if (format !== "cohort" || !owner.blueprintId) return null;
	const cohort = await SessionBackendService.cohortOffer(owner.blueprintId, {
		listingId: view.item.id,
		maxSeats: view.service?.seatsPerSession ?? 0,
	});
	return cohort ?? null;
}

/**
 * The seat position as one viewer stands toward it (Decision #455). The public count nets out the
 * seats the waitlist has first call on, so a queued buyer's own figure is their place's `seatsOpen`:
 * an invited buyer's held seat is open to them, and the head of the queue may take a freed seat before
 * the invite job reaches it. Everyone else reads the public count.
 */
function viewerCapacity(
	seats: SeatCount | null,
	place: ViewerWaitlistPlace | null,
): SeatCount | null {
	if (!seats || place?.seatsOpen == null) return seats;
	const open = Math.min(place.seatsOpen, seats.total);
	return seatCount(seats.total, seats.total - open);
}
// #endregion

// #region Listing slots
/** The bookable grid of a resolved listing, drawn from its owner's working hours. */
async function listingSlots(
	listing: BookableListing,
	query: SlotQuery,
): Promise<ServiceResult<{ grid: SlotGrid }>> {
	const { view, owner } = listing;
	const format = formatOf(view);
	if (!isScheduled(format)) {
		return fail(422, {
			message: "This listing is not booked from a schedule.",
			errors: { subjectId: "not_bookable" },
		});
	}
	return ScheduleBackendService.slots(
		query,
		gridInputFor(view, format, await cohortFor(view, format, owner)),
		{ owner: owner.schedule, kind: "working_hours", blueprintId: owner.blueprintId },
	);
}
// #endregion

// #region Offer composition
/**
 * Who an offer is composed for. `buyer` is the real viewer (`actor`, possibly a guest); `simulated`
 * is the owner's buyer simulation (`/catalogue/[id]/simulate`, Decision #217 (j)): a signed-in buyer
 * with no draft of the listing, so every CTA resolves as it would for a first-time buyer.
 */
type OfferAudience = { kind: "buyer"; actor: BookingActor } | { kind: "simulated" };

/** Compose the offer for a resolved listing — the one body both offer entry points share. */
async function composeOffer(
	listing: BookableListing,
	audience: OfferAudience,
	handle: string | null,
): Promise<ServiceBookingOffer> {
	const { item, view, owner } = listing;
	const format = formatOf(view);
	const cohort = await cohortFor(view, format, owner);
	const waitlist = format === "cohort" && audience.kind === "buyer" && owner.blueprintId
		? await SessionBackendService.waitlistPlace(owner.blueprintId, readerOf(audience.actor))
		: null;
	const capacity = viewerCapacity(cohort?.seats ?? null, waitlist);
	const signedIn = audience.kind === "simulated" || audience.actor.userId !== null;
	const seat = format === "cohort" && audience.kind === "buyer" && cohort
		? await SessionBackendService.mySeats(cohort.cohortId, readerOf(audience.actor))
		: null;

	// A failed read of the call offer leaves the call row out rather than failing the whole page:
	// the listing is still buyable, and "takes no calls" is the safer thing to show than a row whose
	// every press would error.
	const callOffer = (await callOfferOf(owner.schedule)) ?? null;
	const bookingsOpen = isScheduled(format) ? await publishesSchedule(owner.schedule) : true;

	// The draft that flips "Add to Projects" into "Open Project →". A simulated buyer holds none.
	const draft = format === "pipeline" && audience.kind === "buyer"
		? await draftOf(item, owner, audience.actor)
		: null;

	const signInHref = signInHrefFor(item, handle);
	return {
		subjectId: item.id,
		subjectTitle: item.title,
		format,
		cta: resolveCta({
			format,
			sessionCount: format === "set_session" ? (view.service?.sessionCount ?? 1) : 1,
			seatsRemaining: capacity?.remaining ?? null,
			cohortOpen: format !== "cohort" || cohort !== null,
			waitlist,
			draftHref: draft?.boardHref ?? null,
			bookingsOpen,
		}),
		contact: contactOfferFor(item, signedIn, signInHref, callOffer, format),
		capacity,
		cohort,
		waitlist,
		seat,
		draft,
		sessionCount: format === "set_session" ? (view.service?.sessionCount ?? 1) : 1,
		durationMinutes: view.service?.bookable ? bookingMinutesFor(view.service, format) : null,
		/*
		 * Escrow is deliberately narrow. `PRODUCT_SPEC.md` locks escrow-at-checkout to SESSIONS: a
		 * pipeline ticket escrows when the freelancer claims it, and a digital product has no
		 * documented escrow at all.
		 */
		escrows: isScheduled(format),
		requiresSignIn: !signedIn,
		signInHref: signedIn ? null : signInHref,
	};
}
// #endregion

export class BookingBackendService {
	/**
	 * The complete offer for one listing and one viewer — the object BOTH transactional regions render.
	 *
	 * Resolved server-side and SSR'd, because every fact it branches on is a fact the server owns
	 * (whether this seller takes calls, whether they publish bookable hours, whether this buyer already
	 * has a draft) and because the CTA is the reason the page exists.
	 */
	static async offer(
		subjectId: string,
		actor: BookingActor = ANONYMOUS_ACTOR,
		opts: { handle?: string | null } = {},
	): Promise<ServiceResult<{ offer: ServiceBookingOffer }>> {
		const listing = await listingOf<{ offer: ServiceBookingOffer }>(subjectId);
		if (!isListing(listing)) return listing;
		return ok({
			offer: await composeOffer(listing, { kind: "buyer", actor }, opts.handle ?? null),
		});
	}

	/**
	 * The offer the listing's OWNER previews in the buyer simulation (Decision #217 (j)): the real
	 * offer, resolved from the listing as its seller sees it now (draft and paused included), for a
	 * signed-in buyer who holds no draft of it — so the owner sees a first-time buyer's CTA rather than
	 * the "already in your projects" state or the sign-in bounce their own session would earn. A
	 * listing that is not the caller's is a 404, worded exactly as a missing one.
	 */
	static async simulatedOffer(
		subjectId: string,
		owner: ReadActor,
	): Promise<ServiceResult<{ offer: ServiceBookingOffer }>> {
		if (!canReadLive(owner)) return fail(401, { message: "Sign in to preview your listing." });
		const listing = await listingOf<{ offer: ServiceBookingOffer }>(subjectId, owner);
		if (!isListing(listing)) return listing;
		return ok({ offer: await composeOffer(listing, { kind: "simulated" }, null) });
	}

	/**
	 * A provider's public call offer, for the seller's PROFILE — the Hire popover's "Book
	 * consultation" row. `null` when the provider takes no calls, which the profile renders as absence.
	 * The same read the listing's Contact menu uses, so a profile cannot advertise a free call beside a
	 * listing whose menu offers only a paid one.
	 */
	static async callOffer(handle: string): Promise<ServiceResult<{ callOffer: PublicCallOffer | null }>> {
		const bare = handle.replace(/^@+/, "");
		if (!bare) return fail(404, { message: "That provider could not be resolved." });
		const owner = await profileOwner(bare);
		if (owner === undefined) return unavailable();
		if (!owner) return fail(404, { message: "That provider could not be resolved." });
		const offer = await callOfferOf(owner);
		if (offer === undefined) return unavailable();
		return ok({ callOffer: offer });
	}

	/**
	 * The bookable slot grid for a listing's Book modal, or for a discovery-call handshake.
	 *
	 * The grid parameters come from the LISTING (or from the provider's own call settings), never from
	 * the caller: a picker that took its duration from a query param would offer whatever length the
	 * URL asked for. Paid work books into the provider's working hours; a call books into their call
	 * windows — "I am working" and "interrupt me" are different claims.
	 */
	static async slots(query: SlotQuery): Promise<ServiceResult<{ grid: SlotGrid }>> {
		if (query.purpose === "discovery_call") {
			const owner = await profileOwner(query.subjectId.replace(/^@+/, ""));
			if (owner === undefined) return unavailable();
			if (!owner) return fail(404, { message: `No profile found for "${query.subjectId}".` });
			const offer = await callOfferOf(owner);
			if (offer === undefined) return unavailable();
			if (!offer) {
				return fail(422, {
					message: "This provider is not taking calls.",
					errors: { subjectId: "calls_not_offered" },
				});
			}
			return ScheduleBackendService.slots(query, {
				sessionCount: 1,
				durationMinutes: callDurationFor(offer, query.callType ?? "courtesy"),
				seatsPerSession: null,
			}, { owner, kind: "working_hours" });
		}

		const listing = await listingOf<{ grid: SlotGrid }>(query.subjectId);
		if (!isListing(listing)) return listing;
		return listingSlots(listing, query);
	}

	/**
	 * The slot grid the OWNER's buyer simulation draws (Decision #217 (j)): the same grid a buyer gets,
	 * from the listing as its seller sees it now, so a draft session listing's Book modal shows the
	 * times it would offer once published. A read — nothing is held. A discovery call's grid is the
	 * provider's public one already, so it is read exactly as a buyer reads it.
	 */
	static async simulatedSlots(
		query: SlotQuery,
		owner: ReadActor,
	): Promise<ServiceResult<{ grid: SlotGrid }>> {
		if (!canReadLive(owner)) return fail(401, { message: "Sign in to preview your listing." });
		if (query.purpose === "discovery_call") return BookingBackendService.slots(query);
		const listing = await listingOf<{ grid: SlotGrid }>(query.subjectId, owner);
		if (!isListing(listing)) return listing;
		return listingSlots(listing, query);
	}

	/**
	 * "Preview bookable slots" on the Availability studio (Decision #702): the scheduling service's
	 * dry run over the owner's unsaved template, handed the one thing it cannot read for itself — a
	 * following service's booking parameters, read from the listing exactly as the Book modal and the
	 * buyer simulation read them ({@link ownerListingGrid}).
	 */
	static previewSlots(
		input: SlotPreviewInput,
		owner: ReadActor,
	): Promise<ServiceResult<SlotPreview>> {
		return ScheduleBackendService.previewSlots(input, owner, {
			listingGrid: (listingId) => BookingBackendService.ownerListingGrid(listingId, owner),
		});
	}

	/**
	 * The booking parameters of one of the OWNER's session listings — its purpose and the grid input
	 * its Book modal draws with (slot length, block size, a cohort's real seats) — resolved as its
	 * seller sees it now. `null` for a listing that is not theirs or not booked from a schedule;
	 * `undefined` when it could not be read.
	 */
	static async ownerListingGrid(
		listingId: string,
		owner: ReadActor,
	): Promise<PreviewListingGrid | null | undefined> {
		if (!canReadLive(owner)) return null;
		const listing = await listingOf<never>(listingId, owner);
		if (!isListing(listing)) return listing.status === 404 ? null : undefined;
		const format = formatOf(listing.view);
		if (format !== "session" && format !== "set_session" && format !== "cohort") return null;
		return {
			purpose: format,
			input: gridInputFor(
				listing.view,
				format,
				await cohortFor(listing.view, format, listing.owner),
			),
		};
	}

	/**
	 * Reserve the chosen slot(s) and stage the booking for checkout.
	 *
	 * Every slot is re-resolved through the reader that drew the grid before anything is written: a
	 * caller who supplies their own instants can otherwise address a time outside the provider's hours,
	 * inside their blackout, or one somebody else already holds.
	 *
	 * **A set-session block requires exactly ONE slot here.** The remaining `n - 1` are scheduled after
	 * payment — the buyer is committing to a block, not to six specific Tuesdays four months out.
	 */
	static async bookSession(
		input: SessionBookingInput,
		actor: BookingActor = ANONYMOUS_ACTOR,
	): Promise<ServiceResult<{ outcome: BookingOutcome }>> {
		if (!actor.userId) return fail(401, { message: "Sign in to book a session." });

		const listing = await listingOf<{ outcome: BookingOutcome }>(input.subjectId);
		if (!isListing(listing)) return listing;
		const { item, view, owner } = listing;
		const format = formatOf(view);
		if (!isScheduled(format)) {
			return fail(422, {
				message: "This listing is not booked from a schedule.",
				errors: { subjectId: "not_bookable" },
			});
		}

		// A cohort has its own sittings, so a seat is reserved on it rather than picked from the grid.
		if (format === "cohort") {
			const reserved = await BookingBackendService.reserveSeat(
				{
					subjectId: input.subjectId,
					cohortId: input.cohortId,
					seats: input.seats ?? 1,
					note: input.note,
					answers: input.answers,
				},
				actor,
			);
			if (!reserved.ok || !reserved.data) {
				return fail(reserved.status, { message: reserved.message, errors: reserved.errors, details: reserved.details });
			}
			const { hold, basketItemId, firstStartsAt } = reserved.data;
			return ok({
				outcome: {
					subjectId: item.id,
					format,
					basketItemId,
					route: "/checkout",
					summary: `Seat${hold.seats > 1 ? "s" : ""} reserved. Complete checkout to confirm.`,
					scheduled: { booked: 0, total: 1, firstStartsAt: firstStartsAt ? Date.parse(firstStartsAt) : null },
				},
			}, { status: 201 });
		}

		const gridInput = gridInputFor(view, format);
		const query: SlotQuery = {
			subjectId: input.subjectId,
			purpose: format === "set_session" ? "set_session" : "session",
			timezone: input.timezone,
			days: 60,
		};

		// The buyer's answers, held to the listing's own intake by the SAME rule the modal ran.
		let answers = normaliseIntakeAnswers(view.service?.intake ?? [], input.answers);
		const intakeBlock = intakeRefusal(view.service?.intake ?? [], answers);
		if (intakeBlock) {
			return fail(422, {
				message: intakeBlock.message,
				errors: { [`answers.${intakeBlock.fieldId}`]: intakeBlock.code },
			});
		}
		// A file answer must be the buyer's own finished upload (SC13, #639 (1)); its name becomes the file's.
		const filed = await checkIntakeFiles(
			actor.accessToken,
			actor.userId,
			view.service?.intake ?? [],
			answers,
		);
		if (!filed.ok) {
			return fail(422, {
				message: filed.refusal.message,
				errors: { [`answers.${filed.refusal.fieldId}`]: filed.refusal.code },
			});
		}
		answers = filed.answers;

		const wanted = [...new Set(input.slotIds)];
		const total = format === "set_session" ? (view.service?.sessionCount ?? 1) : 1;
		const countRefusal = slotCountRefusal(format, total, wanted.length);
		if (countRefusal) return fail(422, countRefusal);

		const target = {
			owner: owner.schedule,
			kind: "working_hours" as const,
			blueprintId: owner.blueprintId,
		};
		const resolved = [];
		for (const slotId of wanted) {
			const check = await ScheduleBackendService.resolveSlot(query, gridInput, target, slotId);
			if (!check.ok || !check.data) {
				return fail(check.status, { message: check.message, errors: check.errors });
			}
			resolved.push(check.data.slot);
		}
		resolved.sort((a, b) => a.startsAt - b.startsAt);
		const overlap = slotOverlapRefusal(resolved);
		if (overlap) return fail(422, overlap);

		const first = resolved[0];

		const itemType = purchaseKindOf(format);
		if (!itemType) return fail(422, { message: "This listing cannot be booked." });

		const add: AddBasketItem = {
			basketId: null,
			itemType,
			itemId: item.id,
			quantity: 1,
			// The chosen time rides the LINE, so `/checkout` prices, confirms and later invoices the same
			// instant the buyer picked.
			scheduledAt: new Date(first.startsAt).toISOString(),
			timezone: input.timezone ?? null,
			seats: 1,
			metadata: {
				serviceId: item.id,
				sourceType: item.type,
				bookingFormat: format,
				slotIds: resolved.map((s) => s.id),
				sessionsBooked: resolved.length,
				sessionsTotal: total,
				laterStarts: resolved.slice(1).map((s) => new Date(s.startsAt).toISOString()),
				note: input.note ?? null,
				answers,
			},
		};

		const write = await BasketBackendService.addItem(add, basketQueryFor(actor, item.id), readerOf(actor));
		if (!write.ok || !write.data) {
			return fail(write.status, { message: write.message, errors: write.errors });
		}

		const line = write.data.basket.items.find((l) => l.itemId === item.id) ?? null;
		return ok({
			outcome: {
				subjectId: item.id,
				format,
				basketItemId: line?.id ?? null,
				route: "/checkout",
				summary: sessionOutcomeSummary(resolved.length, total),
				scheduled: { booked: resolved.length, total, firstStartsAt: first.startsAt },
			},
		}, { status: 201 });
	}

	/**
	 * Reserve seats on a group-session listing's current cohort and put the seat line in the buyer's
	 * basket (Decision #171): `projects.reserve_seat` places the TTL hold under a row lock, and the line
	 * carries it (`metadata.holdId`) so the Buy Now panel or `/checkout` pays exactly that reservation —
	 * `finance.place_wallet_order` turns it into a membership and the seat's escrow. Reserving again
	 * renews the hold and replaces the line's seats.
	 *
	 * The buyer's answers to the listing's intake are held to it before any seat is held, and ride the
	 * line as `metadata.answers` — the key a 1-on-1 line uses — onto the order line (Decision #453).
	 */
	static async reserveSeat(
		input: ReserveSeatInput,
		actor: BookingActor = ANONYMOUS_ACTOR,
	): Promise<ServiceResult<{ hold: SeatHold; basketItemId: string | null; firstStartsAt: string | null }>> {
		if (!actor.userId) return fail(401, { message: "Sign in to reserve a seat." });
		const listing = await listingOf<
			{ hold: SeatHold; basketItemId: string | null; firstStartsAt: string | null }
		>(input.subjectId);
		if (!isListing(listing)) return listing;
		const { item, view, owner } = listing;
		if (!owner.blueprintId) {
			return fail(404, { message: `No listing found for id "${input.subjectId}".` });
		}
		if (formatOf(view) !== "cohort") {
			return fail(422, { message: "Only a group session has seats to reserve.", errors: { subjectId: "not_seated" } });
		}

		const intake = view.service?.intake ?? [];
		let answers = normaliseIntakeAnswers(intake, input.answers);
		const intakeBlock = intakeRefusal(intake, answers);
		if (intakeBlock) {
			return fail(422, {
				message: intakeBlock.message,
				errors: { [`answers.${intakeBlock.fieldId}`]: intakeBlock.code },
			});
		}
		// A file answer must be the buyer's own finished upload (SC13, #639 (1)); its name becomes the file's.
		const filed = await checkIntakeFiles(actor.accessToken, actor.userId, intake, answers);
		if (!filed.ok) {
			return fail(422, {
				message: filed.refusal.message,
				errors: { [`answers.${filed.refusal.fieldId}`]: filed.refusal.code },
			});
		}
		answers = filed.answers;

		const reserved = await SessionBackendService.reserveSeat(
			owner.blueprintId,
			input.seats,
			readerOf(actor),
			input.cohortId,
		);
		if (!reserved.ok || !reserved.data) {
			return fail(reserved.status, { message: reserved.message, details: reserved.details });
		}
		const { hold, firstStartsAt } = reserved.data;

		const write = await BasketBackendService.addItem({
			basketId: null,
			itemType: "course_group_session",
			itemId: item.id,
			quantity: 1,
			// The cohort's first sitting rides the line, so the checkout confirms (and later invoices) it.
			scheduledAt: firstStartsAt,
			timezone: null,
			seats: hold.seats,
			metadata: {
				serviceId: item.id,
				sourceType: item.type,
				bookingFormat: "cohort",
				holdId: hold.holdId,
				note: input.note ?? null,
				answers,
			},
		}, basketQueryFor(actor, item.id), readerOf(actor));
		if (!write.ok || !write.data) {
			return fail(write.status, { message: write.message, errors: write.errors });
		}
		const line = write.data.basket.items.find((l) => l.itemId === item.id && l.metadata.holdId === hold.holdId) ??
			null;
		return ok({ hold, basketItemId: line?.id ?? null, firstStartsAt }, { status: 201 });
	}

	/**
	 * Queue the buyer on a group-session listing's waitlist (Decision #424) — the answer the lane gives
	 * when no cohort is enrolling or the open one is full, in place of a disabled control.
	 */
	static async joinWaitlist(
		input: JoinWaitlistInput,
		actor: BookingActor = ANONYMOUS_ACTOR,
	): Promise<ServiceResult<WaitlistPlace>> {
		if (!actor.userId) return fail(401, { message: "Sign in to join the waitlist." });
		const listing = await listingOf<WaitlistPlace>(input.subjectId);
		if (!isListing(listing)) return listing;
		const { view, owner } = listing;
		if (!owner.blueprintId) {
			return fail(404, { message: `No listing found for id "${input.subjectId}".` });
		}
		if (formatOf(view) !== "cohort") {
			return fail(422, {
				message: "Only a group session has a waitlist.",
				errors: { subjectId: "not_seated" },
			});
		}
		return await SessionBackendService.joinWaitlist(owner.blueprintId, readerOf(actor));
	}

	/**
	 * Stage a scoped engagement — a One-Off or a Single Task — for checkout.
	 *
	 * The brief IS the specification the engagement is delivered against, which is why it is required
	 * and why it travels on the basket line. `fundingScope` defaults to `first_stage` — the smaller
	 * commitment.
	 */
	static async configure(
		input: ServiceBriefInput,
		actor: BookingActor = ANONYMOUS_ACTOR,
	): Promise<ServiceResult<{ outcome: BookingOutcome }>> {
		if (!actor.userId) return fail(401, { message: "Sign in to continue." });

		const listing = await listingOf<{ outcome: BookingOutcome }>(input.subjectId);
		if (!isListing(listing)) return listing;
		const { item, view } = listing;
		const format = formatOf(view);
		if (format !== "one_off" && format !== "single_task") {
			return fail(422, {
				message: "This listing is not configured before purchase.",
				errors: { subjectId: "not_scoped" },
			});
		}

		let answers = normaliseIntakeAnswers(view.service?.intake ?? [], input.answers);
		const intakeBlock = intakeRefusal(view.service?.intake ?? [], answers);
		if (intakeBlock) {
			return fail(422, {
				message: intakeBlock.message,
				errors: { [`answers.${intakeBlock.fieldId}`]: intakeBlock.code },
			});
		}
		// A file answer must be the buyer's own finished upload (SC13, #639 (1)); its name becomes the file's.
		const filed = await checkIntakeFiles(
			actor.accessToken,
			actor.userId,
			view.service?.intake ?? [],
			answers,
		);
		if (!filed.ok) {
			return fail(422, {
				message: filed.refusal.message,
				errors: { [`answers.${filed.refusal.fieldId}`]: filed.refusal.code },
			});
		}
		answers = filed.answers;

		// An explicit selection is validated against the listing's own stage ids rather than trusted: a
		// caller can otherwise name a stage from a different service and have it funded here.
		const stages = view.service?.stages ?? [];
		const known = new Set(stages.map((s) => s.id));
		const requested = input.stageIds.filter((id) => known.has(id));
		if (input.stageIds.length > 0 && requested.length !== input.stageIds.length) {
			return fail(422, {
				message: "One of the selected stages is not part of this service.",
				errors: { stageIds: "unknown_stage" },
			});
		}
		const funded = requested.length > 0
			? requested
			: input.fundingScope === "whole_project"
			? stages.map((s) => s.id)
			: stages.slice(0, 1).map((s) => s.id);

		const itemType = purchaseKindOf(format);
		if (!itemType) return fail(422, { message: "This listing cannot be bought." });

		// UTC, as the database's `current_date` judges it at checkout.
		if (input.targetDate && input.targetDate < dateInZone(Date.now(), "UTC")) {
			return fail(422, {
				message: "Pick a target date that hasn't passed.",
				errors: { targetDate: "past" },
			});
		}

		// The line's scope (Decision #457): no price — checkout prices it from the listing, with the
		// deadline bonus the buyer added beside a target date (Decision #468 (B), FBP DB13b).
		const meta: ScopedLineMeta = {
			serviceId: item.id,
			sourceType: item.type,
			bookingFormat: format,
			fundingScope: format === "one_off" ? input.fundingScope : "first_stage",
			stageIds: funded,
			requirements: input.requirements,
			answers,
			attachments: input.attachments.map((a) => ({
				name: a.name,
				sizeBytes: a.sizeBytes,
				assetId: a.assetId,
			})),
			targetDate: input.targetDate,
			deadlineBonus: input.targetDate !== null && input.deadlineBonus,
		};
		const add: AddBasketItem = {
			basketId: null,
			itemType,
			itemId: item.id,
			// A listing's stage ids are not `projects.project_stages` rows; the engagement's stages are
			// created at payment.
			stageId: null,
			quantity: 1,
			metadata: meta,
		};

		const query = basketQueryFor(actor, item.id);

		// Re-configuring REPLACES, it does not stack: a buyer who reopens this modal is re-specifying ONE
		// engagement. `removeItem` is soft, so the replaced configuration stays in the ledger. A line an
		// accepted quote put there is a different offer, never replaced by the listing's own scope.
		const current = await BasketBackendService.get(query, readerOf(actor));
		if (current.ok && current.data) {
			const prior = current.data.basket.items.find((l) =>
				l.itemId === item.id && l.itemType === itemType && !l.savedForLater &&
				typeof l.metadata.quoteOfferId !== "string"
			);
			if (prior) {
				await BasketBackendService.removeItem({ basketItemId: prior.id }, query, readerOf(actor));
			}
		}

		const write = await BasketBackendService.addItem(add, query, readerOf(actor));
		if (!write.ok || !write.data) {
			return fail(write.status, { message: write.message, errors: write.errors });
		}
		// The line just staged: the newest live one of this listing and kind — never a line the buyer
		// saved for later, nor a quote's.
		const line = write.data.basket.items
			.filter((l) =>
				l.itemId === item.id && l.itemType === itemType && !l.savedForLater &&
				typeof l.metadata.quoteOfferId !== "string"
			)
			.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;

		return ok({
			outcome: {
				subjectId: item.id,
				format,
				basketItemId: line?.id ?? null,
				route: "/checkout",
				summary: format === "single_task"
					? "Brief attached. Review and check out to start."
					: funded.length > 1
					? `All ${funded.length} stages staged. Review and check out to start.`
					: "Stage 1 staged. Review and check out to start.",
				scheduled: null,
			},
		}, { status: 201 });
	}

	/**
	 * Perform a Contact Me action.
	 *
	 * All three branches are top-of-funnel: none creates a project, a stage, a ticket or an escrow, and
	 * none enters the delivery state machine (`PRODUCT_SPEC.md` §Discovery & Courtesy Calls).
	 */
	static async contact(
		input: ContactActionInput,
		actor: BookingActor = ANONYMOUS_ACTOR,
	): Promise<ServiceResult<{ result: ContactActionResult }>> {
		if (!actor.userId || !actor.accessToken) {
			return fail(401, { message: "Sign in to contact this provider." });
		}
		switch (input.kind) {
			case "discovery_call":
				return await bookDiscoveryCall(input, actor);
			case "ask_question":
				return await askQuestion(input, actor);
			case "custom_quote":
				return await requestQuote(input, actor);
		}
	}

	/**
	 * Make one move on a discovery call through its door, as the caller (Decision #343, ruling C3). The
	 * door is the authority and this only maps its refusal to a sentence. Answers with the call as the
	 * calendar now draws it, or `null` once it has left the calendar. A decline's or a cancellation's
	 * reason is screened first, asked about the call's other party.
	 */
	static async callAction(
		input: CallActionInput,
		actor: BookingActor = ANONYMOUS_ACTOR,
	): Promise<ServiceResult<{ event: CalendarEvent | null }>> {
		if (!actor.userId || !actor.accessToken) {
			return fail(401, { message: "Sign in to answer this call." });
		}
		if (useMocks()) {
			return fail(503, { message: "Discovery calls aren't available in this environment." });
		}
		const reader = { ...readerOf(actor), accessToken: actor.accessToken };
		if (input.action === "decline" || input.action === "cancel") {
			// Tier 1 (T&S P2c; PRD-D21): a contact or payment detail in the reason the other party reads
			// is refused before anything is written; Tier 2 masks whatever reaches the call another way.
			const leaked = await screenSurface(
				[{ field: "reason", text: input.reason }],
				callReasonPorts(reader, input.callId),
			);
			if (leaked) return fail(leaked.status, leaked);
		}
		const { error } = await callDoor(input, actor.accessToken);
		if (error) {
			const code = refusalCode(error.message);
			if (code) return moveRefused(code);
			console.error("[booking] call move failed", error.message);
			return fail(503, { message: "That couldn't be done just now. Try again in a moment." });
		}
		try {
			return ok({ event: await readCallEvent(reader, input.callId, Date.now()) });
		} catch (failure) {
			// The move landed. A failed re-read must not tell the person it did not.
			console.error("[booking] call re-read failed", failure instanceof Error ? failure.message : failure);
			return ok({ event: null });
		}
	}
}

// #region Call moves
/** The sentence a door's own refusal reads as. A gate refusal reuses {@link CALL_REFUSAL}'s. */
const CALL_MOVE_REFUSAL: Record<string, string> = {
	not_signed_in: "Sign in to answer this call.",
	call_not_found: "That call is no longer available.",
	not_open: "That call has already moved on. Refresh to see where it stands.",
	not_your_move: "That is for the other person to answer.",
	slot_passed: "That time has already passed.",
	// The lockout is the call's class (12 hours courtesy, the money window paid), so the sentence names none.
	inside_lockout: "That's too close to the call to move it, or the new time is too soon.",
	too_early: "A no-show can be reported shortly after the start, not before.",
	attendance_contradicts: "The room shows they joined, so this can't be reported as a no-show.",
	paid_no_show_is_a_claim:
		"A paid consultation pays out after the call unless your client reports you missing, and the room's record decides that.",
};

/** The door one move goes through, under the caller's own token. */
function callDoor(input: CallActionInput, accessToken: string) {
	const doors = getUserClient(accessToken).schema("scheduling");
	switch (input.action) {
		case "confirm":
			return doors.rpc("confirm_discovery_call", { p_call: input.callId });
		case "decline":
			return doors.rpc("decline_discovery_call", { p_call: input.callId, p_reason: input.reason ?? null });
		case "propose":
			return doors.rpc("propose_call_time", {
				p_call: input.callId,
				p_starts_at: new Date(input.start).toISOString(),
				p_ends_at: new Date(input.end).toISOString(),
			});
		case "cancel":
			return doors.rpc("cancel_discovery_call", { p_call: input.callId, p_reason: input.reason ?? null });
		case "no_show":
			return doors.rpc("mark_call_no_show", { p_call: input.callId, p_party: input.party });
	}
}

/**
 * Tier 1's ports for a reason given on a call: what Tier 2 masks between the caller and the call's
 * other party (`person`), counted as a `discovery_call` refusal. The other party is read from the call
 * row only once the pre-filter has found something, so a clean reason costs no round trip; a row the
 * caller cannot read throws there, and the screen fails open.
 */
function callReasonPorts(
	actor: ReadActor & { accessToken: string },
	callId: string,
): SurfaceScreenPorts {
	return {
		scope: async () => writeMaskScope(actor, "person", await callCounterparty(actor, callId)),
		count: (categories) => countRefusal(actor, "discovery_call", categories),
	};
}

/** The other party to a call the caller is on, under their own token (`View own discovery calls`). */
async function callCounterparty(
	actor: ReadActor & { accessToken: string },
	callId: string,
): Promise<string> {
	const { data, error } = await getUserClient(actor.accessToken).schema("scheduling")
		.from("discovery_calls").select("host_user_id, requester_user_id").eq("id", callId)
		.maybeSingle();
	if (error) {
		throw new Error(`scheduling.discovery_calls read failed: ${error.code ?? error.message}`);
	}
	const call = data as { host_user_id: string; requester_user_id: string } | null;
	if (!call) throw new Error("scheduling.discovery_calls: no such call for the caller");
	return call.host_user_id === actor.userId ? call.requester_user_id : call.host_user_id;
}

function moveRefused<T>(code: string): ServiceResult<T> {
	const status = code === "call_not_found" ? 404 : code === "slot_unavailable" ? 409 : 422;
	return fail(status, {
		message: CALL_MOVE_REFUSAL[code] ?? CALL_REFUSAL[code]?.message ?? "That change could not be made.",
		errors: { reason: code },
	});
}
// #endregion

// #region Contact branches
/**
 * The sentence (and the field) a discovery-call refusal is reported with. The database names the
 * reason (`scheduling.fn_call_request_refusal`, `request_discovery_call`); this maps it onto the modal
 * control it belongs to.
 */
const CALL_REFUSAL: Record<string, { field: string; message: string }> = {
	calls_not_offered: { field: "kind", message: "This provider is not taking calls." },
	courtesy_not_offered: { field: "callType", message: "This provider does not offer free calls." },
	paid_not_offered: { field: "callType", message: "This provider does not offer paid consultations." },
	paid_unavailable: { field: "callType", message: "A paid consultation is booked and paid for at checkout." },
	duration_mismatch: { field: "startsAt", message: "That call length does not match the provider's." },
	duration_exceeds_platform_max: { field: "startsAt", message: "That call is longer than calls may run." },
	inside_minimum_notice: { field: "startsAt", message: "That is too soon — this provider needs more notice." },
	beyond_booking_horizon: {
		field: "startsAt",
		message: "That is further ahead than this provider's calendar is open.",
	},
	outside_call_window: { field: "startsAt", message: "The provider does not take calls at that time." },
	slot_unavailable: { field: "startsAt", message: "Someone booked that time first. Pick another slot." },
	weekly_courtesy_cap_reached: {
		field: "startsAt",
		message: "This provider has no free calls left that week.",
	},
	requester_in_cooldown: {
		field: "callType",
		message: "You have had a free call with this provider recently. Try again later.",
	},
	agenda_required: { field: "agenda", message: "This provider asks what the call is about before confirming." },
	platform_not_offered: { field: "platform", message: "This provider does not take calls on that platform." },
	platform_required: { field: "platform", message: "Choose which platform the call should be on." },
	listing_mismatch: { field: "subjectId", message: "That listing is not this provider's." },
	self_booking: { field: "handle", message: "You cannot book a call with yourself." },
	not_signed_in: { field: "kind", message: "Sign in to book a call." },
};

/** The reason code inside a `Discovery call refused: <reason>` exception, or `null`. */
function refusalCode(message: string): string | null {
	const match = /Discovery call refused: ([a-z_]+)/.exec(message);
	return match ? match[1] : null;
}

/**
 * Book a discovery call.
 *
 * The slot is re-resolved through the reader that drew the grid (so the refusal names the control
 * the buyer used), then requested through `scheduling.request_discovery_call`, which derives the host
 * and the status from the schedule — and whose BEFORE INSERT gate re-judges the slot with the same
 * rules. The caller never writes the row directly: there is no client INSERT policy.
 *
 * A paid call is paid for before it is requested (Decision #343, ruling C1): the resolved slot rides a
 * `discovery_call` basket line to `/checkout`, where `finance.place_wallet_order` prices it at the
 * rule it starts in, holds the fee on the host's Consultations engagement and only then writes the
 * request, through the same gate. `request_discovery_call` itself still refuses a paid call.
 */
async function bookDiscoveryCall(
	input: DiscoveryCallRequest,
	actor: BookingActor,
): Promise<ServiceResult<{ result: ContactActionResult }>> {
	const handle = input.handle.replace(/^@+/, "");
	if (!handle) return fail(422, { message: "That provider could not be resolved." });
	// The owner: the listing's when the call was booked from one, else the profile's.
	let owner: ScheduleOwner;
	let hostName = "The provider";
	let blueprintId: string | null = null;
	if (input.subjectId) {
		const listing = await listingOf<{ result: ContactActionResult }>(input.subjectId);
		if (!isListing(listing)) return listing;
		owner = listing.owner.schedule;
		hostName = listing.item.owner.name;
		blueprintId = listing.owner.blueprintId;
	} else {
		const resolved = await profileOwner(handle);
		if (resolved === undefined) return unavailable();
		if (!resolved) return fail(404, { message: "That provider could not be resolved." });
		owner = resolved;
	}

	const call = await callOfferOf(owner);
	if (call === undefined) return unavailable();
	if (!call) return refused("calls_not_offered");
	if (input.callType === "courtesy" && !call.courtesyEnabled) return refused("courtesy_not_offered");
	if (input.callType === "paid" && !call.paidEnabled) return refused("paid_not_offered");
	if (call.agendaRequired && !input.agenda?.trim()) return refused("agenda_required");
	// Tier 1 (T&S P2c; PRD-D21): a contact or payment detail in the agenda the host reads is refused
	// before the call is requested or staged for checkout; Tier 2 masks whatever reaches the call
	// another way. A person's own schedule is hosted by that person. A team's or business's answers to
	// its owner, whom only the request door resolves, so its agenda is left to Tier 2.
	if (owner.type === "user") {
		const leaked = await screenSurface(
			[{ field: "agenda", text: input.agenda }],
			surfacePorts(
				{ ...readerOf(actor), accessToken: actor.accessToken! },
				"discovery_call",
				"person",
				owner.id,
			),
		);
		if (leaked) return fail(leaked.status, leaked);
	}

	// A provider with platforms takes only one of THEIRS. A buyer who did not choose (the listing's
	// modal asks only for a time) gets the host's own first choice — their stated order is a
	// preference, not a random pick. With none, the host arranges the room, and a named platform is a
	// claim about a connection that does not exist.
	let platform: ConferencingProvider | null = null;
	if (call.platforms.length > 0) {
		if (input.platform && !call.platforms.includes(input.platform)) return refused("platform_not_offered");
		platform = input.platform ?? call.platforms[0];
	} else if (input.platform) {
		return fail(422, {
			message: "This provider arranges the call room themselves.",
			errors: { platform: "platform_not_offered" },
		});
	}

	const query: SlotQuery = {
		subjectId: handle,
		purpose: "discovery_call",
		timezone: input.timezone,
		days: 60,
		callType: input.callType,
	};
	const gridInput: SlotGridRequest = {
		sessionCount: 1,
		durationMinutes: callDurationFor(call, input.callType),
		seatsPerSession: null,
	};
	const target = { owner, kind: "working_hours" as const };

	let startsAt: number;
	let endsAt: number;
	if (input.startsAt !== undefined) {
		const check = await ScheduleBackendService.resolveCustomStart(query, gridInput, target, input.startsAt);
		if (!check.ok || !check.data) return fail(check.status, { message: check.message, errors: check.errors });
		startsAt = check.data.slot.startsAt;
		endsAt = check.data.slot.endsAt;
	} else {
		const check = await ScheduleBackendService.resolveSlot(query, gridInput, target, input.slotId ?? "");
		if (!check.ok || !check.data) return fail(check.status, { message: check.message, errors: check.errors });
		startsAt = check.data.slot.startsAt;
		endsAt = check.data.slot.endsAt;
	}

	const scheduleId = await scheduleIdOf(owner);
	if (scheduleId === undefined) return unavailable();
	if (!scheduleId) return refused("calls_not_offered");

	if (input.callType === "paid") {
		return await stagePaidCall(actor, {
			scheduleId,
			handle,
			hostName,
			startsAt,
			endsAt,
			timezone: input.timezone ?? null,
			agenda: input.agenda?.trim() || null,
			platform,
			blueprintId,
		});
	}

	const { data, error } = await getUserClient(actor.accessToken!).schema("scheduling")
		.rpc("request_discovery_call", {
			p_schedule: scheduleId,
			p_call_type: input.callType,
			p_starts_at: new Date(startsAt).toISOString(),
			p_ends_at: new Date(endsAt).toISOString(),
			p_agenda: input.agenda ?? null,
			p_requester_timezone: input.timezone ?? null,
			p_provider_slug: platform,
			p_service_blueprint_id: blueprintId,
		});
	if (error) {
		const code = refusalCode(error.message);
		if (code) return refused(code);
		console.error("[booking] request_discovery_call failed", error.message);
		return unavailable();
	}
	const booking = data as { id: string; status: "proposed" | "confirmed" };

	return ok({
		result: {
			kind: "discovery_call",
			referenceId: booking.id,
			// `proposed` is not `confirmed`, and a surface that said "your call is booked" for a request
			// the host has not answered would be wrong in a way the buyer discovers when nobody joins.
			confirmation: booking.status === "confirmed"
				? "Your call is booked."
				: `Requested. ${hostName} has been told and will confirm the time.`,
			navigateTo: null,
		},
	}, { status: 201 });
}

/** A paid call's resolved slot, as its basket line carries it to checkout. */
interface PaidCallLine {
	scheduleId: string;
	handle: string;
	hostName: string;
	startsAt: number;
	endsAt: number;
	timezone: string | null;
	agenda: string | null;
	platform: ConferencingProvider | null;
	blueprintId: string | null;
}

/**
 * Stage a paid call for checkout: ONE `discovery_call` line naming the host's schedule and the slot.
 * The basket prices it through `scheduling.get_paid_call_quote` and refuses a call the host cannot
 * take now; the request itself is written only once it is paid for (`finance.place_wallet_order`).
 * The agenda, platform and listing ride the line, so the request checkout writes is the one asked for.
 */
async function stagePaidCall(
	actor: BookingActor,
	call: PaidCallLine,
): Promise<ServiceResult<{ result: ContactActionResult }>> {
	const scheduledAt = new Date(call.startsAt).toISOString();
	const host = call.hostName === "The provider" ? `@${call.handle}` : call.hostName;
	const write = await BasketBackendService.addItem(
		{
			basketId: null,
			itemType: "discovery_call",
			itemId: call.scheduleId,
			quantity: 1,
			scheduledAt,
			timezone: call.timezone,
			metadata: {
				title: `Paid consultation with ${host}`,
				hostName: host,
				hostHandle: call.handle,
				durationMinutes: Math.round((call.endsAt - call.startsAt) / 60_000),
				agenda: call.agenda,
				providerSlug: call.platform,
				serviceBlueprintId: call.blueprintId,
			},
		},
		{ basketId: null, owner: actor.owner ?? null, display: actor.display ?? null },
		readerOf(actor),
	);
	if (!write.ok || !write.data) {
		return fail(write.status, { message: write.message, errors: write.errors });
	}
	const line =
		write.data.basket.items.find((l) =>
			l.itemType === "discovery_call" && l.scheduledAt === scheduledAt
		) ?? null;
	return ok({
		result: {
			kind: "discovery_call",
			referenceId: line?.id ?? null,
			// Nothing is requested yet: the host hears of it once it is paid for.
			confirmation: `Added to your basket. Pay at checkout to send ${host} the request.`,
			navigateTo: "/checkout",
		},
	}, { status: 201 });
}

function refused<T>(code: string): ServiceResult<T> {
	const refusal = CALL_REFUSAL[code] ?? { field: "kind", message: "That call could not be booked." };
	return fail(code === "slot_unavailable" ? 409 : 422, {
		message: refusal.message,
		errors: { [refusal.field]: code },
	});
}

const LISTING_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The conversation a question opens: to the accountable person, about the listing the buyer pressed
 * Contact on (Decision #217(g)), so the thread lands in that listing's client pipeline as an inquiry.
 * A catalogue that carries no listing row for the item asks without a subject rather than inventing
 * one.
 */
export function inquiryConversation(
	owner: Pick<ListingOwner, "accountUserId" | "listingId">,
	message: string,
): CreateConversation {
	return owner.listingId && LISTING_UUID.test(owner.listingId)
		? { contactIds: [owner.accountUserId], message, subjectListingId: owner.listingId }
		: { contactIds: [owner.accountUserId], message };
}

/**
 * Ask the listing's owner a question — a real conversation with the message posted in the same act,
 * so a thread is never created while the question is lost.
 *
 * Addressed to the ACCOUNTABLE person behind the listing (a team's listing reaches the person who
 * answers for the team), by user id rather than by the listing's `@handle`, which for a team names no
 * person at all.
 */
async function askQuestion(
	input: AskQuestionInput,
	actor: BookingActor,
): Promise<ServiceResult<{ result: ContactActionResult }>> {
	const listing = await listingOf<{ result: ContactActionResult }>(input.subjectId);
	if (!isListing(listing)) return listing;
	const { owner } = listing;
	if (owner.accountUserId === actor.userId) {
		return fail(422, { message: "That is your own listing.", errors: { handle: "self_message" } });
	}

	const created = await MessagingBackendService.createConversation(
		inquiryConversation(owner, input.message),
		readerOf(actor),
	);
	if (!created.ok || !created.data) {
		return fail(created.status, { message: created.message, errors: created.errors });
	}
	if (!created.data.messageAccepted) {
		return fail(502, {
			message: "The conversation was opened, but your message did not send. Try again from Messages.",
		});
	}
	return ok({
		result: {
			kind: "ask_question",
			referenceId: created.data.id,
			confirmation: "Message sent.",
			// The conversation's `cht-` address (its fixture id on the fixture backend), never a uuid.
			navigateTo: conversationPath(created.data.id),
		},
	}, { status: 201 });
}

/**
 * Record a custom-scope proposal against the service blueprint, as the buyer, through
 * `marketplace.request_quote` — which addresses it to the blueprint's seller, requires the listing to
 * be published, allows one open request per listing and tells the seller (Decision #458).
 *
 * The budget is SOFT and is stored as one: a service's price is provider-set, so this is "here is what
 * I have in mind", not a counter-offer, and it is optional. The seller answers with a priced offer.
 */
async function requestQuote(
	input: QuoteRequestInput,
	actor: BookingActor,
): Promise<ServiceResult<{ result: ContactActionResult }>> {
	const listing = await listingOf<{ result: ContactActionResult }>(input.subjectId);
	if (!isListing(listing)) return listing;
	const { item, owner } = listing;
	if (!owner.blueprintId) {
		return fail(422, {
			message: "Custom quotes are for services.",
			errors: { subjectId: "not_quotable" },
		});
	}
	if (item.type === "services" && item.serviceType === "Group Session") {
		return fail(422, {
			message: "Group sessions are booked by the seat, so they take no custom quotes.",
			errors: { subjectId: "group_session" },
		});
	}
	if (owner.accountUserId === actor.userId) {
		return fail(422, { message: "That is your own listing.", errors: { handle: "self_quote" } });
	}
	if (input.budgetMinor !== undefined && !input.currency) {
		return fail(422, { message: "Add a currency for that budget.", errors: { currency: "currency_required" } });
	}

	const intake = listing.view.service?.intake ?? [];
	let answers = normaliseIntakeAnswers(intake, input.answers ?? {});
	const intakeBlock = intakeRefusal(intake, answers);
	if (intakeBlock) {
		return fail(422, {
			message: intakeBlock.message,
			errors: { [`answers.${intakeBlock.fieldId}`]: intakeBlock.code },
		});
	}
	// A file answer must be the buyer's own finished upload (SC13, #639 (1)); its name becomes the file's.
	const filed = await checkIntakeFiles(actor.accessToken, actor.userId, intake, answers);
	if (!filed.ok) {
		return fail(422, {
			message: filed.refusal.message,
			errors: { [`answers.${filed.refusal.fieldId}`]: filed.refusal.code },
		});
	}
	answers = filed.answers;

	const sent = await QuoteBackendService.request({
		blueprintId: owner.blueprintId,
		sellerUserId: owner.accountUserId,
		scope: input.scope,
		budgetMinor: input.budgetMinor,
		currency: input.currency,
		timeline: input.timeline,
		answers,
	}, actor);
	if (!sent.ok || !sent.data) {
		return fail(sent.status, {
			message: sent.message ?? "The quote request could not be sent. Please try again.",
			errors: sent.errors,
		});
	}

	return ok({
		result: {
			kind: "custom_quote",
			referenceId: sent.data.id,
			confirmation: `Sent to ${item.owner.name}. Their offer will appear beside your chat with them.`,
			// Resolves in place; the offer arrives as a notification that opens the conversation.
			navigateTo: null,
		},
	}, { status: 201 });
}
// #endregion

// #region Helpers
/** Whether the owner publishes a schedule a session can be booked into. */
async function publishesSchedule(owner: ScheduleOwner): Promise<boolean> {
	return (await scheduleIdOf(owner)) ? true : false;
}

/** The basket read scope for an actor, narrowed to the listing being bought. */
function basketQueryFor(actor: BookingActor, serviceId: string): BasketQuery {
	return {
		basketId: null,
		owner: actor.owner ?? null,
		display: actor.display ?? null,
		serviceId,
	};
}

/** A session booking refusal, in the shape `fail` takes. */
export interface SlotRefusal {
	message: string;
	errors: Record<string, string>;
}

/**
 * Whether a session booking may carry this many chosen times: exactly one for a single session, and
 * from one up to the block's size for a set-session block (Decision #411).
 */
export function slotCountRefusal(
	format: ServiceBookingFormat,
	total: number,
	count: number,
): SlotRefusal | null {
	if (format !== "set_session" && count !== 1) {
		return {
			message: "Pick one time for this booking.",
			errors: { slotIds: "expected_single_slot" },
		};
	}
	if (count < 1) {
		return {
			message: "Pick a time for the first session.",
			errors: { slotIds: "expected_first_slot" },
		};
	}
	if (count > total) {
		return {
			message: `This booking holds ${total} sessions. Remove a time to continue.`,
			errors: { slotIds: "too_many_slots" },
		};
	}
	return null;
}

/**
 * Chosen times sorted ascending must not overlap: the earliest is session 1, and each later one
 * starts after the one before it ends. Settlement re-checks the same rule under the calendar lock.
 */
export function slotOverlapRefusal(
	sorted: readonly { startsAt: number; endsAt: number }[],
): SlotRefusal | null {
	const clash = sorted.some((slot, i) => i > 0 && slot.startsAt < sorted[i - 1].endsAt);
	return clash
		? {
			message: "Two of the times you chose overlap. Pick a different time for one of them.",
			errors: { slotIds: "overlapping_slots" },
		}
		: null;
}

/**
 * The sentence a session booking resolves with: how many sittings now have a time, and what happens to
 * the rest. Server-authored so the modal, the status line and any later surface say the same thing.
 */
export function sessionOutcomeSummary(booked: number, total: number): string {
	if (total <= 1) return "Time selected. Complete checkout to confirm.";
	if (booked >= total) return `All ${total} sessions selected. Complete checkout to confirm them.`;
	const later = total - booked;
	const first = booked === 1
		? "First session selected."
		: `${booked} of ${total} sessions selected.`;
	return `${first} Complete checkout to confirm; the other ${later} ${
		later === 1 ? "is" : "are"
	} booked later.`;
}

/** The sign-in bounce that returns to the listing the viewer is on. */
function signInHrefFor(item: ExploreItem, handle: string | null): string {
	const target = handle
		? `/${handle}/view/${item.id}?type=${item.type}`
		: `/view/${item.id}?type=${item.type}`;
	return `/login?redirectTo=${encodeURIComponent(target)}`;
}
// #endregion
