import {
	buyerTotalFor,
	DisputeStatus,
	type DisputeSummary,
	formatMoney,
	type FundingState,
	type FundingStatus,
} from "@projective/types/finance";
import {
	CohortCadenceSchema,
	type CohortOffer,
	type CohortView,
	type CurriculumModule,
	DEFAULT_SESSION_TERMS,
	type SeatCancelTerms,
	seatCount,
	type SessionAnswer,
	type SessionBooking,
	type SessionJoin,
	type SessionSitting,
	type SessionTerms,
	type SessionWorkspace,
	sittingPhase,
} from "@projective/types/projects";
import {
	IntakeAnswerSchema,
	intakeAnswerText,
	type IntakeField,
	IntakeFieldSchema,
} from "@projective/types/services";

/**
 * workspace-model — the pure mapping from the two session reads in
 * `00001155_functions_projects_sessions.sql` (`get_session_workspace`, `get_cohort_offer`) onto the
 * Zod SSOT, and the one place a seat's funding state is decided (Decision #171). No I/O and an
 * injected `now`, so every branch is pinned by `workspace-model.test.ts`.
 */

// #region Raw rows (the SQL jsonb, as written by the functions)
interface RawLesson {
	id: string;
	title: string;
	duration_minutes: number | null;
	done?: boolean | null;
}
interface RawModule {
	id: string;
	title: string;
	summary: string | null;
	starts_at: string | null;
	lessons: RawLesson[] | null;
}
interface RawSitting {
	id: string;
	cohort_id?: string;
	title: string;
	starts_at: string;
	ends_at: string;
	status?: string;
}
interface RawEscrow {
	status: string;
	/** The price it holds; the attendee's service fee is held beside it. */
	amount_minor: number;
	client_fee_minor?: number | null;
	currency: string;
	claim_open: boolean;
}

/** `projects.get_session_workspace`'s answer. */
export interface RawWorkspace {
	project_id: string;
	slug: string;
	session_kind: string;
	role: "host" | "attendee" | "prospect";
	seat_price_minor: number | null;
	currency: string;
	terms: Partial<
		Record<
			| "seat_hold_minutes"
			| "join_lead_minutes"
			| "presence_minutes"
			| "cancel_notice_hours"
			| "late_booking_grace_minutes"
			| "payout_hours"
			| "pending_release_days",
			number
		>
	>;
	cohorts: {
		id: string;
		name: string;
		status: CohortView["status"];
		max_seats: number;
		taken: number;
		joined: boolean;
		next_start: string | null;
		next_end: string | null;
	}[];
	sittings: RawSitting[];
	membership: {
		id: string;
		cohort_id: string;
		status: "active" | "cancelled" | "completed";
		seats: number;
		escrow: RawEscrow | null;
		first_start: string | null;
		/** `projects.fn_cancel_preview`: what cancelling the seat now would do. */
		cancel: { terms: SeatCancelTerms; grace_ends_at: string | null } | null;
	} | null;
	hold: { id: string; seats: number; expires_at: string } | null;
	host_escrows: {
		held_minor: number;
		held_count: number;
		released_minor: number;
		currency: string | null;
	} | null;
	curriculum: RawModule[];
	join: {
		event_id?: string;
		role?: "host" | "attendee";
		state: SessionJoin["state"] | "not_party";
		opens_at?: string;
		closes_at?: string;
		room_slug?: string | null;
	} | null;
	reschedule: {
		sitting_title: string;
		mode: "counterparty" | "vote";
		status: string;
		opened_by_host: boolean;
		votes: number;
		voters: number;
	} | null;
	/** The no-show claims the viewer is party to (Decision #212). Absent on a pre-#212 database. */
	disputes?: RawDisputeSummary[] | null;
	/** The sitting the attendee may report now. */
	claimable_sitting_id?: string | null;
	/** The sitting with no evidence the attendee has been asked about (Decision #383, ruling R6). */
	reviewable_sitting_id?: string | null;
	/** The next sitting with no room on the way, for its host. */
	room_wanted_sitting_id?: string | null;
}

/** One entry of `get_session_workspace.disputes`. */
export interface RawDisputeSummary {
	id: string;
	status: string;
	session_event_id: string | null;
	respond_by: string | null;
	opened_at: string;
	resolved_at: string | null;
	mine: boolean;
}

