import type {
	ActionReason,
	ClientDetail,
	ClientEngagementRow,
	ClientIdentity,
	ClientPipeline,
	ClientReschedule,
	EngagementKind,
	InquiryConversion,
} from "@projective/types/catalogue";
import { CONVERSION_WINDOW_DAYS } from "@projective/types/catalogue";
import type {
	ListingWaitlist,
	ListingWaitlistEntry,
	WaitlistStatus,
} from "@projective/types/projects";
import { fixtureScopedListings } from "./analytics-fixtures.ts";
import { buildPipeline, inquiryConversion, summarise, toEngagements } from "./client-pipeline.ts";
import { type ClientScope, filterByScope, type ScopedListing } from "./listing-scope.ts";

/**
 * clients-fixtures — the Clients reads with `CATALOGUE_BACKEND_LIVE=false`.
 *
 * Synthetic `catalogue.get_client_pipeline` rows over the fixture catalogue, one deterministic set per
 * state of the `clientPipeline` dev axis, mapped through the SAME `client-pipeline` functions as the
 * live rows — so lanes and severity order are exercised, never hand-written.
 */

// #region Simulation
/**
 * The states the Dev Context Switcher's `clientPipeline` axis selects. Declared here rather than
 * imported from `apps/web/utils/dev-seam.ts` (root CLAUDE.md §2). `auto` reads as `busy`.
 */
export type ClientPipelineSim = "auto" | "empty" | "action_required" | "busy";

/** Whether a raw `?sim=` value is one of them. */
export function isClientPipelineSim(raw: string): raw is ClientPipelineSim {
	return raw === "auto" || raw === "empty" || raw === "action_required" || raw === "busy";
}
// #endregion

// #region Cast
const BUYERS: readonly ClientIdentity[] = [
	{ handle: "@ada_lin", name: "Ada Lin", avatar: "" },
	{ handle: "@kofi_mensah", name: "Kofi Mensah", avatar: "" },
	{ handle: "@noor_haddad", name: "Noor Haddad", avatar: "" },
	{ handle: "@jun_park", name: "Jun Park", avatar: "" },
	{ handle: "@elena_ruiz", name: "Elena Ruiz", avatar: "" },
	{ handle: "@tomas_berg", name: "Tomas Berg", avatar: "" },
	{ handle: "@priya_shah", name: "Priya Shah", avatar: "" },
	{ handle: "@sam_okoro", name: "Sam Okoro", avatar: "" },
];

/** The fixture buyers by handle. */
export const FIXTURE_BUYERS: ReadonlyMap<string, ClientIdentity> = new Map(
	BUYERS.map((b) => [b.handle, b]),
);

interface Seed {
	buyer: number;
	kind: EngagementKind;
	status: string;
	/** Index into the fixture listings: 0 pipeline, 3 session, 4 group session, 5 product. */
	listing: number;
	hoursAgo: number;
	reasons?: ActionReason[];
	amountMinor?: number;
	eventInHours?: number;
}

const ACTION_REQUIRED: readonly Seed[] = [
	{
		buyer: 0,
		kind: "session_booking",
		status: "active",
		listing: 4,
		hoursAgo: 30,
		reasons: ["dispute_open"],
		amountMinor: 24_000,
		eventInHours: 50,
	},
	{
		buyer: 1,
		kind: "pipeline_project",
		status: "active",
		listing: 0,
		hoursAgo: 2,
		reasons: ["revision_requested", "submission_pending"],
		amountMinor: 450_000,
	},
	{
		buyer: 2,
		kind: "discovery_call",
		status: "confirmed",
		listing: 3,
		hoursAgo: 5,
		reasons: ["reschedule_open"],
		eventInHours: 26,
	},
	{
		buyer: 3,
		kind: "inquiry",
		status: "primary",
		listing: 0,
		hoursAgo: 1,
		reasons: ["inquiry_unanswered"],
	},
];

const BUSY: readonly Seed[] = [
	...ACTION_REQUIRED,
	{ buyer: 0, kind: "order", status: "confirmed", listing: 5, hoursAgo: 400, amountMinor: 4_900 },
	{
		buyer: 4,
		kind: "quote",
		status: "sent",
		listing: 0,
		hoursAgo: 12,
		reasons: ["inquiry_unanswered"],
		amountMinor: 300_000,
	},
	{ buyer: 4, kind: "inquiry", status: "primary", listing: 0, hoursAgo: 14 },
	{
		buyer: 5,
		kind: "session_booking",
		status: "active",
		listing: 3,
		hoursAgo: 20,
		amountMinor: 9_000,
		eventInHours: 72,
	},
	{ buyer: 5, kind: "order", status: "confirmed", listing: 3, hoursAgo: 21, amountMinor: 9_000 },
	{ buyer: 6, kind: "quote", status: "answered", listing: 0, hoursAgo: 60, amountMinor: 200_000 },
	{ buyer: 7, kind: "order", status: "refunded", listing: 5, hoursAgo: 900, amountMinor: 4_900 },
	{ buyer: 7, kind: "discovery_call", status: "completed", listing: 3, hoursAgo: 1_100 },
];