/** `projects.get_cohort_offer`'s answer. */
export interface RawCohortOffer {
	cohort_id: string;
	name: string;
	max_seats: number;
	taken: number;
	remaining: number;
	first_start: string | null;
	sittings: RawSitting[] | null;
	curriculum: RawModule[] | null;
	/** The terms the cohort was opened on (Decision #498); absent on a cohort opened before them. */
	min_seats?: number | null;
	enrolment_closes_at?: string | null;
	cadence?: string | null;
	/** A rolling listing's chains taking bookings, soonest first (SC11); empty or absent otherwise. */
	chains?: {
		cohort_id: string;
		first_start: string | null;
		remaining: number | null;
		sittings: RawSitting[] | null;
	}[] | null;
}
// #endregion

// #region Helpers
function isoOf(value: string | null | undefined): string | null {
	if (!value) return null;
	const ms = Date.parse(value);
	return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function termsOf(raw: RawWorkspace["terms"] | undefined): SessionTerms {
	const t = raw ?? {};
	return {
		seatHoldMinutes: t.seat_hold_minutes ?? DEFAULT_SESSION_TERMS.seatHoldMinutes,
		joinLeadMinutes: t.join_lead_minutes ?? DEFAULT_SESSION_TERMS.joinLeadMinutes,
		presenceMinutes: t.presence_minutes ?? DEFAULT_SESSION_TERMS.presenceMinutes,
		cancelNoticeHours: t.cancel_notice_hours ?? DEFAULT_SESSION_TERMS.cancelNoticeHours,
		lateBookingGraceMinutes: t.late_booking_grace_minutes ??
			DEFAULT_SESSION_TERMS.lateBookingGraceMinutes,
		payoutHours: t.payout_hours ?? DEFAULT_SESSION_TERMS.payoutHours,
		pendingReleaseDays: t.pending_release_days ?? DEFAULT_SESSION_TERMS.pendingReleaseDays,
	};
}

/** Curriculum modules, with the viewer's progress (`done: null` when they have none to keep). */
export function curriculumOf(raw: readonly RawModule[] | null | undefined): CurriculumModule[] {
	return (raw ?? []).slice(0, 100).map((m) => ({
		id: m.id,
		title: m.title.slice(0, 160),
		summary: (m.summary ?? "").slice(0, 2000),
		startsAt: isoOf(m.starts_at),
		lessons: (m.lessons ?? []).slice(0, 100).map((l) => ({
			id: l.id,
			title: l.title.slice(0, 160),
			durationMinutes: l.duration_minutes ?? null,
			done: typeof l.done === "boolean" ? l.done : null,
		})),
	}));
}

function overlaps(a: { start: number; end: number }, b: { start: number; end: number }): boolean {
	return a.start < b.end && b.start < a.end;
}
// #endregion

// #region Funding
/** What the session line of FundingStatus needs beyond a state. */
interface SeatFundingInput {
	state: FundingState;
	amountMinor: number | null;
	currency: string;
	nextAction: FundingStatus["nextAction"];
}

function fundingOf(f: SeatFundingInput): FundingStatus {
	return {
		state: f.state,
		amountMinor: f.amountMinor,
		currency: f.currency,
		amountLabel: f.amountMinor === null ? null : formatMoney(f.amountMinor, f.currency),
		// A session is joined, never "started", so no seat ever offers Start work.
		canStart: false,
		nextAction: f.nextAction,
		reason: null,
		autoFunded: false,
		invoiceOn: null,
	};
}

/** What a seat's escrow took from the attendee: its price with their service fee. */
function seatHoldMinor(escrow: RawEscrow): number {
	return escrow.amount_minor + (escrow.client_fee_minor ?? 0);
}

/** Where a held seat escrow stands against the sittings it pays for. */
function heldState(sittings: readonly SessionSitting[]): FundingState {
	if (
		sittings.length > 0 && sittings.every((s) => s.phase === "ended" || s.phase === "cancelled")
	) {
		return "in_review"; // every sitting is over: the negative-consent window is running
	}
	return sittings.some((s) => s.phase === "live" || s.phase === "ended") ? "in_progress" : "funded";
}

/**
 * The seat's funding, as the session funding line reads it:
 * a live hold → `needs_funding` ("Seat reserved, pay to confirm"); a held escrow → `funded` before the
 * first sitting ("Confirmed, join link opens 10 min before"), `in_progress` once sittings run, and
 * `in_review` after the last one ("Releases 24h after the session"); then `released` / `refunded`.
 *
 * An attendee's figure is everything they pay: the price with their service fee, which one seat booking
 * carries once however many seats it holds (finance-model.md §5). The host sees the engagement's held
 * prices on the same scale, with no service fee, since none of it is theirs.
 */
export function sessionFunding(
	raw: RawWorkspace,
	sittings: readonly SessionSitting[],
): FundingStatus | null {
	const currency = (raw.currency || "USD").toUpperCase();
	if (raw.role === "host") {
		const h = raw.host_escrows;
		if (!h) return null;
		if (h.held_count > 0) {
			return fundingOf({
				state: heldState(sittings),
				amountMinor: h.held_minor,
				currency,
				nextAction: "none",
			});
		}
		return h.released_minor > 0
			? fundingOf({
				state: "released",
				amountMinor: h.released_minor,
				currency,
				nextAction: "none",
			})
			: null;
	}
	const m = raw.membership;
	if (m?.escrow && m.status !== "cancelled") {
		const amount = seatHoldMinor(m.escrow);
		const cur = (m.escrow.currency || currency).toUpperCase();
		if (m.escrow.status === "released") {
			return fundingOf({
				state: "released",
				amountMinor: amount,
				currency: cur,
				nextAction: "none",
			});
		}
		if (m.escrow.status === "refunded") {
			return fundingOf({
				state: "refunded",
				amountMinor: amount,
				currency: cur,
				nextAction: "none",
			});
		}
		return fundingOf({
			state: heldState(sittings),
			amountMinor: amount,
			currency: cur,
			nextAction: "none",
		});
	}
	if (m?.escrow?.status === "refunded") {
		return fundingOf({
			state: "refunded",
			amountMinor: seatHoldMinor(m.escrow),
			currency,
			nextAction: "none",
		});
	}
	if (raw.hold) {
		const amount = raw.seat_price_minor === null
			? null
			: buyerTotalFor(raw.seat_price_minor * raw.hold.seats, currency);
		return fundingOf({ state: "needs_funding", amountMinor: amount, currency, nextAction: "fund" });
	}
	return null;
}
// #endregion

// #region Workspace
/** Map the workspace read for one viewer at `now`. */
export function toSessionWorkspace(raw: RawWorkspace, now: number): SessionWorkspace {
	const terms = termsOf(raw.terms);

	// Sittings, indexed within their own cohort ("Session 3 of 10").
	const byCohort = new Map<string, RawSitting[]>();
	for (const s of raw.sittings ?? []) {
		const key = s.cohort_id ?? "";
		byCohort.set(key, [...(byCohort.get(key) ?? []), s]);
	}
	const sittings: SessionSitting[] = [];
	for (const list of byCohort.values()) {
		list.forEach((s, i) => {
			const startsAt = isoOf(s.starts_at);
			const endsAt = isoOf(s.ends_at);
			if (!startsAt || !endsAt) return;
			sittings.push({
				id: s.id,
				...(s.cohort_id ? { cohortId: s.cohort_id } : {}),
				title: s.title.slice(0, 200),
				startsAt,
				endsAt,
				phase: sittingPhase(
					{ startsAt, endsAt, cancelled: (s.status ?? "").startsWith("cancelled") },
					now,
				),
				index: i + 1,
				total: list.length,
			});
		});
	}
	sittings.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));

	const next = sittings.find((s) => s.phase === "live") ??
		sittings.find((s) => s.phase === "upcoming") ?? null;

	const spans = raw.cohorts.map((c) => ({
		id: c.id,
		span: c.next_start && c.next_end
			? { start: Date.parse(c.next_start), end: Date.parse(c.next_end) }
			: null,
	}));
	const cohorts: CohortView[] = raw.cohorts.map((c) => {
		const own = spans.find((s) => s.id === c.id)?.span ?? null;
		return {
			id: c.id,
			name: c.name.slice(0, 160),
			status: c.status,
			seats: seatCount(c.max_seats, c.taken),
			joined: c.joined,
			nextStartsAt: isoOf(c.next_start),
			overlapping: !!own && spans.some((s) => s.id !== c.id && !!s.span && overlaps(own, s.span)),
		};
	});

	const j = raw.join;
	const join: SessionJoin | null =
		j && j.state !== "not_party" && j.event_id && j.role && j.opens_at &&
			j.closes_at
			? {
				eventId: j.event_id,
				role: j.role,
				state: j.state,
				opensAt: isoOf(j.opens_at) ?? j.opens_at,
				closesAt: isoOf(j.closes_at) ?? j.closes_at,
				url: j.state === "open" && j.room_slug ? `/meet/${j.room_slug}` : null,
			}
			: null;

	const m = raw.membership;
	const r = raw.reschedule;
	return {
		projectId: raw.project_id,
		slug: raw.slug,
		kind: raw.session_kind === "group" ? "group" : "normal",
		role: raw.role,
		terms,
		cohorts,
		next,
		sittings: sittings.slice(0, 200),
		join,
		curriculum: curriculumOf(raw.curriculum),
		membership: m
			? {
				id: m.id,
				cohortId: m.cohort_id,
				status: m.status,
				seats: m.seats,
				// The database's own answer (`fn_cancel_preview`, the rule the cancel door applies).
				cancel: m.status === "active" && m.cancel
					? { terms: m.cancel.terms, graceEndsAt: isoOf(m.cancel.grace_ends_at) }
					: null,
				claimOpen: !!m.escrow?.claim_open,
			}
			: null,
		funding: sessionFunding(raw, sittings),
		vote: r && r.mode === "vote" && r.status === "voting"
			? {
				prompt: `Reschedule proposal: ${r.sitting_title}`.slice(0, 200),
				accepted: r.votes,
				total: r.voters,
			}
			: null,
		proposal: r && r.mode === "counterparty" && r.status === "awaiting_counterparty"
			? (r.opened_by_host ? "host" : "attendee")
			: null,
		presetEnded: sittings.length > 0 &&
			sittings.every((s) => s.phase === "ended" || s.phase === "cancelled"),
		claimable: raw.role === "attendee" && raw.claimable_sitting_id
			? sittings.find((s) => s.id === raw.claimable_sitting_id) ?? null
			: null,
		reviewable: raw.role === "attendee" && raw.reviewable_sitting_id
			? sittings.find((s) => s.id === raw.reviewable_sitting_id) ?? null
			: null,
		roomWanted: raw.role === "host" && raw.room_wanted_sitting_id
			? sittings.find((s) => s.id === raw.room_wanted_sitting_id) ?? null
			: null,
		disputes: disputesOf(raw.disputes),
		// The live read adds a host's forfeits from finance and the bookings' answers
		// (SessionBackendService.workspace).
		forfeits: [],
		bookings: [],
	};
}

/** The workspace's claim list; an entry with a status this build does not know is dropped. */
function disputesOf(raw: RawDisputeSummary[] | null | undefined): DisputeSummary[] {
	const out: DisputeSummary[] = [];
	for (const d of raw ?? []) {
		const status = DisputeStatus.safeParse(d.status);
		const openedAt = isoOf(d.opened_at);
		if (!status.success || !openedAt) continue;
		out.push({
			id: d.id,
			status: status.data,
			sessionEventId: d.session_event_id ?? null,
			respondBy: isoOf(d.respond_by),
			openedAt,
			resolvedAt: isoOf(d.resolved_at),
			mine: !!d.mine,
		});
	}
	return out.slice(0, 200);
}
// #endregion

// #region The host's read of the answers
/** `projects.get_session_answers`' answer (MK-55, Decision #752), as the definer writes it. */
export interface RawSessionAnswers {
	questions: unknown;
	bookings: RawSessionBooking[] | null;
}

/** One seat-holder's entry in {@link RawSessionAnswers}. */
export interface RawSessionBooking {
	membership_id: string;
	cohort_id: string;
	name: string | null;
	handle: string | null;
	seats: number;
	status: string;
	booked_at: string;
	sponsor_membership_id: string | null;
	withheld: boolean;
	answers: Record<string, unknown> | null;
	/**
	 * The questions this booking was answered against, present only when the listing has changed its
	 * questions since (Decision #780); absent, the booking reads {@link RawSessionAnswers.questions}.
	 */
	questions?: unknown;
}