const SEEDS: Readonly<Record<Exclude<ClientPipelineSim, "auto">, readonly Seed[]>> = {
	empty: [],
	action_required: ACTION_REQUIRED,
	busy: BUSY,
};

const HOUR = 3_600_000;

function uuidOf(n: number, prefix: string): string {
	return `00000000-0000-4000-8000-${prefix}${String(n).padStart(12 - prefix.length, "0")}`;
}

function rowOf(
	seed: Seed,
	index: number,
	listings: readonly ScopedListing[],
	now: number,
): ClientEngagementRow | null {
	const listing = listings[seed.listing];
	if (!listing) return null;
	const buyer = BUYERS[seed.buyer];
	const at = new Date(now - seed.hoursAgo * HOUR).toISOString();
	const eventId = seed.eventInHours === undefined ? null : uuidOf(index, "e");
	const engagementId = uuidOf(index, "c");
	// An inquiry opens the pair's conversation by its `dm-` address: a thread's uuid does not route
	// (Decision #88), and the fixture corpus has no `cht-` refs.
	const href = seed.kind !== "inquiry" && eventId
		? `/calendar?event=${eventId}`
		: seed.kind === "pipeline_project"
		? "/projects/prj-fixture01"
		: `/messages/dm-${buyer.handle.slice(1)}`;
	return {
		engagement_kind: seed.kind,
		engagement_id: engagementId,
		listing_id: listing.id,
		buyer_user_id: uuidOf(seed.buyer, "b"),
		buyer_kind: "user",
		buyer_handle: buyer.handle.slice(1),
		buyer_contact_handle: null,
		status: seed.status,
		opened_at: new Date(now - (seed.hoursAgo + 48) * HOUR).toISOString(),
		last_activity_at: at,
		amount_minor: seed.amountMinor ?? null,
		currency: seed.amountMinor === undefined ? null : listing.currency,
		next_event_at: seed.eventInHours === undefined
			? null
			: new Date(now + seed.eventInHours * HOUR).toISOString(),
		action_reasons: seed.reasons ?? [],
		href,
	};
}
// #endregion

// #region Reads
function fixtureEngagements(scope: ClientScope, sim: ClientPipelineSim, now: number) {
	const all = fixtureScopedListings();
	const inScope = scope.listing
		? all.filter((l) => l.slug === scope.listing)
		: filterByScope(all, scope.filter ?? "all");
	if (scope.listing && inScope.length === 0) return null;
	const ids = new Set(inScope.map((l) => l.id));
	const rows = SEEDS[sim === "auto" ? "busy" : sim]
		.map((seed, i) => rowOf(seed, i + 1, all, now))
		.filter((r): r is ClientEngagementRow => r !== null && ids.has(r.listing_id));
	const listings = new Map(inScope.map((l) => [l.id, { slug: l.slug, title: l.title }]));
	return toEngagements(rows, listings, FIXTURE_BUYERS);
}

/** The fixture board, or `null` when a listing scope names no fixture listing. */
export function fixturePipeline(
	scope: ClientScope,
	sim: ClientPipelineSim,
	display: string,
	now: number,
): ClientPipeline | null {
	const engagements = fixtureEngagements(scope, sim, now);
	return engagements ? buildPipeline(engagements, display, null, false) : null;
}

/** The fixture inquiry conversion over the whole fixture catalogue (Decision #680). */
export function fixtureConversion(sim: ClientPipelineSim, now: number): InquiryConversion {
	const engagements = fixtureEngagements({ filter: "all" }, sim, now) ?? [];
	const since = new Date(now - CONVERSION_WINDOW_DAYS * 24 * HOUR).toISOString();
	return inquiryConversion(engagements, since, true);
}