/**
 * One booking's answers as the host reads them: each question the listing asks, in its order, with the
 * answer in words. The definer has already masked every word a buyer wrote; this turns what is left into
 * sentences, and a file question's files into names and the inspector addresses `fileHrefs` holds for
 * the ones the host may open. An answer whose shape the question no longer takes is passed over.
 */
function sessionAnswersOf(
	fields: readonly IntakeField[],
	answers: Record<string, unknown> | null,
	fileHrefs: ReadonlyMap<string, string>,
): SessionAnswer[] {
	if (!answers) return [];
	const out: SessionAnswer[] = [];
	for (const field of fields) {
		const answer = answers[field.id];
		if (field.kind === "file") {
			if (!Array.isArray(answer)) continue;
			const files = answer.flatMap((entry) => {
				const e = entry as { fileId?: unknown; name?: unknown } | null;
				if (!e || typeof e.name !== "string" || e.name === "") return [];
				const href = typeof e.fileId === "string" ? fileHrefs.get(e.fileId) ?? null : null;
				return [{ name: e.name.slice(0, 200), href }];
			}).slice(0, 5);
			if (files.length === 0) continue;
			out.push({
				label: field.label,
				value: files.map((f) => f.name).join(", ").slice(0, 2000),
				files,
			});
			continue;
		}
		const parsed = IntakeAnswerSchema.safeParse(answer);
		if (!parsed.success || parsed.data === null) continue;
		const value = intakeAnswerText(field, parsed.data).slice(0, 2000);
		if (value.trim() === "") continue;
		out.push({ label: field.label, value });
	}
	return out.slice(0, 12);
}

/**
 * Map `projects.get_session_answers` onto the host's booking list, in booking order. A seat claimed
 * through a seat link names the buyer whose answers stand for it; an entry whose status this build does
 * not know is dropped. Each booking reads its answers against the questions it was asked, which the
 * definer sends with it once the listing has changed them (Decision #780).
 */
export function toSessionBookings(
	raw: RawSessionAnswers | null,
	fileHrefs: ReadonlyMap<string, string> = new Map(),
): SessionBooking[] {
	if (!raw) return [];
	// Question by question, so one the schema no longer reads costs only its own answer.
	const fieldsOf = (list: unknown) =>
		(Array.isArray(list) ? list : []).flatMap((q) => {
			const parsed = IntakeFieldSchema.safeParse(q);
			return parsed.success ? [parsed.data] : [];
		});
	const questions = fieldsOf(raw.questions);
	const rows = raw.bookings ?? [];
	const nameOf = (row: RawSessionBooking) =>
		(row.name?.trim() || (row.handle ? `@${row.handle}` : "A buyer")).slice(0, 120);
	const byId = new Map(rows.map((row) => [row.membership_id, row]));
	const out: SessionBooking[] = [];
	for (const row of rows) {
		if (row.status !== "active" && row.status !== "completed") continue;
		const bookedAt = isoOf(row.booked_at);
		if (!bookedAt) continue;
		const sponsor = row.sponsor_membership_id ? byId.get(row.sponsor_membership_id) : undefined;
		out.push({
			membershipId: row.membership_id,
			name: nameOf(row),
			handle: row.handle ? row.handle.slice(0, 64) : null,
			seats: Math.min(Math.max(Math.trunc(Number(row.seats) || 1), 1), 500),
			status: row.status,
			bookedAt,
			sharedBy: row.sponsor_membership_id ? (sponsor ? nameOf(sponsor) : "Another buyer") : null,
			withheld: !!row.withheld,
			answers: row.withheld || row.sponsor_membership_id ? [] : sessionAnswersOf(
				row.questions === undefined ? questions : fieldsOf(row.questions),
				row.answers,
				fileHrefs,
			),
		});
	}
	return out.slice(0, 500);
}

/** Every file id the bookings' answers carry, for the service to resolve under the host's RLS. */
export function sessionAnswerFileIds(raw: RawSessionAnswers | null): string[] {
	const ids: string[] = [];
	for (const row of raw?.bookings ?? []) {
		for (const value of Object.values(row.answers ?? {})) {
			if (!Array.isArray(value)) continue;
			for (const entry of value) {
				const id = (entry as { fileId?: unknown } | null)?.fileId;
				if (typeof id === "string") ids.push(id);
			}
		}
	}
	return [...new Set(ids)];
}
// #endregion

// #region The listing's cohort
/** Map `get_cohort_offer` onto the offer the entity view and the Reserve seat flow read. */
function cohortSittingsOf(raw: RawSitting[] | null | undefined) {
	return (raw ?? []).flatMap((s) => {
		const startsAt = isoOf(s.starts_at);
		const endsAt = isoOf(s.ends_at);
		return startsAt && endsAt ? [{ id: s.id, title: s.title.slice(0, 200), startsAt, endsAt }] : [];
	}).slice(0, 200);
}

export function toCohortOffer(raw: RawCohortOffer | null): CohortOffer | null {
	if (!raw) return null;
	return {
		cohortId: raw.cohort_id,
		name: raw.name.slice(0, 160),
		seats: seatCount(raw.max_seats, raw.taken),
		firstStartsAt: isoOf(raw.first_start),
		sittings: cohortSittingsOf(raw.sittings),
		chains: (raw.chains ?? []).map((c) => ({
			cohortId: c.cohort_id,
			firstStartsAt: isoOf(c.first_start),
			remaining: Math.max(0, Math.min(500, Math.trunc(c.remaining ?? 0))),
			sittings: cohortSittingsOf(c.sittings),
		})).slice(0, 60),
		curriculum: curriculumOf(raw.curriculum),
		minSeats: typeof raw.min_seats === "number" && raw.min_seats >= 1
			? Math.min(raw.min_seats, 500)
			: null,
		enrolmentClosesAt: isoOf(raw.enrolment_closes_at),
		cadence: CohortCadenceSchema.safeParse(raw.cadence).data ?? null,
	};
}
// #endregion