/** One fixture buyer, or `null` when they have nothing in scope. */
export function fixtureClient(
	handle: string,
	scope: ClientScope,
	sim: ClientPipelineSim,
	display: string,
	now: number,
): ClientDetail | null {
	const mine = (fixtureEngagements(scope, sim, now) ?? []).filter((e) =>
		e.client.handle === handle
	);
	if (mine.length === 0) return null;
	const reschedules: ClientReschedule[] = mine
		.filter((e) => e.actionReasons.includes("reschedule_open") && e.nextEventAt)
		.map((e) => {
			const start = Date.parse(e.nextEventAt as string);
			const eventId = e.href.slice("/calendar?event=".length);
			const reschedule: ClientReschedule["reschedule"] = {
				mode: "counterparty",
				status: "awaiting_counterparty",
				openedBy: { name: e.client.name, avatar: null, handle: e.client.handle },
				openedAt: now - 5 * HOUR,
				proposals: [{
					id: `${eventId}-p1`,
					start: start + 24 * HOUR,
					end: start + 25 * HOUR,
					proposedBy: { name: e.client.name, avatar: null, handle: e.client.handle },
					proposedByRole: "attendee",
					proposedAt: now - 5 * HOUR,
					approved: false,
					note: "Could we push this by a day?",
					votes: [],
				}],
				resolvesAt: null,
				resolvedProposalId: null,
				round: 1,
			};
			return {
				eventId,
				title: e.listingTitle,
				start,
				href: e.href,
				reschedule,
				event: {
					id: eventId,
					title: e.listingTitle,
					kind: "session",
					start,
					end: start + HOUR,
					href: e.href,
					viewerIsHost: true,
					roster: [
						{
							id: `${eventId}-host`,
							name: "You",
							avatar: null,
							handle: null,
							role: "host",
							response: "accepted",
							respondedAt: now - 48 * HOUR,
							isViewer: true,
							note: null,
						},
						{
							id: `${eventId}-buyer`,
							name: e.client.name,
							avatar: null,
							handle: e.client.handle,
							role: "participant",
							response: "accepted",
							respondedAt: now - 48 * HOUR,
							isViewer: false,
							note: null,
						},
					],
					reschedule,
				},
			};
		});
	return {
		...summarise(mine, display, null),
		// The fixture corpus has no thread rows, so the drawer opens the pair's `dm-<handle>`.
		threadRef: null,
		reschedules,
	};
}
// #endregion

// #region Waitlist
interface WaitlistSeed {
	buyer: number;
	status: WaitlistStatus;
	/** When they joined the queue. */
	hoursAgo: number;
	/** When an invite went out, for the invited and the expired. */
	invitedHoursAgo?: number;
	/** When the place converted or expired. */
	resolvedHoursAgo?: number;
}

const WAITLIST_SEEDS: readonly WaitlistSeed[] = [
	{ buyer: 2, status: "invited", hoursAgo: 70, invitedHoursAgo: 6 },
	{ buyer: 3, status: "waiting", hoursAgo: 50 },
	{ buyer: 6, status: "waiting", hoursAgo: 26 },
	{ buyer: 7, status: "waiting", hoursAgo: 3 },
	{ buyer: 4, status: "converted", hoursAgo: 120, invitedHoursAgo: 60, resolvedHoursAgo: 40 },
	{ buyer: 5, status: "expired", hoursAgo: 160, invitedHoursAgo: 110, resolvedHoursAgo: 62 },
];

/**
 * A fixture group-session listing's waitlist (Decision #455), shaped like
 * `projects.get_listing_waitlist`: one place in each state, the queue in order. The `clientPipeline`
 * axis's `empty` empties it with the board.
 */
export function fixtureWaitlist(
	sim: ClientPipelineSim,
	now: number,
	holdHours: number,
): ListingWaitlist {
	const seeds = sim === "empty" ? [] : WAITLIST_SEEDS;
	const at = (hours: number | undefined) =>
		hours === undefined ? null : new Date(now - hours * HOUR).toISOString();
	let position = 0;
	const entries: ListingWaitlistEntry[] = seeds.map((seed) => {
		const buyer = BUYERS[seed.buyer];
		const invitedAt = at(seed.invitedHoursAgo);
		return {
			userId: uuidOf(seed.buyer, "b"),
			handle: buyer.handle,
			name: buyer.name,
			avatar: buyer.avatar,
			status: seed.status,
			position: seed.status === "waiting" ? ++position : null,
			queuedAt: at(seed.hoursAgo) as string,
			invitedAt,
			inviteExpiresAt: invitedAt
				? new Date(Date.parse(invitedAt) + holdHours * HOUR).toISOString()
				: null,
			resolvedAt: at(seed.resolvedHoursAgo),
		};
	});
	const count = (status: WaitlistStatus) => entries.filter((e) => e.status === status).length;
	return {
		counts: {
			waiting: count("waiting"),
			invited: count("invited"),
			expired: count("expired"),
			converted: count("converted"),
		},
		entries,
	};
}
// #endregion
